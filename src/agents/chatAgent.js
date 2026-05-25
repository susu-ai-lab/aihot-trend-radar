import { generateChatReply } from "../tools/chatModelTool.js";
import { replyFeishuMessage } from "../tools/feishuReplyTool.js";
import { subscribeFeishuMessages } from "../tools/larkEventTool.js";
import { runHotspotAgent } from "./hotspotAgent.js";

let refreshPromise = null;

export function startChatAgent() {
  console.log("[bot] starting Feishu interactive bot");
  console.log("[bot] listening for im.message.receive_v1 events");

  return subscribeFeishuMessages({
    onMessage: async (event) => {
      if (!shouldReply(event)) {
        return;
      }

      const content = normalizeIncomingContent(event.content);
      if (!content) {
        return;
      }

      console.log(`[bot] received message ${event.message_id}: ${content}`);
      const answer = await handleChatMessage(content);
      await replyFeishuMessage({
        messageId: event.message_id,
        text: answer
      });
      console.log(`[bot] replied to ${event.message_id}`);
    }
  });
}

async function handleChatMessage(content) {
  if (looksLikeRefreshCommand(content)) {
    if (refreshPromise) {
      return "正在更新《今日 AI 观察》，请稍等片刻。上一轮更新完成后会自动推送到飞书。";
    }

    refreshPromise = runHotspotAgent();
    const result = await refreshPromise.finally(() => {
      refreshPromise = null;
    });

    return [
      "已更新《今日 AI 观察》。",
      `抓取新闻：${result.rawNews.length} 条`,
      `入选观察：${result.analysis.hotspots.length} 条`,
      `报告文件：${result.filePath}`,
      "",
      result.analysis.summarySentence || "报告已生成。"
    ].join("\n");
  }

  return generateChatReply(content);
}

function shouldReply(event) {
  return Boolean(
    event?.message_id &&
    event?.content &&
    event.message_type === "text" &&
    event.sender_id
  );
}

function looksLikeRefreshCommand(content) {
  const value = normalizeIncomingContent(content).replace(/\s+/g, "");

  return [
    /(更新|刷新|重新抓取|重新生成).*今日AI观察/,
    /(更新|刷新|重新抓取|重新生成).*(今日|今天|当日).*(AI新闻|AI热点|AI日报|报告)/,
    /(更新|刷新|重新抓取|重新生成).*报告/,
    /^(今日AI观察|今天AI新闻|今日AI新闻)$/
  ].some((pattern) => pattern.test(value));
}

function normalizeIncomingContent(content) {
  const raw = extractTextContent(content);
  return raw
    .replace(/<at[^>]*>.*?<\/at>/g, "")
    .replace(/@\S+/g, "")
    .replace(/Codex[-—－]?\s*AI热点监控/g, "")
    .replace(/AI热点监控/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTextContent(content) {
  const value = String(content || "");

  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed.text === "string") {
      return parsed.text;
    }
  } catch {
    // lark-cli compact events usually pass plain text here.
  }

  return value;
}
