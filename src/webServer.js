import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { sources } from "./sources.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webDir = path.resolve(__dirname, "..", "web");
const port = Number.parseInt(process.env.PORT || "3003", 10);

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);

    if (url.pathname === "/api/dashboard") {
      const data = await buildDashboardPayload(url.searchParams.get("report"));
      return sendJson(response, data);
    }

    if (url.pathname.startsWith("/api/report/")) {
      const reportName = decodeURIComponent(url.pathname.replace("/api/report/", ""));
      const data = await buildDashboardPayload(reportName);
      return sendJson(response, data);
    }

    return serveStatic(url.pathname, response);
  } catch (error) {
    console.error("[web] request failed", error);
    sendJson(response, { error: error.message }, 500);
  }
});

server.listen(port, () => {
  console.log(`[web] AIHOT dashboard running at http://localhost:${port}`);
});

async function serveStatic(pathname, response) {
  const normalizedPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.join(webDir, normalizedPath);
  const relative = path.relative(webDir, filePath);

  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    response.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end("Not found");
  }
}

async function buildDashboardPayload(requestedReportName) {
  const reports = await listDailyReports();
  const selectedReport = selectReport(reports, requestedReportName);
  const library = await readMatchingLibrary(selectedReport);
  const planner = await readLatestPlanner(selectedReport);
  const credibility = await readMatchingDiagnostic("credibility", selectedReport);
  const historyDedup = await readMatchingDiagnostic("history-dedup", selectedReport);
  const candidateQuality = await readMatchingDiagnostic("candidate-quality", selectedReport);
  const localPrefilter = await readMatchingDiagnostic("local-prefilter", selectedReport);
  const selectionEvaluator = await readMatchingDiagnostic("selection-evaluator", selectedReport);
  const agentTrace = await readMatchingDiagnostic("agent-runs", selectedReport);

  return {
    generatedAt: new Date().toISOString(),
    notice: "页面展示最近一次 npm run once 生成的数据，不是实时联网抓取。",
    currentReport: selectedReport,
    reports: reports.slice(0, 5),
    summary: extractSummary(selectedReport?.markdown),
    stats: buildStats(library),
    items: library?.items || [],
    sourceItems: getPlannerDetailItems(planner, library),
    sourceRegistry: buildSourceRegistry({ planner, library }),
    planner,
    credibility,
    historyDedup,
    candidateQuality,
    localPrefilter,
    selectionEvaluator,
    agentRun: agentTrace?.data ? buildAgentRunFromTrace(agentTrace) : buildAgentRun({ selectedReport, library, planner, credibility, historyDedup, candidateQuality, localPrefilter, selectionEvaluator }),
    tagDistribution: buildTagDistribution(library?.items || [])
  };
}

function buildSourceRegistry({ planner, library }) {
  const visibleItems = getPlannerDetailItems(planner, library);
  const failedByName = new Map((planner?.sourceCoverage?.failedSources || [])
    .map((item) => [item.sourceName, item]));
  const skippedByName = new Map((planner?.sourceCoverage?.skippedSources || [])
    .map((item) => [item.sourceName, item]));

  return sources.map((source) => {
    const failed = failedByName.get(source.name);
    const skipped = skippedByName.get(source.name);
    const matchedItems = visibleItems.filter((item) => getItemSourceName(item) === source.name);
    const status = failed?.status || skipped?.status || source.status || "not_implemented";
    const reason = failed?.failureReason || skipped?.reason || source.statusReason || source.notes || "";

    return {
      sourceName: source.name,
      url: source.url,
      sourcePriority: source.priority,
      sourceType: source.sourceType,
      fetchMode: source.fetchMode,
      status,
      rawItems: Number.isFinite(source.rawItems) ? source.rawItems : null,
      candidateItems: matchedItems.length,
      lastError: failed?.failureReason || "",
      reason,
      notes: source.notes || "",
      topics: source.topics || [],
      items: matchedItems.map((item) => ({
        title: item.title,
        url: item.url,
        summary: item.summary,
        publishedAt: item.publishedAt,
        sourceName: getItemSourceName(item),
        sourcePriority: item.sourcePriority || item.originalSourcePriority || source.priority,
        sourceType: item.sourceType || item.originalSourceType || source.sourceType,
        factStatus: item.factStatus,
        selectedLevel: item.selectedLevel,
        tags: item.tags || []
      })),
      zeroCandidateReason: getZeroCandidateReason({ status, failed, skipped, matchedItems, source })
    };
  });
}

function getItemSourceName(item) {
  return item.sourceName || item.source || "";
}

function getZeroCandidateReason({ status, failed, skipped, matchedItems, source }) {
  if (matchedItems.length > 0) return "";
  if (failed) return "抓取失败";
  if (skipped) return skipped.reason || "已配置但未实现";
  if (status === "not_implemented") return source.statusReason || "已配置但暂未实现";
  if (status === "requires_api") return "需要 API";
  if (status === "requires_subscription") return "需要订阅";
  if (status === "requires_login") return "需要登录";
  if (status === "implemented") return "本地 JSON 未保存该源候选明细，可能无入选、超出时间窗口或被去重";
  return "暂无可展示明细";
}

function getPlannerDetailItems(planner, library) {
  const candidates = planner?.candidateItems || planner?.items || planner?.newsItems;
  return Array.isArray(candidates) && candidates.length ? candidates : library?.items || [];
}

async function listDailyReports() {
  const dailyDir = path.join(config.outputDir, "daily");
  const files = await fs.readdir(dailyDir).catch(() => []);
  const reports = await Promise.all(files
    .filter((file) => file.endsWith(".md"))
    .map(async (file) => {
      const filePath = path.join(dailyDir, file);
      const stat = await fs.stat(filePath);
      const markdown = await fs.readFile(filePath, "utf8").catch(() => "");
      const match = file.match(/^(\d{4}-\d{2}-\d{2})-(早报|晚报)\.md$/);
      return {
        name: file.replace(/\.md$/, ""),
        file,
        filePath,
        date: match?.[1] || "",
        batchName: match?.[2] || "",
        batch: match?.[2] === "晚报" ? "2030" : "0930",
        updatedAt: stat.mtime.toISOString(),
        markdown
      };
    }));

  return reports.sort(compareReportsByDateAndBatch);
}

function compareReportsByDateAndBatch(a, b) {
  const dateCompare = String(b.date || "").localeCompare(String(a.date || ""));
  if (dateCompare !== 0) {
    return dateCompare;
  }

  return getBatchSortOrder(a) - getBatchSortOrder(b);
}

function getBatchSortOrder(report) {
  if (report.batchName === "晚报" || report.batch === "2030") {
    return 0;
  }

  if (report.batchName === "早报" || report.batch === "0930") {
    return 1;
  }

  return 2;
}

function selectReport(reports, requestedReportName) {
  if (!reports.length) return null;
  if (!requestedReportName) return reports[0];
  const normalized = requestedReportName.replace(/\.md$/, "");
  return reports.find((report) => report.name === normalized || report.file === requestedReportName) || reports[0];
}

async function readMatchingLibrary(report) {
  if (!report?.date) return null;
  const filePath = path.join(config.rootDir, "data", "news-library", `${report.date}-${report.batch}.json`);
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return {
      date: report.date,
      batch: report.batch,
      rawNewsCount: 0,
      items: []
    };
  }
}

async function readMatchingDiagnostic(dirname, report) {
  if (!report?.date) return null;
  const dir = path.join(config.rootDir, "data", dirname);
  const files = await fs.readdir(dir).catch(() => []);
  const exact = `${report.date}-${report.batch}.json`;
  const exactPath = path.join(dir, exact);

  if (files.includes(exact)) {
    return readDiagnosticFile(exactPath, exact);
  }

  const candidates = await Promise.all(files
    .filter((file) => file.endsWith(".json") && file.startsWith(report.date))
    .map(async (file) => {
      const filePath = path.join(dir, file);
      const stat = await fs.stat(filePath);
      return { file, filePath, mtimeMs: stat.mtimeMs };
    }));

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (!candidates.length) return null;
  return readDiagnosticFile(candidates[0].filePath, candidates[0].file);
}

async function readDiagnosticFile(filePath, file) {
  try {
    return {
      file,
      filePath,
      data: JSON.parse(await fs.readFile(filePath, "utf8"))
    };
  } catch {
    return null;
  }
}

function buildAgentRunFromTrace(agentTrace) {
  const data = agentTrace.data || {};
  return {
    reportName: data.reportPath ? path.basename(data.reportPath, ".md") : [data.date, data.batch].filter(Boolean).join("-"),
    generatedAt: data.generatedAt || "",
    status: data.status || "unknown",
    goal: data.goal || "",
    quality: data.quality || {},
    reflection: data.reflection || {},
    diagnostics: { agentTraceFile: agentTrace.file },
    stateMachine: data.stateMachine || null,
    steps: (data.steps || []).map((step) => ({
      key: step.key,
      name: step.name,
      status: step.status,
      summary: step.summary,
      detail: step.detail || {},
      at: step.at
    }))
  };
}

function buildAgentRun({ selectedReport, library, planner, credibility, historyDedup, candidateQuality, localPrefilter, selectionEvaluator }) {
  const plannerData = planner || {};
  const credibilityData = credibility?.data || {};
  const historyData = historyDedup?.data || {};
  const qualityData = candidateQuality?.data || {};
  const evaluatorData = selectionEvaluator?.data || {};
  const items = library?.items || [];
  const sourceCoverage = plannerData.candidateSourceCoverage || plannerData.sourceCoverage || {};
  const backfillExecution = plannerData.backfillExecution || {};

  const steps = [
    {
      key: "fetch",
      name: "信源抓取",
      status: library ? "done" : "missing",
      summary: library ? `原始新闻 ${library.rawNewsCount || 0} 条，入选观察 ${items.length} 条` : "未找到 news-library 数据",
      detail: { rawNewsCount: library?.rawNewsCount || 0, selectedCount: items.length }
    },
    {
      key: "planner",
      name: "Planner v2",
      status: planner ? "done" : "missing",
      summary: planner ? `补查计划 ${(planner.backfillPlan || []).length} 条，主题覆盖 ${Object.keys(planner.topicCoverage || {}).length} 类` : "未找到 planner 诊断",
      detail: {
        plannerVersion: planner?.plannerVersion || planner?.version || "",
        sourceCoverage,
        topicCoverage: planner?.topicCoverage || {},
        backfillPlan: planner?.backfillPlan || []
      }
    },
    {
      key: "backfill",
      name: "补查执行",
      status: planner ? ((backfillExecution.executed || 0) > 0 ? "done" : "idle") : "missing",
      summary: planner ? `执行 ${backfillExecution.executed || 0} 个计划，新增 ${backfillExecution.addedCandidates || 0} 条候选` : "未找到补查执行记录",
      detail: { backfillExecution, unresolvedGaps: planner?.unresolvedGaps || [] }
    },
    {
      key: "credibility",
      name: "Credibility Agent",
      status: credibility ? "done" : "missing",
      summary: credibility ? `可信度预判 ${credibilityData.summary?.total || credibilityData.items?.length || 0} 条` : "未找到可信度诊断",
      detail: credibilityData
    },
    {
      key: "historyDedup",
      name: "History Deduper",
      status: historyDedup ? "done" : "missing",
      summary: historyDedup ? `重复 ${historyData.summary?.seenRecently || 0} 条，持续发酵 ${historyData.summary?.continuedDevelopment || 0} 条，阻止 Top3 ${historyData.summary?.blockedTop3 || 0} 条` : "未找到历史去重诊断",
      detail: historyData
    },
    {
      key: "qualityGate",
      name: "Candidate Quality Gate",
      status: candidateQuality ? "done" : "missing",
      summary: candidateQuality ? `高 ${qualityData.summary?.high || 0} 条，中 ${qualityData.summary?.medium || 0} 条，阻止 Top3 ${qualityData.summary?.blockedTop3 || 0} 条` : "未找到候选质量门禁诊断",
      detail: qualityData
    },
    {
      key: "localPrefilter",
      name: "Local Prefilter",
      status: localPrefilter ? "done" : "missing",
      summary: localPrefilter ? `DeepSeek 输入 ${localPrefilter.data?.inputCount || 0} -> ${localPrefilter.data?.selectedCount || 0} 条` : "未找到本地预筛选诊断",
      detail: localPrefilter?.data || {}
    },
    {
      key: "ranking",
      name: "Candidate Ranking",
      status: items.length ? "done" : "missing",
      summary: items.length ? `最终沉淀 ${items.length} 条，Top3 ${items.filter((item) => item.selectedLevel === "top3").length} 条` : "未找到最终候选结果",
      detail: { top3: items.filter((item) => item.selectedLevel === "top3").map((item) => item.title), watchlist: items.filter((item) => item.selectedLevel !== "top3").map((item) => item.title) }
    },
    {
      key: "selectionEvaluator",
      name: "Selection Evaluator",
      status: selectionEvaluator ? "done" : "missing",
      summary: selectionEvaluator ? `质量分 ${evaluatorData.overallScore ?? "--"}，问题 ${(evaluatorData.issues || []).length} 个` : "未找到选择复盘诊断",
      detail: evaluatorData
    },
    {
      key: "report",
      name: "报告沉淀",
      status: selectedReport ? "done" : "missing",
      summary: selectedReport ? `已生成 ${selectedReport.name}` : "未找到日报文件",
      detail: { reportName: selectedReport?.name || "", filePath: selectedReport?.filePath || "", updatedAt: selectedReport?.updatedAt || "" }
    }
  ];

  return {
    reportName: selectedReport?.name || "",
    generatedAt: new Date().toISOString(),
    diagnostics: {
      plannerFile: plannerData.file || "",
      credibilityFile: credibility?.file || "",
      historyDedupFile: historyDedup?.file || "",
      candidateQualityFile: candidateQuality?.file || "",
      localPrefilterFile: localPrefilter?.file || "",
      selectionEvaluatorFile: selectionEvaluator?.file || ""
    },
    steps
  };
}

async function readLatestPlanner(report) {
  const plannerDir = path.join(config.rootDir, "data", "planner");
  const files = await fs.readdir(plannerDir).catch(() => []);
  const candidates = await Promise.all(files
    .filter((file) => file.endsWith(".json"))
    .filter((file) => !report?.date || file.startsWith(report.date))
    .map(async (file) => {
      const filePath = path.join(plannerDir, file);
      const stat = await fs.stat(filePath);
      return { file, filePath, mtimeMs: stat.mtimeMs };
    }));

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (!candidates.length) return null;

  try {
    return JSON.parse(await fs.readFile(candidates[0].filePath, "utf8"));
  } catch {
    return null;
  }
}

function extractSummary(markdown = "") {
  const match = markdown.match(/## 一句话总览\s+([\s\S]*?)(?:\n## |\n# |$)/);
  return match?.[1]?.trim() || "暂无一句话总览。";
}

function buildStats(library) {
  const items = library?.items || [];
  return {
    rawNewsCount: library?.rawNewsCount || 0,
    selectedCount: items.length,
    top3Count: items.filter((item) => item.selectedLevel === "top3").length,
    watchlistCount: items.filter((item) => item.selectedLevel === "watchlist").length
  };
}

function buildTagDistribution(items) {
  const counts = {};
  for (const item of items) {
    for (const tag of item.tags || []) {
      const key = String(tag || "").trim();
      if (!key) continue;
      counts[key] = (counts[key] || 0) + 1;
    }
  }

  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 16)
    .map(([tag, count]) => ({ tag, count }));
}

function sendJson(response, data, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(data));
}
