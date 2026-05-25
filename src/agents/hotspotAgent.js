import { analyzeNewsWithModel } from "../tools/modelTool.js";
import { pushReportToFeishu } from "../tools/feishuTool.js";
import { fetchTodayNews } from "../tools/rssTool.js";
import { writeMarkdownReport } from "../tools/reportTool.js";
import { inspect as inspectPlanner, updateFinalSourceCoverage } from "../planner.js";
import { executeBackfillPlan } from "../backfillExecutor.js";
import { applyCredibilityAgent } from "../credibilityAgent.js";
import { applyHistoryDeduper } from "../historyDeduper.js";
import { applyCandidateQualityGate } from "../candidateQualityGate.js";
import { applyLocalPrefilter } from "../localPrefilter.js";
import { evaluateSelection } from "../selectionEvaluator.js";
import { beijingDateParts } from "../date.js";
import { createTraceStep, saveAgentRunTrace } from "../agentTrace.js";
import { buildAgentStateSnapshot, createAgentRunState, finishAgentStep, startAgentStep } from "../agentState.js";
import { loadAgentMemoryContext } from "../agentMemory.js";

export async function runHotspotAgent() {
  const generatedAt = new Date();
  const dateParts = beijingDateParts(generatedAt);
  const slot = Number(dateParts.time.slice(0, 2)) < 12 ? "0930" : "2030";
  const traceSteps = [];
  const agentState = createAgentRunState({ dateParts, slot, generatedAt });
  let rawNews = [];
  let allCandidatesForReport = [];
  let planner = null;
  let analysis = null;
  let filePath = "";
  let pushResult = null;
  let selectionEvaluation = null;
  let memoryContext = null;

  try {
    startAgentStep(agentState, "memory", { date: dateParts.date, slot });
    memoryContext = await loadAgentMemoryContext();
    finishAgentStep(agentState, "memory", "done", { loaded: memoryContext.loaded, constraints: memoryContext.constraints, nextSuggestedAction: "把历史复盘约束传给 Planner 和 Ranking。" });

    startAgentStep(agentState, "fetch", { slot, date: dateParts.date });
    rawNews = await fetchTodayNews();
    finishAgentStep(agentState, "fetch", "done", { count: rawNews.length, nextSuggestedAction: "进入 Planner 覆盖检查。" });
    traceSteps.push(createTraceStep("fetch", "信源抓取", "done", `抓取候选 ${rawNews.length} 条`, {
      count: rawNews.length,
      diagnostics: summarizeDiagnostics(rawNews.diagnostics)
    }));

    startAgentStep(agentState, "planner", { candidateCount: rawNews.length });
    planner = await inspectPlanner(rawNews, rawNews.diagnostics, { generatedAt, dateParts, slot, memoryContext }).catch((error) => {
      console.error(`[planner] skipped: ${error.message}`);
      finishAgentStep(agentState, "planner", "failed", { error: error.message });
      traceSteps.push(createTraceStep("planner", "Planner v2", "failed", error.message));
      return null;
    });
    if (planner) {
      finishAgentStep(agentState, "planner", "done", {
        backfillPlanCount: planner.backfillPlan?.length || 0,
        decision: planner.plannerDecision,
        nextSuggestedAction: planner.plannerDecision?.nextSuggestedAction
      });
      traceSteps.push(createTraceStep("planner", "Planner v2", "done", `补查计划 ${planner.backfillPlan?.length || 0} 条，决策 ${planner.plannerDecision?.action || "unknown"}`, {
        sourceCoverage: planner.sourceCoverage,
        topicCoverage: planner.topicCoverage,
        backfillPlan: planner.backfillPlan,
        plannerDecision: planner.plannerDecision
      }));
    }

    if (planner?.backfillPlan?.length) {
      startAgentStep(agentState, "backfill", { planCount: planner.backfillPlan.length, plannerDecision: planner.plannerDecision?.action });
      const beforeCount = rawNews.length;
      const backfillResult = await executeBackfillPlan(planner, rawNews).catch((error) => {
        console.error(`[backfillExecutor] skipped: ${error.message}`);
        finishAgentStep(agentState, "backfill", "failed", { error: error.message });
        traceSteps.push(createTraceStep("backfill", "补查执行", "failed", error.message));
        return null;
      });

      if (backfillResult?.newsItems) {
        rawNews = backfillResult.newsItems;
      }
      finishAgentStep(agentState, "backfill", "done", { beforeCount, afterCount: rawNews.length, addedCandidates: rawNews.length - beforeCount });
      traceSteps.push(createTraceStep("backfill", "补查执行", "done", `候选 ${beforeCount} -> ${rawNews.length} 条`, {
        beforeCount,
        afterCount: rawNews.length,
        backfillExecution: planner.backfillExecution,
        unresolvedGaps: planner.unresolvedGaps
      }));
    } else {
      startAgentStep(agentState, "backfill", { planCount: 0 });
      finishAgentStep(agentState, "backfill", "idle", { nextSuggestedAction: "无补查计划，进入可信度判断。" });
      traceSteps.push(createTraceStep("backfill", "补查执行", "idle", "Planner 未产生需要执行的补查计划"));
    }

    if (planner) {
      await updateFinalSourceCoverage(planner, rawNews).catch((error) => {
        console.error(`[planner] final source coverage skipped: ${error.message}`);
      });
    }

    startAgentStep(agentState, "credibility", { inputCount: rawNews.length });
    rawNews = await applyCredibilityAgent(rawNews, { generatedAt, dateParts, slot }).catch((error) => {
      console.error(`[credibility] skipped: ${error.message}`);
      finishAgentStep(agentState, "credibility", "failed", { error: error.message });
      traceSteps.push(createTraceStep("credibility", "Credibility Agent", "failed", error.message));
      return rawNews;
    });
    finishAgentStep(agentState, "credibility", "done", { counts: countCredibility(rawNews), blockedTop3: rawNews.filter((item) => item.canEnterTopObservation === false).length });
    traceSteps.push(createTraceStep("credibility", "Credibility Agent", "done", `完成可信度预判 ${rawNews.length} 条`, countCredibility(rawNews)));

    startAgentStep(agentState, "historyDedup", { inputCount: rawNews.length });
    rawNews = await applyHistoryDeduper(rawNews, { generatedAt, dateParts, slot }).catch((error) => {
      console.error(`[historyDeduper] skipped: ${error.message}`);
      finishAgentStep(agentState, "historyDedup", "failed", { error: error.message });
      traceSteps.push(createTraceStep("historyDedup", "History Deduper", "failed", error.message));
      return rawNews;
    });
    finishAgentStep(agentState, "historyDedup", "done", { counts: countHistory(rawNews) });
    traceSteps.push(createTraceStep("historyDedup", "History Deduper", "done", `完成历史去重 ${rawNews.length} 条`, countHistory(rawNews)));

    startAgentStep(agentState, "qualityGate", { inputCount: rawNews.length });
    rawNews = await applyCandidateQualityGate(rawNews, { generatedAt, dateParts, slot }).catch((error) => {
      console.error(`[candidateQualityGate] skipped: ${error.message}`);
      finishAgentStep(agentState, "qualityGate", "failed", { error: error.message });
      traceSteps.push(createTraceStep("qualityGate", "Candidate Quality Gate", "failed", error.message));
      return rawNews;
    });
    finishAgentStep(agentState, "qualityGate", "done", { counts: countQuality(rawNews) });
    traceSteps.push(createTraceStep("qualityGate", "Candidate Quality Gate", "done", `完成候选质量筛选 ${rawNews.length} 条`, countQuality(rawNews)));

    allCandidatesForReport = rawNews;
    const beforePrefilterCount = rawNews.length;
    startAgentStep(agentState, "localPrefilter", { inputCount: beforePrefilterCount, targetRange: "20-25" });
    rawNews = await applyLocalPrefilter(rawNews, { generatedAt, dateParts, slot });
    finishAgentStep(agentState, "localPrefilter", "done", { beforeCount: beforePrefilterCount, afterCount: rawNews.length });
    traceSteps.push(createTraceStep("localPrefilter", "Local Prefilter", "done", `DeepSeek 排序输入 ${beforePrefilterCount} -> ${rawNews.length} 条`, {
      beforeCount: beforePrefilterCount,
      afterCount: rawNews.length,
      targetRange: "20-25"
    }));

    startAgentStep(agentState, "ranking", { inputCount: rawNews.length });
    startAgentStep(agentState, "analysis", { inputCount: rawNews.length, expectedOutput: "Top3 + watchlist + synthesis" });
    analysis = await analyzeNewsWithModel(rawNews, { generatedAt, dateParts, slot, memoryContext });
    finishAgentStep(agentState, "ranking", "done", { selectedCount: analysis.hotspots?.length || 0, top3: (analysis.hotspots || []).slice(0, 3).map((item) => item.title) });
    finishAgentStep(agentState, "analysis", "done", { selectedCount: analysis.hotspots?.length || 0, top3: (analysis.hotspots || []).slice(0, 3).map((item) => item.title) });
    traceSteps.push(createTraceStep("analysis", "DeepSeek 分层分析", "done", `生成观察 ${analysis.hotspots?.length || 0} 条`, {
      selectedCount: analysis.hotspots?.length || 0,
      top3: (analysis.hotspots || []).slice(0, 3).map((item) => item.title)
    }));

    startAgentStep(agentState, "report", { selectedCount: analysis.hotspots?.length || 0 });
    filePath = await writeMarkdownReport({ analysis, rawNews: allCandidatesForReport, generatedAt, dateParts, slot });
    finishAgentStep(agentState, "report", "done", { filePath });
    traceSteps.push(createTraceStep("report", "报告沉淀", "done", `已生成 ${filePath}`, { filePath }));

    startAgentStep(agentState, "selectionEvaluator", { selectedCount: analysis.hotspots?.length || 0 });
    selectionEvaluation = await evaluateSelection({ analysis, rawNews: allCandidatesForReport, planner, generatedAt, dateParts, slot, reportPath: filePath }).catch((error) => {
      console.error(`[selectionEvaluator] skipped: ${error.message}`);
      finishAgentStep(agentState, "selectionEvaluator", "failed", { error: error.message });
      traceSteps.push(createTraceStep("selectionEvaluator", "Selection Evaluator", "failed", error.message));
      return null;
    });
    if (selectionEvaluation) {
      finishAgentStep(agentState, "selectionEvaluator", "done", { overallScore: selectionEvaluation.overallScore, issues: selectionEvaluation.issues?.length || 0, nextImprovements: selectionEvaluation.nextImprovements });
      traceSteps.push(createTraceStep("selectionEvaluator", "Selection Evaluator", "done", `日报质量评分 ${selectionEvaluation.overallScore}，问题 ${selectionEvaluation.issues?.length || 0} 个`, {
        overallScore: selectionEvaluation.overallScore,
        qualityLevel: selectionEvaluation.qualityLevel,
        issues: selectionEvaluation.issues,
        nextImprovements: selectionEvaluation.nextImprovements
      }));
    }

    startAgentStep(agentState, "push", { filePath });
    pushResult = await pushReportToFeishu({ filePath, analysis });
    finishAgentStep(agentState, "push", pushResult.skipped ? "idle" : "done", pushResult);
    traceSteps.push(createTraceStep("push", "飞书推送", pushResult.skipped ? "idle" : "done", pushResult.skipped ? `跳过：${pushResult.reason}` : `已通过 ${pushResult.channel || "configured channel"} 推送`, pushResult));

    await saveAgentRunTrace({ generatedAt, dateParts, slot, steps: traceSteps, rawNews: allCandidatesForReport, analysis, filePath, agentState: buildAgentStateSnapshot(agentState) });
    logRunResult({ rawNews: allCandidatesForReport, analysis, filePath, pushResult });
    return { rawNews, analysis, hotspots: analysis.hotspots, filePath, pushResult };
  } catch (error) {
    finishAgentStep(agentState, agentState.currentStep || "failure", "failed", { error: error.message });
    traceSteps.push(createTraceStep("failure", "运行失败", "failed", error.message));
    await saveAgentRunTrace({ generatedAt, dateParts, slot, steps: traceSteps, rawNews: allCandidatesForReport.length ? allCandidatesForReport : rawNews, analysis, filePath, error, agentState: buildAgentStateSnapshot(agentState) }).catch((traceError) => {
      console.error(`[agentTrace] failed to save failed run: ${traceError.message}`);
    });
    throw error;
  }
}

function summarizeDiagnostics(diagnostics = {}) {
  return {
    rawSourceCoverage: diagnostics.rawSourceCoverage || null,
    failedSources: (diagnostics.failedSources || []).map((item) => item.sourceName || item.name || item).slice(0, 20),
    skippedSources: (diagnostics.skippedSources || []).map((item) => item.sourceName || item.name || item).slice(0, 20)
  };
}

function countCredibility(items) {
  return items.reduce((acc, item) => {
    const key = item.factCredibility || "unknown";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function countHistory(items) {
  return items.reduce((acc, item) => {
    const key = item.historyStatus || "unknown";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function countQuality(items) {
  return items.reduce((acc, item) => {
    const key = item.candidateQualityLevel || "unknown";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function logRunResult({ rawNews, analysis, filePath, pushResult }) {
  console.log(`[done] fetched ${rawNews.length} news, wrote ${analysis.hotspots.length} AI observations to ${filePath}`);

  if (pushResult.skipped) {
    console.log(`[push] skipped: ${pushResult.reason}`);
  } else {
    console.log(`[push] sent via ${pushResult.channel || "configured channel"}`);
  }
}
