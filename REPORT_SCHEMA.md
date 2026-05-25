# REPORT_SCHEMA.md

# AIHOT 日报结构规范

本文档定义《今日 AI 观察》的 Markdown 和 JSON 输出结构。

- Markdown：给人看，适合飞书群、个人阅读、复盘。
- JSON：给后续 Agent、文案助手、本地查询和自动化流程读取。

当前项目已经生成 Markdown 报告；模型内部会返回结构化 JSON，但还没有单独保存 `.json` 报告文件。后续改造应在不破坏 Markdown 的前提下，增加同名 JSON 文件。

## 一期边界

AIHOT 一期不负责生成平台文案。

AIHOT 一期只负责输出：

- 可信热点
- 行业判断
- 普通人机会
- 内容转化线索
- 日报 / 周报
- 飞书推送
- 结构化 Markdown / JSON 数据

文案助手二期才负责：

- 选题生成
- 小红书文案
- 抖音口播
- 公众号文章
- 标题
- 封面文案
- 标签
- 发布包

因此，AIHOT 报告中不应直接输出平台化标题、封面文案、标签建议、评论区引导或完整发布包。

## 二、Markdown 报告结构

建议结构：

```markdown
# 今日 AI 观察早间版 / 晚间版

日期：
时间：

## 一句话总结

## 今日重点概览

## 今日行业信号
- 技术突破
- 产品变化
- 商业化
- 应用落地
- 入口变化

## 今日普通人机会
- 可以试什么
- 可以学什么
- 可以做什么内容
- 可以观察什么商机
- 哪些不用焦虑

## 内容转化线索
- 可讨论角度
- 普通人关心的问题
- 适合后续深挖的问题
- 可能关联的工作/学习/生活场景
- 可供文案助手调用的素材标签

## 今日行动建议
- 值得立刻试
- 值得学习/准备
- 看看就好/继续观察

## 入选观察

### 观察 1：标题

分类：
- 事实可信度：A/B/C/D
- 行业重要性：S/A/B/C
- 普通人相关度：近/中/远
- 宣传偏差风险：低/中/高
- 领域：

事实状态：
- 已官方确认 / 权威媒体报道 / 媒体转引，待确认 / 供应链传闻 / 社媒热议 / 未核实，不入选

来源与时间：
- 来源
- 链接
- 发布时间

1. 行业发生了什么
2. 为什么重要
3. 对 AI 行业的影响
4. 对普通人的关系
5. 普通人怎么用/怎么观察
6. 内容转化线索
7. 副业/商机/职业机会
8. 风险和误区
9. 我的判断

## 已剔除或降级的信息

## 今日总结

## 普通人机会点

## 原始新闻清单
```

## 三、内容转化线索说明

内容转化线索不是成品选题，也不是平台文案。

它是 AIHOT 为后续文案助手准备的素材方向，帮助后续判断一条热点可以从哪些角度被转成内容。

内容转化线索可以包含：

1. 可讨论角度
   - AI 工具从免费体验走向任务分层
   - 大模型能力升级对普通职场人的影响
   - AI Agent 从概念走向具体工作流

2. 普通人关心的问题
   - 这个工具普通人现在能不能用？
   - 免费版够不够？
   - 哪些功能值得付费？
   - 这件事会不会影响我的工作方式？

3. 适合后续深挖的问题
   - 为什么这类功能会成为付费重点？
   - 这个趋势会不会影响中小企业？
   - 普通人应该学习什么能力？

4. 可能关联的工作/学习/生活场景
   - 周报 / PPT / 数据分析
   - 内容创作
   - 客户沟通
   - 学习资料整理
   - 自动化工作流

5. 可供文案助手调用的素材标签
   - AI 工具付费
   - 普通人用 AI
   - 工具分层
   - 生产力工具
   - AI 商业化
   - 任务拆解

内容转化线索应保持中性、结构化、可复用，不直接生成平台发布内容。

## 四、JSON 报告结构

建议 JSON 文件与 Markdown 同名：

- Markdown：`reports/ai-hotspots-YYYY-MM-DD-0930.md`
- JSON：`reports/ai-hotspots-YYYY-MM-DD-0930.json`

建议顶层结构：

```json
{
  "date": "2026-05-08",
  "generatedAt": "2026-05-08T09:30:00+08:00",
  "summary": {
    "oneSentence": "",
    "overview": [],
    "actionAdvice": {
      "tryNow": [],
      "learnNext": [],
      "watchOnly": []
    }
  },
  "industrySignals": {
    "technologyBreakthrough": [],
    "productChanges": [],
    "commercialization": [],
    "applicationLanding": [],
    "entryChanges": []
  },
  "ordinaryPeopleOpportunities": {
    "toolsToTry": [],
    "skillsToLearn": [],
    "contentIdeas": [],
    "businessSignals": [],
    "noAnxiety": []
  },
  "contentTransformationSignals": {
    "discussionAngles": [],
    "ordinaryPeopleQuestions": [],
    "deepDiveQuestions": [],
    "relatedScenarios": [],
    "materialTags": []
  },
  "items": [],
  "downgradedOrExcludedItems": [],
  "rawNews": []
}
```

## 五、items 字段结构

每个入选观察 item 建议包含：

```json
{
  "title": "",
  "source": "",
  "sourceUrl": "",
  "publishedAt": "",
  "field": "",
  "factCredibility": "A",
  "industryImportance": "S",
  "ordinaryPeopleDistance": "近",
  "promotionBiasRisk": "低",
  "factStatus": "已官方确认",
  "sourceQuality": "官方一手来源",
  "uncertaintyNotes": {
    "confirmed": [],
    "needsVerification": [],
    "shouldNotBeStatedAsFact": []
  },
  "whatHappened": "",
  "whyImportant": "",
  "industryImpact": "",
  "ordinaryPeopleAngle": "",
  "howToUseOrObserve": "",
  "contentTransformationSignals": {
    "discussionAngles": [],
    "ordinaryPeopleQuestions": [],
    "deepDiveQuestions": [],
    "relatedScenarios": [],
    "materialTags": []
  },
  "sideBusinessOpportunities": [],
  "risks": "",
  "myJudgement": ""
}
```

字段说明：

- `title`：观察标题，不要标题党。
- `source`：来源名称。
- `sourceUrl`：原始链接，优先官方或权威媒体原文。
- `publishedAt`：发布时间，保留原始时间或标准化时间。
- `field`：领域，例如大模型、Agent、AI 编程、多模态、商业化、硬件、政策。
- `factCredibility`：事实可信度 A/B/C/D。
- `industryImportance`：行业重要性 S/A/B/C。
- `ordinaryPeopleDistance`：普通人相关度 近/中/远。
- `promotionBiasRisk`：宣传偏差风险 低/中/高。
- `factStatus`：事实状态。
- `sourceQuality`：来源质量，例如官方一手来源、权威媒体、转引来源、聚合源、未知来源。
- `uncertaintyNotes`：确定与不确定的边界。
- `whatHappened`：事实层描述。
- `whyImportant`：为什么重要。
- `industryImpact`：对行业的影响。
- `ordinaryPeopleAngle`：普通人如何理解。
- `howToUseOrObserve`：能用就给尝试方法，不能用就给观察信号。
- `contentTransformationSignals`：内容转化线索，不是平台选题或文案成品。
- `sideBusinessOpportunities`：务实副业、服务、职业机会，不夸大。
- `risks`：风险和误区。
- `myJudgement`：值得立刻试 / 值得持续关注 / 看看就好 / 不建议行动。

## 六、downgradedOrExcludedItems 字段结构

被降级或剔除的新闻建议记录：

```json
{
  "title": "",
  "source": "",
  "sourceUrl": "",
  "reason": "",
  "factCredibility": "C",
  "action": "降级为继续观察"
}
```

适合记录：

- 来源不稳。
- 只有供应链传闻。
- 具体数字无法验证。
- 时间不属于当天。
- 聚合源缺少原始链接。
- 疑似模型补全或营销稿。

## 七、rawNews 字段结构

原始新闻用于回放、调试和二次分析：

```json
{
  "source": "",
  "sourceLanguage": "",
  "title": "",
  "summary": "",
  "url": "",
  "publishedAt": "",
  "feedUrl": ""
}
```

## 八、兼容原则

后续代码改造时应保持：

1. 不破坏现有 Markdown 报告。
2. 不改变 `reports/` 目录的默认输出位置。
3. JSON 文件可新增，但不要替代 Markdown。
4. 飞书推送优先读取结构化字段，但仍可从旧字段降级兼容。
5. 文案助手或其他 Agent 读取本地热点时，应优先读 JSON；没有 JSON 时再读 Markdown。
6. AIHOT 一期不生成小红书、抖音、公众号等平台文案，只沉淀内容转化线索。
