import { fileURLToPath } from "node:url";
import { pushReport } from "./notifier.js";

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await pushReport({
    filePath: "reports/test.md",
    analysis: {
      summarySentence: "飞书通道测试，不属于《今日 AI 观察》正式报告。",
      overview: [
        "这条消息只用于确认飞书推送通道可用。",
        "正式《今日 AI 观察》请运行 npm run once，或等待 09:30 / 20:30 定时任务。",
        "测试消息不会作为候选新闻参与分析。"
      ],
      hotspots: [],
      trendSummary: {
        coreTrend: "测试消息不参与趋势判断。",
        domesticInternationalDiff: "测试消息不参与国内外动态比较。",
        watchList: ["正式报告中的官方来源与权威媒体报道"],
        suggestions: "如果需要立即生成今日完整《今日 AI 观察》报告，请运行 npm run once。"
      }
    }
  });

  if (result.skipped) {
    console.log(`[push] skipped: ${result.reason}`);
  } else {
    console.log(`[push] sent via ${result.channel}`);
  }
}
