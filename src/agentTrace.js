import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { beijingDateParts } from "./date.js";

const MEMORY_PATH = path.join(config.rootDir, "data", "agent-memory", "memory.json");

export async function saveAgentRunTrace({ generatedAt = new Date(), dateParts, slot, steps = [], rawNews = [], analysis = null, filePath = "", error = null, agentState = null }) {
  const parts = dateParts || beijingDateParts(generatedAt);
  const batch = slot || (Number(parts.time.slice(0, 2)) < 12 ? "0930" : "2030");
  const quality = evaluateRunQuality({ rawNews, analysis, error });
  const reflection = buildReflection({ steps, quality, error });
  const trace = {
    agent: "AIHOT Agent Loop",
    version: "v1",
    date: parts.date,
    batch,
    generatedAt: generatedAt.toISOString(),
    status: error ? "failed" : quality.publishable ? "completed" : "completed_with_risk",
    goal: "生成可靠的 AI 行业日报，并沉淀可复盘的 Agent 运行轨迹。",
    reportPath: filePath,
    quality,
    steps,
    stateMachine: agentState,
    reflection,
    error: error ? formatError(error) : null
  };

  const outputDir = path.join(config.rootDir, "data", "agent-runs");
  await fs.mkdir(outputDir, { recursive: true });
  const file = `${parts.date}-${batch}.json`;
  const outputPath = path.join(outputDir, file);
  await fs.writeFile(outputPath, `${JSON.stringify(trace, null, 2)}\n`, "utf8");
  await updateReflectionMemory(trace).catch((memoryError) => {
    console.warn(`[agentTrace] memory update skipped: ${memoryError.message}`);
  });
  console.log(`[agentTrace] saved: ${outputPath}`);
  return { ...trace, file, filePath: outputPath };
}

export function createTraceStep(key, name, status, summary, detail = {}) {
  return {
    key,
    name,
    status,
    summary,
    detail,
    at: new Date().toISOString()
  };
}

function evaluateRunQuality({ rawNews, analysis, error }) {
  const items = Array.isArray(analysis?.hotspots) ? analysis.hotspots : [];
  const top3 = items.filter((item) => item.selectedLevel === "top3" || items.indexOf(item) < 3);
  const lowCredibilityTop = top3.filter((item) => ["C", "D"].includes(item.factCredibility)).length;
  const missingSummary = !analysis?.summarySentence;
  const score = Math.max(0, 100
    - (error ? 60 : 0)
    - (items.length < 3 ? 25 : 0)
    - (lowCredibilityTop * 12)
    - (missingSummary ? 8 : 0));

  return {
    score,
    publishable: !error && score >= 70 && items.length >= 3,
    rawNewsCount: Array.isArray(rawNews) ? rawNews.length : 0,
    selectedCount: items.length,
    top3Count: top3.length,
    lowCredibilityTop,
    checks: {
      hasSummary: !missingSummary,
      hasTop3: top3.length >= 3,
      avoidsLowCredibilityTop: lowCredibilityTop === 0,
      modelCompleted: !error
    }
  };
}

function buildReflection({ steps, quality, error }) {
  const nextActions = [];
  const lessons = [];

  if (error) {
    nextActions.push("优先排查失败步骤，缩小 DeepSeek 输入或继续拆分分析任务。");
    lessons.push("模型失败时应中止正式日报，而不是生成保底日报冒充正式结果。");
  }
  if (quality.rawNewsCount > 25) {
    nextActions.push("保持本地预筛选，把 DeepSeek 排序输入控制在 20-25 条。 ");
  }
  if (quality.lowCredibilityTop > 0) {
    nextActions.push("下次提高 Top3 可信度门槛，避免 C/D 级新闻进入重点。 ");
  }
  if (!nextActions.length) {
    nextActions.push("继续观察 DeepSeek 耗时、Top3 质量和信源覆盖是否稳定。 ");
  }

  return {
    completedSteps: steps.filter((step) => step.status === "done").length,
    failedSteps: steps.filter((step) => step.status === "failed").length,
    lessons,
    nextActions
  };
}

async function updateReflectionMemory(trace) {
  const dir = path.dirname(MEMORY_PATH);
  await fs.mkdir(dir, { recursive: true });
  let memory = { version: "v1", updatedAt: "", runs: [], lessons: [], nextActions: [] };
  try {
    memory = JSON.parse(await fs.readFile(MEMORY_PATH, "utf8"));
  } catch {}

  memory.updatedAt = new Date().toISOString();
  memory.runs = [
    { date: trace.date, batch: trace.batch, status: trace.status, qualityScore: trace.quality.score, reportPath: trace.reportPath },
    ...(Array.isArray(memory.runs) ? memory.runs : [])
  ].slice(0, 20);
  memory.lessons = unique([...(trace.reflection.lessons || []), ...(memory.lessons || [])]).slice(0, 30);
  memory.nextActions = unique([...(trace.reflection.nextActions || []), ...(memory.nextActions || [])]).slice(0, 30);
  await fs.writeFile(MEMORY_PATH, `${JSON.stringify(memory, null, 2)}\n`, "utf8");
}

function unique(items) {
  return [...new Set(items.map((item) => String(item || "").trim()).filter(Boolean))];
}

function formatError(error) {
  return {
    name: error?.name || "Error",
    message: String(error?.message || error || "unknown_error"),
    stack: String(error?.stack || "").split("\n").slice(0, 6).join("\n")
  };
}
