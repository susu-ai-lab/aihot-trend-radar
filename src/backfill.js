import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { fetchTodayNews } from "./tools/rssTool.js";
import { analyzeNewsWithModel } from "./tools/modelTool.js";
import { writeMarkdownReport } from "./tools/reportTool.js";
import { pushReportToFeishu } from "./tools/feishuTool.js";
import { inspect as inspectPlanner } from "./planner.js";
import { beijingDateParts } from "./date.js";

const BATCH_CONFIG = {
  morning: {
    slot: "0930",
    reportName: "早报",
    pushType: "早间版",
    targetTime: "09:30:00",
    reportType: "补录早报"
  },
  evening: {
    slot: "2030",
    reportName: "晚报",
    pushType: "晚间版",
    targetTime: "20:30:00",
    reportType: "补录晚报"
  }
};

export async function runBackfill(argv = []) {
  const options = parseBackfillArgs(argv);
  const batchConfig = BATCH_CONFIG[options.batch];
  const dateParts = buildTargetDateParts(options.date, batchConfig);
  const targetGeneratedAt = buildTargetGeneratedAt(options.date, options.batch);
  const reportPath = path.join(config.outputDir, "daily", `${options.date}-${batchConfig.reportName}.md`);

  if (await fileExists(reportPath)) {
    if (!options.force) {
      console.log(`[backfill] 该报告已存在，默认不覆盖：${reportPath}`);
      console.log("[backfill] 如需覆盖，请追加 --force。");
      return { skipped: true, reason: "report_exists", reportPath };
    }
    console.log(`[backfill] --force enabled, will overwrite: ${reportPath}`);
  }

  const material = await loadHistoricalNewsItems(options.date, batchConfig.slot);
  let rawNews = material.items;
  let dataSourceKind = material.kind;
  let dataSourceNote = material.note;
  let backfillConfidence = dataSourceKind === "historical" ? "medium" : "low";
  let backfillSourceMode = dataSourceKind === "historical" ? "historical-material" : "historical-mixed";
  let backfillSourceLabel = dataSourceKind === "historical" ? "历史素材" : "混合历史素材";
  let riskNote = "补录报告基于历史素材生成，可能无法完全还原目标时间段完整新闻池。";

  if (!rawNews.length) {
    console.log("[backfill] 未找到可复用历史素材，改用当前抓取器兜底。");
    rawNews = await fetchTodayNews();
    rawNews = filterNewsForTargetBatch(rawNews, options.date, options.batch);
    dataSourceKind = "live-fallback";
    backfillConfidence = "low";
    backfillSourceMode = "live-fallback";
    backfillSourceLabel = "当前抓取器兜底";
    riskNote = "未找到目标时间段历史素材，可能无法还原当时真实热点";
    dataSourceNote = "当前抓取器兜底。本报告为低可信补录版本，未找到目标时间段历史素材，可能无法还原当时真实热点。";
  } else {
    console.log(`[backfill] 使用历史素材：${material.files.join(", ")}，共 ${rawNews.length} 条。`);
  }

  rawNews = await removeRecentTop3Duplicates(rawNews, options.date, batchConfig.slot);

  const insufficientHistoricalMaterial = dataSourceKind === "live-fallback" && rawNews.length < 3;

  await inspectPlanner(rawNews, rawNews.diagnostics, {
    dateParts,
    slot: batchConfig.slot,
    generatedAt: targetGeneratedAt
  }).catch((error) => {
    console.error(`[backfill:planner] skipped: ${error.message}`);
  });

  const analysis = insufficientHistoricalMaterial
    ? buildInsufficientBackfillAnalysis()
    : await analyzeNewsWithModel(rawNews, {
      dateParts,
      generatedAt: targetGeneratedAt,
      pushType: batchConfig.pushType
    });

  const filePath = await writeMarkdownReport({
    analysis,
    rawNews,
    generatedAt: new Date(),
    dateParts,
    slot: batchConfig.slot,
    reportMeta: {
      type: dataSourceKind === "live-fallback" ? "补录版" : batchConfig.reportType,
      reportType: "backfill",
      backfillConfidence,
      backfillSourceMode,
      backfillSourceLabel,
      shouldUseForWeeklySummary: dataSourceKind !== "live-fallback",
      shouldUseForContentGeneration: dataSourceKind !== "live-fallback",
      backfilledAt: formatBeijingTimestamp(new Date()),
      targetDate: options.date,
      dataSourceKind,
      dataSourceNote,
      riskNote,
      insufficientHistoricalMaterial
    }
  });

  let pushResult = { skipped: true, reason: "backfill default: push disabled" };
  if (options.push) {
    pushResult = await pushReportToFeishu({ filePath, analysis });
  }

  logBackfillResult({ rawNews, analysis, filePath, pushResult, options });
  return { rawNews, analysis, filePath, pushResult };
}

function parseBackfillArgs(argv) {
  const parsed = {
    date: "",
    batch: "",
    force: false,
    push: false
  };

  for (const arg of argv) {
    if (arg.startsWith("--date=")) {
      parsed.date = arg.slice("--date=".length).trim();
    } else if (arg.startsWith("--batch=")) {
      parsed.batch = arg.slice("--batch=".length).trim();
    } else if (arg === "--force") {
      parsed.force = true;
    } else if (arg === "--push") {
      parsed.push = true;
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(parsed.date)) {
    throw new Error("backfill requires --date=YYYY-MM-DD");
  }

  if (!BATCH_CONFIG[parsed.batch]) {
    throw new Error("backfill requires --batch=morning or --batch=evening");
  }

  return parsed;
}

function buildTargetDateParts(date, batchConfig) {
  return {
    date,
    time: batchConfig.targetTime,
    displayDate: `${date.slice(0, 4)}年${date.slice(5, 7)}月${date.slice(8, 10)}日`
  };
}

function buildTargetGeneratedAt(date, batch) {
  const utcTime = batch === "morning" ? "01:30:00.000Z" : "12:30:00.000Z";
  return new Date(`${date}T${utcTime}`);
}

function filterNewsForTargetBatch(items, date, batch) {
  const window = getTargetBatchWindow(date, batch);
  const filtered = (Array.isArray(items) ? items : []).filter((item) => {
    const publishedAt = new Date(item.publishedAt || "");
    if (Number.isNaN(publishedAt.getTime())) {
      return false;
    }
    return publishedAt >= window.start && publishedAt <= window.end;
  });

  console.log(`[backfill] live-fallback time filter: ${items.length} -> ${filtered.length} (${window.label})`);
  return filtered;
}

function getTargetBatchWindow(date, batch) {
  if (batch === "morning") {
    const previousDate = offsetDate(date, -1);
    return {
      start: new Date(`${previousDate}T20:30:00+08:00`),
      end: new Date(`${date}T12:00:00+08:00`),
      label: `${previousDate} 20:30 - ${date} 12:00 Asia/Shanghai`
    };
  }

  return {
    start: new Date(`${date}T12:00:00+08:00`),
    end: new Date(`${date}T23:59:59+08:00`),
    label: `${date} 12:00 - ${date} 23:59 Asia/Shanghai`
  };
}

function offsetDate(date, offsetDays) {
  const value = new Date(`${date}T00:00:00+08:00`);
  value.setUTCDate(value.getUTCDate() + offsetDays);
  return value.toISOString().slice(0, 10);
}

async function removeRecentTop3Duplicates(items, targetDate, slot) {
  const top3Keys = await loadRecentTop3Keys(targetDate, slot);
  if (!top3Keys.size) {
    return items;
  }

  const output = [];
  let removed = 0;

  for (const item of items) {
    if (isRecentTop3Duplicate(item, top3Keys)) {
      removed += 1;
      continue;
    }
    output.push(item);
  }

  if (removed > 0) {
    console.log(`[backfill] removed recent Top3 duplicates: ${removed}`);
  }

  return output;
}

async function loadRecentTop3Keys(targetDate, slot) {
  const libraryDir = path.join(config.rootDir, "data", "news-library");
  const allowedDates = new Set([offsetDate(targetDate, -1), offsetDate(targetDate, -2), offsetDate(targetDate, -3)]);
  const includeSameDayMorning = slot === "2030";
  const keys = new Set();

  let names = [];
  try {
    names = await fs.readdir(libraryDir);
  } catch (error) {
    if (error.code === "ENOENT") {
      return keys;
    }
    throw error;
  }

  for (const name of names) {
    const match = name.match(/^(\d{4}-\d{2}-\d{2})-(\d{4})\.json$/);
    const date = match?.[1];
    const fileSlot = match?.[2];
    const isRecentDay = date && allowedDates.has(date);
    const isSameDayMorning = includeSameDayMorning && date === targetDate && fileSlot === "0930";
    if (!date || (!isRecentDay && !isSameDayMorning)) {
      continue;
    }

    const payload = await readJsonFile(path.join(libraryDir, name));
    for (const item of payload.items || []) {
      if (item.selectedLevel !== "top3") {
        continue;
      }
      if (item.url) keys.add(`url:${item.url}`);
      if (item.title) keys.add(`title:${normalizeTitle(item.title)}`);
    }
  }

  return keys;
}

function isRecentTop3Duplicate(item, keys) {
  return Boolean(
    (item.url && keys.has(`url:${item.url}`)) ||
    (item.title && keys.has(`title:${normalizeTitle(item.title)}`))
  );
}

function normalizeTitle(value) {
  return String(value || "").replace(/\s+/g, "").toLowerCase();
}

async function loadHistoricalNewsItems(date, slot) {
  const libraryDir = path.join(config.rootDir, "data", "news-library");
  const exactFile = path.join(libraryDir, `${date}-${slot}.json`);

  if (await fileExists(exactFile)) {
    const payload = await readJsonFile(exactFile);
    return {
      kind: "historical",
      files: [exactFile],
      items: libraryItemsToNews(payload?.items, date, slot),
      note: `历史素材（${path.basename(exactFile)}）。本报告为补录版本，基于已沉淀素材重新生成，可能无法完全还原当时完整新闻池。`
    };
  }

  const files = await listSameDayLibraryFiles(libraryDir, date);
  if (!files.length) {
    return {
      kind: "none",
      files: [],
      items: [],
      note: "未找到历史素材。"
    };
  }

  const payloads = await Promise.all(files.map(readJsonFile));
  const items = payloads.flatMap((payload) => libraryItemsToNews(payload?.items, date, slot));

  return {
    kind: "historical_same_day",
    files,
    items: dedupeNewsItems(items),
    note: `历史素材（同日 news-library：${files.map((file) => path.basename(file)).join("、")}）。本报告为补录版本，可能混合早晚批次素材，无法完全还原目标时间窗口。`
  };
}

async function listSameDayLibraryFiles(libraryDir, date) {
  try {
    const names = await fs.readdir(libraryDir);
    return names
      .filter((name) => name.startsWith(`${date}-`) && name.endsWith(".json"))
      .sort()
      .map((name) => path.join(libraryDir, name));
  } catch (error) {
    if (error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

function libraryItemsToNews(items, date, slot) {
  if (!Array.isArray(items)) {
    return [];
  }

  return items
    .filter((item) => item?.title)
    .map((item, index) => ({
      source: item.sourceName || "news-library",
      sourcePriority: item.sourcePriority || "",
      sourceType: item.sourceType || "",
      originalSource: item.originalSource || "",
      originalSourcePriority: item.originalSourcePriority || "",
      title: item.title || "",
      summary: item.summary || item.industryJudgement || "",
      url: item.url || "",
      publishedAt: item.publishedAt || buildFallbackPublishedAt(date, slot, index),
      field: item.field || "",
      factStatus: item.factStatus || "",
      tags: item.tags || [],
      selectedLevel: item.selectedLevel || "",
      fetchMode: "news-library"
    }));
}

function buildFallbackPublishedAt(date, slot, index) {
  const base = slot === "0930" ? "01:30" : "12:30";
  const minuteOffset = String(index % 30).padStart(2, "0");
  return new Date(`${date}T${base.slice(0, 3)}${minuteOffset}:00.000Z`).toISOString();
}

function dedupeNewsItems(items) {
  const seen = new Set();
  const output = [];

  for (const item of items) {
    const key = item.url || item.title;
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    output.push(item);
  }

  return output;
}

function buildInsufficientBackfillAnalysis() {
  return {
    summarySentence: "历史素材不足，无法可靠还原该批次报告。",
    overview: [],
    hotspots: [],
    actionAdvice: {
      tryNow: ["暂无。"],
      learnNext: ["建议等待下一次正式日报。"],
      watchOnly: ["该补录批次不建议作为正式日报使用。"]
    },
    ordinaryOpportunities: {
      noAnxiety: ["无需根据该补录报告行动。"]
    },
    opportunityInsights: {},
    downgradedOrExcludedItems: [],
    trendSummary: {
      coreTrend: "历史素材不足，无法形成可靠趋势判断。",
      applicationDirection: "历史素材不足。",
      domesticInternationalDiff: "历史素材不足。",
      watchList: ["等待正式日报或重新补充历史素材。"],
      suggestions: "不要将该补录报告用于周报总结或文案生成。"
    }
  };
}

async function readJsonFile(filePath) {
  const content = await fs.readFile(filePath, "utf8");
  return JSON.parse(content);
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function formatBeijingTimestamp(date) {
  const parts = beijingDateParts(date);
  return `${parts.date} ${parts.time} Asia/Shanghai`;
}

function logBackfillResult({ rawNews, analysis, filePath, pushResult, options }) {
  console.log(`[backfill] done: ${options.date} ${options.batch}`);
  console.log(`[backfill] fetched/materialized ${rawNews.length} news, wrote ${analysis.hotspots.length} AI observations to ${filePath}`);

  if (pushResult.skipped) {
    console.log(`[backfill:push] skipped: ${pushResult.reason}`);
  } else {
    console.log(`[backfill:push] sent via ${pushResult.channel || "configured channel"}`);
  }
}
