const STEP_CONTRACTS = {
  fetch: {
    name: "信源抓取",
    objective: "从已实现的信息源抓取当天候选新闻，并保留失败源诊断。",
    inputs: ["sources", "timeWindow"],
    outputs: ["rawNews", "fetchDiagnostics"],
    successCriteria: ["候选新闻数量大于 0", "失败源不阻断主流程", "保留 raw/candidate/source 诊断"],
    failureCriteria: ["候选新闻为空", "抓取器异常导致主流程中断"],
    nextOnSuccess: "planner",
    nextOnFailure: "fail_or_low_confidence_report"
  },
  planner: {
    name: "Planner v2",
    objective: "检查信源覆盖与主题覆盖，决定是否需要补查、降级或继续生成。",
    inputs: ["rawNews", "fetchDiagnostics"],
    outputs: ["sourceCoverage", "topicCoverage", "backfillPlan", "plannerDecision"],
    successCriteria: ["输出结构化 backfillPlan", "给出 continue/backfill_required/generate_with_warning/abort_report 决策"],
    failureCriteria: ["无法生成覆盖诊断", "缺口无法解释"],
    nextOnSuccess: "backfill",
    nextOnFailure: "continue_with_warning"
  },
  backfill: {
    name: "补查执行",
    objective: "按 Planner 计划在已有可用工具和信源中补充候选，不硬抓不可用来源。",
    inputs: ["backfillPlan", "rawNews"],
    outputs: ["mergedNews", "backfillExecution", "unresolvedGaps"],
    successCriteria: ["执行 high/medium 补查计划", "补查结果去重后合并", "不可用工具被记录"],
    failureCriteria: ["补查异常中断主流程", "无法解释 unresolved gap"],
    nextOnSuccess: "credibility",
    nextOnFailure: "credibility_with_gap_warning"
  },
  credibility: {
    name: "Credibility Agent",
    objective: "预判每条新闻的事实可信度，阻止低可信新闻进入 Top3。",
    inputs: ["mergedNews"],
    outputs: ["factCredibility", "factStatus", "canEnterTopObservation", "downgradeReason"],
    successCriteria: ["P2/P3/P4 被正确降级", "缺少原始链接的强事实被拦截", "Top3 eligibility 字段明确"],
    failureCriteria: ["低可信新闻未标记", "缺少 downgradeReason"],
    nextOnSuccess: "historyDedup",
    nextOnFailure: "continue_with_manual_review"
  },
  historyDedup: {
    name: "History Deduper",
    objective: "识别近期重复新闻与持续发酵新闻，避免重复置顶。",
    inputs: ["credibleNews", "recentNewsLibrary"],
    outputs: ["historyStatus", "shouldBlockTop3", "historyDedupReason"],
    successCriteria: ["同 URL/相似标题重复新闻被降权", "持续发酵被标记"],
    failureCriteria: ["近期 Top3 重复进入 Top3", "历史库读取失败且无说明"],
    nextOnSuccess: "qualityGate",
    nextOnFailure: "qualityGate_with_history_warning"
  },
  qualityGate: {
    name: "Candidate Quality Gate",
    objective: "从本地规则判断新闻质量、硬新闻程度和普通人学习价值。",
    inputs: ["dedupedNews"],
    outputs: ["candidateQualityScore", "candidateQualityLevel", "newsHardness", "ordinaryLearningValue"],
    successCriteria: ["小工具/软新闻/纯观点被降权", "硬新闻和高学习价值被加权"],
    failureCriteria: ["低质量候选大量进入模型排序"],
    nextOnSuccess: "localPrefilter",
    nextOnFailure: "localPrefilter_with_quality_warning"
  },
  localPrefilter: {
    name: "Local Prefilter",
    objective: "把候选池压缩到适合 DeepSeek 排序的规模。",
    inputs: ["qualityScoredNews"],
    outputs: ["modelRankingInput"],
    successCriteria: ["候选压缩到 20-25 条左右", "保留高质量和主题多样性"],
    failureCriteria: ["输入过长导致模型超时风险", "高质量候选被误删"],
    nextOnSuccess: "ranking",
    nextOnFailure: "ranking_with_timeout_risk"
  },
  ranking: {
    name: "Candidate Ranking",
    objective: "按可信度、行业重要性、学习价值和主题多样性排序候选。",
    inputs: ["modelRankingInput"],
    outputs: ["rankedCandidates"],
    successCriteria: ["Top3 不包含 canEnterTopObservation=false", "Top3 不被单一公司/会议占满", "排序解释可追溯到上游字段"],
    failureCriteria: ["低可信或重复新闻进入 Top3", "模型排序超时"],
    nextOnSuccess: "analysis",
    nextOnFailure: "abort_report"
  },
  analysis: {
    name: "DeepSeek 分层分析",
    objective: "对 Top3 深度分析，对 Top4-10 轻量分析，并生成学习价值和行动建议。",
    inputs: ["rankedCandidates"],
    outputs: ["top3Observations", "watchlist", "synthesis"],
    successCriteria: ["Top3 有行业判断", "普通人启发具体", "行动建议不模板化"],
    failureCriteria: ["模型超时", "生成内容事实不清", "普通人启发空泛"],
    nextOnSuccess: "report",
    nextOnFailure: "abort_report"
  },
  report: {
    name: "报告沉淀",
    objective: "保存 Markdown 和结构化素材库。",
    inputs: ["analysis", "candidates"],
    outputs: ["reports/daily", "data/news-library"],
    successCriteria: ["报告文件生成", "结构化 JSON 保存"],
    failureCriteria: ["报告未保存", "结构化数据缺失"],
    nextOnSuccess: "selectionEvaluator",
    nextOnFailure: "fail"
  },
  selectionEvaluator: {
    name: "Selection Evaluator",
    objective: "复盘本次日报选择质量，并沉淀下次改进经验。",
    inputs: ["analysis", "allCandidates", "planner"],
    outputs: ["qualityScore", "issues", "nextImprovements", "memoryLessons"],
    successCriteria: ["指出 Top3 质量问题", "给出下次可执行改进", "写入经验记忆"],
    failureCriteria: ["复盘缺失", "只给空泛评价"],
    nextOnSuccess: "push",
    nextOnFailure: "push_with_review_missing"
  },
  push: {
    name: "飞书推送",
    objective: "推送 Top3 学习型日报摘要。",
    inputs: ["report", "analysis"],
    outputs: ["pushResult"],
    successCriteria: ["推送成功或明确跳过原因"],
    failureCriteria: ["推送失败且无错误说明"],
    nextOnSuccess: "completed",
    nextOnFailure: "completed_with_push_failure"
  }
};

export function createAgentRunState({ goal, dateParts, slot, generatedAt = new Date() } = {}) {
  return {
    version: "v1",
    goal: goal || "生成可靠的 AI 行业日报，并让 Agent 能规划、执行、评估和复盘。",
    date: dateParts?.date || "",
    batch: slot || "",
    generatedAt: generatedAt.toISOString(),
    currentStep: "initialized",
    status: "running",
    timeline: [],
    decisions: [],
    stepContracts: STEP_CONTRACTS
  };
}

export function startAgentStep(state, key, input = {}) {
  if (!state) return null;
  const contract = STEP_CONTRACTS[key] || { name: key };
  const event = {
    key,
    name: contract.name || key,
    event: "start",
    status: "running",
    at: new Date().toISOString(),
    input,
    contract: compactContract(contract)
  };
  state.currentStep = key;
  state.timeline.push(event);
  return event;
}

export function finishAgentStep(state, key, status, output = {}) {
  if (!state) return null;
  const contract = STEP_CONTRACTS[key] || { name: key };
  const decision = buildStepDecision(key, status, output, contract);
  const event = {
    key,
    name: contract.name || key,
    event: "finish",
    status,
    at: new Date().toISOString(),
    output,
    nextSuggestedAction: decision.nextSuggestedAction,
    decision
  };
  state.currentStep = decision.nextState || key;
  if (status === "failed") state.status = "failed";
  state.timeline.push(event);
  state.decisions.push(decision);
  return event;
}

export function getAgentStepContract(key) {
  return STEP_CONTRACTS[key] || null;
}

export function buildAgentStateSnapshot(state) {
  if (!state) return null;
  return {
    version: state.version,
    goal: state.goal,
    date: state.date,
    batch: state.batch,
    generatedAt: state.generatedAt,
    status: state.status,
    currentStep: state.currentStep,
    timeline: state.timeline,
    decisions: state.decisions
  };
}

function buildStepDecision(key, status, output, contract) {
  const failed = status === "failed";
  const warning = status === "warning" || status === "idle";
  return {
    step: key,
    status,
    nextState: failed ? (contract.nextOnFailure || "failed") : (contract.nextOnSuccess || "next"),
    shouldContinue: !failed,
    shouldRequireHumanReview: failed || warning || Boolean(output?.requiresHumanReview),
    nextSuggestedAction: output?.nextSuggestedAction || (failed
      ? `检查 ${contract.name || key} 的失败原因，再决定是否重试或降级。`
      : warning
        ? `继续下一步，但保留 ${contract.name || key} 的风险提示。`
        : `进入 ${contract.nextOnSuccess || "下一步"}。`)
  };
}

function compactContract(contract) {
  return {
    objective: contract.objective || "",
    successCriteria: contract.successCriteria || [],
    failureCriteria: contract.failureCriteria || [],
    outputs: contract.outputs || []
  };
}
