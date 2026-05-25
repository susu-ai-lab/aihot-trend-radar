import fs from "node:fs/promises";
import path from "node:path";
import Parser from "rss-parser";
import { config } from "./config.js";
import { fetchWebpageSourcesWithDiagnostics } from "./fetchWebpageSources.js";
import { fetchAihotVirxactSourceWithDiagnostics } from "./fetchAihotVirxactSource.js";
import { parseDate } from "./date.js";
import { sources } from "./sources.js";

const EXECUTABLE_PRIORITIES = new Set(["high", "medium"]);
const MAX_ITEMS_PER_PLAN = 5;
const RSS_TIMEOUT_MS = 30000;
const RSS_MAX_ATTEMPTS = 2;
const TOOL_STATUSES = new Set([
  "implemented",
  "not_implemented",
  "fetch_failed",
  "requires_login",
  "requires_api",
  "requires_subscription",
  "unavailable"
]);
const rssParser = new Parser({
  timeout: RSS_TIMEOUT_MS,
  headers: {
    "User-Agent": "AIHotMonitor/1.0 (+https://github.com)",
    "Accept": "application/rss+xml,application/xml,text/xml"
  }
});

export async function executeBackfillPlan(planner = {}, currentItems = []) {
  console.log("[backfillExecutor] start");
  const planItems = normalizePlanItems(planner.backfillPlan);
  const executablePlans = planItems.filter((item) => EXECUTABLE_PRIORITIES.has(item.priority));
  const unavailableTools = [];
  const unresolvedGaps = [];
  const fetchedCandidates = [];
  let executed = 0;

  console.log(`[backfillExecutor] plan items: ${planItems.length}`);

  for (const plan of executablePlans) {
    const result = await executePlanItem(plan).catch((error) => ({
      status: "error",
      items: [],
      reason: error.message || "unknown_backfill_error",
      tool: getToolNameForAction(plan.action)
    }));

    console.log("[backfillExecutor] action=" + plan.action + " priority=" + plan.priority + " status=" + result.status + " items=" + ((result.items || []).length) + " reason=" + (result.reason || ""));

    if (result.status === "unavailable") {
      unavailableTools.push({
        tool: result.tool,
        action: plan.action,
        status: normalizeToolStatus(result.statusCode || result.status),
        reason: result.reason
      });
    }

    if (result.status === "unavailable" || result.status === "error" || result.items.length === 0) {
      unresolvedGaps.push({
        priority: plan.priority,
        gapType: plan.gapType,
        action: plan.action,
        status: normalizeToolStatus(result.statusCode || result.status),
        reason: result.reason || "no_backfill_candidates_found",
        suggestedQueries: plan.suggestedQueries || []
      });
    }

    if (result.status === "ok") {
      executed += 1;
      fetchedCandidates.push(...result.items.map((item) => normalizeBackfillItem(item, plan, result.tool)));
    }
  }

  const mergeResult = mergeCandidates(currentItems, fetchedCandidates);
  const summary = {
    executed,
    addedCandidates: mergeResult.addedCandidates.length,
    unavailableTools,
    unresolvedGaps
  };

  await recordPlannerExecution(planner, summary);

  console.log(`[backfillExecutor] executed: ${executed}`);
  console.log(`[backfillExecutor] added candidates: ${mergeResult.addedCandidates.length}`);
  console.log(`[backfillExecutor] unavailable tools: ${unavailableTools.length}`);
  console.log("[backfillExecutor] done");

  return {
    newsItems: mergeResult.items,
    addedCandidates: mergeResult.addedCandidates,
    unavailableTools,
    unresolvedGaps,
    executed
  };
}

function normalizePlanItems(backfillPlan) {
  return Array.isArray(backfillPlan) ? backfillPlan : [];
}

async function executePlanItem(plan) {
  const tool = getToolNameForAction(plan.action);

  if (plan.action === "mark_as_gap") {
    return {
      status: "unavailable",
      statusCode: "unavailable",
      tool,
      items: [],
      reason: "mark_as_gap_only"
    };
  }

  if (plan.action === "search_official") {
    return searchOfficialSources(plan);
  }

  if (plan.action === "search_authoritative_media") {
    return searchAuthoritativeMedia(plan);
  }

  if (plan.action === "search_aihot") {
    return searchAIHOTVirxact(plan);
  }

  if (plan.action === "search_local_library") {
    return searchLocalNewsLibrary(plan);
  }

  return {
    status: "unavailable",
    statusCode: resolveActionToolStatus(plan.action),
    tool,
    items: [],
    reason: resolveActionUnavailableReason(plan.action)
  };
}

function getToolNameForAction(action) {
  const map = {
    search_official: "searchOfficialSources",
    search_authoritative_media: "searchAuthoritativeMedia",
    search_aihot: "searchAIHOTVirxact",
    search_local_library: "searchLocalNewsLibrary",
    mark_as_gap: "markAsGap"
  };

  return map[action] || "unknownTool";
}

function resolveActionToolStatus(action) {
  if (action === "search_authoritative_media") {
    const p1WebpageSources = sources.filter((source) => source.priority === "P1" && source.fetchMode === "webpage");
    if (p1WebpageSources.some((source) => source.status === "requires_api")) return "requires_api";
    if (p1WebpageSources.some((source) => source.status === "requires_subscription")) return "requires_subscription";
    return "not_implemented";
  }

  if (action === "mark_as_gap") {
    return "unavailable";
  }

  return "not_implemented";
}

function resolveActionUnavailableReason(action) {
  const status = resolveActionToolStatus(action);
  if (status === "requires_api") return "tool_requires_api";
  if (status === "requires_subscription") return "tool_requires_subscription";
  if (status === "unavailable") return "tool_unavailable";
  return "tool_not_implemented";
}

function normalizeToolStatus(status) {
  return TOOL_STATUSES.has(status) ? status : "unavailable";
}

async function searchOfficialSources(plan) {
  const rssResult = await fetchRssSourcesForPlan(plan, { priorities: ["P0"] });
  const webpageResult = await fetchWebpageSourcesWithDiagnostics();
  const webpageItems = (webpageResult.items || []).filter((item) => item.sourcePriority === "P0");
  const items = filterBackfillItems([...rssResult.items, ...webpageItems], plan)
    .slice(0, MAX_ITEMS_PER_PLAN);

  return {
    status: "ok",
    statusCode: "implemented",
    tool: "searchOfficialSources",
    items,
    reason: items.length ? "" : buildNoMatchReason("no_matching_official_candidates", rssResult.errors, webpageResult)
  };
}

async function searchAuthoritativeMedia(plan) {
  const rssResult = await fetchRssSourcesForPlan(plan, { priorities: ["P1"] });
  const items = filterBackfillItems(rssResult.items, plan).slice(0, MAX_ITEMS_PER_PLAN);

  return {
    status: "ok",
    statusCode: "implemented",
    tool: "searchAuthoritativeMedia",
    items,
    reason: items.length ? "" : buildNoMatchReason("no_matching_authoritative_candidates", rssResult.errors)
  };
}

async function searchAIHOTVirxact(plan) {
  const result = await fetchAihotVirxactSourceWithDiagnostics();
  if (result.diagnostics?.error) {
    return {
      status: "error",
      statusCode: "fetch_failed",
      tool: "searchAIHOTVirxact",
      items: [],
      reason: result.diagnostics.error
    };
  }
  const items = filterBackfillItems(result.items, plan)
    .filter((item) => ["P0", "P0-social", "P1", "P2"].includes(item.originalSourcePriority || item.sourcePriority))
    .slice(0, MAX_ITEMS_PER_PLAN);

  return {
    status: "ok",
    statusCode: "implemented",
    tool: "searchAIHOTVirxact",
    items,
    reason: items.length ? "" : "no_matching_aihot_candidates"
  };
}

async function searchLocalNewsLibrary(plan) {
  const items = await readRecentLibraryItems();
  const matched = filterBackfillItems(items, plan).slice(0, MAX_ITEMS_PER_PLAN);

  return {
    status: "ok",
    statusCode: "implemented",
    tool: "searchLocalNewsLibrary",
    items: matched,
    reason: matched.length ? "" : "no_matching_local_library_candidates"
  };
}

function filterBackfillItems(items, plan) {
  const candidates = Array.isArray(items) ? items : [];
  const queries = Array.isArray(plan.suggestedQueries) ? plan.suggestedQueries : [];
  const queryTokens = extractQueryTokens(queries);

  if (queryTokens.length === 0) {
    return candidates;
  }

  return candidates
    .map((item) => ({
      item,
      score: scoreItemAgainstTokens(item, queryTokens)
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}

async function fetchRssSourcesForPlan(plan, { priorities = [] } = {}) {
  const queryTokens = extractQueryTokens(plan.suggestedQueries || []);
  const expected = new Set(Array.isArray(plan.expectedSourcePriority) ? plan.expectedSourcePriority : []);
  const allowedPriorities = new Set([...priorities, ...expected].filter((priority) => ["P0", "P1", "P2", "P3", "P4"].includes(priority)));
  const rssSources = sources
    .filter((source) => source.fetchMode === "rss")
    .filter((source) => allowedPriorities.size === 0 || allowedPriorities.has(source.priority))
    .filter((source) => sourceMatchesPlan(source, queryTokens));

  const results = await Promise.allSettled(rssSources.map(fetchRssSourceForBackfill));
  const items = [];
  const errors = [];

  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    const source = rssSources[index];

    if (result.status === "fulfilled") {
      items.push(...result.value.items);
      errors.push(...result.value.errors.map((error) => `${source.name}: ${error}`));
    } else {
      errors.push(`${source.name}: ${result.reason?.message || "unknown_rss_backfill_error"}`);
    }
  }

  return { items, errors, sourceCount: rssSources.length };
}

function sourceMatchesPlan(source, queryTokens) {
  if (queryTokens.length === 0) {
    return true;
  }

  const sourceText = [
    source.name,
    source.sourceType,
    source.priority,
    ...(Array.isArray(source.topics) ? source.topics : [])
  ].join(" ");

  const score = queryTokens.reduce((total, token) => {
    return sourceText.toLowerCase().includes(token.toLowerCase()) ? total + 1 : total;
  }, 0);

  return score > 0 || ["P0", "P1"].includes(source.priority);
}

async function fetchRssSourceForBackfill(source) {
  const errors = [];
  const items = [];
  const feedUrls = Array.isArray(source.feeds) ? source.feeds : [];

  for (const feedUrl of feedUrls) {
    for (let attempt = 1; attempt <= RSS_MAX_ATTEMPTS; attempt += 1) {
      try {
        const feed = await rssParser.parseURL(feedUrl);
        items.push(...(feed.items || [])
          .map((item) => normalizeRssBackfillItem(item, source, feedUrl))
          .filter(Boolean)
          .slice(0, source.dailyMaxItems || 8));
        break;
      } catch (error) {
        errors.push(`${feedUrl}: attempt ${attempt}/${RSS_MAX_ATTEMPTS} failed: ${error.message}`);
      }
    }

    if (items.length > 0) {
      break;
    }
  }

  return { source: source.name, items, errors };
}

function normalizeRssBackfillItem(item, source, feedUrl) {
  const title = cleanText(item.title);
  const url = item.link || item.guid || "";
  const publishedAt = parseDate(item.isoDate || item.pubDate || item.published || item.updated);

  if (!title || !publishedAt || !url) {
    return null;
  }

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
    summary: cleanText(item.contentSnippet || item.summary || item.content || ""),
    url,
    publishedAt: publishedAt.toISOString(),
    feedUrl,
    fetchMode: "rss"
  };
}

function cleanText(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildNoMatchReason(baseReason, rssErrors = [], webpageResult = null) {
  const webpageErrors = (webpageResult?.diagnostics?.sources || [])
    .filter((source) => source.error)
    .map((source) => `${source.source}: ${source.error}`);
  const errors = [...rssErrors, ...webpageErrors].filter(Boolean).slice(0, 4);
  return errors.length ? `${baseReason}; ${errors.join(" | ")}` : baseReason;
}

function extractQueryTokens(queries) {
  const stopWords = new Set(["ai", "latest", "news", "official", "latest", "today", "最新", "新闻"]);
  return queries
    .join(" ")
    .split(/[\s,，、/|]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 || /[\u4e00-\u9fa5]{2,}/.test(token))
    .filter((token) => !stopWords.has(token.toLowerCase()))
    .slice(0, 24);
}

function scoreItemAgainstTokens(item, tokens) {
  const text = [
    item.title,
    item.summary,
    item.source,
    item.sourceName,
    item.originalSource,
    item.sourcePriority,
    item.originalSourcePriority,
    item.field,
    ...(Array.isArray(item.tags) ? item.tags : []),
    ...(Array.isArray(item.sourceTopics) ? item.sourceTopics : [])
  ].join(" ").toLowerCase();

  return tokens.reduce((score, token) => {
    return text.includes(token.toLowerCase()) ? score + 1 : score;
  }, 0);
}

async function readRecentLibraryItems() {
  const libraryDir = path.join(config.rootDir, "data", "news-library");
  const files = await fs.readdir(libraryDir).catch(() => []);
  const jsonFiles = files
    .filter((file) => file.endsWith(".json"))
    .sort()
    .slice(-6);
  const items = [];

  for (const file of jsonFiles) {
    const filePath = path.join(libraryDir, file);
    const parsed = await readJsonFile(filePath);
    const reportItems = Array.isArray(parsed?.items) ? parsed.items : [];
    items.push(...reportItems);
  }

  return items;
}

async function readJsonFile(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

function normalizeBackfillItem(item, plan, tool) {
  const sourceName = item.sourceName || item.source || "unknown";
  const sourcePriority = item.sourcePriority || item.priority || "unknown";
  const originalSourcePriority = item.originalSourcePriority || sourcePriority;

  return {
    ...item,
    source: item.source || sourceName,
    sourceName,
    sourcePriority,
    originalSourcePriority,
    publishedAt: normalizeDate(item.publishedAt || item.date),
    fetchedAt: item.fetchedAt || new Date().toISOString(),
    fetchedByTool: tool,
    backfillReason: plan.reason || "",
    canUseAsFact: item.canUseAsFact === true || ["P0", "P1"].includes(originalSourcePriority),
    canEnterTopObservation: item.canEnterTopObservation === true || item.canEnterTopObservation === "conditional" || ["P0", "P1"].includes(originalSourcePriority),
    isBackfillCandidate: true
  };
}

function normalizeDate(value) {
  const parsed = parseDate(value);
  return parsed ? parsed.toISOString() : new Date().toISOString();
}

function mergeCandidates(currentItems, backfillItems) {
  const base = Array.isArray(currentItems) ? currentItems : [];
  const merged = [...base];
  const addedCandidates = [];

  for (const item of backfillItems) {
    if (isDuplicateCandidate(item, merged)) {
      continue;
    }

    merged.push(item);
    addedCandidates.push(item);
  }

  const diagnostics = currentItems?.diagnostics;
  if (diagnostics) {
    Object.defineProperty(merged, "diagnostics", {
      value: diagnostics,
      enumerable: false
    });
  }

  return { items: merged, addedCandidates };
}

function isDuplicateCandidate(item, existingItems) {
  const itemUrl = normalizeUrl(item.url);
  const itemTitle = normalizeTitle(item.title);

  return existingItems.some((existing) => {
    if (itemUrl && normalizeUrl(existing.url) === itemUrl) {
      return true;
    }

    return areSimilarTitles(itemTitle, normalizeTitle(existing.title));
  });
}

function normalizeUrl(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    parsed.search = "";
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return String(url || "").trim();
  }
}

function normalizeTitle(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\u4e00-\u9fa5]+/gu, "")
    .trim();
}

function areSimilarTitles(a, b) {
  if (!a || !b) {
    return false;
  }

  if (a === b) {
    return true;
  }

  if (a.length >= 18 && b.length >= 18 && (a.includes(b) || b.includes(a))) {
    return true;
  }

  return jaccardSimilarity(toBigrams(a), toBigrams(b)) >= 0.86;
}

function toBigrams(value) {
  const output = new Set();
  for (let index = 0; index < value.length - 1; index += 1) {
    output.add(value.slice(index, index + 2));
  }
  return output;
}

function jaccardSimilarity(a, b) {
  if (!a.size || !b.size) {
    return 0;
  }

  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) {
      intersection += 1;
    }
  }

  return intersection / (a.size + b.size - intersection);
}

async function recordPlannerExecution(planner, summary) {
  if (!planner || typeof planner !== "object") {
    return;
  }

  planner.backfillExecution = {
    executed: summary.executed,
    addedCandidates: summary.addedCandidates,
    unavailableTools: summary.unavailableTools
  };
  planner.unresolvedGaps = summary.unresolvedGaps;

  if (!planner.filePath) {
    return;
  }

  await fs.writeFile(planner.filePath, `${JSON.stringify(planner, null, 2)}\n`, "utf8").catch(() => {});
}
