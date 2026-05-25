import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { beijingDateParts } from "./date.js";

const HARD_NEWS_PATTERN = /发布|推出|上线|开放|更新|升级|API|模型|版本|定价|融资|收购|并购|投资|财报|合作|部署|客户|监管|政策|开源|release|launch|roll out|open source|pricing|funding|raises|acquisition|partnership|deploy|customer|regulation|policy|api|model/i;
const OPINION_PATTERN = /said|says|称|表示|认为|预测|可能|might|could|should|opinion|观点|评论|专访|访谈|奇点|singularity/i;
const MARKETING_PATTERN = /首个|唯一|最强|最大|颠覆|爆火|全网刷屏|完全免费|无需订阅|重大突破|revolutionary|game[- ]?changing|breakthrough|world'?s first/i;
const SMALL_TOOL_PATTERN = /插件|扩展|小工具|prompt pack|template|模板|Chrome extension|extension|小功能/i;
const WEAK_AI_PATTERN = /娱乐|影视|游戏|汽车|手机|财报|股价|market|stock/i;

const TOPIC_RULES = [
  { key: "大模型", value: 22, pattern: /大模型|OpenAI|Anthropic|Claude|GPT|Gemini|DeepSeek|Qwen|通义|Kimi|Moonshot|智谱|Llama|Mistral/i },
  { key: "Agent", value: 22, pattern: /Agent|智能体|工作流|workflow|automation|自动化|工具调用|computer use|browser use/i },
  { key: "算力", value: 22, pattern: /算力|芯片|GPU|NVIDIA|英伟达|数据中心|电力|inference|推理成本|CUDA|HBM|AI infrastructure/i },
  { key: "商业化融资", value: 20, pattern: /商业化|订阅|付费|API 定价|企业采购|融资|并购|估值|收入|pricing|subscription|enterprise|funding|acquisition|revenue/i },
  { key: "政策安全", value: 18, pattern: /政策|监管|合规|版权|安全|隐私|伦理|对齐|safety|policy|regulation|copyright|privacy|governance/i },
  { key: "AI编程", value: 18, pattern: /AI编程|编程|代码|开发者|GitHub|Copilot|Claude Code|Cursor|developer|code|IDE/i },
  { key: "企业服务", value: 16, pattern: /AI办公|办公|企业服务|SaaS|Microsoft 365|Google Workspace|CRM|客服|销售|enterprise software|workplace/i },
  { key: "多模态", value: 16, pattern: /多模态|语音|视频|图像|音频|voice|video|image|Runway|Suno|multimodal/i },
  { key: "AI硬件", value: 15, pattern: /AI硬件|端侧|本地推理|AI PC|AI手机|AI眼镜|设备|edge AI|on-device|hardware|wearable/i }
];

export async function applyCandidateQualityGate(newsItems = [], options = {}) {
  const items = Array.isArray(newsItems) ? newsItems : [];
  const dateParts = options.dateParts || beijingDateParts(options.generatedAt || new Date());
  const slot = options.slot || (Number(dateParts.time.slice(0, 2)) < 12 ? "0930" : "2030");

  console.log(`[candidateQualityGate] start items=${items.length}`);

  const enrichedItems = items.map((item) => enrichQuality(item));
  preserveDiagnostics(enrichedItems, newsItems);

  const report = buildQualityReport(enrichedItems, dateParts, slot);
  const filePath = await saveQualityReport(report, dateParts.date, slot);

  console.log(`[candidateQualityGate] saved: ${filePath}`);
  console.log(`[candidateQualityGate] done items=${enrichedItems.length} high=${report.summary.high} medium=${report.summary.medium} low=${report.summary.low} blocked=${report.summary.blockedTop3}`);

  return enrichedItems;
}

function enrichQuality(item = {}) {
  const text = getText(item);
  const priority = resolvePriority(item);
  const topic = resolveTopic(text);
  const hardness = scoreHardness(text);
  const learning = scoreLearningValue(text, topic);
  const source = scoreSource(priority, item);
  const freshness = scoreFreshness(item);
  const penalties = scorePenalties(item, text, priority);
  const score = Math.max(0, Math.min(100, source + topic.value + hardness + learning + freshness - penalties.total));
  const level = score >= 75 ? "high" : score >= 55 ? "medium" : score >= 38 ? "low" : "reject";
  const blockTop3 = level === "reject" || priority === "P4" || priority === "unknown" || penalties.blockTop3 || item.shouldBlockTop3 === true;
  const downrank = level === "low" || level === "reject" || penalties.total >= 24 || item.shouldDownrank === true;

  return {
    ...item,
    candidateQualityScore: Math.round(score),
    candidateQualityLevel: level,
    candidateQualityTopic: topic.key,
    newsHardness: hardness >= 20 ? "hard" : hardness >= 10 ? "medium" : "soft",
    ordinaryLearningValue: learning >= 14 ? "high" : learning >= 8 ? "medium" : "low",
    qualityGateReasons: buildReasons({ topic, hardness, learning, source, freshness, penalties, priority }),
    qualityGateDecision: blockTop3 ? "block_top3" : downrank ? "downrank" : "keep",
    shouldDownrank: downrank,
    shouldBlockTop3: blockTop3,
    isOpinionOnly: OPINION_PATTERN.test(text) && !HARD_NEWS_PATTERN.test(text),
    isMarketingRisk: MARKETING_PATTERN.test(text),
    isSmallToolOrMinorFeature: SMALL_TOOL_PATTERN.test(text)
  };
}

function scoreSource(priority, item) {
  const base = { P0: 26, P1: 24, "P0-social": 15, P2: 12, P3: 10, P4: 0, unknown: 0 }[priority] ?? 0;
  if (item.canUseAsFact === true) return base + 4;
  if (item.canEnterTopObservation === true) return base + 3;
  return base;
}

function scoreHardness(text) {
  let score = 0;
  if (HARD_NEWS_PATTERN.test(text)) score += 18;
  if (/官方|official|blog|release|API|GitHub|Hugging Face|OpenAI|Anthropic|Google|NVIDIA|DeepSeek|Qwen/i.test(text)) score += 5;
  if (/融资|估值|收购|并购|财报|revenue|funding|raises|acquisition|pricing|customer|enterprise/i.test(text)) score += 6;
  if (/模型|model|Agent|agent|芯片|GPU|数据中心|infrastructure|监管|policy|安全|safety/i.test(text)) score += 4;
  if (OPINION_PATTERN.test(text) && !HARD_NEWS_PATTERN.test(text)) score -= 12;
  return Math.max(0, Math.min(28, score));
}

function scoreLearningValue(text, topic) {
  let score = Math.min(10, Math.round(topic.value / 2));
  if (/普通人|工作流|工具|效率|职业|学习|企业|客户|开发者|成本|定价|安全|监管|入口|搜索|设备|workflow|enterprise|customer|pricing|cost|developer|search|device/i.test(text)) score += 6;
  if (/股价|celebrity|奇点|singularity/i.test(text) && !/产品|模型|发布|policy|regulation|API/i.test(text)) score -= 4;
  return Math.max(0, Math.min(18, score));
}

function scoreFreshness(item) {
  if (item.newsTimeWindowLabel === "今日发生") return 7;
  if (/近48小时/.test(item.newsTimeWindowLabel || "")) return 5;
  if (/近72小时/.test(item.newsTimeWindowLabel || "")) return 3;
  return 0;
}

function scorePenalties(item, text, priority) {
  const reasons = [];
  let total = 0;
  let blockTop3 = false;

  if (!item.url) {
    total += 24;
    blockTop3 = true;
    reasons.push("缺少原始链接");
  }
  if (priority === "P4" || priority === "unknown") {
    total += 28;
    blockTop3 = true;
    reasons.push("低可信或未知来源");
  }
  if (OPINION_PATTERN.test(text) && !HARD_NEWS_PATTERN.test(text)) {
    total += 22;
    reasons.push("偏观点/言论，缺少明确事实动作");
  }
  if (SMALL_TOOL_PATTERN.test(text)) {
    total += 14;
    reasons.push("偏小工具或小功能更新");
  }
  if (MARKETING_PATTERN.test(text)) {
    total += 12;
    reasons.push("存在强营销/标题党风险词");
  }
  if (item.historyStatus === "seen_recently") {
    total += 14;
    reasons.push("最近已出现过，需降权避免重复");
  }
  if (item.factCredibility === "D") {
    total += 30;
    blockTop3 = true;
    reasons.push("事实可信度 D");
  }
  if (WEAK_AI_PATTERN.test(text) && !hasStrongAiSignal(text)) {
    total += 18;
    reasons.push("AI 主线较弱");
  }

  return { total, reasons, blockTop3 };
}

function resolveTopic(text) {
  return TOPIC_RULES.find((rule) => rule.pattern.test(text)) || { key: "其他", value: 4 };
}

function resolvePriority(item = {}) {
  if (item.source === "AIHOT Virxact Selected") {
    return normalizePriority(item.originalSourcePriority || item.sourcePriority);
  }
  return normalizePriority(item.sourcePriority || item.priority || item.originalSourcePriority);
}

function normalizePriority(value) {
  const priority = String(value || "").trim();
  return ["P0", "P0-social", "P1", "P2", "P3", "P4"].includes(priority) ? priority : "unknown";
}

function hasStrongAiSignal(text) {
  return /AI|人工智能|大模型|模型|Agent|智能体|OpenAI|Anthropic|Claude|Gemini|NVIDIA|DeepSeek|Qwen|Kimi|GitHub|Copilot|多模态|算力|芯片|数据中心/i.test(text);
}

function getText(item = {}) {
  return [
    item.title,
    item.summary,
    item.source,
    item.sourceName,
    item.originalSource,
    item.factStatus,
    item.historyDedupReason,
    ...(Array.isArray(item.tags) ? item.tags : []),
    ...(Array.isArray(item.sourceTopics) ? item.sourceTopics : [])
  ].filter(Boolean).join(" ");
}

function buildReasons({ topic, hardness, learning, source, freshness, penalties, priority }) {
  const reasons = [
    `来源层级 ${priority}，来源分 ${source}`,
    `主题 ${topic.key}，主题分 ${topic.value}`,
    `新闻硬度分 ${hardness}`,
    `普通人学习价值分 ${learning}`,
    `时效分 ${freshness}`
  ];
  if (penalties.reasons.length) {
    reasons.push(...penalties.reasons.map((reason) => `扣分：${reason}`));
  }
  return reasons;
}

function buildQualityReport(items, dateParts, slot) {
  const reportItems = items.map((item) => ({
    title: item.title || "",
    url: item.url || "",
    sourceName: item.sourceName || item.source || "",
    sourcePriority: item.sourcePriority || "",
    originalSourcePriority: item.originalSourcePriority || "",
    factCredibility: item.factCredibility || "",
    historyStatus: item.historyStatus || "",
    candidateQualityScore: item.candidateQualityScore,
    candidateQualityLevel: item.candidateQualityLevel,
    candidateQualityTopic: item.candidateQualityTopic,
    newsHardness: item.newsHardness,
    ordinaryLearningValue: item.ordinaryLearningValue,
    qualityGateDecision: item.qualityGateDecision,
    shouldDownrank: item.shouldDownrank,
    shouldBlockTop3: item.shouldBlockTop3,
    qualityGateReasons: item.qualityGateReasons || []
  }));

  return {
    agent: "Candidate Quality Gate",
    version: "v1",
    generatedAt: `${dateParts.date} ${dateParts.time}`,
    date: dateParts.date,
    batch: slot,
    summary: {
      total: reportItems.length,
      high: reportItems.filter((item) => item.candidateQualityLevel === "high").length,
      medium: reportItems.filter((item) => item.candidateQualityLevel === "medium").length,
      low: reportItems.filter((item) => item.candidateQualityLevel === "low").length,
      reject: reportItems.filter((item) => item.candidateQualityLevel === "reject").length,
      blockedTop3: reportItems.filter((item) => item.shouldBlockTop3).length,
      downranked: reportItems.filter((item) => item.shouldDownrank).length
    },
    topicDistribution: countBy(reportItems, "candidateQualityTopic"),
    levelDistribution: countBy(reportItems, "candidateQualityLevel"),
    items: reportItems
  };
}

function countBy(items, key) {
  return items.reduce((acc, item) => {
    const value = item[key] || "unknown";
    acc[value] = (acc[value] || 0) + 1;
    return acc;
  }, {});
}

async function saveQualityReport(report, date, slot) {
  const outputDir = path.join(config.rootDir, "data", "candidate-quality");
  await fs.mkdir(outputDir, { recursive: true });
  const filePath = path.join(outputDir, `${date}-${slot}.json`);
  await fs.writeFile(filePath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return filePath;
}

function preserveDiagnostics(outputItems, inputItems) {
  if (inputItems?.diagnostics) {
    Object.defineProperty(outputItems, "diagnostics", {
      value: inputItems.diagnostics,
      enumerable: false
    });
  }
}
