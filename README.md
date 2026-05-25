# 今日 AI 观察

Node.js 版《今日 AI 观察》推送模块：从 RSS 源抓取当天北京时间新闻，调用千问 API 先整理 AI 行业发生了什么，再判断普通人该试、该学、该观察，还是看看就好。支持输出 Markdown 报告，并在每天 09:30 和 20:30 定时运行。

## 使用

```bash
npm install
cp .env.example .env
```

在 `.env` 中填入：

```bash
AI_PROVIDER=dashscope
AI_API_KEY=你的 DashScope API Key
AI_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
AI_MODEL=qwen-plus
AI_FILTER_MODEL=qwen-turbo
ANALYSIS_MODE=two_stage

# 非报告类飞书问答默认开启千问联网检索。
CHAT_ENABLE_SEARCH=true
CHAT_FORCED_SEARCH=true
CHAT_SEARCH_STRATEGY=agent
```

默认启用两档省钱模式：`AI_FILTER_MODEL` 先低成本筛选候选新闻，`AI_MODEL` 只对入选观察做深度分析。若想单模型直接分析全部新闻，可设置 `ANALYSIS_MODE=single`。

手动运行一次：

```bash
npm run once
```

启动定时任务：

```bash
npm start
```

报告默认输出到 `reports/daily/YYYY-MM-DD-早报.md` 或 `reports/daily/YYYY-MM-DD-晚报.md`。每天 12:00 前生成早报，12:00 后生成晚报；同一时间段重复生成会覆盖同名文件，方便调试和保持当天报告唯一。报告会包含今日行动建议、Top 3 深度观察、Top 4-10 轻量观察、行业发生了什么、普通人能不能用、该怎么试或观察，以及面向普通人的工具尝试、工作场景、技能学习、内容转化线索、职业变化、产业观察和风险提醒。

周报/月报命名规则先写入规则文档，暂不实现自动生成：

```text
summaries/weekly/YYYY-Wxx-周报.md
summaries/monthly/YYYY-MM-月报.md
```

## 源码结构

```text
src/
  index.js                  # CLI 入口：once / schedule
  run.js                    # 兼容入口，调用 agent
  config.js                 # 环境变量与全局配置
  sources.js                # RSS 源配置
  date.js                   # 北京时间工具
  agents/
    hotspotAgent.js         # 今日 AI 观察 agent 编排流程
    chatAgent.js            # 飞书互动对话 agent
  tools/
    rssTool.js              # RSS 抓取工具入口
    modelTool.js            # 千问/OpenAI-compatible 模型分析工具
    reportTool.js           # Markdown 报告工具入口
    feishuTool.js           # 飞书推送工具
    larkEventTool.js        # 飞书长连接事件监听
    feishuReplyTool.js      # 飞书消息回复
    chatModelTool.js        # 对话回复模型调用
    localReportTool.js      # 本地 Markdown 报告查询
  prompts/
    hotspotPrompts.js       # 候选筛选和今日 AI 观察分析提示词
    chatPrompts.js          # 飞书对话回复提示词
```

旧的 `src/analyze.js`、`src/notifier.js` 会继续导出兼容接口，实际实现已经迁移到 `src/tools/`。

## 运行准则

本项目的固定运行规则记录在 [RUNNING_NOTES.md](./RUNNING_NOTES.md)。后续所有抓取源、筛选标准、去重真实性要求和飞书推送质量，都以该文件为准。

## 飞书推送

默认只生成 Markdown 文件。若要每天固定时间推送到飞书，有两种方式。

### 方式一：飞书自定义机器人 webhook

适合最快接入。在飞书群里添加自定义机器人，复制 webhook 到 `.env`：

```bash
FEISHU_MODE=webhook
PUSH_WEBHOOK_URL=https://...
PUSH_WEBHOOK_TYPE=feishu
```

### 方式二：飞书应用 OpenAPI

适合用企业自建应用发消息。需要应用开通消息发送权限，并把机器人加入目标会话：

```bash
FEISHU_MODE=app
FEISHU_APP_ID=cli_xxx
FEISHU_APP_SECRET=xxx
FEISHU_RECEIVE_ID=oc_xxx
FEISHU_RECEIVE_ID_TYPE=chat_id
```

`FEISHU_RECEIVE_ID_TYPE` 支持飞书消息接口的接收 ID 类型，常用值是 `chat_id`、`open_id`、`user_id`、`email`。

启动定时任务后，会按 `.env` 里的 `MORNING_CRON` 和 `EVENING_CRON` 在北京时间运行，默认是每天 `09:30` 和 `20:30`。

配置完成后，可先发送一条测试消息：

```bash
npm run test:push
```

## 飞书互动对话

自定义机器人 webhook 只能单向推送，不能接收用户消息。若要在飞书里和机器人对话，需要使用飞书自建应用：

1. 在飞书开放平台创建自建应用。
2. 在「事件与回调」里选择「使用长连接接收事件」。
3. 订阅事件 `im.message.receive_v1`。
4. 在「权限管理」开通「获取与发送单聊、群组消息」，权限标识为 `im:message`。
5. 如果只希望机器人在群里被 @ 时响应，也可以开通「获取群组中其他机器人和用户 @ 当前机器人的消息」，权限标识通常为 `im:message.group_at_msg:readonly`。
6. 在 `im:message` 这一行点击「相关 API/事件」，确认能看到「接收消息」相关事件。
7. 把应用机器人加入目标群。
8. 创建版本并发布，让权限和事件配置生效。
9. 在本机执行 `lark-cli config init --new`，填入同一个应用的 App ID 和 App Secret。
10. 在 `.env` 填入：

```bash
FEISHU_APP_ID=cli_xxx
FEISHU_APP_SECRET=xxx
```

启动互动机器人：

```bash
npm run bot
```

保持终端不关闭。之后你在群里给应用机器人发文本消息，程序会调用千问生成回复，并在飞书里回复原消息。

机器人支持两类对话，路由规则是固定的：

- 报告/新闻查询：例如“更新今日 AI 观察”“今天 AI 新闻是什么”“查看今日报告”，会读取或生成本地 Markdown 报告。
- 其他所有问题：例如“世界模型是什么”“Agent 和工作流有什么区别”，直接调用大模型回答，不依赖本地报告。默认会通过千问/DashScope 的联网检索能力增强回答。

如果使用的模型服务不支持 `enable_search`，可在 `.env` 里设置 `CHAT_ENABLE_SEARCH=false`，机器人会退回普通大模型问答。

如果希望定时推送和互动机器人同时运行：

```bash
npm run serve
```

## 本地 Web 看板

启动 AI 趋势雷达网页：

```bash
npm run web
```

固定访问地址：

```text
http://localhost:3003
```

## 阿里云服务器部署

如果希望电脑关机后仍能定时推送，需要部署到阿里云服务器。项目已提供部署脚本：

```bash
cd "/Users/susu/Desktop/Codex- Ai热点监控"
chmod +x scripts/deploy-aliyun.sh
./scripts/deploy-aliyun.sh root@你的服务器公网IP /root/ai-hot-monitor
```

详细步骤见 [scripts/server-setup.md](./scripts/server-setup.md)。

## RSS 源

已按运行准则内置 20 类优先来源：

```text
OpenAI Blog、Anthropic News、Google DeepMind Blog、Meta AI Blog、NVIDIA Blog、Hugging Face Blog、TechCrunch AI、The Verge AI、VentureBeat AI、MIT Technology Review AI、Reuters Technology、机器之心、量子位、智东西、36氪 AI、晚点 LatePost、极客公园、DeepSeek、智谱 AI、月之暗面
```

筛选标准、去重与真实性要求已经写入 [src/prompts/hotspotPrompts.js](./src/prompts/hotspotPrompts.js)，包括：

- 从候选新闻中筛选 3-6 条最值得普通人关注的今日 AI 观察。
- 优先输出 A 类「今天能用」和 B 类「值得观察」；C 类「离普通人较远」最多保留 1 条，除非当天没有更好的 A/B 类新闻。
- 整体报告开头固定包含「今日行动建议」，分为值得立刻试、值得学习/准备、看看就好/继续观察。
- 优先已经有明确产品、功能、入口、用户场景的 AI 新闻，以及能进入办公、写作、搜索、编程、设计、视频、营销、客服、销售、教育、数据分析、个人助理等真实工作流的案例。
- 降低只有融资、估值、股价、参数、跑分、论文指标、战略表态、底层芯片/算力但缺少普通人应用价值的新闻优先级。
- 同一事件合并去重。
- 优先官方来源，其次权威媒体。
- 对未经证实、来源单一、营销味过重的信息标注“待验证”。
- 不夸大影响；存在争议时说明不确定性。

有些中文站点没有稳定公开 RSS，或会返回 404/500/超时。可在 `src/sources.js` 为对应来源补充新的 RSS 地址，不影响其他来源运行。
