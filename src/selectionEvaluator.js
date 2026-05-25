import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { beijingDateParts } from "./date.js";

const MEMORY_PATH = path.join(config.rootDir, "data", "agent-memory", "memory.json");
const OPINION_PATTERN = /said|says|称|表示|认为|预测|可能|might|could|opinion|观点|评论|专访|访谈|奇点|singularity/i;
const HARD_NEWS_PATTERN = /发布|推出|上线|开放|更新|升级|API|模型|版本|定价|融资|收购|并购|合作|部署|客户|监管|政策|开源|release|launch|pricing|funding|acquisition|deploy|regulation|policy/i;
const GENERIC_LEARNING_PATTERN = /放进.*逻辑里看|行业温度计|短期不用焦虑|保持关注|关注变化|提升效率/i;

export async function evaluateSelection({ analysis = {}, rawNews = [], planner = null, generatedAt = new Date(), dateParts, slot, reportPath = "" } = {}) {
  const parts = dateParts || beijingDateParts(generatedAt);
  const batch = slot || (Number(parts.time.slice(0, 2)) < 12 ? "0930" : "2030");
  const hotspots = Array.isArray(analysis.hotspots) ? analysis.hotspots : [];
  const top3 = hotspots.slice(0, 3);
  const watchlist = hotspots.slice(3);
  const issues = [];
  const goodSignals = [];
  const nextImprovements = [];
  const memoryLessons = {
    plannerLessons: [],
    selectionLessons: [],
    analysisLessons: [],
    sourceLessons: []
  };

  evaluateTop3Basics({ top3, issues, goodSignals, nextImprovements, memoryLessons });
  evaluateDiversity({ top3, issues, goodSignals, nextImprovements, memoryLessons });
  evaluateLearningQuality({ top3, analysis, issues, goodSignals, nextImprovements, memoryLessons });
  evaluateCoverage({ planner, issues, goodSignals, nextImprovements, memoryLessons });
  evaluateMissedStrongCandidates({ rawNews, hotspots, issues, goodSignals, nextImprovements, memoryLessons });

  const score = calculateScore({ issues, top3, hotspots });
  const report = {
    agent: "Selection Evaluator",
    version: "v1",
    generatedAt: new Date().toISOString(),
    date: parts.date,
    batch,
    reportPath,
    overallScore: score,
    qualityLevel: score >= 85 ? "good" : score >= 70 ? "usable_with_gaps" : score >= 55 ? "risky" : "poor",
    summary: buildSummary(score, issues),
    selectedCount: hotspots.length,
    top3: top3.map(compactObservation),
    watchlistCount: watchlist.length,
    issues,
    goodSignals,
    nextImprovements: unique(nextImprovements),
    memoryLessons: normalizeMemoryLessons(memoryLessons),
    checks: {
      hasTop3: top3.length >= 3,
      lowCredibilityTop3: top3.filter((item) => ["C", "D"].includes(item.factCredibility)).length,
      p4OrUnknownTop3: top3.filter((item) => ["P4", "unknown"].includes(resolvePriority(item))).length,
      distinctTop3Fields: new Set(top3.map((item) => item.field || "其他")).size,
      genericLearningCount: top3.filter(hasGenericLearning).length,
      opinionTop3Count: top3.filter(isOpinionOnly).length
    }
  };

  const filePath = await saveEvaluation(report, parts.date, batch);
  report.filePath = filePath;
  await updateMemory(report).catch((error) => {
    console.warn(`[selectionEvaluator] memory update skipped: ${error.message}`);
  });

  console.log(`[selectionEvaluator] saved: ${filePath}`);
  console.log(`[selectionEvaluator] done score=${report.overallScore} level=${report.qualityLevel} issues=${report.issues.length}`);
  return report;
}

function evaluateTop3Basics({ top3, issues, goodSignals, nextImprovements, memoryLessons }) {
  if (top3.length < 3) {
    addIssue(issues, "top3_insufficient", "Top3 数量不足，日报重点不完整。", "high");
    nextImprovements.push("Top3 不足时，优先从 P0/P1 high/medium 候选中补足，而不是用低可信线索凑数。");
    memoryLessons.selectionLessons.push("Top3 不足时先补查 P0/P1 或提升 watchlist 高分候选，不能用低可信新闻凑数。");
    return;
  }

  const lowCred = top3.filter((item) => ["C", "D"].includes(item.factCredibility));
  if (lowCred.length) {
    addIssue(issues, "low_credibility_top3", `Top3 中有 ${lowCred.length} 条 C/D 级可信度新闻。`, "high", lowCred.map((item) => item.title));
    nextImprovements.push("Top3 默认只允许 A/B 级事实可信度；C 级只能在有 P0/P1 交叉验证时进入。 ");
    memoryLessons.selectionLessons.push("C/D 级新闻不得进入 Top3，除非有明确 P0/P1 交叉验证且标注不确定性。 ");
  } else {
    goodSignals.push("Top3 没有 C/D 级低可信新闻。 ");
  }

  const badSource = top3.filter((item) => ["P4", "unknown"].includes(resolvePriority(item)));
  if (badSource.length) {
    addIssue(issues, "weak_source_top3", "Top3 出现 P4 或 unknown 来源。", "high", badSource.map((item) => item.title));
    memoryLessons.selectionLessons.push("P4/unknown 来源只能继续观察，不得进入 Top3。 ");
  }

  const opinionTop = top3.filter(isOpinionOnly);
  if (opinionTop.length) {
    addIssue(issues, "opinion_news_top3", "Top3 出现偏观点/言论类新闻，硬新闻不足。", "medium", opinionTop.map((item) => item.title));
    nextImprovements.push("观点言论类新闻不得作为 Top1；除非它触发政策、资本或产品战略变化，否则放入观察。 ");
    memoryLessons.selectionLessons.push("纯观点/言论类新闻不得作为 Top1，应低于模型发布、API 更新、融资并购、企业部署和基础设施新闻。 ");
  }
}

function evaluateDiversity({ top3, issues, goodSignals, nextImprovements, memoryLessons }) {
  const keys = top3.map(getEventKey).filter(Boolean);
  const counts = countValues(keys);
  const repeated = Object.entries(counts).filter(([, count]) => count > 1);
  if (repeated.length) {
    addIssue(issues, "top3_repeated_event", "Top3 中同一公司/大会/事件占比过高。", "medium", repeated.map(([key, count]) => `${key}:${count}`));
    nextImprovements.push("同一公司/大会新闻应先合并成行业事件，Top3 默认最多保留一个代表。 ");
    memoryLessons.selectionLessons.push("同一公司/大会/模型家族新闻应优先合并，Top3 默认最多保留一个行业事件。 ");
  } else if (top3.length >= 3) {
    goodSignals.push("Top3 事件分布没有明显重复刷屏。 ");
  }

  const fields = new Set(top3.map((item) => item.field || "其他"));
  if (top3.length >= 3 && fields.size < 2) {
    addIssue(issues, "top3_topic_too_narrow", "Top3 主题过窄，缺少跨主线观察。", "medium");
    nextImprovements.push("Top3 尽量覆盖至少 2-3 条主线：模型/Agent/算力/商业化/政策。 ");
    memoryLessons.selectionLessons.push("Top3 至少覆盖 2 条不同主线，避免同一主题占满日报重点。 ");
  }
}

function evaluateLearningQuality({ top3, analysis, issues, goodSignals, nextImprovements, memoryLessons }) {
  const genericItems = top3.filter(hasGenericLearning);
  if (genericItems.length) {
    addIssue(issues, "generic_learning_help", `Top3 中有 ${genericItems.length} 条普通人启发偏模板化。`, "medium", genericItems.map((item) => item.title));
    nextImprovements.push("普通人启发必须写成：关系是什么、观察什么、现在能做什么小动作。 ");
    memoryLessons.analysisLessons.push("普通人启发禁止只写“行业温度计/不用焦虑”，必须具体到学习概念、观察信号和低风险小动作。 ");
  } else if (top3.length) {
    goodSignals.push("Top3 普通人启发没有明显模板化表达。 ");
  }

  if (!analysis.summarySentence) {
    addIssue(issues, "missing_summary", "日报缺少一句话总览。", "low");
  }
}

function evaluateCoverage({ planner, issues, goodSignals, nextImprovements, memoryLessons }) {
  const topicCoverage = planner?.topicCoverage || {};
  const weakOrMissing = Object.entries(topicCoverage)
    .filter(([, value]) => ["weak", "missing"].includes(value?.status))
    .map(([key, value]) => `${key}:${value.status}`);

  if (weakOrMissing.length) {
    addIssue(issues, "topic_coverage_gap", "Planner 发现主题覆盖弱或缺失。", "medium", weakOrMissing.slice(0, 6));
    nextImprovements.push("若关键主题 weak/missing，优先用已有 P0/P1 RSS 和 AIHOT Virxact 补查，再进入排序。 ");
    memoryLessons.plannerLessons.push("主题 weak/missing 时，Planner 应先补查已有 P0/P1 RSS、AIHOT Virxact 和本地库，再允许生成正式日报。 ");
  } else if (Object.keys(topicCoverage).length) {
    goodSignals.push("Planner 主题覆盖没有明显缺口。 ");
  }

  const source = planner?.candidateSourceCoverage || planner?.sourceCoverage;
  if (source && source.p1Authoritative < 3) {
    addIssue(issues, "p1_coverage_low", `P1 权威媒体候选偏少，目前 ${source.p1Authoritative} 条。`, "medium");
    memoryLessons.sourceLessons.push("P1 权威媒体候选偏少时，优先补查 TechCrunch/The Verge/MIT/VentureBeat/The Decoder 等已接 RSS。 ");
  }
}

function evaluateMissedStrongCandidates({ rawNews, hotspots, issues, goodSignals, nextImprovements, memoryLessons }) {
  const selectedUrls = new Set(hotspots.map((item) => normalizeUrl(item.url)).filter(Boolean));
  const selectedTitles = new Set(hotspots.map((item) => normalizeTitle(item.title)).filter(Boolean));
  const strongUnselected = (Array.isArray(rawNews) ? rawNews : [])
    .filter((item) => item.candidateQualityLevel === "high" || Number(item.candidateQualityScore) >= 75)
    .filter((item) => !selectedUrls.has(normalizeUrl(item.url)) && !selectedTitles.has(normalizeTitle(item.title)))
    .sort((a, b) => Number(b.candidateQualityScore || 0) - Number(a.candidateQualityScore || 0))
    .slice(0, 5);

  if (strongUnselected.length) {
    addIssue(issues, "high_quality_candidate_not_selected", "有高质量候选未进入 Top10，需要检查排序是否误伤。", "low", strongUnselected.map((item) => `${item.title} (${item.candidateQualityScore})`));
    nextImprovements.push("高质量候选未入选时，检查是否被同主题重复新闻挤掉，必要时提升主题多样性规则。 ");
    memoryLessons.selectionLessons.push("candidateQualityScore 高但未入选的 P0/P1 新闻，应在 Evaluator 中触发复查，避免排序误伤。 ");
  } else if (hotspots.length) {
    goodSignals.push("未发现明显高分候选被完全漏选。 ");
  }
}

function calculateScore({ issues, top3, hotspots }) {
  let score = 100;
  for (const issue of issues) {
    score -= issue.severity === "high" ? 18 : issue.severity === "medium" ? 10 : 5;
  }
  if (top3.length < 3) score -= 12;
  if (hotspots.length < 5) score -= 6;
  return Math.max(0, Math.min(100, score));
}

function buildSummary(score, issues) {
  if (score >= 85) return "本次日报质量较好，可作为正式日报使用。";
  if (score >= 70) return "本次日报可用，但存在需要下次优化的缺口。";
  if (score >= 55) return "本次日报有明显风险，建议优先查看复盘问题后再作为正式材料使用。";
  return "本次日报质量较低，不建议作为正式日报使用。";
}

function addIssue(issues, code, message, severity = "medium", examples = []) {
  issues.push({ code, message, severity, examples });
}

function compactObservation(item) {
  return {
    title: item.title || "",
    source: item.source || "",
    sourcePriority: item.sourcePriority || item.originalSourcePriority || "",
    factCredibility: item.factCredibility || "",
    field: item.field || "",
    selectedLevel: item.selectedLevel || "",
    url: item.url || "",
    learningHelp: item.learningHelp || "",
    ordinaryRelation: item.ordinaryRelation || ""
  };
}

function isOpinionOnly(item) {
  const text = [item.title, item.industryEvent, item.oneSentenceSummary, item.summary].filter(Boolean).join(" ");
  return OPINION_PATTERN.test(text) && !HARD_NEWS_PATTERN.test(text);
}

function hasGenericLearning(item) {
  const text = [item.learningHelp, item.ordinaryRelation, item.howToUseOrObserve, item.ordinaryConclusion].filter(Boolean).join(" ");
  return GENERIC_LEARNING_PATTERN.test(text) || text.length < 30;
}

function resolvePriority(item = {}) {
  return item.originalSourcePriority || item.sourcePriority || item.priority || "unknown";
}

function getEventKey(item = {}) {
  const text = [item.clusterTheme, item.title, item.source, item.originalSource].filter(Boolean).join(" ").toLowerCase();
  if (/google|gemini|deepmind|i\/o/.test(text)) return "google";
  if (/openai|chatgpt|gpt/.test(text)) return "openai";
  if (/anthropic|claude/.test(text)) return "anthropic";
  if (/nvidia|gpu|blackwell|cuda/.test(text)) return "nvidia";
  if (/xai|grok/.test(text)) return "xai";
  if (/deepseek/.test(text)) return "deepseek";
  if (/qwen|通义/.test(text)) return "qwen";
  if (/kimi|moonshot/.test(text)) return "kimi";
  return normalizeTitle(item.clusterTheme || item.title || "").slice(0, 42);
}

function countValues(values) {
  return values.reduce((acc, value) => {
    acc[value] = (acc[value] || 0) + 1;
    return acc;
  }, {});
}

function normalizeMemoryLessons(memoryLessons) {
  return Object.fromEntries(Object.entries(memoryLessons).map(([key, value]) => [key, unique(value).slice(0, 8)]));
}

function unique(items) {
  return [...new Set(items.map((item) => String(item || "").trim()).filter(Boolean))];
}

function normalizeUrl(url = "") {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    parsed.search = "";
    return parsed.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return String(url || "").split("#")[0].split("?")[0].replace(/\/$/, "").toLowerCase();
  }
}

function normalizeTitle(title = "") {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/gi, "")
    .trim();
}

async function saveEvaluation(report, date, slot) {
  const outputDir = path.join(config.rootDir, "data", "selection-evaluator");
  await fs.mkdir(outputDir, { recursive: true });
  const filePath = path.join(outputDir, `${date}-${slot}.json`);
  await fs.writeFile(filePath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return filePath;
}

async function updateMemory(report) {
  const dir = path.dirname(MEMORY_PATH);
  await fs.mkdir(dir, { recursive: true });
  let memory = { version: "v1", updatedAt: "", runs: [], lessons: [], nextActions: [] };
  try {
    memory = JSON.parse(await fs.readFile(MEMORY_PATH, "utf8"));
  } catch {}

  memory.updatedAt = new Date().toISOString();
  memory.selectionEvaluations = [
    { date: report.date, batch: report.batch, score: report.overallScore, qualityLevel: report.qualityLevel, filePath: report.filePath },
    ...(Array.isArray(memory.selectionEvaluations) ? memory.selectionEvaluations : [])
  ].slice(0, 20);
  memory.plannerLessons = unique([...(report.memoryLessons.plannerLessons || []), ...(memory.plannerLessons || [])]).slice(0, 30);
  memory.selectionLessons = unique([...(report.memoryLessons.selectionLessons || []), ...(memory.selectionLessons || [])]).slice(0, 30);
  memory.analysisLessons = unique([...(report.memoryLessons.analysisLessons || []), ...(memory.analysisLessons || [])]).slice(0, 30);
  memory.sourceLessons = unique([...(report.memoryLessons.sourceLessons || []), ...(memory.sourceLessons || [])]).slice(0, 30);
  memory.nextActions = unique([...(report.nextImprovements || []), ...(memory.nextActions || [])]).slice(0, 30);
  await fs.writeFile(MEMORY_PATH, `${JSON.stringify(memory, null, 2)}\n`, "utf8");
}
