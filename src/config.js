import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

export const config = {
  rootDir,
  timezone: "Asia/Shanghai",
  outputDir: path.resolve(rootDir, process.env.OUTPUT_DIR || "reports"),
  aiApiKey: process.env.AI_API_KEY || process.env.OPENAI_API_KEY || "",
  aiBaseUrl: process.env.AI_BASE_URL || process.env.OPENAI_BASE_URL || "https://dashscope.aliyuncs.com/compatible-mode/v1",
  aiModel: process.env.AI_MODEL || process.env.OPENAI_MODEL || "qwen-plus",
  aiFilterModel: process.env.AI_FILTER_MODEL || process.env.OPENAI_FILTER_MODEL || "qwen-turbo",
  analysisMode: process.env.ANALYSIS_MODE || "two_stage",
  chatEnableSearch: (process.env.CHAT_ENABLE_SEARCH || "true").toLowerCase() !== "false",
  chatForcedSearch: (process.env.CHAT_FORCED_SEARCH || "true").toLowerCase() !== "false",
  chatSearchStrategy: process.env.CHAT_SEARCH_STRATEGY || "agent",
  maxHotspots: Number.parseInt(process.env.MAX_HOTSPOTS || "15", 10),
  maxCandidates: Number.parseInt(process.env.MAX_CANDIDATES || "20", 10),
  morningCron: process.env.MORNING_CRON || "30 9 * * *",
  eveningCron: process.env.EVENING_CRON || "30 20 * * *",
  feishuMode: process.env.FEISHU_MODE || "webhook",
  feishuAppId: process.env.FEISHU_APP_ID || process.env.APP_ID || "",
  feishuAppSecret: process.env.FEISHU_APP_SECRET || process.env.APP_SECRET || "",
  feishuReceiveId: process.env.FEISHU_RECEIVE_ID || process.env.CHAT_ID || "",
  feishuReceiveIdType: process.env.FEISHU_RECEIVE_ID_TYPE || "chat_id",
  pushWebhookUrl: process.env.PUSH_WEBHOOK_URL || "",
  pushWebhookType: process.env.PUSH_WEBHOOK_TYPE || "feishu"
};
