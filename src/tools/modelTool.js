import OpenAI from "openai";
import { config } from "../config.js";
import { beijingDateParts } from "../date.js";
import { runChatCompletionPrimary, runChatCompletionWithFallback } from "../modelRouter.js";
import {
  buildFilterPrompt,
  buildReportSynthesisPrompt,
  buildTopObservationPrompt,
  buildWatchlistPrompt
} from "../prompts/hotspotPrompts.js";

const hotspotSchema = {
  type: "object",
  additionalProperties: false,
  required: ["hotspots"],
  properties: {
    hotspots: {
      type: "array",
      maxItems: config.maxHotspots,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "brief", "why", "value", "source", "url"],
        properties: {
          title: { type: "string" },
          brief: { type: "string" },
          why: { type: "string" },
          value: { type: "string" },
          source: { type: "string" },
          url: { type: "string" }
        }
      }
    }
  }
};

const candidateSchema = {
  type: "object",
  additionalProperties: false,
  required: ["candidateIndexes"],
  properties: {
    candidateIndexes: {
      type: "array",
      maxItems: config.maxCandidates,
      items: {
        type: "integer",
        minimum: 0
      }
    }
  }
};

export function createModelClient() {
  if (!config.aiApiKey) {
    throw new Error("AI_API_KEY is required to analyze news.");
  }

  return new OpenAI({
    apiKey: config.aiApiKey,
    baseURL: config.aiBaseUrl
  });
}

export async function analyzeNewsWithModel(newsItems, options = {}) {
  if (!newsItems.length) {
    return emptyAnalysisReport();
  }

  let candidates;
  try {
    candidates = config.analysisMode === "two_stage"
      ? await selectCandidates(newsItems, { memoryContext: options.memoryContext })
      : newsItems;
  } catch (error) {
    console.error(`[candidateRanking] model selection failed, using local fallback: ${formatLocalError(error)}`);
    candidates = heuristicSelectCandidates(newsItems, config.maxCandidates);
  }

  if (!candidates.length) {
    return emptyAnalysisReport();
  }

  const dateParts = options.dateParts || beijingDateParts(options.generatedAt || new Date());
  const pushType = options.pushType || (Number(dateParts.time.slice(0, 2)) < 12 ? "早间版" : "晚间版");
  const analysisCandidates = candidates.slice(0, Math.min(config.maxHotspots, 10));
  const analysisNewsItems = compactAnalysisNewsItems(analysisCandidates);
  logAnalysisInputStats(analysisNewsItems);

  try {
    const topNews = analysisNewsItems.slice(0, 3);
    const watchNews = analysisNewsItems.slice(3, 10);
    const topObservations = await analyzeTopObservations(topNews, { dateParts, pushType });
    const watchlistResult = watchNews.length
      ? await analyzeWatchlistObservations(watchNews, { dateParts, pushType })
      : { observations: [], downgradedOrExcludedItems: [] };
    const synthesis = await synthesizeReport({
      topObservations,
      watchlistObservations: watchlistResult.observations || [],
      downgradedOrExcludedItems: watchlistResult.downgradedOrExcludedItems || [],
      dateParts,
      pushType
    });

    return normalizeAnalysisReport({
      ...synthesis,
      observations: [
        ...topObservations.map((item) => ({ ...item, selectedLevel: "top3" })),
        ...(watchlistResult.observations || []).map((item) => ({ ...item, selectedLevel: "watchlist" }))
      ],
      downgradedOrExcludedItems: [
        ...(synthesis.downgradedOrExcludedItems || []),
        ...(watchlistResult.downgradedOrExcludedItems || [])
      ]
    });
  } catch (error) {
    console.error(`[analysis] model analysis failed: ${formatLocalError(error)}`);
    throw new Error(`日报生成失败：大模型 analysis 调用失败或超时。${formatLocalError(error)}`);
  }
}

async function analyzeTopObservations(newsItems, { dateParts, pushType }) {
  const results = [];
  for (const [index, newsItem] of newsItems.entries()) {
    console.log(`[analysis:top3] start rank=${index + 1} title=${truncateText(newsItem.title, 80)}`);
    const response = await runChatCompletionPrimary("analysis", {
      messages: buildTopObservationPrompt({
        newsItem,
        rank: index + 1,
        currentDate: dateParts.date,
        currentTime: dateParts.time,
        pushType
      }),
      response_format: { type: "json_object" }
    });
    const parsed = parseJsonContent(response);
    results.push(parsed.observation || parsed);
    console.log(`[analysis:top3] done rank=${index + 1}`);
  }
  return results;
}

async function analyzeWatchlistObservations(newsItems, { dateParts, pushType }) {
  console.log(`[analysis:watchlist] start count=${newsItems.length}`);
  const batches = chunkArray(newsItems, 2);
  const observations = [];
  const downgradedOrExcludedItems = [];

  for (const [index, batch] of batches.entries()) {
    console.log(`[analysis:watchlist] batch start ${index + 1}/${batches.length} count=${batch.length}`);
    const response = await runChatCompletionPrimary("analysis", {
      messages: buildWatchlistPrompt({
        newsItems: batch,
        currentDate: dateParts.date,
        currentTime: dateParts.time,
        pushType
      }),
      response_format: { type: "json_object" }
    });
    const parsed = parseJsonContent(response);
    observations.push(...(Array.isArray(parsed.observations) ? parsed.observations : []));
    downgradedOrExcludedItems.push(...(Array.isArray(parsed.downgradedOrExcludedItems) ? parsed.downgradedOrExcludedItems : []));
    console.log(`[analysis:watchlist] batch done ${index + 1}/${batches.length} observations=${observations.length}`);
  }

  console.log(`[analysis:watchlist] done count=${observations.length}`);
  return { observations, downgradedOrExcludedItems };
}

async function synthesizeReport({ topObservations, watchlistObservations, downgradedOrExcludedItems, dateParts, pushType }) {
  console.log(`[analysis:synthesis] start top=${topObservations.length} watchlist=${watchlistObservations.length}`);
  const response = await runChatCompletionPrimary("analysis", {
    messages: buildReportSynthesisPrompt({
      topObservations,
      watchlistObservations,
      downgradedOrExcludedItems,
      currentDate: dateParts.date,
      currentTime: dateParts.time,
      pushType
    }),
    response_format: { type: "json_object" }
  });
  const parsed = parseJsonContent(response);
  console.log("[analysis:synthesis] done");
  return parsed;
}

async function selectCandidates(newsItems, options = {}) {
  const compactNews = newsItems.map((item, index) => ({
    index,
    source: item.source,
    sourcePriority: item.sourcePriority,
    sourceType: item.sourceType,
    newsTimeWindowLabel: item.newsTimeWindowLabel,
    ageHours: Number.isFinite(item.ageHours) ? Math.round(item.ageHours * 10) / 10 : undefined,
    originalSource: item.originalSource,
    originalSourceType: item.originalSourceType,
    verificationStatus: item.verificationStatus,
    needsCrossCheck: item.needsCrossCheck,
    canUseAsFact: item.canUseAsFact,
    canBeWeighted: item.canBeWeighted,
    canEnterTopObservation: item.canEnterTopObservation,
    candidateBoost: item.candidateBoost,
    originalSourcePriority: item.originalSourcePriority,
    originalSourceDomain: item.originalSourceDomain,
    originalSourcePolicy: item.originalSourcePolicy,
    originalSourceTier: item.originalSourceTier,
    factStatus: item.factStatus,
    downgradeReason: item.downgradeReason,
    historyStatus: item.historyStatus,
    firstSeenAt: item.firstSeenAt,
    firstSeenReport: item.firstSeenReport,
    previousSelectedLevel: item.previousSelectedLevel,
    duplicateRisk: item.duplicateRisk,
    historyDedupReason: item.historyDedupReason,
    shouldDownrank: item.shouldDownrank,
    shouldBlockTop3: item.shouldBlockTop3,
    localPrefilterScore: item.localPrefilterScore,
    localPrefilterTopic: item.localPrefilterTopic,
    candidateQualityScore: item.candidateQualityScore,
    candidateQualityLevel: item.candidateQualityLevel,
    candidateQualityTopic: item.candidateQualityTopic,
    newsHardness: item.newsHardness,
    ordinaryLearningValue: item.ordinaryLearningValue,
    qualityGateDecision: item.qualityGateDecision,
    qualityGateReasons: Array.isArray(item.qualityGateReasons) ? item.qualityGateReasons.slice(0, 4) : undefined,
    isOpinionOnly: item.isOpinionOnly,
    isMarketingRisk: item.isMarketingRisk,
    isSmallToolOrMinorFeature: item.isSmallToolOrMinorFeature,
    clusterSize: item.clusterSize,
    clusterTheme: item.clusterTheme,
    mergedClusterSummary: truncateText(item.mergedClusterSummary, 520),
    relatedItems: Array.isArray(item.relatedItems) ? item.relatedItems.slice(0, 5) : undefined,
    tags: item.tags,
    recommendationReason: truncateText(item.recommendationReason, 260),
    title: truncateText(item.title, 180),
    summary: truncateText(item.summary, 420),
    url: item.url,
    publishedAt: item.publishedAt
  }));

  const response = await runChatCompletionWithFallback("candidateRanking", {
    messages: buildFilterPrompt({
      newsItems: compactNews,
      maxCandidates: config.maxCandidates,
      memoryContext: options.memoryContext
    }),
    response_format: { type: "json_object" }
  });

  const parsed = parseJsonContent(response);
  const indexes = Array.isArray(parsed.candidateIndexes) ? parsed.candidateIndexes : [];
  const seen = new Set();

  const selected = indexes
    .filter((index) => Number.isInteger(index) && index >= 0 && index < newsItems.length)
    .filter((index) => {
      if (seen.has(index)) {
        return false;
      }
      seen.add(index);
      return true;
    })
    .map((index) => newsItems[index]);

  return enforceTopObservationEligibility(selected, newsItems, config.maxCandidates);
}

function enforceTopObservationEligibility(selectedItems, allItems, limit) {
  const selected = uniqueItemsByUrlOrTitle(selectedItems);
  const topSelected = selected.slice(0, 3);
  const blockedTop = topSelected.filter((item) => !canEnterTop3(item));

  for (const item of blockedTop) {
    console.log(`[candidateRanking] blocked from top3 by credibility: title=${truncateText(item.title, 90)} reason=${item.downgradeReason || item.historyDedupReason || "canEnterTopObservation=false"}`);
  }

  if (!blockedTop.length) {
    return selected.slice(0, limit);
  }

  const selectedKeys = new Set(selected.map(itemKey));
  const replacementPool = allItems
    .filter((item) => canEnterTop3(item))
    .filter((item) => !selectedKeys.has(itemKey(item)))
    .map((item, index) => ({ item, index, score: localCandidateScore(item) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ item }) => item);

  const eligibleSelected = selected.filter((item) => canEnterTop3(item));
  const top3 = uniqueItemsByUrlOrTitle([...eligibleSelected, ...replacementPool]).slice(0, 3);
  const top3Keys = new Set(top3.map(itemKey));
  const rest = uniqueItemsByUrlOrTitle([
    ...selected.filter((item) => !top3Keys.has(itemKey(item))),
    ...replacementPool.filter((item) => !top3Keys.has(itemKey(item)))
  ]);

  return [...top3, ...rest].slice(0, limit);
}

function canEnterTop3(item = {}) {
  const priority = item.originalSourcePriority || item.sourcePriority || item.priority || "";
  if (item.canEnterTopObservation === false || item.shouldBlockTop3 === true) {
    return false;
  }
  if (item.factCredibility === "D") {
    return false;
  }
  if (["P4", "unknown"].includes(priority)) {
    return false;
  }
  return true;
}

function uniqueItemsByUrlOrTitle(items = []) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const key = itemKey(item);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(item);
  }
  return result;
}

function itemKey(item = {}) {
  return String(item.url || item.title || Math.random()).trim().toLowerCase();
}

function compactAnalysisNewsItems(newsItems) {
  return newsItems.map((item, index) => ({
    index,
    title: truncateText(item.title, 180),
    summary: truncateText(item.summary || item.description || item.brief, 520),
    url: item.url,
    source: item.source || item.sourceName,
    sourceName: item.sourceName || item.source,
    sourcePriority: item.sourcePriority || item.priority,
    sourceType: item.sourceType,
    originalSource: item.originalSource,
    originalSourcePriority: item.originalSourcePriority,
    originalSourceType: item.originalSourceType,
    originalSourceDomain: item.originalSourceDomain,
    publishedAt: item.publishedAt,
    fetchedAt: item.fetchedAt,
    newsTimeWindowLabel: item.newsTimeWindowLabel,
    ageHours: Number.isFinite(item.ageHours) ? Math.round(item.ageHours * 10) / 10 : undefined,
    factCredibility: item.factCredibility,
    factStatus: truncateText(item.factStatus, 180),
    sourceQuality: item.sourceQuality,
    uncertaintyNotes: truncateText(item.uncertaintyNotes, 220),
    canUseAsFact: item.canUseAsFact,
    canEnterTopObservation: item.canEnterTopObservation,
    downgradeReason: truncateText(item.downgradeReason, 220),
    verificationStatus: item.verificationStatus,
    needsCrossCheck: item.needsCrossCheck,
    candidateBoost: item.candidateBoost,
    recommendationReason: truncateText(item.recommendationReason, 260),
    clusterSize: item.clusterSize,
    clusterTheme: item.clusterTheme,
    mergedClusterSummary: truncateText(item.mergedClusterSummary, 520),
    relatedItems: Array.isArray(item.relatedItems) ? item.relatedItems.slice(0, 5) : undefined,
    tags: Array.isArray(item.tags) ? item.tags.slice(0, 8) : item.tags,
    historyStatus: item.historyStatus,
    firstSeenAt: item.firstSeenAt,
    firstSeenReport: item.firstSeenReport,
    previousSelectedLevel: item.previousSelectedLevel,
    duplicateRisk: item.duplicateRisk,
    historyDedupReason: truncateText(item.historyDedupReason, 240),
    shouldDownrank: item.shouldDownrank,
    shouldBlockTop3: item.shouldBlockTop3,
    candidateQualityScore: item.candidateQualityScore,
    candidateQualityLevel: item.candidateQualityLevel,
    candidateQualityTopic: item.candidateQualityTopic,
    newsHardness: item.newsHardness,
    ordinaryLearningValue: item.ordinaryLearningValue,
    qualityGateDecision: item.qualityGateDecision,
    qualityGateReasons: Array.isArray(item.qualityGateReasons) ? item.qualityGateReasons.slice(0, 5) : undefined,
    isOpinionOnly: item.isOpinionOnly,
    isMarketingRisk: item.isMarketingRisk,
    isSmallToolOrMinorFeature: item.isSmallToolOrMinorFeature
  }));
}

function truncateText(value, maxLength) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength)}...`;
}

function heuristicSelectCandidates(newsItems, limit = config.maxCandidates) {
  return [...newsItems]
    .map((item, index) => ({ item, index, score: localCandidateScore(item) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(({ item }) => item);
}

function localCandidateScore(item) {
  let score = 0;
  const priority = item.originalSourcePriority || item.sourcePriority || item.priority || "";
  const priorityScore = {
    P0: 55,
    "P0-social": 38,
    P1: 50,
    P2: 32,
    P3: 24,
    P4: 6,
    unknown: 0
  }[priority] ?? 10;

  score += priorityScore;
  if (item.canEnterTopObservation === true) score += 14;
  if (item.canUseAsFact === true) score += 8;
  if (["A", "B"].includes(item.factCredibility)) score += item.factCredibility === "A" ? 12 : 8;
  if (item.candidateBoost === "high") score += 10;
  if (item.candidateBoost === "medium_high") score += 7;
  if (item.newsTimeWindowLabel === "今日发生") score += 8;
  if (item.newsTimeWindowLabel === "近48小时") score += 5;
  if (item.historyStatus === "continued_development") score += 4;
  if (Number.isFinite(item.candidateQualityScore)) score += Math.round(item.candidateQualityScore * 0.45);
  if (item.candidateQualityLevel === "high") score += 12;
  if (item.candidateQualityLevel === "medium") score += 5;
  if (item.candidateQualityLevel === "low") score -= 8;
  if (item.candidateQualityLevel === "reject") score -= 35;
  if (item.newsHardness === "hard") score += 8;
  if (item.newsHardness === "soft") score -= 8;
  if (item.ordinaryLearningValue === "high") score += 6;
  if (item.isOpinionOnly) score -= 18;
  if (item.isSmallToolOrMinorFeature) score -= 10;
  if (item.shouldDownrank) score -= 25;
  if (item.shouldBlockTop3) score -= 45;
  if (priority === "P4" || priority === "unknown") score -= 12;
  if (!item.url) score -= 20;

  return score;
}

function logAnalysisInputStats(newsItems) {
  const payload = JSON.stringify(newsItems);
  const approxTokens = Math.ceil(payload.length / 4);
  console.log(`[analysis] input candidates=${newsItems.length} chars=${payload.length} approxTokens=${approxTokens}`);
}

function chunkArray(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function formatLocalError(error) {
  return String(error?.message || error || "unknown_error").replace(/\s+/g, " ").slice(0, 500);
}

function parseJsonContent(response) {
  const content = response.choices?.[0]?.message?.content || "{}";
  const normalized = content
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  return JSON.parse(normalized || "{}");
}

function normalizeAnalysisReport(report) {
  const rawItems = Array.isArray(report.observations) && report.observations.length
    ? report.observations
    : report.hotspots;

  return {
    summarySentence: report.summarySentence || "当前候选新闻不足，未形成明确的 AI 观察。",
    actionAdvice: normalizeActionAdvice(report.actionAdvice),
    overview: Array.isArray(report.overview) ? report.overview.slice(0, 5) : [],
    industrySignals: normalizeIndustrySignals(report.industrySignals),
    ordinaryOpportunities: normalizeOrdinaryOpportunities(report.ordinaryOpportunities),
    contentTransformationSignals: normalizeContentTransformationSignals(report.contentTransformationSignals),
    contentTopicLibrary: normalizeContentTopicLibrary(report.contentTopicLibrary),
    hotspots: Array.isArray(rawItems) ? rawItems.map(normalizeHotspot) : [],
    downgradedOrExcludedItems: normalizeDowngradedItems(report.downgradedOrExcludedItems),
    trendSummary: {
      coreTrend: report.trendSummary?.coreTrend || "当前候选新闻不足，应用趋势判断有限。",
      applicationDirection: report.trendSummary?.applicationDirection || "当前候选新闻不足，暂无法形成明确应用方向判断。",
      domesticInternationalDiff: report.trendSummary?.domesticInternationalDiff || "当前候选新闻不足，暂无法形成稳定的国内外应用差异判断。",
      watchList: Array.isArray(report.trendSummary?.watchList) ? report.trendSummary.watchList : [],
      suggestions: report.trendSummary?.suggestions || "建议继续观察后续官方发布、产品入口和真实用户案例。"
    },
    opportunityInsights: normalizeOpportunityInsights(report.opportunityInsights)
  };
}

function normalizeHotspot(item) {
  const industryEvent = item.industryEvent || item.whatIsIt || item.whatHappened || item.content || item.brief || "";
  const industryReason = item.industryReason || item.whyPeopleCare || item.whyItMatters || item.importance || item.why || "";
  const industryImportance = normalizeIndustryImportance(item.industryImportance || item.impactLevel || item.category);
  const ordinaryDistance = ["近", "中", "远"].includes(item.ordinaryDistance)
    ? item.ordinaryDistance
    : ["近", "中", "远"].includes(item.distanceToOrdinaryPeople) ? item.distanceToOrdinaryPeople : "中";
  const whatIsIt = item.whatIsIt || item.whatHappened || item.content || item.brief || "";
  const whyPeopleCare = item.whyPeopleCare || item.whyItMatters || item.importance || item.why || "";
  const whoShouldCare = normalizeStringArray(item.whoShouldCare || item.relatedPeople, "普通用户");
  const workflowItems = normalizeStringArray(item.workflow || item.dailyScenario || item.scenarios, "暂未形成明确日常场景判断。");
  const workflow = Array.isArray(item.workflow) ? workflowItems.join("；") : (item.workflow || workflowItems.join("；"));
  const risk = item.risk || item.caution || "仍需关注产品可用范围、隐私、版权和实际效果。";
  const affectedAreas = normalizeStringArray(item.affectedAreas || item.dailyScenario || item.scenarios, "暂无明显影响");
  const category = normalizeCategory(item.category);

  return {
    title: item.title || "",
    industryImportance,
    industryImportanceLabel: industryImportanceLabel(industryImportance),
    ordinaryDistance,
    field: item.field || item.domain || "其他",
    category,
    categoryLabel: item.categoryLabel || categoryLabel(category),
    source: item.source || "",
    sourceType: item.sourceType || "",
    sourcePriority: item.sourcePriority || item.priority || "",
    originalSource: item.originalSource || "",
    originalSourceType: item.originalSourceType || "",
    originalSourcePriority: item.originalSourcePriority || "",
    originalSourceDomain: item.originalSourceDomain || "",
    candidateBoost: item.candidateBoost || "",
    canEnterTopObservation: item.canEnterTopObservation ?? "",
    publishedAt: item.publishedAt || "",
    url: item.url || "",
    factCredibility: item.factCredibility || "",
    promotionBiasRisk: item.promotionBiasRisk || "",
    factStatus: item.factStatus || "",
    sourceQuality: item.sourceQuality || "",
    uncertaintyNotes: item.uncertaintyNotes || "",
    learningHelp: item.learningHelp || item.aiUnderstandingHelp || "",
    selectedLevel: item.selectedLevel || "",
    oneSentenceSummary: item.oneSentenceSummary || item.summary || "",
    whyWorthWatching: item.whyWorthWatching || item.watchReason || "",
    whatToWatchNext: item.whatToWatchNext || item.nextWatch || "",
    tags: normalizeStringArray(item.tags || item.contentTags, "AI行业趋势"),
    scoreSummary: normalizeScoreSummary(item.scoreSummary),
    industryEvent,
    industryReason,
    industryImpact: item.industryImpact || item.trendImpact || item.value || "",
    ordinaryRelation: item.ordinaryRelation || item.ordinaryImpact || "",
    distanceToOrdinaryPeople: ordinaryDistance,
    usability: ["能", "不能", "部分能", "需要等待"].includes(item.usability) ? item.usability : (item.availability || "需要等待"),
    tryAction: item.tryAction || item.howToTry || item.howToUse || "",
    watchSignal: item.watchSignal || item.whatToWatch || "观察产品入口、价格、中文效果、真实案例和隐私/版权边界。",
    howToUseOrObserve: item.howToUseOrObserve || item.howToTry || item.howToUse || item.whatToWatch || "",
    contentTransformationSignals: normalizeContentTransformationSignals(item.contentTransformationSignals),
    contentAngles: normalizeStringArray(item.contentAngles || item.topicAngles || item.creatorAngles, "暂无明确内容选题角度。"),
    opportunityIdeas: normalizeStringArray(item.opportunityIdeas || item.sideHustleIdeas || item.opportunity, "暂无明确副业/商机机会。"),
    affectedAreas,
    riskAndMisunderstanding: item.riskAndMisunderstanding || risk,
    ordinaryConclusion: item.ordinaryConclusion || "",
    whatIsIt,
    whatHappened: whatIsIt,
    whyPeopleCare,
    whyItMatters: whyPeopleCare,
    whoShouldCare,
    relatedPeople: whoShouldCare,
    availability: item.availability || "待验证",
    howToTry: item.howToTry || item.howToUse || "",
    howToUse: item.howToUse || item.howToTry || "",
    whatToWatch: item.whatToWatch || "观察产品入口、价格、中文效果、真实案例和隐私/版权边界。",
    workflow,
    dailyScenario: workflowItems,
    opportunity: item.opportunity || "",
    risk,
    verdict: normalizeVerdict(item.verdict),
    difficulty: ["低", "中", "高"].includes(item.difficulty) ? item.difficulty : "中",
    trendSignal: item.trendSignal || item.trendImpact || item.value || "",
    impactLevel: industryImportance,
    caution: risk
  };
}

function normalizeIndustryImportance(value) {
  return ["S", "A", "B", "C"].includes(value) ? value : "B";
}

function industryImportanceLabel(value) {
  return {
    S: "重大行业信号",
    A: "重要产品/技术变化",
    B: "值得观察的应用落地",
    C: "看看就好"
  }[value] || "值得观察";
}

function normalizeCategory(value) {
  return ["A", "B", "C"].includes(value) ? value : "B";
}

function categoryLabel(category) {
  return {
    A: "今天能用",
    B: "值得观察",
    C: "离普通人较远"
  }[category] || "值得观察";
}

function normalizeVerdict(value) {
  return ["值得立刻试", "值得持续关注", "值得观察", "看看就好", "暂时离普通人较远"].includes(value)
    ? value
    : "值得观察";
}

function emptyAnalysisReport() {
  return {
    summarySentence: "当前候选新闻不足，未形成可分析的今日 AI 观察。",
    actionAdvice: {
      tryNow: ["今天没有特别值得立刻上手的新工具"],
      learnNext: ["建议先关注 AI 工具使用、信息检索和工作流自动化基础。"],
      watchOnly: ["等待下一次 RSS 抓取或补充更稳定的信息源。"]
    },
    overview: ["当前候选新闻不足。"],
    industrySignals: {
      technologyBreakthrough: ["当前候选新闻不足，暂无法提炼技术突破信号。"],
      productChanges: ["当前候选新闻不足，暂无法提炼产品变化信号。"],
      commercialization: ["当前候选新闻不足，暂无法提炼商业化信号。"],
      applicationLanding: ["当前候选新闻不足，暂无法提炼应用落地信号。"],
      entryChanges: ["当前候选新闻不足，暂无法提炼入口变化信号。"]
    },
    ordinaryOpportunities: {
      toolsToTry: ["当前候选新闻不足，暂无法提炼可尝试工具。"],
      skillsToLearn: ["建议先关注 AI 工具使用、信息检索和工作流自动化基础。"],
      contentIdeas: ["当前候选新闻不足，暂无法提炼内容选题。"],
      businessSignals: ["当前候选新闻不足，暂无法提炼副业/商机信号。"],
      noAnxiety: ["当前候选新闻不足，不必做额外行动。"]
    },
    contentTopicLibrary: {
      xiaohongshu: ["当前候选新闻不足，暂无法生成小红书选题。"],
      douyin: ["当前候选新闻不足，暂无法生成抖音口播选题。"],
      wechat: ["当前候选新闻不足，暂无法生成公众号深度选题。"]
    },
    contentTransformationSignals: {
      discussionAngles: ["当前候选新闻不足，暂无法提炼内容转化线索。"],
      ordinaryPeopleQuestions: ["当前候选新闻不足，暂无法提炼普通人关心的问题。"],
      deepDiveQuestions: ["当前候选新闻不足，暂无法提炼后续深挖问题。"],
      relatedScenarios: ["当前候选新闻不足，暂无法提炼关联场景。"],
      materialTags: ["候选新闻不足"]
    },
    hotspots: [],
    downgradedOrExcludedItems: [],
    trendSummary: {
      coreTrend: "当前候选新闻不足。",
      applicationDirection: "当前候选新闻不足，暂无法形成应用方向判断。",
      domesticInternationalDiff: "当前候选新闻不足，暂无法比较国内外应用差异。",
      watchList: [],
      suggestions: "建议等待下一次 RSS 抓取，或补充更稳定的 AI 应用类信息源。"
    },
    opportunityInsights: {
      toolsToTry: ["当前候选新闻不足，暂无法提炼可尝试工具。"],
      workScenarios: ["当前候选新闻不足，暂无法提炼可迁移工作场景。"],
      skillsToLearn: ["建议先关注 AI 工具使用、信息检索和工作流自动化基础。"],
      sideHustleIdeas: ["当前候选新闻不足，暂无法提炼副业方向。"],
      careerSignals: ["当前候选新闻不足，暂无法提炼职业变化信号。"],
      investmentWatch: ["当前候选新闻不足，暂不形成投资/关注方向。"],
      riskReminder: "机会点需要基于持续新闻验证，不构成投资建议。"
    }
  };
}

function normalizeScoreSummary(value = {}) {
  if (!value || typeof value !== "object") {
    return null;
  }

  const breakdown = value.breakdown && typeof value.breakdown === "object" ? value.breakdown : {};
  return {
    total: Number.isFinite(Number(value.total)) ? Number(value.total) : undefined,
    level: value.level || "",
    breakdown: {
      aiRelevance: Number.isFinite(Number(breakdown.aiRelevance)) ? Number(breakdown.aiRelevance) : undefined,
      factCredibility: Number.isFinite(Number(breakdown.factCredibility)) ? Number(breakdown.factCredibility) : undefined,
      industryImpact: Number.isFinite(Number(breakdown.industryImpact)) ? Number(breakdown.industryImpact) : undefined,
      changeStrength: Number.isFinite(Number(breakdown.changeStrength)) ? Number(breakdown.changeStrength) : undefined,
      ordinaryLearningValue: Number.isFinite(Number(breakdown.ordinaryLearningValue)) ? Number(breakdown.ordinaryLearningValue) : undefined,
      timeliness: Number.isFinite(Number(breakdown.timeliness)) ? Number(breakdown.timeliness) : undefined
    },
    deductions: normalizeStringArray(value.deductions, ""),
    selectionReason: value.selectionReason || ""
  };
}

function normalizeDowngradedItems(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => {
      if (typeof item === "string") {
        return { title: item, reason: item, action: "降级或剔除" };
      }
      if (!item || typeof item !== "object") return null;
      return {
        title: item.title || item.newsTitle || "",
        source: item.source || "",
        url: item.url || "",
        factCredibility: item.factCredibility || "",
        score: Number.isFinite(Number(item.score)) ? Number(item.score) : undefined,
        scoreLevel: item.scoreLevel || item.level || "",
        reason: item.reason || item.downgradeReason || item.uncertaintyNotes || "",
        action: item.action || "降级为继续观察"
      };
    })
    .filter((item) => item && (item.title || item.reason));
}

function normalizeContentTransformationSignals(value = {}) {
  return {
    discussionAngles: normalizeStringArray(value.discussionAngles, ""),
    ordinaryPeopleQuestions: normalizeStringArray(value.ordinaryPeopleQuestions, ""),
    deepDiveQuestions: normalizeStringArray(value.deepDiveQuestions, ""),
    relatedScenarios: normalizeStringArray(value.relatedScenarios, ""),
    materialTags: normalizeStringArray(value.materialTags, "")
  };
}

function normalizeOpportunityInsights(value = {}) {
  return {
    toolsToTry: normalizeStringArray(value.toolsToTry, "当天新闻暂未形成明确可尝试工具。"),
    workScenarios: normalizeStringArray(value.workScenarios, "当天新闻暂未形成明确可迁移工作场景。"),
    skillsToLearn: normalizeStringArray(value.skillsToLearn, "建议持续学习 AI 工具使用、信息检索和自动化工作流搭建。"),
    sideHustleIdeas: normalizeStringArray(value.sideHustleIdeas || value.sideHustle, "当天新闻暂未形成明确副业方向。"),
    careerSignals: normalizeStringArray(value.careerSignals || value.employment, "当天新闻暂未形成明确职业变化信号。"),
    investmentWatch: normalizeStringArray(value.investmentWatch, "当天新闻暂未形成明确投资/关注方向；不构成投资建议。"),
    riskReminder: value.riskReminder || "以上仅为基于新闻的机会观察，不构成职业、创业或投资建议。"
  };
}

function normalizeIndustrySignals(value = {}) {
  return {
    technologyBreakthrough: normalizeStringArray(value.technologyBreakthrough, "当天新闻暂未形成明确技术突破信号。"),
    productChanges: normalizeStringArray(value.productChanges, "当天新闻暂未形成明确产品变化信号。"),
    commercialization: normalizeStringArray(value.commercialization, "当天新闻暂未形成明确商业化信号。"),
    applicationLanding: normalizeStringArray(value.applicationLanding, "当天新闻暂未形成明确应用落地信号。"),
    entryChanges: normalizeStringArray(value.entryChanges, "当天新闻暂未形成明确入口变化信号。")
  };
}

function normalizeOrdinaryOpportunities(value = {}) {
  return {
    toolsToTry: normalizeStringArray(value.toolsToTry, "当天新闻暂未形成明确可尝试工具。"),
    skillsToLearn: normalizeStringArray(value.skillsToLearn, "建议持续学习 AI 工具使用、信息检索和自动化工作流搭建。"),
    contentIdeas: normalizeStringArray(value.contentIdeas, "当天新闻暂未形成明确内容选题。"),
    businessSignals: normalizeStringArray(value.businessSignals, "当天新闻暂未形成明确副业/商机信号。"),
    noAnxiety: normalizeStringArray(value.noAnxiety, "不必因为单条新闻制造焦虑，先观察产品化和真实案例。")
  };
}

function normalizeContentTopicLibrary(value = {}) {
  return {
    xiaohongshu: normalizeStringArray(value.xiaohongshu, "普通人如何理解今天的 AI 变化"),
    douyin: normalizeStringArray(value.douyin, "今天 AI 新闻里最值得普通人关注的一点"),
    wechat: normalizeStringArray(value.wechat, "从今天 AI 行业变化看普通人的机会")
  };
}

function normalizeActionAdvice(value = {}) {
  return {
    tryNow: normalizeStringArray(value.tryNow, "今天没有特别值得立刻上手的新工具"),
    learnNext: normalizeStringArray(value.learnNext, "建议关注 AI 工具使用、信息检索和工作流自动化基础。"),
    watchOnly: normalizeStringArray(value.watchOnly, "暂无明确观察项。")
  };
}

function normalizeStringArray(value, fallback) {
  const items = typeof value === "string"
    ? [value.trim()].filter(Boolean)
    : Array.isArray(value)
    ? value.map((item) => String(item || "").trim()).filter(Boolean)
    : [];
  return items.length ? items.slice(0, 5) : [fallback];
}
