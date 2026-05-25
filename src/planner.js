import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { beijingDateParts } from "./date.js";
import { logModelRoute } from "./modelRouter.js";

const TOPIC_DEFINITIONS = [
  {
    key: "大模型",
    label: "大模型 / 模型公司格局",
    patterns: [/大模型|模型公司|OpenAI|Anthropic|Claude|GPT|Gemini|DeepSeek|Qwen|通义|Kimi|Moonshot|智谱|Llama|Mistral/i],
    queries: ["OpenAI model update", "Anthropic Claude news", "DeepSeek Qwen Kimi 大模型 最新"]
  },
  {
    key: "Agent",
    label: "Agent / 工作流自动化",
    patterns: [/Agent|智能体|工作流|workflow|automation|自动化|工具调用|tool use|computer use/i],
    queries: ["AI Agent workflow latest", "enterprise agent automation", "Agent 工具调用 工作流"]
  },
  {
    key: "算力",
    label: "算力 / 芯片 / 数据中心",
    patterns: [/算力|芯片|GPU|NVIDIA|英伟达|数据中心|电力|server|inference|推理成本|CUDA|HBM/i],
    queries: ["AI data center power Reuters", "NVIDIA AI chip data center", "AI 算力 数据中心 电力"]
  },
  {
    key: "商业化融资",
    label: "商业化 / 融资 / 企业采购",
    patterns: [/商业化|订阅|付费|API 定价|企业采购|融资|并购|估值|收入|enterprise|pricing|subscription/i],
    queries: ["AI commercialization pricing enterprise", "AI funding acquisition Reuters", "AI 企业采购 订阅 付费"]
  },
  {
    key: "政策安全",
    label: "政策 / 安全 / 监管",
    patterns: [/政策|监管|合规|版权|安全|隐私|伦理|对齐|safety|policy|regulation|copyright|privacy/i],
    queries: ["AI safety regulation policy", "AI copyright privacy regulation", "AI 安全 监管 政策"]
  },
  {
    key: "AI编程",
    label: "AI 编程 / 开发者生态",
    patterns: [/AI编程|编程|代码|开发者|GitHub|Copilot|Claude Code|Cursor|devtools|developer|code/i],
    queries: ["AI coding developer tools GitHub", "Claude Code GitHub Copilot latest", "AI 编程 开发者工具"]
  },
  {
    key: "AI办公",
    label: "AI 办公 / 企业服务",
    patterns: [/AI办公|办公|企业服务|SaaS|Microsoft 365|Google Workspace|CRM|客服|销售|协作|enterprise software/i],
    queries: ["AI office enterprise SaaS latest", "Microsoft 365 AI enterprise", "AI 办公 企业服务"]
  },
  {
    key: "AI硬件",
    label: "AI 硬件 / 端侧 AI",
    patterns: [/AI硬件|端侧|本地推理|AI PC|AI手机|AI眼镜|设备|edge AI|on-device|hardware/i],
    queries: ["AI hardware edge AI latest", "AI glasses AI PC on-device", "端侧AI AI硬件"]
  },
  {
    key: "多模态",
    label: "多模态 / 语音 / 视频",
    patterns: [/多模态|语音|视频|图像|音频|voice|video|image|multimodal|Runway|Suno|生成视频/i],
    queries: ["multimodal AI voice video latest", "Runway Suno AI video audio", "多模态 语音 视频 AI"]
  }
];

export async function inspect(newsItems = [], diagnostics = {}, options = {}) {
  logModelRoute("planner");
  const candidateItems = Array.isArray(newsItems) ? newsItems : [];
  const fetchDiagnostics = diagnostics || newsItems.diagnostics || {};
  const candidateSourceCoverage = buildSourceCoverage(candidateItems, fetchDiagnostics);
  const rawSourceCoverage = fetchDiagnostics.rawSourceCoverage || candidateSourceCoverage;
  const topicCoverage = buildTopicCoverage(candidateItems);
  const memoryContext = options.memoryContext || null;
  const backfillPlan = buildBackfillPlan({ sourceCoverage: candidateSourceCoverage, topicCoverage, memoryContext });
  const plannerDecision = buildPlannerDecision({ sourceCoverage: candidateSourceCoverage, topicCoverage, backfillPlan, candidateCount: candidateItems.length, memoryContext });
  const report = {
    plannerVersion: "v2",
    generatedAt: new Date().toISOString(),
    sourceCoverage: candidateSourceCoverage,
    rawSourceCoverage,
    candidateSourceCoverage,
    finalSourceCoverage: candidateSourceCoverage,
    topicCoverage,
    backfillPlan,
    plannerDecision,
    memoryContext: summarizeMemoryContext(memoryContext)
  };

  logPlannerReport(report);
  const filePath = await savePlannerReport(report, options);
  report.filePath = filePath;
  console.log(`[planner] saved: ${filePath}`);
  return report;
}

export async function updateFinalSourceCoverage(planner = {}, finalItems = []) {
  if (!planner || !planner.filePath) {
    return planner;
  }

  const diagnostics = {
    skippedSources: planner.sourceCoverage?.skippedSources || planner.candidateSourceCoverage?.skippedSources || [],
    failedSources: planner.sourceCoverage?.failedSources || planner.candidateSourceCoverage?.failedSources || []
  };
  const finalSourceCoverage = buildSourceCoverage(Array.isArray(finalItems) ? finalItems : [], diagnostics);
  const updated = {
    ...planner,
    finalSourceCoverage
  };

  await fs.writeFile(planner.filePath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
  return updated;
}

function buildSourceCoverage(items, diagnostics = {}) {
  const counts = {
    P0: 0,
    "P0-social": 0,
    P1: 0,
    P2: 0,
    P3: 0,
    P4: 0,
    unknown: 0
  };

  for (const item of items) {
    const priority = resolveSourcePriority(item);
    counts[priority] = (counts[priority] || 0) + 1;
  }

  return {
    p0Official: counts.P0,
    p0Social: counts["P0-social"],
    p1Authoritative: counts.P1,
    p2Aihot: items.filter((item) => item.source === "AIHOT Virxact Selected" || item.sourcePriority === "P2").length,
    p3Domestic: counts.P3,
    p4Community: counts.P4,
    unknown: counts.unknown,
    skippedSources: normalizeDiagnosticList(diagnostics.skippedSources),
    failedSources: normalizeDiagnosticList(diagnostics.failedSources)
  };
}

function resolveSourcePriority(item) {
  if (item.source === "AIHOT Virxact Selected") {
    return normalizePriority(item.originalSourcePriority || item.sourcePriority);
  }

  return normalizePriority(item.sourcePriority || item.priority);
}

function normalizePriority(value) {
  const priority = String(value || "").trim();
  if (["P0", "P0-social", "P1", "P2", "P3", "P4"].includes(priority)) {
    return priority;
  }
  return "unknown";
}

function normalizeDiagnosticList(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function buildTopicCoverage(items) {
  const coverage = {};

  for (const topic of TOPIC_DEFINITIONS) {
    const matched = items.filter((item) => topic.patterns.some((pattern) => pattern.test(getItemText(item))));
    coverage[topic.key] = {
      label: topic.label,
      count: matched.length,
      status: getTopicStatus(matched.length),
      relatedTitles: matched.map((item) => item.title).filter(Boolean).slice(0, 5)
    };
  }

  return coverage;
}

function getTopicStatus(count) {
  if (count >= 3) return "covered";
  if (count >= 1) return "weak";
  return "missing";
}

function getItemText(item) {
  return [
    item.title,
    item.summary,
    item.source,
    item.sourceType,
    item.sourcePriority,
    item.originalSource,
    item.originalSourcePriority,
    ...(Array.isArray(item.tags) ? item.tags : []),
    ...(Array.isArray(item.sourceTopics) ? item.sourceTopics : [])
  ].join(" ");
}



function summarizeMemoryContext(memoryContext) {
  if (!memoryContext) return null;
  return {
    loaded: Boolean(memoryContext.loaded),
    updatedAt: memoryContext.updatedAt || "",
    constraints: Array.isArray(memoryContext.constraints) ? memoryContext.constraints.slice(0, 6) : [],
    nextActions: Array.isArray(memoryContext.nextActions) ? memoryContext.nextActions.slice(0, 6) : []
  };
}

function buildPlannerDecision({ sourceCoverage, topicCoverage, backfillPlan, candidateCount, memoryContext }) {
  const highPlans = backfillPlan.filter((item) => item.priority === "high");
  const mediumPlans = backfillPlan.filter((item) => item.priority === "medium");
  const missingTopics = Object.values(topicCoverage || {}).filter((item) => item.status === "missing");
  const weakTopics = Object.values(topicCoverage || {}).filter((item) => item.status === "weak");
  const hasSourceRisk = sourceCoverage.p0Official < 2 || sourceCoverage.p1Authoritative < 2;
  const hasCredibilityRisk = sourceCoverage.p4Community > Math.max(10, sourceCoverage.p0Official + sourceCoverage.p1Authoritative + sourceCoverage.p2Aihot)
    || sourceCoverage.unknown > 3;
  const hasMemoryCoverageWarning = (memoryContext?.constraints || []).some((item) => /主题 weak|补查计划|P1 权威媒体不足/.test(item));

  let action = "continue";
  let riskLevel = "low";
  const reasons = [];

  if (candidateCount < 5) {
    action = "abort_report";
    riskLevel = "high";
    reasons.push(`候选新闻仅 ${candidateCount} 条，不足以生成可靠日报。`);
  } else if (highPlans.length || hasSourceRisk || missingTopics.length >= 3) {
    action = "backfill_required";
    riskLevel = "medium";
    reasons.push(`存在 ${highPlans.length} 个 high 补查计划，缺失主题 ${missingTopics.length} 个。`);
  } else if (mediumPlans.length || weakTopics.length >= 3 || hasCredibilityRisk || hasMemoryCoverageWarning) {
    action = "generate_with_warning";
    riskLevel = "medium";
    reasons.push(`存在 ${mediumPlans.length} 个 medium 补查计划，弱覆盖主题 ${weakTopics.length} 个。`);
    if (hasMemoryCoverageWarning) reasons.push("历史复盘提示需要优先关注主题覆盖或 P1 交叉验证。");
  } else {
    reasons.push("信源与主题覆盖达到最低日报生成标准。");
  }

  return {
    action,
    riskLevel,
    shouldRunBackfill: ["backfill_required", "generate_with_warning"].includes(action) && backfillPlan.length > 0,
    shouldBlockReport: action === "abort_report",
    reasons,
    missingTopics: missingTopics.map((item) => item.label),
    weakTopics: weakTopics.map((item) => item.label),
    nextSuggestedAction: getPlannerNextAction(action)
  };
}

function getPlannerNextAction(action) {
  return {
    continue: "覆盖达标，进入可信度判断与排序。",
    backfill_required: "先执行 high/medium 补查计划，再进入可信度判断。",
    generate_with_warning: "可以继续生成，但需要在诊断中保留覆盖风险。",
    abort_report: "候选不足，不建议生成正式日报。"
  }[action] || "继续下一步。";
}

function buildBackfillPlan({ sourceCoverage, topicCoverage }) {
  const plan = [];

  if (sourceCoverage.p0Official < 3) {
    plan.push(createBackfillPlanItem({
      priority: "high",
      gapType: "source",
      reason: `P0 官方源候选偏少，目前 ${sourceCoverage.p0Official} 条，可能导致日报缺少一手信号。`,
      suggestedTools: ["searchOfficialSources", "searchAIHOTVirxact"],
      suggestedQueries: ["OpenAI Anthropic xAI DeepMind GitHub Hugging Face official AI news"],
      expectedSourcePriority: ["P0", "P2"],
      action: "search_official",
      shouldBlockReport: false
    }));
  }

  if (sourceCoverage.p1Authoritative < 3) {
    plan.push(createBackfillPlanItem({
      priority: "medium",
      gapType: "source",
      reason: `P1 权威媒体候选偏少，目前 ${sourceCoverage.p1Authoritative} 条，行业判断可能缺少交叉验证。`,
      suggestedTools: ["searchAuthoritativeMedia"],
      suggestedQueries: ["Reuters AI latest", "TechCrunch AI latest", "The Verge AI latest", "MIT Technology Review AI"],
      expectedSourcePriority: ["P1"],
      action: "search_authoritative_media",
      shouldBlockReport: false
    }));
  }

  if (sourceCoverage.p4Community > Math.max(8, sourceCoverage.p0Official + sourceCoverage.p1Authoritative)) {
    plan.push(createBackfillPlanItem({
      priority: "medium",
      gapType: "credibility",
      reason: `P4 社媒/社区线索偏多，目前 ${sourceCoverage.p4Community} 条，可能稀释事实可信度。`,
      suggestedTools: ["searchOfficialSources", "searchAuthoritativeMedia"],
      suggestedQueries: ["verify high-impact AI community rumors official source authoritative media"],
      expectedSourcePriority: ["P0", "P1"],
      action: "search_authoritative_media",
      shouldBlockReport: false
    }));
  }

  if (sourceCoverage.unknown > 3) {
    plan.push(createBackfillPlanItem({
      priority: "medium",
      gapType: "credibility",
      reason: `unknown 来源偏多，目前 ${sourceCoverage.unknown} 条，建议补充来源识别或降级处理。`,
      suggestedTools: ["searchLocalNewsLibrary", "searchManualHotspots"],
      suggestedQueries: ["identify unknown original source AI news"],
      expectedSourcePriority: ["P0", "P1", "P2", "P3", "P4"],
      action: "mark_as_gap",
      shouldBlockReport: false
    }));
  }

  if (sourceCoverage.failedSources.length >= 3) {
    plan.push(createBackfillPlanItem({
      priority: "low",
      gapType: "freshness",
      reason: `抓取失败源较多，目前 ${sourceCoverage.failedSources.length} 个，可能导致候选池时效性不足。`,
      suggestedTools: ["searchAIHOTVirxact", "searchManualHotspots"],
      suggestedQueries: ["today AI official updates failed sources"],
      expectedSourcePriority: ["P0", "P1", "P2"],
      action: "search_aihot",
      shouldBlockReport: false
    }));
  }

  for (const topic of TOPIC_DEFINITIONS) {
    const current = topicCoverage[topic.key];
    if (!current || current.status === "covered") continue;
    plan.push(createBackfillPlanItem({
      priority: current.status === "missing" ? "high" : "medium",
      gapType: "topic",
      reason: `${topic.label} 覆盖为 ${current.status}，候选数 ${current.count}，可能影响日报主题均衡。`,
      suggestedTools: getSuggestedToolsForTopic(topic.key),
      suggestedQueries: topic.queries,
      expectedSourcePriority: getExpectedSourcePriorityForTopic(topic.key),
      action: getActionForTopic(topic.key),
      shouldBlockReport: false
    }));
  }

  return plan;
}

function createBackfillPlanItem({
  priority,
  gapType,
  reason,
  suggestedTools,
  suggestedQueries,
  expectedSourcePriority,
  action,
  shouldBlockReport
}) {
  return {
    priority,
    gapType,
    reason,
    suggestedTools: normalizeSuggestedTools(suggestedTools),
    suggestedQueries: Array.isArray(suggestedQueries) ? suggestedQueries : [],
    expectedSourcePriority: Array.isArray(expectedSourcePriority) ? expectedSourcePriority : [],
    action: normalizeAction(action),
    shouldBlockReport: Boolean(shouldBlockReport)
  };
}

function normalizeSuggestedTools(tools) {
  const allowed = new Set([
    "searchOfficialSources",
    "searchAuthoritativeMedia",
    "searchAIHOTVirxact",
    "searchLocalNewsLibrary",
    "searchManualHotspots"
  ]);
  return (Array.isArray(tools) ? tools : []).filter((tool) => allowed.has(tool));
}

function normalizeAction(action) {
  const allowed = new Set([
    "search_official",
    "search_authoritative_media",
    "search_aihot",
    "search_local_library",
    "mark_as_gap"
  ]);
  return allowed.has(action) ? action : "mark_as_gap";
}

function getSuggestedToolsForTopic(key) {
  if (key === "商业化融资" || key === "算力" || key === "政策安全") {
    return ["searchAuthoritativeMedia", "searchAIHOTVirxact"];
  }
  if (key === "大模型" || key === "AI编程" || key === "AI硬件") {
    return ["searchOfficialSources", "searchAIHOTVirxact"];
  }
  return ["searchAIHOTVirxact", "searchLocalNewsLibrary"];
}

function getExpectedSourcePriorityForTopic(key) {
  const map = {
    大模型: ["P0", "P1", "P2"],
    Agent: ["P0", "P1", "P2"],
    算力: ["P0", "P1"],
    商业化融资: ["P1", "P2"],
    政策安全: ["P0", "P1"],
    AI编程: ["P0", "P1", "P2"],
    AI办公: ["P0", "P1", "P2"],
    AI硬件: ["P0", "P1"],
    多模态: ["P0", "P1", "P2"]
  };
  return map[key] || ["P0", "P1", "P2"];
}

function getActionForTopic(key) {
  if (["大模型", "AI编程", "AI硬件", "多模态"].includes(key)) {
    return "search_official";
  }
  if (["算力", "商业化融资", "政策安全"].includes(key)) {
    return "search_authoritative_media";
  }
  return "search_aihot";
}

function logPlannerReport(report) {
  const source = report.candidateSourceCoverage || report.sourceCoverage;
  console.log("[planner] source coverage:");
  console.log(`P0: ${source.p0Official}, P0-social: ${source.p0Social}, P1: ${source.p1Authoritative}, P2: ${source.p2Aihot}, P3: ${source.p3Domestic}, P4: ${source.p4Community}, unknown: ${source.unknown}`);

  console.log("[planner] topic coverage:");
  for (const key of ["大模型", "Agent", "算力", "商业化融资", "政策安全"]) {
    const item = report.topicCoverage[key];
    console.log(`${key}: ${item?.status || "missing"}`);
  }

  console.log(`[planner] decision: ${report.plannerDecision?.action || "unknown"} risk=${report.plannerDecision?.riskLevel || "unknown"}`);
  console.log("[planner] backfill plan:");
  if (!report.backfillPlan.length) {
    console.log("- none");
    console.log("[planner:v2] generated structured backfill plan: 0 items");
    return;
  }

  for (const item of report.backfillPlan.slice(0, 8)) {
    console.log(`- ${item.priority}: ${item.gapType} - ${item.reason}`);
  }
  console.log(`[planner:v2] generated structured backfill plan: ${report.backfillPlan.length} items`);
}

async function savePlannerReport(report, options = {}) {
  const dateParts = options.dateParts || beijingDateParts(options.generatedAt || new Date());
  const hhmm = options.slot || (Number(dateParts.time.slice(0, 2)) < 12 ? "0930" : "2030");
  const outputDir = path.join(config.rootDir, "data", "planner");
  await fs.mkdir(outputDir, { recursive: true });
  const filePath = path.join(outputDir, `${dateParts.date}-${hhmm}.json`);
  await fs.writeFile(filePath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return filePath;
}
