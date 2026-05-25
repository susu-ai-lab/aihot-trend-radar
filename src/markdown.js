import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { beijingDateParts } from "./date.js";

export async function writeMarkdownReport({ analysis, hotspots, rawNews, generatedAt = new Date(), dateParts: providedDateParts, slot: providedSlot, reportMeta }) {
  const dateParts = providedDateParts || beijingDateParts(generatedAt);
  const slot = providedSlot || (Number(dateParts.time.slice(0, 2)) < 12 ? "0930" : "2030");
  const filePath = buildDailyReportPath(dateParts, slot);
  await fs.mkdir(path.dirname(filePath), { recursive: true });

  const normalizedAnalysis = normalizeAnalysisInput(analysis, hotspots);
  const content = renderMarkdown({
    analysis: normalizedAnalysis,
    rawNews,
    dateParts,
    slot,
    reportMeta
  });

  await fs.writeFile(filePath, content, "utf8");
  const libraryPath = await writeNewsLibraryFile({
    analysis: normalizedAnalysis,
    rawNews,
    dateParts,
    slot,
    reportPath: filePath,
    generatedAt,
    reportMeta
  });
  console.log(`[library] wrote ${libraryPath}`);
  return filePath;
}

function buildDailyReportPath(dateParts, slot) {
  const reportName = slot === "0930" ? "早报" : "晚报";
  return path.join(config.outputDir, "daily", `${dateParts.date}-${reportName}.md`);
}

function formatBackfillConfidence(value) {
  if (value === "low") return "低";
  if (value === "medium") return "中";
  if (value === "high") return "高";
  return value;
}

async function writeNewsLibraryFile({ analysis, rawNews, dateParts, slot, reportPath, generatedAt, reportMeta }) {
  const libraryDir = path.join(config.rootDir, "data", "news-library");
  await fs.mkdir(libraryDir, { recursive: true });

  const filePath = path.join(libraryDir, `${dateParts.date}-${slot}.json`);
  const content = buildNewsLibraryPayload({ analysis, rawNews, dateParts, slot, reportPath, generatedAt, reportMeta });
  await fs.writeFile(filePath, `${JSON.stringify(content, null, 2)}\n`, "utf8");
  return filePath;
}

function buildNewsLibraryPayload({ analysis, rawNews, dateParts, slot, reportPath, generatedAt, reportMeta }) {
  const reportItems = getReportItems(analysis);
  const payload = {
    date: dateParts.date,
    generatedAt: generatedAt.toISOString(),
    batch: slot,
    reportPath,
    rawNewsCount: Array.isArray(rawNews) ? rawNews.length : 0,
    items: reportItems.map((item, index) => buildLibraryItem(item, index, dateParts.date, slot))
  };

  if (reportMeta?.reportType) {
    payload.reportType = reportMeta.reportType;
    payload.backfillConfidence = reportMeta.backfillConfidence || "";
    payload.backfillSourceMode = reportMeta.backfillSourceMode || "";
    payload.shouldUseForWeeklySummary = reportMeta.shouldUseForWeeklySummary !== false;
    payload.shouldUseForContentGeneration = reportMeta.shouldUseForContentGeneration !== false;
  }

  return payload;
}

function buildLibraryItem(item, index, date, batch) {
  const selectedLevel = index < 3 ? "top3" : "watchlist";
  return {
    id: buildNewsId(item, index, date, batch),
    date,
    batch,
    title: item.title || "",
    url: item.url || "",
    sourceName: item.source || "",
    originalSource: item.originalSource || "",
    sourcePriority: item.sourcePriority || item.originalSourcePriority || "",
    field: normalizeField(item.field),
    factStatus: buildFactStatusLine(item),
    importanceLevel: item.scoreSummary?.level || item.industryImportance || "",
    summary: buildOneSentenceSummary(item),
    industryJudgement: buildIndustryJudgement(item),
    learningValue: buildLearningHelp(item),
    ordinaryPeopleAngle: buildOrdinaryInspiration(item),
    actionSuggestion: {
      learning: buildLearningAction(item),
      observe: buildObserveAction(item),
      try: buildTryNowLine(item),
      noAnxiety: buildNoAnxietyLine(item)
    },
    contentAngles: getContentAngles(item),
    tags: getItemTags(item),
    selectedLevel
  };
}

function renderMarkdown({ analysis, rawNews, dateParts, slot, reportMeta }) {
  const pushType = slot === "0930" ? "早间版" : "晚间版";
  const reportItems = getReportItems(analysis);
  const topItems = reportItems.slice(0, 3);
  const watchlistItems = reportItems.slice(3, 10);
  const lines = [
    "# 今日 AI 观察",
    ""
  ];

  if (reportMeta?.type) {
    lines.push(`报告类型：${reportMeta.type}`);
    if (reportMeta.backfillConfidence) {
      lines.push(`补录可信度：${formatBackfillConfidence(reportMeta.backfillConfidence)}`);
    }
    lines.push(`补录时间：${reportMeta.backfilledAt || "未标注"}`);
    lines.push(`目标日期：${reportMeta.targetDate || dateParts.date}`);
    if (reportMeta.backfillSourceMode) {
      lines.push(`数据来源：${reportMeta.backfillSourceLabel || reportMeta.backfillSourceMode}`);
    }
    if (reportMeta.riskNote) {
      lines.push(`风险说明：${reportMeta.riskNote}`);
    }
    lines.push(`数据来源说明：${reportMeta.dataSourceNote || "本报告为补录版本，基于当前可获取信息与历史素材生成，可能无法完全还原当时新闻状态。"}`);
    lines.push("");
  }

  lines.push(`日期：${dateParts.date}`);
  lines.push(`时间：${dateParts.time}`);
  lines.push(`版本：${pushType}`);

  if (reportMeta?.insufficientHistoricalMaterial) {
    lines.push("");
    lines.push("## 补录说明");
    lines.push("");
    lines.push("历史素材不足，无法可靠还原该批次报告。");
    lines.push("");
    lines.push(`- 目标日期：${reportMeta.targetDate || dateParts.date}`);
    lines.push(`- 目标批次：${pushType}`);
    lines.push(`- 可用候选新闻数：${Array.isArray(rawNews) ? rawNews.length : 0}`);
    lines.push("- 建议：不要将本报告作为正式日报、周报总结或文案生成素材。");
    return `${lines.join("\n")}\n`;
  }

  lines.push("");
  lines.push("## 一句话总览");
  lines.push(analysis.summarySentence || "当前候选新闻不足，未形成明确的 AI 应用趋势判断。");
  lines.push("");
  lines.push("## 今日重点概览");

  const overview = normalizeList(analysis.overview);
  const overviewItems = topItems.length
    ? topItems.map((item) => buildOneSentenceSummary(item))
    : overview.length
    ? overview
    : normalizeList(analysis.hotspots).slice(0, 5);
  const finalOverview = overviewItems.length ? overviewItems : ["当前候选新闻不足。"];
  finalOverview.slice(0, 5).forEach((item) => {
    lines.push(`- ${item}`);
  });

  lines.push("");
  lines.push("## 今日学习重点");
  buildDailyLearningConcepts(analysis).forEach((item) => lines.push(`- ${item}`));

  lines.push("");
  lines.push("## 今日行动建议");
  lines.push("");
  renderGroupedActionAdvice(lines, analysis, topItems);
  lines.push("");

  lines.push("## 今日内容转化线索");
  renderReportContentTransformationSignals(lines, analysis);
  lines.push("");

  lines.push("## 入选观察");

  if (!reportItems.length) {
    lines.push("当前候选新闻不足，未筛选出可分析的今日 AI 观察。");
  } else {
    lines.push("");
    lines.push("### Top 3 深度观察");
    topItems.forEach((item, index) => renderDeepObservation(lines, item, index));

    if (watchlistItems.length) {
      lines.push("");
      lines.push("### Top 4-10 轻量观察");
      watchlistItems.forEach((item, index) => renderLightObservation(lines, item, index + 3));
    }
  }

  lines.push("");
  lines.push("## 普通人机会点");
  lines.push("");
  lines.push("**可尝试工具/功能：**");
  renderList(lines, analysis.opportunityInsights?.toolsToTry || analysis.ordinaryOpportunities?.toolsToTry, "当天新闻暂未形成明确可尝试工具。");
  lines.push("");
  lines.push("**可迁移工作/学习/生活场景：**");
  renderList(lines, analysis.opportunityInsights?.workScenarios, "当天新闻暂未形成明确可迁移场景。");
  lines.push("");
  lines.push("**建议学习技能：**");
  renderList(lines, analysis.opportunityInsights?.skillsToLearn || analysis.ordinaryOpportunities?.skillsToLearn, "建议持续学习 AI 工具使用、信息检索、任务拆解和工作流搭建。");
  lines.push("");
  lines.push("**可探索方向：**");
  renderList(lines, analysis.opportunityInsights?.explorationDirections || analysis.opportunityInsights?.sideHustleIdeas || analysis.ordinaryOpportunities?.businessSignals, "当天新闻暂未形成明确可探索方向。");
  lines.push("");
  lines.push("**内容转化线索：**");
  renderList(lines, analysis.ordinaryOpportunities?.contentIdeas || collectReportSignals(analysis).discussionAngles, "可围绕 AI 行业变化、普通人关系和实际使用场景做后续内容转化。");
  lines.push("");
  lines.push("**职业/技能观察：**");
  renderList(lines, analysis.opportunityInsights?.careerSignals, "继续观察 AI 是否进入真实岗位流程，以及哪些技能会变得更重要。");
  lines.push("");
  lines.push("**风险提醒：**");
  lines.push(sanitizePlatformText(analysis.opportunityInsights?.riskReminder || "以上只是基于新闻的机会观察，不构成职业、创业或投资建议。"));
  lines.push("");

  lines.push("## 已降级或剔除的信息");
  renderDowngradedItems(lines, analysis.downgradedOrExcludedItems);
  lines.push("## 今日总结");
  lines.push("");
  lines.push("**今日核心趋势：**");
  lines.push(analysis.trendSummary?.coreTrend || "当前候选新闻不足，应用趋势判断有限。");
  lines.push("");
  lines.push("**AI 正在进入哪个场景：**");
  lines.push(analysis.trendSummary?.applicationDirection || "当前候选新闻不足，暂无法形成明确应用方向判断。");
  lines.push("");
  lines.push("**国内外差异：**");
  lines.push(analysis.trendSummary?.domesticInternationalDiff || "当前候选新闻不足，暂无法形成稳定比较。");
  lines.push("");
  lines.push("**值得持续关注：**");
  const watchList = analysis.trendSummary?.watchList?.length ? analysis.trendSummary.watchList : ["后续官方发布与权威媒体报道"];
  watchList.forEach((item) => lines.push(`- ${item}`));
  lines.push("");
  lines.push("**普通人该学什么/不必做什么：**");
  lines.push(analysis.trendSummary?.suggestions || "建议结合自己的工作场景，优先试用低门槛、可替代重复劳动的 AI 工具。");
  lines.push("");
  lines.push(`原始新闻数：${Array.isArray(rawNews) ? rawNews.length : 0}`);

  return `${lines.join("\n")}\n`;
}

function renderBlock(lines, label, text) {
  lines.push(`【${label}】`);
  lines.push(sanitizePlatformText(firstText(text, "暂无明确判断。")));
  lines.push("");
}

function getReportItems(analysis) {
  return Array.isArray(analysis.hotspots) ? analysis.hotspots.filter(Boolean).slice(0, 10) : [];
}

function buildNewsId(item, index, date, batch) {
  return `${date}-${batch}-${String(index + 1).padStart(2, "0")}-${hashText(`${item.title || ""}|${item.url || ""}`)}`;
}

function hashText(value) {
  let hash = 0;
  const text = String(value || "");
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(index)) | 0;
  }
  return Math.abs(hash).toString(36);
}

function buildOneSentenceSummary(item) {
  return dehypeText(item.oneSentenceSummary || item.industryEvent || item.whatIsIt || item.whatHappened || item.ordinaryConclusion || "未提供内容摘要。");
}

function getContentAngles(item) {
  const signals = item.contentTransformationSignals || {};
  return uniqueStrings([
    ...normalizeList(signals.discussionAngles),
    ...normalizeList(item.contentAngles)
  ]).slice(0, 5);
}

function getItemTags(item) {
  const signals = item.contentTransformationSignals || {};
  return uniqueStrings([
    ...normalizeList(item.tags),
    ...normalizeList(signals.materialTags),
    buildFallbackMaterialTag(item)
  ]).slice(0, 8);
}

function renderDeepObservation(lines, item, index) {
  lines.push("");
  lines.push(`### 观察 ${index + 1}：${item.title || "未命名新闻"}`);
  lines.push("");
  renderBlock(lines, "领域", normalizeField(item.field));
  renderBlock(lines, "事实状态", buildFactStatusLine(item));
  renderBlock(lines, "评分摘要", buildScoreSummaryLine(item));
  renderBlock(lines, "发生了什么", dehypeText(item.industryEvent || item.whatIsIt || item.whatHappened || "未提供内容摘要。"));
  renderBlock(lines, "行业判断", buildIndustryJudgement(item));
  renderBlock(lines, "对我理解 AI 的帮助", buildLearningHelp(item));
  renderBlock(lines, "普通人启发", buildOrdinaryInspiration(item));
  lines.push("【我可以怎么做】");
  lines.push(`- 学习：${buildLearningAction(item)}`);
  lines.push(`- 观察：${buildObserveAction(item)}`);
  lines.push(`- 可尝试：${buildTryNowLine(item)}`);
  lines.push(`- 不必焦虑：${buildNoAnxietyLine(item)}`);
  lines.push("");
  lines.push("【内容转化线索】");
  renderContentTransformationSignals(lines, item);
  lines.push("");
  renderBlock(lines, "风险和误区", item.riskAndMisunderstanding || item.risk || item.caution || "仍需关注产品可用范围、隐私、版权和实际效果，不要把单条消息过度解读成确定趋势。");
  renderBlock(lines, "普通人一句话结论", item.ordinaryConclusion || "先把这条新闻当作行业信号观察，不必马上跟风行动。");
  renderSourceAndTime(lines, item);
}

function renderLightObservation(lines, item, index) {
  lines.push("");
  lines.push(`### 观察 ${index + 1}：${item.title || "未命名新闻"}`);
  lines.push("");
  renderBlock(lines, "领域", normalizeField(item.field));
  renderBlock(lines, "事实状态", buildFactStatusLine(item));
  renderBlock(lines, "一句话摘要", buildOneSentenceSummary(item));
  renderBlock(lines, "为什么值得观察", item.whyWorthWatching || buildIndustryJudgement(item));
  renderBlock(lines, "后续看什么", item.whatToWatchNext || item.watchSignal || item.whatToWatch || buildObserveAction(item));
  renderBlock(lines, "内容标签", formatList(getItemTags(item), buildFallbackMaterialTag(item)));
  renderSourceAndTime(lines, item);
}

function renderSourceAndTime(lines, item) {
  lines.push("**来源与时间：**");
  lines.push(`- 来源：${item.source || "未标注来源"}`);
  if (item.source === "AIHOT Virxact Selected" || item.originalSource) {
    lines.push(`- 原始来源：${item.originalSource || "未识别"}`);
    lines.push(`- 原始来源层级：${item.originalSourcePriority || "unknown"}`);
  }
  lines.push(`- 时间：${item.publishedAt || "未标注时间"}`);
  lines.push(`- 链接：${item.url || "无链接"}`);
  lines.push("");
}

function renderList(lines, items, fallback) {
  const normalized = uniqueStrings(normalizeList(items));
  (normalized.length ? normalized : [fallback]).forEach((item) => lines.push(`- ${sanitizePlatformText(item)}`));
}

function renderGroupedActionAdvice(lines, analysis, topItems = []) {
  const productSignals = topItems
    .filter((item) => /大模型|Agent|AI搜索|内容平台|硬件|端侧|多模态|AI编程/.test(`${item.field || ""} ${item.title || ""}`))
    .map((item) => buildObserveAction(item));
  const commerceSignals = topItems
    .filter((item) => /商业化|订阅|付费|企业采购|收入|资本|融资|财报/.test(`${item.field || ""} ${item.title || ""} ${item.industryImpact || ""}`))
    .map((item) => buildObserveAction(item));
  const testSignals = [
    ...normalizeList(analysis.actionAdvice?.tryNow),
    ...topItems.map(buildTryNowLine).filter((item) => !/^暂无/.test(item))
  ];
  const riskSignals = topItems
    .filter((item) => /政策|安全|治理|监管|诉讼|版权|隐私|合规/.test(`${item.field || ""} ${item.title || ""} ${item.industryImpact || ""}`))
    .map((item) => buildObserveAction(item));

  lines.push(`- AI 产品趋势：${formatList(productSignals, "观察头部产品是否出现新入口、统一平台、公开 API 或可持续的真实用户案例。")}`);
  lines.push(`- AI 商业化：${formatList([...commerceSignals, ...normalizeList(analysis.actionAdvice?.learnNext)], "关注订阅、API、企业采购、任务交付和财报收入变化，不把单个营销案例当成确定趋势。")}`);
  lines.push(`- AI 工具实测：${formatList(testSignals, "今天没有必须立刻上手的新工具；如要体验，优先用非敏感材料和低风险任务做小样本测试。")}`);
  lines.push(`- AI 风险与治理：${formatList([...riskSignals, ...normalizeList(analysis.actionAdvice?.watchOnly)], "关注官方确认、第三方评测、隐私边界、版权争议和监管信号。")}`);
}

function renderReportContentTransformationSignals(lines, analysis) {
  const signals = collectReportSignals(analysis);

  lines.push(`- 可讨论角度：${formatList(signals.discussionAngles, "AI 行业变化对普通人理解工具、工作流和学习方向有什么意义？")}`);
  lines.push(`- 普通人关心的问题：${formatList(signals.ordinaryPeopleQuestions, "这件事普通人现在能不能用？是否值得投入时间学习？")}`);
  lines.push(`- 适合后续深挖的问题：${formatList(signals.deepDiveQuestions, "它是否会从新闻变成真实产品、客户案例或工作流变化？")}`);
  lines.push(`- 关联工作/学习/生活场景：${formatList(signals.relatedScenarios, "AI 工具学习、工作流优化、信息判断")}`);
  lines.push(`- 素材标签：${formatList(signals.materialTags, "AI行业趋势、普通人用AI、工具评估")}`);
}

function renderContentTransformationSignals(lines, item) {
  const signals = item.contentTransformationSignals || {};
  const discussionAngles = uniqueStrings(normalizeList(signals.discussionAngles).concat(normalizeList(item.contentAngles))).slice(0, 4);
  const ordinaryQuestions = uniqueStrings(normalizeList(signals.ordinaryPeopleQuestions)).slice(0, 4);
  const deepDiveQuestions = uniqueStrings(normalizeList(signals.deepDiveQuestions)).slice(0, 4);
  const relatedScenarios = uniqueStrings(normalizeList(signals.relatedScenarios).concat(normalizeList(item.affectedAreas))).slice(0, 4);
  const materialTags = uniqueStrings(normalizeList(signals.materialTags)).slice(0, 8);

  lines.push(`- 可讨论角度：${formatList(discussionAngles, buildFallbackDiscussionAngle(item))}`);
  lines.push(`- 普通人关心的问题：${formatList(ordinaryQuestions, "这件事普通人现在能不能用？是否值得投入时间学习？")}`);
  lines.push(`- 适合后续深挖的问题：${formatList(deepDiveQuestions, "它是否会从新闻变成真实产品、客户案例或工作流变化？")}`);
  lines.push(`- 关联场景：${formatList(relatedScenarios, "AI 工具学习、工作流优化、信息判断")}`);
  lines.push(`- 素材标签：${formatList(materialTags, buildFallbackMaterialTag(item))}`);
}

function collectReportSignals(analysis) {
  const direct = analysis.contentTransformationSignals || {};
  const hotspots = Array.isArray(analysis.hotspots) ? analysis.hotspots : [];
  const hotspotSignals = hotspots.flatMap((item) => {
    const signals = item.contentTransformationSignals || {};
    return [{
      discussionAngles: normalizeList(signals.discussionAngles).concat(normalizeList(item.contentAngles)),
      ordinaryPeopleQuestions: normalizeList(signals.ordinaryPeopleQuestions),
      deepDiveQuestions: normalizeList(signals.deepDiveQuestions),
      relatedScenarios: normalizeList(signals.relatedScenarios).concat(normalizeList(item.affectedAreas)),
      materialTags: normalizeList(signals.materialTags)
    }];
  });

  return {
    discussionAngles: uniqueStrings([
      ...normalizeList(direct.discussionAngles),
      ...normalizeList(analysis.ordinaryOpportunities?.contentIdeas),
      ...hotspotSignals.flatMap((item) => item.discussionAngles)
    ]).slice(0, 5),
    ordinaryPeopleQuestions: uniqueStrings([
      ...normalizeList(direct.ordinaryPeopleQuestions),
      ...hotspotSignals.flatMap((item) => item.ordinaryPeopleQuestions)
    ]).slice(0, 5),
    deepDiveQuestions: uniqueStrings([
      ...normalizeList(direct.deepDiveQuestions),
      ...normalizeList(analysis.trendSummary?.watchList),
      ...hotspotSignals.flatMap((item) => item.deepDiveQuestions)
    ]).slice(0, 5),
    relatedScenarios: uniqueStrings([
      ...normalizeList(direct.relatedScenarios),
      ...normalizeList(analysis.opportunityInsights?.workScenarios),
      ...hotspotSignals.flatMap((item) => item.relatedScenarios)
    ]).slice(0, 5),
    materialTags: uniqueStrings([
      ...normalizeList(direct.materialTags),
      ...hotspotSignals.flatMap((item) => item.materialTags)
    ]).slice(0, 8)
  };
}

function renderDowngradedItems(lines, items) {
  const normalized = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!normalized.length) {
    lines.push("- 本次结构化结果未提供单独降级清单；未进入“入选观察”的低可信、重复旧闻、来源不稳或具体数字缺少来源支撑的信息，不作为正式结论。");
    lines.push("");
    return;
  }

  const seen = new Set();
  normalized.forEach((item) => {
    if (typeof item === "string") {
      const key = canonicalText(item);
      if (seen.has(key)) return;
      seen.add(key);
      lines.push(`- ${item}`);
      return;
    }

    const title = item.title || item.newsTitle || "未命名信息";
    const key = canonicalText(item.url || title);
    if (seen.has(key)) return;
    seen.add(key);
    const reason = item.reason || item.downgradeReason || item.uncertaintyNotes || "来源或事实边界不足，暂不进入重点观察。";
    const score = Number.isFinite(Number(item.score)) ? `评分 ${Number(item.score)} 分` : "";
    const level = item.scoreLevel || item.level || "";
    const action = item.action || "";
    const meta = [score, level, action].filter(Boolean).join("，");
    lines.push(`- ${title}${meta ? `（${meta}）` : ""}：${reason}`);
  });
  lines.push("");
}

function normalizeField(field) {
  return firstText(field, "其他");
}

function buildFactStatusLine(item) {
  const text = [
    item.title,
    item.source,
    item.sourceQuality,
    item.factStatus,
    item.uncertaintyNotes,
    item.industryEvent,
    item.whatHappened,
    item.url
  ].join(" ");

  const status = inferFactStatus(item, text);
  const uncertainty = formatUncertaintyNotes(item.uncertaintyNotes);
  if (uncertainty && !/未标注|未提供|无|暂无/.test(uncertainty)) {
    return `${status}；不确定性：${uncertainty}`;
  }

  return status;
}

function buildScoreSummaryLine(item) {
  const score = item.scoreSummary;
  if (!score || typeof score !== "object") {
    return "模型未提供结构化评分摘要；请优先参考事实状态、来源质量、行业判断和降级清单。";
  }

  const total = Number.isFinite(Number(score.total)) ? `${Number(score.total)} 分` : "未标注总分";
  const level = score.level || "未标注档位";
  const breakdown = score.breakdown && typeof score.breakdown === "object" ? score.breakdown : {};
  const parts = [
    formatScorePart("AI相关性", breakdown.aiRelevance),
    formatScorePart("事实可信度", breakdown.factCredibility),
    formatScorePart("行业影响力", breakdown.industryImpact),
    formatScorePart("变化强度", breakdown.changeStrength),
    formatScorePart("普通人学习价值", breakdown.ordinaryLearningValue),
    formatScorePart("时效性", breakdown.timeliness)
  ].filter(Boolean);
  const deductions = normalizeList(score.deductions);
  const reason = firstText(score.selectionReason, "");

  return [
    `${total}，${level}`,
    parts.length ? `拆分：${parts.join("，")}` : "",
    deductions.length ? `扣分：${deductions.join("；")}` : "",
    reason ? `入选理由：${reason}` : ""
  ].filter(Boolean).join("。");
}

function formatScorePart(label, value) {
  if (!Number.isFinite(Number(value))) return "";
  return `${label}${Number(value)}`;
}

function inferFactStatus(item, text) {
  const source = String(item.source || "");
  const sourceType = String(item.sourceType || "");
  const sourceQuality = String(item.sourceQuality || "");
  const url = String(item.url || "");
  const value = `${text} ${sourceType} ${sourceQuality} ${url}`;
  const provided = String(item.factStatus || item.status || "").trim();

  if (/AIHOT Virxact Selected/i.test(source) || /curated_aggregator/i.test(sourceType)) {
    return provided && !/官方确认/.test(provided)
      ? provided
      : "精选候选线索，需回查原始来源";
  }

  if (/双方否认|否认|未获官方回应|暂无官方回应|未回应|存在争议|说法不一/.test(value)) {
    return "存在争议，需继续观察";
  }

  if (/被曝|独家获悉|消息称|据知情人士|知情人士|供应链消息|供应链|传闻|据传|爆料|研报转述|消息人士|接近.*人士/.test(value)) {
    return "媒体转述/爆料，待进一步确认";
  }

  if (isOfficialSource(source, url, sourceQuality)) {
    return "官方确认；行业影响仍需结合第三方反馈判断";
  }

  if (isGlobalAuthoritySource(source, url)) {
    return "权威媒体报道；如涉及产品功能、参数、价格或开放范围，仍需以官方页面为准";
  }

  if (isDomesticTechSource(source, url)) {
    return "国内科技媒体报道；具体数据和商业化进展需继续交叉验证";
  }

  if (/权威媒体报道|官方确认|国内科技媒体报道|待官方确认|继续观察/.test(provided) && !/可信度未标注|宣传偏差风险未标注|待验证/.test(provided)) {
    return provided;
  }

  if (item.source || item.url) {
    return "来源可见，但细节仍需人工复核";
  }

  return "来源缺失，不能写成确定事实";
}

function formatUncertaintyNotes(value) {
  if (!value) return "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(formatUncertaintyNotes).filter(Boolean).join("；");
  if (typeof value === "object") {
    return Object.entries(value)
      .flatMap(([key, item]) => normalizeList(item).map((text) => `${key}: ${text}`))
      .join("；");
  }
  return String(value).trim();
}

function isOfficialSource(source, url, sourceQuality) {
  const value = `${source} ${url} ${sourceQuality}`;
  return /官方|官方一手来源|OpenAI|Anthropic|DeepMind|Google AI|Meta AI|Microsoft AI|NVIDIA|Hugging Face|xAI|Grok|DeepSeek|Moonshot|Kimi|智谱|通义|Qwen|百度文心|腾讯混元|openai\.com|anthropic\.com|deepmind\.google|ai\.googleblog\.com|meta\.com|microsoft\.com|nvidia\.com|huggingface\.co|x\.ai|deepseek\.com|moonshot\.cn|zhipuai\.cn|aliyun\.com|qwenlm\.github\.io|baidu\.com|tencent\.com/.test(value);
}

function isGlobalAuthoritySource(source, url) {
  const value = `${source} ${url}`;
  return /Reuters|TechCrunch|The Verge|Bloomberg|WSJ|Wall Street Journal|Financial Times|FT\b|MIT Technology Review|Associated Press|AP News|VentureBeat|Wired|reuters\.com|techcrunch\.com|theverge\.com|bloomberg\.com|wsj\.com|ft\.com|technologyreview\.com|apnews\.com|venturebeat\.com|wired\.com/i.test(value);
}

function isDomesticTechSource(source, url) {
  const value = `${source} ${url}`;
  return /36氪|晚点|LatePost|机器之心|量子位|极客公园|智东西|36kr\.com|jiqizhixin\.com|qbitai\.com|geekpark\.net|zhidx\.com/i.test(value);
}

function buildIndustryJudgement(item) {
  return firstText(
    item.industryImpact || item.industryReason || item.trendSignal || item.whyPeopleCare || item.whyItMatters,
    "这条新闻暂时只能作为行业信号观察，尚不足以判断是否会改变产品形态、商业模式或工作流。"
  );
}

function getItemText(item) {
  return [
    item.field,
    item.title,
    item.source,
    item.sourceType,
    item.category,
    item.tags,
    item.industryEvent,
    item.industryImpact,
    item.industryReason,
    item.ordinaryRelation,
    item.whyPeopleCare,
    item.whyItMatters,
    item.watchSignal,
    item.tryAction
  ].join(" ");
}

function getTopicType(item) {
  const field = normalizeField(item.field).replace(/\s+/g, "");
  const text = getItemText(item);

  if (/AI编程|开发者|开源生态|代码|工程/.test(field)) return "developer";
  if (/AI搜索|内容平台|内容创作|搜索|信息获取/.test(field)) return "content-search";
  if (/大模型|平台/.test(field)) return "model-platform";
  if (/多模态|语音|音频|视频|图像/.test(field)) return "voice";
  if (/端侧|本地推理|硬件|手机|PC/.test(field)) return "edge";
  if (/芯片算力|算力|芯片|数据中心/.test(field)) return "infrastructure";
  if (/Agent|工作流|自动化/.test(field)) return "agent";
  if (/政策安全|AI安全|政策|监管|版权|伦理|合规/.test(field)) return "policy";
  if (/商业化|订阅|付费|企业采购|资本市场|投融资并购/.test(field)) return "commerce";

  if (/AI编程|开发者|代码|GitHub|工具链|工程流程|工程效率|Innovation Graph/i.test(text)) return "developer";
  if (/AI搜索|搜索入口|内容分发|内容平台|信息获取|小红书|Dots/i.test(text)) return "content-search";
  if (/本地推理|本地运行|离线|端侧/.test(text)) return "edge";
  if (/算力|芯片|GPU|数据中心|推理成本|训练成本|显存|服务器|内存共享/.test(text)) return "infrastructure";
  if (/国产|适配|私有化|本地部署|信创|政企/.test(text)) return "model-adaptation";
  if (/语音|音频|Voice|转写|通话|实时/.test(text)) return "voice";
  if (/Agent|工作流|桌面|Computer|浏览器|跨应用|操作系统/.test(text)) return "agent";
  if (/端侧|手机|PC|设备/.test(text)) return "edge";
  if (/大模型|模型平台|API|权限|生态|部署/.test(text)) return "model-platform";
  if (/政策|监管|安全|版权|隐私|伦理|加密|合规/.test(text)) return "policy";
  if (/商业化|订阅|付费|API|企业采购|收入|定价/.test(text)) return "commerce";

  return "general";
}

function buildLearningHelp(item) {
  const text = getItemText(item);
  const topic = getTopicType(item);

  if (topic === "developer") {
    return "这条新闻帮我理解：代码行为、工具链和工程流程，正在成为 AI 时代重要的数据与生产力资产。";
  }
  if (topic === "model-platform") {
    return "这条新闻帮我理解：大模型落地不只看参数，还要看部署方式、API、成本、权限边界和生态接入。";
  }
  if (topic === "content-search") {
    return "这条新闻帮我理解：AI 正在重构搜索入口和内容分发逻辑，平台竞争会从“谁有内容”变成“谁能更好理解和组织需求”。";
  }
  if (topic === "infrastructure") {
    return "这条新闻帮我理解：AI 服务的价格、稳定性和可用范围，背后会受到算力架构、芯片供给、数据中心和电力基础设施影响。";
  }
  if (topic === "model-adaptation") {
    return "这条新闻帮我理解：大模型落地不只看参数，还要看芯片适配、私有化部署、政企合规和真实运行成本。";
  }
  if (topic === "policy") {
    return "这条新闻帮我理解：AI 安全不是附加题，它会影响产品能否进入企业、教育、医疗和公共服务等真实场景。";
  }
  if (topic === "voice") {
    return "这条新闻帮我理解：语音 AI 正在从识别和转写，走向理解上下文、调用工具和完成任务。";
  }
  if (topic === "agent") {
    return "这条新闻帮我理解：AI 正从回答问题走向执行任务，竞争点从模型能力变成工作流接入能力。";
  }
  if (topic === "edge") {
    return "这条新闻帮我理解：本地推理和端侧 AI 的价值在于隐私、低延迟、离线可用和硬件门槛，而不只是把模型搬到电脑上。";
  }
  if (topic === "commerce") {
    return "这条新闻帮我理解：AI 商业化正在从简单订阅，走向 API、企业采购和能交付结果的高价值任务。";
  }

  const provided = firstText(item.learningHelp || item.aiUnderstandingHelp, "");
  if (provided) return `这条新闻帮我理解：${provided}`;

  return "这条新闻帮我理解：判断 AI 新闻不能只看热度，要同时看来源、产品入口、真实用户、成本结构和工作流变化。";
}

function buildOrdinaryInspiration(item) {
  const relation = firstText(
    item.ordinaryRelation || item.ordinaryImpact || item.ordinaryPeopleAngle,
    buildOrdinaryRelationFallback(item)
  );
  const observe = firstText(item.watchSignal || item.whatToWatch || item.howToUseOrObserve, buildObserveAction(item));
  const action = buildSmallAction(item);

  return [
    `- 这和普通人有什么关系：${dehypeText(relation)}`,
    `- 我应该观察什么：${dehypeText(observe)}`,
    `- 我现在可以做什么小动作：${dehypeText(action)}`
  ].join("\n");
}

function buildOrdinaryRelationFallback(item) {
  const topic = getTopicType(item);
  if (topic === "policy") return "它会影响 AI 公司如何处理数据、版权、商业化和治理边界，最终影响普通用户能用到什么样的产品。";
  if (topic === "commerce") return "它说明 AI 公司正在把能力变成可收费的产品或服务，普通人未来会更常遇到免费版和付费版的选择。";
  if (topic === "agent") return "它提示 AI 正在从回答问题走向执行任务，普通人以后使用工具时会更需要说清目标、材料和验收标准。";
  if (topic === "developer") return "它会降低一部分技术门槛，但不会替代需求判断、测试和结果验收。";
  if (topic === "infrastructure") return "它会间接影响 AI 工具的速度、价格和稳定性，普通人不必研究细节，但要知道成本不是凭空消失的。";
  return "它和普通人的关系不一定是马上可用，而是帮助判断 AI 正在进入哪些产品、场景和工作流。";
}

function buildSmallAction(item) {
  const tryLine = buildTryNowLine(item);
  if (tryLine && !/^暂无/.test(tryLine)) return tryLine;

  const topic = getTopicType(item);
  if (topic === "policy") return "把它加入观察清单，后续重点看官方回应、判决结果、产品条款或隐私设置是否变化。";
  if (topic === "commerce") return "下次看到相关产品时，顺手记录它的免费额度、付费点和实际能完成的任务。";
  if (topic === "agent") return "拿一个自己的小任务写出目标、输入材料、期望输出和验收标准，先练任务拆解。";
  if (topic === "developer") return "如果有官方文档或示例仓库，可以收藏入口，用非核心项目做一次小测试。";
  if (topic === "infrastructure") return "不用追硬件参数，重点记录它是否导致 AI 服务变快、变便宜或开放范围扩大。";
  return "先收藏原始来源和关键问题，等出现官方入口、第三方评测或真实案例后再决定是否投入时间。";
}

function buildLearningAction(item) {
  const topic = getTopicType(item);

  if (topic === "developer") return "学习 AI 编程工具链、代码行为数据、工程流程自动化和开发者生态的基本逻辑。";
  if (topic === "model-platform") return "学习模型部署方式、API 调用、成本结构、权限边界和生态接入方式。";
  if (topic === "content-search") return "学习 AI 搜索、内容分发、推荐入口和平台如何理解用户需求。";
  if (topic === "infrastructure") return "学习 AI 基建、GPU 利用率、推理成本、内存/显存瓶颈和国产算力生态。";
  if (topic === "model-adaptation") return "学习大模型适配、API 开放、私有化部署、政企客户和国产芯片生态。";
  if (topic === "policy") return "学习 AI 安全、隐私保护、加密、版权和监管边界。";
  if (topic === "voice") return "开发者可以学习语音 API、实时交互和意图识别；普通用户可以理解语音能力如何进入日常应用。";
  if (topic === "agent") return "学习 Agent 工作流设计：目标理解、工具调用、状态记忆和结果校验。";
  if (topic === "edge") return "学习端侧 AI、云端 AI、本地数据处理和设备能力调用的区别。";
  if (topic === "commerce") return "学习 AI 产品定价、API 计费、企业采购和任务交付模式。";

  return "学习如何判断 AI 新闻的事实来源、产品边界和真实使用场景。";
}

function buildObserveAction(item) {
  const topic = getTopicType(item);
  const provided = firstText(item.watchSignal || item.whatToWatch, "");

  if (topic === "developer") return "观察是否有真实开发者采用、官方文档、开源仓库、插件生态、企业代码流程案例和安全边界。";
  if (topic === "model-platform") return "观察 API 是否开放、价格是否清晰、权限边界是否明确、是否有生态合作和真实应用案例。";
  if (topic === "content-search") return "观察它是否改变搜索入口、内容发现方式、创作者分发逻辑和用户获取信息的路径。";
  if (topic === "infrastructure") return "观察 GPU 利用率、推理成本、国产算力适配、云厂商价格和真实部署案例。";
  if (topic === "model-adaptation") return "观察 API 是否开放、是否支持私有化部署、是否有政企客户、是否适配国产芯片生态。";
  if (topic === "policy") return "观察监管口径、隐私和数据安全要求、企业合规案例，以及产品是否调整默认功能。";
  if (topic === "voice") return "开发者观察 API 文档、延迟、价格和稳定性；普通用户观察它是否集成到 ChatGPT、飞书、钉钉、千问等应用中。";
  if (topic === "agent") return "观察它是否能完成真实跨应用任务、是否有权限边界、是否有第三方评测和稳定用户案例。";
  if (topic === "edge") return "观察是否支持本地运行、数据是否离开设备、离线能力和设备调用边界。";

  return provided || "看是否有真实客户、开放 API、付费场景、第三方评测或官方进一步确认。";
}

function buildNoAnxietyLine(item) {
  const distance = item.ordinaryDistance || item.distanceToOrdinaryPeople;
  if (distance === "远") {
    return "这条新闻短期离日常使用较远，先关注它是否出现可用入口、价格变化、客户案例或官方说明。";
  }
  if (item.factCredibility === "B" || item.factCredibility === "C") {
    return "信息仍有不确定性，不需要根据单条消息做决定，等官方确认或第三方评测。";
  }
  return "不要因为单条新闻改变方向，先看它是否能进入你的真实任务和稳定工作流。";
}

function buildTryNowLine(item) {
  const topic = getTopicType(item);
  if (topic === "policy" || topic === "infrastructure" || topic === "model-adaptation" || topic === "model-platform") {
    return "暂无，不必强行动手；这类新闻更适合先学习概念和观察后续信号。";
  }

  if (topic === "developer") {
    return "如果有官方文档、示例仓库或公开入口，可以用非核心项目做小范围测试；不要直接接入重要生产流程。";
  }

  if (topic === "content-search") {
    return "可以观察产品入口是否对你的账号开放，用非敏感主题做低风险体验；不要把单次结果当作稳定分发规律。";
  }

  if (topic === "voice") {
    if (/API|开发者|SDK/.test(getItemText(item))) {
      return "开发者可以查看官方 API 文档，用非敏感音频做小样本测试；普通用户先观察是否进入常用应用。";
    }
    return "普通用户先观察它是否集成到常用应用；不要上传敏感音频或隐私材料做测试。";
  }

  if (item.usability === "能" || item.usability === "部分能") {
    const action = firstText(item.tryAction || item.howToTry || item.howToUse, "");
    if (action) {
      const suffix = /官方页面|账号开放|非敏感|低风险/.test(action)
        ? "建议用非敏感材料小范围测试，不要把体验结果直接用于重要工作。"
        : "建议用非敏感材料小范围测试，并先查看官方页面是否对你的账号开放。";
      return `${action}。${suffix}`;
    }
    return "可以查看官方页面是否对你的账号开放；如果要体验，优先用非敏感文件或低风险任务测试。";
  }
  return "暂无，不必强行动手。";
}

function buildDailyLearningConcepts(analysis) {
  const hotspots = Array.isArray(analysis.hotspots) ? analysis.hotspots : [];
  const topItems = hotspots.slice(0, 3);
  const concepts = [
    ...topItems.flatMap(buildItemLearningConcepts),
    ...normalizeList(analysis.opportunityInsights?.skillsToLearn),
    ...normalizeList(analysis.ordinaryOpportunities?.skillsToLearn),
    ...hotspots.slice(3).flatMap(buildItemLearningConcepts)
  ];
  const fallback = [
    "任务拆解：把目标拆成输入、处理、输出和验收标准，才能更好使用 AI。",
    "事实可信度：判断一条 AI 新闻时，先看官方来源、权威媒体和第三方验证，而不是只看标题热度。",
    "行业落地：真正值得关注的 AI 变化，通常会进入具体产品、业务流程、客户案例或付费场景。"
  ];

  return uniqueStrings([...concepts, ...fallback]).map((item) => formatLearningConcept(item, analysis)).slice(0, 3);
}

function buildItemLearningConcepts(item) {
  const concepts = [];
  const topic = getTopicType(item);
  const text = getItemText(item);

  if (topic === "developer") {
    concepts.push("开发者生态：理解代码行为、工具链和工程流程为什么会成为 AI 时代的重要生产力资产。");
  }
  if (topic === "content-search") {
    concepts.push("AI 搜索与内容分发：理解 AI 如何改变用户找信息、平台分发内容和创作者被看见的方式。");
  }
  if (topic === "model-platform") {
    concepts.push("大模型平台化：大模型落地不只看参数，还要看 API、部署成本、权限边界和生态接入。");
  }
  if (topic === "edge") {
    concepts.push("本地推理与端侧 AI：理解隐私、低延迟、离线可用和硬件门槛为什么会影响 AI 产品形态。");
  }
  if (/算力|芯片|GPU|数据中心|推理成本|训练成本|显存|服务器/.test(text)) {
    concepts.push("AI 基础设施：理解 GPU、内存、推理成本和服务器架构为什么会影响 AI 产品价格与稳定性。");
  }
  if (/国产|适配|私有化|本地部署|信创|政企/.test(text)) {
    concepts.push("大模型落地适配：大模型能不能进入企业，不只看参数，还要看芯片适配、私有化部署和合规要求。");
  }
  if (/政策|监管|安全|版权|隐私|伦理|加密|合规/.test(text)) {
    concepts.push("模型安全：理解 AI 的可靠性、责任边界、版权和隐私为什么会影响产品落地。");
  }
  if (/语音|音频|Voice|转写|通话|实时/.test(text)) {
    concepts.push("语音 AI：语音能力正在从转写和识别，走向理解意图并触发任务执行。");
  }
  if (/Agent|工作流|桌面|Computer|浏览器|跨应用/.test(text)) {
    concepts.push("Agent 工作流设计：不是单纯写 Prompt，而是把任务拆成目标理解、工具调用、状态记忆和结果校验。");
  }
  if (/端侧|硬件|手机|PC|设备|离线/.test(text)) {
    concepts.push("端侧 AI 与算力基础设施：理解哪些 AI 能在本地设备运行，哪些仍依赖云端算力。");
  }
  if (/商业化|订阅|付费|API|企业采购|定价|收入/.test(text)) {
    concepts.push("AI 商业化：观察 AI 公司如何从免费试用走向订阅、API、企业版或任务交付。");
  }
  if (!concepts.length) {
    concepts.push("AI 行业判断：不要只看新闻热度，要看产品入口、真实用户、付费场景和可迁移工作流。");
  }

  return concepts.slice(0, 2);
}

function buildFallbackDiscussionAngle(item) {
  const field = normalizeField(item.field);
  return `${field} 这类变化，对普通人理解 AI 行业有什么意义？`;
}

function buildFallbackMaterialTag(item) {
  const field = normalizeField(item.field).replace(/\s+/g, "");
  return `${field}、普通人用 AI、AI 行业趋势`;
}

function dehypeText(text) {
  return firstText(text, "未提供内容摘要。")
    .replace(/首个消费级 AI Agent 操作系统级应用落地/g, "个人 Agent 开始进入桌面工作流")
    .replace(/消费级 AI Agent 操作系统级应用落地/g, "个人 Agent 进入桌面工作流")
    .replace(/操作系统级应用落地/g, "进入桌面工作流")
    .replace(/首个/g, "较早一批")
    .replace(/完全免费/g, "提供免费入口，具体限制需以官方页面为准")
    .replace(/无需订阅/g, "可能不需要订阅，需以官方页面为准")
    .replace(/具体限制需以官方页面为准，可能不需要订阅，需以官方页面为准/g, "免费和订阅限制需以官方页面为准")
    .replace(/正式商用/g, "开始进入商业化阶段")
    .replace(/全面开放/g, "开始开放部分入口")
    .replace(/重大突破/g, "重要进展")
    .replace(/立即改变/g, "可能逐步影响")
    .replace(/1-3年内必然惠及/g, "未来影响仍需观察")
    .replace(/一到三年内必然惠及/g, "未来影响仍需观察")
    .replace(/全网刷屏/g, "受到关注")
    .replace(/爆火/g, "受到关注")
    .replace(/暴涨/g, "明显上涨")
    .replace(/颠覆/g, "可能带来变化")
    .replace(/官宣/g, "官方发布");
}

function formatList(items, fallback) {
  const normalized = uniqueStrings(normalizeList(items));
  return (normalized.length ? normalized : [fallback]).map(sanitizePlatformText).join("；");
}

function normalizeList(items) {
  if (!Array.isArray(items)) {
    return items ? [items] : [];
  }

  return items
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") return String(item.title || item.name || item.summary || item.reason || "").trim();
      return "";
    })
    .filter(Boolean);
}

function firstText(value, fallback) {
  const text = String(value || "").trim();
  return text || fallback;
}

function uniqueStrings(items) {
  const seen = new Set();
  return items.filter((item) => {
    const value = String(item || "").trim();
    const key = canonicalText(value);
    if (!value || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function canonicalText(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[，。！？、；：:,.!?;\s"'“”‘’（）()【】\[\]《》<>|-]/g, "");
}

function formatLearningConcept(item, analysis) {
  const value = String(item || "").trim();
  if (!value) return "";
  const why = buildWhyWorthLearning(value, analysis);
  if (/[：:]/.test(value)) {
    if (/今天值得学/.test(value)) return value;
    const separator = /[。！？.!?]$/.test(value) ? "" : "。";
    return `${value}${separator}今天值得学，是因为 ${why}`;
  }

  if (/任务拆解/.test(value)) return `任务拆解：把目标拆成输入、处理、输出和验收标准，才能更好使用 AI。今天值得学，是因为 ${why}`;
  if (/Agent/.test(value)) return `Agent 工作流设计：不是单纯写 Prompt，而是把任务拆成目标理解、工具调用、状态记忆和结果校验。今天值得学，是因为 ${why}`;
  if (/商业化|付费|订阅/.test(value)) return `AI 商业化：观察 AI 公司如何从免费试用走向订阅、API、企业版或任务交付。今天值得学，是因为 ${why}`;
  if (/算力|芯片/.test(value)) return `算力基础设施：理解芯片、云服务和数据中心为什么会影响 AI 产品落地。今天值得学，是因为 ${why}`;

  return `${value}：结合今天的新闻，观察它如何影响 AI 产品、工作流或普通人的学习方向。今天值得学，是因为 ${why}`;
}

function buildWhyWorthLearning(value, analysis) {
  const text = [
    value,
    analysis.summarySentence,
    ...normalizeList(analysis.overview),
    ...normalizeList(analysis.trendSummary?.watchList),
    ...(Array.isArray(analysis.hotspots) ? analysis.hotspots.map((item) => `${item.title || ""} ${item.field || ""} ${item.industryImpact || ""}`) : [])
  ].join(" ");

  if (/Perplexity|Agent|工作流|桌面|PC|Computer|浏览器/.test(text)) {
    return "Agent 正在进入桌面、浏览器或企业流程，普通人需要理解它和聊天机器人的差别。";
  }
  if (/算力|芯片|GPU|数据中心/.test(text)) {
    return "算力和芯片仍然决定很多 AI 服务的成本、稳定性和开放节奏。";
  }
  if (/商业化|付费|订阅|API|企业采购/.test(text)) {
    return "AI 公司正在把能力包装成可收费的产品、API 或企业服务。";
  }
  if (/安全|监管|版权|隐私/.test(text)) {
    return "安全、合规和版权会影响 AI 产品能否进入真实行业场景。";
  }

  return "今天的热点更适合当作理解 AI 行业结构的样本，而不是只当新闻看过就算。";
}

function sanitizePlatformText(text) {
  return String(text || "")
    .replace(/小红书(标题|选题|文案|发布|分发)?/g, "内容平台")
    .replace(/抖音(口播|标题|选题|文案|发布|分发)?/g, "短视频平台")
    .replace(/公众号(深度)?(标题|选题|文章|文案|发布|分发)?/g, "图文/长文平台")
    .replace(/封面文案/g, "内容呈现素材")
    .replace(/评论区引导/g, "互动方向")
    .replace(/发布包/g, "发布前素材")
    .replace(/标签建议/g, "素材标签");
}

function normalizeAnalysisInput(analysis, legacyHotspots = []) {
  if (analysis?.hotspots) {
    return analysis;
  }

  const hotspots = Array.isArray(legacyHotspots) ? legacyHotspots : [];
  return {
    summarySentence: hotspots.length ? "今日 AI 观察已完成基础整理。" : "当前候选新闻不足，未形成可分析的今日 AI 观察。",
    actionAdvice: {
      tryNow: ["今天没有特别值得立刻上手的新工具"],
      learnNext: ["建议关注 AI 工具使用、信息检索和工作流自动化基础。"],
      watchOnly: ["旧格式热点数据，建议只作观察。"]
    },
    overview: hotspots.slice(0, 3).map((item) => item.title),
    industrySignals: {
      technologyBreakthrough: ["旧格式热点数据，暂无法提炼技术突破信号。"],
      productChanges: ["旧格式热点数据，暂无法提炼产品变化信号。"],
      commercialization: ["旧格式热点数据，暂无法提炼商业化信号。"],
      applicationLanding: ["旧格式热点数据，暂无法提炼应用落地信号。"],
      entryChanges: ["旧格式热点数据，暂无法提炼入口变化信号。"]
    },
    ordinaryOpportunities: {
      toolsToTry: ["旧格式热点数据，暂无法提炼可尝试工具。"],
      skillsToLearn: ["建议升级为新格式报告后查看技能建议。"],
      contentIdeas: ["旧格式热点数据，暂无法提炼内容转化线索。"],
      businessSignals: ["旧格式热点数据，暂无法提炼可探索方向。"],
      noAnxiety: ["旧格式热点数据，建议只作观察，不必焦虑。"]
    },
    contentTransformationSignals: {
      discussionAngles: ["旧格式热点数据，暂无法提炼可讨论角度。"],
      ordinaryPeopleQuestions: ["旧格式热点数据，暂无法提炼普通人关心的问题。"],
      deepDiveQuestions: ["旧格式热点数据，暂无法提炼深挖问题。"],
      relatedScenarios: ["旧格式热点数据，暂无法提炼关联场景。"],
      materialTags: ["旧格式热点数据"]
    },
    hotspots: hotspots.map((item) => ({
      title: item.title,
      industryImportance: "B",
      industryImportanceLabel: "值得观察的应用落地",
      ordinaryDistance: "中",
      field: "其他",
      category: "B",
      categoryLabel: "值得观察",
      source: item.source,
      publishedAt: "",
      url: item.url,
      industryEvent: item.brief,
      industryReason: item.why,
      industryImpact: item.value,
      ordinaryRelation: item.value,
      distanceToOrdinaryPeople: "中",
      usability: "需要等待",
      tryAction: "暂无直接尝试动作。",
      watchSignal: "观察产品入口、价格、中文效果和真实案例。",
      howToUseOrObserve: "观察产品入口、价格、中文效果和真实案例。",
      contentAngles: ["旧格式热点数据，建议升级新格式后再提炼内容转化线索。"],
      opportunityIdeas: ["旧格式热点数据，暂不提炼可探索方向。"],
      affectedAreas: ["暂无明显影响"],
      riskAndMisunderstanding: "旧格式热点数据，实际可用性需进一步确认。",
      whoShouldCare: ["普通用户"],
      availability: "待验证",
      howToTry: "",
      whatToWatch: "观察产品入口、价格、中文效果和真实案例。",
      workflow: "",
      opportunity: "",
      risk: "旧格式热点数据，实际可用性需进一步确认。",
      verdict: "值得观察",
      ordinaryConclusion: "先收藏观察。",
      difficulty: "中",
      trendSignal: item.value,
      impactLevel: "C",
      caution: "旧格式热点数据，实际可用性需进一步确认。"
    })),
    trendSummary: {
      coreTrend: "旧格式热点数据，应用趋势总结有限。",
      applicationDirection: "旧格式热点数据，暂无法判断应用方向。",
      domesticInternationalDiff: "旧格式热点数据，暂无法比较国内外应用差异。",
      watchList: [],
      suggestions: "建议升级为新格式报告后查看完整应用建议。"
    },
    opportunityInsights: {
      toolsToTry: ["旧格式热点数据，暂无法稳定提炼工具建议。"],
      workScenarios: ["旧格式热点数据，暂无法稳定提炼工作场景。"],
      skillsToLearn: ["建议升级为新格式报告后查看技能建议。"],
      sideHustleIdeas: ["旧格式热点数据，暂无法稳定提炼可探索方向。"],
      careerSignals: ["旧格式热点数据，暂无法稳定提炼职业变化信号。"],
      investmentWatch: ["旧格式热点数据，暂无法稳定提炼投资/关注方向。"],
      riskReminder: "以上仅为基于新闻的机会观察，不构成职业、创业或投资建议。"
    }
  };
}
