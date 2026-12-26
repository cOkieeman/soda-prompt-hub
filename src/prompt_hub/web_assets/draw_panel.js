(() => {
  "use strict";
  const panel = document.createElement("section");
  panel.id = "sodaDrawPanel";
  panel.hidden = true;
  panel.setAttribute("aria-label", "抽詞");
  panel.setAttribute("role","dialog");
  document.body.append(panel);
  const $ = selector => panel.querySelector(selector);
  const esc = value => String(value ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const labels = {
    all:"全部",all_pure_2d:"全部純 2D",probe_15:"精選試抽",cinema_style:"電影構圖",photobook_magazine:"寫真與畫報",anime_in_real:"破次元日常",
    candid_air:"空氣感抓拍",magazine_editorial:"雜誌畫報",duo_life:"雙人生活",decenter_anti:"反套路構圖",empty_worlds:"無人空鏡",
    fantasy_spectacle:"奇幻世界",geometry_depth:"幾何透視",material_still_life:"材質靜物",miniatures:"微縮異想",narrative_stills:"敘事劇照",poster:"海報",
    home_intimate:"居家",street_crowd:"街道人群",transit_public:"公共交通",casual:"日常",street:"街頭",office:"職場",elegant:"優雅",eastern:"東方",fantasy:"奇幻",scifi:"科幻",sport:"運動",
    urban:"都市",interior:"室內",nature:"自然",water:"水域",minimal:"極簡",standing:"站姿",seated:"坐姿",motion:"動態",portrait:"肖像",
    warm:"溫柔",calm:"平靜",strong:"強烈",playful:"俏皮",outfit:"服裝",pose:"姿勢",expression:"表情",background:"背景",lighting:"光影",
    action:"動作",environment:"環境",hair:"髮型",layout_camera:"鏡頭",shot_framing:"取景",color_lighting:"色彩光線",painterly_medium:"繪畫媒介"
  };
  const modes=[["整句","Soda"],["自由搭配","Wildcard V2"],["插入詞庫","Wildcard"],["標籤篩選","Raffle"]];
  const angles={front:"正面",diag:"斜側面",side:"側面",high:"俯視",low:"仰視"};
  const slots=["角色","服裝","動作","場景","光影"];
  const levels={use_general:"一般",use_sensitive:"敏感",use_questionable:"限制級",use_explicit:"成人"};
  const advanced={filter_out_tags:"從結果移除標籤",exclude_tag_categories:"排除標籤類別"};
  const btn=(id,label,cls="",extra="")=>'<button type="button" class="'+cls+'" data-do="'+id+'" '+extra+'>'+label+'</button>';
  const select=(name,options,val)=>'<select aria-label="'+name+'" data-key="'+name+'">'+options.map(([v,l])=>'<option value="'+esc(v)+'" '+(v===val?'selected':'')+'>'+esc(l)+'</option>').join("")+'</select>';
  const row=(name,inner)=>'<div class="dp-row"><span>'+name+'</span>'+inner+'</div>';
  const ref=k=>k?'__'+k+'__':'';
  const body=()=>document.getElementById("studioBody");
  const api=async(path,data)=>{
    const res=await fetch("/api/studio/draw-panel/"+path,data?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)}:{});
    const json=await res.json();
    if(!res.ok) throw Error(json.detail||"無法讀取資料");
    return json;
  };
  let s, opener, serial=0, lastMode=0, poseGroups;
  function position(){
    if(panel.hidden)return;
    const left=opener.closest(".studio-editor")?.getBoundingClientRect();
    if(!left?.width||window.SodaStudio.current().project?.project_id!==s.project){ close();return; }
    const top=Math.max(8,Math.min(left.top,innerHeight-520));
    const x=innerWidth-left.right>770?left.right+12:10;
    Object.assign(panel.style,{left:x+"px",top:top+"px",right:Math.max(10,innerWidth-left.left-left.width-1800)+"px",bottom:innerHeight-top>630?"68px":"8px"});
  }
  function close(){
    serial++;panel.hidden=true;panel.replaceChildren();
    opener?.setAttribute("aria-expanded","false");
    opener?.focus({preventScroll:true});
  }
  function fail(e){const node=$(".dp-error");if(node)node.textContent=e.message||String(e);}
  function families(){
    return ["anima","moss","krea2","minimax"].filter(f=>s.keys.some(k=>k.startsWith("soda_"+f+"/")));
  }
  function configure(){
    const dialect=s.family==="anima"?"tags":"nl";
    s.base="soda/"+dialect+"/";
    s.extra="soda_parts/"+dialect+"/";
    s.full="soda_"+s.family+"/";
    s.slotKeys=["",s.base+"outfit",s.base+"pose",s.base+"background",s.extra+"lighting"];
    s.locked=[null,null,null,null,null];s.pose=null;
    s.topic="all_pure_2d";s.category="all";s.wide=false;
  }
  async function open(button){
    if(!panel.hidden){close();return;}
    const project=window.SodaStudio.current().project;
    if(!project)return;
    const r=project.studio;
    const wf=document.getElementById("studioWorkflow")?.selectedOptions[0]?.textContent||"";
    opener=button;button.setAttribute("aria-expanded","true");
    const current=++serial;
    s={project:project.project_id,mode:lastMode,keys:[],personal:[],before:body().value,start:body().selectionStart,end:body().selectionEnd,
      family:(wf.match(/anima|moss|krea2|minimax/i)?.[0]||r.wildcard_v2.family||"anima").toLowerCase(),
      seed:Number(r.text_seed)||0,batch:"fixed",raffle:{...r.raffle},group:"outfit",search:"",page:0,series:"",posePage:0,poseSearch:"",poseType:"",insertKey:""};
    panel.hidden=false;position();panel.innerHTML='<div class="dp-head">載入詞庫…'+btn("close","×")+'</div>';
    try{
      const data=await api("pools");if(serial!==current)return;
      Object.assign(s,data);
      configure();render();$(".dp-nav .dp-active")?.focus();
    }catch(e){if(serial===current)panel.innerHTML='<div class="dp-head">'+esc(e.message)+btn("close","×")+'</div>';}
  }
  function fullMode(){
    const list=s.keys.filter(k=>k.startsWith(s.full)).map(k=>k.slice(s.full.length));
    const topics=[...new Set(list.map(k=>k.split("/")[0]))];
    if(!topics.includes(s.topic))s.topic=topics[0]||"";
    const opts=list.filter(k=>k.startsWith(s.topic+"/")&&!k.endsWith("_21x9")).map(k=>k.split("/")[1]);
    if(!opts.includes(s.category))s.category=opts[0]||"";
    const pool=s.topic+(s.category?"/"+s.category:"");
    const wide=list.includes(pool+"_21x9");
    if(!wide)s.wide=false;
    s.fullKey=pool?s.full+pool+(s.wide?"_21x9":""):"";
    return '<h3>整句抽取</h3>'+row("素材庫","Soda 自有母庫")+
      row("主題",select("topic",topics.map(k=>[k,labels[k]||k]),s.topic))+
      (opts.length?row("分類",select("category",opts.map(k=>[k,labels[k]||k]),s.category)):"")+
      (wide?row("畫幅",select("wide",[["no","跟隨畫布"],["yes","21:9 寬幅構圖"]],s.wide?"yes":"no")):"");
  }
  function slotOptions(i){
    if(!i)return [["","沿用正文"],["-","不加入"]];
    const group=["","outfit","pose","background","lighting"][i];
    const choices=s.keys.filter(k=>k===s.base+group||k.startsWith(s.base+group+"/")||
      (k.startsWith(s.extra)&&[[],["outfit"],["action"],["environment"],["lighting","color_lighting"]][i].includes(k.split("/").pop())));
    return [...choices.map(k=>[k,(k.startsWith(s.extra)?"V2 · ":"")+(k===s.base+group?"全部":labels[k.split("/").pop()]||k)]),["-","不加入"]];
  }
  function mixMode(){
    return '<h3>抽取內容 <small>鎖定後保留</small></h3>'+slots.map((title,i)=>{
      const opts=slotOptions(i);
      if(!opts.some(([k])=>k===s.slotKeys[i]))s.slotKeys[i]=opts[0][0];
      const pose=i===2&&s.pose;
      const lock=s.locked[i]!=null;
      const lockIcon='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M8 10V7a4 4 0 0 1 8 0'+(lock?'v3':'')+'M6 10h12v11H6ZM12 14v3"/></svg>';
      return row(title,(pose?'<img class="dp-mini" src="'+imageUrl(s.pose)+'"><div class="dp-fill">'+esc(s.pose.name)+'<small>'+angles[s.pose.angle]+'</small></div>':select("slot"+i,opts,s.slotKeys[i]))+
       (i===2?btn("poses",pose?"更換":"選動作 ›")+(pose?btn("clearPose","×","","aria-label=移除動作"):""):"")+
       (pose?"":btn("lock"+i,lockIcon,lock?"dp-on":"",'aria-label="鎖定'+title+'" aria-pressed="'+lock+'"')))+
       (pose?'<textarea aria-label="動作描述" data-key="poseText" rows="2">'+esc(s.pose.text)+'</textarea>':"");
    }).join("");
  }
  function insertMode(){
    let items=s.group==="personal"?s.personal:s.keys.filter(k=>s.group==="all"||k.startsWith(s.base+s.group+"/"));
    const display=k=>labels[k.split("/").pop()]||k;
    items=items.filter(k=>(k+" "+display(k)).toLowerCase().includes(s.search.toLowerCase()));
    const pages=Math.max(1,Math.ceil(items.length/6));
    s.page=Math.max(0,Math.min(s.page,pages-1));
    s.visible=items.slice(s.page*6,s.page*6+6);
    if(!s.visible.includes(s.insertKey))s.insertKey=s.visible[0]||"";
    return '<h3>選擇詞庫</h3><input type="search" data-key="search" placeholder="搜尋名稱或詞庫路徑" value="'+esc(s.search)+'"><div class="dp-tags">'+
      ["outfit","pose","expression","background","personal","all"].map(k=>btn("group:"+k,labels[k]||(k==="personal"?"我的詞庫":"全部"),k===s.group?"dp-on":"")).join("")+'</div>'+
      s.visible.map((k,i)=>btn("pick"+i,esc(display(k))+(display(k)!==k?'<small>'+esc(k)+'</small>':''),"dp-item "+(k===s.insertKey?"dp-on":""))).join("")+
      pager("insert",s.page,pages,items.length);
  }
  function pager(kind,page,total,count){return '<div class="dp-pages"><small>'+count+' 組</small>'+btn(kind+"Prev","‹","",page<=0?"disabled":"")+' '+(page+1)+' / '+total+' '+btn(kind+"Next","›","",page+1>=total?"disabled":"")+'</div>';}
  function raffleText(key,title){
    return '<label class="dp-field">'+title+'<input data-key="r:'+key+'" value="'+esc(s.raffle[key])+'" placeholder="以逗號分隔標籤"></label>';
  }
  function filterMode(){
    return '<h3>標籤篩選 <small>本機 Raffle</small></h3><div class="dp-tags">'+Object.entries(levels).map(([k,l])=>btn("level:"+k,l,s.raffle[k]?"dp-on":"",'aria-pressed="'+!!s.raffle[k]+'"')).join("")+'</div>'+
      raffleText("taglists_must_include","必須包含")+raffleText("exclude_taglists_containing","排除含以下標籤的組合");
  }
  function imageUrl(p,full=false){return "/api/studio/draw-panel/poses/"+encodeURIComponent(p.id+"_"+p.angle)+(full?"?full=true":"");}
  function poseText(g){
    const words={"坐姿":"sitting","站姿":"standing","跪姿":"kneeling","卧姿":"lying down","蹲姿":"squatting","侧坐·鸭子坐":"sitting sideways","前倾":"leaning forward","后仰·反弓":"leaning back","扭转":"twisted torso"};
    const view={front:"front view",diag:"three-quarter view",side:"side view",high:"from above",low:"from below"};
    const cues=[[/托腮/,"chin resting on hand"],[/一侧膝盖|单膝/,"one knee raised"],[/抱膝/,"hugging knees"],[/后仰|后倚/,"leaning back"],[/回望/,"looking over shoulder"],[/叉腰/,"hands on hips"],[/脑后/,"hands behind head"],[/双手后撑/,"supporting body with both hands behind"],[/单手支撑/,"supporting body with one hand"],[/侧卧/,"lying on side"],[/仰卧/,"lying on back"],[/俯卧/,"lying face down"],[/牵手/,"holding hands"],[/拥抱/,"hugging"]];
    const details=cues.filter(([pattern])=>pattern.test(g.name)).map(x=>x[1]);
    return [words[g.category]||g.category,...(details.length?details:[g.name]),view[g.angle]].join(", ");
  }
  async function poses(){
    const req=++serial;
    try{
      poseGroups??=await api("poses");if(req!==serial)return;
      const first=poseGroups.find(g=>g.id.startsWith("full_single"))||poseGroups[0];
      if(!first)throw Error("動作庫為空");
      s.series=s.pose?.series||s.series||first.series;
      s.previewPose=s.pose?{...s.pose}:null;
      s.posePage=0;s.poseSearch="";s.poseType=s.pose?.category||"";
      renderPoses();
    }catch(e){if(req===serial)fail(e);}
  }
  function renderPoses(){
    const series=[...new Set(poseGroups.map(x=>x.series))].sort((a,b)=>Number(b.includes("常规"))-Number(a.includes("常规")));
    const group=poseGroups.filter(x=>x.series===s.series);
    const cats=[...new Set(group.map(x=>x.category))];
    const matches=group.filter(x=>(!s.poseType||x.category===s.poseType)&&(x.name+x.id).toLowerCase().includes(s.poseSearch.toLowerCase()));
    const pages=Math.max(1,Math.ceil(matches.length/12));
    s.posePage=Math.max(0,Math.min(s.posePage,pages-1));
    s.poseRows=matches.slice(s.posePage*12,s.posePage*12+12);
    if(!matches.some(x=>x.id===s.previewPose?.id))s.previewPose=matches.length?{...matches[0],angle:"front"}:null;
    const g=s.previewPose;
    panel.innerHTML='<div class="dp-head">'+btn("back","‹ 返回抽詞","dp-back")+'<b>動作參考</b><small>'+poseGroups.length+' 組</small><input type="search" data-key="poseSearch" placeholder="搜尋動作或編號" value="'+esc(s.poseSearch)+'">'+btn("close","×","dp-x")+'</div>'+
      '<div class="dp-posegrid"><div class="dp-browser"><div class="dp-nav">'+series.map((k,i)=>btn("series"+i,esc(k.replace("·常规姿势","")),s.series===k?"dp-active":"")).join("")+'</div>'+
      '<div class="dp-tools">'+select("poseType",[["","全部姿勢"],...cats.map(k=>[k,k])],s.poseType)+pager("pose",s.posePage,pages,matches.length)+'</div>'+
      '<div class="dp-tiles">'+s.poseRows.map((x,i)=>btn("pose:"+i,'<img src="'+imageUrl({...x,angle:g?.id===x.id?g.angle:"front"})+'"><span>'+esc(x.name)+'</span>',g?.id===x.id?"dp-chosen":"",'title="'+esc(x.name)+'"')).join("")+'</div></div>'+
      '<div class="dp-detail">'+(g?'<h3>'+esc(g.name)+'<small>'+esc(g.id.split("_").pop())+'</small></h3><img class="dp-large" src="'+imageUrl(g,true)+'"><div class="dp-angles">'+
      Object.entries(angles).map(([k,v])=>btn("angle:"+k,(g.angles.includes(k)?'<img src="'+imageUrl({...g,angle:k})+'">':'')+v,k===g.angle?"dp-chosen":"",g.angles.includes(k)?"":"disabled")).join("")+'</div><div class="dp-actions">'+btn("back","取消")+btn("usePose","選用並返回","dp-go")+'</div>':'沒有符合的動作')+'</div></div>';
    s.seriesList=series;
  }
  function template(){
    if(s.mode===0)return [ref(s.fullKey)];
    if(s.mode===1)return s.slotKeys.map((k,i)=>{
      if(i===2&&s.pose)return s.pose.text.trim();
      if(s.locked[i]!=null)return s.locked[i];
      if(k==="-")return "";
      return i?ref(k):s.before;
    });
    if(s.mode===2)return [ref(s.insertKey)];
    return [""];
  }
  function insert(text){
    const a=s.before.slice(0,s.start),b=s.before.slice(s.end);
    return a+(a&&!/[\s,]$/.test(a)?", ":"")+text+(b&&!/^[\s,]/.test(b)?", ":"")+b;
  }
  function stale(){
    serial++;s.pieces=null;
    if($('[data-do="apply"]'))$('[data-do="apply"]').disabled=true;
    if($(".dp-text"))$(".dp-text").textContent="按「再抽一次」更新預覽";
    if($(".dp-error"))$(".dp-error").textContent="";
  }
  async function draw(next=false){
    stale();const req=serial;
    if(next)s.seed=(s.seed+1)%9007199254740991;
    if($('[data-key="seed"]'))$('[data-key="seed"]').value=s.seed;
    const parts=template();
    if(!parts.some(Boolean)&&s.mode!==3){fail(Error("沒有可用內容，請選擇詞庫或檢查本機設定。"));return;}
    $(".dp-text").textContent="抽取中…";
    const again=$('[data-do="again"]');again.disabled=true;
    try{
      const data=await api("preview",{seed:s.seed,parts,raffle:s.mode===3?s.raffle:null});
      if(req!==serial)return;
      s.pieces=data.pieces;
      $(".dp-text").innerHTML=s.pieces.map((x,i)=>x.trim()?(s.mode===1&&(s.locked[i]!=null||i===2&&s.pose)?'<mark>'+esc(x)+'</mark>':esc(x)):"").filter(Boolean).join(", ");
      if(s.mode===2)$(".dp-insert").textContent=insert(parts[0]);
      $('[data-do="apply"]').disabled=false;
    }catch(e){if(req===serial){$(".dp-text").textContent="";fail(e);}}
    finally{again.disabled=false;}
  }
  function render(auto=true){
    const left=[fullMode,mixMode,insertMode,filterMode][s.mode]();
    const batch=s.mode===2?"":row("批次",select("batch",[["fixed","只用這次結果"],["new_text","每張重新抽詞"],["same_text","同組詞換出圖種子"]],s.batch));
    const heading=s.mode===2?"插入預覽":s.mode===0?"整句預覽":"正文預覽";
    const apply=s.mode===2?"插入游標處":s.batch==="fixed"?"替換正文":"套用批次";
    panel.innerHTML='<div class="dp-head"><b>抽詞</b>'+select("family",["anima","moss","krea2","minimax"].map((v,i)=>[v,["Anima","MOSS","Krea2","MiniMax"][i]]),s.family)+btn("close","×","dp-x",'aria-label="關閉"')+'</div>'+
      '<div class="dp-nav">'+modes.map(([title,sub],i)=>btn("mode"+i,title+' <small>'+sub+'</small>',s.mode===i?"dp-active":"")).join("")+'</div>'+
      '<div class="dp-main"><div class="dp-controls">'+left+batch+'<details '+(s.advanced?'open':'')+'><summary>高級設定</summary>'+
      '<label class="dp-field">抽詞種子<input type="number" min="0" data-key="seed" value="'+s.seed+'"></label>'+
      (s.mode===3?Object.entries(advanced).map(([k,v])=>raffleText(k,v)).join(""):"")+btn("legacy","開啟原有隨機詞設定")+'</details></div>'+
      '<div class="dp-preview"><h3>'+heading+'<small>僅預覽</small></h3><div class="dp-copy">'+(s.mode===2?'<small>正文中的位置</small><div class="dp-insert"></div><small>本次展開</small>':'')+
      '<div class="dp-text" data-i18n-ignore aria-live="polite"></div></div><div class="dp-error" role="alert"></div><small>'+
      (s.mode===2?"只插入詞庫引用，生成時重新展開。":s.batch!=="fixed"?"套用抽詞規則和種子，保留其他提示詞欄位。":s.mode===1&&s.pose?"已固定動作與視角。只使用動作描述，不會上傳圖片。":"只替換正文，保留主題、負面詞與後綴。")+
      '</small><div class="dp-actions">'+btn("again","再抽一次")+btn("apply",apply,"dp-go","disabled")+'</div></div></div>';
    if(auto)draw();else stale();
  }
  function apply(){
    if(!s.pieces)return;
    const project=window.SodaStudio.current().project;
    if(project?.project_id!==s.project||body().value!==s.before){fail(Error("正文已變更，請關閉後重新開啟抽詞，避免覆蓋新內容。"));return;}
    const r=project.studio, dynamic=s.batch!=="fixed"&&s.mode!==2;
    const text=s.mode===2?insert(template()[0]):(dynamic?template():s.pieces).filter(Boolean).join(", ");
    const locked_values={...r.locked_values};delete locked_values.body;
    const fields={body:text,locked_values,locks:{...r.locks,body:false},wildcard_v2:{...r.wildcard_v2,enabled:false},
      text_mode:dynamic&&s.mode===3?"raffle":s.mode===2||dynamic?"wildcard":"manual"};
    if(dynamic)Object.assign(fields,{batch_mode:s.batch,text_seed:s.seed,text_seed_mode:"increment"});
    if(s.mode===3)fields.raffle={...s.raffle};
    window.SodaStudio.setFields(fields);close();body().focus({preventScroll:true});
  }
  panel.addEventListener("click",e=>{
    const action=e.target.closest("[data-do]")?.dataset.do;if(!action)return;
    if(action==="close"){close();return;}
    if(action==="legacy"){close();const old=document.querySelector("#creationRandom");old.open=true;old.scrollIntoView({block:"nearest"});return;}
    if(action==="again"){draw(true);return;}
    if(action==="apply"){apply();return;}
    if(action==="poses"){poses();return;}
    if(action==="back"){render();return;}
    if(action==="usePose"){
      const g=s.previewPose;s.pose={...g,text:poseText(g)};s.locked[2]=null;render();return;
    }
    if(action==="clearPose"){s.pose=null;s.locked[2]=null;}
    if(action.startsWith("series")){s.series=s.seriesList[Number(action.slice(6))];s.poseType="";s.posePage=0;s.previewPose=null;renderPoses();return;}
    if(action.startsWith("angle:")){s.previewPose.angle=action.slice(6);renderPoses();return;}
    if(action.startsWith("pose:")){s.previewPose={...s.poseRows[Number(action.slice(5))],angle:"front"};renderPoses();return;}
    if(action==="posePrev"||action==="poseNext"){s.posePage+=action==="posePrev"?-1:1;s.previewPose=null;renderPoses();return;}
    if(action.startsWith("mode"))s.mode=lastMode=Number(action.slice(4));
    if(action.startsWith("group:")){s.group=action.slice(6);s.page=0;}
    if(action.startsWith("pick"))s.insertKey=s.visible[Number(action.slice(4))];
    if(action==="insertPrev"||action==="insertNext")s.page+=action==="insertPrev"?-1:1;
    if(action.startsWith("lock")){
      const idx=Number(action.slice(4));
      if(s.locked[idx]!=null)s.locked[idx]=null;
      else if(s.pieces?.[idx])s.locked[idx]=s.pieces[idx];
      else {fail(Error("請先抽取有效內容"));return;}
    }
    if(action.startsWith("level:")){const key=action.slice(6);s.raffle[key]=!s.raffle[key];render(false);return;}
    render(s.mode!==3);
  });
  panel.addEventListener("change",e=>{
    const key=e.target.dataset.key,v=e.target.value;
    if(!key||!e.target.matches("select"))return;
    if(key.startsWith("slot")){const idx=Number(key.slice(4));s.slotKeys[idx]=v;s.locked[idx]=null;}
    else if(key==="poseType"){s.poseType=v;s.posePage=0;s.previewPose=null;renderPoses();return;}
    else if(key==="family"){s.family=v;configure();}
    else if(key==="wide")s.wide=v==="yes";
    else s[key]=v;
    render(s.mode!==3);
  });
  panel.addEventListener("input",e=>{
    const key=e.target.dataset.key,v=e.target.value;
    if(!key||e.isComposing||e.target.matches("select"))return;
    if(key==="search"||key==="poseSearch"){
      const at=e.target.selectionStart;s[key]=v;
      if(key==="search"){s.page=0;render();}else{s.posePage=0;s.previewPose=null;renderPoses();}
      const input=$('[data-key="'+key+'"]');input.focus();input.setSelectionRange(at,at);return;
    }
    if(key.startsWith("r:"))s.raffle[key.slice(2)]=v;
    if(key==="poseText")s.pose.text=v;
    if(key==="seed")s.seed=Math.max(0,Math.min(Number.MAX_SAFE_INTEGER,Math.trunc(Number(v)||0)));
    stale();
  });
  panel.addEventListener("toggle",e=>{if(e.target.matches("details")&&panel.contains(e.target))s.advanced=e.target.open;},true);
  document.addEventListener("keydown",e=>{
    if(panel.hidden||e.key!=="Escape")return;
    e.stopPropagation();if($(".dp-posegrid"))render();else close();
  },true);
  window.addEventListener("resize",position);
  document.addEventListener("click",e=>{
    if(!panel.hidden&&e.target.closest(".app-nav, [data-view], .studio-engine-tabs, #creationCollapse"))close();
  });
  window.SodaDrawPanel={open,close};
})();