window.mountArtistGallery = ({api,root,esc,link}) => {
  const host=document.querySelector("#onlineGalleryHost");
  if(!host)return;
  const source=document.getElementById("onlineSource");
  const grid=document.getElementById("onlineGrid");
  source.closest("label").hidden=true;
  const ui=host.attachShadow({mode:"open"});
  const $=id=>ui.getElementById(id);
  const style=document.createElement("style");
  style.textContent=`
    #onlineGalleryHost{padding:0}
    #onlineGalleryHost #onlineGalleryForm [hidden]{display:none!important}
    #galleryPage:has(#onlineGalleryHost:not([hidden]))>.gallery-heading{display:flex}
    #onlineGalleryHost #onlineGalleryForm{display:flex;flex-wrap:wrap;padding:12px 0;gap:10px}
    #onlineGalleryForm .online-feed-buttons{flex:1 1 70%}
    #onlineGalleryForm #onlineQueryField,#onlineGalleryForm #onlineRemoteUserField{flex:1 1 180px}
    #onlineGalleryForm #onlineCodexField{max-width:min(100%,255px)}
    #onlineGalleryHost #onlineGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,var(--tile,205px)),1fr));gap:16px 12px;padding:0;margin:15px 0}
    #onlineGrid .gallery-card{background:transparent;border:0;min-width:0}
    #onlineGrid .gallery-image-button{background:var(--paper-deep);display:block;width:100%}
    #onlineGrid .gallery-image-button img{object-fit:cover;object-position:center 16%}
    #onlineGrid .gallery-image-button[aria-current=true]{outline:2px solid #d7e455;outline-offset:2px}
    #onlineGrid .gallery-card-body{display:flex;gap:6px;align-items:center;padding:8px 0 0;min-width:0}
    #onlineGrid .gallery-card-body strong{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;font-size:13px}
    #onlineGrid .gallery-card-body small{display:none}
    #onlineGrid .promptExcerpt{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:7;overflow:hidden;text-align:left;overflow-wrap:anywhere;padding:0 18px;line-height:1.8;font-size:13px;color:#d1cebe}
    #onlineGrid .gallery-card-body button{padding:2px 6px;min-height:0;font-size:12px}
    #onlineGalleryHost #onlineGrid .gallery-image-button{aspect-ratio:4/5;overflow:hidden;padding:0}
    #onlineGrid .gallery-image-button img{width:100%;height:100%}
    #onlineGrid .gallery-image-button:focus-visible{outline:2px solid var(--acid);outline-offset:2px}
    #onlineGrid .gallery-card-body button{border:none;background:none;color:var(--muted)}
    #onlineGrid .gallery-card-body button:hover{color:var(--ink)}
    #onlineGrid .gallery-image-button .promptExcerpt{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:5px;height:100%;padding:14px;background:var(--paper-deep);color:var(--ink);line-height:1.55;font:14px/1.5 var(--font-ui)}
    #onlineGrid .promptExcerpt b{font:600 12px var(--font-ui);color:var(--muted);margin-bottom:6px}
    #onlineGrid .promptExcerpt span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #onlineGrid .promptExcerpt small{color:var(--muted)}
    @media(max-width:650px){#onlineGalleryHost #onlineGrid{grid-template-columns:repeat(2,minmax(0,1fr))}}
    @media(prefers-reduced-motion:no-preference){
      #onlineGrid .gallery-image-button img{transition:transform .35s cubic-bezier(.2,.75,.25,1)}
      #onlineGrid .gallery-image-button:hover img{transform:scale(1.035)}
    }
  `;
  document.head.append(style);
  ui.innerHTML=`<style>
  :host{--edge:#43453e;--lime:#d7e455;--quiet:#bcbcae;display:block;background:#1c1d19;color:#eeeadd;font:14px/1.5 "Segoe UI","Microsoft YaHei UI",sans-serif;color-scheme:dark}
  :host([hidden]),[hidden]{display:none!important}
  *{box-sizing:border-box}
  main{display:grid;grid-template-columns:210px minmax(0,1fr) 356px;border-top:1px solid var(--edge)}
  aside,article{background:#20211d;padding:20px;min-width:0}
  aside{border-right:1px solid var(--edge)}
  article{border-left:1px solid var(--edge);display:flex;flex-direction:column;gap:12px;overflow-wrap:anywhere}
  section{padding:18px 24px;min-width:0}
  h1,h2{margin:0;font-family:SimSun,serif;font-size:22px}
  h1{font-size:30px;overflow-wrap:anywhere}
  small,summary,label,#status{color:var(--quiet);font-size:13px}
  h4{font-size:12px;color:var(--quiet);font-weight:500;letter-spacing:1px;margin:22px 0 10px}
  button,input,select,textarea,a{border:1px solid var(--edge);background:transparent;color:inherit;font:inherit;padding:8px 11px;cursor:pointer;text-decoration:none}
  select,input,textarea{background:#2b2d26;min-width:0}
  input,textarea{cursor:text;width:100%}
  button:hover,a:hover,summary:hover{color:var(--lime);border-color:var(--lime)}
  button:disabled{opacity:.45;cursor:default}
  button.hot{background:#993622;color:white}button.primary{background:var(--lime);color:#171813;font-weight:bold}
  .line,form{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .push{margin-left:auto}
  form{flex-wrap:nowrap;gap:0;margin:18px 0}
  aside>button,aside>a,#sites button,#history button{display:flex;width:100%;text-align:left;border:0;align-items:center;gap:8px;overflow-wrap:anywhere}
  aside button.active{background:#393b31;box-shadow:inset 3px 0 var(--lime)}
  .brand{font:bold 13px Arial;width:20px;display:inline-grid;place-items:center;height:20px;background:#494c42;border-radius:3px;color:white}
  #sites button{padding:10px}
  #tabs{border-bottom:1px solid var(--edge);margin:12px 0 16px;gap:18px}
  #tabs button{color:var(--quiet);padding:10px 0;border:none;border-bottom:3px solid transparent}
  #tabs .active{color:white;border-color:#eeeadd}
  #grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr));gap:14px}
  .pic{position:relative}
  .pic button{padding:0;width:100%;display:block;aspect-ratio:1/1.03;background:#30322b;overflow:hidden}
  .pic img{height:100%;width:100%;object-fit:cover;object-position:center 16%;display:block}
  .pic .focus{outline:2px solid var(--lime);outline-offset:2px}
  input[type=checkbox]{accent-color:var(--lime);width:17px;height:17px;cursor:pointer;vertical-align:middle}
  .pic input{position:absolute;top:8px;left:8px;width:21px;height:21px}
  .pic em{position:absolute;bottom:10px;left:10px;background:#993622;color:white;padding:4px 8px;font:12px 'Microsoft YaHei';pointer-events:none}
  .cap{padding:8px 0;font-size:12px}
  .tray,.box{padding:12px;background:#2b2d26;border:1px solid var(--edge);margin-top:12px}
  .tray{position:sticky;bottom:0;z-index:1}
  .warn{background:#36251e;border:1px solid #8a4632;color:#ffbc93;padding:12px}
  .warn label{display:flex;color:inherit;align-items:center;gap:6px}
  .hero{height:200px;width:100%;object-fit:cover;object-position:center 10%}
  .score{height:26px;display:grid;grid-template-columns:1fr 78px 42px;gap:8px;align-items:center;font-size:13px}
  .score i{background:#44463d;height:5px}.score b{background:#c4cf68;display:block;height:100%}
  .score span{text-align:right;font-family:Consolas}
  article a,article button.nav{padding:3px;border:0}
  summary{cursor:pointer}
  #targets{display:grid;grid-template-columns:repeat(auto-fit,minmax(195px,1fr));gap:8px;margin:10px 0}
  #targets input:not([type=checkbox]){padding:5px}
  #status{overflow-wrap:anywhere;margin-top:6px}
  #detail{display:grid;gap:12px}
  hr{border:0;border-top:1px solid var(--edge);margin:20px 0}
  @media(max-width:1350px){main{grid-template-columns:186px minmax(0,1fr) 310px}#grid{grid-template-columns:repeat(2,minmax(0,1fr))}section,aside,article{padding:14px}}
  @media(max-width:980px){main{grid-template-columns:175px minmax(0,1fr)}article{grid-column:1/-1}.hero{object-fit:contain}}
  @media(max-width:650px){main{display:block}#sites{display:flex;flex-wrap:wrap}#sites button{width:auto}.tray{position:static}.cap small{display:none}}

  #catalogs button,#artistMode{display:flex;align-items:center;width:100%;border:none;text-align:left;gap:10px;padding:10px}
  #inspectBody{display:grid;gap:12px;min-width:0}
  #enlarge{padding:0;background:#171813;min-height:150px}
  #enlarge img{width:100%;max-height:365px;object-fit:contain;display:block}
  #inspectBody hr{margin:4px 0}
  aside,#inspector{position:sticky;top:0;align-self:start;max-height:100vh;overflow:auto}
  #browse{min-height:75vh}
  #browse h1{font-family:Georgia,SimSun,serif}
  @media(max-width:980px){aside,#inspector{position:static;max-height:none}#browse{min-height:0}}
  :host{--edge:var(--border-subtle,var(--line,rgba(232,229,217,.12)));--quiet:var(--text-secondary,var(--muted,#b2b3a4));background:var(--bg-app,var(--paper,#161814));color:var(--text-primary,var(--ink,#e8e5d9));color-scheme:inherit;font-family:var(--font-ui,system-ui,sans-serif)}
  aside,article{background:var(--bg-panel,var(--paper,#1b1d19));border-radius:4px;border:1px solid var(--edge)}
  select,input,textarea,.tray,.box{background:var(--bg-field,var(--field-bg,#151713));border-radius:4px;border:1px solid var(--border-default,var(--edge));color:inherit}
  button{border-radius:4px;transition:background-color .15s ease,border-color .15s ease,color .15s ease,transform .09s ease}
  button:not(:disabled):active{transform:scale(.985)}
  aside button.active{background:var(--bg-selected,#2d3127);color:var(--text-primary,var(--ink));box-shadow:inset 2.5px 0 var(--accent-citrus,#d7e455);border-radius:4px}
  #tabs .active,button:hover,a:hover,summary:hover{color:var(--text-primary,var(--ink));border-color:var(--border-strong,rgba(232,229,217,.28))}
  button.hot{background:var(--accent-primary,#9a321f);color:#fff8eb;border-color:transparent;font-weight:600}
  button.hot:hover{background:var(--accent-primary-hover,#b33c26);color:#fff8eb}
  button.primary{background:var(--accent-primary,#9a321f);color:#fff8eb;border-color:transparent;font-weight:600}
  button.primary:hover{background:var(--accent-primary-hover,#b33c26);color:#fff8eb}
  #browse h1{font-family:Georgia,"Songti SC",var(--font-ui,system-ui,sans-serif);font-size:20px;font-weight:600;letter-spacing:-.01em}
  #browse>.line{flex-wrap:wrap;gap:8px;align-items:center}
  #browseTools{display:flex;gap:6px;margin-left:auto;flex-wrap:wrap}
  #browseTools button{font-size:12.5px;padding:5px 10px;border:1px solid var(--border-default,var(--edge));background:var(--bg-surface,var(--paper-deep))}
  #browseTools button[aria-pressed=true]{background:var(--bg-selected,#2d3127);color:var(--text-primary,var(--ink));border-color:var(--accent-citrus-border,rgba(215,228,85,.4))}
  #inspector h2{font-size:15px;font-weight:650}
  #enlarge{border-radius:8px;overflow:hidden;border:1px solid var(--edge)}
  #enlarge img{max-height:min(44vh,460px)}
  #enlarge:has(img){overflow:hidden}
  #enlarge:not(:has(img)){display:none}
  @media(min-width:981px){
    #browse{padding:12px 14px}
    aside,#inspector{padding:12px}
    aside>h2{display:none}
    aside>h4:first-of-type{margin-top:2px}
  }
  main[data-columns]{
    display:grid;grid-template-columns:var(--soda-left) var(--soda-gap-left) minmax(0,1fr) var(--soda-gap-right) var(--soda-right);
    align-items:stretch;position:relative;
    height:calc(100dvh - var(--soda-nav-height, 52px) - 72px);min-height:500px;overflow:hidden
  }
  main[data-columns]>aside{grid-column:1;grid-row:1;height:100%;max-height:none;position:static;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
  main[data-columns]>section{grid-column:3;grid-row:1;max-width:100%;height:100%;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
  main[data-columns]>article{grid-column:5;grid-row:1;height:100%;max-height:none;position:static;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
  main[data-left-closed=true]>aside,main[data-right-closed=true]>article{display:none}
  main[data-columns] .line{flex-wrap:wrap}
  main[data-columns] #catalog,main[data-columns] #browse{min-height:0}
  main[data-columns] #catalog #grid{grid-template-columns:repeat(auto-fill,minmax(min(210px,100%),1fr))}
  main[data-columns] #review .score{grid-template-columns:auto minmax(0,1fr) 40px}
  main[data-columns] #browse{padding-inline:12px}
  </style><main><aside><h2>在线画廊</h2><h4>图库来源</h4><div id="catalogs"></div><hr>
  <button id="artistMode">▤　画师采集</button>
  <form id="search"><input id="query" placeholder="画师名或链接" required aria-label="画师名或链接"><button title="解析账号">→</button></form>
  <div id="artistSources"><div id="identity"></div><h4>作品来源</h4><div id="sites"></div></div>
  <hr><h4>采集管理</h4><button id="records">◷　采集记录</button><div hidden id="history"></div>
  <button id="compare">▣　重复图对比</button><a href="${root}/accounts" target="_blank" rel="noopener">♙　站点账号</a>
  </aside>
  <section id="browse"><div class="line"><h1 id="sourceName"></h1><small id="browseCount"></small>
    <div id="browseTools"><button id="tileSize" aria-pressed="false">大图</button></div></div><slot></slot></section>
  <article id="inspector"><div class="line"><h2>作品详情</h2><button id="browsePrev" class="push nav">〈</button><small id="browsePosition"></small><button class="nav" id="browseNext">〉</button></div><div id="inspectBody"></div></article>
  <section id="catalog"><div class="line"><h1 id="title">查找画师</h1><small id="count"></small><button id="filter" class="push">▽　筛选</button><button id="probe" class="hot">↻　探测新作</button></div>
  <div id="status" role="status">输入画师名或主页链接，解析后确认来源。</div>
  <div class="box" id="filters" hidden><b>确认来源与账号</b><div id="targets"></div>
  <div class="line"><label>每站 <input id="limit" type="number" min="1" max="60" value="6" style="width:70px"></label>
  <label>命令行分级 <select id="tier"><option>sfw</option><option>ecchi</option><option>mature_only</option><option>all</option></select></label>
  <label><input type="checkbox" id="training" checked>训练筛选</label>
  <label><input type="checkbox" id="exclude">排除遮挡</label>
  <label>起始日期 <input type="date" id="since"></label></div>
  <small>Pixiv 仅预览公开全年龄首图。X 需登录，未核验分级。命令行筛选仅用于其他站点。</small></div>
  <div class="line" id="tabs"></div><div id="grid"></div>
  <div class="line tray"><b id="total"></b><button id="toggle">全选</button>
  <button class="push" id="tag">本地六模型反推</button><button class="primary" id="collect">↓　采集原图</button></div></section>
  <article id="review"><div class="line"><h2>作品审核</h2><button id="prev" class="push nav">〈</button><small id="position"></small><button class="nav" id="next">〉</button></div>
  <div id="detail"></div><div style="margin-top:auto"><hr><div class="line"><small>仅更新 Anima 草稿</small><small class="push">AI 复核已关闭</small></div></div></article></main>`;

  const layout=ui.querySelector("main");
  const uiText=(cn,tw,en)=>({"zh-TW":tw,en})[document.documentElement.lang]||cn;
  function localizeTools(){
    $("tileSize").textContent=uiText("大图","大圖","Large");
    grid.querySelectorAll(".promptExcerpt b").forEach(el=>el.textContent=uiText("提示词配方","提示詞配方","Recipe"));
  }
  localizeTools();
  new MutationObserver(localizeTools).observe(document.documentElement,{attributes:true,attributeFilter:["lang"]});

  const desktop=matchMedia("(min-width: 801px)");
  let columns=null;
  function layoutMode(){
    const key=$("browse").hidden?"gallery.artist":"gallery.online";
    if(columns && desktop.matches && columns.key===key)return;
    columns?.destroy();
    columns=null;
    if(!desktop.matches||!window.SodaColumns)return;
    if(!ui.getElementById("sodaColumnsStyle"))ui.append(document.getElementById("sodaColumnsStyle").cloneNode(true));
    const artist=key==="gallery.artist";
    columns=window.SodaColumns.mount({
      key,root:layout,left:layout.querySelector("aside"),center:artist?$("catalog"):$("browse"),
      right:artist?$("review"):$("inspector"),widths:[artist?218:184,artist?356:()=>Math.round(Math.min(370,Math.max(292,innerWidth*.22)))],
      min:[172,258],centerMin:artist?540:670,collapse:"left",
      labels:[()=>uiText("来源","來源","Sources"),()=>artist?uiText("审核","審核","Review"):uiText("详情","詳情","Details")]
    });
  }
  desktop.addEventListener("change",layoutMode);
  window.addEventListener("soda-columns-ready",layoutMode);
  $("tileSize").onclick=()=>{
    const large=$("tileSize").getAttribute("aria-pressed")!=="true";
    $("tileSize").setAttribute("aria-pressed",String(large));
    grid.style.setProperty("--tile",large?"300px":"205px");
  };
  grid.addEventListener("dblclick",event=>{
    const card=event.target.closest(".gallery-image-button");
    if(card)card.closest(".gallery-card").querySelector(".gallery-card-body button")?.click();
  });
  const historyKey="hub.artist.gallery.v1";
  const records=()=>JSON.parse(localStorage.getItem(historyKey)||"[]");
  const label=s=>({pixiv:"Pixiv",twitter:"X",danbooru:"Danbooru",bluesky:"Bluesky",yandere:"Yande.re",safebooru_org:"Safebooru",quicktagcloud:"QuickTagCloud",gelbooru:"Gelbooru",aitag:"AI TAG",safebooru:"Safebooru"})[s]||s;
  const brand=s=>`<i class="brand" style="background:${({pixiv:"#0096ef",twitter:"#111",danbooru:"#315391",bluesky:"#168cff",quicktagcloud:"#965039",gelbooru:"#785b96",aitag:"#277477"})[s]||"#596750"}">${esc(label(s)[0])}</i>`;
  let items=[],artist="",site="",filter="",current,visible=[],busy=false,record,profile="balanced_f1";
  const selected=new Set();
  const msg=t=>$("status").textContent=t;
  const pct=v=>Math.round(v*100)+"%";
  const preview=r=>r.file?"/dataset-workspaces/"+encodeURIComponent(r.workspace)+"/original?relative_path="+encodeURIComponent(r.file.relative_path):root+"/preview/"+encodeURIComponent(r.probe)+"/"+r.index;
  async function run(fn){
    if(busy)return;
    busy=true;
    for(const el of ui.querySelectorAll("main"))el.inert=true;
    try{await fn()}catch(e){msg(e.message)}
    finally{busy=false;ui.querySelector("main").inert=false}
  }
  async function job(action,params){
    msg("正在提交任务…");
    let j=await api(root,{action,...params});
    while(["queued","running"].includes(j.status)){
      msg((j.progress_message||"等待处理")+" "+j.progress_current+" / "+j.progress_total);
      await new Promise(resolve=>setTimeout(resolve,700));
      j=await api("/api/jobs/"+j.job_id);
    }
    if(j.status!=="completed")throw Error(j.error||"任务中止");
    return j;
  }
  function remember(j){
    record.jobs.push(j.job_id);
    localStorage.setItem(historyKey,JSON.stringify([record,...records().filter(x=>x.jobs[0]!==record.jobs[0])].slice(0,20)));
  }
  function apply(j){
    const r=j.result;
    if(r.items){
      r.items.forEach((item,index)=>items.push({...item,index,probe:j.job_id}));
    }else if(r.saved){
      for(const file of r.saved){
        for(const item of items)if(item.id===file.id&&item.source===file.source&&item.probe===j.payload.probe){
          Object.assign(item,{file,workspace:r.workspace_id});
        }
      }
    }else if(r.rows){
      profile=r.profile;
      r.rows.forEach((row,i)=>{
        for(const item of items)if(item.workspace===r.workspace_id&&item.file?.sha256===row.sha256){
          Object.assign(item,{row,profile:r.profile,job:j.job_id,idx:i,draft:row.proposed,decision:""});
        }
      });
    }
  }
  function reset(name){
    artist=name;site=filter="";items=[];current=null;selected.clear();
    record={name,jobs:[]};$("history").hidden=true;
  }
  async function targets(values){
    const config=await api(root);
    $("targets").innerHTML=config.sources.map(s=>`<div><label><input type="checkbox" data-site="${esc(s)}" ${values[s]&&(s==="pixiv"||(!values.pixiv&&s==="danbooru"))?"checked":""}>${esc(label(s))}</label><input aria-label="${esc(label(s))} 账号" placeholder="账号或标签" value="${esc(values[s])}"></div>`).join("");
    $("identity").innerHTML="<b>"+esc(artist)+"</b><br><small>"+esc(values.twitter?"@"+values.twitter:values.canonical_tag||"")+"</small>";
  }
  const browse=$("browse");
  const catalog=$("catalog");
  const review=$("review");
  const inspector=$("inspector");
  function mode(artistMode){
    browse.hidden=inspector.hidden=artistMode;
    catalog.hidden=review.hidden=$("artistSources").hidden=!artistMode;
    $("artistMode").classList.toggle("active",artistMode);
    layoutMode();
    for(const el of $("catalogs").children)el.classList.toggle("active",!artistMode&&el.dataset.value===source.value);
  }
  function syncSource(){
    const name=source.selectedOptions[0]?.textContent||"在线画廊";
    $("sourceName").textContent=name;
    mode(false);
  }
  for(const option of source.options){
    const btn=document.createElement("button");
    btn.dataset.value=option.value;
    btn.innerHTML=brand(option.value)+esc(option.textContent);
    btn.onclick=()=>{
      if(source.value!==option.value){
        source.value=option.value;
        source.dispatchEvent(new Event("change",{bubbles:true}));
      }else syncSource();
    };
    $("catalogs").append(btn);
  }
  source.addEventListener("change",syncSource);
  $("artistMode").onclick=()=>{mode(true);$("query").focus()};
  $("search").addEventListener("submit",()=>mode(true));
  $("records").addEventListener("click",()=>mode(true));
  $("compare").addEventListener("click",()=>mode(true));
  syncSource();
  let rows=[],focusIndex=0;
  function show(index){
    focusIndex=index;
    const item=rows[index];
    const card=grid.querySelector('.gallery-image-button[data-online-open="'+index+'"]');
    grid.querySelector("[aria-current=true]")?.removeAttribute("aria-current");
    card?.setAttribute("aria-current","true");
    $("browsePosition").textContent=rows.length?(index+1)+" / "+rows.length:"";
    $("browseCount").textContent=rows.length?"本页 "+rows.length+" 件作品":"";
    const detail=$("inspectBody");
    if(!item){
      detail.innerHTML="<small>选择作品查看预览、来源和提示词。</small>";
      return;
    }
    const src=card?.querySelector("img")?.src;
    detail.innerHTML=`<button id="enlarge" title="打开作品详情">${src?'<img src="'+esc(src)+'" alt="'+esc(item.title)+'">':"查看作品详情"}</button>
      <div class="line"><b>${esc(item.title)}</b><small class="push">${esc(source.selectedOptions[0]?.textContent)}</small></div>
      <div class="line"><small>${esc(item.width&&item.height?item.width+" × "+item.height:"")}</small><small class="push">${link(item.source_url,"来源 ↗")}</small></div>
      <div class="line"><button id="openDetails" class="hot">查看详情</button><button id="favorite" class="push">${item.favorite?"取消收藏":"☆　本地收藏"}</button></div>
      <small>在详情中可查看大图、保存原图、反推或加入数据集。</small>
      ${item.prompt?'<hr><b>提示词</b><textarea readonly rows="7">'+esc(item.prompt)+'</textarea><button id="applyPrompt" class="primary">发送至创作台</button>':""}
      <small role="status" id="browseNotice"></small>`;
    $("enlarge").onclick=$("openDetails").onclick=()=>grid.querySelector('.gallery-card-body [data-online-open="'+index+'"]')?.click();
    if($("applyPrompt"))$("applyPrompt").onclick=()=>window.SodaWorkbench.applySlots({body:item.prompt});
    $("favorite").onclick=async e=>{
      const button=e.currentTarget,notice=$("browseNotice");
      button.disabled=true;
      try{
        await host.toggleFavorite(item);
        button.textContent=item.favorite?"取消收藏":"☆　本地收藏";
      }catch(error){notice.textContent=error.message}finally{button.disabled=false}
    };
  }
  function renderRecipe(el){
    if(!el)return;
    const item=rows[Number(el.parentElement.dataset.onlineOpen)];
    if(item?.prompt&&!item.pending){
      el.classList.add("promptExcerpt");
      const terms=item.prompt.split(/[,，\n]/).map(term=>term.trim()).filter(Boolean);
      const names=[...new Set(terms.map(term=>term.replace(/^(?:-?[\d.]+::)?(?:artist:)?/i,"").replace(/::$/,"").trim()).filter(Boolean))];
      el.dataset.i18nIgnore="";
      el.setAttribute("aria-label",item.prompt);
      const heading=document.createElement("b");
      heading.textContent=uiText("提示词配方","提示詞配方","Recipe");
      el.replaceChildren(heading);
      for(const name of names.slice(0,5)){
        const line=document.createElement("span");
        line.textContent=name;
        el.append(line);
      }
      if(names.length>5){
        const rest=document.createElement("small");
        rest.textContent="+ "+(names.length-5);
        el.append(rest);
      }
    }
  }
  host.galleryResults=list=>{
    rows=list;
    grid.querySelectorAll(".gallery-no-image").forEach(renderRecipe);
    show(0);
  };
  host.galleryUpdated=index=>{
    renderRecipe(grid.querySelector('[data-online-open="'+index+'"] .gallery-no-image'));
    if(index===focusIndex)show(index);
  };
  host.gallerySelect=(index,options)=>{
    if(!options?.keepClosed){
      if(!columns)inspector.scrollIntoView({block:"start"});
      else if(columns.isClosed("right"))columns.setClosed("right",false);
    }
    show(index);
  };
  for(const [id,step] of [["browsePrev",-1],["browseNext",1]])$(id).onclick=()=>{
    if(!rows.length)return;
    show((focusIndex+step+rows.length)%rows.length);
    grid.querySelector("[aria-current=true]")?.scrollIntoView({block:"nearest"});
  };
  show(0);
  $("filter").onclick=()=>run(async()=>{
    if(!$("targets").children.length)await targets({});
    $("filters").hidden=!$("filters").hidden;
  });
  $("search").onsubmit=e=>{
    e.preventDefault();
    run(async()=>{
      const query=$("query").value.trim();
      const r=(await job("resolve",{query})).result;
      reset(r.canonical_tag||query);
      await targets(r.resolved_targets);
      $("filters").hidden=false;render();
      msg("已解析 "+Object.keys(r.resolved_targets).length+" 个来源，请核对账号后探测。");
    });
  };
  $("probe").onclick=()=>run(async()=>{
    const inputs=[...$("targets").querySelectorAll(":checked")];
    if(!inputs.length){$("filters").hidden=false;if(!$("targets").children.length)await targets({});throw Error("请先解析画师或填入来源账号并勾选")}
    const limit=Number($("limit").value);
    if(!Number.isInteger(limit)||limit<1||limit>60)throw Error("每站请填 1–60");
    const pairs=inputs.map(el=>[el.dataset.site,el.parentElement.nextElementSibling.value.trim()]);
    if(pairs.some(([,v])=>!v))throw Error("请补全勾选的账号");
    reset(artist||pairs[0][1]);render();
    const errors=[];
    for(const web of [true,false]){
      const group=pairs.filter(([s])=>["pixiv","twitter"].includes(s)===web);
      if(!group.length)continue;
      try{
        const j=await job("probe",{web,targets:Object.fromEntries(group),limit,tier:$("tier").value,training:$("training").checked,exclude:$("exclude").checked,since:$("since").value});
        apply(j);remember(j);
        for(const s of j.result.failed)errors.push(label(s)+" "+(j.result.reasons[s]||"失败"));
      }catch(e){errors.push(e.message)}
    }
    $("filters").hidden=!errors.length;render();
    msg(errors.join(" · ")||(items.length?"勾选作品后采集原图。六模型反推会先采集所选原图。":"未找到作品，请核对账号与筛选。"));
  });
  $("records").onclick=()=>{
    const list=records();
    $("history").hidden=!$("history").hidden;
    $("history").innerHTML=list.map((x,i)=>`<button data-record="${i}">${esc(x.name)} · ${x.jobs.length} 步</button>`).join("")||"暂无记录";
    $("history").querySelectorAll("button").forEach(btn=>btn.onclick=()=>run(async()=>{
      const saved=list[btn.dataset.record];
      const jobs=await Promise.all(saved.jobs.map(id=>api("/api/jobs/"+encodeURIComponent(id))));
      reset(saved.name);record=saved;
      $("query").value=artist;
      await targets(Object.assign({},...jobs.map(j=>j.payload.targets||{})));
      jobs.forEach(apply);$("filters").hidden=true;render();msg("已载入采集记录 · 标注以数据集为准");
    }));
  };
  function render(){
    const sources=[...new Set(items.map(r=>r.source))];
    $("title").textContent=artist?artist+" 的作品":"查找画师";
    $("count").textContent=items.length?sources.length+" 个来源 · "+items.length+" 件作品":"";
    $("sites").innerHTML=["",...sources].map((s,i)=>`<button class="${s===site?"active":""}" data-source="${i}">${s?brand(s)+esc(label(s)):"▦　全部来源"}<small class="push">${items.filter(r=>!s||r.source===s).length}</small></button>`).join("");
    $("sites").querySelectorAll("button").forEach(b=>b.onclick=()=>{site=sources[b.dataset.source-1]||"";filter="";render()});
    const group=items.filter(r=>!site||r.source===site);
    const match=(r,k)=>!k||r.row?.recommendation===k;
    visible=group.filter(r=>match(r,filter));
    if(!visible.includes(current))current=visible[0];
    $("tabs").innerHTML=Object.entries({"":"全部作品",keep:"推荐保留",review:"疑似杂图",alternate:"重复备选"}).map(([k,v])=>`<button data-key="${k}" class="${filter===k?"active":""}">${v}　${group.filter(r=>match(r,k)).length}</button>`).join("");
    $("tabs").querySelectorAll("button").forEach(b=>b.onclick=()=>{filter=b.dataset.key;render()});
    $("grid").innerHTML=visible.map(r=>`<div><div class="pic"><button class="${r===current?"focus":""}"><img loading="lazy" src="${preview(r)}" alt="${esc(r.title||r.id)}"></button>
      <input type="checkbox" aria-label="选择 ${esc(r.id)}" ${selected.has(r)?"checked":""} ${r.image_url?"":"disabled"}>
      ${r.row?.conflicts.length?"<em>冲突待确认</em>":r.row?.screen_reason?"<em>待复核</em>":""}</div>
      <div class="line cap">${brand(r.source)}${esc(label(r.source))}${r.file?" ✓":""}<small class="push">${esc(r.width||"?")} × ${esc(r.height||"?")}</small></div></div>`).join("")||"<small style='grid-column:1/-1;padding:60px 0;text-align:center'>"+(items.length?"此分类暂无结果。反推后可按建议筛选。":"解析画师，选择来源后探测作品。")+"</small>";
    $("grid").querySelectorAll(".pic").forEach((el,i)=>{
      const r=visible[i];
      el.querySelector("button").onclick=()=>{current=r;render()};
      el.querySelector("input").onchange=e=>{if(e.target.checked)selected.add(r);else selected.delete(r);current=r;render()};
    });
    $("total").textContent="已选 "+selected.size+" 张";
    $("toggle").textContent=selected.size?"取消选择":"全选";
    $("tag").disabled=$("collect").disabled=!selected.size;
    detail();
  }

  $("toggle").onclick=()=>{
    if(selected.size)selected.clear();else visible.filter(r=>r.image_url).slice(0,60).forEach(r=>selected.add(r));
    render();
  };
  $("compare").onclick=()=>{
    const paths=new Set(items.map(r=>r.row?.preferred).filter(Boolean));
    if(!paths.size){msg("尚无重复组，请先对同批作品反推。");return}
    site=filter="";
    current=items.find(r=>r.row?.preferred);
    render();msg("选择备选图后，在右侧查看首选图。");
  };
  for(const [key,d] of [["prev",-1],["next",1]])$(key).onclick=()=>{
    if(visible.length){current=visible[(visible.indexOf(current)+d+visible.length)%visible.length];render()}
  };
  function detail(){
    const r=current, row=r?.row;
    $("position").textContent=(visible.indexOf(r)+1)+" / "+visible.length;
    $("detail").innerHTML=r?`<a href="${preview(r)}" target="_blank" rel="noopener"><img class="hero" src="${preview(r)}" alt="查看作品"></a>
    <div class="line"><b>${esc(r.title||label(r.source))}</b><small class="push">${esc(label(r.source))}　${link(r.source_url,"#"+r.id+" ↗")}</small></div>
    <div class="line"><small>${esc(r.width||"?")} × ${esc(r.height||"?")}　${esc(r.file?.relative_path.split(".").pop().toUpperCase()||r.rating)}</small><small class="push">${link(location.origin+preview(r),"查看原图")}</small></div>`:"";
    $("detail").insertAdjacentHTML("beforeend",`<div class="line box" style="margin:0"><b>六模型联合打标</b><select class="push" id="profile"><option value="balanced_f1">均衡复核</option><option value="high_precision_lora">训练高精度</option><option value="high_recall_search">检索高召回</option></select></div>`);
    $("profile").value=profile;
    $("profile").onchange=e=>{profile=e.target.value;msg("新策略在下次反推时生效。")};
    if(r?.image_url){
      const reverse=document.createElement("button");
      reverse.textContent="导入画廊并前往创作台反推";
      reverse.onclick=()=>run(async()=>{
        msg("正在校验原图并导入画廊…");
        const asset=await api(root+"/reference",{probe:r.probe,index:r.index});
        await window.SodaWorkbench.repair(asset.asset_id);
        const area=document.querySelector("#creationReverse");
        if(area)area.open=true;
        msg("已导入画廊");
      });
      $("detail").append(reverse);
    }
    if(!row){$("detail").insertAdjacentHTML("beforeend","<small>勾选作品并运行本地六模型反推后，可审核标签和冲突。</small>");return}
    const scores=Object.assign({},...Object.values(row.tags));
    const tags=row.proposed.split(", ").filter(Boolean).sort((a,b)=>scores[b]-scores[a]);
    const score=t=>`<div class="score"><span style="text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(t)}">${esc(t)}</span><i><b style="width:${pct(scores[t])}"></b></i><span>${pct(scores[t])}</span></div>`;
    const other=items.find(x=>x.workspace===r.workspace&&x.row?.path===row.preferred&&row.preferred);
    const conflicts=[...new Set(row.conflicts.flatMap(c=>c.tags))];
    $("detail").insertAdjacentHTML("beforeend",`
    ${row.screen_reason?"<small>"+esc(row.screen_reason)+"</small>":""}
    ${other?`<details open><summary>对比首选图</summary><img class="hero" src="${preview(other)}"></details>`:""}
    ${conflicts.length?`<div class="warn"><b>△ 标签冲突</b><p style="margin:5px 0">${esc(row.conflicts.map(c=>c.reason||c.rule_id).join(" · "))}</p>
      ${conflicts.map((t,i)=>`<label><input type="checkbox" data-conflict="${i}" ${r.draft.split(",").map(v=>v.trim()).includes(t)?"checked":""}>${esc(t)}<span class="push">${scores[t]==null?"":pct(scores[t])}</span></label>`).join("")}</div>`:""}
    <div><b>标签候选　${tags.length}</b> <small>${esc(({balanced_f1:"均衡复核",high_precision_lora:"训练高精度",high_recall_search:"检索高召回"})[r.profile])}</small>${tags.slice(0,5).map(score).join("")}
    <details><summary>查看全部及修改草稿</summary>${tags.slice(5).map(score).join("")}
    <p>原标注　${esc(row.before||"空")}</p><textarea id="draft" rows="6">${esc(r.draft)}</textarea></details></div>
    <div class="line"><button id="retain">保留原标注</button><button class="hot push" id="approve">✓　采纳所选</button></div><small id="decision">${esc(r.decision)}</small>`);
    $("draft").oninput=e=>{r.draft=e.target.value;ui.querySelectorAll("[data-conflict]").forEach(el=>el.checked=r.draft.split(",").map(t=>t.trim()).includes(conflicts[el.dataset.conflict]))};
    ui.querySelectorAll("[data-conflict]").forEach(el=>el.onchange=()=>{
      const tag=conflicts[el.dataset.conflict];
      const list=r.draft.split(",").map(t=>t.trim()).filter(t=>t&&t!==tag);
      if(el.checked)list.push(tag);
      $("draft").value=r.draft=list.join(", ");
    });
    $("retain").onclick=()=>{r.decision="已保留原标注，未写入";detail()};
    $("approve").onclick=()=>run(async()=>{
      if(!r.draft.trim())throw Error("不可用空候选覆盖原标注");
      if(row.before&&!confirm("将更新现有 Anima 草稿，确认已核对原标注？"))return;
      await api(root+"/approve",{job_id:r.job,index:r.idx,caption:r.draft});
      r.decision="已更新 Anima 草稿";detail();msg(r.decision);
    });
  }
  async function collect(tag){
    if(!selected.size||selected.size>60)throw Error("请选择 1–60 张");
    const chosen=[...selected],errors=[];
    for(const probe of new Set(chosen.filter(r=>!r.file).map(r=>r.probe))){
      try{
        const indices=chosen.filter(r=>r.probe===probe&&!r.file).map(r=>r.index);
        const j=await job("collect",{probe,indices});
        apply(j);remember(j);
        if(j.result.failed.length)errors.push(j.result.failed.length+" 张采集失败，可重新采集");
      }catch(e){errors.push(e.message)}
    }
    const saved=chosen.filter(r=>r.file);
    for(const workspace_id of new Set(saved.map(r=>r.workspace))){
      try{
        if(tag){
          const paths=[...new Set(saved.filter(r=>r.workspace===workspace_id).map(r=>r.file.relative_path))];
          const j=await job("tag",{workspace_id,paths,bundle:"v2_balanced6",profile});
          apply(j);remember(j);
          localStorage.setItem("artist-pipeline-"+workspace_id,j.job_id);
          if(j.result.failed_paths.length)errors.push("部分推理失败，请重试");
        }
      }catch(e){errors.push(e.message)}
    }
    filter="";current=chosen[0];site="";render();
    msg("已采集 "+saved.length+" 张"+(tag?" · "+saved.filter(r=>r.row).length+" 份候选 · 未写入标注":"")+"　"+errors.join(" · "));
  }
  $("collect").onclick=()=>run(()=>collect(false));
  $("tag").onclick=()=>run(()=>collect(true));
  render();
};
