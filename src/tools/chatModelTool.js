import OpenAI from "openai";
import { config } from "../config.js";
import { beijingDateParts } from "../date.js";
import { buildChatReplyPrompt } from "../prompts/chatPrompts.js";
import { buildLocalReportReply, looksLikeHotspotQuery } from "./localReportTool.js";

export async function generateChatReply(content) {
  if (looksLikeHotspotQuery(content)) {
    return buildLocalReportReply(content);
  }

  if (!config.aiApiKey) {
    return "我还没有配置 AI_API_KEY，暂时不能生成智能回复。";
  }

  const now = beijingDateParts();
  const client = new OpenAI({
    apiKey: config.aiApiKey,
    baseURL: config.aiBaseUrl
  });

  try {
    const answer = await createChatAnswer({ client, content, now, searchEnabled: config.chatEnableSearch });
    return answer || "我暂时没有生成出有效回复，请稍后再试。";
  } catch (error) {
    if (!config.chatEnableSearch) {
      throw error;
    }

    console.error("[chat] search-enhanced reply failed, retrying without search", error);
    const answer = await createChatAnswer({ client, content, now, searchEnabled: false });
    return [
      "说明：本次联网检索调用失败，下面是基于大模型知识的回答，可能不是最新。",
      "",
      answer || "我暂时没有生成出有效回复，请稍后再试。"
    ].join("\n");
  }
}

async function createChatAnswer({ client, content, now, searchEnabled }) {
  const payload = {
    model: config.aiModel,
    messages: buildChatReplyPrompt({
      content,
      now,
      reportContext: "",
      searchEnabled
    }),
    ...buildSearchOptions(searchEnabled)
  };

  if (!searchEnabled) {
    const response = await client.chat.completions.create(payload);
    return (response.choices?.[0]?.message?.content || "").trim();
  }

  const stream = await client.chat.completions.create({
    ...payload,
    stream: true
  });
  let answer = "";

  for await (const chunk of stream) {
    answer += chunk.choices?.[0]?.delta?.content || "";
  }

  return answer.trim();
}

function buildSearchOptions(searchEnabled) {
  if (!searchEnabled) {
    return {};
  }

  return {
    enable_search: true,
    search_options: {
      forced_search: config.chatForcedSearch,
      search_strategy: config.chatSearchStrategy
    }
  };
}
