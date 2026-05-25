import OpenAI from "openai";
import { config } from "./config.js";

const TASK_PROVIDER_MAP = {
  basicFilter: "cheap",
  classify: "cheap",
  tag: "cheap",
  dedupe: "cheap",
  importanceScoring: "strong",
  candidateRanking: "strong",
  topCandidateSelection: "strong",
  planner: "strong",
  backfillPlan: "strong",
  credibility: "strong",
  analysis: "strong",
  userTranslation: "translation",
  weeklyReview: "review",
  monthlyReview: "review"
};

const TASK_MODEL_KIND = {
  userTranslation: "translation"
};

const DEFAULT_MODEL_TIMEOUT_MS = Number(process.env.AIHOT_MODEL_TIMEOUT_MS || 120000);
const TASK_TIMEOUT_DEFAULTS = {
  candidateRanking: 150000,
  importanceScoring: 150000,
  analysis: 240000,
  planner: 120000,
  credibility: 120000
};

export function getModelRoute(taskType) {
  const providerRole = TASK_PROVIDER_MAP[taskType] || "default";
  const provider = getProviderForRole(providerRole);
  const fallbackProvider = getDefaultProvider();
  const model = getModelForTask(provider, taskType);
  const route = {
    taskType,
    provider,
    model,
    fallbackProvider,
    logInfo: `[modelRouter] taskType=${taskType} provider=${provider} model=${model}`
  };

  return route;
}

export async function runChatCompletionWithFallback(taskType, request) {
  const route = getModelRoute(taskType);

  try {
    return await runChatCompletion(route, request);
  } catch (error) {
    const fallbackRoute = buildFallbackRoute(route);

    if (!fallbackRoute || fallbackRoute.provider === route.provider) {
      console.error(`[modelRouter] failed taskType=${taskType} provider=${route.provider} error=${formatError(error)}`);
      throw error;
    }

    console.warn(`[modelRouter] failed taskType=${taskType} provider=${route.provider} error=${formatError(error)}`);
    console.warn(`[modelRouter] fallback taskType=${taskType} from=${route.provider} to=${fallbackRoute.provider}`);
    return runChatCompletion(fallbackRoute, request);
  }
}

export async function runChatCompletionPrimary(taskType, request) {
  const route = getModelRoute(taskType);
  return runChatCompletion(route, request);
}

export function logModelRoute(routeOrTaskType) {
  const route = typeof routeOrTaskType === "string" ? getRouteWithoutLogging(routeOrTaskType) : routeOrTaskType;
  console.log(route.logInfo || `[modelRouter] taskType=${route.taskType} provider=${route.provider} model=${route.model}`);
}

async function runChatCompletion(route, request) {
  const providerConfig = getProviderConfig(route.provider, route.taskType);
  const client = new OpenAI({
    apiKey: providerConfig.apiKey,
    baseURL: providerConfig.baseUrl
  });
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeoutMs = getTimeoutMs(route.taskType);
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  console.log(`[modelRouter] start taskType=${route.taskType} provider=${route.provider} model=${route.model} timeoutMs=${timeoutMs}`);

  try {
    const response = await client.chat.completions.create({
      ...request,
      model: route.model
    }, {
      signal: controller.signal
    });
    console.log(`[modelRouter] done taskType=${route.taskType} provider=${route.provider} durationMs=${Date.now() - startedAt}`);
    return response;
  } catch (error) {
    const finalError = controller.signal.aborted
      ? new Error(`Model request timed out after ${timeoutMs}ms`)
      : error;
    console.error(`[modelRouter] failed taskType=${route.taskType} provider=${route.provider} error=${formatError(finalError)}`);
    throw finalError;
  } finally {
    clearTimeout(timeout);
  }
}

function getTimeoutMs(taskType) {
  const envName = `AIHOT_${String(taskType || "default").replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase()}_MODEL_TIMEOUT_MS`;
  const taskTimeout = Number(process.env[envName]);
  if (Number.isFinite(taskTimeout) && taskTimeout > 0) {
    return taskTimeout;
  }

  return TASK_TIMEOUT_DEFAULTS[taskType] || DEFAULT_MODEL_TIMEOUT_MS;
}

function buildFallbackRoute(route) {
  if (!route.fallbackProvider || route.fallbackProvider === route.provider) {
    return null;
  }

  return {
    ...route,
    provider: route.fallbackProvider,
    model: getModelForTask(route.fallbackProvider, route.taskType),
    logInfo: `[modelRouter] taskType=${route.taskType} provider=${route.fallbackProvider} model=${getModelForTask(route.fallbackProvider, route.taskType)}`
  };
}

function getRouteWithoutLogging(taskType) {
  const providerRole = TASK_PROVIDER_MAP[taskType] || "default";
  const provider = getProviderForRole(providerRole);
  const model = getModelForTask(provider, taskType);
  return {
    taskType,
    provider,
    model,
    fallbackProvider: getDefaultProvider(),
    logInfo: `[modelRouter] taskType=${taskType} provider=${provider} model=${model}`
  };
}

function getProviderForRole(role) {
  const map = {
    cheap: process.env.AIHOT_CHEAP_MODEL_PROVIDER || "qwen",
    strong: process.env.AIHOT_STRONG_MODEL_PROVIDER || "deepseek",
    translation: process.env.AIHOT_TRANSLATION_MODEL_PROVIDER || "deepseek",
    review: process.env.AIHOT_REVIEW_MODEL_PROVIDER || "openai",
    default: getDefaultProvider()
  };

  return normalizeProvider(map[role] || getDefaultProvider());
}

function getDefaultProvider() {
  return normalizeProvider(process.env.AIHOT_DEFAULT_MODEL_PROVIDER || process.env.AI_PROVIDER || "qwen");
}

function normalizeProvider(provider) {
  const value = String(provider || "").trim().toLowerCase();
  if (value === "dashscope") return "qwen";
  if (["qwen", "deepseek", "openai"].includes(value)) return value;
  return "qwen";
}

function getModelForTask(provider, taskType) {
  const modelKind = TASK_MODEL_KIND[taskType] || "default";
  const providerConfig = getProviderModelConfig(provider, taskType);

  if (provider === "deepseek" && modelKind === "translation") {
    return process.env.DEEPSEEK_TRANSLATION_MODEL || providerConfig.model;
  }

  return providerConfig.model;
}

function getProviderConfig(provider, taskType) {
  const current = getProviderModelConfig(provider, taskType);
  if (!current.apiKey) {
    throw new Error(`Missing API key for provider ${provider}.`);
  }

  return current;
}

function getProviderModelConfig(provider, taskType) {
  const providerConfigs = {
    qwen: {
      apiKey: process.env.QWEN_API_KEY || config.aiApiKey,
      baseUrl: process.env.QWEN_BASE_URL || config.aiBaseUrl,
      model: process.env.QWEN_MODEL || getLegacyQwenModel(taskType)
    },
    deepseek: {
      apiKey: process.env.DEEPSEEK_API_KEY || "",
      baseUrl: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com",
      model: process.env.DEEPSEEK_MODEL || "deepseek-v4-pro"
    },
    openai: {
      apiKey: process.env.OPENAI_API_KEY || "",
      baseUrl: process.env.OPENAI_BASE_URL || undefined,
      model: process.env.OPENAI_MODEL || "gpt-4.1"
    }
  };

  return providerConfigs[provider] || providerConfigs.qwen;
}

function getLegacyQwenModel(taskType) {
  if (["basicFilter", "classify", "tag", "dedupe", "candidateRanking", "importanceScoring"].includes(taskType)) {
    return config.aiFilterModel || config.aiModel;
  }

  return config.aiModel;
}

function formatError(error) {
  return String(error?.message || error || "unknown_error").replace(/\s+/g, " ").slice(0, 500);
}
