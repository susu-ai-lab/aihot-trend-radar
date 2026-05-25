import Parser from "rss-parser";
import { sources } from "./sources.js";
import { isSameBeijingDay, parseDate } from "./date.js";
import { fetchWebpageSourcesWithDiagnostics } from "./fetchWebpageSources.js";
import { fetchAihotVirxactSourceWithDiagnostics } from "./fetchAihotVirxactSource.js";

const HOUR_MS = 60 * 60 * 1000;
const RSS_TIMEOUT_MS = 30000;
const RSS_MAX_ATTEMPTS = 3;

const parser = new Parser({
  timeout: RSS_TIMEOUT_MS,
  headers: {
    "User-Agent": "AIHotMonitor/1.0 (+https://github.com)"
  }
});

export async function fetchTodayNews() {
  const rssSources = sources.filter((source) => source.fetchMode === "rss");
  const results = await Promise.allSettled([
    ...rssSources.map(fetchSource),
    fetchWebpageSourcesWithDiagnostics(sources),
    fetchAihotVirxactSourceWithDiagnostics(sources)
  ]);
  const rssResults = results.slice(0, rssSources.length)
    .map((result, index) => result.status === "fulfilled"
      ? result.value
      : { source: rssSources[index].name, fetchMode: "rss", items: [], errors: [result.reason?.message || "Unknown RSS fetch error"] });
  const webpageResult = results[rssSources.length]?.status === "fulfilled"
    ? results[rssSources.length].value
    : { items: [], diagnostics: { sources: [], skippedSources: [], error: results[rssSources.length]?.reason?.message || "Unknown webpage fetch error" } };
  const aihotVirxactResult = results[rssSources.length + 1]?.status === "fulfilled"
    ? results[rssSources.length + 1].value
    : { items: [], diagnostics: { source: "AIHOT Virxact Selected", rawCount: 0, error: results[rssSources.length + 1]?.reason?.message || "Unknown AIHOT Virxact fetch error" } };
  const items = [
    ...rssResults.flatMap((result) => result.items),
    ...webpageResult.items,
    ...aihotVirxactResult.items
  ];
  const dedupedItems = dedupeByUrlOrTitle(items);
  const candidateItems = dedupedItems
    .map(addTimeWindowMetadata)
    .filter((item) => item.isWithinCandidateWindow);
  const diagnostics = buildPlannerDiagnostics({ rssResults, webpageResult, allItems: dedupedItems, candidateItems });

  logFetchDiagnostics({ rssResults, webpageResult, aihotVirxactResult, allItems: dedupedItems, candidateItems });

  const sortedItems = candidateItems
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
  Object.defineProperty(sortedItems, "diagnostics", {
    value: diagnostics,
    enumerable: false
  });

  return sortedItems;
}

async function fetchSource(source) {
  if (!Array.isArray(source.feeds) || source.feeds.length === 0) {
    return { source: source.name, fetchMode: "rss", items: [], rawCount: 0, errors: ["No feeds configured"] };
  }

  const errors = [];

  for (const feedUrl of source.feeds) {
    for (let attempt = 1; attempt <= RSS_MAX_ATTEMPTS; attempt += 1) {
      try {
        const feed = await parser.parseURL(feedUrl);
        const items = (feed.items || [])
          .map((item) => normalizeItem(item, source, feedUrl))
          .filter(Boolean)
          .slice(0, source.dailyMaxItems || 20);

        if (items.length > 0) {
          return { source: source.name, fetchMode: "rss", feedUrl, items, rawCount: items.length, errors: [] };
        }

        errors.push(`${feedUrl}: parsed 0 items on attempt ${attempt}`);
        break;
      } catch (error) {
        errors.push(`${feedUrl}: attempt ${attempt}/${RSS_MAX_ATTEMPTS} failed: ${error.message}`);
      }
    }
  }

  return { source: source.name, fetchMode: "rss", items: [], rawCount: 0, errors };
}

function normalizeItem(item, source, feedUrl) {
  const title = cleanText(item.title);
  const url = item.link || item.guid || "";
  const publishedAt = parseDate(item.isoDate || item.pubDate || item.published || item.updated);

  if (!title || !publishedAt) {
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
    feedUrl
  };
}

function dedupeByUrlOrTitle(items) {
  const seen = new Set();
  const output = [];

  for (const item of items) {
    const key = item.url || `${item.source}:${item.title.toLowerCase()}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    output.push(item);
  }

  return output;
}

function cleanText(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function addTimeWindowMetadata(item) {
  const ageHours = getAgeHours(item.publishedAt);
  const windowHours = getCandidateWindowHours(item);
  const isToday = isSameBeijingDay(item.publishedAt);
  const isWithinCandidateWindow = Number.isFinite(ageHours) && ageHours >= 0 && ageHours <= windowHours;
  const newsTimeWindowLabel = getNewsTimeWindowLabel({ item, ageHours, isToday });

  return {
    ...item,
    ageHours,
    candidateWindowHours: windowHours,
    isTodayNews: isToday,
    isWithinCandidateWindow,
    newsTimeWindowLabel
  };
}

function getAgeHours(publishedAt) {
  const publishedDate = parseDate(publishedAt);
  if (!publishedDate) {
    return Infinity;
  }

  return (Date.now() - publishedDate.getTime()) / HOUR_MS;
}

function getCandidateWindowHours(item) {
  const priority = item.sourcePriority || "";

  if (priority === "P0") {
    return 72;
  }

  if (priority === "P1" || priority === "P2") {
    return 48;
  }

  if (priority === "P3") {
    return 24;
  }

  return isSameBeijingDay(item.publishedAt) ? 24 : 0;
}

function getNewsTimeWindowLabel({ item, ageHours, isToday }) {
  if (isToday) {
    return "今日发生";
  }

  if (item.sourcePriority === "P0" && ageHours <= 72) {
    return ageHours <= 48 ? "近48小时官方动态" : "近72小时官方动态";
  }

  if ((item.sourcePriority === "P1" || item.sourcePriority === "P2") && ageHours <= 48) {
    return "近48小时";
  }

  if (item.sourcePriority === "P3" && ageHours <= 24) {
    return "近24小时";
  }

  if (item.sourcePriority === "P4" && isToday) {
    return "今日发生（继续观察）";
  }

  return "超出候选时间窗口";
}

function logFetchDiagnostics({ rssResults, webpageResult, aihotVirxactResult, allItems, candidateItems }) {
  const rssItems = allItems.filter((item) => !["webpage", "aggregator"].includes(item.fetchMode));
  const webpageItems = allItems.filter((item) => item.fetchMode === "webpage");
  const aggregatorItems = allItems.filter((item) => item.fetchMode === "aggregator");
  const rssCandidateItems = candidateItems.filter((item) => !["webpage", "aggregator"].includes(item.fetchMode));
  const webpageCandidateItems = candidateItems.filter((item) => item.fetchMode === "webpage");
  const aggregatorCandidateItems = candidateItems.filter((item) => item.fetchMode === "aggregator");
  const rssFailures = rssResults
    .filter((result) => result.items.length === 0 && result.errors?.length)
    .map((result) => `${result.source}: ${result.errors.join(" | ")}`);
  const failedAt = new Date().toISOString();
  logSourceRegistryDiagnostics({ rssResults, webpageResult, aihotVirxactResult });

  console.log("[diagnostics] RSS sources");
  console.log(`- raw items: ${rssItems.length}`);
  console.log(`- candidate items: ${rssCandidateItems.length}`);
  console.log(`- by source: ${formatCountMap(countBySource(rssItems))}`);
  console.log(`- failed sources: ${rssFailures.length ? rssFailures.join(" ; ") : "none"}`);
  for (const result of rssResults.filter((item) => item.items.length === 0 && item.errors?.length)) {
    console.log(`- failure state: sourceName=${result.source}, fetchMode=rss, failureReason=${result.errors.join(" | ")}, lastFailedAt=${failedAt}, fallbackStatus=none, affectsMainFlow=false`);
  }

  console.log("[diagnostics] webpage sources");
  if (webpageResult.diagnostics?.error) {
    console.log(`- error: ${webpageResult.diagnostics.error}`);
  }

  for (const result of webpageResult.diagnostics?.sources || []) {
    const candidateCount = webpageCandidateItems.filter((item) => item.source === result.source).length;
    const notes = [];

    if (result.error) {
      notes.push(`failed: ${result.error}`);
      console.log(`[source] ${result.source} failed: ${result.error}`);
      console.log(`- failure state: sourceName=${result.source}, fetchMode=webpage, failureReason=${result.error}, lastFailedAt=${failedAt}, fallbackStatus=${result.fallbackStatus || "none"}, affectsMainFlow=false`);
    } else if (result.items.length === 0) {
      notes.push("解析为 0，可能需要单独适配页面结构");
    } else if (candidateCount === 0) {
      notes.push("官方源没有进入当前时间窗口，不是抓取错误");
    }

    console.log(`[source] ${result.source} raw: ${result.items.length} candidates: ${candidateCount} status: ${result.status || "implemented"}`);
    console.log(`- ${result.source}: raw=${result.items.length}, candidate=${candidateCount}${notes.length ? ` (${notes.join("；")})` : ""}`);
  }

  console.log(`- webpage total raw items: ${webpageItems.length}`);
  console.log(`- webpage total candidate items: ${webpageCandidateItems.length}`);

  console.log("[diagnostics] aggregator sources");
  const aihotDiagnostics = aihotVirxactResult.diagnostics || {};
  const aihotNotes = [];
  if (aihotDiagnostics.error) {
    aihotNotes.push(`failed: ${aihotDiagnostics.error}`);
  }
  console.log(`- ${aihotDiagnostics.source || "AIHOT Virxact Selected"}: raw=${aihotVirxactResult.items.length}, candidate=${aggregatorCandidateItems.length}${aihotNotes.length ? ` (${aihotNotes.join("；")})` : ""}`);
  if (aihotDiagnostics.stats) {
    const stats = aihotDiagnostics.stats;
    console.log(`- AIHOT source priority stats: total=${stats.total || 0}, P0=${stats.priorityCounts?.P0 || 0}, P0-social=${stats.priorityCounts?.["P0-social"] || 0}, P1=${stats.priorityCounts?.P1 || 0}, P3=${stats.priorityCounts?.P3 || 0}, P4=${stats.priorityCounts?.P4 || 0}, unknown=${stats.priorityCounts?.unknown || 0}`);
    console.log(`- AIHOT top-observation eligible: ${stats.topCandidateCount || 0}`);
    console.log(`- AIHOT watch-only/degraded: ${stats.watchOnlyCount || 0}`);
    console.log(`- AIHOT downgrade reasons: ${formatCountMap(stats.reasonCounts || {})}`);
  }
  console.log(`- aggregator total raw items: ${aggregatorItems.length}`);
  console.log(`- aggregator total candidate items: ${aggregatorCandidateItems.length}`);
  console.log(`- candidate time labels: ${formatCountMap(countByLabel(candidateItems))}`);

  const skipped = [
    ...sources
      .filter((source) => !["rss", "webpage", "aggregator"].includes(source.fetchMode))
      .map((source) => ({ name: source.name, fetchMode: source.fetchMode, status: source.status || "not_implemented", reason: source.statusReason || "fetchMode not enabled in current fetcher" })),
    ...(webpageResult.diagnostics?.skippedSources || [])
  ];
  console.log("[diagnostics] skipped sources");
  for (const source of skipped) {
    console.log(`[source] ${source.name} raw: 0 candidates: 0 status: ${source.status || "not_implemented"}`);
  }
  console.log(skipped.length
    ? skipped.map((source) => `- ${source.name} (${source.fetchMode}): ${source.reason}`).join("\n")
    : "- none");
}

function logSourceRegistryDiagnostics({ rssResults, webpageResult, aihotVirxactResult }) {
  const failedSourceNames = new Set([
    ...rssResults
      .filter((result) => result.items.length === 0 && result.errors?.length)
      .map((result) => result.source),
    ...(webpageResult.diagnostics?.sources || [])
      .filter((result) => result.error)
      .map((result) => result.source),
    ...(aihotVirxactResult.diagnostics?.error ? [aihotVirxactResult.diagnostics.source || "AIHOT Virxact Selected"] : [])
  ]);
  const statusCounts = sources.reduce((counts, source) => {
    const status = failedSourceNames.has(source.name) ? "fetch_failed" : source.status || "not_implemented";
    counts[status] = (counts[status] || 0) + 1;
    return counts;
  }, {});

  console.log(`[sourceRegistry] total sources: ${sources.length}`);
  console.log(`[sourceRegistry] implemented sources: ${statusCounts.implemented || 0}`);
  console.log(`[sourceRegistry] not implemented sources: ${statusCounts.not_implemented || 0}`);
  console.log(`[sourceRegistry] failed sources: ${failedSourceNames.size}`);
}

function buildPlannerDiagnostics({ rssResults, webpageResult, allItems = [], candidateItems = [] }) {
  const failedSources = [
    ...rssResults
      .filter((result) => result.items.length === 0 && result.errors?.length)
      .map((result) => ({
        sourceName: result.source,
        fetchMode: result.fetchMode || "rss",
        status: "fetch_failed",
        failureReason: result.errors.join(" | ")
      })),
    ...(webpageResult.diagnostics?.sources || [])
      .filter((result) => result.error)
      .map((result) => ({
        sourceName: result.source,
        fetchMode: "webpage",
        status: "fetch_failed",
        failureReason: result.error,
        fallbackStatus: result.fallbackStatus || "none"
      }))
  ];

  const skippedSources = [
    ...sources
      .filter((source) => !["rss", "webpage", "aggregator"].includes(source.fetchMode))
      .map((source) => ({
        sourceName: source.name,
        fetchMode: source.fetchMode,
        status: source.status || "not_implemented",
        reason: source.statusReason || "fetchMode not enabled in current fetcher"
      })),
    ...(webpageResult.diagnostics?.skippedSources || [])
      .map((source) => ({
        sourceName: source.name,
        fetchMode: source.fetchMode,
        status: source.status || "not_implemented",
        reason: source.reason
      }))
  ];

  return {
    failedSources,
    skippedSources,
    rawSourceCoverage: buildSourceCoverageSnapshot(allItems, { failedSources, skippedSources }),
    candidateSourceCoverage: buildSourceCoverageSnapshot(candidateItems, { failedSources, skippedSources })
  };
}

function buildSourceCoverageSnapshot(items, diagnostics = {}) {
  const counts = {
    P0: 0,
    "P0-social": 0,
    P1: 0,
    P2: 0,
    P3: 0,
    P4: 0,
    unknown: 0
  };

  for (const item of Array.isArray(items) ? items : []) {
    const priority = resolveDiagnosticPriority(item);
    counts[priority] = (counts[priority] || 0) + 1;
  }

  return {
    p0Official: counts.P0,
    p0Social: counts["P0-social"],
    p1Authoritative: counts.P1,
    p2Aihot: (Array.isArray(items) ? items : []).filter((item) => item.source === "AIHOT Virxact Selected" || item.sourcePriority === "P2").length,
    p3Domestic: counts.P3,
    p4Community: counts.P4,
    unknown: counts.unknown,
    skippedSources: diagnostics.skippedSources || [],
    failedSources: diagnostics.failedSources || []
  };
}

function resolveDiagnosticPriority(item) {
  const value = item?.source === "AIHOT Virxact Selected"
    ? item.originalSourcePriority || item.sourcePriority
    : item?.sourcePriority || item?.priority;
  const priority = String(value || "").trim();
  if (["P0", "P0-social", "P1", "P2", "P3", "P4"].includes(priority)) {
    return priority;
  }
  return "unknown";
}

function countBySource(items) {
  const counts = {};

  for (const item of items) {
    counts[item.source] = (counts[item.source] || 0) + 1;
  }

  return counts;
}

function formatCountMap(counts) {
  const entries = Object.entries(counts);
  if (entries.length === 0) {
    return "none";
  }

  return entries
    .sort((a, b) => b[1] - a[1])
    .map(([source, count]) => `${source}:${count}`)
    .join(", ");
}

function countByLabel(items) {
  const counts = {};

  for (const item of items) {
    counts[item.newsTimeWindowLabel] = (counts[item.newsTimeWindowLabel] || 0) + 1;
  }

  return counts;
}
