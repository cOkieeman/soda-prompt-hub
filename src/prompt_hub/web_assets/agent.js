(() => {
  "use strict";
  const $=selector=>document.querySelector(selector);
  const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const host=$("#workbenchAgentHost");
  host.innerHTML = `<div class="agent-layout">
    <aside class="agent-sidebar">
      <header class="workbench-heading"><h2>對話</h2><button type="button" id="agentNewChat">新對話</button></header>
      <div id="agentChats"></div>
      <details open>
        <summary>預設與插件</summary>
        <div id="agentPackages"></div>
        <label class="studio-upload-button">安裝預設／Skill<input type="file" id="agentPackageFile" accept=".zip,.md,.txt,.json,.js,.mjs"></label>
        <details>
          <summary>推薦預設</summary>
          <div id="agentCatalog"></div>
        </details>
        <div id="agentPluginStates"></div>
        <p class="agent-help">勾選預設後，Agent 可讀取指南並調用附帶工具。</p>
      </details>
    </aside>
    <section class="agent-conversation">
      <div class="agent-controls">
        <label class="agent-model-picker"><span class="agent-control-label">聊天模型</span><select id="agentModel"></select></label>
        <label><span class="agent-control-label">生圖工具</span><select id="agentImageProvider"></select></label>
        <button type="button" id="agentHeaderConnect" class="agent-connect-inline">管理連線</button>
        <button type="button" id="agentConnections">管理連線</button>
      </div>
      <div id="agentMessages" class="agent-messages" aria-live="polite"></div>
      <div id="agentNoModelBanner" class="agent-setup-banner" hidden>
        <div class="agent-setup-copy">
          <strong>尚未接入聊天模型</strong>
          <span>先連接一個本地或線上模型，即可開始對話、反推或整理提示詞。</span>
        </div>
        <button type="button" id="agentBannerConnect" class="studio-primary">配置模型連線</button>
      </div>
      <form id="agentComposer" class="agent-composer-card">
        <label class="sr-only" for="agentInput">訊息</label>
        <div id="agentStudioTip" class="agent-help" hidden>
          <strong>零腦力模式</strong>
          <span>說「畫個夏天」或只發一張圖。收到三個光色和鏡頭方案後，回「2，Anima」就能取得分欄提示詞。</span>
        </div>
        <div id="agentAttachments" class="agent-attachments workbench-actions"></div>
        <textarea id="agentInput" rows="3" placeholder="描述想要的畫面，或加入圖片反推提示詞。"></textarea>
        <div class="agent-composer-bar workbench-actions">
          <label class="studio-upload-button agent-attach-btn"><svg class="agent-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg><span>加入圖片</span><input type="file" id="agentAttachmentFile" accept="image/png,image/jpeg,image/webp"></label>
          <span class="agent-composer-hint">Enter 發送 · Shift+Enter 換行</span>
          <button type="button" id="agentRetry" hidden>重試上一則</button>
          <button type="submit" id="agentSend" class="studio-primary">發送</button>
        </div>
      </form>
      <p id="agentStatus" role="status"></p>
    </section>
  </div>`;
  const state={bootstrap:null,bootstrapPromise:null,chat:null,busy:false,loading:false,uploading:new Map(),run:0,edits:0,assets:[],polls:new Map()};
  async function api(path,body,method="POST",raw=false){const response=await fetch(path,{method:body===undefined?"GET":method,headers:raw?{"Content-Type":"application/octet-stream"}:{"Content-Type":"application/json"},body:body===undefined?undefined:raw?body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw Error(typeof data.detail==="string"?data.detail:"請求失敗");return data;}
  function status(value){$("#agentStatus").textContent=value;}
  function draftKey(chatId = state.chat?.id){return "soda-agent-input-"+(chatId||"new");}
  const t = value => window.promptHubI18n?.t(value) || value;
  const starters = {
    ideas: "請給我三個畫面、光色與機位都不同的方案，讓我選一個。",
    lighting: "請保留主體和畫風，給我三種光色方案。",
    camera: "請保留主體和畫風，給我三個不同的機位和構圖方案。",
  };
  function emptyChat() {
    return `<div class="agent-empty">
      <div class="agent-empty-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l2.2 6.2L20.5 12l-6.3 2.8L12 21l-2.2-6.2L3.5 12l6.3-2.8L12 3z"/></svg></div>
      <h2>從一句想法開始</h2>
      <p>寫提示詞、看圖反推，或調用生圖工具。</p>
      <div class="agent-starters">
        <button type="button" data-agent-starter="ideas"><strong>給我三個方案</strong><small>探索不同光色與鏡頭</small></button>
        <button type="button" data-agent-starter="lighting"><strong>調整光色</strong><small>保留主體，試三種氛圍</small></button>
        <button type="button" data-agent-starter="camera"><strong>換個機位</strong><small>嘗試不同景別與構圖</small></button>
        <button type="button" data-agent-starter="image"><strong>從圖片反推</strong><small>上傳參考圖解析提示詞</small></button>
      </div>
    </div>`;
  }
  async function draftRecipe(text) {
    const input = $("#agentInput");
    const draft = input.value;
    const value = draft + (draft && !draft.endsWith("\n") ? "\n" : "") + text;
    let error = "";
    if (state.loading || !state.chat || host.hidden) error = "請等待對話載入完畢再試。";
    else if (typeof text !== "string" || !text.trim()) error = "沒有可加入的文字。";
    else if (value.length > 32000) error = "草稿不能超過 32000 字。";
    if (error) {
      status(t(error));
      throw Error(t(error));
    }
    input.value = value;
    input.dispatchEvent(new Event("input", {bubbles:true}));
    input.focus();
    input.setSelectionRange(value.length, value.length);
    status(t($("#agentModel").value ? "已加入草稿，確認後再發送。" : "請先接入聊天模型"));
    return true;
  }
  // Only a standalone label followed by a closed code fence can replace a field.
  // Do not include advice or interpret headings inside an example as new slots.
  function promptHeading(line) {
    if (line.length > 100) return null;
    const label = line.replace(/^(?:\d+[.、)]|[-+])\s*/, "").replace(/[\s#*`_「」【】\[\]:：]/g, "").toLowerCase();
    const character = /^character(-?\d+)$/.exec(label);
    if (character) return ["novelai", Number(character[1]), "Character " + character[1]];
    switch (label) {
      case "baseprompt": return ["novelai", "body", "Base Prompt"];
      case "uc": return ["novelai", "negative", "UC"];
      case "主题与风格": case "主題與風格": return ["comfyui", "prefix", "主題與風格"];
      case "正文": return ["comfyui", "body", "正文"];
      case "负面词": case "負面詞": return ["comfyui", "negative", "負面詞"];
      case "后缀与署名": case "後綴與署名":
      case "后缀与签名": case "後綴與簽名": return ["comfyui", "suffix", "後綴與簽名"];
      default: return null;
    }
  }
  function promptGroups(content, blocks) {
    const groups = {};
    const unchanged = /^(?:沿用当前设置|沿用目前設定|沿用當前設定)[。.]?$/;
    let heading, fence, lines, start;
    for (const [index, raw] of String(content ?? "").split(/\r?\n/).entries()) {
      const line = raw.trim();
      if (!fence) {
        if (!line) continue;
        fence = /^(`{3,}|~{3,})/.exec(line)?.[1];
        if (fence) {
          lines = [];
        } else {
          if (heading && !unchanged.test(line)) groups[heading[0]].invalid = true;
          heading = promptHeading(line);
          start = index;
          if (heading) groups[heading[0]] ||= {fields: {}, characters: new Map(), labels: []};
        }
        continue;
      }
      if (!line.startsWith(fence) || line.replaceAll(fence[0], "")) {
        lines.push(raw);
        continue;
      }
      fence = null;
      if (!heading) continue;
      const [engine, key, label] = heading;
      heading = null;
      const group = groups[engine];
      const value = lines.join("\n").trim();
      if (!value || unchanged.test(value)) continue;
      if (typeof key === "number") {
        if (key < 1 || key > 6 || group.characters.has(key)) group.invalid = true;
        group.characters.set(key, value);
      } else {
        if (Object.hasOwn(group.fields, key)) group.invalid = true;
        group.fields[key] = value;
      }
      group.labels.push(label);
      blocks?.push({engine, label, value, start, end:index});
    }
    if (heading) groups[heading[0]].invalid = true;
    for (const group of Object.values(groups)) {
      const gap = [...group.characters.keys()].some(number => number > group.characters.size);
      if (!group.labels.length || gap) group.invalid = true;
    }
    return groups;
  }
  function formattedReply(content, groups, blocks) {
    if (!blocks.length || Object.values(groups).some(group => group.invalid)) return esc(content);
    const lines = content.split(/\r?\n/);
    const parts = [];
    let next = 0;
    for (const block of blocks) {
      const note = lines.slice(next, block.start).join("\n").trim();
      if (note) parts.push(esc(note));
      const engine = block.engine === "novelai" ? "NovelAI" : "ComfyUI";
      const label = window.promptHubI18n?.t(block.label) || block.label;
      parts.push('<section class="agent-prompt-slot"><strong>' + engine + ' · ' + esc(label)
        + '</strong><pre>' + esc(block.value) + '</pre></section>');
      next = block.end + 1;
    }
    const remaining = lines.slice(next).join("\n").trim();
    if (remaining) parts.push(esc(remaining));
    return parts.join("");
  }
  function promptActions(groups, index) {
    const structured = Object.keys(groups).length > 0;
    return (structured ? Object.keys(groups) : ["novelai", "comfyui"]).map(engine => {
      const group = groups[engine];
      if (group?.invalid) return '<small class="agent-help">分欄不完整或重複。請讓 Agent 每個欄位只給一個完整程式碼區塊，角色從 1 到 6 連續編號。</small>';
      const button = '<button type="button" data-agent-apply="' + index + '" data-agent-engine="' + engine
        + '">' + (engine === "novelai" ? "套用至 NovelAI" : "套用至 ComfyUI") + '</button>';
      if (!group) return button;
      const labels = group.labels.map(label => '<span>' + esc(label) + '</span>').join(' · ');
      const uc = engine === "novelai" && group.fields.negative ? '<span>同時關閉原 UC 預設。</span>' : '';
      const compare = '<button type="button" data-agent-review data-agent-apply="' + index
        + '" data-agent-engine="' + engine + '">對照</button>';
      return '<div class="agent-apply-group">' + button + compare + '<small class="agent-help"><span>只替換列出的欄位</span> · '
        + labels + ' ' + uc + '</small></div>';
    }).join("");
  }
  function promptUpdates(recipe, group) {
    if (!group.characters.size) return group.fields;
    const characters = [...(recipe.characters || [])];
    for (const [number, prompt] of group.characters) {
      const previous = characters[number - 1] || {
        id: crypto.randomUUID(), name: "Character " + number, negative: "", enabled: true, x: .5, y: .5,
      };
      characters[number - 1] = {...previous, prompt};
    }
    return {...group.fields, characters};
  }
  async function applyMessage(content, engine, review = false) {
    const groups = promptGroups(content);
    if (!Object.keys(groups).length) {
      await window.SodaWorkbench.applySlots({body:content}, {engine});
      return;
    }
    const group = groups[engine];
    if (!group || group.invalid) return;
    await window.SodaWorkbench.applyPromptFields(engine, recipe => promptUpdates(recipe, group), {
      review,
      notice: "已套用 Agent 分欄，其他提示詞欄位保持不變。",
    });
  }
  function renderProposal(proposal, messageIndex, proposalIndex) {
    const key = messageIndex + ":" + proposalIndex;
    const queued = proposal.job_ids?.length > 0;
    return '<section class="agent-image-proposal"><pre data-i18n-ignore>' + esc(proposal.prompt)
      + '</pre><button type="button" data-agent-generate="' + key + '"' + (queued ? ' disabled' : '') + '>'
      + (queued ? '已加入生成佇列' : '執行生圖') + '</button><div class="agent-job-progress" data-agent-job="' + key + '"'
      + (queued ? '' : ' hidden') + '><progress max="100" aria-label="生成進度"></progress>'
      + '<span class="agent-job-progress-message"></span></div></section>';
  }
  // Use a specific heading and ordered list. Ordinary numbered replies stay plain text.
  function sceneIdeas(content) {
    const lines = String(content ?? "").trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (!/^###\s+[画畫]面提案$/.test(lines[0]) || ![4,5].includes(lines.length)) return null;
    if (lines[4] && (!/[？?]$/.test(lines[4]) || /^\d+[.、)]/.test(lines[4]))) return null;
    const choices = [];
    for (let i=1; i<=3; i++) {
      const match = /^([123])[.、)]\s*(.+)$/.exec(lines[i]);
      if (!match || Number(match[1]) !== i) return null;
      choices.push(match[2]);
    }
    return {choices, question:lines[4]};
  }
  function renderIdeas(ideas, index) {
    const cards = ideas.choices.map((text, i) => `<button type="button" data-agent-idea="${index}:${i+1}"
      aria-controls="agentInput"><strong>${i+1}</strong><span data-i18n-ignore>${esc(text)}</span></button>`).join("");
    return '<div class="agent-ideas"><p class="agent-help">點選方案填入草稿，確認後再發送。</p>' + cards
      + (ideas.question ? '<p data-i18n-ignore>' + esc(ideas.question) + '</p>' : '') + '</div>';
  }
  function renderMessage(message, index) {
    const blocks = [];
    const ideas = message.role === "assistant" && sceneIdeas(message.content);
    const groups = message.role === "assistant" && !ideas ? promptGroups(message.content, blocks) : {};
    const actionButtons = message.role === "assistant"
      ? '<div class="workbench-actions">' + (ideas ? "" : promptActions(groups, index))
        + '<button type="button" data-agent-copy="' + index + '">複製</button>'
        + '<button type="button" data-agent-save="' + index
        + '">保存至詞庫</button></div>'
      : "";
    const attachments = (message.assets || []).map(id => '<img class="agent-attachment-preview" src="/api/gallery/assets/'
      + esc(id) + '/media/thumbnail" alt="">').join("");
    const tools = message.tools?.length
      ? '<details><summary>' + (window.t?.("工具執行記錄") || "工具執行記錄") + ' (' + message.tools.length
        + ')</summary><pre data-agent-tool-result data-i18n-ignore>'
        + esc(message.tools.map(tool => tool.name + '\n' + JSON.stringify(tool.result, null, 2)).join('\n\n'))
        + '</pre></details>'
      : "";
    const proposals = (message.proposals || []).map((proposal, proposalIndex) =>
      renderProposal(proposal, index, proposalIndex)).join("");
    const body = ideas ? renderIdeas(ideas, index) : '<div class="agent-message-text" data-i18n-ignore>'
      + formattedReply(message.content, groups, blocks) + '</div>';
    return '<article class="agent-message agent-message-' + message.role + '"><strong>'
      + (message.role === "user" ? "你" : "Agent") + '</strong>' + body
      + attachments + actionButtons + tools + proposals + '</article>';
  }
  function syncComposerState() {
    const model = $("#agentModel")?.value || "";
    const hasModel = Boolean(model);
    const hasText = Boolean($("#agentInput")?.value?.trim());
    const canSendContent = hasText || (state.assets.length > 0 && studioSelected());
    const banner = $("#agentNoModelBanner");
    if (banner) banner.hidden = hasModel || !state.bootstrap;
    const headerConnect = $("#agentHeaderConnect");
    if (headerConnect) headerConnect.dataset.needsSetup = String(!hasModel && Boolean(state.bootstrap));
    const sendBtn = $("#agentSend");
    if (sendBtn) {
      sendBtn.disabled = state.busy || state.loading || state.uploading.has(state.chat?.id) || !hasModel || !canSendContent;
      sendBtn.title = !hasModel ? t("請先接入聊天模型") : "";
    }
  }
  function render(){
    const messages = state.chat?.messages || [];
    const container = $("#agentMessages");
    const thinking = state.busy ? '<div class="agent-thinking" role="status"><span></span><span></span><span></span><small>' + esc(t("正在思考回覆…")) + '</small></div>' : '';
    container.innerHTML = (messages.length
      ? messages.map(renderMessage).join("")
      : emptyChat()) + thinking;
    if (messages.length || state.busy) {
      requestAnimationFrame(() => { container.scrollTop = container.scrollHeight; });
    }
    $("#agentPluginStates").innerHTML = (state.chat?.plugin_states || []).map(plugin =>
      '<details class="agent-plugin-state"><summary data-i18n-ignore>' + esc(plugin.title) + '</summary><pre data-i18n-ignore>'
      + esc(JSON.stringify(plugin.projections || {error: plugin.error}, null, 2)) + '</pre></details>').join("");
    $("#agentRetry").hidden=!state.chat?.error;
    renderClients();
    $("#agentInput").disabled=state.loading;
    $("#agentAttachmentFile").disabled=state.loading || !state.chat;
    $("#agentNewChat").disabled=state.busy||state.loading;
    syncComposerState();
    (state.chat?.messages||[]).forEach((message,index)=>(message.proposals||[]).forEach((proposal,p)=>{if(proposal.job_ids?.length)pollJob(proposal.job_ids[0],index+":"+p);}));
    $("#agentChats").innerHTML=(state.bootstrap?.chats||[]).map(chat=>'<button type="button" data-agent-chat="'+esc(chat.id)+'" aria-pressed="'+(chat.id===state.chat?.id)+'" data-i18n-ignore>'+esc(chat.title==='新對話'?(window.t?.('新對話')||chat.title):chat.title)+'</button>').join("");
  }
  function activePackages() {
    return [...$("#agentPackages").querySelectorAll("input:checked")].map(input => input.value);
  }
  function studioSelected() {
    return Boolean($("#agentPackages").querySelector("[data-prompt-studio]:checked"));
  }
  function renderClients() {
    $("#agentStudioTip").hidden = !studioSelected();
    window.SodaAgentClients?.render({
      packages: state.bootstrap?.packages || [], selected: activePackages(),
      projections: state.chat?.plugin_states || [], pending: state.busy, sessionId: state.chat?.id,
    });
  }
  $("#agentPackages").addEventListener("change", event => {
    if (event.target.checked && event.target.hasAttribute("data-prompt-studio")) {
      $("#agentPackages").querySelectorAll("[data-prompt-studio]").forEach(input => {
        input.checked = input === event.target;
      });
    }
    if (state.chat) state.chat.packages = activePackages();
    renderClients();
    syncComposerState();
  });
  async function openChat(id) {
    if (state.busy) return;
    if (state.chat?.id === id && !state.loading) return;
    const run = ++state.run;
    state.loading = true;
    render();
    try {
    const chat = await api("/api/agent/chats/" + id);
    if (run !== state.run) return;
    state.polls.forEach(timer => clearTimeout(timer));
    state.polls.clear();
    state.chat = chat;
    localStorage.setItem("soda-agent-chat", id);
    $("#agentInput").value = localStorage.getItem(draftKey()) || "";
    const rememberedModel = localStorage.getItem("soda-agent-model") || "";
    const modelSelect = $("#agentModel");
    const preferredModel = state.chat.model || rememberedModel || modelSelect.value;
    if (state.bootstrap.models.some(model => model.id === preferredModel)) modelSelect.value = preferredModel;
    $("#agentPackages").querySelectorAll("[data-agent-package]").forEach(input => {
      input.checked = (state.chat.packages || []).includes(input.value);
    });
    state.assets = savedAttachments(draftKey());
    renderAttachments();
    render();
    status(state.chat.error || "");
    if (state.chat.pending) {
      state.busy = true;
      render();
      pollChat(state.chat.id);
    }
    } finally { if(run===state.run){state.loading=false;render();} }
  }
  async function pollChat(id){try{const chat=await api("/api/agent/chats/"+id);if(state.chat?.id!==id)return;state.chat=chat;if(chat.pending){setTimeout(()=>pollChat(id),1200);return;}state.busy=false;render();status(chat.error||"");}catch(error){state.busy=false;status(error.message);render();}}
  async function bootstrap() {
    if (state.bootstrapPromise) return state.bootstrapPromise;
    state.bootstrapPromise = (async () => {
      state.bootstrap = await api("/api/agent/bootstrap");
      const current = $("#agentModel").value || localStorage.getItem("soda-agent-model") || "";
      const imageProvider = $("#agentImageProvider").value
        || localStorage.getItem("soda-agent-image-provider") || "";
      $("#agentModel").innerHTML = state.bootstrap.models.length
        ? state.bootstrap.models.map(model => '<option value="' + esc(model.id) + '">'
          + esc(model.name) + '</option>').join("")
        : '<option value="">請先接入聊天模型</option>';
      if (state.bootstrap.models.some(model => model.id === current)) {
        $("#agentModel").value = current;
      }
      $("#agentImageProvider").innerHTML = state.bootstrap.providers.length
        ? state.bootstrap.providers.map(provider => '<option value="' + esc(provider.id) + '">'
          + esc(provider.label) + ' · ' + esc(provider.model) + '</option>').join("")
        : '<option value="">請先接入圖片 API</option>';
      if (state.bootstrap.providers.some(provider => provider.id === imageProvider)) {
        $("#agentImageProvider").value = imageProvider;
      }
      $("#agentPackages").innerHTML = state.bootstrap.packages.map(packageInfo => {
        const selection = packageInfo.status !== "ready" ? ' disabled'
          : (state.chat?.packages || []).includes(packageInfo.id) ? ' checked' : '';
        const type = {preset: '提示詞預設', skill: 'SKILL 指南', dsh: 'DSH 插件'}[packageInfo.kind] || '提示詞預設';
        const availability = packageInfo.status === "ready" ? '已載入' : '工具環境需要處理';
        const count = packageInfo.kind === "dsh" ? (packageInfo.tools || []).length : (packageInfo.tool_files || []).length;
        const capability = packageInfo.kind === "dsh" ? '已註冊工具' : '附帶腳本';
        const tools = count ? ' · '+(window.t?.(capability)||capability)+' '+count : '';
        const edition = packageInfo.prompt_studio;
        return '<label class="agent-package"><input type="checkbox" data-agent-package value="'
          + esc(packageInfo.id) + '"' + selection + (edition ? ' data-prompt-studio' : '') + '><span data-i18n-ignore>'
          + esc(packageInfo.title) + (edition && packageInfo.revision ? " · " + esc(packageInfo.revision.slice(0, 7)) : '')
          + '</span><small>' + (window.t?.(type)||type) + ' · ' + (window.t?.(availability)||availability) + tools + '</small>' + (packageInfo.runtime_error ? '<small data-i18n-ignore>'+esc(packageInfo.runtime_error)+'</small>' : '') + '</label>';
      }).join("") || '<p>尚未安裝預設</p>';
      $("#agentCatalog").innerHTML = (state.bootstrap.catalog || []).map(item => {
        const studio = item.id === "image-prompt-studio";
        const installed = studio && state.bootstrap.packages.find(info => info.catalog_id === item.id);
        const current = installed && installed.revision === item.revision;
        const action = current ? "已安裝" : installed ? "更新" : "安裝";
        const hint = studio ? '<small class="agent-help"><span data-i18n-ignore>' + esc(item.revision?.slice(0, 7))
          + '</span> · <span>光色、鏡頭與分欄。也可從上方安裝 SFW 或 Full ZIP。</span></small>' : '';
        return '<button type="button" data-agent-catalog="' + esc(item.id) + '"' + (current ? ' disabled' : '') + '><span>'
          + (window.t?.(action) || action) + '</span> <span data-i18n-ignore>' + esc(item.title) + '</span></button>' + hint;
      }).join("");
      render();
    })();
    try { return await state.bootstrapPromise; }
    finally { state.bootstrapPromise = null; }
  }
  async function send(retry=false) {
    if (state.busy || state.loading || !state.chat) return;
    if (!retry && state.uploading.has(state.chat.id)) return;
    const model = $("#agentModel").value;
    if (!model) {
      status(t("請先接入聊天模型"));
      $("#agentConnections").focus();
      return;
    }
    const input = $("#agentInput");
    const {edits, chat:{id}} = state;
    const submitted = [...state.assets];
    const previous = state.chat.messages.findLast(message => message.role === "user");
    const text = retry ? previous?.content : input.value.trim();
    const assets = retry ? previous?.assets || [] : submitted.map(asset => asset.asset_id);
    if (!text && (!assets.length || !studioSelected())) return;
    state.busy = true;
    render();
    status("正在等待模型回覆…");
    try {
      const chat = await api("/api/agent/chats/" + id + "/messages", {
        text, model, packages:activePackages(), assets, retry,
      });
      if (state.chat?.id !== id) return;
      state.chat = {...chat, packages: activePackages()};
      // The composer stays editable while the model works. Retrying replays
      // the failed turn, so none of the current draft belongs to that request.
      if (!retry) {
        if (edits === state.edits) {
          input.value = "";
          localStorage.removeItem(draftKey());
        }
        state.assets = state.assets.filter(asset => !submitted.includes(asset));
        renderAttachments();
      }
      await bootstrap();
      status("");
    } catch (error) {
      status(error.message);
      state.chat = await api("/api/agent/chats/" + id).catch(() => state.chat);
    } finally {
      state.busy = false;
      render();
    }
  }
  function renderAttachments(){localStorage.setItem(draftKey()+"-assets",JSON.stringify(state.assets));$("#agentAttachments").innerHTML=state.assets.map((asset,index)=>'<span class="agent-attachment-chip"><img class="agent-attachment-preview" src="'+esc(asset.thumbnail_url)+'" alt=""><button type="button" data-agent-remove="'+index+'" aria-label="移除">×</button></span>').join("");syncComposerState();}
  $("#agentComposer").addEventListener("submit",event=>{event.preventDefault();send();});$("#agentRetry").addEventListener("click",()=>send(true));
  $("#agentInput").addEventListener("keydown",event=>{if(event.key!=="Enter"||event.shiftKey||event.isComposing||event.keyCode===229)return;event.preventDefault();$("#agentComposer").requestSubmit();});
  $("#agentInput").addEventListener("input", () => {
    state.edits++;
    localStorage.setItem(draftKey(), $("#agentInput").value);
    syncComposerState();
  });
  $("#agentModel").addEventListener("change", () => {
    if ($("#agentModel").value) localStorage.setItem("soda-agent-model", $("#agentModel").value);
    syncComposerState();
  });
  $("#agentNewChat").addEventListener("click",async()=>{
    if(state.busy||state.loading)return;
    if (state.chat && !(state.chat.messages?.length) && !$("#agentInput").value.trim() && !state.assets.length) {
      $("#agentInput").focus();
      status(t("目前已經是空對話，直接輸入即可。"));
      return;
    }
    state.loading=true;render();
    try{const chat=await api("/api/agent/chats",{});await bootstrap();await openChat(chat.id);}
    catch(error){status(error.message);}
    finally{state.loading=false;render();}
  });
  $("#agentConnections").addEventListener("click",()=>window.openModelEndpoints());
  $("#agentHeaderConnect").addEventListener("click",()=>window.openModelEndpoints());
  $("#agentBannerConnect").addEventListener("click",()=>window.openModelEndpoints());
  $("#agentImageProvider").addEventListener("change",()=>localStorage.setItem("soda-agent-image-provider",$("#agentImageProvider").value));
  $("#agentChats").addEventListener("click",event=>{const button=event.target.closest("[data-agent-chat]");if(button)openChat(button.dataset.agentChat).catch(error=>status(error.message));});
  $("#agentCatalog").addEventListener("click", async event => {
    const button = event.target.closest("[data-agent-catalog]");
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
      status("正在安裝…");
      await api("/api/agent/packages/catalog/" + button.dataset.agentCatalog, {});
      await bootstrap();
      status("已安裝，勾選後用於下一則訊息。");
    } catch (error) { status(error.message); }
    finally { button.disabled = false; }
  });
  $("#agentPackageFile").addEventListener("change",async event=>{const file=event.target.files[0];if(!file)return;try{status("正在安裝…");await api("/api/agent/packages?filename="+encodeURIComponent(file.name),file,"POST",true);await bootstrap();status("已安裝，勾選後用於下一則訊息。");}catch(error){status(error.message);}event.target.value="";});
  function savedAttachments(key) {
    try {
      const saved = JSON.parse(localStorage.getItem(key + "-assets") || "[]");
      return Array.isArray(saved) ? saved.filter(item => item?.asset_id).slice(0, 4) : [];
    } catch { return []; }
  }
  $("#agentAttachmentFile").addEventListener("change",async event=>{
    const file=event.target.files[0];
    event.target.value="";
    if(!file || state.loading || !state.chat)return;
    const targetChatId = state.chat?.id;
    const targetKey = draftKey(targetChatId);
    const pending = state.uploading.get(targetChatId) || 0;
    if (state.assets.length + pending >= 4) {
      status(t("每次最多加入四張圖片"));
      return;
    }
    state.uploading.set(targetChatId, pending + 1);
    syncComposerState();
    status(t("正在上傳參考圖…"));
    try {
      const asset = await api("/api/gallery/import?kind=reference&filename="+encodeURIComponent(file.name),file,"POST",true);
      if (state.chat?.id === targetChatId) {
        if (state.assets.length < 4 && !state.assets.some(a => a.asset_id === asset.asset_id)) {
          state.assets.push(asset);
          renderAttachments();
        }
        status("");
      } else {
        // User switched chats mid-upload: persist attachment only on originating chat.
        const saved = savedAttachments(targetKey);
        if (saved.length < 4 && !saved.some(a => a.asset_id === asset.asset_id)) {
          saved.push(asset);
          localStorage.setItem(targetKey + "-assets", JSON.stringify(saved));
        }
      }
    } catch (error) {
      if (state.chat?.id === targetChatId) status(error.message);
    } finally {
      const remaining = state.uploading.get(targetChatId) - 1;
      if (remaining) state.uploading.set(targetChatId, remaining);
      else state.uploading.delete(targetChatId);
      if (state.chat?.id === targetChatId) syncComposerState();
    }
  });
  $("#agentAttachments").addEventListener("click",event=>{const button=event.target.closest("[data-agent-remove]");if(button){state.assets.splice(Number(button.dataset.agentRemove),1);renderAttachments();}});
  $("#agentMessages").addEventListener("click",async event=>{const button=event.target.closest("button");if(!button)return;
    const chatId = state.chat?.id;
    try{
      if (button.dataset.agentStarter) {
        const key = button.dataset.agentStarter;
        if (key === "image") $("#agentAttachmentFile").click();
        else await draftRecipe(t(starters[key]));
        return;
      }
      if (button.dataset.agentIdea) {
        const [index, number] = button.dataset.agentIdea.split(":").map(Number);
        const choice = sceneIdeas(state.chat.messages[index]?.content)?.choices[number - 1];
        if (choice) {
          const latest = index === state.chat.messages.length - 1;
          await draftRecipe(latest ? String(number) : number + ". " + choice);
        }
        return;
      }
      if(button.dataset.agentCopy!==undefined)await navigator.clipboard.writeText(state.chat.messages[Number(button.dataset.agentCopy)].content);
      if (button.dataset.agentApply !== undefined) {
        const content = state.chat.messages[Number(button.dataset.agentApply)].content;
        button.disabled = true;
        try { await applyMessage(content, button.dataset.agentEngine, button.dataset.agentReview !== undefined); }
        finally { button.disabled = false; }
      }
      if (button.dataset.agentSave !== undefined) {
        button.disabled = true;
        const index = Number(button.dataset.agentSave);
        const name = "agent-" + state.chat.id + "-" + index;
        await api("/api/studio/wordlists", {name, content: state.chat.messages[index].content}, "PUT");
        status("已保存至詞庫，可在管理隨機詞庫中查看。");
        button.disabled = false;
      }
      if(button.dataset.agentGenerate!==undefined){
        button.disabled=true;
        const [index,p]=button.dataset.agentGenerate.split(":").map(Number);
        const chatId = state.chat.id;
        const queued=await api("/api/agent/chats/"+chatId+"/generate",{message_index:index,proposal_index:p,provider_id:$("#agentImageProvider").value});
        if (state.chat?.id !== chatId) return;
        state.chat.messages[index].proposals[p].job_ids=queued.job_ids;
        button.textContent="已加入生成佇列";
        status("任務已提交，可到畫廊查看結果。");
        pollJob(queued.job_ids[0],button.dataset.agentGenerate);
      }
    }catch(error){if(state.chat?.id===chatId)status(error.message);button.disabled=false;}});
  async function pollJob(id, key, chatId = state.chat?.id) {
    clearTimeout(state.polls.get(id));
    try {
      const job = await api("/api/jobs/" + id);
      if (state.chat?.id !== chatId) return;
      const element = host.querySelector('[data-agent-job="' + key + '"]');
      if (element) {
        const progress = element.querySelector("progress");
        const message = element.querySelector(".agent-job-progress-message");
        element.hidden = false;
        element.dataset.state = job.status;
        if (job.status === "completed") progress.value = 100;
        else if (job.status === "running" && !job.progress_current) progress.removeAttribute("value");
        else if (job.progress_total > 0) progress.value = Math.round(job.progress_current / job.progress_total * 100);
        else progress.value = 0;
        message.textContent = job.status === "queued" ? (window.t?.("排隊中，尚未出圖") || "排隊中，尚未出圖")
          : job.status === "completed" ? (window.t?.("已出圖") || "已出圖")
          : job.status === "failed" ? (window.t?.("出圖失敗") || "出圖失敗")
          : job.status === "canceled" ? (window.t?.("生成已取消") || "生成已取消")
          : job.progress_message || (window.t?.("正在出圖") || "正在出圖");
        if (job.status === "completed") {
          if (!element.querySelector("[data-agent-gallery]")) {
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.agentGallery = "";
            button.textContent = window.t?.("前往畫廊") || "前往畫廊";
            element.append(button);
          }
        }
        if (job.error) message.textContent = job.error;
      }
      clearTimeout(state.polls.get(id));
      state.polls.delete(id);
      if (["queued", "running"].includes(job.status)) {
        state.polls.set(id, setTimeout(() => pollJob(id, key, chatId), 1800));
      }
    } catch (error) {
      if (state.chat?.id === chatId) status(error.message);
    }
  }
  host.addEventListener("click",event=>{if(event.target.closest("[data-agent-gallery]"))window.setPromptHubView("gallery");});
  window.SodaAgent = {
    draftRecipe,
    attach(asset) {
      if (state.loading || !state.chat || state.assets.some(a => a.asset_id === asset.asset_id)) return;
      if (state.assets.length + (state.uploading.get(state.chat.id) || 0) >= 4) {
        status(t("每次最多加入四張圖片"));
        return;
      }
      state.assets.push(asset);
      renderAttachments();
    },
    async open() {
      await bootstrap();
      if (state.chat && state.bootstrap.chats.some(c => c.id === state.chat.id)) {
        syncComposerState();
        return;
      }
      const id = localStorage.getItem("soda-agent-chat");
      if (id && state.bootstrap.chats.some(c => c.id === id)) {
        await openChat(id);
      } else if (state.bootstrap.chats.length > 0) {
        const reusable = state.bootstrap.chats.find(c => !c.message_count && (c.title === "新對話" || c.title === "新对话"))
          || state.bootstrap.chats[0];
        await openChat(reusable.id);
      } else {
        const chat = await api("/api/agent/chats", {});
        await bootstrap();
        await openChat(chat.id);
      }
    },
  };
})();
