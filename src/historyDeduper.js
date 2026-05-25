import fs from "fs/promises";
import path from "path";
import { config } from "./config.js";
import { beijingDateParts } from "./date.js";

const RECENT_DAYS = 3;
const TOP3_LEVEL = "top3";
const TITLE_SIMILARITY_THRESHOLD = 0.82;
const CONTINUED_DEVELOPMENT_PATTERN = /新进展|后续|更新|升级|正式发布|正式上线|开放\s*API|API\s*开放|价格公布|定价|客户案例|官方确认|公测|新增|财报|融资完成|获批|发布结果|完成收购|达成协议|进入下一阶段|扩大开放|开始推送/i;

export async function applyHistoryDeduper(newsItems = [], options = {}) {
  console.log("[historyDeduper] start");

  const generatedAt = options.generatedAt || new Date();
  const dateParts = options.dateParts || beijingDateParts(generatedAt);
  const slot = options.slot || dateParts.time.slice(0, 5).replace(":", "");
  const historyItems = await readRecentHistoryItems(dateParts.date);
  const enrichedItems = newsItems.map((item) => enrichWithHistory(item, historyItems));

  preserveDiagnostics(enrichedItems, newsItems);

  const report = buildDiagnosticReport({ dateParts, slot, historyItems, enrichedItems });
  const filePath = await saveDiagnosticReport(report, dateParts.date, slot);

  console.log(`[historyDeduper] saved: ${filePath}`);
  console.log(`[historyDeduper] done items=${enrichedItems.length} historyItems=${historyItems.length} repeated=${report.summary.seenRecently} continued=${report.summary.continuedDevelopment} blockedTop3=${report.summary.blockedTop3}`);

  return enrichedItems;
}

async function readRecentHistoryItems(currentDate) {
  const libraryDir = path.join(config.rootDir, "data", "news-library");
  const currentDay = toDayNumber(currentDate);

  let files = [];
  try {
    files = await fs.readdir(libraryDir);
  } catch (error) {
    if (error.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const jsonFiles = files
    .filter((file) => /^\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(file))
    .map((file) => ({ file, date: file.slice(0, 10), batch: file.slice(11, 15) }))
    .filter(({ date }) => {
      const diff = currentDay - toDayNumber(date);
      return diff >= 0 && diff <= RECENT_DAYS;
    })
    .sort((a, b) => `${b.date}-${b.batch}`.localeCompare(`${a.date}-${a.batch}`));

  const historyItems = [];
  for (const fileInfo of jsonFiles) {
    const filePath = path.join(libraryDir, fileInfo.file);
    let parsed;
    try {
      parsed = JSON.parse(await fs.readFile(filePath, "utf8"));
    } catch (error) {
      console.warn(`[historyDeduper] skip invalid library file ${fileInfo.file}: ${error.message}`);
      continue;
    }

    const items = Array.isArray(parsed.items) ? parsed.items : Array.isArray(parsed.newsItems) ? parsed.newsItems : [];
    for (const item of items) {
      historyItems.push({
        ...item,
        historyFile: fileInfo.file,
        historyFilePath: filePath,
        historyReportPath: `data/news-library/${fileInfo.file}`,
        historyDate: fileInfo.date,
        historyBatch: fileInfo.batch
      });
    }
  }

  return historyItems;
}

function enrichWithHistory(item, historyItems) {
  const match = findBestHistoryMatch(item, historyItems);

  if (!match) {
    return {
      ...item,
      historyStatus: "new",
      firstSeenAt: "",
      firstSeenReport: "",
      previousSelectedLevel: "",
      duplicateRisk: "low",
      historyDedupReason: "最近 3 天未命中相同 URL 或相似标题。",
      shouldDownrank: false,
      shouldBlockTop3: false
    };
  }

  const previous = match.item;
  const previousSelectedLevel = previous.selectedLevel || "archived";
  const wasTop3 = previousSelectedLevel === TOP3_LEVEL;
  const continued = isContinuedDevelopment(item, previous, match);

  return {
    ...item,
    historyStatus: continued ? "continued_development" : "seen_recently",
    firstSeenAt: `${previous.historyDate}-${previous.historyBatch}`,
    firstSeenReport: previous.historyReportPath,
    previousSelectedLevel,
    duplicateRisk: wasTop3 ? "high" : "medium",
    historyDedupReason: buildHistoryReason({ match, wasTop3, continued }),
    shouldDownrank: !continued,
    shouldBlockTop3: wasTop3 && !continued
  };
}

function findBestHistoryMatch(item, historyItems) {
  const currentUrl = normalizeUrl(item.url);
  const currentTitle = item.title || "";
  let bestMatch = null;

  for (const historyItem of historyItems) {
    const historyUrl = normalizeUrl(historyItem.url);
    if (currentUrl && historyUrl && currentUrl === historyUrl) {
      return { item: historyItem, score: 1, matchType: "url" };
    }

    const score = titleSimilarity(currentTitle, historyItem.title || "");
    if (score >= TITLE_SIMILARITY_THRESHOLD && (!bestMatch || score > bestMatch.score)) {
      bestMatch = { item: historyItem, score, matchType: "title" };
    }
  }

  return bestMatch;
}

function isContinuedDevelopment(current, previous, match) {
  const text = [current.title, current.summary, current.industryEvent, current.recommendationReason, current.factStatus].filter(Boolean).join(" ");
  if (CONTINUED_DEVELOPMENT_PATTERN.test(text)) {
    return true;
  }

  const currentPublished = Date.parse(current.publishedAt || "");
  const previousPublished = Date.parse(previous.publishedAt || "");
  const currentTitle = canonicalTitle(current.title || "");
  const previousTitle = canonicalTitle(previous.title || "");

  return Number.isFinite(currentPublished)
    && Number.isFinite(previousPublished)
    && currentPublished > previousPublished
    && currentTitle !== previousTitle
    && match.score >= TITLE_SIMILARITY_THRESHOLD;
}

function buildHistoryReason({ match, wasTop3, continued }) {
  const report = match.item.historyReportPath;
  const selectedLevel = match.item.selectedLevel || "archived";

  if (continued) {
    return `命中最近 3 天历史新闻（${report}，此前为 ${selectedLevel}），但当前标题/摘要包含明确新进展信号，标记为持续发酵。`;
  }
  if (wasTop3) {
    return `命中最近 3 天已进入 Top3 的历史新闻（${report}），默认阻止再次进入 Top3。`;
  }
  return `命中最近 3 天历史新闻（${report}，此前为 ${selectedLevel}），建议降权，避免重复占用重点位置。`;
}

function buildDiagnosticReport({ dateParts, slot, historyItems, enrichedItems }) {
  const items = enrichedItems.map((item) => ({
    title: item.title || "",
    url: item.url || "",
    sourceName: item.sourceName || item.source || "",
    sourcePriority: item.sourcePriority || "",
    selectedLevel: item.selectedLevel || "",
    historyStatus: item.historyStatus,
    firstSeenAt: item.firstSeenAt,
    firstSeenReport: item.firstSeenReport,
    previousSelectedLevel: item.previousSelectedLevel,
    duplicateRisk: item.duplicateRisk,
    historyDedupReason: item.historyDedupReason,
    shouldDownrank: item.shouldDownrank,
    shouldBlockTop3: item.shouldBlockTop3
  }));

  return {
    agent: "History Deduper",
    version: "v1",
    generatedAt: `${dateParts.date} ${dateParts.time}`,
    date: dateParts.date,
    batch: slot,
    lookbackDays: RECENT_DAYS,
    historyItemsCount: historyItems.length,
    summary: {
      total: items.length,
      newItems: items.filter((item) => item.historyStatus === "new").length,
      seenRecently: items.filter((item) => item.historyStatus === "seen_recently").length,
      continuedDevelopment: items.filter((item) => item.historyStatus === "continued_development").length,
      downranked: items.filter((item) => item.shouldDownrank).length,
      blockedTop3: items.filter((item) => item.shouldBlockTop3).length
    },
    items
  };
}

async function saveDiagnosticReport(report, date, slot) {
  const outputDir = path.join(config.rootDir, "data", "history-dedup");
  await fs.mkdir(outputDir, { recursive: true });
  const filePath = path.join(outputDir, `${date}-${slot}.json`);
  await fs.writeFile(filePath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return filePath;
}

function normalizeUrl(url = "") {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    parsed.search = "";
    return parsed.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return String(url).split("#")[0].split("?")[0].replace(/\/$/, "").toLowerCase();
  }
}

function titleSimilarity(a = "", b = "") {
  const left = canonicalTitle(a);
  const right = canonicalTitle(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  if ((left.length >= 12 || right.length >= 12) && (left.includes(right) || right.includes(left))) return 0.95;

  const leftShingles = makeShingles(left);
  const rightShingles = makeShingles(right);
  if (!leftShingles.size || !rightShingles.size) return 0;

  let intersection = 0;
  for (const shingle of leftShingles) {
    if (rightShingles.has(shingle)) intersection += 1;
  }

  return intersection / Math.max(leftShingles.size, rightShingles.size);
}

function canonicalTitle(title = "") {
  return String(title)
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

function makeShingles(text) {
  const size = /[\u4e00-\u9fff]/.test(text) ? 2 : 3;
  const result = new Set();
  if (text.length <= size) {
    result.add(text);
    return result;
  }
  for (let index = 0; index <= text.length - size; index += 1) {
    result.add(text.slice(index, index + size));
  }
  return result;
}

function preserveDiagnostics(enrichedItems, originalItems) {
  if (originalItems.diagnostics) enrichedItems.diagnostics = originalItems.diagnostics;
  if (originalItems.backfillExecution) enrichedItems.backfillExecution = originalItems.backfillExecution;
  if (originalItems.unresolvedGaps) enrichedItems.unresolvedGaps = originalItems.unresolvedGaps;
}

function toDayNumber(dateText) {
  const [year, month, day] = String(dateText).slice(0, 10).split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
}
