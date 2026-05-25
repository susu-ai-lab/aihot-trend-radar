import OpenAI from 'openai';
import dotenv from 'dotenv';
dotenv.config();

const apiKey = process.env.DEEPSEEK_API_KEY;
const baseURL = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
const model = process.env.DEEPSEEK_MODEL || 'deepseek-v4-pro';
const timeoutMs = Number(process.env.AIHOT_DEEPSEEK_TEST_TIMEOUT_MS || 60000);

if (!apiKey) {
  console.error('[deepseek:test] missing DEEPSEEK_API_KEY');
  process.exit(1);
}

const client = new OpenAI({ apiKey, baseURL });
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), timeoutMs);
const startedAt = Date.now();

console.log(`[deepseek:test] start baseURL=${baseURL} model=${model} timeoutMs=${timeoutMs}`);
try {
  const response = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: '你是一个简洁的连通性测试助手。' },
      { role: 'user', content: '请只回复 JSON：{"ok":true,"model":"deepseek"}' }
    ],
    response_format: { type: 'json_object' }
  }, { signal: controller.signal });
  console.log(`[deepseek:test] done durationMs=${Date.now() - startedAt}`);
  console.log(response.choices?.[0]?.message?.content || '');
} catch (error) {
  const message = controller.signal.aborted ? `timeout after ${timeoutMs}ms` : (error?.message || String(error));
  console.error(`[deepseek:test] failed durationMs=${Date.now() - startedAt} error=${message}`);
  process.exit(1);
} finally {
  clearTimeout(timeout);
}
