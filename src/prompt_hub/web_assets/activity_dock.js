(() => {
  "use strict";
  if (window.SodaActivity) return;

  const JOB_LABELS = {
    gallery_scan: "同步画廊目录",
    source_sync: "同步提示词资料库",
    local_visual_index: "构建以图搜图索引",
    dataset_scan: "扫描数据集目录",
    dataset_archive_import: "导入数据集压缩包",
    archive_import: "导入数据集压缩包",
    dataset_wd14: "WD14 批量打标",
    dataset_krea2_vlm: "Krea2 VLM 批量标注",
    dataset_krea2_locale: "批量翻译标注",
    studio_caption: "打标器批量标注",
    studio_generate: "创作台生图队列",
    artist_pipeline: "画师采集流水线",
    personal_backup: "个人数据备份",
    comfy_scan: "扫描 ComfyUI 输出",
    tag_completions_download: "下载标签词典",
    optional_model_download: "下载本地模型",
    visual_model_download: "下载视觉检索模型",
  };

  const SYNC_FETCH_RULES = [
    {pattern: /\/api\/local-styles\/sync(?:\?|$)/, title: "同步本地画风预览", detail: "正在扫描并更新本地画风缩略图…"},
    {pattern: /\/api\/import(?:\?|$)/, title: "刷新本地资料索引", detail: "正在重建本地词库检索索引…"},
    {pattern: /\/api\/online-gallery\/save(?:\?|$)/, title: "保存在线图片到本地画廊"},
    {pattern: /\/api\/comfy-results\/import(?:-directory)?(?:\?|$)/, title: "导入 ComfyUI 结果"},
    {pattern: /\/api\/gallery\/import(?:\?|$)/, title: "导入图片到画廊", detail: "正在处理原图与缩略图…"},
    {pattern: /\/api\/gallery\/prune-offline(?:\?|$)/, title: "清理已失联画廊记录", detail: "正在移除已删除原图的缓存记录…"},
    {pattern: /\/api\/workbench\/workspaces\/[^/]+\/import(?:\?|$)/, title: "导入数据集工作区", detail: "正在读取图片与既有标注…"},
    {pattern: /\/api\/oc-manager\/import(?:\?|$)/, title: "导入角色库"},
    {pattern: /\/api\/hybrid-search(?:\/by-source)?(?:\?|$)/, title: "检索本机资料"},
    {pattern: /\/api\/agent\/chats\/[^/]+\/messages(?:\?|$)/, title: "等待 Agent 回复"},
    {pattern: /\/api\/visual-search\/(?:query|by-source)(?:\?|$)/, title: "以图搜图"},
    {pattern: /\/api\/gallery\/assets\/[^/]+\/analyze(?:\?|$)/, title: "分析画廊图片"},
    {pattern: /\/api\/studio\/projects\/[^/]+\/reverse(?:\?|$)/, title: "反推图片"},
    {pattern: /\/api\/studio\/projects\/[^/]+\/annotations\/import(?:\?|$)/, title: "导入标注"},
    {pattern: /\/api\/studio\/projects\/[^/]+\/duplicates(?:\?|$)/, title: "检查重复图片"},
    {pattern: /\/api\/dataset-workspaces\/[^/]+\/bulk-tags\/(?:preview|apply)(?:\?|$)/, title: "批量处理标签"},
    {pattern: /\/api\/dataset-workspaces\/[^/]+\/snapshots\/[^/]+\/rollback(?:\?|$)/, title: "恢复标注快照"},
    {pattern: /\/api\/(?:studio\/projects\/[^/]+\/exports|dataset-workspaces\/[^/]+\/export|lora\/projects\/[^/]+\/freeze)(?:\?|$)/, title: "导出数据集"},
    {pattern: /\/api\/dataset-workspaces\/[^/]+\/exports\/[^/]+\/copy(?:\?|$)/, title: "复制交付版本"},
    {pattern: /\/api\/lora\/projects\/[^/]+\/coverage\/(?:preview|apply)(?:\?|$)/, title: "检查图片覆盖情况"},
  ];

  // Most job submissions use 202. Artist collection and some job controls return 200.
  const JOB_CONTROLS = /\/api\/(?:artist-pipeline|(?:studio\/)?jobs\/[^/]+\/(?:cancel|retry))(?:\?|$)/;

  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const isActiveStatus = s => s === "queued" || s === "running";

  const version = document.currentScript?.dataset.version || "未知";

  // Derive the report from fixed labels and technical markers. A job's raw message
  // can contain arbitrary prompts, paths, request bodies or credentials.
  const reportTitles = new Set([
    ...Object.values(JOB_LABELS), ...SYNC_FETCH_RULES.map(rule => rule.title),
    "同步 LoRA 清单", "同步底模清单", "导入工作流", "取消任务失败", "重试任务失败",
  ]);
  const failureReasons = [
    [/尚未启用|不支持.*清单/, "Worker 未启用对应的清单能力"],
    [/尚未配置.*目录/, "尚未配置模型目录"],
    [/目录均不可用|目录不存在/, "目录不可用"],
    [/等待清单回传超时/, "等待清单回传超时"],
    [/无法连接 ComfyUI|无法访问 ComfyUI/, "无法连接 ComfyUI"],
    [/未返回任务编号/, "同步未返回任务编号"],
    [/心跳|未上线|未连接|离线/, "设备连接或心跳异常"],
    [/API Forma|画布|连线|节点|控件|工作流|SetNode/i, "工作流校验失败"],
    [/out of memory|显存不足/i, "内存或显存不足"],
    [/permission denied|拒绝访问|访问被拒/i, "访问被拒绝"],
    [/timeout|timed out|超时/i, "操作超时"],
    [/network|failed to fetch|网络连接失败/i, "网络连接失败"],
    [/not found|找不到|不存在/i, "找不到文件或资源"],
  ];

  function errorSummary(detail) {
    const value = String(detail || "").slice(0, 4096);
    const codes = value.match(/(?:HTTP(?: 状态码)?[ :]*|请求失败（|請求失敗 )([45]\d\d)\b/i);
    const technical = value.match(/\b(?:WinError \d{1,6}|Errno \d{1,6}|[A-Za-z]{1,36}(?:Error|Exception))\b/);
    const node = value.match(/节点\s*(\d{1,9})\b/);
    const reason = value.match(/控件顺序无法确定|触发词状态不完整|LoRA 参数不完整|控件数据无效|缺少有效的画布尺寸|编号无效|缺少变量名|编号重复|变量名重复|子图定义重复|找不到对应的 SetNode|运行模式不受支持|子图循环引用或嵌套过深|重复连线|连线形成循环|输出无法解析|没有可执行节点|缺少有效的文件名前缀|循环连线|节点、控件或连线不完整|丢失或不匹配|没有输出端口/);
    const parts = [
      codes && "HTTP " + codes[1], technical?.[0], node && "节点 " + node[1],
      reason?.[0] || failureReasons.find(([pattern]) => pattern.test(value))?.[1],
    ].filter(Boolean);
    return parts.join(" · ") || "执行失败，详细内容已省略";
  }

  function exportErrors() {
    const tasks = allTasks().filter(task => task.status === "failed");
    if (!tasks.length) return;
    const now = new Date().toISOString();
    const rows = tasks.slice(0, 100).map(task => {
      const title = reportTitles.has(task.title) ? task.title : "后台任务";
      const source = task.source === "server" ? "服务端" : "工作台";
      return "[" + new Date(task.updatedAt).toISOString() + "] " + source + " / " + title + " · " + errorSummary(task.detail);
    });
    const lines = [
      "Soda Prompt Hub " + version + " · 工作台错误日志", "导出时间 " + now,
      "当前面板最近 " + rows.length + " 条失败记录（UTC），已省略原始请求及私人内容。", "", ...rows, "",
    ];
    const url = URL.createObjectURL(new Blob(["\uFEFF" + lines.join("\r\n")], {type:"text/plain;charset=utf-8"}));
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = "Soda-Prompt-Hub-错误日志-" + now.replace(/[:.]/g, "-") + ".txt";
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  }

  const localTasks = new Map();
  const serverJobs = new Map();
  let expanded = false;
  let pollTimer = null;
  let polling = false;
  let pollAgain = false;
  let hideTimer = null;
  let seq = 0;

  const dock = document.createElement("div");
  dock.id = "sodaActivityDock";
  dock.className = "soda-activity-dock";
  dock.setAttribute("role", "region");
  dock.setAttribute("aria-label", "后台任务进度");
  dock.setAttribute("aria-live", "polite");
  dock.hidden = true;
  dock.innerHTML = `<div class="activity-dock-drawer" id="sodaActivityDrawer" hidden>
      <header class="activity-drawer-head">
        <strong>后台任务与同步进度</strong>
        <div class="activity-drawer-actions">
          <button type="button" id="sodaActivityClear" class="activity-drawer-btn">清空已完成</button>
          <button type="button" id="sodaActivityCollapse" class="activity-drawer-btn" aria-label="收起">▾</button>
        </div>
      </header>
      <div class="activity-drawer-list" id="sodaActivityList"></div>
      <div class="activity-error-export" id="sodaActivityErrors" hidden>
        <span>仅保存到本机 · TXT</span>
        <button type="button" id="sodaActivityExport" class="activity-drawer-btn">导出错误日志</button>
      </div>
    </div>
    <div class="activity-dock-pill" id="sodaActivityPill" role="button" tabindex="0" aria-expanded="false">
      <span class="activity-dock-icon" id="sodaActivityIcon" aria-hidden="true"></span>
      <div class="activity-dock-copy">
        <strong id="sodaActivityTitle"></strong>
        <small id="sodaActivityDetail"></small>
      </div>
      <span class="activity-dock-badge" id="sodaActivityBadge" hidden></span>
      <button type="button" class="activity-dock-toggle" id="sodaActivityToggle" aria-label="展开任务详情">▴</button>
      <button type="button" class="activity-dock-dismiss" id="sodaActivityDismiss" aria-label="关闭提示" hidden>×</button>
      <div class="activity-dock-bar"><span id="sodaActivityBarFill"></span></div>
    </div>`;

  function mountDock() {
    if (!dock.isConnected && document.body) document.body.appendChild(dock);
  }

  function allTasks() {
    const items = [];
    for (const task of localTasks.values()) items.push(task);
    for (const job of serverJobs.values()) {
      const status = job.status === "cancelled" ? "canceled" : job.status;
      const current = Number(job.progress?.current ?? job.progress_current) || 0;
      const total = Number(job.progress?.total ?? job.progress_total) || 0;
      const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((current / total) * 100))) : null;
      let detail = job.message || job.progress?.message || job.progress_message || "";
      if (status === "completed") {
        const res = job.result || {};
        if (job.job_type === "gallery_scan") {
          const added = Number(res.imported ?? res.indexed ?? res.scanned) || 0;
          const pruned = Number(res.pruned_offline) || 0;
          detail = `完成：扫描 ${Number(res.scanned) || 0} 张${added ? `，新增 ${added} 张` : ""}${pruned ? `，清理 ${pruned} 张已删幽灵图` : ""}`;
        } else {
          detail = detail || "已完成";
        }
      } else if (status === "failed") {
        detail = job.error || detail || "执行失败";
      } else if (status === "canceled") {
        detail = "已暂停 / 取消";
      } else if (total > 0) {
        detail = `${detail ? detail + " · " : ""}${current} / ${total} (${pct}%)`;
      } else {
        detail = detail || (status === "queued" ? "排队等待开始…" : "正在处理中…");
      }
      items.push({
        id: "job:" + job.job_id,
        jobId: job.job_id,
        source: "server",
        title: JOB_LABELS[job.job_type] || (job.job_type?.startsWith("optional_model_") ? JOB_LABELS.optional_model_download : job.job_type) || "后台任务",
        detail,
        status,
        percent: status === "completed" ? 100 : pct,
        updatedAt: Date.parse(job.updated_at || job.finished_at || job.created_at || "") || Date.now(),
      });
    }
    items.sort((a, b) => {
      const aActive = isActiveStatus(a.status) ? 0 : 1;
      const bActive = isActiveStatus(b.status) ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
    return items;
  }

  function clearHideTimer() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  }

  function scheduleAutoHide() {
    clearHideTimer();
    const tasks = allTasks();
    const hasActive = tasks.some(t => isActiveStatus(t.status));
    const hasError = tasks.some(t => t.status === "failed");
    if (hasActive || hasError || expanded || !tasks.length) return;
    hideTimer = setTimeout(() => {
      if (expanded) return;
      if (allTasks().some(t => isActiveStatus(t.status) || t.status === "failed")) return;
      clearCompleted();
    }, 4800);
  }

  function clearCompleted() {
    for (const [id, task] of localTasks.entries()) {
      if (!isActiveStatus(task.status)) localTasks.delete(id);
    }
    for (const [id, job] of serverJobs.entries()) {
      if (!isActiveStatus(job.status)) {
        serverJobs.delete(id);
      }
    }
    render();
  }

  function render() {
    mountDock();
    const tasks = allTasks();
    if (!tasks.length) {
      dock.hidden = true;
      expanded = false;
      clearHideTimer();
      return;
    }
    dock.hidden = false;
    const active = tasks.filter(t => isActiveStatus(t.status));
    const primary = active[0] || tasks.find(t => t.status === "failed") || tasks[0];
    const hasActive = active.length > 0;
    const overallState = hasActive ? "running" : primary.status === "failed" ? "failed" : "completed";
    dock.dataset.state = overallState;

    const icon = dock.querySelector("#sodaActivityIcon");
    icon.textContent = overallState === "running" ? "" : overallState === "failed" ? "!" : "✓";
    dock.querySelector("#sodaActivityTitle").textContent = primary.title;
    dock.querySelector("#sodaActivityDetail").textContent = primary.detail;

    const badge = dock.querySelector("#sodaActivityBadge");
    if (active.length > 1) {
      badge.hidden = false;
      badge.textContent = `${active.length} 项进行中`;
    } else if (!hasActive && tasks.length > 1) {
      badge.hidden = false;
      badge.textContent = `${tasks.length} 项`;
    } else {
      badge.hidden = true;
    }

    const dismiss = dock.querySelector("#sodaActivityDismiss");
    dismiss.hidden = hasActive;

    const barFill = dock.querySelector("#sodaActivityBarFill");
    const indeterminate = hasActive && primary.percent == null;
    barFill.classList.toggle("is-indeterminate", indeterminate);
    barFill.style.width = indeterminate ? "42%" : `${Math.max(0, Math.min(100, Number(primary.percent ?? 100)))}%`;

    const drawer = dock.querySelector("#sodaActivityDrawer");
    drawer.hidden = !expanded;
    dock.querySelector("#sodaActivityPill").setAttribute("aria-expanded", String(expanded));
    dock.querySelector("#sodaActivityToggle").textContent = expanded ? "▾" : "▴";

    if (expanded) {
      dock.querySelector("#sodaActivityErrors").hidden = !tasks.some(task => task.status === "failed");
      dock.querySelector("#sodaActivityList").innerHTML = tasks.map(task => {
        const running = isActiveStatus(task.status);
        const indet = running && task.percent == null;
        const pct = indet ? 42 : Math.max(0, Math.min(100, Number(task.percent ?? 100)));
        const tag = running ? (task.percent != null ? `${task.percent}%` : "进行中") : task.status === "failed" ? "失败" : task.status === "canceled" ? "已取消" : "完成";
        const cancelBtn = running && task.source === "server"
          ? `<button type="button" class="activity-item-cancel" data-activity-cancel="${esc(task.jobId)}">取消</button>`
          : (!running && (task.status === "canceled" || task.status === "failed") && task.source === "server"
            ? `<button type="button" class="activity-item-cancel" data-activity-retry="${esc(task.jobId)}">重试</button>`
            : "");
        return `<article class="activity-item is-${esc(task.status)}">
          <div class="activity-item-head">
            <strong>${esc(task.title)}</strong>
            <span class="activity-item-tag">${esc(tag)}</span>
            ${cancelBtn}
          </div>
          <p>${esc(task.detail)}</p>
          <div class="activity-item-bar"><span class="${indet ? "is-indeterminate" : ""}" style="width:${pct}%"></span></div>
        </article>`;
      }).join("");
    }
    scheduleAutoHide();
  }

  function trackSubmission(payload) {
    const job = payload?.job || payload;
    if (job?.job_id && job.status) serverJobs.set(job.job_id, job);
    for (const job_id of payload?.job_ids || []) {
      serverJobs.set(job_id, {job_id, job_type:"studio_generate", status:"queued"});
    }
    render();
    kickPoll();
  }

  async function pollServerJobs() {
    clearTimeout(pollTimer);
    pollTimer = null;
    if (polling) { pollAgain = true; return; }
    polling = true;
    let retry = false;
    const tracked = new Map(serverJobs);
    const options = typeof window.AbortSignal?.timeout === "function" ? {signal:window.AbortSignal.timeout(15000)} : {};
    try {
      const response = await nativeFetch("/api/jobs?limit=100", options);
      if (!response.ok) throw Error();
      const jobs = await response.json();
      if (!Array.isArray(jobs)) throw Error();
      // The list is ordered by creation time. Older running/retried jobs may fall off it.
      const ids = new Set(jobs.map(job => job.job_id));
      for (const [id, previous] of tracked) {
        if (ids.has(id) || !isActiveStatus(previous.status) || serverJobs.get(id) !== previous) continue;
        const detail = await nativeFetch("/api/jobs/" + encodeURIComponent(id), options);
        if (serverJobs.get(id) !== previous) continue;
        if (detail.status === 404) serverJobs.delete(id);
        else if (detail.ok) jobs.push(await detail.json());
        else retry = true;
      }
      for (const job of jobs) {
        if (!job?.job_id || tracked.get(job.job_id) !== serverJobs.get(job.job_id)) continue;
        if (isActiveStatus(job.status) || serverJobs.has(job.job_id)) {
          serverJobs.set(job.job_id, job);
        }
      }
      render();
    } catch {
      retry = true;
    } finally {
      polling = false;
      if (pollAgain) kickPoll(100);
      else if (!pollTimer && (retry || [...serverJobs.values()].some(job => isActiveStatus(job.status)))) {
        kickPoll(retry ? 4000 : 1200);
      }
      pollAgain = false;
    }
  }

  function kickPoll(delay = 250) {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(pollServerJobs, delay);
  }

  function start(options = {}) {
    const id = "local:" + (++seq);
    const task = {
      id,
      source: "local",
      title: options.title || "正在处理…",
      detail: options.detail || "请稍候…",
      status: "running",
      percent: options.percent ?? null,
      updatedAt: Date.now(),
    };
    localTasks.set(id, task);
    clearHideTimer();
    render();
    return {
      id,
      update(patch = {}) {
        Object.assign(task, patch, {updatedAt: Date.now()});
        render();
      },
      done(detail = "已完成") {
        task.status = "completed";
        task.percent = 100;
        task.detail = detail;
        task.updatedAt = Date.now();
        render();
      },
      fail(detail = "操作失败") {
        task.status = "failed";
        task.percent = 100;
        task.detail = detail;
        task.updatedAt = Date.now();
        render();
      },
    };
  }

  const nativeFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    let url = typeof input === "string" ? input : (input?.url || input?.href || "");
    if (!url.startsWith("/api/")) {
      try {
        const target = new URL(url, window.location.href);
        if (target.origin !== window.location.origin) return nativeFetch(input, init);
        url = target.pathname + target.search;
      } catch { return nativeFetch(input, init); }
    }
    const method = String((init && init.method) || (typeof input === "object" && input && input.method) || "GET").toUpperCase();
    const syncRule = method === "POST" ? SYNC_FETCH_RULES.find(r => r.pattern.test(url)) : null;
    const handle = syncRule ? start({title: syncRule.title, detail: syncRule.detail}) : null;
    const promise = nativeFetch(input, init);
    if (handle) {
      promise.then(
        res => {
          if (res.ok) handle.done("已完成");
          else handle.fail(`请求失败（${res.status}）`);
        },
        err => handle.fail(err?.message || "网络连接失败")
      );
    }
    if (method === "POST" && url.startsWith("/api/")) {
      promise.then(res => {
        if (!res.ok || (res.status !== 202 && !JOB_CONTROLS.test(url))) return;
        return res.clone().json().then(trackSubmission);
      }).catch(() => kickPoll());
    }
    return promise;
  };

  dock.addEventListener("click", async event => {
    const button = event.target.closest("[data-activity-cancel],[data-activity-retry]");
    if (button) {
      event.stopPropagation();
      button.disabled = true;
      const id = button.dataset.activityCancel || button.dataset.activityRetry;
      const op = button.dataset.activityCancel ? "cancel" : "retry";
      try {
        const response = await nativeFetch("/api/jobs/" + encodeURIComponent(id) + "/" + op, {method:"POST"});
        if (!response.ok) throw Error("请求失败（" + response.status + "）");
        trackSubmission(await response.json());
      } catch (error) {
        button.disabled = false;
        start({title:op === "cancel" ? "取消任务失败" : "重试任务失败"}).fail(error.message);
        kickPoll();
      }
      return;
    }
    if (event.target.closest("#sodaActivityExport")) {
      exportErrors();
      return;
    }
    if (event.target.closest("#sodaActivityClear")) {
      clearCompleted();
      return;
    }
    if (event.target.closest("#sodaActivityDismiss")) {
      event.stopPropagation();
      expanded = false;
      clearCompleted();
      return;
    }
    if (event.target.closest("#sodaActivityCollapse") || event.target.closest("#sodaActivityPill")) {
      expanded = !expanded;
      render();
    }
  });
  dock.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ") && event.target.id === "sodaActivityPill") {
      event.preventDefault();
      expanded = !expanded;
      render();
    }
  });

  window.SodaActivity = {
    start,
    poll: () => kickPoll(100),
    clearCompleted,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => { mountDock(); kickPoll(400); });
  } else {
    mountDock();
    kickPoll(400);
  }
})();
