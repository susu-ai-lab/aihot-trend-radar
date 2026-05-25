import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { beijingDateParts } from "../date.js";

export async function findLocalReportForMessage(content) {
  const date = extractDate(content) || beijingDateParts().date;
  const candidates = await listReportCandidates(date);

  if (!candidates.length) {
    return {
      requestedDate: date,
      found: false,
      summary: `本地还没有 ${date} 的《今日 AI 观察》报告。你可以先运行 npm run once 生成当天报告，或等待定时任务在 09:30 / 20:30 自动生成。`
    };
  }

  const matches = await Promise.all(candidates.map(async ({ file, filePath }) => {
    const stat = await fs.stat(filePath);
    return { file, filePath, mtimeMs: stat.mtimeMs };
  }));
  matches.sort((a, b) => b.mtimeMs - a.mtimeMs || b.file.localeCompare(a.file));

  const filePath = matches[0].filePath;
  const markdown = await fs.readFile(filePath, "utf8");

  return {
    requestedDate: date,
    found: true,
    filePath,
    markdown
  };
}

async function listReportCandidates(date) {
  const dailyDir = path.join(config.outputDir, "daily");
  const dailyFiles = await fs.readdir(dailyDir).catch(() => []);
  const dailyCandidates = dailyFiles
    .filter((file) => file.startsWith(`${date}-`) && file.endsWith(".md"))
    .filter((file) => !file.includes("test"))
    .map((file) => ({ file, filePath: path.join(dailyDir, file) }));

  const legacyFiles = await fs.readdir(config.outputDir).catch(() => []);
  const legacyCandidates = legacyFiles
    .filter((file) => file.startsWith(`ai-hotspots-${date}-`) && file.endsWith(".md"))
    .filter((file) => !file.includes("test"))
    .map((file) => ({ file, filePath: path.join(config.outputDir, file) }));

  return [...dailyCandidates, ...legacyCandidates];
}

export async function buildLocalReportReply(content) {
  const result = await findLocalReportForMessage(content);

  if (!result.found) {
    return result.summary;
  }

  const body = result.markdown
    .replace(/^#\s+/, "")
    .trim();
  const text = [
    `已找到 ${result.requestedDate} 的本地《今日 AI 观察》报告。`,
    `报告文件：${result.filePath}`,
    "",
    body
  ].join("\n");

  return text.length > 6000 ? `${text.slice(0, 6000)}\n\n内容较长，已截断。完整内容请查看 Markdown 报告。` : text;
}

export function looksLikeHotspotQuery(content) {
  const value = String(content || "")
    .replace(/<at[^>]*>.*?<\/at>/g, "")
    .replace(/@\S+/g, "")
    .replace(/Codex[-—－]?\s*AI热点监控/g, "")
    .replace(/AI热点监控/g, "")
    .replace(/\s+/g, "")
    .trim();

  return [
    /今日AI观察/,
    /查看.*报告/,
    /打开.*报告/,
    /今日.*报告/,
    /今天.*报告/,
    /当日.*报告/,
    /今天.*AI.*(新闻|热点|观察|发生了什么)/,
    /今日.*AI.*(新闻|热点|观察|发生了什么)/,
    /AI.*(今天|今日).*(新闻|热点|观察|发生了什么)/,
    /20\d{2}年\d{1,2}月\d{1,2}日.*AI.*(新闻|热点|观察|报告)/,
    /20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}.*AI.*(新闻|热点|观察|报告)/
  ].some((pattern) => pattern.test(value));
}

function extractDate(content) {
  const value = String(content || "");
  const full = value.match(/(20\d{2})年\s*(\d{1,2})月\s*(\d{1,2})日/);
  if (full) {
    return normalizeDate(full[1], full[2], full[3]);
  }

  const dashed = value.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (dashed) {
    return normalizeDate(dashed[1], dashed[2], dashed[3]);
  }

  if (/今天|今日|当天/.test(value)) {
    return beijingDateParts().date;
  }

  return null;
}

function normalizeDate(year, month, day) {
  return [
    year,
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0")
  ].join("-");
}
