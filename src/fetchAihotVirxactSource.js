import Parser from "rss-parser";
import { sources } from "./sources.js";
import { parseDate } from "./date.js";

const SOURCE_NAME = "AIHOT Virxact Selected";
const REQUEST_TIMEOUT_MS = 15000;
const parser = new Parser({
  timeout: REQUEST_TIMEOUT_MS,
  headers: {
    "User-Agent": "Mozilla/5.0 AIHotMonitor/1.0 (+https://github.com)",
    "Accept": "application/rss+xml,application/xml,text/xml",
    "Cache-Control": "no-cache",
    "Pragma": "no-cache"
  }
});

export async function fetchAihotVirxactSource(allSources = sources) {
  const result = await fetchAihotVirxactSourceWithDiagnostics(allSources);
  return result.items;
}

export async function fetchAihotVirxactSourceWithDiagnostics(allSources = sources) {
  const source = allSources.find((item) => item.name === SOURCE_NAME);

  if (!source || source.fetchMode !== "aggregator") {
    return {
      items: [],
      diagnostics: {
        source: SOURCE_NAME,
        rawCount: 0,
        error: "AIHOT Virxact source is not configured as aggregator"
      }
    };
  }

  const feedUrl = source.feeds?.[0] || new URL("/feed.xml", source.url).toString();
  const requestUrl = withCacheBuster(feedUrl);

  try {
    const fetchedAt = new Date().toISOString();
    const feed = await parser.parseURL(requestUrl);
    const items = (feed.items || [])
      .map((item) => normalizeVirxactItem(item, source, feedUrl, fetchedAt))
      .filter(Boolean)
      .slice(0, source.dailyMaxItems || 10);

    return {
      items,
      diagnostics: {
        source: source.name,
        feedUrl,
        requestUrl,
        rawCount: items.length,
        stats: buildAihotStats(items),
        error: null
      }
    };
  } catch (error) {
    return {
      items: [],
      diagnostics: {
        source: source.name,
        feedUrl,
        requestUrl,
        rawCount: 0,
        stats: buildAihotStats([]),
        error: formatFetchError(error)
      }
    };
  }
}

function normalizeVirxactItem(item, source, feedUrl, fetchedAt) {
  const title = cleanText(item.title);
  const url = item.link || item.guid || "";
  const publishedAt = parseDate(item.isoDate || item.pubDate || item.published || item.updated);

  if (!title || !url || !publishedAt) {
    return null;
  }

  const summary = cleanText(item.contentSnippet || item.summary || item.content || "");
  const originalSource = extractOriginalSource(item.creator || item.author || "");
  const tags = inferTags({ title, summary, url, originalSource });
  const sourcePolicy = classifyOriginalSource({ title, summary, url, originalSource });
  const canUseAsPrioritySignal = ["P0", "P0-social", "P1"].includes(sourcePolicy.originalSourcePriority);

  return {
    source: source.name,
    sourceName: source.name,
    sourceLanguage: source.language,
    sourcePriority: "P2",
    sourceType: "curated_aggregator",
    sourceStatus: source.status || "implemented",
    originalSourceType: sourcePolicy.sourceType,
    sourceCredibilityBase: source.credibilityBase,
    sourceTopics: source.topics || [],
    title,
    summary,
    url,
    originalUrl: url,
    originalSource,
    category: tags[0] || "",
    tags,
    recommendationReason: "来自 AIHOT Virxact 精选候选源；只作为热点线索，正式结论需回查原始来源。",
    verificationStatus: "needs_cross_check",
    needsCrossCheck: true,
    canUseAsFact: false,
    canBeWeighted: canUseAsPrioritySignal,
    canEnterTopObservation: sourcePolicy.canEnterTopObservation,
    candidateBoost: sourcePolicy.candidateBoost,
    factStatus: sourcePolicy.factStatus,
    originalSourcePriority: sourcePolicy.originalSourcePriority,
    originalSourceDomain: sourcePolicy.domain,
    originalSourcePolicy: sourcePolicy.policy,
    originalSourceTier: sourcePolicy.tier,
    downgradeReason: sourcePolicy.downgradeReason,
    publishedAt: publishedAt.toISOString(),
    fetchedAt,
    feedUrl,
    fetchMode: "aggregator"
  };
}

function extractOriginalSource(value) {
  const text = cleanText(value);
  const start = text.indexOf("(");
  const end = text.lastIndexOf(")");

  if (start >= 0 && end > start) {
    return text.slice(start + 1, end).trim();
  }

  return text.replace(/^noreply@aihot\.virxact\.com\s*/i, "").trim();
}

function classifyOriginalSource({ title = "", summary = "", url, originalSource }) {
  const domain = getDomain(url);
  const value = `${title} ${summary} ${url} ${domain} ${originalSource}`.toLowerCase();

  if (isOfficialSocialSource(value)) {
    return buildSourcePolicy({
      originalSourcePriority: "P0-social",
      domain,
      sourceType: "official_social",
      tier: "official_social",
      policy: "official_social_needs_confirmation",
      candidateBoost: "medium_high",
      canEnterTopObservation: "conditional",
      factStatus: "官方社媒线索，需回查官网、文档或权威媒体确认",
      downgradeReason: "官方社媒线索，需回查官网、文档或权威媒体确认"
    });
  }

  if (isP4Source(value)) {
    return buildSourcePolicy({
      originalSourcePriority: "P4",
      domain,
      sourceType: isExpertBlogSource(value) ? "expert_blog" : "community",
      tier: "community_or_social",
      policy: "continue_observation_only",
      candidateBoost: "low",
      canEnterTopObservation: false,
      factStatus: isExpertBlogSource(value)
        ? "专家博客线索，适合开发者生态观察，不能单独作为事实依据"
        : "社区线索，只能继续观察",
      downgradeReason: isExpertBlogSource(value)
        ? "originalSource 属于专家/个人博客，不能单独作为事实依据"
        : "originalSource 属于社区/社媒/个人来源，只能作为线索"
    });
  }

  if (isP0Source(value)) {
    return buildSourcePolicy({
      originalSourcePriority: "P0",
      domain,
      sourceType: "official",
      tier: "official",
      policy: "can_weight_after_source_check",
      candidateBoost: "high",
      canEnterTopObservation: true,
      factStatus: "以原始来源为准，需回看原文确认",
      downgradeReason: ""
    });
  }

  if (isP1Source(value)) {
    return buildSourcePolicy({
      originalSourcePriority: "P1",
      domain,
      sourceType: "authoritative_media",
      tier: "authoritative_media",
      policy: "can_weight_after_source_check",
      candidateBoost: "high",
      canEnterTopObservation: true,
      factStatus: "权威媒体报道，需标注报道来源",
      downgradeReason: ""
    });
  }

  if (isP3Source(value)) {
    return buildSourcePolicy({
      originalSourcePriority: "P3",
      domain,
      sourceType: "domestic_media",
      tier: "domestic_media",
      policy: "needs_cross_check",
      candidateBoost: "medium",
      canEnterTopObservation: "conditional",
      factStatus: "国内媒体报道，重大结论需交叉验证",
      downgradeReason: "originalSource 属于国内媒体，重大结论需交叉验证"
    });
  }

  return buildSourcePolicy({
    originalSourcePriority: "unknown",
    domain,
    sourceType: "unknown",
    tier: "unknown",
    policy: "needs_original_source_check",
    candidateBoost: "low",
    canEnterTopObservation: false,
    factStatus: "来源不足，仅作线索",
    downgradeReason: "缺少可识别原始来源或原始来源层级未知"
  });
}

function buildSourcePolicy({ originalSourcePriority, domain, sourceType, tier, policy, candidateBoost, canEnterTopObservation, factStatus, downgradeReason }) {
  return {
    originalSourcePriority,
    domain,
    sourceType,
    tier,
    policy,
    candidateBoost,
    canEnterTopObservation,
    factStatus,
    downgradeReason
  };
}

function isP0Source(value) {
  return /(runwayml\.com|runway：news|openai\.com|anthropic\.com|x\.ai|deepmind\.google|github\.com|github\.blog|huggingface\.co|nvidia\.com|ai\.meta\.com|microsoft\.com|azure\.microsoft\.com|blogs\.microsoft\.com|deepseek\.com|api-docs\.deepseek\.com|qwenlm\.github\.io|alibabacloud\.com|modelscope\.cn|moonshot\.cn|kimi\.com|hunyuan\.tencent|zhipuai|openai|anthropic|google deepmind|github|hugging ?face|nvidia|meta ai|microsoft ai|deepseek|qwen|通义|kimi|moonshot|腾讯混元|智谱|suno\.com|runway)/i.test(value);
}

function isP1Source(value) {
  return /(reuters|reuters\.com|techcrunch|techcrunch\.com|the verge|theverge\.com|mit technology review|technologyreview\.com|venturebeat|venturebeat\.com|bloomberg|bloomberg\.com|financial times|ft\.com|wsj|wall street journal|wsj\.com|scmp|scmp\.com|the information|theinformation\.com)/i.test(value);
}

function isP3Source(value) {
  return /(36kr|36氪|qbitai|量子位|jiqizhixin|机器之心|geekpark|极客公园|zhidx|智东西|latepost|晚点|ithome|it之家)/i.test(value);
}

function isP4Source(value) {
  return /(x\.com|twitter\.com|reddit|hacker news|news\.ycombinator|producthunt|product hunt|medium\.com|substack|simonwillison\.net|个人博客|博客|社区|社媒|论坛|x：)/i.test(value);
}

function isOfficialSocialSource(value) {
  const social = /(x\.com|twitter\.com|x：)/i.test(value);
  if (!social) return false;

  if (/(openai\s*\(@openai\)|@openai\b)/i.test(value)) return true;
  if (/(anthropic\s*\(@anthropic\)|@anthropic\b)/i.test(value)) return true;
  if (/(xai|x\.ai|@xai\b)/i.test(value)) return true;
  if (/elonmusk|@elonmusk/i.test(value)) {
    return /(xai|x\.ai|grok)/i.test(value);
  }
  if (/(suno\s*\(@suno\)|@suno\b)/i.test(value)) return true;
  if (/(openrouter\s*\(@openrouter\)|@openrouter\b)/i.test(value)) return true;
  if (/(runway\s*\(@runway|@runwayml|runway)/i.test(value)) return true;
  if (/(hugging ?face\s*\(@huggingface\)|@huggingface\b)/i.test(value)) return true;
  if (/(github\s*\(@github\)|@github\b)/i.test(value)) return true;

  return false;
}

function isExpertBlogSource(value) {
  return /(simonwillison\.net|simon willison|专家博客|个人博客|博客)/i.test(value);
}

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function buildAihotStats(items) {
  const priorityCounts = {
    P0: 0,
    "P0-social": 0,
    P1: 0,
    P3: 0,
    P4: 0,
    unknown: 0
  };
  const reasonCounts = {};
  let topCandidateCount = 0;
  let watchOnlyCount = 0;

  for (const item of items) {
    const priority = item.originalSourcePriority || "unknown";
    priorityCounts[priority] = (priorityCounts[priority] || 0) + 1;

    if (item.canEnterTopObservation === true) {
      topCandidateCount += 1;
    } else {
      watchOnlyCount += 1;
      const reason = item.downgradeReason || item.factStatus || "未知降级原因";
      reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
    }
  }

  return {
    total: items.length,
    priorityCounts,
    topCandidateCount,
    watchOnlyCount,
    reasonCounts
  };
}

function inferTags({ title, summary, url, originalSource }) {
  const value = `${title} ${summary} ${url} ${originalSource}`.toLowerCase();
  const tags = [];

  addTagIf(tags, value, /(claude|anthropic)/, "Anthropic");
  addTagIf(tags, value, /(openai|chatgpt|gpt)/, "OpenAI");
  addTagIf(tags, value, /(grok|xai|x\.ai)/, "xAI");
  addTagIf(tags, value, /(github|copilot|pull request|代码|coding|claude code)/, "AI 编程");
  addTagIf(tags, value, /(hugging face|huggingface|开源|github\.com)/, "开源/开发者生态");
  addTagIf(tags, value, /(agent|智能体|workflow|工作流)/, "Agent/工作流");
  addTagIf(tags, value, /(model|模型|llm|qwen|deepseek|llama)/, "大模型");
  addTagIf(tags, value, /(video|image|audio|语音|图像|视频|多模态)/, "多模态");
  addTagIf(tags, value, /(api|deploy|部署|rocm|cuda|推理|inference)/, "部署/工程");
  addTagIf(tags, value, /(x\.com|twitter\.com|x：)/, "社区线索");

  return tags.slice(0, 6);
}

function addTagIf(tags, value, pattern, tag) {
  if (pattern.test(value) && !tags.includes(tag)) {
    tags.push(tag);
  }
}

function formatFetchError(error) {
  if (error?.message) {
    return error.message;
  }

  return "Unknown AIHOT Virxact fetch error";
}

function withCacheBuster(url) {
  const parsed = new URL(url);
  parsed.searchParams.set("_aihot_ts", String(Date.now()));
  return parsed.toString();
}

function cleanText(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
