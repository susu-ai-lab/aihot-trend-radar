import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";

const MEMORY_PATH = path.join(config.rootDir, "data", "agent-memory", "memory.json");

export async function loadAgentMemoryContext({ limit = 8 } = {}) {
  let memory = null;
  try {
    memory = JSON.parse(await fs.readFile(MEMORY_PATH, "utf8"));
  } catch {
    return emptyMemoryContext();
  }

  const lessons = unique([
    ...(memory.lessons || []),
    ...(memory.selectionLessons || []),
    ...(memory.analysisLessons || []),
    ...(memory.plannerLessons || []),
    ...(memory.sourceLessons || [])
  ]).slice(0, limit);
  const nextActions = unique(memory.nextActions || []).slice(0, limit);
  const constraints = buildRunConstraints({ lessons, nextActions });

  return {
    version: "v1",
    loaded: true,
    updatedAt: memory.updatedAt || "",
    lessons,
    nextActions,
    constraints,
    recentRuns: Array.isArray(memory.runs) ? memory.runs.slice(0, 5) : []
  };
}

export function compactMemoryForPrompt(memoryContext = {}) {
  if (!memoryContext.loaded) {
    return "暂无历史复盘经验。";
  }

  return [
    "【历史复盘约束】",
    ...((memoryContext.constraints || []).slice(0, 6).map((item, index) => `${index + 1}. ${item}`)),
    "【近期经验】",
    ...((memoryContext.lessons || []).slice(0, 4).map((item, index) => `${index + 1}. ${item}`))
  ].join("\n");
}

function emptyMemoryContext() {
  return {
    version: "v1",
    loaded: false,
    updatedAt: "",
    lessons: [],
    nextActions: [],
    constraints: [],
    recentRuns: []
  };
}

function buildRunConstraints({ lessons, nextActions }) {
  const text = [...lessons, ...nextActions].join("\n");
  const constraints = [];

  if (/Top3|低可信|C\/D|P4|unknown|不得进入 Top3/i.test(text)) {
    constraints.push("Top3 优先 A/B 级可信度；P4/unknown/C/D 级默认不得进入 Top3，除非有明确 P0/P1 交叉验证。");
  }
  if (/同一公司|同一大会|重复|合并|刷屏/i.test(text)) {
    constraints.push("同一公司/大会/模型家族的重复新闻优先合并成一个行业事件，Top3 默认最多保留一个代表。");
  }
  if (/普通人启发|行业温度计|不用焦虑|模板/i.test(text)) {
    constraints.push("普通人启发必须具体写清：这和普通人有什么关系、应该观察什么、现在能做什么小动作。");
  }
  if (/P1|权威媒体|交叉验证/i.test(text)) {
    constraints.push("P1 权威媒体不足时，优先补查已接入的 TechCrunch/The Verge/MIT/VentureBeat/The Decoder 等来源。");
  }
  if (/主题|weak|missing|覆盖/i.test(text)) {
    constraints.push("主题 weak/missing 时，Planner 应优先生成补查计划，再允许继续排序。");
  }
  if (/DeepSeek|超时|20-25|预筛选/i.test(text)) {
    constraints.push("DeepSeek 排序输入保持在 20-25 条左右，避免长 prompt 超时。");
  }

  return unique(constraints).slice(0, 8);
}

function unique(items) {
  return [...new Set((items || []).map((item) => String(item || "").trim()).filter(Boolean))];
}
