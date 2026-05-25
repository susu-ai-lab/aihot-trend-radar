import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { beijingDateParts } from "./date.js";

const DEFAULT_LIMIT = Number.parseInt(process.env.AIHOT_LOCAL_PREFILTER_LIMIT || "24", 10);
const MIN_LIMIT = 20;
const MAX_LIMIT = 25;

const TOPIC_PATTERNS = [
  { key: "大模型", pattern: /大模型|OpenAI|Anthropic|Claude|GPT|Gemini|DeepSeek|Qwen|通义|Kimi|Moonshot|智谱|Llama/i },
  { key: "Agent", pattern: /Agent|智能体|工作流|workflow|automation|自动化|工具调用/i },
  { key: "算力", pattern: /算力|芯片|GPU|NVIDIA|英伟达|数据中心|电力|inference|推理成本/i },
  { key: "商业化", pattern: /商业化|订阅|付费|API|企业采购|融资|并购|估值|收入|pricing/i },
  { key: "政策安全", pattern: /政策|监管|合规|版权|安全|隐私|伦理|safety|policy|regulation/i },
  { key: "AI编程", pattern: /AI编程|编程|代码|开发者|GitHub|Copilot|Claude Code|Cursor|developer|code/i },
  { key: "企业服务", pattern: /AI办公|办公|企业服务|SaaS|Microsoft 365|Google Workspace|CRM|客服|销售/i },
  { key: "多模态", pattern: /多模态|语音|视频|图像|音频|voice|video|image|Runway|Suno/i }
];

export async function applyLocalPrefilter(newsItems = [], options = {}) {
  const items = Array.isArray(newsItems) ? newsItems : [];
  const limit = normalizeLimit(options.limit || DEFAULT_LIMIT);
  console.log(`[localPrefilter] start items=${items.length} limit=${limit}`);

  const clusteredItems = clusterRelatedItems(items);

  if (clusteredItems.length <= limit) {
    preserveDiagnostics(clusteredItems, newsItems);
    await savePrefilterReport(buildReport({ inputItems: items, selectedItems: clusteredItems, limit, skipped: true }), options).catch((error) => {
      console.warn(`[localPrefilter] save skipped: ${error.message}`);
    });
    console.log(`[localPrefilter] skipped input=${items.length} clustered=${clusteredItems.length}`);
    return clusteredItems;
  }

  const selected = selectBalancedCandidates(clusteredItems, limit);
  preserveDiagnostics(selected, newsItems);
  await savePrefilterReport(buildReport({ inputItems: items, selectedItems: selected, limit, skipped: false }), options).catch((error) => {
    console.warn(`[localPrefilter] save skipped: ${error.message}`);
  });

  console.log(`[localPrefilter] done input=${items.length} clustered=${clusteredItems.length} selected=${selected.length}`);
  return selected;
}

function clusterRelatedItems(items) {
  const clusters = [];

  for (const item of items) {
    const key = buildClusterKey(item);
    const matched = clusters.find((cluster) => {
      if (key && cluster.key && key === cluster.key) return true;
      return titleSimilarity(item.title || "", cluster.representative.title || "") >= 0.74;
    });

    if (matched) {
      matched.items.push(item);
      matched.representative = pickClusterRepresentative(matched.items);
    } else {
      clusters.push({ key, items: [item], representative: item });
    }
  }

  return clusters.map((cluster) => enrichClusterRepresentative(cluster));
}

function enrichClusterRepresentative(cluster) {
  const representative = pickClusterRepresentative(cluster.items);
  const relatedItems = cluster.items
    .filter((item) => item !== representative)
    .slice(0, 6)
    .map((item) => ({
      title: item.title || "",
      sourceName: item.sourceName || item.source || "",
      sourcePriority: item.sourcePriority || item.priority || "",
      originalSource: item.originalSource || "",
      originalSourcePriority: item.originalSourcePriority || "",
      publishedAt: item.publishedAt || "",
      url: item.url || ""
    }));

  if (cluster.items.length <= 1) {
    return representative;
  }

  return {
    ...representative,
    clusterSize: cluster.items.length,
    clusterKey: cluster.key || canonicalTitle(representative.title || ""),
    clusterTheme: buildClusterTheme(cluster),
    relatedItems,
    mergedClusterSummary: buildMergedClusterSummary(cluster.items),
    summary: buildMergedSummary(representative, cluster.items)
  };
}

function pickClusterRepresentative(items) {
  return [...items]
    .map((item, index) => ({ item, index, score: scoreItem(item) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.item || items[0];
}

function buildClusterKey(item = {}) {
  const text = [item.title, item.summary, item.source, item.originalSource].join(" ");
  const normalized = text.toLowerCase();

  if (/google\s*i\/?o|gemini\s*omni|demis\s*hassabis|google.*agent|google.*ai agents/i.test(text)) return "google-io-ai-2026";
  if (/anthropic|claude/i.test(text) && andText(/model|opus|sonnet|haiku|code|enterprise|release|launch|version|kpmg/i, text)) return "anthropic-claude-updates";
  if (/openai|gpt|chatgpt/i.test(text) && andText(/model|voice|agent|codex|api|release|launch|version/i, text)) return "openai-updates";
  if (/xai|grok/i.test(text)) return "xai-grok-updates";
  if (/nvidia|gpu|cuda|vera|blackwell|rubin|data center|数据中心|算力|芯片/i.test(text)) return "ai-infra-compute";
  if (/funding|raises|valuation|融资|估值|并购|acquisition|ipo|investment/i.test(text)) return buildFundingKey(normalized);
  if (/deepseek/i.test(text)) return "deepseek-updates";
  if (/qwen|通义/i.test(text)) return "qwen-updates";
  if (/kimi|moonshot|月之暗面/i.test(text)) return "kimi-moonshot-updates";
  return "";
}

function andText(pattern, text) {
  return pattern.test(text);
}

function buildFundingKey(text) {
  const words = text.match(/[a-z][a-z0-9-]{2,}|[\u4e00-\u9fa5]{2,}/gi) || [];
  const company = words.find((word) => !/funding|raises|valuation|融资|估值|并购|投资|ai|the|and|for|with|from/.test(word.toLowerCase()));
  return company ? `funding-${company.toLowerCase()}` : "ai-funding";
}

function buildClusterTheme(cluster) {
  if (cluster.key === "google-io-ai-2026") return "Google I/O 2026 AI 重点";
  if (cluster.key === "anthropic-claude-updates") return "Anthropic / Claude 更新";
  if (cluster.key === "openai-updates") return "OpenAI 产品与模型更新";
  if (cluster.key === "ai-infra-compute") return "AI 算力与基础设施";
  if (cluster.key?.startsWith("funding-")) return "AI 投融资 / 商业化";
  return cluster.representative.title || "相关 AI 新闻合并";
}

function buildMergedClusterSummary(items) {
  return items.slice(0, 5).map((item) => `${item.sourceName || item.source || "未知来源"}: ${item.title || "未命名"}`).join("；");
}

function buildMergedSummary(representative, items) {
  const base = representative.summary || representative.description || "";
  if (items.length <= 1) return base;
  return [
    base,
    `同类新闻已合并 ${items.length} 条，代表同一行业事件或同一公司/大会的连续动态。`,
    buildMergedClusterSummary(items)
  ].filter(Boolean).join(" ");
}

function titleSimilarity(a, b) {
  const left = new Set(tokenizeTitle(a));
  const right = new Set(tokenizeTitle(b));
  if (!left.size || !right.size) return 0;
  const intersection = [...left].filter((token) => right.has(token)).length;
  return intersection / Math.max(left.size, right.size);
}

function tokenizeTitle(title) {
  return canonicalTitle(title).split(" " ).filter((token) => token.length >= 2);
}

function canonicalTitle(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/gi, " ")
    .replace(/\b(the|a|an|and|or|to|of|for|with|in|on|at|is|are|new|how|what)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function selectBalancedCandidates(items, limit) {
  const ranked = items
    .map((item, index) => ({ item, index, score: scoreItem(item), topic: resolveTopic(item) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const selected = [];
  const selectedIndexes = new Set();

  for (const topic of TOPIC_PATTERNS.map((entry) => entry.key)) {
    const picked = ranked.find((entry) => entry.topic === topic && !selectedIndexes.has(entry.index) && entry.score >= 20);
    if (picked) {
      selected.push(picked);
      selectedIndexes.add(picked.index);
    }
  }

  for (const entry of ranked) {
    if (selected.length >= limit) break;
    if (selectedIndexes.has(entry.index)) continue;
    selected.push(entry);
    selectedIndexes.add(entry.index);
  }

  return selected
    .sort((a, b) => a.index - b.index)
    .map(({ item, score, topic }) => ({
      ...item,
      localPrefilterScore: Math.round(score),
      localPrefilterTopic: topic,
      localPrefilterSelected: true
    }));
}

function scoreItem(item = {}) {
  let score = 0;
  const priority = resolvePriority(item);

  score += { P0: 55, "P0-social": 40, P1: 52, P2: 32, P3: 24, P4: 4, unknown: 0 }[priority] ?? 8;
  if (item.canEnterTopObservation === true) score += 15;
  if (item.canEnterTopObservation === "conditional") score += 5;
  if (item.canUseAsFact === true) score += 10;
  if (item.factCredibility === "A") score += 12;
  if (item.factCredibility === "B") score += 8;
  if (item.candidateBoost === "high") score += 10;
  if (item.candidateBoost === "medium_high") score += 7;
  if (item.newsTimeWindowLabel === "今日发生") score += 10;
  if (item.newsTimeWindowLabel === "近48小时") score += 6;
  if (item.newsTimeWindowLabel === "近72小时官方动态") score += 4;
  if (item.historyStatus === "continued_development") score += 5;
  if (item.historyStatus === "seen_recently") score -= 14;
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
  if (priority === "P4") score -= 18;
  if (priority === "unknown") score -= 22;
  if (!item.url) score -= 20;
  if (hasWeakAiSignal(item)) score -= 18;

  return score;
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

function resolveTopic(item = {}) {
  const text = [item.title, item.summary, item.source, item.originalSource, ...(item.tags || [])].join(" ");
  return TOPIC_PATTERNS.find((entry) => entry.pattern.test(text))?.key || "其他";
}

function hasWeakAiSignal(item = {}) {
  const text = [item.title, item.summary, item.source, item.originalSource, ...(item.tags || [])].join(" ");
  return !/AI|人工智能|大模型|模型|Agent|智能体|芯片|算力|数据中心|OpenAI|Anthropic|Google|DeepMind|NVIDIA|DeepSeek|Qwen|Kimi|GitHub|Hugging Face|多模态|语音|视频|生成/i.test(text);
}

function normalizeLimit(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, parsed));
}

function buildReport({ inputItems, selectedItems, limit, skipped }) {
  const selectedUrls = new Set(selectedItems.map((item) => item.url).filter(Boolean));
  const selectedTitles = new Set(selectedItems.map((item) => item.title).filter(Boolean));
  const rejected = inputItems
    .filter((item) => !selectedUrls.has(item.url) && !selectedTitles.has(item.title))
    .map((item) => ({
      title: item.title || "",
      url: item.url || "",
      sourceName: item.sourceName || item.source || "",
      sourcePriority: item.sourcePriority || item.priority || "",
      originalSourcePriority: item.originalSourcePriority || "",
      reason: buildRejectReason(item)
    }));

  return {
    agent: "Local Prefilter",
    version: "v1",
    generatedAt: new Date().toISOString(),
    limit,
    skipped,
    inputCount: inputItems.length,
    selectedCount: selectedItems.length,
    selectedItems: selectedItems.map((item) => ({
      title: item.title || "",
      url: item.url || "",
      sourceName: item.sourceName || item.source || "",
      sourcePriority: item.sourcePriority || item.priority || "",
      originalSourcePriority: item.originalSourcePriority || "",
      localPrefilterScore: item.localPrefilterScore,
      localPrefilterTopic: item.localPrefilterTopic,
      candidateQualityScore: item.candidateQualityScore,
      candidateQualityLevel: item.candidateQualityLevel,
      candidateQualityTopic: item.candidateQualityTopic,
      newsHardness: item.newsHardness,
      ordinaryLearningValue: item.ordinaryLearningValue,
      qualityGateDecision: item.qualityGateDecision,
      clusterSize: item.clusterSize || 1,
      clusterTheme: item.clusterTheme || "",
      relatedCount: Array.isArray(item.relatedItems) ? item.relatedItems.length : 0
    })),
    rejectedItems: rejected
  };
}

function buildRejectReason(item) {
  if (item.qualityGateDecision === "block_top3") return `候选质量门禁阻止 Top3：${(item.qualityGateReasons || []).join("；")}`;
  if (item.qualityGateDecision === "downrank") return `候选质量门禁建议降权：${(item.qualityGateReasons || []).join("；")}`;
  if (item.shouldBlockTop3) return "最近 3 天已进过 Top3，且没有明确新进展。";
  if (item.shouldDownrank) return "历史去重建议降权。";
  if (resolvePriority(item) === "P4") return "P4 社区/社媒线索，不能优先进入 DeepSeek 排序。";
  if (resolvePriority(item) === "unknown") return "来源层级未识别。";
  if (!item.url) return "缺少原始链接。";
  if (hasWeakAiSignal(item)) return "AI 主线相关性弱。";
  return "本地预筛选分数较低。";
}

async function savePrefilterReport(report, options = {}) {
  const dateParts = options.dateParts || beijingDateParts(options.generatedAt || new Date());
  const slot = options.slot || (Number(dateParts.time.slice(0, 2)) < 12 ? "0930" : "2030");
  const outputDir = path.join(config.rootDir, "data", "local-prefilter");
  await fs.mkdir(outputDir, { recursive: true });
  const filePath = path.join(outputDir, `${dateParts.date}-${slot}.json`);
  await fs.writeFile(filePath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return filePath;
}

function preserveDiagnostics(nextItems, previousItems) {
  if (previousItems?.diagnostics) {
    Object.defineProperty(nextItems, "diagnostics", {
      value: previousItems.diagnostics,
      enumerable: false,
      configurable: true
    });
  }
}
