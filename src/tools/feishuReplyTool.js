import { config } from "../config.js";

let cachedToken = null;
let cachedTokenExpiresAt = 0;

export async function replyFeishuMessage({ messageId, text }) {
  if (!config.feishuAppId || !config.feishuAppSecret) {
    throw new Error("FEISHU_APP_ID and FEISHU_APP_SECRET are required for interactive replies.");
  }

  const token = await getTenantAccessToken();
  const response = await fetch(`https://open.feishu.cn/open-apis/im/v1/messages/${messageId}/reply`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      msg_type: "text",
      content: JSON.stringify({ text: trimFeishuText(text) })
    })
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.code !== 0) {
    throw new Error(`Feishu reply failed: ${response.status} ${JSON.stringify(result)}`);
  }

  return result;
}

async function getTenantAccessToken() {
  const now = Date.now();
  if (cachedToken && cachedTokenExpiresAt > now + 60000) {
    return cachedToken;
  }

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

  cachedToken = result.tenant_access_token;
  cachedTokenExpiresAt = now + Math.max(Number(result.expire || 7200) - 300, 60) * 1000;
  return cachedToken;
}

function trimFeishuText(text) {
  const value = String(text || "").trim();
  return value.length > 18000 ? `${value.slice(0, 18000)}\n\n内容较长，已截断。` : value;
}
