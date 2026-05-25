import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { beijingDateParts } from "./date.js";

const RISKY_CLAIM_PATTERN = /首个|唯一|最强|最大|千亿|万亿|暴涨|10倍|十倍|颠覆|爆火|全网刷屏|完全免费|无需订阅|正式商用|全面开放|重大突破|官宣|确认|已部署|已成立/;
const RUMOR_PATTERN = /被曝|爆料|消息称|据知情人士|知情人士|供应链|传闻|据传|独家获悉|研报转述|接近.*人士|未获官方回应|暂无官方回应|双方否认|否认/;
const SPECIFIC_NUMBER_PATTERN = /\d+(?:\.\d+)?\s*(?:亿|万|美元|人民币|元|%|TOPS|GB|TB|T|K|tokens?|参数|star|下载|用户|客户|倍)/i;
const AUTHORITY_CITATION_PATTERN = /据\s*(?:CNBC|Reuters|Bloomberg|FT|Financial Times|The Information|WSJ|Wall Street Journal|华尔街日报|路透|彭博|英国金融时报)/i;
const SECONDARY_SOURCE_PATTERN = /AIHOT Virxact Selected|IT之家|36氪快讯|36氪|国内媒体转述|国内媒体|量子位|机器之心|极客公园|智东西|晚点/i;
const FINANCIAL_STRONG_CLAIM_PATTERN = /融资|估值|IPO|上市|并购|收购|收入|营收|盈利|利润|亏损|财报|funding|valuation|IPO|revenue|profit|earnings|acquisition|merger/i;
const MONEY_OR_FORECAST_PATTERN = /(?:\d+(?:\.\d+)?\s*(?:亿|万|亿美元|美元|人民币|元|%|倍|billion|million|bn|m))|(?:\$\s*\d+(?:\.\d+)?\s*(?:billion|million|bn|m)?)|盈利预测|收入预测|估值|IPO\s*时间/i;

export async function applyCredibilityAgent(newsItems = [], options = {}) {
  const items = Array.isArray(newsItems) ? newsItems : [];
  const dateParts = options.dateParts || beijingDateParts(options.generatedAt || new Date());
  const slot = options.slot || (Number(dateParts.time.slice(0, 2)) < 12 ? "0930" : "2030");

  console.log("[credibility] start");

  const enrichedItems = items.map((item) => ({
    ...item,
    ...assessCredibility(item)
  }));

  preserveDiagnostics(enrichedItems, items);

  const report = buildCredibilityReport(enrichedItems, dateParts, slot);
  const filePath = await saveCredibilityReport(report, dateParts, slot);
  console.log(`[credibility] saved: ${filePath}`);
  console.log(`[credibility] done items=${enrichedItems.length} A=${report.summary.A} B=${report.summary.B} C=${report.summary.C} D=${report.summary.D} blockedTop=${report.summary.blockedTopObservation}`);

  return enrichedItems;
}

function assessCredibility(item = {}) {
  const source = item.source || item.sourceName || "";
  const sourcePriority = item.sourcePriority || item.priority || "";
  const sourceType = item.sourceType || "";
  const originalSourcePriority = item.originalSourcePriority || "";
  const text = getItemText(item);
  const hasRumorSignal = RUMOR_PATTERN.test(text);
  const hasRiskyClaim = RISKY_CLAIM_PATTERN.test(text);
  const hasSpecificNumber = SPECIFIC_NUMBER_PATTERN.test(text);
  const authorityCitationResult = assessAuthorityCitation(item, { source, sourcePriority, sourceType, originalSourcePriority, text });
  if (authorityCitationResult) {
    return authorityCitationResult;
  }

  const financialClaimResult = assessFinancialStrongClaim(item, { sourcePriority, originalSourcePriority, text });
  if (financialClaimResult) {
    return financialClaimResult;
  }

  if (source === "AIHOT Virxact Selected" || sourcePriority === "P2" || sourceType === "curated_aggregator") {
    return assessAihotVirxact(item, { originalSourcePriority, hasRiskyClaim, hasSpecificNumber });
  }

  if (sourcePriority === "P0") {
    return buildResult({
      item,
      factCredibility: "A",
      factStatus: "官方确认；行业重要性仍需单独判断",
      sourceQuality: "官方一手来源",
      canEnterTopObservation: true,
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: ["来自官方源或官方文档，事实发生概率较高"],
        needsVerification: hasRiskyClaim || hasSpecificNumber
          ? ["涉及强结论、数字或开放范围时，仍需结合官方原文和第三方反馈判断行业影响"]
          : ["行业影响、用户反馈和实际可用性仍需继续观察"],
        shouldNotBeStatedAsFact: ["不能因为来自官方源就自动写成重大突破"]
      }),
      downgradeReason: ""
    });
  }

  if (sourcePriority === "P1") {
    return buildResult({
      item,
      factCredibility: hasRumorSignal ? "B" : "B",
      factStatus: hasRumorSignal ? "权威媒体报道，但部分细节待官方确认" : "权威媒体报道",
      sourceQuality: "权威媒体",
      canEnterTopObservation: !hasRumorSignal,
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: ["来自权威媒体报道，可作为高可信候选"],
        needsVerification: ["涉及产品功能、参数、价格、发布时间或合作状态时，仍需以官方页面为准"],
        shouldNotBeStatedAsFact: hasRumorSignal ? ["不能把媒体转述或知情人士信息写成官方确认"] : []
      }),
      downgradeReason: hasRumorSignal ? "权威媒体中包含转述/知情人士信号，进入 Top3 前需确认官方边界" : ""
    });
  }

  if (sourcePriority === "P3") {
    const needsCrossCheck = hasRiskyClaim || hasSpecificNumber || hasRumorSignal;
    return buildResult({
      item,
      factCredibility: needsCrossCheck ? "C" : "B",
      factStatus: needsCrossCheck ? "国内科技媒体报道，重大结论需交叉验证" : "国内科技媒体报道",
      sourceQuality: "国内科技媒体",
      canEnterTopObservation: needsCrossCheck ? "conditional" : "conditional",
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: ["来自国内科技媒体，可作为国内动态候选"],
        needsVerification: needsCrossCheck
          ? ["涉及融资、参数、性能、首个、重大突破或具体数字，需交叉验证"]
          : ["行业影响和实际产品边界仍需继续观察"],
        shouldNotBeStatedAsFact: needsCrossCheck ? ["不能把单一国内媒体转述写成确定事实"] : []
      }),
      downgradeReason: needsCrossCheck ? "P3 来源涉及高风险表述或具体数字，需交叉验证后才可进入重点" : ""
    });
  }

  if (sourcePriority === "P4") {
    return buildResult({
      item,
      factCredibility: "C",
      factStatus: "社区/社媒线索，只能继续观察",
      sourceQuality: "社区/社媒/低优先级线索",
      canEnterTopObservation: false,
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: [],
        needsVerification: ["需要官方源、权威媒体或明确原始链接交叉验证"],
        shouldNotBeStatedAsFact: ["不能单独支撑确定事实，不能直接进入 Top3"]
      }),
      downgradeReason: "P4 来源默认不能进入 Top3，只能作为继续观察线索"
    });
  }

  return buildResult({
    item,
    factCredibility: item.source || item.url ? "C" : "D",
    factStatus: "来源层级未识别，需人工复核",
    sourceQuality: "未知来源",
    canEnterTopObservation: false,
    uncertaintyNotes: buildUncertaintyNotes({
      confirmed: [],
      needsVerification: ["缺少明确来源层级，需人工复核来源和原始链接"],
      shouldNotBeStatedAsFact: ["不能写成确定事实"]
    }),
    downgradeReason: "来源层级 unknown，不能进入 Top3"
  });
}


function assessAuthorityCitation(item, { source, sourcePriority, sourceType, originalSourcePriority, text }) {
  const isSecondarySource = sourcePriority === "P2"
    || sourcePriority === "P3"
    || sourcePriority === "P4"
    || sourceType === "curated_aggregator"
    || SECONDARY_SOURCE_PATTERN.test(source || "")
    || SECONDARY_SOURCE_PATTERN.test(text || "");

  if (!isSecondarySource || !AUTHORITY_CITATION_PATTERN.test(text || "")) {
    return null;
  }

  if (!hasOriginalUrl(item)) {
    const reason = "缺少原始权威来源链接，暂不进入 Top3";
    console.log(`[credibility] downgraded due to missing original source: title=${truncateLogTitle(item.title)}`);
    logBlockedTopObservation(item, reason);
    return buildResult({
      item,
      factCredibility: "C",
      factStatus: "媒体转引，缺少原始链接",
      sourceQuality: "转引来源 / 缺少原始权威链接",
      canEnterTopObservation: false,
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: [],
        needsVerification: ["标题或摘要提到 CNBC / Reuters / Bloomberg / FT / The Information / WSJ 等权威来源，但当前条目没有提供 originalUrl"],
        shouldNotBeStatedAsFact: ["不能把二手转述写成权威媒体已确认，不能进入 Top3"]
      }),
      downgradeReason: reason,
      force: true
    });
  }

  if (originalSourcePriority === "P1") {
    return buildResult({
      item,
      factCredibility: "B",
      factStatus: "权威媒体原始链接可见，仍需等待官方确认",
      sourceQuality: "转引来源 / 原始权威媒体链接",
      canEnterTopObservation: true,
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: ["条目保留了 P1 权威媒体原始链接，可作为高可信报道候选"],
        needsVerification: ["仍需等待官方确认，并核对原文上下文、时间和关键数字"],
        shouldNotBeStatedAsFact: ["不能写成官方确认或已官宣"]
      }),
      downgradeReason: "",
      force: true
    });
  }

  const reason = "转引权威媒体但原始来源层级不是 P1，需交叉验证";
  logBlockedTopObservation(item, reason);
  return buildResult({
    item,
    factCredibility: "C",
    factStatus: "媒体转引，原始来源层级需复核",
    sourceQuality: "转引来源 / 原始来源层级不足",
    canEnterTopObservation: false,
    uncertaintyNotes: buildUncertaintyNotes({
      confirmed: [],
      needsVerification: ["需要补充 P1 原始报道链接或 P0 官方确认"],
      shouldNotBeStatedAsFact: ["不能把转引内容写成确定事实"]
    }),
    downgradeReason: reason,
    force: true
  });
}

function assessFinancialStrongClaim(item, { sourcePriority, originalSourcePriority, text }) {
  const hasStrongFinancialClaim = FINANCIAL_STRONG_CLAIM_PATTERN.test(text || "") && MONEY_OR_FORECAST_PATTERN.test(text || "");
  if (!hasStrongFinancialClaim || isOriginalP0OrP1(item, { sourcePriority, originalSourcePriority })) {
    return null;
  }

  const reason = "重大金额、IPO、融资、估值或盈利信息缺少 P0/P1 原始来源，需交叉验证";
  logBlockedTopObservation(item, reason);
  return buildResult({
    item,
    factCredibility: "C",
    factStatus: "重大财务/资本信息需交叉验证",
    sourceQuality: "非 P0/P1 原始来源",
    canEnterTopObservation: false,
    uncertaintyNotes: buildUncertaintyNotes({
      confirmed: [],
      needsVerification: ["涉及金额、融资、并购、IPO、估值、收入或盈利预测，必须回查官方公告或 P1 原始报道"],
      shouldNotBeStatedAsFact: ["不能直接写成确定事实，不能进入 Top3"]
    }),
    downgradeReason: reason,
    force: true
  });
}

function hasOriginalUrl(item = {}) {
  return Boolean(item.originalUrl || item.originalSourceUrl || item.sourceUrl);
}

function isOriginalP0OrP1(item = {}, { sourcePriority, originalSourcePriority } = {}) {
  if (["P0", "P1"].includes(originalSourcePriority) && hasOriginalUrl(item)) {
    return true;
  }
  return ["P0", "P1"].includes(sourcePriority || item.sourcePriority || item.priority || "");
}

function logBlockedTopObservation(item, reason) {
  console.log(`[credibility] blocked from top observation: title=${truncateLogTitle(item.title)} reason=${reason}`);
}

function truncateLogTitle(value) {
  const text = String(value || "untitled").replace(/\s+/g, " ").trim();
  return text.length > 90 ? `${text.slice(0, 90)}...` : text;
}

function assessAihotVirxact(item, signals) {
  const { originalSourcePriority, hasRiskyClaim, hasSpecificNumber } = signals;

  if (["P0", "P1"].includes(originalSourcePriority) && !hasOriginalUrl(item)) {
    const reason = "AIHOT Virxact 标记为 P0/P1 原始来源，但缺少 originalUrl，暂不进入 Top3";
    console.log(`[credibility] downgraded due to missing original source: title=${truncateLogTitle(item.title)}`);
    logBlockedTopObservation(item, reason);
    return buildResult({
      item,
      factCredibility: "C",
      factStatus: "AIHOT Virxact 精选线索，缺少原始来源链接",
      sourceQuality: "精选聚合源 / 原始链接缺失",
      canEnterTopObservation: false,
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: [],
        needsVerification: ["需要补充 P0/P1 原始链接后才能作为重点候选"],
        shouldNotBeStatedAsFact: ["不能把 AIHOT 推荐理由直接写成事实，不能进入 Top3"]
      }),
      downgradeReason: reason,
      force: true
    });
  }

  if (originalSourcePriority === "P0") {
    return buildResult({
      item,
      factCredibility: "B",
      factStatus: "AIHOT Virxact 精选线索，原始来源为 P0；需回看官方原文确认",
      sourceQuality: "精选聚合源 / 原始官方来源",
      canEnterTopObservation: true,
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: ["AIHOT 发现该线索，原始来源层级为 P0"],
        needsVerification: ["必须回看原始官方链接确认标题、发布时间和功能边界"],
        shouldNotBeStatedAsFact: ["不能把 AIHOT 推荐理由直接写成事实"]
      }),
      downgradeReason: ""
    });
  }

  if (originalSourcePriority === "P0-social") {
    return buildResult({
      item,
      factCredibility: "C",
      factStatus: "官方社媒线索，需回查官网、文档或权威媒体确认",
      sourceQuality: "官方社媒线索",
      canEnterTopObservation: "conditional",
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: ["来自明确官方社媒或关键官方账号线索"],
        needsVerification: ["需要官网、文档、GitHub、博客或权威媒体进一步确认"],
        shouldNotBeStatedAsFact: ["不能把社媒线索直接写成官方公告"]
      }),
      downgradeReason: "P0-social 只能条件进入，需回查官网/文档/权威媒体"
    });
  }

  if (originalSourcePriority === "P1") {
    return buildResult({
      item,
      factCredibility: "B",
      factStatus: "AIHOT Virxact 精选线索，原始来源为 P1 权威媒体；需标注报道来源",
      sourceQuality: "精选聚合源 / 权威媒体",
      canEnterTopObservation: true,
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: ["AIHOT 发现该线索，原始来源层级为 P1"],
        needsVerification: ["需要打开原始报道确认关键事实、时间和上下文"],
        shouldNotBeStatedAsFact: ["不能把 AIHOT 推荐理由直接写成事实"]
      }),
      downgradeReason: ""
    });
  }

  if (originalSourcePriority === "P3") {
    return buildResult({
      item,
      factCredibility: hasRiskyClaim || hasSpecificNumber ? "C" : "B",
      factStatus: "AIHOT Virxact 精选线索，原始来源为国内媒体；重大结论需交叉验证",
      sourceQuality: "精选聚合源 / 国内媒体",
      canEnterTopObservation: "conditional",
      uncertaintyNotes: buildUncertaintyNotes({
        confirmed: ["AIHOT 发现该线索，原始来源层级为 P3"],
        needsVerification: ["涉及融资、参数、性能、首个或具体数字时必须交叉验证"],
        shouldNotBeStatedAsFact: ["不能单靠 AIHOT 或单一国内媒体写成确定结论"]
      }),
      downgradeReason: "P3 原始来源需交叉验证，默认不直接进入 Top3"
    });
  }

  return buildResult({
    item,
    factCredibility: "C",
    factStatus: originalSourcePriority === "P4" ? "AIHOT Virxact 社区/专家/个人来源线索，只能继续观察" : "AIHOT Virxact 来源不足，仅作线索",
    sourceQuality: originalSourcePriority === "P4" ? "精选聚合源 / 社区或专家博客" : "精选聚合源 / 未识别原始来源",
    canEnterTopObservation: false,
    uncertaintyNotes: buildUncertaintyNotes({
      confirmed: [],
      needsVerification: ["需要补充官方源或权威媒体交叉验证"],
      shouldNotBeStatedAsFact: ["不能作为事实最终依据，不能进入 Top3"]
    }),
    downgradeReason: originalSourcePriority === "P4"
      ? "AIHOT 原始来源为 P4，只能继续观察"
      : "AIHOT 缺少可识别原始来源或原始来源层级 unknown"
  });
}

function buildResult({ item, factCredibility, factStatus, sourceQuality, uncertaintyNotes, canEnterTopObservation, downgradeReason, force = false }) {
  return {
    factCredibility: force ? factCredibility : item.factCredibility || factCredibility,
    factStatus: force ? factStatus : item.factStatus || factStatus,
    sourceQuality: force ? sourceQuality : item.sourceQuality || sourceQuality,
    uncertaintyNotes: force ? uncertaintyNotes : item.uncertaintyNotes || uncertaintyNotes,
    canEnterTopObservation: force ? canEnterTopObservation : item.canEnterTopObservation ?? canEnterTopObservation,
    downgradeReason: force ? downgradeReason : item.downgradeReason || downgradeReason
  };
}

function buildUncertaintyNotes({ confirmed = [], needsVerification = [], shouldNotBeStatedAsFact = [] }) {
  return {
    confirmed,
    needsVerification,
    shouldNotBeStatedAsFact
  };
}

function getItemText(item) {
  return [
    item.title,
    item.summary,
    item.source,
    item.sourceName,
    item.sourceType,
    item.sourcePriority,
    item.originalSource,
    item.originalSourcePriority,
    item.originalUrl,
    item.originalSourceUrl,
    item.sourceUrl,
    item.factStatus,
    item.recommendationReason,
    item.url,
    ...(Array.isArray(item.tags) ? item.tags : []),
    ...(Array.isArray(item.sourceTopics) ? item.sourceTopics : [])
  ].join(" ");
}

function buildCredibilityReport(items, dateParts, slot) {
  const summary = items.reduce((counts, item) => {
    const key = item.factCredibility || "unknown";
    counts[key] = (counts[key] || 0) + 1;
    if (item.canEnterTopObservation === false) {
      counts.blockedTopObservation += 1;
    }
    return counts;
  }, { A: 0, B: 0, C: 0, D: 0, unknown: 0, blockedTopObservation: 0 });

  return {
    credibilityAgentVersion: "v1",
    generatedAt: new Date().toISOString(),
    date: dateParts.date,
    batch: slot,
    summary,
    items: items.map((item) => ({
      title: item.title || "",
      url: item.url || "",
      sourceName: item.source || item.sourceName || "",
      sourcePriority: item.sourcePriority || "",
      sourceType: item.sourceType || "",
      originalSource: item.originalSource || "",
      originalUrl: item.originalUrl || item.originalSourceUrl || item.sourceUrl || "",
      originalSourcePriority: item.originalSourcePriority || "",
      factCredibility: item.factCredibility || "",
      factStatus: item.factStatus || "",
      sourceQuality: item.sourceQuality || "",
      uncertaintyNotes: item.uncertaintyNotes || {},
      canEnterTopObservation: item.canEnterTopObservation,
      downgradeReason: item.downgradeReason || ""
    }))
  };
}

async function saveCredibilityReport(report, dateParts, slot) {
  const outputDir = path.join(config.rootDir, "data", "credibility");
  await fs.mkdir(outputDir, { recursive: true });
  const filePath = path.join(outputDir, `${dateParts.date}-${slot}.json`);
  await fs.writeFile(filePath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return filePath;
}

function preserveDiagnostics(nextItems, previousItems) {
  if (previousItems?.diagnostics) {
    Object.defineProperty(nextItems, "diagnostics", {
      value: previousItems.diagnostics,
      enumerable: false
    });
  }
}
