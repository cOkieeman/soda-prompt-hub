/* Panels keep their own DOM, form state and scroll positions. Only preferred
   widths and explicit choices are saved; fitting a smaller window is temporary. */
(() => {
  "use strict";
  const sides = ["left","right"];
  const gap = 12;
  const clamp = (x,lo,hi) => Math.max(lo,Math.min(x,hi));
  const storageKey = key => "soda-columns-v1:" + key;
  const instances = new Map();
  const prefs = new Map();
  const text = (cn,tw,en) => ({"zh-TW":tw,en})[document.documentElement.lang] || cn;
  const panelNames = {
    "编辑":["編輯","Editor"],"历史":["歷史","History"],"会话":["會話","Chats"],"工具":["工具","Tools"],
    "筛选":["篩選","Filters"],"作品详情":["作品詳情","Details"],"词条详情":["詞條詳情","Entry"],
    "主线与子线":["主線與子線","Categories"],"服务列表":["服務列表","Services"],
    "来源筛选":["來源篩選","Filters"],"资料库状态":["資料庫狀態","Library"],
    "设备与任务":["裝置與任務","Devices"],"本机工具":["本機工具","Local tools"],
    "快速入口":["快速入口","Shortcuts"],"本地资料":["本機資料","Library"]
  };
  const labels = {
    left:()=>text("左栏","左欄","Left panel"), right:()=>text("右栏","右欄","Right panel"),
    focus:()=>text("专注","專注","Focus"), restore:()=>text("退出专注","退出專注","Exit focus"),
    reset:()=>text("恢复默认","恢復預設","Reset layout"),
    resize:()=>text("拖动调整，拖到边缘收起，双击恢复默认宽度，方向键微调","拖曳調整，拖至邊緣收起，按兩下恢復預設寬度，方向鍵微調","Drag to resize or fold at the edge, double-click to reset, or use the arrow keys"),
    show:()=>text("展开","展開","Show "), hide:()=>text("收起","收起","Hide ")
  };
  const icons = [
    '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M9 4v16M5.5 9v6"/>',
    '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M15 4v16M18.5 9v6"/>',
    '<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',
    '<path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/>'
  ];
  let active, dragging, frame = 0;
  const bar = document.createElement("div");
  bar.id = "sodaLayoutBar";
  bar.hidden = true;
  bar.dataset.i18nIgnore = "";
  bar.setAttribute("role","group");
  bar.innerHTML = ["left","right","focus","reset"].map((key,i) =>
    '<button type="button" data-layout-action="'+key+'"><svg viewBox="0 0 24 24" aria-hidden="true">'+icons[i]+'</svg><span></span></button>'
  ).join("");
  const nav=document.querySelector(".app-nav");
  const navSlot=document.querySelector("#appNavLayoutSlot");
  if (navSlot) {
    bar.dataset.docked = "nav";
    navSlot.append(bar);
  } else {
    nav.after(bar);
  }
  let navFrame = 0;
  const navSize=new ResizeObserver(()=>{
    if (navFrame) return;
    navFrame = requestAnimationFrame(() => {
      navFrame = 0;
      const height = nav.offsetHeight;
      if (height > 0 && nav.parentElement) {
        nav.parentElement.style.setProperty("--soda-nav-height", height + "px");
      }
    });
  });
  navSize.observe(nav);
  const buttons = Array.from(bar.children);
  const put = (el,word) => { if(el.textContent!==word)el.textContent=word; };

  function drawBar(instance) {
    bar.hidden = !instance;
    active = instance;
    if(!instance){delete bar.dataset.layoutKey;return}
    bar.dataset.layoutKey = instance.key;
    bar.setAttribute("aria-label",text("页面布局","頁面配置","Page layout"));
    buttons.forEach((button,i)=>{
      const expanded = i<2 && !instance.isClosed(sides[i]);
      const name = i<2 ? instance.name(i) : i===2 && instance.isFocused() ? labels.restore() : labels[button.dataset.layoutAction]();
      put(button.lastElementChild,name);
      button.title = i<2 ? (expanded?labels.hide():labels.show())+name : name;
      if(i<2)button.setAttribute("aria-expanded",String(expanded));
      if(i===2)button.setAttribute("aria-pressed",String(instance.isFocused()));
    });
  }
  bar.addEventListener("click",e=>{
    const action=e.target.closest("button")?.dataset.layoutAction;
    if(!active || !action)return;
    if(action==="reset")active.reset();
    else if(action==="focus")active.toggleFocus();
    else active.setClosed(action,!active.isClosed(action));
  });
  function schedule(){
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      const available=Array.from(instances.values()).filter(x=>x.visible());
      const current=available.at(-1);
      if(current)current.refresh();
      if(active!==current)drawBar(current);
    });
  }
  window.addEventListener("resize",schedule);
  document.addEventListener("keydown",event=>{
    if(event.key!=="Escape" || event.defaultPrevented || document.querySelector("dialog[open]"))return;
    if(dragging)dragging.h.dispatchEvent(new Event("pointercancel"));
    else if(active?.isFocused() && !event.target.closest("input,textarea,[contenteditable=true]"))active.toggleFocus();
  });
  new MutationObserver(()=>{
    for(const x of instances.values())x.translate();
    drawBar(active);
  }).observe(document.documentElement,{attributes:true,attributeFilter:["lang"]});

  function read(key, defaults) {
    let stored=prefs.get(key);
    if(!stored)try{stored=JSON.parse(localStorage.getItem(storageKey(key)))}catch{}
    return sides.map((side,i)=>({
      closed:typeof stored?.[i]?.closed==="boolean" ? stored[i].closed : defaults.includes(side),
      preferred:stored?.[i]?.preferred===true,
      width:Number.isFinite(stored?.[i]?.width) ? clamp(stored[i].width,100,2200) : null
    }));
  }
  // Resolve both sides together. Never push a panel below its usable minimum.
  function fit(space,desired,min,center,first,force) {
    const sizes=desired.slice();
    const remaining=()=>space-sizes.reduce((sum,n)=>sum+(n?n+gap:0),0);
    const order=[first,1-first];
    const limit=Math.min(center,Math.max(260,space-(force>=0?min[force]+gap:0)));
    for(const i of order){
      if(!sizes[i])continue;
      const need=sizes.reduce((a,n,j)=>a+(n?min[j]+gap:0),0);
      if(space-need<limit)sizes[i]=0;
    }
    for(const i of order){
      if(sizes[i])sizes[i]=Math.max(min[i],sizes[i]-Math.max(0,limit-remaining()));
    }
    return sizes;
  }
  function mount(options) {
    const {root,key,widths=[212,320],min=[160,230],centerMin=540,collapse="left",defaultClosed=[]}=options;
    instances.get(root)?.destroy();
    let state=read(key,defaultClosed), focus=false, priority=state.findIndex(p=>p.preferred), sizes=[0,0], room=0, last="", dead=false;
    const resolve=x=>typeof x==="function"?x():x;
    const name=i=>{
      const value=resolve(options.labels?.[i]);
      if(!value)return labels[sides[i]]();
      if(Object.hasOwn(panelNames,value))return text(value,...panelNames[value]);
      const en=document.documentElement.lang==="en";
      if(en && /[\u4e00-\u9fff]/.test(value))return labels[sides[i]]();
      return window.t?.(value)||value;
    };
    const visible=()=>!dead&&root.isConnected&&root.offsetWidth>0&&root.getClientRects().length>0;
    const save=()=>{
      state.forEach((p,i)=>p.preferred=i===priority);
      prefs.set(key,state.map(p=>({...p})));
      try{localStorage.setItem(storageKey(key),JSON.stringify(state))}catch{}
    };
    const set=(k,v)=>root.style.setProperty("--soda-"+k,v+"px");
    const maxWidth=i=>Math.max(min[i],room-Math.min(centerMin,Math.max(260,room-min[i]-gap))-gap-(sizes[1-i]?min[1-i]+gap:0));
    const handles=sides.map((side,i)=>{
      const h=document.createElement("div");
      h.className="soda-splitter";
      h.dataset.side=side;
      h.dataset.i18nIgnore="";
      h.setAttribute("role","separator");
      h.setAttribute("aria-orientation","vertical");
      h.setAttribute("aria-valuemin",String(min[i]));
      h.tabIndex=0;
      h.innerHTML='<span></span>';
      root.append(h);
      function resize(px) {
        priority=i;
        state[i].width=clamp(Math.round(px),min[i],maxWidth(i));
        api.refresh();
      }
      const resetSide = () => {
        state[i].width = null;
        priority = -1;
        save();
        api.refresh();
      };
      h.addEventListener("pointerdown",e=>{
        if(e.button!==0||dragging)return;
        if(e.detail>=2){e.preventDefault();resetSide();return;}
        e.preventDefault();
        h.setPointerCapture(e.pointerId);
        dragging={h,id:e.pointerId,start:e.clientX,width:sizes[i],before:state[i].width,priority};
        root.dataset.columnsDragging=side;
        document.body.classList.add("soda-resizing");
      });
      h.addEventListener("pointermove",e=>{
        if(dragging?.h!==h||dragging.id!==e.pointerId)return;
        const delta=(e.clientX-dragging.start)*(i?-1:1);
        if(Math.abs(delta)<2&&!dragging.moved)return;
        dragging.moved=true;
        const value=dragging.width+delta;
        dragging.fold=value<Math.min(95,min[i]*0.55);
        resize(value);
        h.dataset.size=dragging.fold?labels.hide():sizes[i]+" px";
      });
      const stop=cancel=>{
        if(dragging?.h!==h)return;
        const drag=dragging;
        dragging=null;
        delete root.dataset.columnsDragging;
        document.body.classList.remove("soda-resizing");
        if(h.hasPointerCapture(drag.id))h.releasePointerCapture(drag.id);
        if(cancel || drag.fold){
          priority=drag.priority;
          state[i].width=drag.before;
          if(!cancel)api.setClosed(side,true);
          else api.refresh();
        }else if(drag.moved)save();
      };
      h.addEventListener("pointerup",()=>stop(false));
      h.addEventListener("pointercancel",()=>stop(true));
      h.addEventListener("lostpointercapture",()=>stop(false));
      h.addEventListener("dblclick", resetSide);
      h.addEventListener("keydown",e=>{
        if(e.key==="Enter"){api.setClosed(side,true);buttons[i].focus();return}
        if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
        e.preventDefault();
        e.stopPropagation();
        const delta=(e.key==="ArrowRight"?1:-1)*(i?-1:1)*(e.shiftKey?32:8);
        resize(e.key==="Home"?min[i]:e.key==="End"?maxWidth(i):sizes[i]+delta);
        save();
      });
      return h;
    });
    root.dataset.columns=key;
    root.dataset.columnsSnap="true";
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!dead) delete root.dataset.columnsSnap; }));
    const observer=new ResizeObserver(schedule);
    const api={
      key,visible,name,
      translate(){
        handles.forEach((h,i)=>{
          h.setAttribute("aria-label",name(i));
          h.title=labels.resize();
        });
      },
      isClosed:side=>!sizes[sides.indexOf(side)],
      isFocused:()=>focus,
      setClosed(side,closed){
        const i=sides.indexOf(side);
        if(i<0||dead)return;
        focus=false;
        state[i].closed=!!closed;
        priority=closed?-1:i;
        save();
        api.refresh();
      },
      toggleFocus(){
        focus=!focus;
        api.refresh();
      },
      reset(){
        prefs.delete(key);
        try{localStorage.removeItem(storageKey(key))}catch{}
        state=sides.map(s=>({width:null,closed:defaultClosed.includes(s)}));
        focus=false;priority=-1;
        api.refresh();
      },
      refresh(){
        if(!visible())return;
        const style=getComputedStyle(root);
        room=Math.floor(root.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight));
        const desired=state.map((s,i)=>s.closed||focus?0:Math.max(min[i],Math.round(s.width??resolve(widths[i]))));
        sizes=fit(room,desired,min,centerMin,priority>=0?1-priority:sides.indexOf(collapse),priority);
        const signature=[room,...sizes,focus,style.paddingLeft,style.paddingRight].join("/");
        if(last===signature)return;
        last=signature;
        set("gap",gap);
        handles.forEach((h,i)=>{
          const side=sides[i],width=sizes[i];
          set(side,width);set("gap-"+side,width?gap:0);
          root.dataset[side+"Closed"]=String(!width);
          h.hidden=!width;
          h.style[side]=(parseFloat(i?style.paddingRight:style.paddingLeft)+width)+"px";
          h.setAttribute("aria-valuenow",String(width||min[i]));
          h.setAttribute("aria-valuemax",String(maxWidth(i)));
          h.dataset.size=width+" px";
        });
        root.dataset.columnsFocus=String(focus);
        if(active===api)drawBar(api);
        root.dispatchEvent(new CustomEvent("soda-layout-change",{detail:{key,left:sizes[0],right:sizes[1],focus}}));
      },
      destroy(){
        if(dead)return;
        dead=true;
        observer.disconnect();
        if(handles.includes(dragging?.h))dragging.h.dispatchEvent(new Event("pointercancel"));
        handles.forEach(h=>h.remove());
        instances.delete(root);
        for(const k of ["columns","leftClosed","rightClosed","columnsFocus","columnsDragging"])delete root.dataset[k];
        for(const k of ["left","right","gap","gap-left","gap-right"])root.style.removeProperty("--soda-"+k);
        schedule();
      }
    };
    instances.set(root,api);
    observer.observe(root);
    api.translate();
    api.refresh();
    schedule();
    return api;
  }
  window.SodaColumns={mount, get:root=>instances.get(root)};
  window.dispatchEvent(new Event("soda-columns-ready"));
})();
