const state = {
  dashboard: null,
  items: [],
  sourceItems: []
};

const els = {
  currentReport: document.querySelector("#currentReport"),
  updatedAt: document.querySelector("#updatedAt"),
  refreshBtn: document.querySelector("#refreshBtn"),
  reportList: document.querySelector("#reportList"),
  summaryText: document.querySelector("#summaryText"),
  rawNewsCount: document.querySelector("#rawNewsCount"),
  selectedCount: document.querySelector("#selectedCount"),
  top3Count: document.querySelector("#top3Count"),
  watchlistCount: document.querySelector("#watchlistCount"),
  topItems: document.querySelector("#topItems"),
  watchItems: document.querySelector("#watchItems"),
  sourceCoverage: document.querySelector("#sourceCoverage"),
  topicCoverage: document.querySelector("#topicCoverage"),
  backfillPlan: document.querySelector("#backfillPlan"),
  sourceStatusFilters: document.querySelector("#sourceStatusFilters"),
  sourceStatusGroups: document.querySelector("#sourceStatusGroups"),
  backfillExecution: document.querySelector("#backfillExecution"),
  viewSourceRegistry: document.querySelector("#viewSourceRegistry"),
  viewAgentRun: document.querySelector("#viewAgentRun"),
  agentRunTimeline: document.querySelector("#agentRunTimeline"),
  tagDistribution: document.querySelector("#tagDistribution"),
  viewAllSources: document.querySelector("#viewAllSources"),
  detailDialog: document.querySelector("#detailDialog"),
  detailField: document.querySelector("#detailField"),
  detailTitle: document.querySelector("#detailTitle"),
  detailBody: document.querySelector("#detailBody"),
  closeDialog: document.querySelector("#closeDialog"),
  drillDrawer: document.querySelector("#drillDrawer"),
  drillTitle: document.querySelector("#drillTitle"),
  drillBody: document.querySelector("#drillBody"),
  closeDrill: document.querySelector("#closeDrill"),
  drawerBackdrop: document.querySelector("#drawerBackdrop")
};

els.refreshBtn.addEventListener("click", () => loadDashboard());
els.viewAllSources.addEventListener("click", () => openAllSourcesDrilldown());
els.viewSourceRegistry.addEventListener("click", () => openSourceRegistryDrawer());
els.viewAgentRun.addEventListener("click", () => openAgentRunDrawer());
els.closeDialog.addEventListener("click", () => els.detailDialog.close());
els.closeDrill.addEventListener("click", closeDrill);
els.drawerBackdrop.addEventListener("click", closeDrill);

loadDashboard();

async function loadDashboard(reportName = "") {
  const url = reportName ? `/api/dashboard?report=${encodeURIComponent(reportName)}` : "/api/dashboard";
  const response = await fetch(url);
  const data = await response.json();
  state.dashboard = data;
  state.items = data.items || [];
  state.sourceItems = data.sourceItems || state.items;
  render(data);
}

function render(data) {
  const report = data.currentReport || {};
  els.currentReport.textContent = report.name || "暂无报告";
  els.updatedAt.textContent = report.updatedAt ? `更新时间 ${formatTime(report.updatedAt)}` : "更新时间 --";
  els.summaryText.textContent = data.summary || "暂无一句话总览。";

  const stats = data.stats || {};
  els.rawNewsCount.textContent = stats.rawNewsCount || 0;
  els.selectedCount.textContent = stats.selectedCount || 0;
  els.top3Count.textContent = stats.top3Count || 0;
  els.watchlistCount.textContent = stats.watchlistCount || 0;

  renderReports(data.reports || []);
  renderNews();
  renderPlanner(data.planner);
  renderAgentRun(data.agentRun);
  renderSourceObservability(data);
  renderTags(data.tagDistribution || []);
}

function renderReports(reports) {
  const sortedReports = [...reports].sort(compareReportsByDateAndBatch);
  els.reportList.innerHTML = sortedReports.map((report) => `
    <button class="report-item" type="button" data-report="${escapeHtml(report.name)}">
      ${escapeHtml(report.name)}
      <br><span class="muted">${formatTime(report.updatedAt)}</span>
    </button>
  `).join("") || "<p class='muted'>暂无 reports/daily 报告</p>";

  els.reportList.querySelectorAll("button").forEach((button) => {
    button.addEventListener("click", () => loadDashboard(button.dataset.report));
  });
}

function compareReportsByDateAndBatch(a, b) {
  const dateA = getReportDate(a);
  const dateB = getReportDate(b);
  const dateCompare = dateB.localeCompare(dateA);
  if (dateCompare !== 0) {
    return dateCompare;
  }

  return getReportBatchOrder(a) - getReportBatchOrder(b);
}

function getReportDate(report) {
  const nameDate = String(report?.name || report?.file || "").match(/^(\d{4}-\d{2}-\d{2})-/)?.[1];
  return report?.date || nameDate || "";
}

function getReportBatchOrder(report) {
  const name = String(report?.name || report?.file || "");
  if (report?.batchName === "晚报" || report?.batch === "2030" || name.includes("晚报")) {
    return 0;
  }

  if (report?.batchName === "早报" || report?.batch === "0930" || name.includes("早报")) {
    return 1;
  }

  return 2;
}

function renderNews() {
  const top = state.items.filter((item) => item.selectedLevel === "top3").slice(0, 3);
  const watch = state.items.filter((item) => item.selectedLevel !== "top3");
  els.topItems.innerHTML = top.map((item, index) => renderNewsCard(item, index, true)).join("") || "<p class='muted'>暂无 Top 3 深度观察</p>";
  els.watchItems.innerHTML = watch.map((item, index) => renderNewsCard(item, index + 3, false)).join("") || "<p class='muted'>暂无轻量观察</p>";

  document.querySelectorAll("[data-detail-index]").forEach((button) => {
    button.addEventListener("click", () => openDetail(Number(button.dataset.detailIndex)));
  });
}

function renderNewsCard(item, index, isTop) {
  const tags = (item.tags || []).slice(0, isTop ? 5 : 3).map((tag) => `<span class="pill">${escapeHtml(tag)}</span>`).join("");
  const className = isTop ? "news-card top" : "watch-item";
  return `
    <article class="${className}">
      <h3>${index + 1}. ${escapeHtml(item.title || "未命名新闻")}</h3>
      <div class="meta-row">
        <span class="pill accent">${escapeHtml(item.field || "其他")}</span>
        <span class="pill">${escapeHtml(item.factStatus || "事实状态待确认")}</span>
        <span class="pill">${escapeHtml(item.sourcePriority || "unknown")}</span>
      </div>
      <p class="summary">${escapeHtml(item.summary || "暂无摘要。")}</p>
      <div class="tags">${tags}</div>
      <button type="button" data-detail-index="${state.items.indexOf(item)}">查看详情</button>
    </article>
  `;
}

function renderAgentRun(agentRun) {
  const steps = agentRun?.steps || [];
  els.agentRunTimeline.innerHTML = steps.length ? steps.map((step) => `
    <button class="agent-step clickable status-${escapeHtml(step.status || "missing")}" type="button" data-agent-step="${escapeHtml(step.key)}">
      <span class="step-dot"></span>
      <span class="step-main">
        <strong>${escapeHtml(step.name)}</strong>
        <small>${escapeHtml(step.summary || "暂无状态")}</small>
      </span>
      <em>${escapeHtml(step.status || "missing")}</em>
    </button>
  `).join("") : "<p class='muted'>暂无 Agent 运行诊断</p>";

  els.agentRunTimeline.querySelectorAll("[data-agent-step]").forEach((button) => {
    button.addEventListener("click", () => openAgentStepDrawer(button.dataset.agentStep));
  });
}

function openAgentRunDrawer() {
  const agentRun = state.dashboard?.agentRun;
  const steps = agentRun?.steps || [];
  const files = agentRun?.diagnostics || {};
  const body = `
    <section class="agent-run-summary">
      <p>当前报告：${escapeHtml(agentRun?.reportName || "暂无")}</p>
      <p>运行状态：${escapeHtml(agentRun?.status || "unknown")}</p>
      <p>质量分：${escapeHtml(agentRun?.quality?.score ?? "--")} / 100 · ${agentRun?.quality?.publishable ? "可发布" : "需复核"}</p>
      <p>Planner：${escapeHtml(files.plannerFile || "未找到")}</p>
      <p>Credibility：${escapeHtml(files.credibilityFile || "未找到")}</p>
      <p>History Dedup：${escapeHtml(files.historyDedupFile || "未找到")}</p>
      <p>Local Prefilter：${escapeHtml(files.localPrefilterFile || "未找到")}</p>
      <p>Agent Trace：${escapeHtml(files.agentTraceFile || "未找到")}</p>
    </section>
    ${renderReflection(agentRun?.reflection)}
    ${renderStateMachine(agentRun?.stateMachine)}
    ${steps.map(renderAgentStepDetail).join("")}
  `;
  openDrawer("Agent 运行闭环", body || "<p class='empty-state'>暂无 Agent 运行信息</p>");
}

function openAgentStepDrawer(stepKey) {
  const step = (state.dashboard?.agentRun?.steps || []).find((item) => item.key === stepKey);
  if (!step) return;
  openDrawer(`${step.name} · ${step.status}`, renderAgentStepDetail(step));
}

function renderStateMachine(stateMachine) {
  if (!stateMachine) return "";
  const decisions = Array.isArray(stateMachine.decisions) ? stateMachine.decisions : [];
  const timeline = Array.isArray(stateMachine.timeline) ? stateMachine.timeline : [];
  return `
    <section class="agent-run-summary">
      <h3>Agent 状态机</h3>
      <p>当前状态：${escapeHtml(stateMachine.currentStep || "--")}；运行状态：${escapeHtml(stateMachine.status || "--")}</p>
      <strong>最近决策：</strong>
      <ul>${decisions.slice(-6).map((item) => `<li>${escapeHtml(item.step || "")}: ${escapeHtml(item.nextSuggestedAction || item.nextState || "")}</li>`).join("") || "<li>暂无</li>"}</ul>
      <strong>状态事件：</strong>
      <ul>${timeline.slice(-10).map((item) => `<li>${escapeHtml(item.name || item.key || "")}: ${escapeHtml(item.event || "")} / ${escapeHtml(item.status || "")}</li>`).join("") || "<li>暂无</li>"}</ul>
    </section>
  `;
}

function renderReflection(reflection = {}) {
  const lessons = reflection.lessons || [];
  const nextActions = reflection.nextActions || [];
  if (!lessons.length && !nextActions.length) return "";
  return `
    <section class="agent-run-summary">
      <h3>反思记忆</h3>
      <p>完成步骤：${escapeHtml(reflection.completedSteps ?? "--")}；失败步骤：${escapeHtml(reflection.failedSteps ?? "--")}</p>
      <strong>经验：</strong>
      <ul>${lessons.map((item) => `<li>${escapeHtml(item)}</li>`).join("") || "<li>暂无</li>"}</ul>
      <strong>下一步：</strong>
      <ul>${nextActions.map((item) => `<li>${escapeHtml(item)}</li>`).join("") || "<li>暂无</li>"}</ul>
    </section>
  `;
}

function renderAgentStepDetail(step) {
  return `
    <article class="drill-item agent-step-detail">
      <h3>${escapeHtml(step.name || "未知步骤")}</h3>
      <p>${escapeHtml(step.summary || "暂无摘要")}</p>
      <dl>
        <dt>status</dt><dd>${escapeHtml(step.status || "missing")}</dd>
        <dt>key</dt><dd>${escapeHtml(step.key || "")}</dd>
      </dl>
      <pre>${escapeHtml(JSON.stringify(step.detail || {}, null, 2))}</pre>
    </article>
  `;
}

function renderPlanner(planner) {
  const source = planner?.sourceCoverage || {};
  const cells = [
    ["P0", source.p0Official],
    ["P0-social", source.p0Social],
    ["P1", source.p1Authoritative],
    ["P2", source.p2Aihot],
    ["P3", source.p3Domestic],
    ["P4", source.p4Community],
    ["unknown", source.unknown]
  ];
  els.sourceCoverage.innerHTML = cells.map(([label, value]) => `
    <button class="coverage-cell clickable" type="button" data-source-tier="${escapeHtml(label)}">
      <span>${label}</span><strong>${value || 0}</strong>
    </button>
  `).join("");
  els.sourceCoverage.querySelectorAll("[data-source-tier]").forEach((button) => {
    button.addEventListener("click", () => openSourceDrilldown(button.dataset.sourceTier));
  });

  const topics = planner?.topicCoverage || {};
  els.topicCoverage.innerHTML = Object.entries(topics).map(([key, value]) => `
    <button class="topic clickable" type="button" data-topic="${escapeHtml(key)}">
      <span>${escapeHtml(key)}</span>
      <strong class="status-${escapeHtml(value.status || "missing")}">${escapeHtml(value.status || "missing")}</strong>
    </button>
  `).join("") || "<p class='muted'>暂无 Planner 诊断</p>";
  els.topicCoverage.querySelectorAll("[data-topic]").forEach((button) => {
    button.addEventListener("click", () => openTopicDrilldown(button.dataset.topic));
  });

  const plan = planner?.backfillPlan || [];
  els.backfillPlan.innerHTML = plan.length ? plan.slice(0, 5).map((item) => `
    <button class="backfill clickable" type="button" data-gap="${escapeHtml(item.gapType || "gap")}">
      <strong>${escapeHtml(item.priority || "medium")} · ${escapeHtml(item.gapType || "gap")}</strong>
      <p>${escapeHtml(item.reason || "")}</p>
    </button>
  `).join("") : "<p class='muted'>今日暂无必须补查项</p>";
  els.backfillPlan.querySelectorAll("[data-gap]").forEach((button) => {
    button.addEventListener("click", () => openBackfillDrilldown(button.dataset.gap));
  });
}

function renderTags(tags) {
  els.tagDistribution.innerHTML = tags.map((item) => `
    <button class="tag clickable" type="button" data-tag="${escapeHtml(item.tag)}">${escapeHtml(item.tag)} · ${item.count}</button>
  `).join("") || "<p class='muted'>暂无标签</p>";
  els.tagDistribution.querySelectorAll("[data-tag]").forEach((button) => {
    button.addEventListener("click", () => openTagDrilldown(button.dataset.tag));
  });
}

function renderSourceObservability(data) {
  const registry = data.sourceRegistry || [];
  renderSourceFilters(registry);
  renderSourceStatusGroups(registry);
  renderBackfillExecution(data.planner);
}

function renderSourceFilters(registry) {
  const priorities = ["P0", "P1", "P2", "P3", "P4"];
  const statuses = ["implemented", "not_implemented", "fetch_failed", "requires_api", "requires_subscription", "requires_login", "unavailable"];
  const buttons = [
    ...priorities.map((priority) => ({
      label: priority,
      count: registry.filter((source) => source.sourcePriority === priority).length,
      type: "priority",
      value: priority
    })),
    ...statuses.map((status) => ({
      label: status,
      count: registry.filter((source) => source.status === status).length,
      type: "status",
      value: status
    })).filter((item) => item.count > 0)
  ];

  els.sourceStatusFilters.innerHTML = buttons.map((item) => `
    <button class="mini-filter clickable" type="button" data-filter-type="${escapeHtml(item.type)}" data-filter-value="${escapeHtml(item.value)}">
      ${escapeHtml(item.label)} · ${item.count}
    </button>
  `).join("");

  els.sourceStatusFilters.querySelectorAll("[data-filter-type]").forEach((button) => {
    button.addEventListener("click", () => {
      const filtered = registry.filter((source) => {
        if (button.dataset.filterType === "priority") return source.sourcePriority === button.dataset.filterValue;
        return source.status === button.dataset.filterValue;
      });
      openSourceRegistryDrawer(`${button.dataset.filterValue} · ${filtered.length} 个信源`, filtered);
    });
  });
}

function renderSourceStatusGroups(registry) {
  const groups = getSourceStatusGroups(registry);
  els.sourceStatusGroups.innerHTML = groups.map((group) => `
    <button class="status-group clickable" type="button" data-status-group="${escapeHtml(group.key)}">
      <span>${escapeHtml(group.label)}</span>
      <strong>${group.items.length}</strong>
    </button>
  `).join("");

  els.sourceStatusGroups.querySelectorAll("[data-status-group]").forEach((button) => {
    const group = groups.find((item) => item.key === button.dataset.statusGroup);
    button.addEventListener("click", () => openSourceRegistryDrawer(`${group.label} · ${group.items.length} 个信源`, group.items));
  });
}

function getSourceStatusGroups(registry) {
  return [
    {
      key: "success",
      label: "已实现并成功抓取",
      items: registry.filter((source) => source.status === "implemented" && source.candidateItems > 0)
    },
    {
      key: "noCandidate",
      label: "已实现但本次无候选",
      items: registry.filter((source) => source.status === "implemented" && source.candidateItems === 0)
    },
    {
      key: "failed",
      label: "抓取失败",
      items: registry.filter((source) => source.status === "fetch_failed")
    },
    {
      key: "notImplemented",
      label: "已配置但未实现",
      items: registry.filter((source) => source.status === "not_implemented")
    },
    {
      key: "requires",
      label: "需要 API / 订阅 / 登录",
      items: registry.filter((source) => ["requires_api", "requires_subscription", "requires_login"].includes(source.status))
    }
  ];
}

function renderBackfillExecution(planner) {
  const execution = planner?.backfillExecution;
  const unresolved = planner?.unresolvedGaps || [];

  if (!execution && !unresolved.length) {
    els.backfillExecution.innerHTML = "<p class='muted'>暂无补查执行记录。</p>";
    return;
  }

  const unavailable = execution?.unavailableTools || [];
  els.backfillExecution.innerHTML = `
    <div class="execution-summary">
      <span>执行工具：${execution?.executed ?? 0}</span>
      <span>新增候选：${execution?.addedCandidates ?? 0}</span>
      <span>不可用工具：${unavailable.length}</span>
      <span>未解决缺口：${unresolved.length}</span>
    </div>
    ${unavailable.length ? `<button class="execution-button clickable" type="button" data-exec="unavailable">查看不可用工具</button>` : ""}
    ${unresolved.length ? `<button class="execution-button clickable" type="button" data-exec="unresolved">查看未解决缺口</button>` : ""}
  `;

  els.backfillExecution.querySelectorAll("[data-exec]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.exec === "unavailable") {
        openDrawer("不可用补查工具", unavailable.map(renderExecutionItem).join("") || "<p class='empty-state'>暂无不可用工具</p>");
      } else {
        openDrawer("未解决缺口", unresolved.map(renderExecutionItem).join("") || "<p class='empty-state'>暂无未解决缺口</p>");
      }
    });
  });
}

function renderExecutionItem(item) {
  const rows = Object.entries(item || {});
  return `
    <article class="drill-item">
      <dl>${rows.map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(formatValue(value))}</dd>`).join("")}</dl>
    </article>
  `;
}

function openSourceRegistryDrawer(title = "信源状态明细", registry = state.dashboard?.sourceRegistry || []) {
  const groups = groupSourceRegistry(registry);
  const body = groups.map((group) => {
    const list = group.items.length
      ? group.items.map(renderSourceRegistryItem).join("")
      : "<p class='empty-state compact'>暂无对应信源</p>";
    return `
      <section class="source-group">
        <h3>${escapeHtml(group.label)} · ${group.items.length}</h3>
        ${list}
      </section>
    `;
  }).join("");
  openDrawer(title, body || "<p class='empty-state'>暂无信源状态</p>");
}

function groupSourceRegistry(registry) {
  const order = ["P0", "P1", "P2", "P3", "P4"];
  return order.map((priority) => ({
    label: `${priority} 信源`,
    items: registry.filter((source) => source.sourcePriority === priority)
  })).filter((group) => group.items.length);
}

function renderSourceRegistryItem(source) {
  const rows = [
    ["sourceName", source.sourceName],
    ["priority", source.sourcePriority],
    ["sourceType", source.sourceType],
    ["fetchMode", source.fetchMode],
    ["status", source.status],
    ["rawItems", source.rawItems ?? "--"],
    ["candidateItems", source.candidateItems],
    ["reason", source.lastError || source.zeroCandidateReason || source.reason],
    ["topics", (source.topics || []).join(" / ")]
  ];
  const itemList = source.items?.length
    ? `<div class="source-mini-list">${source.items.slice(0, 5).map((item) => `
        <a href="${escapeAttribute(item.url || "#")}" target="_blank" rel="noreferrer">${escapeHtml(item.title || "未命名")}</a>
      `).join("")}</div>`
    : `<p class="muted">${escapeHtml(source.zeroCandidateReason || "暂无可展示明细")}</p>`;

  return `
    <details class="drill-item source-registry-item">
      <summary>
        <h3>${escapeHtml(source.sourceName || "未知信源")}</h3>
        <span>${escapeHtml(source.status || "unknown")}</span>
      </summary>
      <dl>${rows.map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value)}</dd>`).join("")}</dl>
      ${itemList}
      ${source.url ? `<a href="${escapeAttribute(source.url)}" target="_blank" rel="noreferrer">打开信源首页</a>` : ""}
    </details>
  `;
}

function openSourceDrilldown(tier) {
  const items = state.sourceItems.filter((item) => matchesSourceTier(item, tier));
  const expectedCount = getPlannerSourceCount(tier);
  openNewsListDrawer(
    `${getSourceTierLabel(tier)} · ${expectedCount} 条`,
    items,
    `该来源层级暂无对应新闻。`,
    "source",
    { expectedCount }
  );
}

function matchesSourceTier(item, tier) {
  if (tier === "P2") {
    return getSourceName(item) === "AIHOT Virxact Selected" || getPriority(item) === "P2";
  }
  if (tier === "unknown") {
    return !getPriority(item) || getPriority(item) === "unknown";
  }
  return getPriority(item) === tier;
}

function getSourceTierLabel(tier) {
  const labels = {
    P0: "P0 官方源",
    "P0-social": "P0-social 官方社媒",
    P1: "P1 权威媒体",
    P2: "P2 AIHOT 线索",
    P3: "P3 国内媒体",
    P4: "P4 社区/个人/专家博客",
    unknown: "unknown 未识别来源"
  };
  return labels[tier] || tier;
}

function openAllSourcesDrilldown() {
  const groups = getSourceGroups();
  const body = groups.map((group) => {
    const items = state.sourceItems.filter((item) => matchesSourceTier(item, group.key));
    const expectedCount = getPlannerSourceCount(group.key);
    const list = items.length
      ? items.map((item) => renderDrillNewsItem(item, "source")).join("")
      : `<p class="empty-state compact">${expectedCount > 0 ? "Planner 有统计数量，但当前 news-library 未保存该层级候选明细。" : "暂无对应新闻"}</p>`;
    return `
      <section class="source-group">
        <h3>${escapeHtml(group.label)} · ${expectedCount} 条</h3>
        ${renderDetailAvailabilityNote(items.length, expectedCount)}
        ${list}
      </section>
    `;
  }).join("");

  openDrawer("查看全部信源明细", body);
}

function getPlannerSourceCount(tier) {
  const source = state.dashboard?.planner?.sourceCoverage || {};
  const map = {
    P0: source.p0Official,
    "P0-social": source.p0Social,
    P1: source.p1Authoritative,
    P2: source.p2Aihot,
    P3: source.p3Domestic,
    P4: source.p4Community,
    unknown: source.unknown
  };
  return Number(map[tier] || 0);
}

function getSourceGroups() {
  return [
    { key: "P0", label: "P0 官方源" },
    { key: "P0-social", label: "P0-social 官方社媒" },
    { key: "P1", label: "P1 权威媒体" },
    { key: "P2", label: "P2 聚合线索" },
    { key: "P3", label: "P3 国内媒体" },
    { key: "P4", label: "P4 社区/专家/个人来源" },
    { key: "unknown", label: "unknown 未识别来源" }
  ];
}

function openTopicDrilldown(topicKey) {
  const topic = state.dashboard?.planner?.topicCoverage?.[topicKey];
  const items = state.items.filter((item) => matchesTopic(item, topicKey, topic));
  const title = `主题：${topicKey} · ${topic?.status || "missing"} · ${items.length} 条`;
  openNewsListDrawer(title, items, `该主题今日未覆盖，建议后续观察或补查。`, "topic");
}

function matchesTopic(item, topicKey, topic) {
  const text = [
    item.title,
    item.field,
    item.summary,
    getSourceName(item),
    ...(item.tags || [])
  ].join(" ");
  const patterns = getTopicPatterns(topicKey);
  if (patterns.some((pattern) => pattern.test(text))) return true;
  return (topic?.relatedTitles || []).includes(item.title);
}

function getTopicPatterns(topicKey) {
  const map = {
    大模型: [/大模型|模型公司|OpenAI|Anthropic|Claude|GPT|Gemini|DeepSeek|Qwen|通义|Kimi|Moonshot|智谱|Llama/i],
    Agent: [/Agent|智能体|工作流|workflow|automation|自动化|工具调用/i],
    算力: [/算力|芯片|GPU|NVIDIA|英伟达|数据中心|电力|推理成本|CUDA|HBM/i],
    商业化融资: [/商业化|订阅|付费|API|企业采购|融资|并购|估值|收入|pricing|subscription/i],
    政策安全: [/政策|监管|合规|版权|安全|隐私|伦理|对齐|safety|policy|regulation/i],
    AI编程: [/AI编程|编程|代码|开发者|GitHub|Copilot|Claude Code|Cursor|developer|code/i],
    AI办公: [/AI办公|办公|企业服务|SaaS|Microsoft 365|Google Workspace|CRM|客服|销售|协作/i],
    AI硬件: [/AI硬件|端侧|本地推理|AI PC|AI手机|AI眼镜|设备|edge AI|hardware/i],
    多模态: [/多模态|语音|视频|图像|音频|voice|video|image|multimodal|Runway|Suno/i]
  };
  return map[topicKey] || [new RegExp(escapeRegExp(topicKey), "i")];
}

function openBackfillDrilldown(gapType) {
  const plan = state.dashboard?.planner?.backfillPlan || [];
  const item = plan.find((entry) => entry.gapType === gapType);
  if (!item) return;
  openDrawer(`${item.priority || "medium"} · ${item.gapType || "补查计划"}`, renderBackfillDetail(item));
}

function openTagDrilldown(tag) {
  const items = state.items
    .filter((item) => (item.tags || []).includes(tag))
    .sort(compareSelectedLevel);
  openNewsListDrawer(`标签：${tag} · ${items.length} 条`, items, `该标签暂无对应新闻。`, "tag");
}

function compareSelectedLevel(a, b) {
  const order = { top3: 0, watchlist: 1, archived: 2 };
  return (order[a.selectedLevel] ?? 3) - (order[b.selectedLevel] ?? 3);
}

function openNewsListDrawer(title, items, emptyText, mode, options = {}) {
  const expectedCount = options.expectedCount ?? items.length;
  const body = [
    renderDetailAvailabilityNote(items.length, expectedCount),
    items.length
      ? items.map((item) => renderDrillNewsItem(item, mode)).join("")
      : `<p class="empty-state">${escapeHtml(emptyText)}</p>`
  ].join("");
  openDrawer(title, body);
}

function renderDrillNewsItem(item, mode) {
  const fields = mode === "source"
    ? [
      ["sourceName", getSourceName(item)],
      ["originalSource", item.originalSource],
      ["domain", item.originalSourceDomain || item.domain || getDomain(item.url)],
      ["priority", getPriority(item)],
      ["sourceType", item.sourceType || item.originalSourceType],
      ["factStatus", item.factStatus],
      ["canUseAsFact", formatBooleanLike(item.canUseAsFact)],
      ["canEnterTopObservation", formatBooleanLike(item.canEnterTopObservation)],
      ["selectedLevel", item.selectedLevel],
      ["downgradeReason", item.downgradeReason]
    ]
    : [
      ["field", item.field],
      ["sourceName", getSourceName(item)],
      ["factStatus", item.factStatus],
      ["selectedLevel", item.selectedLevel]
    ];
  const tags = (item.tags || []).slice(0, 6).map((tag) => `<span class="pill">${escapeHtml(tag)}</span>`).join("");
  return `
    <details class="drill-item" open>
      <summary>
        <h3>${escapeHtml(item.title || "未命名新闻")}</h3>
        <span>${escapeHtml(item.selectedLevel || "archived")}</span>
      </summary>
      <p>${escapeHtml(item.summary || "暂无摘要。")}</p>
      <dl>${fields.filter(([, value]) => value).map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value)}</dd>`).join("")}</dl>
      <div class="tags">${tags}</div>
      ${item.url ? `<a href="${escapeAttribute(item.url)}" target="_blank" rel="noreferrer">打开来源链接</a>` : ""}
    </details>
  `;
}

function getSourceName(item) {
  return item.sourceName || item.source || "";
}

function getPriority(item) {
  return item.sourcePriority || item.originalSourcePriority || item.priority || "unknown";
}

function renderDetailAvailabilityNote(visibleCount, expectedCount) {
  if (!expectedCount || visibleCount >= expectedCount) return "";
  return `<p class="drawer-note">Planner 统计为 ${expectedCount} 条；当前抽屉可展示 ${visibleCount} 条入选观察明细。候选池完整明细尚未写入 news-library。</p>`;
}

function renderBackfillDetail(item) {
  const rows = [
    ["gapType", item.gapType],
    ["reason", item.reason],
    ["suggestedTools", (item.suggestedTools || []).join(" / ")],
    ["queries", (item.suggestedQueries || item.queries || []).join("；")],
    ["expectedSourcePriority", (item.expectedSourcePriority || item.expectedSources || []).join(" / ")],
    ["action", item.action],
    ["priority", item.priority],
    ["shouldBlockReport", formatBooleanLike(item.shouldBlockReport)]
  ];
  return `
    <article class="drill-item">
      <dl>${rows.map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value || "暂无")}</dd>`).join("")}</dl>
    </article>
  `;
}

function openDrawer(title, body) {
  els.drillTitle.textContent = title;
  els.drillBody.innerHTML = body;
  els.drillDrawer.classList.add("open");
  els.drillDrawer.setAttribute("aria-hidden", "false");
  els.drawerBackdrop.hidden = false;
}

function closeDrill() {
  els.drillDrawer.classList.remove("open");
  els.drillDrawer.setAttribute("aria-hidden", "true");
  els.drawerBackdrop.hidden = true;
}

function openDetail(index) {
  const item = state.items[index];
  if (!item) return;
  els.detailField.textContent = `${item.field || "其他"} · ${item.sourceName || "未知来源"}`;
  els.detailTitle.textContent = item.title || "未命名新闻";
  els.detailBody.innerHTML = [
    block("发生了什么", item.summary),
    block("行业判断", item.industryJudgement),
    block("对我理解 AI 的帮助", item.learningValue),
    block("普通人启发", item.ordinaryPeopleAngle),
    block("我可以怎么做", formatAction(item.actionSuggestion)),
    block("风险和误区", item.risks || item.riskAndMisunderstanding || "暂无额外风险说明。"),
    block("标签", (item.tags || []).join(" / ")),
    block("来源链接", item.url ? `<a href="${escapeAttribute(item.url)}" target="_blank" rel="noreferrer">${escapeHtml(item.url)}</a>` : "暂无链接")
  ].join("");
  els.detailDialog.showModal();
}

function block(title, value) {
  return `<section class="detail-block"><h3>${escapeHtml(title)}</h3><p>${value || "暂无"}</p></section>`;
}

function formatAction(action = {}) {
  return `
    <ul>
      <li>学习：${escapeHtml(action.learning || "暂无")}</li>
      <li>观察：${escapeHtml(action.observe || "暂无")}</li>
      <li>可尝试：${escapeHtml(action.try || "暂无")}</li>
      <li>不必焦虑：${escapeHtml(action.noAnxiety || "暂无")}</li>
    </ul>
  `;
}

function formatTime(value) {
  if (!value) return "--";
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

function formatBooleanLike(value) {
  if (value === true) return "true";
  if (value === false) return "false";
  if (value === "" || value === undefined || value === null) return "";
  return String(value);
}

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replace(/`/g, "&#096;");
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatValue(value) {
  if (Array.isArray(value)) return value.join(" / ");
  if (value && typeof value === "object") return JSON.stringify(value);
  if (value === undefined || value === null || value === "") return "暂无";
  return String(value);
}
