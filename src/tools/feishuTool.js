import { config } from "../config.js";

export async function pushReportToFeishu({ filePath, analysis, hotspots }) {
  const report = normalizeAnalysisInput(analysis, hotspots);
  if (config.feishuMode === "app") {
    return sendFeishuAppMessage({ filePath, analysis: report });
  }

  return sendWebhookMessage({ filePath, analysis: report });
}

async function sendWebhookMessage({ filePath, analysis }) {
  if (!config.pushWebhookUrl) {
    return { skipped: true, reason: "PUSH_WEBHOOK_URL is not set." };
  }

  const text = formatFeishuText({ filePath, analysis });
  const response = await fetch(config.pushWebhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildWebhookPayload(text))
  });

  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Webhook push failed: ${response.status} ${body}`);
  }

  const result = parseJsonBody(body);
  if (!isSuccessfulWebhookResult(result)) {
    throw new Error(`Webhook push failed: ${response.status} ${body || "empty response"}`);
  }

  return { skipped: false, channel: "webhook", message: result?.msg || result?.StatusMessage || "success" };
}

async function sendFeishuAppMessage({ filePath, analysis }) {
  if (!config.feishuAppId || !config.feishuAppSecret || !config.feishuReceiveId) {
    return {
      skipped: true,
      reason: "FEISHU_APP_ID, FEISHU_APP_SECRET and FEISHU_RECEIVE_ID are required when FEISHU_MODE=app."
    };
  }

  const token = await getTenantAccessToken();
  const text = formatFeishuText({ filePath, analysis });
  const url = `https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=${encodeURIComponent(config.feishuReceiveIdType)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      receive_id: config.feishuReceiveId,
      msg_type: "text",
      content: JSON.stringify({ text })
    })
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.code !== 0) {
    throw new Error(`Feishu app push failed: ${response.status} ${JSON.stringify(result)}`);
  }

  return { skipped: false, channel: "feishu-app" };
}

async function getTenantAccessToken() {
  const response = await fetch("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      app_id: config.feishuAppId,
      app_secret: config.feishuAppSecret
    })
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.code !== 0 || !result.tenant_access_token) {
    throw new Error(`Failed to get Feishu tenant_access_token: ${response.status} ${JSON.stringify(result)}`);
  }

  return result.tenant_access_token;
}

function buildWebhookPayload(text) {
  if (config.pushWebhookType === "generic") {
    return { text };
  }

  return {
    msg_type: "text",
    content: { text }
  };
}

function parseJsonBody(body) {
  if (!body) return {};
  try {
    return JSON.parse(body);
  } catch {
    return {};
  }
}

function isSuccessfulWebhookResult(result) {
  if (!result || !Object.keys(result).length) return true;
  const code = result.code ?? result.StatusCode;
  if (code === undefined) return true;
  return Number(code) === 0;
}

function formatFeishuText({ filePath, analysis }) {
  const focusItems = getPushFocusItems(analysis.hotspots);
  const watchOnlyItems = getWatchOnlyItems(analysis.hotspots, focusItems);
  const reportDate = extractReportDate(filePath);
  const lines = [
    `# 今日 AI 观察｜${reportDate}`,
    `报告文件：${filePath}`,
    `入选观察数：${analysis.hotspots.length}`,
    "",
    "## 一句话总览",
    analysis.summarySentence || "当前候选新闻不足，未形成明确的 AI 行业观察。",
    ""
  ];

  lines.push("## 今日重点");
  if (!focusItems.length) {
    lines.push("当前候选新闻不足，未筛选出可分析的今日 AI 观察。");
  } else {
    focusItems.forEach((item, index) => {
      const learningHelp = buildLearningHelp(item);
      lines.push(`### ${index + 1}. ${item.title || "未命名新闻"}`);
      lines.push("");
      lines.push(`【领域】${normalizeField(item.field)}`);
      lines.push("");
      lines.push(`【事实状态】${buildFactStatusLine(item)}`);
      lines.push("");
      lines.push("【发生了什么】");
      lines.push(dehypeText(item.industryEvent || item.whatIsIt || item.whatHappened || "未提供内容摘要。"));
      if (item.source || item.publishedAt || item.url) {
        lines.push("");
        lines.push(`来源：${item.source || "未标注来源"}，${item.publishedAt || "未标注时间"}，${classifyNewsTime(item.publishedAt)}`);
      }
      if (item.url) {
        lines.push(item.url);
      }
      lines.push("");
      lines.push("【行业判断】");
      lines.push(buildIndustryJudgement(item));
      lines.push("");
      lines.push("【对我理解 AI 的帮助】");
      lines.push(learningHelp);
      lines.push("");
      lines.push("【普通人启发】");
      lines.push(buildOrdinaryInspiration(item));
      lines.push("");
      lines.push("【我可以怎么做】");
      lines.push(`- 学习：${buildLearningAction(item)}`);
      lines.push(`- 观察：${firstText(item.watchSignal || item.whatToWatch, "看是否有真实客户、开放 API、付费场景、第三方评测或官方进一步确认。")}`);
      lines.push(`- 不必焦虑：${buildNoAnxietyLine(item)}`);
      if (item.usability === "能" || item.usability === "部分能") {
        lines.push(`- 可立刻试：${firstText(item.tryAction || item.howToTry || item.howToUse, "如果有明确入口，可以小范围体验，但不要为热度强行付费。")}`);
      }
      lines.push("");
      lines.push("【内容转化线索】");
      renderContentTransformationSignals(lines, item);
      lines.push("");
    });
  }

  lines.push("");
  lines.push("---");
  lines.push("## 今日学习重点");
  buildDailyLearningConcepts(analysis).forEach((item) => lines.push(`- ${item}`));
  lines.push("");
  lines.push("## 今日行动建议");
  lines.push(`- 值得立刻试：${formatList(analysis.actionAdvice?.tryNow, "暂无，不必强行动手。")}`);
  lines.push(`- 值得学习/准备：${formatList(analysis.actionAdvice?.learnNext, "建议学习任务拆解、信息检索和 AI 工具评估方法。")}`);
  lines.push(`- 继续观察：${formatList([...normalizeList(analysis.actionAdvice?.watchOnly), ...watchOnlyItems.map((item) => item.title)], "暂无明确观察项。")}`);
  lines.push(`- 不必焦虑：${formatList(analysis.ordinaryOpportunities?.noAnxiety, "不必因为单条新闻立刻改变方向，先看真实产品、客户案例和第三方评测。")}`);
  lines.push("");
  lines.push("说明：飞书只推送今日最重要的 3 条深度观察；完整 Top 10 和轻量观察请查看本地 reports Markdown 报告。低可信或仅来自聚合源的信息不会作为今日重点结论。");

  const text = lines.join("\n").trim();
  return text.length > 18000 ? `${text.slice(0, 18000)}\n\n内容较长，完整版本请查看 Markdown 报告。` : text;
}

function getPushFocusItems(items = []) {
  return normalizeItems(items)
    .filter((item) => !["C", "D"].includes(item.factCredibility))
    .slice(0, 3);
}

function getWatchOnlyItems(allItems = [], focusItems = []) {
  const focusSet = new Set(focusItems);
  return normalizeItems(allItems)
    .filter((item) => !focusSet.has(item))
    .filter((item) => ["C", "D"].includes(item.factCredibility) || item.verdict === "看看就好" || item.verdict === "不建议行动")
    .slice(0, 3);
}

function extractReportDate(filePath) {
  const match = String(filePath || "").match(/(?:ai-hotspots-)?(\d{4}-\d{2}-\d{2})-(?:\d{4}|早报|晚报)/);
  return match?.[1] || new Date().toISOString().slice(0, 10);
}

function normalizeField(field) {
  const value = String(field || "").trim();
  if (!value) return "AI 行业";
  const pairs = [
    [/Agent|工作流/, "Agent / 工作流自动化"],
    [/AI编程|编程|开发者/, "AI 编程"],
    [/多模态|语音|图像|视频|3D/, "多模态"],
    [/搜索|浏览器|信息获取/, "AI 搜索"],
    [/办公|企业服务|SaaS/, "AI 办公 / 企业服务"],
    [/硬件|端侧|手机|PC/, "AI 硬件 / 端侧 AI"],
    [/芯片|算力|数据中心|GPU/, "芯片 / 算力 / 数据中心"],
    [/商业化|订阅|企业采购|API|付费/, "商业化 / 订阅 / 企业采购"],
    [/资本|融资|并购|估值|股市/, "资本市场"],
    [/政策|监管|版权/, "政策监管"],
    [/安全|伦理|隐私/, "AI 安全 / 伦理"],
    [/教育|医疗|金融|电商|行业/, "行业应用落地"],
    [/开源|生态|Hugging Face|GitHub/, "开源生态"],
    [/大模型|模型/, "大模型"]
  ];
  return pairs.find(([pattern]) => pattern.test(value))?.[1] || value;
}

function buildFactStatusLine(item) {
  const status = item.factStatus || item.availability || "需结合来源继续确认";
  const credibility = item.factCredibility ? `可信度 ${item.factCredibility}` : "可信度未标注";
  const risk = item.promotionBiasRisk ? `宣传偏差风险${item.promotionBiasRisk}` : "宣传偏差风险未标注";
  const uncertainty = getUncertaintyText(item);

  if (["B", "C"].includes(item.factCredibility)) {
    return `${status}（${credibility}，${risk}；${uncertainty || "仍需等待官方或权威来源进一步确认"}）`;
  }

  return `${status}（${credibility}，${risk}${uncertainty ? `；${uncertainty}` : ""}）`;
}

function getUncertaintyText(item) {
  const notes = item.uncertaintyNotes || {};
  const needsVerification = normalizeList(notes.needsVerification);
  const shouldNotState = normalizeList(notes.shouldNotBeStatedAsFact);
  const merged = [...needsVerification, ...shouldNotState].filter(Boolean);
  if (merged.length) return merged.slice(0, 2).join("；");
  if (item.promotionBiasRisk === "高") return "需要警惕标题党、营销包装或缺少可验证细节";
  return "";
}

function classifyNewsTime(publishedAt) {
  const date = new Date(publishedAt);
  if (Number.isNaN(date.getTime())) {
    return "时间状态：未标注";
  }

  const ageHours = (Date.now() - date.getTime()) / 36e5;
  if (ageHours <= 24) return "时间状态：今日发生";
  if (ageHours <= 48) return "时间状态：近 48 小时";
  if (ageHours <= 24 * 7) return "时间状态：近一周持续发酵";
  return "时间状态：旧闻复盘";
}

function dehypeText(text) {
  return String(text || "")
    .replace(/全网刷屏/g, "受到关注")
    .replace(/最强/g, "能力较强")
    .replace(/颠覆/g, "影响")
    .replace(/爆发/g, "升温")
    .replace(/暴涨/g, "明显上涨")
    .replace(/官宣/g, "官方发布");
}

function buildIndustryJudgement(item) {
  const judgement = item.industryImpact || item.trendSignal || item.industryReason || "";
  if (judgement) {
    return dehypeText(judgement);
  }

  const field = normalizeField(item.field);
  if (/Agent/.test(field)) {
    return "这说明 AI 正在从单次问答走向真实业务流程，关键不只是模型会说什么，而是能否进入任务链路里稳定执行。";
  }
  if (/商业化/.test(field)) {
    return "这说明 AI 工具正在从免费体验走向更明确的付费分层，价值判断会越来越围绕能否交付具体任务。";
  }
  if (/芯片|算力/.test(field)) {
    return "这说明算力、芯片和基础设施仍然是 AI 行业的底层变量，会影响工具速度、成本和可用范围。";
  }
  return "这条新闻的意义不只在事件本身，更在于它反映 AI 正在进入更具体的产品、行业或商业化阶段。";
}

function buildLearningHelp(item) {
  const field = normalizeField(item.field);
  const map = [
    [/Agent/, "帮我理解 Agent 和普通聊天机器人的区别：前者要进入业务流程执行任务，后者更多是回答问题。"],
    [/AI 编程/, "帮我理解 AI 编程工具为什么不只是写代码，而是在改变需求表达、调试、验收和交付流程。"],
    [/多模态/, "帮我理解 AI 为什么要同时处理文字、图片、语音和视频，因为真实工作任务通常不是单一文本。"],
    [/商业化/, "帮我理解 AI 商业化为什么会从免费体验走向付费分层：越能交付具体任务，越可能收费。"],
    [/硬件|端侧/, "帮我理解端侧 AI 和云端 AI 的区别：哪些任务能在本地设备完成，哪些仍依赖云端算力。"],
    [/芯片|算力/, "帮我理解 AI 公司为什么拼算力、芯片和基础设施，因为它们决定模型训练、推理成本和产品体验。"],
    [/政策|安全|伦理/, "帮我理解模型安全、版权、隐私和监管为什么不是小问题，而是会影响产品能不能大规模落地。"],
    [/资本/, "帮我理解 AI 为什么会影响股市和公司估值：资本市场看的是收入、降本效率和基础设施需求。"]
  ];
  return map.find(([pattern]) => pattern.test(field))?.[1] || `帮我把这条新闻放进“${field}”这层 AI 行业逻辑里看，而不是只记住单条消息。`;
}

function buildOrdinaryInspiration(item) {
  const base = item.ordinaryRelation || item.ordinaryConclusion || "";
  const distance = item.ordinaryDistance || item.distanceToOrdinaryPeople;
  if (base && distance === "远") {
    return `${base} 普通人短期不需要马上行动，可以先把它当作理解行业方向的信号。`;
  }
  if (base) return dehypeText(base);
  if (distance === "近") return "这类变化离普通人比较近，可以小范围体验，但不要只看热度，要看能否解决自己的真实任务。";
  if (distance === "远") return "这类变化短期离普通人较远，不必焦虑，先关注它是否转化成可用产品、价格变化或真实案例。";
  return "普通人可以把它当作一个趋势信号：先理解方向，再决定是否投入时间学习或尝试。";
}

function buildLearningAction(item) {
  const concepts = buildItemLearningConcepts(item);
  if (concepts.length) return concepts[0];
  return firstText(item.ordinaryConclusion || item.industryReason, "补一个相关 AI 概念，并观察它如何落到真实产品或工作流。");
}

function buildNoAnxietyLine(item) {
  const distance = item.ordinaryDistance || item.distanceToOrdinaryPeople;
  if (distance === "远") {
    return "这条新闻短期离普通人较远，不需要马上行动，先当作行业温度计。";
  }
  if (item.factCredibility === "B" || item.factCredibility === "C") {
    return "信息仍有不确定性，不需要根据单条消息做决定，等官方确认或第三方评测。";
  }
  return "不要因为单条新闻改变方向，先看它是否能进入你的真实任务和稳定工作流。";
}

function renderContentTransformationSignals(lines, item) {
  const signals = item.contentTransformationSignals || {};
  const discussionAngles = normalizeList(signals.discussionAngles).concat(normalizeList(item.contentAngles));
  const ordinaryQuestions = normalizeList(signals.ordinaryPeopleQuestions);
  const deepDiveQuestions = normalizeList(signals.deepDiveQuestions);
  const relatedScenarios = normalizeList(signals.relatedScenarios).concat(normalizeList(item.affectedAreas));
  const materialTags = normalizeList(signals.materialTags);

  lines.push(`- 可讨论角度：${formatList(discussionAngles, buildFallbackDiscussionAngle(item))}`);
  lines.push(`- 普通人关心的问题：${formatList(ordinaryQuestions, "这件事普通人现在能不能用？是否值得投入时间学习？")}`);
  lines.push(`- 适合后续深挖的问题：${formatList(deepDiveQuestions, "它是否会从新闻变成真实产品、客户案例或工作流变化？")}`);
  lines.push(`- 关联工作/学习/生活场景：${formatList(relatedScenarios, "AI 工具学习、工作流优化、信息判断")}`);
  lines.push(`- 素材标签：${formatList(materialTags, buildFallbackMaterialTag(item))}`);
}

function buildFallbackDiscussionAngle(item) {
  const field = normalizeField(item.field);
  return `${field} 这类变化，对普通人理解 AI 行业有什么意义？`;
}

function buildFallbackMaterialTag(item) {
  const field = normalizeField(item.field).replace(/\s+/g, "");
  return `${field}、普通人用 AI、AI 行业趋势`;
}

function buildItemLearningConcepts(item) {
  const concepts = [];
  const field = item.field || "";

  if (/Agent|工作流/.test(field + item.industryImpact + item.industryReason)) {
    concepts.push("企业级 Agent：AI 不只是聊天，而是进入查资料、分析、执行和协作流程。");
  }
  if (/商业化|订阅|付费|API|企业采购/.test(field + item.industryImpact + item.industryEvent)) {
    concepts.push("AI 商业化：观察 AI 公司如何从免费试用走向订阅、API、企业版或任务交付。");
  }
  if (/安全|监管|版权|隐私/.test(field + item.industryImpact + item.riskAndMisunderstanding)) {
    concepts.push("模型安全：理解 AI 的可靠性、责任边界、版权和隐私为什么会影响产品落地。");
  }
  if (/端侧|硬件|手机|PC|芯片|算力/.test(field + item.industryImpact + item.industryEvent)) {
    concepts.push("端侧 AI：理解哪些 AI 能在本地设备运行，哪些仍依赖云端算力。");
  }

  concepts.push("任务拆解：把目标拆成输入、处理、输出和验收标准，才能更好使用 AI。");
  return concepts.slice(0, 2);
}

function buildDailyLearningConcepts(analysis) {
  const concepts = [
    ...normalizeList(analysis.opportunityInsights?.skillsToLearn),
    ...normalizeList(analysis.ordinaryOpportunities?.skillsToLearn)
  ];
  const fallback = [
    "任务拆解：把一个模糊目标拆成 AI 能接手的步骤，是普通人用好 AI 的基础能力。",
    "工具评估：不要只看热度，要看它能否跑通你的真实工作流。",
    "事实可信度：区分官方确认、权威媒体报道、供应链传闻和社媒热议，避免被标题带跑。"
  ];

  return normalizeList(concepts.length ? concepts : fallback)
    .slice(0, 3)
    .map((item) => String(item).includes("：") ? item : `${item}：今天值得补上的一个 AI 认知点。`);
}

function firstText(value, fallback) {
  const list = normalizeList(value);
  return list[0] || fallback;
}

function splitSignalText(value) {
  const text = String(value || "").trim();
  if (!text) return [];
  return text
    .split(/[；;。.\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 2);
}

function formatList(items, fallback) {
  const normalized = normalizeList(items);
  return (normalized.length ? normalized : [fallback]).join("；");
}

function normalizeList(items) {
  if (typeof items === "string") {
    return [items.trim()].filter(Boolean);
  }
  if (!Array.isArray(items)) {
    return [];
  }
  return items.map((item) => String(item || "").trim()).filter(Boolean);
}

function normalizeItems(items) {
  return Array.isArray(items) ? items.filter(Boolean) : [];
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
      businessSignals: ["旧格式热点数据，暂无法提炼副业/商机信号。"],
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
      opportunityIdeas: ["旧格式热点数据，暂不提炼副业/商机。"],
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
      sideHustleIdeas: ["旧格式热点数据，暂无法稳定提炼副业方向。"],
      careerSignals: ["旧格式热点数据，暂无法稳定提炼职业变化信号。"],
      investmentWatch: ["旧格式热点数据，暂无法稳定提炼投资/关注方向。"],
      riskReminder: "以上仅为基于新闻的机会观察，不构成职业、创业或投资建议。"
    }
  };
}
