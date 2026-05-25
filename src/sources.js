const IMPLEMENTED_FETCH_MODES = new Set(["rss", "aggregator"]);
const IMPLEMENTED_WEBPAGE_SOURCES = new Set([
  "OpenAI News",
  "Anthropic News",
  "Anthropic Engineering",
  "DeepSeek Official",
  "Qwen Code Releases",
  "xAI News"
]);

export const sources = [
  {
    name: "OpenAI News",
    url: "https://openai.com/news/",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 95,
    topics: ["大模型", "产品发布", "API", "安全", "公司战略"],
    dailyMaxItems: 8,
    notes: "OpenAI 官方 RSS 已验证可访问；事实可信度基线高，但仍需区分官方事实和产品宣传口径。",
    feeds: ["https://openai.com/news/rss.xml"]
  },

  {
    name: "Google AI Blog",
    url: "https://blog.google/technology/ai/",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 92,
    topics: ["Google AI", "产品发布", "AI 搜索", "Agent", "平台生态"],
    dailyMaxItems: 8,
    notes: "Google 官方 AI 主题 RSS；覆盖 Gemini、Search、Workspace、Android 等 Google AI 产品和平台入口，需和 DeepMind 研究博客区分。",
    feeds: ["https://blog.google/innovation-and-ai/technology/ai/rss/"]
  },
  {
    name: "AWS Machine Learning Blog",
    url: "https://aws.amazon.com/blogs/machine-learning/",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 88,
    topics: ["企业 AI", "云服务", "开发者生态", "Agent", "行业落地"],
    dailyMaxItems: 6,
    notes: "AWS 官方机器学习博客；适合补充企业 AI、云基础设施和落地案例，营销口径较强，行业重要性需单独判断。",
    feeds: ["https://aws.amazon.com/blogs/machine-learning/feed/"]
  },
  {
    name: "NVIDIA Developer Blog",
    url: "https://developer.nvidia.com/blog/",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 90,
    topics: ["芯片算力", "开发者生态", "推理优化", "机器人", "数据中心"],
    dailyMaxItems: 6,
    notes: "NVIDIA 官方开发者博客；补充技术实现、推理优化和开发者生态，需过滤非 AI 或过细工程文章。",
    feeds: ["https://developer.nvidia.com/blog/feed/"]
  },
  {
    name: "Databricks Blog",
    url: "https://www.databricks.com/blog",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 84,
    topics: ["数据基础设施", "企业 AI", "开源模型", "MLOps", "RAG"],
    dailyMaxItems: 5,
    notes: "Databricks 官方博客；适合补充数据基础设施、企业 AI 和开源模型动态，需判断是否为产品营销。",
    feeds: ["https://www.databricks.com/feed"]
  },
  {
    name: "Anthropic News",
    url: "https://www.anthropic.com/news",
    fetchMode: "webpage",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 95,
    topics: ["大模型", "Claude", "安全", "企业服务", "公司战略"],
    dailyMaxItems: 8,
    notes: "Anthropic 官方新闻页；当前未确认稳定 RSS，后续接入网页抓取，不要用旧 RSS 404 地址。",
    feeds: []
  },
  {
    name: "Anthropic Engineering",
    url: "https://www.anthropic.com/engineering",
    fetchMode: "webpage",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 95,
    topics: ["工程实践", "安全", "模型训练", "开发者生态", "Claude"],
    dailyMaxItems: 6,
    notes: "Anthropic 官方工程博客；已接入轻量网页解析，适合追踪 Claude Code、Agent 工程和平台实践。",
    feeds: []
  },
  {
    name: "xAI News",
    url: "https://x.ai/news",
    fetchMode: "webpage",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 95,
    topics: ["Grok", "大模型", "AI 搜索", "产品发布", "公司战略"],
    dailyMaxItems: 8,
    notes: "xAI 官方 news 页面；当前未确认稳定 RSS，后续接入网页抓取或手动补充，避免漏掉 Grok 热点。",
    feeds: []
  },
  {
    name: "Hugging Face Blog",
    url: "https://huggingface.co/blog",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 90,
    topics: ["开源模型", "开发者生态", "数据集", "Agent", "工具链"],
    dailyMaxItems: 8,
    notes: "Hugging Face 官方开发者生态源；适合追踪开源模型和工具链，抓取可能超时，后续可加重试。",
    feeds: ["https://huggingface.co/blog/feed.xml"]
  },
  {
    name: "GitHub Blog",
    url: "https://github.blog/",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 90,
    topics: ["AI 编程", "GitHub Copilot", "开发者工具", "开源生态", "软件工程"],
    dailyMaxItems: 8,
    notes: "GitHub 官方博客；适合 AI 编程和开发者生态，需要过滤非 AI 内容。",
    feeds: ["https://github.blog/feed/"]
  },
  {
    name: "Google DeepMind Blog",
    url: "https://deepmind.google/blog/",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 95,
    topics: ["大模型", "多模态", "Agent", "研究", "Google 生态"],
    dailyMaxItems: 8,
    notes: "Google DeepMind 官方博客，适合确认研究、模型和产品方向。",
    feeds: [
      "https://deepmind.google/blog/rss.xml",
      "https://blog.google/technology/google-deepmind/rss/"
    ]
  },
  {
    name: "Meta AI Blog",
    url: "https://ai.meta.com/blog/",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 95,
    topics: ["开源模型", "Llama", "多模态", "研究", "Meta 生态"],
    dailyMaxItems: 8,
    notes: "Meta AI 官方博客；about.fb.com 是泛公司新闻兜底源，需过滤非 AI 内容。",
    feeds: [
      "https://ai.meta.com/blog/rss/",
      "https://about.fb.com/news/feed/"
    ]
  },
  {
    name: "Microsoft AI Blog",
    url: "https://blogs.microsoft.com/ai/",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 95,
    topics: ["AI 办公", "Copilot", "企业服务", "开发者工具", "公司战略"],
    dailyMaxItems: 8,
    notes: "Microsoft AI 官方博客；适合 Copilot、企业服务和平台战略，仍需判断营销包装。",
    feeds: ["https://blogs.microsoft.com/ai/feed/"]
  },
  {
    name: "NVIDIA Blog",
    url: "https://blogs.nvidia.com/",
    fetchMode: "rss",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 95,
    topics: ["芯片算力", "GPU", "数据中心", "AI 基础设施", "开发者生态"],
    dailyMaxItems: 8,
    notes: "NVIDIA 官方博客，覆盖 AI 基础设施和产业落地；需筛掉非 AI 内容。",
    feeds: ["https://blogs.nvidia.com/feed/"]
  },
  {
    name: "DeepSeek Official",
    url: "https://api-docs.deepseek.com/updates/",
    fetchMode: "webpage",
    priority: "P0",
    sourceType: "official",
    language: "zh",
    credibilityBase: 95,
    topics: ["大模型", "模型公司格局", "API 更新", "开源模型", "国产模型"],
    dailyMaxItems: 8,
    notes: "DeepSeek 官方 Change Log；已接入轻量网页解析，适合追踪模型、API 和能力更新。",
    feeds: []
  },
  {
    name: "Kimi / Moonshot Official",
    url: "https://www.moonshot.cn/",
    fetchMode: "webpage",
    priority: "P0",
    sourceType: "official",
    language: "zh",
    credibilityBase: 95,
    topics: ["Kimi", "大模型", "长上下文", "产品发布", "国产模型"],
    dailyMaxItems: 8,
    status: "not_implemented",
    statusReason: "no_stable_news_feed",
    notes: "月之暗面 / Kimi 官方入口；当前未发现稳定 changelog/news feed，不抓需要登录页面，先保守配置为 not_implemented。",
    feeds: []
  },
  {
    name: "Kimi API Help / Docs",
    url: "https://platform.moonshot.cn/docs",
    fetchMode: "webpage",
    priority: "P0",
    sourceType: "official",
    language: "zh",
    credibilityBase: 92,
    topics: ["Kimi", "Moonshot", "API 更新", "开发者生态", "国产模型"],
    dailyMaxItems: 6,
    status: "not_implemented",
    statusReason: "no_stable_changelog_feed",
    notes: "Moonshot/Kimi API 文档入口；当前未发现稳定 changelog/update feed，先不硬抓，后续可单独适配文档更新页。",
    feeds: []
  },
  {
    name: "Qwen Blog",
    url: "https://qwen.ai/blog/",
    fetchMode: "webpage",
    priority: "P0",
    sourceType: "official",
    language: "zh",
    credibilityBase: 95,
    topics: ["大模型", "模型公司格局", "Qwen", "通义千问", "产品发布", "官方公告"],
    dailyMaxItems: 8,
    status: "not_implemented",
    statusReason: "dynamic_page_no_stable_article_feed",
    notes: "Qwen 官方 Blog；当前页面可访问但文章列表不在稳定静态 HTML 中，先不硬抓，后续可接官方 API/sitemap。",
    feeds: []
  },
  {
    name: "Qwen Code Releases",
    url: "https://github.com/QwenLM/qwen-code/releases",
    fetchMode: "webpage",
    priority: "P0",
    sourceType: "official",
    language: "en",
    credibilityBase: 90,
    topics: ["AI 编程", "开发者生态", "Qwen Code", "工具版本更新", "开源项目"],
    dailyMaxItems: 8,
    notes: "Qwen Code 官方 GitHub Releases；用于追踪开发者工具版本更新，不与模型发布混淆。",
    feeds: []
  },
  {
    name: "腾讯混元官方",
    url: "https://hunyuan.tencent.com/",
    fetchMode: "webpage",
    priority: "P0",
    sourceType: "official",
    language: "zh",
    credibilityBase: 95,
    topics: ["腾讯混元", "大模型", "多模态", "企业服务", "国产模型"],
    dailyMaxItems: 8,
    notes: "腾讯混元官方入口；当前未确认稳定 RSS，后续接入网页抓取或手动补充。",
    feeds: []
  },
  {
    name: "智谱官方",
    url: "https://www.zhipuai.cn/",
    fetchMode: "webpage",
    priority: "P0",
    sourceType: "official",
    language: "zh",
    credibilityBase: 95,
    topics: ["GLM", "大模型", "Agent", "API", "国产模型"],
    dailyMaxItems: 8,
    notes: "智谱 AI 官方入口；当前未确认稳定 RSS，后续接入网页抓取或手动补充。",
    feeds: []
  },
  {
    name: "Reuters AI",
    url: "https://www.reuters.com/technology/artificial-intelligence/",
    fetchMode: "webpage",
    priority: "P1",
    sourceType: "authoritative_media",
    language: "en",
    credibilityBase: 88,
    topics: ["公司战略", "投融资并购", "政策监管", "商业化", "行业影响"],
    dailyMaxItems: 8,
    notes: "Reuters AI/Technology 权威媒体源；RSS 可用性受限，后续可接网页抓取或 API，适合交叉验证重要事实。",
    feeds: []
  },
  {
    name: "TechCrunch AI",
    url: "https://techcrunch.com/category/artificial-intelligence/",
    fetchMode: "rss",
    priority: "P1",
    sourceType: "authoritative_media",
    language: "en",
    credibilityBase: 82,
    topics: ["AI 创业公司", "投融资", "产品发布", "商业化", "开发者工具"],
    dailyMaxItems: 8,
    notes: "TechCrunch AI 垂直源，适合创业公司和商业化动态；需区分报道事实与市场解读。",
    feeds: [
      "https://techcrunch.com/category/artificial-intelligence/feed/",
      "https://techcrunch.com/tag/ai/feed/"
    ]
  },
  {
    name: "The Verge AI",
    url: "https://www.theverge.com/ai-artificial-intelligence",
    fetchMode: "rss",
    priority: "P1",
    sourceType: "authoritative_media",
    language: "en",
    credibilityBase: 82,
    topics: ["AI 产品", "平台生态", "版权安全", "公司动态", "消费者科技"],
    dailyMaxItems: 8,
    notes: "The Verge AI 垂直源优先；总 feed 仅作兜底，需注意泛科技内容。",
    feeds: [
      "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
      "https://www.theverge.com/rss/index.xml"
    ]
  },
  {
    name: "MIT Technology Review AI",
    url: "https://www.technologyreview.com/topic/artificial-intelligence/",
    fetchMode: "rss",
    priority: "P1",
    sourceType: "authoritative_media",
    language: "en",
    credibilityBase: 86,
    topics: ["技术趋势", "研究进展", "政策伦理", "行业影响", "长期趋势"],
    dailyMaxItems: 6,
    notes: "MIT Technology Review AI 适合技术趋势和长期影响；总 feed 仅作兜底，部分内容可能有访问限制。",
    feeds: [
      "https://www.technologyreview.com/topic/artificial-intelligence/feed/",
      "https://www.technologyreview.com/feed/"
    ]
  },
  {
    name: "VentureBeat AI",
    url: "https://venturebeat.com/category/ai/",
    fetchMode: "rss",
    priority: "P1",
    sourceType: "authoritative_media",
    language: "en",
    credibilityBase: 78,
    topics: ["企业 AI", "开发者工具", "商业化", "Agent", "行业落地"],
    dailyMaxItems: 8,
    notes: "VentureBeat AI 垂直源，适合企业 AI 和应用落地；需警惕厂商宣传稿。",
    feeds: ["https://venturebeat.com/category/ai/feed/"]
  },

  {
    name: "The Decoder",
    url: "https://the-decoder.com/",
    fetchMode: "rss",
    priority: "P1",
    sourceType: "authoritative_media",
    language: "en",
    credibilityBase: 76,
    topics: ["AI 行业新闻", "模型公司", "产品发布", "政策安全", "商业化"],
    dailyMaxItems: 8,
    notes: "AI 垂直媒体 RSS；适合作为国际 AI 新闻补充源，仍需对重大结论做交叉验证。",
    feeds: ["https://the-decoder.com/feed/"]
  },
  {
    name: "Berkeley BAIR Blog",
    url: "https://bair.berkeley.edu/blog/",
    fetchMode: "rss",
    priority: "P2",
    sourceType: "research_ecosystem",
    language: "en",
    credibilityBase: 78,
    topics: ["AI 研究", "机器人", "强化学习", "多模态", "模型方法"],
    dailyMaxItems: 4,
    notes: "伯克利 BAIR 研究博客；适合捕捉研究趋势，不等同于当天行业新闻，进入重点前需判断普通人学习价值。",
    feeds: ["https://bair.berkeley.edu/blog/feed.xml"]
  },
  {
    name: "arXiv cs.AI",
    url: "https://arxiv.org/list/cs.AI/recent",
    fetchMode: "rss",
    priority: "P2",
    sourceType: "research_ecosystem",
    language: "en",
    credibilityBase: 62,
    topics: ["论文预印本", "AI 研究", "大模型", "Agent", "方法创新"],
    dailyMaxItems: 4,
    notes: "arXiv cs.AI 预印本 RSS；只作为研究趋势线索，不代表同行评审事实，不宜单独进入 Top3。",
    feeds: ["https://export.arxiv.org/rss/cs.AI"]
  },
  {
    name: "AIHOT Virxact Selected",
    url: "https://aihot.virxact.com/",
    fetchMode: "aggregator",
    priority: "P2",
    sourceType: "curated_aggregator",
    language: "zh",
    credibilityBase: 70,
    topics: ["精选热点", "AI 行业趋势", "产品发布", "技术动态", "普通人机会"],
    dailyMaxItems: 10,
    notes: "仅作为精选候选源，不作为事实最终依据；必须保留原始链接和原始来源；如果原始来源是 P0/P1 可加权，如果是社区/X/国内转述则降级。",
    feeds: ["https://aihot.virxact.com/feed.xml"]
  },
  {
    name: "机器之心",
    url: "https://www.jiqizhixin.com/",
    fetchMode: "webpage",
    priority: "P3",
    sourceType: "domestic_media",
    language: "zh",
    credibilityBase: 76,
    topics: ["AI 研究", "大模型", "开源模型", "AI 编程", "国内外技术动态"],
    dailyMaxItems: 6,
    notes: "国内科技媒体，适合补充国内动态；当前 RSS 不稳定，后续接入网页抓取；涉及参数、融资、性能、首个、重大突破等需交叉验证。",
    feeds: []
  },
  {
    name: "36氪 AI",
    url: "https://36kr.com/",
    fetchMode: "rss",
    priority: "P3",
    sourceType: "domestic_media",
    language: "zh",
    credibilityBase: 68,
    topics: ["AI 商业化", "创业公司", "投融资", "产品发布", "行业落地"],
    dailyMaxItems: 6,
    notes: "国内科技媒体，适合补充国内动态，但涉及参数、融资、性能、首个、重大突破等需交叉验证；泛商业和非 AI 内容较多，已限量。",
    feeds: [
      "https://36kr.com/feed",
      "https://36kr.com/feed-article"
    ]
  },
  {
    name: "量子位",
    url: "https://www.qbitai.com/",
    fetchMode: "rss",
    priority: "P3",
    sourceType: "domestic_media",
    language: "zh",
    credibilityBase: 68,
    topics: ["AI 产品", "模型应用", "开发者工具", "国产模型", "行业趋势"],
    dailyMaxItems: 8,
    notes: "国内科技媒体，适合补充国内动态，但涉及参数、融资、性能、首个、重大突破等需交叉验证；标题传播感较强，已限量。",
    feeds: [
      "https://www.qbitai.com/feed",
      "https://qbitai.com/feed"
    ]
  },
  {
    name: "晚点 LatePost",
    url: "https://www.latepost.com/",
    fetchMode: "webpage",
    priority: "P3",
    sourceType: "domestic_media",
    language: "zh",
    credibilityBase: 78,
    topics: ["公司战略", "商业化", "投融资并购", "大厂动态", "行业观察"],
    dailyMaxItems: 6,
    notes: "国内高质量商业科技媒体；当前未确认稳定 RSS，后续接入网页抓取；独家消息需标注待确认。",
    feeds: []
  },
  {
    name: "极客公园",
    url: "https://www.geekpark.net/",
    fetchMode: "rss",
    priority: "P3",
    sourceType: "domestic_media",
    language: "zh",
    credibilityBase: 68,
    topics: ["AI 产品", "消费科技", "大厂动态", "硬件", "国内应用"],
    dailyMaxItems: 6,
    notes: "国内科技媒体，适合补充国内产品和消费科技动态，但涉及参数、融资、性能、首个、重大突破等需交叉验证；已限量。",
    feeds: [
      "https://www.geekpark.net/rss",
      "https://www.geekpark.net/feed"
    ]
  },
  {
    name: "智东西",
    url: "https://zhidx.com/",
    fetchMode: "webpage",
    priority: "P3",
    sourceType: "domestic_media",
    language: "zh",
    credibilityBase: 68,
    topics: ["AI 硬件", "芯片算力", "智能汽车", "机器人", "产业落地"],
    dailyMaxItems: 6,
    notes: "国内科技媒体，适合硬件、芯片和产业落地观察；当前 RSS 不稳定，后续接入网页抓取；涉及参数、性能、重大突破等需交叉验证。",
    feeds: []
  },
  {
    name: "甲子光年",
    url: "https://www.jazzyear.com/",
    fetchMode: "webpage",
    priority: "P3",
    sourceType: "domestic_media",
    language: "zh",
    credibilityBase: 70,
    topics: ["AI 产业", "企业服务", "投融资", "商业化", "行业落地"],
    dailyMaxItems: 6,
    notes: "中文高质量产业源，适合观察 AI 商业化和产业落地；当前网页抓取未实现，先作为配置源，重大结论需交叉验证。",
    feeds: []
  },
  {
    name: "硅星人",
    url: "https://www.guixingren.com/",
    fetchMode: "webpage",
    priority: "P3",
    sourceType: "domestic_media",
    language: "zh",
    credibilityBase: 70,
    topics: ["硅谷 AI", "海外科技公司", "产品发布", "公司战略", "投资趋势"],
    dailyMaxItems: 6,
    notes: "中文高质量海外科技观察源，适合补充硅谷 AI 产品和公司动态；当前网页抓取未实现，先作为配置源。",
    feeds: []
  },
  {
    name: "36氪快讯",
    url: "https://36kr.com/newsflashes",
    fetchMode: "rss",
    priority: "P4",
    sourceType: "community",
    language: "zh",
    credibilityBase: 45,
    topics: ["快讯", "财经", "公司动态", "泛科技"],
    dailyMaxItems: 4,
    notes: "仅作为候选线索和继续观察，不作为高可信事实来源；非 AI 内容和财经快讯占比高，已限量。",
    feeds: ["https://36kr.com/feed-newsflash"]
  }
].map(normalizeSource);

function normalizeSource(source) {
  const status = source.status || inferSourceStatus(source);

  return {
    ...source,
    sourceName: source.sourceName || source.name,
    sourcePriority: source.sourcePriority || source.priority,
    status
  };
}

function inferSourceStatus(source) {
  if (IMPLEMENTED_FETCH_MODES.has(source.fetchMode)) {
    return "implemented";
  }

  if (source.fetchMode === "webpage") {
    return IMPLEMENTED_WEBPAGE_SOURCES.has(source.name) ? "implemented" : "not_implemented";
  }

  if (source.fetchMode === "api") {
    return "requires_api";
  }

  if (source.fetchMode === "manual") {
    return "not_implemented";
  }

  if (source.fetchMode === "disabled") {
    return "unavailable";
  }

  return "not_implemented";
}
