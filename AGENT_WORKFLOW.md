# AGENT_WORKFLOW.md

# AIHOT Agent 工作流规划

本文档描述 AIHOT 未来的 Agent 形态和运行流程。

重要原则：

- 当前阶段先不做复杂多 Agent。
- 当前阶段不上 LangGraph。
- 先把现有 Node.js 工作流跑稳：抓取稳定、可信度判断稳定、日报结构稳定、飞书推送稳定。
- 未来 Agent 化应建立在清晰数据结构和可靠日报链路之上，而不是先引入复杂框架。
- AIHOT 一期只沉淀可信热点、行业判断、普通人机会和内容转化线索；不负责生成小红书、抖音、公众号等平台文案。

## 一、当前工作流

当前 AIHOT 是一个 Node.js 单流程工作流：

```text
RSS 信息源
↓
抓取当天新闻
↓
去重
↓
大模型筛选候选新闻
↓
大模型生成结构化分析
↓
生成 Markdown 报告
↓
保存到 reports/
↓
飞书推送
```

对应代码：

- 抓取：`src/fetchRss.js`
- 信息源：`src/sources.js`
- 模型分析：`src/tools/modelTool.js`
- Prompt：`src/prompts/hotspotPrompts.js`
- 报告生成：`src/markdown.js`
- 飞书推送：`src/tools/feishuTool.js`
- 主流程：`src/agents/hotspotAgent.js`

## 二、未来 Agent 划分

### 1. DailyReportAgent

职责：

- 抓取当天新闻。
- 去重和初筛。
- 调用大模型生成日报。
- 保存 Markdown 和 JSON。
- 触发飞书推送。

当前对应：

- `src/agents/hotspotAgent.js`

近期目标：

- 不新增复杂框架。
- 继续沿用当前 Node.js 编排。
- 先补齐可信度字段和 JSON 落盘。

### 2. WeeklyReviewAgent

职责：

- 读取一周内本地 JSON / Markdown 报告。
- 合并重复主题。
- 总结一周 AI 行业趋势。
- 输出周报、复盘和下周关注点。

暂不实现。

未来依赖：

- 每天报告必须有稳定 JSON。
- 每条观察必须有字段化的行业重要性、可信度、普通人相关度、风险。

### 3. NewsQAAgent

职责：

- 回答用户关于 AI 新闻的问题。
- 优先查询本地报告。
- 对最新问题可结合模型联网检索能力。
- 对不确定信息明确标注来源和不确定性。

当前对应：

- `src/agents/chatAgent.js`
- `src/tools/localReportTool.js`
- `src/tools/chatModelTool.js`
- `src/prompts/chatPrompts.js`

近期目标：

- 保持简单。
- 不引入检索数据库。
- 先让它能稳定读取本地 Markdown；未来优先读取 JSON。

### 4. CredibilityAgent

职责：

- 判断事实可信度。
- 判断来源质量。
- 标注事实状态。
- 识别供应链传闻、社媒热议、聚合源内容、模型可能补全的细节。
- 记录剔除或降级原因。

当前状态：

- 目前只在 Prompt 里有隐式可信度要求。
- 尚未形成独立模块。

近期目标：

- 不先拆成独立 Agent。
- 先在 `hotspotPrompts.js`、`modelTool.js`、`markdown.js` 中补齐可信度字段。
- 等字段稳定后，再考虑拆成独立步骤。

### 5. FeishuAgent

职责：

- 推送日报。
- 处理用户飞书消息。
- 回复本地报告查询。
- 接收“更新今日 AI 观察”指令。

当前对应：

- `src/tools/feishuTool.js`
- `src/tools/larkEventTool.js`
- `src/tools/feishuReplyTool.js`
- `src/agents/chatAgent.js`

近期目标：

- 保持推送稳定。
- 飞书推送只展示适合用户直接看到的信息。
- 后续要避免把 C/D 级低可信内容当成重点推送。

## 三、推荐演进路径

### 阶段 1：稳定日报质量

目标：

- 扩大并规范高质量信息源。
- 增加事实可信度评级。
- 增加行业重要性判断。
- 增加普通人相关度判断。
- 增加宣传偏差风险判断。
- 优化日报结构。
- 保持飞书推送稳定。

不做：

- 不做 LangGraph。
- 不拆复杂多 Agent。
- 不做前端大屏。
- 不做文案助手接入。
- 不生成平台化标题、封面文案、标签、评论区引导或发布包。

### 阶段 2：结构化数据沉淀

目标：

- Markdown + JSON 双输出。
- 本地报告查询优先读 JSON。
- 支持按日期、来源、领域、可信度查询。
- 支持日报回放测试。

### 阶段 3：轻量 Agent 化

目标：

- 把可信度评估从 Prompt 规则变成独立处理步骤。
- 把周报从日报中复用 JSON 数据生成。
- 飞书问答可以回答“这周 AI 编程有什么变化”“哪些是高可信新闻”等问题。

## 四、当前阶段不要做什么

当前阶段不建议：

- 不要马上引入 LangGraph、向量数据库或复杂调度框架。
- 不要把所有功能拆成多个异步 Agent。
- 不要把文案助手接入当前日报链路。
- 不要做自动发布内容。
- 不要把飞书推送改成复杂卡片，除非文本推送已经稳定。
- 不要在来源不稳定时扩大到低质量聚合源。

## 五、稳定性优先级

优先级从高到低：

1. 信息源稳定。
2. 不编造新闻。
3. 可信度标注明确。
4. 报告结构可复用。
5. 飞书推送稳定。
6. 本地报告可查询。
7. 再考虑周报、问答增强和多 Agent。

## 六、建议下一步

下一步不要先做新 Agent。

建议先做：

1. 在 Prompt 中加入可信度四维评估。
2. 在模型归一化层接住这些字段。
3. 在 Markdown 中展示这些字段。
4. 在飞书推送中弱化或排除低可信内容。
5. 再增加 JSON 报告落盘。
