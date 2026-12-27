(() => {
  "use strict";
  const $=selector=>document.querySelector(selector);
  const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const page=$("#galleryPage"), heading=page.querySelector("header");
  heading.querySelector("h1").innerHTML='<span class="gallery-default-title">畫廊</span><span class="gallery-work-title">我的作品</span>';
  const workCount=document.createElement("span");
  workCount.id="galleryWorkCount";
  workCount.setAttribute("role","status");
  workCount.innerHTML='<span class="sr-only">图片数量</span><span data-work-count></span>';
  heading.querySelector("h1").after(workCount);
  heading.querySelector(".eyebrow")?.remove();
  heading.querySelector("p").textContent="整理作品與參考，查看提示詞，選入資料集。";
  const local=document.createElement("div");local.id="galleryLocalHost";
  [...page.children].filter(child=>child!==heading).forEach(child=>local.appendChild(child));
  const tabs=document.createElement("nav");tabs.className="workbench-gallery-tabs";
  tabs.innerHTML='<button type="button" data-gallery-tab="local" aria-pressed="true">本地畫廊</button><button type="button" data-gallery-tab="online" aria-pressed="false">線上畫廊</button><button type="button" data-gallery-tab="soda-wildcards" aria-pressed="false">Soda-Wildcards</button>';
  page.append(tabs,local);
  const soda = document.createElement("section");
  soda.id = "gallerySodaHost";
  soda.hidden = true;
  soda.setAttribute("aria-label", "Soda-Wildcards");
  soda.innerHTML = `<form class="gallery-search" id="gallerySodaSearch">
    <label><span class="sr-only">搜尋詞條</span><input name="query" type="search" maxlength="500" placeholder="搜尋標題、標籤或提示詞"></label>
    <label><span class="sr-only">主線 / 子線</span><select name="category"><option value="">全部主線</option></select></label>
    <label class="gallery-check"><input type="checkbox" name="has_visual" checked>只看有預覽</label>
    <button type="submit">搜尋</button></form>
    <p class="gallery-status" id="gallerySodaStatus" role="status"></p><div class="gallery-grid" id="gallerySodaGrid"></div>
    <nav class="gallery-pagination" aria-label="Soda-Wildcards"><button type="button" data-soda-page="-1" disabled>上一頁</button>
    <span id="gallerySodaPage"></span><button type="button" data-soda-page="1" disabled>下一頁</button></nav>`;
  page.append(soda);
  const sodaForm = $("#gallerySodaSearch"), sodaGrid = $("#gallerySodaGrid"), sodaStatus = $("#gallerySodaStatus");
  const library = window.SodaPromptLibrary;
  const pageSize = 24;
  let sodaPage = 1, sodaRun = 0, sodaEntries = [];

  function sodaCard(item, index) {
    const available = library.editions(item);
    const edition = library.defaultEdition(available);
    const metadata = item.metadata;
    const previews = (item.visuals || []).map((visual, i) => {
      const family = metadata.image_refs?.[i]?.model_family || "";
      return `<a href="${esc(visual.original_url)}" target="_blank" rel="noreferrer"><img src="${esc(visual.thumbnail_url)}" loading="lazy" decoding="async" alt="${esc(item.title)}"><span>${esc(family.toUpperCase())}</span></a>`;
    }).join("");
    return `<article class="gallery-card" data-soda-row="${index}"><div class="soda-gallery-previews">${previews || '<span class="gallery-no-image">暫無預覽</span>'}</div>
      <div class="gallery-card-body"><strong data-i18n-ignore>${esc(item.title)}</strong>
      <small data-i18n-ignore>${esc([metadata.line_label || metadata.line, metadata.subline_label || metadata.subline].filter(Boolean).join(" / "))}</small>
      <label><span class="sr-only">模型與畫幅</span><select data-soda-edition>${available.map(option => `<option value="${esc(option.key)}"${option.key === edition?.key ? " selected" : ""}>${esc(option.name)}</option>`).join("")}</select></label>
      <details><summary>提示詞預覽</summary><pre data-soda-text data-i18n-ignore>${esc(edition?.text)}</pre></details>
      <button type="button" data-soda-send ${edition ? "" : "disabled"}>使用為創作台正文</button></div></article>`;
  }

  async function searchSodaGallery(requestedPage, {refreshLines = false} = {}) {
    const run = ++sodaRun;
    const category = sodaForm.elements.category;
    const requestedCategory = category.value;
    const query = sodaForm.elements.query.value.trim();
    const hasVisual = sodaForm.elements.has_visual.checked;
    sodaStatus.textContent = "正在讀取詞條…";
    soda.querySelectorAll("[data-soda-page]").forEach(button => { button.disabled = true; });
    try {
      if (refreshLines) {
        const response = await fetch("/api/sources/soda-wildcards/facets");
        if (run !== sodaRun) return;
        if (response.status === 404) {
          library.fillSodaLines(category, {lines:[],categories:[],labels:{}}, "");
        } else {
          if (!response.ok) throw new Error((await response.json()).detail || response.statusText);
          const facets = await response.json();
          if (run !== sodaRun) return;
          library.fillSodaLines(category, facets, requestedCategory);
        }
      }
      const params = new URLSearchParams({source_id:"soda-wildcards", query, category:category.value, has_visual:String(hasVisual),
        limit:String(pageSize), offset:String((requestedPage - 1) * pageSize)});
      const response = await fetch("/api/search?" + params);
      const data = await response.json();
      if (run !== sodaRun) return;
      if (!response.ok) throw new Error(data.detail || response.statusText);
      const pages = Math.max(1, Math.ceil(data.total / pageSize));
      if (requestedPage > pages) return searchSodaGallery(pages);
      sodaEntries = data.results;
      sodaPage = requestedPage;
      sodaGrid.innerHTML = sodaEntries.map(sodaCard).join("");
      let empty = "沒有符合條件的詞條。";
      if (category.options.length === 1) empty = "尚無 Soda-Wildcards 詞條，請在「設定 → 資料管理」匯入本地目錄。";
      else if (hasVisual) empty = "目前篩選條件下沒有預覽圖。取消「只看有預覽」可顯示文字詞條。";
      sodaStatus.textContent = data.total ? "" : empty;
      $("#gallerySodaPage").textContent = data.total ? `${sodaPage} / ${pages} · ${data.total}` : "";
      soda.querySelector('[data-soda-page="-1"]').disabled = sodaPage <= 1;
      soda.querySelector('[data-soda-page="1"]').disabled = sodaPage >= pages;
    } catch (error) {
      if (run !== sodaRun) return;
      sodaEntries = [];
      sodaGrid.replaceChildren();
      $("#gallerySodaPage").textContent = "";
      sodaStatus.textContent = error.message;
    }
  }
  sodaForm.addEventListener("submit", event => { event.preventDefault(); void searchSodaGallery(1); });
  sodaForm.elements.category.addEventListener("change", () => { void searchSodaGallery(1); });
  sodaForm.elements.has_visual.addEventListener("change", () => { void searchSodaGallery(1); });
  function sodaCardEdition(card) {
    return library.editions(sodaEntries[Number(card.dataset.sodaRow)]).find(edition => edition.key === card.querySelector("[data-soda-edition]").value);
  }
  sodaGrid.addEventListener("change", event => {
    if (!event.target.matches("[data-soda-edition]")) return;
    const card = event.target.closest("[data-soda-row]");
    card.querySelector("[data-soda-text]").textContent = sodaCardEdition(card)?.text || "";
  });
  soda.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (button?.dataset.sodaPage) void searchSodaGallery(sodaPage + Number(button.dataset.sodaPage));
    if (button?.hasAttribute("data-soda-send")) {
      void library.sendEdition(sodaCardEdition(button.closest("[data-soda-row]")), button, message => { sodaStatus.textContent = message; });
    }
  });
  window.SodaWildcardGallery = {open:() => searchSodaGallery(sodaPage, {refreshLines:true})};
  const backend=document.createElement("label");backend.innerHTML='<span class="sr-only">生成來源</span><select id="galleryBackend"><option value="">全部生成來源</option><option value="comfyui">ComfyUI</option><option value="novelai">NovelAI</option><option value="agent">Agent</option><option value="openai">圖片 API</option></select>';
  $("#gallerySearchForm").appendChild(backend);
  backend.addEventListener("change",()=>$("#gallerySearchForm").requestSubmit());
  let selected=new Set();try{selected=new Set(JSON.parse(sessionStorage.getItem("soda-gallery-selection")||"[]"));}catch{}
  const bulk=document.createElement("div");bulk.className="workbench-gallery-bulk";
  bulk.innerHTML='<label><input type="checkbox" id="gallerySelectPage">選取本頁</label><span id="gallerySelectionCount"></span><button type="button" id="galleryAddSelected">加入資料集</button><button type="button" id="galleryClearSelection">清除選取</button>';
  $("#galleryGrid").before(bulk);
  function renderSelection(){
    bulk.dataset.hasSelection=String(selected.size>0);
    $("#gallerySelectionCount").textContent=(window.t?.("已選取")||"已選取")+" "+selected.size;
    $("#galleryAddSelected").disabled=!selected.size;
    document.querySelectorAll("[data-gallery-select]").forEach(input=>{input.checked=selected.has(input.dataset.gallerySelect);});
    const ids=window.SodaGallery.items().map(item=>item.asset_id);
    $("#gallerySelectPage").checked=ids.length>0&&ids.every(id=>selected.has(id));
    $("#gallerySelectPage").indeterminate=ids.some(id=>selected.has(id))&&!ids.every(id=>selected.has(id));
    sessionStorage.setItem("soda-gallery-selection",JSON.stringify([...selected]));
  }
  window.addEventListener("soda-gallery-deleted", event => {
    if (selected.delete(event.detail.assetId)) renderSelection();
  });
  window.addEventListener("soda-gallery-rendered",event=>{
    const navigation=window.PromptHubNavigation, route=navigation?.current();
    const kind=event.detail.kind;
    if (route?.view==="gallery" && (!route.tab || route.tab==="local") && (route.kind || "all")!==kind) {
      navigation.commit({...route,kind},"replace",{preserveScroll:true});
    }
    if(local.dataset.workView==="wall"){renderSelection();return;}
    document.querySelectorAll("#galleryGrid .gallery-card").forEach((card,index)=>{
      const item=event.detail.items[index];
      const label=document.createElement("label");label.className="workbench-gallery-select";
      label.title=window.t?.("選取")||"選取";
      label.innerHTML=`<input type="checkbox" data-gallery-select="${esc(item.asset_id)}" aria-describedby="gallery-caption-${esc(item.asset_id)}"><span class="sr-only">選取</span>`;
      card.querySelector('.gallery-card-body').prepend(label);
      if(item.hub_generation){const source=document.createElement('small');source.textContent=item.hub_generation.recipe?.creation_origin==='agent'?'Agent':item.hub_generation.backend;card.querySelector('.gallery-card-meta').prepend(source);}
    });renderSelection();
  });
  $("#galleryGrid").addEventListener("change",event=>{const id=event.target.dataset.gallerySelect;if(!id)return;event.target.checked?selected.add(id):selected.delete(id);renderSelection();});
  $("#gallerySelectPage").addEventListener("change",event=>{window.SodaGallery.items().forEach(item=>event.target.checked?selected.add(item.asset_id):selected.delete(item.asset_id));renderSelection();});
  $("#galleryClearSelection").addEventListener("click",()=>{selected.clear();renderSelection();});
  $("#galleryAddSelected").addEventListener("click",()=>window.SodaWorkbench.addToDataset([...selected]).catch(error=>{$("#galleryStatus").textContent=error.message;}));
  const detail=document.createElement("section");detail.id="galleryHubGeneration";detail.className="gallery-hub-generation";
  $("#galleryGenerationContent").before(detail);
  detail.addEventListener("click", async event => {
    const copyBtn = event.target.closest("[data-hub-copy]");
    if (!copyBtn) return;
    event.preventDefault();
    event.stopPropagation();
    const slot = copyBtn.closest("details");
    const text = slot?.querySelector("pre")?.textContent || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    const prev = copyBtn.textContent;
    copyBtn.textContent = window.t?.("已复制") || "已复制";
    copyBtn.dataset.copied = "true";
    setTimeout(() => {
      if (copyBtn.isConnected) {
        copyBtn.textContent = prev;
        delete copyBtn.dataset.copied;
      }
    }, 1200);
  });
  const actions=document.createElement("div");actions.className="workbench-actions";
  actions.innerHTML='<button type="button" id="gallerySendDataset">加入数据集</button><button type="button" id="galleryReusePrompt">发送到创作台</button>';
  ($("#galleryFootCta")||$("#galleryDetailDialog .gallery-detail-fields")).append(actions);
  const engineLabels={comfyui:"ComfyUI",novelai:"NovelAI",agent:"Agent",openai:"图片 API"};
  let active=null;
  window.addEventListener("soda-gallery-opened",event=>{
    active=event.detail;const record=active.hub_generation;
    window.SodaGallery.renderGeneration(active);
    const route=window.PromptHubNavigation.current();
    if(route?.view==="gallery")window.PromptHubNavigation.commit({...route,asset:active.asset_id},"replace",{preserveScroll:true});
    detail.hidden=!record;
    $("#galleryReusePrompt").disabled=!record?.prompt?.positive;
    $("#gallerySendDataset").disabled=active.availability==="offline";
    if(record){
      const originKey=record.recipe?.creation_origin==="agent"?"agent":String(record.backend||"").toLowerCase();
      const engineName=engineLabels[originKey]||record.backend||"Studio";
      const seedVal=record.prompt?.seed;
      const slotDefs=[["prefix","主题与风格"],["body","正文"],["negative","负面词"],["suffix","后缀与署名"]];
      const slotsHtml=slotDefs.map(([field,label])=>{
        const raw=String(record.prompt?.[field]||"").trim();
        const oneLine=raw.replace(/\s+/g," ").slice(0,68);
        return `<details class="gallery-hub-slot${raw?"":" is-empty"}"${field==="body"&&raw?" open":""}><summary class="gallery-hub-slot-summary"><span class="gallery-hub-chevron" aria-hidden="true"></span><span class="gallery-hub-slot-title">${esc(label)}</span>${raw?`<span class="gallery-hub-slot-preview" data-i18n-ignore>${esc(oneLine)}</span><button type="button" class="gallery-hub-copy" data-hub-copy="${esc(field)}">复制</button>`:'<span class="gallery-hub-slot-empty">未填写</span>'}</summary>${raw?`<pre data-i18n-ignore>${esc(raw)}</pre>`:'<p class="gallery-hub-empty-body">本次生成未填写此栏位。</p>'}</details>`;
      }).join("");
      const techJson=JSON.stringify({request:record.request,references:record.references,job_id:record.job_id,seed:record.prompt?.seed,text_seed:record.prompt?.text_seed},null,2);
      const techHtml=`<details class="gallery-hub-slot is-tech"><summary class="gallery-hub-slot-summary"><span class="gallery-hub-chevron" aria-hidden="true"></span><span class="gallery-hub-slot-title">实际请求与参考记录</span><span class="gallery-hub-tech-badge" data-i18n-ignore>JSON</span><button type="button" class="gallery-hub-copy" data-hub-copy="request">复制</button></summary><pre data-i18n-ignore>${esc(techJson)}</pre></details>`;
      detail.innerHTML=`<div class="gallery-hub-head"><div class="gallery-hub-head-left"><h3>创作记录</h3><span class="gallery-hub-engine" data-i18n-ignore>${esc(engineName)}</span></div>${seedVal!=null&&seedVal!==""?`<span class="gallery-hub-seed" data-i18n-ignore>Seed ${esc(seedVal)}</span>`:""}</div><div class="gallery-hub-slots">${slotsHtml}${techHtml}</div>`;
    }
    const records=active.hub_generations||[];
    if(records.length>1){const label=document.createElement('label');label.className='gallery-hub-version';label.innerHTML='<span>'+esc(window.t?.('生成版本')||'生成版本')+'</span>';const select=document.createElement('select');select.innerHTML=records.map((entry,index)=>'<option value="'+index+'">'+esc(entry.recipe?.creation_origin==='agent'?'Agent':(engineLabels[String(entry.backend||'').toLowerCase()]||entry.backend))+' · '+esc(entry.created_at?new Date(entry.created_at).toLocaleString():String(index+1))+'</option>').join('');select.value=String(records.findIndex(entry=>entry.job_id===record?.job_id));select.addEventListener('change',()=>{const selected=records[Number(select.value)];window.dispatchEvent(new CustomEvent('soda-gallery-opened',{detail:{...active,hub_generation:selected}}));});label.appendChild(select);detail.querySelector('.gallery-hub-head')?.after(label);}
    if(record?.references?.some(ref=>ref.asset_id)){const references=document.createElement('div');references.className='gallery-hub-references';references.innerHTML=record.references.filter(ref=>ref.asset_id).map(ref=>'<a href="/api/gallery/assets/'+esc(ref.asset_id)+'/media/original" target="_blank" rel="noreferrer"><img src="/api/gallery/assets/'+esc(ref.asset_id)+'/media/thumbnail" alt="'+esc(ref.role)+'" loading="lazy"></a>').join('');detail.appendChild(references);}

  });
  window.addEventListener("soda-gallery-closed",()=>{const route=window.PromptHubNavigation.current();if(route?.view==="gallery"&&route.asset){const next={...route};delete next.asset;window.PromptHubNavigation.commit(next,"replace",{preserveScroll:true});}});
  $("#gallerySendDataset").addEventListener("click",async()=>{if(!active)return;const id=active.asset_id;window.SodaGallery.close();await window.SodaWorkbench.addToDataset([id]);});
  $("#galleryReusePrompt").addEventListener("click", async () => {
    const record = active?.hub_generation;
    if (!record) return;
    const fields = Object.fromEntries(["prefix", "body", "negative", "suffix"].map(field => [field, record.prompt[field] || ""]));
    if (record.backend === "novelai") {
      fields.characters = structuredClone(record.recipe?.characters || []);
      fields.character_position_mode = record.recipe?.character_position_mode || "ai";
      fields.nai_quality = record.recipe?.nai_quality || "";
      fields.nai_quality_text = record.recipe?.nai_quality_text || "";
      fields.nai_uc = record.recipe?.nai_uc || "none";
      fields.nai_uc_text = record.recipe?.nai_uc_text || "";
    }
    window.SodaGallery.close();
    await window.SodaWorkbench.applySlots(fields, {replace: true, engine: record.backend === "novelai" ? "novelai" : "comfyui"});
    const status = document.querySelector("#studioStatus");
    if (status) status.textContent = "已用畫廊提示詞替換目前內容。";
  });
  const filterIds=["galleryQuery","galleryAlbum","galleryModelFilter","galleryLoraFilter","galleryFavoriteOnly","galleryBackend"];
  try {
    const saved=JSON.parse(sessionStorage.getItem("soda-gallery-filters") || "{}");
    for (const id of filterIds) {
      if (saved[id]===undefined) continue;
      const control=$("#"+id);
      if (control.type==="checkbox") control.checked=saved[id];
      else {
        control.value=saved[id];
        if (control.tagName==="SELECT" && saved[id] && !control.value) control.dataset.restoreValue=saved[id];
      }
    }
  } catch {}
  $("#gallerySearchForm").addEventListener("change",saveFilters);$("#gallerySearchForm").addEventListener("submit",saveFilters);
  function saveFilters(){sessionStorage.setItem("soda-gallery-filters",JSON.stringify(Object.fromEntries(filterIds.map(id=>[id,$("#"+id).type==="checkbox"?$("#"+id).checked:$("#"+id).value]))));}
})();
