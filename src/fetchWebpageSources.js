import { sources } from "./sources.js";
import { parseDate } from "./date.js";

const SUPPORTED_WEBPAGE_SOURCES = new Set([
  "OpenAI News",
  "Anthropic News",
  "Anthropic Engineering",
  "DeepSeek Official",
  "Qwen Code Releases",
  "xAI News"
]);

const REQUEST_TIMEOUT_MS = 15000;
const SITEMAP_TIMEOUT_MS = 15000;
const SITEMAP_MAX_CHILDREN = 8;

export async function fetchWebpageSources(allSources = sources) {
  const result = await fetchWebpageSourcesWithDiagnostics(allSources);
  return result.items;
}

export async function fetchWebpageSourcesWithDiagnostics(allSources = sources) {
  const webpageSources = allSources.filter((source) => source.fetchMode === "webpage");
  const supportedSources = webpageSources.filter((source) => SUPPORTED_WEBPAGE_SOURCES.has(source.name));
  const skippedSources = webpageSources.filter((source) => !SUPPORTED_WEBPAGE_SOURCES.has(source.name));

  const results = await Promise.allSettled(supportedSources.map(fetchWebpageSource));
  const sourceResults = results.map((result, index) => {
    if (result.status === "fulfilled") {
      return result.value;
    }

    return {
      source: supportedSources[index].name,
      fetchMode: "webpage",
      items: [],
      status: "fetch_failed",
      error: result.reason?.message || "Unknown webpage fetch error"
    };
  });

  return {
    items: sourceResults.flatMap((result) => result.items),
    diagnostics: {
      sources: sourceResults,
      skippedSources: skippedSources.map((source) => ({
        name: source.name,
        fetchMode: source.fetchMode,
        status: source.status || "not_implemented",
        reason: source.statusReason || "webpage source not implemented yet"
      }))
    }
  };
}

async function fetchWebpageSource(source) {
  const fetchedAt = new Date().toISOString();

  try {
    const html = await fetchHtml(source.url);
    const items = extractItemsFromHtml(html, source, fetchedAt)
      .slice(0, source.dailyMaxItems || 8);

    return {
      source: source.name,
      fetchMode: "webpage",
      items,
      rawCount: items.length,
      status: "implemented",
      fallbackStatus: "not_needed",
      error: null
    };
  } catch (error) {
    const webpageError = formatFetchError(error);
    const fallback = await fetchSitemapFallback(source, fetchedAt);

    if (fallback.items.length > 0) {
      return {
        source: source.name,
        fetchMode: "webpage",
        items: fallback.items.slice(0, source.dailyMaxItems || 8),
        rawCount: fallback.items.length,
        status: "implemented",
        fallbackStatus: `sitemap_used:${fallback.sitemapUrl}`,
        error: `webpage failed: ${webpageError}; sitemap fallback used: ${fallback.sitemapUrl}`
      };
    }

    return {
      source: source.name,
      fetchMode: "webpage",
      items: [],
      rawCount: 0,
      status: "fetch_failed",
      fallbackStatus: fallback.error ? `sitemap_failed:${fallback.error}` : "none",
      error: fallback.error
        ? `webpage failed: ${webpageError}; sitemap fallback failed: ${fallback.error}`
        : webpageError
    };
  }
}

async function fetchHtml(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      "User-Agent": "AIHotMonitor/1.0 (+https://github.com)",
      "Accept": "text/html,application/xhtml+xml"
    }
  });

  if (!response.ok) {
    throw new Error(`Status code ${response.status}`);
  }

  return response.text();
}

async function fetchSitemapFallback(source, fetchedAt) {
  if (!["OpenAI News", "xAI News"].includes(source.name)) {
    return { items: [], sitemapUrl: "", error: "" };
  }

  const sitemapUrls = getSitemapUrls(source);
  const errors = [];

  for (const sitemapUrl of sitemapUrls) {
    try {
      const xml = await fetchText(sitemapUrl, "application/xml,text/xml");
      const items = await extractSitemapItems(xml, source, fetchedAt, sitemapUrl);

      if (items.length > 0) {
        return { items, sitemapUrl, error: "" };
      }

      errors.push(`${sitemapUrl}: no /news/ items with dates`);
    } catch (error) {
      errors.push(`${sitemapUrl}: ${formatFetchError(error)}`);
    }
  }

  return { items: [], sitemapUrl: "", error: errors.join(" | ") || "no sitemap fallback configured" };
}

function getSitemapUrls(source) {
  if (source.name === "OpenAI News") {
    return [
      "https://openai.com/sitemap.xml",
      "https://openai.com/news-sitemap.xml"
    ];
  }

  if (source.name === "xAI News") {
    return [
      "https://x.ai/sitemap.xml"
    ];
  }

  return [];
}

async function fetchText(url, accept) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(SITEMAP_TIMEOUT_MS),
    headers: {
      "User-Agent": "AIHotMonitor/1.0 (+https://github.com)",
      "Accept": accept
    }
  });

  if (!response.ok) {
    throw new Error(`Status code ${response.status}`);
  }

  return response.text();
}

async function extractSitemapItems(xml, source, fetchedAt, sitemapUrl) {
  const directItems = extractUrlsetItems(xml, source, fetchedAt, sitemapUrl);
  if (directItems.length > 0) {
    return directItems;
  }

  const childSitemaps = extractLocs(xml)
    .filter((url) => /sitemap/i.test(url))
    .slice(0, SITEMAP_MAX_CHILDREN);
  const nestedItems = [];

  for (const childUrl of childSitemaps) {
    try {
      const childXml = await fetchText(childUrl, "application/xml,text/xml");
      nestedItems.push(...extractUrlsetItems(childXml, source, fetchedAt, childUrl));
    } catch {
      // Child sitemap failures should not fail the whole source.
    }
  }

  return dedupeByUrl(nestedItems);
}

function extractUrlsetItems(xml, source, fetchedAt, sitemapUrl) {
  const urlBlocks = String(xml || "").match(/<url\b[\s\S]*?<\/url>/gi) || [];

  return urlBlocks
    .map((block) => {
      const url = decodeHtml(matchFirst(block, /<loc>\s*([\s\S]*?)\s*<\/loc>/i));
      const lastmod = decodeHtml(matchFirst(block, /<lastmod>\s*([\s\S]*?)\s*<\/lastmod>/i));

      if (!looksLikeArticleUrl(url, source)) {
        return null;
      }

      const publishedAt = normalizeDate(lastmod);
      const title = titleFromUrl(url);

      if (!url || !publishedAt || !title) {
        return null;
      }

      return normalizeWebpageItem({
        source,
        title,
        url,
        publishedAt,
        summary: "",
        originalUrl: sitemapUrl,
        fetchedAt
      });
    })
    .filter(Boolean);
}

function extractLocs(xml) {
  const locs = [];
  const pattern = /<loc>\s*([\s\S]*?)\s*<\/loc>/gi;
  let match;

  while ((match = pattern.exec(String(xml || ""))) !== null) {
    locs.push(decodeHtml(match[1]).trim());
  }

  return locs.filter(Boolean);
}

function titleFromUrl(url) {
  try {
    const parsed = new URL(url);
    const slug = parsed.pathname
      .split("/")
      .filter(Boolean)
      .at(-1);

    return cleanText(String(slug || "")
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase()));
  } catch {
    return "";
  }
}

function extractItemsFromHtml(html, source, fetchedAt) {
  if (source.name === "DeepSeek Official") {
    return extractDeepSeekUpdateItems(html, source, fetchedAt);
  }

  if (source.name === "Anthropic Engineering") {
    return extractAnthropicEngineeringItems(html, source, fetchedAt);
  }

  if (source.name === "Qwen Code Releases") {
    return extractGithubReleaseItems(html, source, fetchedAt);
  }

  const candidates = [
    ...extractJsonLinkedItems(html, source, fetchedAt),
    ...extractAnchorCardItems(html, source, fetchedAt)
  ];

  return dedupeByUrl(candidates)
    .filter((item) => item.title && item.url && item.publishedAt);
}

function extractJsonLinkedItems(html, source, fetchedAt) {
  const items = [];
  const scriptPattern = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;

  while ((match = scriptPattern.exec(html)) !== null) {
    const parsed = safeJsonParse(decodeHtml(match[1]));
    for (const node of flattenJsonLd(parsed)) {
      const type = Array.isArray(node["@type"]) ? node["@type"].join(" ") : node["@type"];
      if (!/Article|NewsArticle|BlogPosting/i.test(String(type || ""))) {
        continue;
      }

      const title = cleanText(node.headline || node.name);
      const url = absoluteUrl(node.url || node.mainEntityOfPage?.["@id"] || node.mainEntityOfPage, source.url);
      const publishedAt = normalizeDate(node.datePublished || node.dateModified);

      if (!title || !url || !publishedAt) {
        continue;
      }

      items.push(normalizeWebpageItem({
        source,
        title,
        url,
        publishedAt,
        summary: cleanText(node.description || ""),
        originalUrl: source.url,
        fetchedAt
      }));
    }
  }

  return items;
}

function extractAnchorCardItems(html, source, fetchedAt) {
  const items = [];
  const anchorPattern = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = anchorPattern.exec(html)) !== null) {
    const href = match[1];
    const block = match[2];

    if (!looksLikeArticleUrl(href, source)) {
      continue;
    }

    const title = extractTitle(block);
    const publishedAt = extractDate(block);

    if (!title || !publishedAt) {
      continue;
    }

    items.push(normalizeWebpageItem({
      source,
      title,
      url: absoluteUrl(href, source.url),
      publishedAt,
      summary: extractSummary(block),
      originalUrl: source.url,
      fetchedAt
    }));
  }

  return items;
}

function looksLikeArticleUrl(href, source) {
  const value = String(href || "");

  if (source.name === "Anthropic News") {
    return /^\/news\/[^/?#]+/.test(value) || /anthropic\.com\/news\/[^/?#]+/.test(value);
  }

  if (source.name === "Anthropic Engineering") {
    return /^\/engineering\/[^/?#]+/.test(value) || /anthropic\.com\/engineering\/[^/?#]+/.test(value);
  }

  if (source.name === "OpenAI News") {
    return /^\/news\/[^/?#]+/.test(value) || /openai\.com\/news\/[^/?#]+/.test(value);
  }

  if (source.name === "xAI News") {
    return /^\/news\/[^/?#]+/.test(value) || /x\.ai\/news\/[^/?#]+/.test(value);
  }

  return false;
}

function extractDeepSeekUpdateItems(html, source, fetchedAt) {
  const headings = extractHeadings(html);
  const items = [];

  for (let index = 0; index < headings.length; index += 1) {
    const dateMatch = /Date:\s*(20\d{2}[-/.]\d{1,2}[-/.]\d{1,2})/i.exec(headings[index].text);

    if (!dateMatch) {
      continue;
    }

    const dateText = dateMatch[1];
    const publishedAt = normalizeDate(dateText);
    const titleHeading = headings.slice(index + 1).find((heading) => !/^Date:/i.test(heading.text));
    const nextDateHeading = headings.slice(index + 1).find((heading) => /^Date:/i.test(heading.text));
    const start = headings[index].end;
    const end = nextDateHeading?.start || html.length;
    const blockHtml = html.slice(start, end);
    const title = cleanText(titleHeading?.text || "");
    const summary = cleanText(blockHtml)
      .replace(title, "")
      .replace(/Copy Page|This is a beta feature\.?/gi, "")
      .slice(0, 320);

    if (!publishedAt || !title) {
      continue;
    }

    items.push(normalizeWebpageItem({
      source,
      title,
      url: `${source.url}#${dateText.replace(/[/.]/g, "-")}`,
      publishedAt,
      summary,
      originalUrl: source.url,
      fetchedAt
    }));
  }

  return dedupeByUrl(items)
    .slice(0, source.dailyMaxItems || 8);
}

function extractAnthropicEngineeringItems(html, source, fetchedAt) {
  const anchorPattern = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const items = [];
  let match;

  while ((match = anchorPattern.exec(html)) !== null) {
    const href = match[1];
    const block = match[2];

    if (!looksLikeArticleUrl(href, source)) {
      continue;
    }

    const title = cleanText(
      matchFirst(block, /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i) ||
      matchFirst(block, /<img[^>]+alt=["']([^"']+)["'][^>]*>/i)
    );
    const publishedAt = extractDate(block) || extractDateFromPlainText(block);

    if (!title || !publishedAt) {
      continue;
    }

    items.push(normalizeWebpageItem({
      source,
      title,
      url: absoluteUrl(href, source.url),
      publishedAt,
      summary: extractSummary(block),
      originalUrl: source.url,
      fetchedAt
    }));
  }

  if (items.length === 0) {
    items.push(...extractAnthropicEngineeringBroadItems(html, source, fetchedAt));
  }

  return dedupeByUrl(items)
    .slice(0, source.dailyMaxItems || 6);
}

function extractAnthropicEngineeringBroadItems(html, source, fetchedAt) {
  const pattern = /href=["']([^"']*\/engineering\/[^"']+)["'](?:(?!href=["'][^"']*\/engineering\/).){0,2200}<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>(?:(?!href=["'][^"']*\/engineering\/).){0,800}((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},\s+20\d{2})/gi;
  const items = [];
  let match;

  while ((match = pattern.exec(html)) !== null) {
    const href = match[1];
    const title = cleanText(match[2]);
    const publishedAt = normalizeDate(match[3]);

    if (!title || !publishedAt) {
      continue;
    }

    items.push(normalizeWebpageItem({
      source,
      title,
      url: absoluteUrl(href, source.url),
      publishedAt,
      summary: "",
      originalUrl: source.url,
      fetchedAt
    }));
  }

  return items;
}

function extractGithubReleaseItems(html, source, fetchedAt) {
  const releasePattern = /<a[^>]+href=["']([^"']*\/QwenLM\/qwen-code\/releases\/tag\/([^"']+))["'][^>]*>([\s\S]*?)<\/a>/gi;
  const datetimes = [...html.matchAll(/<relative-time[^>]+datetime=["']([^"']+)["'][^>]*>/gi)]
    .map((match) => normalizeDate(match[1]))
    .filter(Boolean);
  const items = [];
  const seen = new Set();
  let match;

  while ((match = releasePattern.exec(html)) !== null) {
    const href = match[1];
    const tag = decodeHtml(match[2]);
    const linkText = cleanText(match[3]);

    if (seen.has(tag) || /^read more$/i.test(linkText)) {
      continue;
    }

    seen.add(tag);
    const title = linkText && !/^release$/i.test(linkText) ? linkText : `Qwen Code ${tag}`;
    const publishedAt = inferDateFromReleaseTag(tag) || datetimes[items.length] || "";

    if (!publishedAt) {
      continue;
    }

    items.push(normalizeWebpageItem({
      source,
      title,
      url: absoluteUrl(href, source.url),
      publishedAt,
      summary: `Qwen Code GitHub release: ${tag}`,
      originalUrl: source.url,
      fetchedAt
    }));
  }

  return items.slice(0, source.dailyMaxItems || 8);
}

function inferDateFromReleaseTag(tag) {
  const match = /(?:^|[.\-_])(\d{4})(\d{2})(\d{2})(?:[.\-_]|$)/.exec(String(tag || ""));
  if (!match) {
    return "";
  }

  return normalizeDate(`${match[1]}-${match[2]}-${match[3]}`);
}

function extractHeadings(html) {
  const headings = [];
  const pattern = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi;
  let match;

  while ((match = pattern.exec(html)) !== null) {
    headings.push({
      level: Number(match[1]),
      text: cleanText(match[2]),
      start: match.index,
      end: pattern.lastIndex
    });
  }

  return headings;
}

function extractTitle(block) {
  const heading = matchFirst(block, /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
  const imageAlt = matchFirst(block, /<img[^>]+alt=["']([^"']+)["'][^>]*>/i);
  const ariaLabel = matchFirst(block, /aria-label=["']([^"']+)["']/i);
  const fallbackText = cleanText(block).split(/\s{2,}/)[0];
  const title = cleanText(heading || imageAlt || ariaLabel || fallbackText);

  if (title.length < 8 || title.length > 180) {
    return "";
  }

  return title;
}

function extractSummary(block) {
  const paragraph = matchFirst(block, /<p[^>]*>([\s\S]*?)<\/p>/i);
  return cleanText(paragraph).slice(0, 280);
}

function extractDate(block) {
  const datetime = matchFirst(block, /<time[^>]+datetime=["']([^"']+)["'][^>]*>/i);
  const timeText = matchFirst(block, /<time[^>]*>([\s\S]*?)<\/time>/i);
  const isoDate = matchFirst(block, /\b(20\d{2}-\d{2}-\d{2})(?:T[0-9:.+-Z]+)?\b/i);
  const englishDate = matchFirst(block, /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},\s+20\d{2}\b/i);
  return normalizeDate(datetime || timeText || isoDate || englishDate);
}

function extractDateFromPlainText(block) {
  const text = cleanText(block);
  const date = matchFirst(text, /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},\s+20\d{2})\b/i);
  return normalizeDate(date);
}

function normalizeDate(value) {
  const parsed = parseDate(cleanText(value));
  return parsed ? parsed.toISOString() : "";
}

function normalizeWebpageItem({ source, title, url, publishedAt, summary, originalUrl, fetchedAt }) {
  return {
    source: source.name,
    sourceName: source.name,
    sourceLanguage: source.language,
    sourcePriority: source.priority,
    sourceType: source.sourceType,
    sourceStatus: source.status || "implemented",
    sourceCredibilityBase: source.credibilityBase,
    sourceTopics: source.topics || [],
    title,
    summary,
    url,
    originalUrl,
    publishedAt,
    fetchedAt,
    fetchMode: "webpage"
  };
}

function flattenJsonLd(value) {
  if (!value) {
    return [];
  }

  if (Array.isArray(value)) {
    return value.flatMap(flattenJsonLd);
  }

  if (typeof value !== "object") {
    return [];
  }

  const graph = Array.isArray(value["@graph"]) ? value["@graph"] : [];
  return [value, ...graph.flatMap(flattenJsonLd)];
}

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function absoluteUrl(url, baseUrl) {
  try {
    return new URL(url, baseUrl).toString();
  } catch {
    return "";
  }
}

function dedupeByUrl(items) {
  const seen = new Set();
  const output = [];

  for (const item of items) {
    if (seen.has(item.url)) {
      continue;
    }
    seen.add(item.url);
    output.push(item);
  }

  return output;
}

function matchFirst(value, pattern) {
  const match = pattern.exec(String(value || ""));
  return match ? match[1] : "";
}

function cleanText(value) {
  return decodeHtml(String(value || ""))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'");
}

function formatFetchError(error) {
  if (error?.name === "TimeoutError") {
    return `timeout after ${REQUEST_TIMEOUT_MS}ms`;
  }

  if (error?.cause?.code) {
    return `${error.message} (${error.cause.code})`;
  }

  return error?.message || "Unknown webpage fetch error";
}
