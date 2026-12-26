(() => {
  "use strict";
  const root="/api/artist-pipeline", dialog=document.createElement("dialog");
  dialog.id="artistPipeline";
  dialog.innerHTML=`<style>
  #artistPipeline{width:min(900px,94vw);max-height:88vh;overflow:auto;border:1px solid #8885;border-radius:18px;background:var(--panel,#fff);color:inherit;padding:22px}
  #artistPipeline::backdrop{background:#10162880}
  #artistPipeline :is(header,section,article){display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:14px}
  #artistPipeline header{position:sticky;top:-22px;background:inherit;padding:14px 0;z-index:1}
  #artistPipeline article{padding:14px;border:1px solid #8885;border-radius:12px}
  #artistPipeline :is(p,pre,textarea){white-space:pre-wrap;overflow-wrap:anywhere;width:100%;margin:4px 0}
  #artistPipeline img{max-width:120px;max-height:140px;border-radius:8px}
  #artistPipeline input:not([type=checkbox]){max-width:210px}
  #artistPipeline #works article img{max-width:100%;max-height:285px;object-fit:contain;margin:auto}
  #artistPipeline #works article{background:color-mix(in srgb,currentColor 3%,transparent)}
  #artistPipeline #works article:has(input:checked){border-color:currentColor}
  #artistPipeline #works article button{padding:6px 10px}
  #artistPipeline [hidden]{display:none}
  </style><header><strong></strong><button id="exit" style="margin-left:auto">关闭</button><p role="status"></p></header>
  <div id="fetchPane"><section><input id="query" placeholder="画师名或主页链接"><button id="resolve">解析账号</button><button id="status">检查命令行来源</button><p id="aliases"></p></section>
  <section id="sources"></section>
  <section id="sites">
    <a href="/api/artist-pipeline/accounts" target="_blank" rel="noopener noreferrer">站点账号 · 配置 Cookie</a>
    <button data-login="pixiv">登录 Pixiv</button><span id="pixivState">可浏览公开作品</span>
    <button data-login="twitter">登录 X</button><span id="twitterState">首次使用请登录</span>
    <button id="webProbe">浏览 Pixiv / X 作品</button>
    <p>已保存的 Cookie 优先使用；独立登录窗口可选。勾选上方 Pixiv 或 X 后点击浏览。Pixiv 展示公开全年龄插画首图（最多 12 件）。X 仅取媒体页可见图片，分级未核验。下方筛选仅用于命令行探测。</p>
  </section>
  <section><label>分级 <select id="tier"><option>sfw</option><option>ecchi</option><option>mature_only</option><option>all</option></select></label>
  <label><input type="checkbox" checked id="training">训练筛选</label><label><input type="checkbox" id="exclude">排除遮挡</label>
  <label>起始日期 <input type="date" id="since"></label><label>每站 <input type="number" min="1" max="60" value="10" id="limit" style="width:65px"></label>
  <button id="probe">命令行探测</button></section><div id="works"></div></div>
  <div id="tagPane"><section><select id="bundle"><option value="v2_fast4">4 模型</option><option selected value="v2_balanced6">6 模型</option><option value="v2_full13">13 模型</option></select>
  <select id="profile"><option value="high_precision_lora">训练高精度</option><option selected value="balanced_f1">均衡复核</option><option value="high_recall_search">检索高召回</option></select>
  <button id="models">检查模型与许可</button><button id="tag">本地生成候选</button><button id="recover">载入上次候选</button><p id="selection"></p></section>
  <div id="inventory"></div><section id="tools" hidden><select id="filter"><option value="keep">推荐图</option><option value="review">疑似杂图</option><option value="alternate">重复备选</option><option value="">全部候选</option></select>
  <button id="pick">在数据集选中推荐图</button><button id="retryPaths" hidden>选中未完成项</button><button id="json">导出 Codex JSON</button>
  <select id="scope"><option value="">AI 复核关闭</option><option value="hard">仅疑难</option><option value="all">全部</option></select>
  <select id="mode"><option value="text">仅文本</option><option value="vision">含图片预览</option></select><button id="send">发送复核</button></section>
  <div id="rows"></div></div>
  <details><summary>依赖配置</summary><p>将 artfetch 和 booru-consensus 加入 PATH。安装 booru-lowmem 后会优先使用 CPU 低内存模式，或设置 HUB_ARTFETCH、HUB_BOORU_CONSENSUS 为可执行文件完整路径。HUB_BOORU_BUNDLES 指向包含各模型组的目录，HUB_BOORU_CACHE 指向 Hugging Face hub 缓存。配置后重启 Core。缺少权重时仍可单独使用 WD14。</p></details>`;
  document.body.append(dialog);
  const $=id=>dialog.querySelector("#"+id), msg=t=>dialog.querySelector('[role=status]').textContent=t;
  const esc=s=>String(s??"").replace(/[&<>"']/g,c=>"&#"+c.charCodeAt(0)+";");
  const link=(url,label)=>/^https?:\/\//i.test(url)?`<a target="_blank" rel="noreferrer" href="${esc(url)}">${esc(label)}</a>`:"";
  let probeId,tagJob,busy=false,selection,config;
  async function api(path,body){
    const res=await fetch(path,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{});
    const data=await res.json();
    if(!res.ok)throw Error(typeof data.detail==="string"?data.detail:"请检查输入");
    return data;
  }
  async function run(fn){
    if(busy)return;
    busy=true;
    try{await fn()}catch(e){msg(e.message)}finally{busy=false}
  }
  async function job(action,body={}){
    msg("任务排队中…");
    let j=await api(root,{action,...body});
    while(["queued","running"].includes(j.status)){
      msg((j.progress_message||"等待处理")+" "+j.progress_current+"/"+j.progress_total);
      await new Promise(resolve=>setTimeout(resolve,700));
      j=await api("/api/jobs/"+j.job_id);
    }
    if(j.status!=="completed")throw Error(j.error||"任务中止");
    msg("任务完成");
    return j;
  }
  function sources(targets={}){
    $("sources").innerHTML=config.sources.map(s=>`<label><input type="checkbox" data-site="${s}" ${targets[s]?"checked":""}>${s} <input value="${esc(targets[s])}" placeholder="账号或标签"></label>`).join("");
  }
  function entry(selector,title,isTag){
    const anchor=document.querySelector(selector);
    if(!anchor)return;
    const btn=document.createElement("button");
    btn.type="button";btn.textContent=title;anchor.after(btn);
    btn.onclick=()=>run(async()=>{
      dialog.showModal();$("fetchPane").hidden=isTag;$("tagPane").hidden=!isTag;
      dialog.querySelector("strong").textContent=title;
      config=await api(root);
      if(!$("sources").children.length)sources();
      if(!isTag)for(const site of ["pixiv","twitter"])checkLogin(site);
      selection=window.artistWorkspace.selection();
      if(isTag){
        $("scope").value="";$("mode").value="text";
        $("selection").textContent="已选 "+selection.paths.length+" 张 · 每批 1–100 张，仅采纳后更新 Anima 草稿";
        if(tagJob?.result.workspace_id!==selection.workspace_id){$("rows").replaceChildren();$("tools").hidden=true}
      }
      msg(!isTag?"解析画师后勾选来源，Pixiv 和 X 可直接浏览":isTag&&config.low_memory?"CPU 低内存模式 · 逐模型推理，每组最多 4 张":(isTag?config.consensus:config.artfetch)?"已发现引擎，运行前请核对配置":"未发现引擎，请展开依赖配置");
    });
  }
  window.mountArtistGallery({api,root,esc,link});
  entry("#datasetImportSubmit","跨站采集画师",false);
  entry("#datasetTaggerHint","联合打标 · 4 / 6 / 13",true);
  $("exit").onclick=()=>dialog.close();
  $("status").onclick=()=>run(async()=>{const data=(await job("status")).result;
    $("aliases").textContent=Object.entries(data).map(([site,v])=>[site,v.ok?"可用":"未就绪",v.backend,v.gallery_dl_found==null?"":v.gallery_dl_found?"已找到 gallery-dl":"缺少 gallery-dl",v.oauth_configured==null?"":v.oauth_configured?"OAuth 已配置":"缺少 OAuth",v.authenticated==null?"":v.authenticated?"已登录":"未登录"].filter(Boolean).join(" · ")).join("\n")});
  $("resolve").onclick=()=>run(async()=>{
    const r=(await job("resolve",{query:$("query").value})).result;
    $("works").replaceChildren();probeId=null;
    sources(r.resolved_targets);
    $("aliases").textContent=["仅解析账号，尚未验证登录和下载",r.canonical_tag,r.alias_from,...(r.other_names||[]),r.note,...(r.manual_or_browser_urls||[])].filter(Boolean).join(" · ");
  });
  const checks=new Map();
  function renderLogin(site,state){
    clearTimeout(checks.get(site));
    const connected=state==="connected";
    $("sites").querySelector('[data-login="'+site+'"]').textContent=(state==="limited"?"检查状态 ":connected?"查看":"登录 ")+(site==="pixiv"?"Pixiv":"X");
    $(site+"State").textContent=({configured:"已配置 Cookie",closed:site==="pixiv"?"可浏览公开作品":"窗口已关闭",waiting:"请在官方窗口完成登录",limited:"X 暂时限制了这个窗口的登录，请稍后再试。日常浏览器的登录不会同步。",connected:"已登录",unavailable:"连接失败，请重试"})[state];
    if(dialog.open&&state==="waiting")checks.set(site,setTimeout(()=>checkLogin(site),2500));
  }
  async function checkLogin(site){
    try{renderLogin(site,(await api(root+"/sites/"+site)).state)}
    catch{renderLogin(site,"unavailable")}
  }
  window.addEventListener("focus",()=>{if(dialog.open&&!$("fetchPane").hidden)for(const site of ["pixiv","twitter"])checkLogin(site)});
  dialog.addEventListener("close",()=>{for(const timer of checks.values())clearTimeout(timer)});
  $("sites").onclick=e=>{
    const site=e.target.dataset.login;
    if(!site)return;
    run(async()=>{
      if(e.target.textContent.startsWith("检查状态")){await checkLogin(site);return}
      msg("正在打开官方窗口…");
      const result=await api(root+"/sites/"+site+"/login",{});
      renderLogin(site,result.state);
      msg(result.state==="waiting"?"登录成功后请回到 Hub":"请查看站点状态");
    });
  };
  $("probe").onclick=()=>run(()=>probeWorks(false));
  $("webProbe").onclick=()=>run(()=>probeWorks(true));
  async function probeWorks(web){
    const targets=Object.fromEntries([...$("sources").querySelectorAll(":checked")].map(el=>[el.dataset.site,el.nextElementSibling.value.trim()]));

    if(web){
      for(const site of Object.keys(targets))if(!["pixiv","twitter"].includes(site))delete targets[site];
      if(!Object.keys(targets).length)throw Error("请勾选 Pixiv 或 X");
    }
    $("works").replaceChildren();probeId=null;
    const j=await job("probe",{targets,web,tier:$("tier").value,limit:Number($("limit").value),since:$("since").value,training:$("training").checked,exclude:$("exclude").checked});
    probeId=j.job_id;
    const {items,failed}=j.result;
    if(web)for(const site of Object.keys(targets))checkLogin(site);
    $("works").innerHTML=`<section>共 ${items.length} 件 · 失败来源 ${esc(failed.map(s=>s+" "+(j.result.reasons?.[s]||"")).join(", ")||"无")} <button id="collect">采集勾选原图</button></section><p id="summary"></p>`+items.map((r,i)=>`<article><input type="checkbox" value="${i}" ${r.image_url?"":"disabled"}>${esc(r.source)} #${esc(r.id)} · ${esc(r.width||"?")} × ${esc(r.height||"?")} · ${esc(r.rating)} ${link(r.source_url,"作品页")} ${link(r.image_url,"查看原图")} ${r.image_url?'<button data-preview="'+i+'">加载预览</button>':""}</article>`).join("");
    for(const button of $("works").querySelectorAll("[data-preview]")){
      const i=Number(button.dataset.preview),item=items[i];
      const src=root+"/preview/"+encodeURIComponent(probeId)+"/"+i;
      const reverse=document.createElement("button");
      reverse.textContent="导入并反推";
      reverse.onclick=()=>run(async()=>{
        msg("正在校验原图并导入画廊…");
        const asset=await api(root+"/reference",{probe:probeId,index:i});
        dialog.close();
        await window.SodaWorkbench.repair(asset.asset_id);
        const section=document.querySelector("#creationReverse");
        if(section)section.open=true;
      });
      const local=document.createElement("button");
      local.textContent="采集并用六模型反推";
      local.onclick=()=>run(async()=>{
        const c=(await job("collect",{probe:probeId,indices:[i]})).result;
        if(!c.saved.length)throw Error("原图采集失败，请重新探测");
        await window.artistWorkspace.reload(c.workspace_id);
        const j=await job("tag",{workspace_id:c.workspace_id,paths:[c.saved[0].relative_path],bundle:"v2_balanced6",profile:"balanced_f1"});
        localStorage.setItem("artist-pipeline-"+c.workspace_id,j.job_id);
        const row=j.result.rows[0];
        let result=local.parentElement.querySelector(".localResult");
        if(!result){
          result=document.createElement("textarea");result.className="localResult";result.rows=5;result.readOnly=true;
          local.parentElement.append(result);
        }
        result.value=row.proposed;
        msg("已采集并生成本地候选，未写入标注。可在数据集载入上次候选。");
      });
      button.after(reverse,local);
      button.onclick=()=>{
        const img=document.createElement("img");
        img.alt=item.title||"预览加载失败";img.loading="lazy";
        img.src=src;img.style.cursor="zoom-in";
        img.onclick=()=>{
          const large=img.dataset.large!=="yes";
          img.dataset.large=large?"yes":"no";
          img.style.maxWidth=large?"100%":"";
          img.style.maxHeight=large?"80vh":"";
          img.style.width=large?"100%":"";
          img.style.cursor=large?"zoom-out":"zoom-in";
        };
        button.replaceWith(img);
      };
      if(web)button.click();
    }
    $("collect").onclick=()=>run(async()=>{
      const indices=[...$("works").querySelectorAll(":checked")].map(el=>Number(el.value));
      if(!indices.length||indices.length>60)throw Error("每次请勾选 1–60 件作品");
      const r=(await job("collect",{probe:probeId,indices})).result;
      $("summary").textContent="本次原图 "+r.unique+" 张，失败 "+r.failed.length+" 件。失败项保留勾选，可重试。请在数据集检查近似组。";
      for(const el of $("works").querySelectorAll(":checked"))el.checked=r.failed.includes(Number(el.value));
      if(r.workspace_id)await window.artistWorkspace.reload(r.workspace_id);
    });
  }
  $("bundle").onchange=()=>$("inventory").replaceChildren();
  $("models").onclick=()=>run(async()=>{
    const r=(await job("models",{bundle:$("bundle").value})).result;
    $("inventory").innerHTML=`<p>${esc(r.error)} · ${link("https://huggingface.co/kefallrain/booru-consensus-bundles","校准包")} ${r.manifest?"校验通过":"未就绪"} · ${esc(r.folder)}</p>`+r.models.map(m=>`<p>${m.cached?"已缓存":"缺失"} · ${link("https://huggingface.co/"+m.repo,m.name)} · ${esc(m.license)} ${m.feature_repo?link("https://huggingface.co/"+m.feature_repo+"/tree/main/"+m.repo,m.feature_cached?"特征版已缓存":"缺少特征版 ONNX"):""}</p>`).join("");
  });
  const tags=s=>s.split(",").map(t=>t.trim()).filter(Boolean);
  function uncertain(r){
    return r.conflicts.length||tags(r.before).some(t=>!tags(r.proposed).includes(t))||Object.values(r.tags).some(group=>Object.values(group).some(score=>score<0.5));
  }
  $("tag").onclick=()=>run(async()=>{
    if(!selection.paths.length||selection.paths.length>100)throw Error("请先在数据集勾选 1–100 张图片");
    tagJob=await job("tag",{...selection,bundle:$("bundle").value,profile:$("profile").value});
    localStorage.setItem("artist-pipeline-"+selection.workspace_id,tagJob.job_id);
    renderRows();
  });
  $("recover").onclick=()=>run(async()=>{
    const key=localStorage.getItem("artist-pipeline-"+selection.workspace_id);
    if(!key)throw Error("当前数据集暂无历史候选");
    const j=await api("/api/jobs/"+encodeURIComponent(key));
    if(j.result.workspace_id!==selection.workspace_id||!j.result.rows)throw Error("无法读取历史候选");
    tagJob=j;
    renderRows();
  });
  const category=r=>r.recommendation||"keep";
  function applyFilter(){
    const filter=$("filter").value;
    [...$("rows").children].forEach((card,i)=>{
      const r=tagJob.result.rows[i];
      card.hidden=!!r.decision||!!filter&&category(r)!==filter;
    });
  }
  $("filter").onchange=applyFilter;
  function selectPaths(paths){
    const count=window.artistWorkspace.selectPaths(tagJob.result.workspace_id,paths);
    selection=window.artistWorkspace.selection();
    $("selection").textContent="已选 "+count+" 张 · 仅采纳后更新 Anima 草稿";
    msg("数据集已选 "+count+" 张，未修改审核状态或标注");
  }
  $("pick").onclick=()=>run(()=>selectPaths(tagJob.result.rows.filter(r=>category(r)==="keep").map(r=>r.path)));
  $("retryPaths").onclick=()=>run(()=>selectPaths(tagJob.result.failed_paths));
  function renderRows(){
    const {rows,failed_paths=[]}=tagJob.result;
    $("retryPaths").hidden=!failed_paths.length;
    for(const option of $("filter").options){
      option.textContent=option.textContent.split(" · ")[0]+" · "+rows.filter(r=>!option.value||category(r)===option.value).length;
    }
    $("filter").value=rows.some(r=>category(r)==="keep")?"keep":"";
    msg(tagJob.result.bundle+" · "+tagJob.result.profile+" · 候选待确认"+(failed_paths.length?" · 推理中断，剩余 "+failed_paths.length+" 张可选中重试":""));
    $("tools").hidden=false;$("scope").value="";
    $("rows").innerHTML=tagJob.result.rows.map((r,i)=>{
      const thumb=window.artistWorkspace.thumbnail(r.path),old=tags(r.before),next=tags(r.proposed);
      const scores=group=>Object.entries(group).map(([t,s])=>esc(t)+" "+Math.round(s*100)+"%").join(" · ");
      return `<article>${thumb?`<img src="${esc(thumb)}" alt="">`:""}<strong>${esc(r.path)} ${uncertain(r)?"· 疑难":""}</strong>
      <p>${esc(r.screen_reason||"")}${r.preferred?" · 首选 "+esc(r.preferred):""}${r.alternates?" · 同图备选 "+r.alternates.length+" 张":""}</p>
      ${r.sources.map(s=>link(s.source_url,s.source+" #"+s.id)).join(" ")}<p>现有 Anima · ${esc(r.before||"空")}</p><p>新增 · ${esc(next.filter(t=>!old.includes(t)).join(", "))}\n移除 · ${esc(old.filter(t=>!next.includes(t)).join(", "))}</p>
      <p>冲突 · ${esc(r.conflicts.map(c=>(c.reason?c.reason+" · ":"")+c.tags.join(" / ")).join(", ")||"无")}\n分级 · ${scores(r.rating)}</p>
      <p>画师与风格候选 · ${scores(r.attribution||{})||"无"}</p>
      <details><summary>分类与置信度</summary>${Object.entries(r.tags).filter(([g])=>!r.attribution||!["style","artist"].includes(g)).map(([g,v])=>`<p>${esc(g)} · ${scores(v)}</p>`).join("")}</details>
      <textarea rows="4">${esc(r.proposed)}</textarea><button data-keep>保留原标注</button><button data-accept="${i}">采纳为 Anima 草稿</button><p class="advice"></p></article>`;
    }).join("");
    applyFilter();
  }
  $("rows").onclick=e=>run(async()=>{
    const el=e.target,card=el.closest("article");
    if(!card||el.tagName!=="BUTTON")return;
    if(el.hasAttribute("data-accept")){
      const caption=card.querySelector("textarea").value;
      await api(root+"/approve",{job_id:tagJob.job_id,index:Number(el.dataset.accept),caption});
      await window.artistWorkspace.reload(tagJob.result.workspace_id);
      msg("已写入 Anima 草稿，原文件保持不变");
    }
    tagJob.result.rows[Array.from($("rows").children).indexOf(card)].decision=el.hasAttribute("data-accept")?{action:"accepted",caption:card.querySelector("textarea").value}:{action:"keep"};
    card.hidden=true;
  });
  $("json").onclick=()=>{
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([JSON.stringify(tagJob.result,null,2)],{type:"application/json"}));
    a.download="consensus-"+tagJob.job_id+".json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  $("send").onclick=()=>run(async()=>{
    const scope=$("scope").value,mode=$("mode").value,destination=config.destination;
    if(!scope)return msg("AI 复核已关闭");
    if(!destination)return msg("请先在模型管理设置标注辅助模型");
    const cards=[...$("rows").children];
    const ids=cards.map((_,i)=>i).filter(i=>!cards[i].hidden&&(scope==="all"||uncertain(tagJob.result.rows[i])));
    if(!ids.length)return msg("暂无待复核候选");
    if(!confirm("向 "+destination+" 发送 "+ids.length+" 张的现有标注、标签和评分"+(mode==="vision"?"及图片预览":"（无图片）")+"？可能产生费用。"))return;
    for(const index of ids){
      if(!dialog.open||$("scope").value!==scope||$("mode").value!==mode) return msg("已停止后续发送");
      msg("复核 "+(index+1));
      const r=await api(root+"/review",{job_id:tagJob.job_id,index,mode,destination});
      cards[index].querySelector(".advice").textContent=r.advice;
    }
    msg("复核完成，建议未写入");
  });
})();
