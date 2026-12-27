/* The mobile layout and all existing event handlers use the same elements.
   Mark each original position so switching screen sizes never duplicates forms. */
(() => {
  "use strict";
  const $ = (s,root=document)=>root.querySelector(s);
  const all = (s,root=document)=>Array.from(root.querySelectorAll(s));
  const desktop=matchMedia("(min-width: 801px)");
  const registry=[];
  const words=(cn,tw,en)=>({"zh-TW":tw,en})[document.documentElement.lang]||cn;
  function node(tag,cls,value){
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(value!=null)el.textContent=value;
    return el;
  }
  function content(el,...children){
    const text=node("div","hub-col-copy");
    text.dataset.i18nIgnore="";
    text.append(...children.filter(Boolean));
    el.append(text);
  }
  function action(text,fn){
    const btn=node("button","hub-col-action",text);
    btn.type="button";
    btn.onclick=fn;
    return btn;
  }
  function page(selector,options,fill){
    const root=$(selector);
    let record;
    function sync(){
      if(!desktop.matches){
        record?.close();
        record=null;
        return;
      }
      if(record||!root.getClientRects().length)return;
      const left=node("div","hub-col-left"),center=node("div","hub-col-main"),right=node("div","hub-col-right");
      const undo=[],ac=new AbortController();
      const move=(box,...targets)=>{
        for(const el of targets){
          if(!el)continue;
          const mark=document.createComment("original position");
          el.before(mark);
          box.append(el);
          undo.unshift(()=>mark.replaceWith(el));
        }
      };
      function on(el,type,listener,capture=false){
        el.addEventListener(type,listener,{capture,signal:ac.signal});
      }
      const ctx={root,left,center,right,move,on,undo};
      fill(ctx);
      root.append(left,center,right);
      root.classList.add("hub-cols");
      let api;
      function mount(){
        const key=typeof options.key==="function"?options.key():options.key;
        if(api?.key===key)return;
        api?.destroy();
        api=window.SodaColumns.mount({...options,key,root,left,center,right});
      }
      if(options.listen){
        const observer=new MutationObserver(mount);
        observer.observe($(options.listen,root),{subtree:true,attributes:true,attributeFilter:["aria-selected"]});
        undo.push(()=>observer.disconnect());
      }
      mount();
      record={close(){
        ac.abort();api.destroy();
        undo.forEach(fn=>fn());
        left.remove();center.remove();right.remove();
        root.classList.remove("hub-cols");
      }};
    }
    registry.push(sync);
    new ResizeObserver(sync).observe(root);
  }

  page("#galleryLocalHost",{
    key:"gallery.local",labels:["筛选","作品详情"],widths:[210,315],min:[168,245],centerMin:590,collapse:"left"
  },({root,left,center,right,move,on,undo})=>{
    const grid=$("#galleryGrid"),form=$("#gallerySearchForm");
    left.append(node("h3",null,"图集与筛选"));
    move(left,$(".gallery-kind-tabs",root),$("#galleryFolderTree",root),form);
    move(center,$(".gallery-toolbar",root),$("#galleryImportPanel"),$("#galleryStatus"),$(".workbench-gallery-bulk",root),grid,$(".gallery-pagination",root));
    let current="";
    function render(id){
      const items=window.SodaGallery.items();
      const asset=items.find(a=>a.asset_id===id)||items[0];
      right.replaceChildren(node("h3",null,"作品详情"));
      const buttons=all(".gallery-image-button[data-gallery-open]",grid);
      current=asset?.asset_id||"";
      for(const b of buttons)b.classList.toggle("hub-col-selected",b.dataset.galleryOpen===current);
      const button=buttons.find(b=>b.dataset.galleryOpen===current);
      if(!asset||!button){
        right.append(node("p",null,"选中图片后，可以在这里查看作品信息。"));
        return;
      }
      const card=button.closest(".gallery-card");
      const img=$("img",button)?.cloneNode();
      if(img)img.className="hub-col-preview";
      const title=node("strong",null,window.SodaGallery.artworkTitle(asset)||asset.filename||asset.title);
      content(right,img,title,node("small",null,[asset.width&&asset.height?asset.width+" × "+asset.height:"",...(asset.albums||[])].filter(Boolean).join(" · ")),
        $(".gallery-card-evidence",card)?.cloneNode(true),asset.user_note&&node("p",null,asset.user_note));
      const open=()=>window.SodaGallery.open(current,button).catch(()=>{/* The gallery reports the error in its status area. */});
      right.append(action("查看详情",open));
      const favorite=$("[data-gallery-favorite]",card);
      if(favorite)right.append(action(asset.favorite?"取消收藏":"收藏",()=>favorite.click()));
      if(root.dataset.workView==="wall")right.append(action("连续看图",()=>button.click()));
    }
    on(window,"soda-gallery-rendered",()=>render(current));
    on(window,"soda-gallery-opened",event=>{
      if(event.detail?.asset_id)render(event.detail.asset_id);
    });
    on(grid,"click",event=>{
      const b=event.target.closest(".gallery-image-button[data-gallery-open]");
      if(b)render(b.dataset.galleryOpen);
    },true);
    undo.push(()=>all(".hub-col-selected",grid).forEach(el=>el.classList.remove("hub-col-selected")));
    render(current);
  });

  page("#gallerySodaHost",{
    key:"gallery.wildcards",labels:["主线与子线","词条详情"],widths:[215,320],min:[170,245],centerMin:525,collapse:"left"
  },({root,left,center,right,move,on,undo})=>{
    const grid=$("#gallerySodaGrid");
    left.append(node("h3",null,"主线与子线"));
    move(left,$("#gallerySodaSearch"));
    move(center,$("#gallerySodaStatus"),grid,$(".gallery-pagination",root));
    function inspect(card){
      all(".hub-col-selected",grid).forEach(el=>el.classList.remove("hub-col-selected"));
      right.replaceChildren(node("h3",null,"词条详情"));
      if(!card){right.append(node("p",null,"选中词条后，在这里查看对应版本的提示词。"));return}
      card.classList.add("hub-col-selected");
      const preview=$("img",card)?.cloneNode();
      if(preview)preview.className="hub-col-preview";
      const edition=$("[data-soda-edition]",card)?.selectedOptions[0]?.textContent;
      const prompt=$("[data-soda-text]",card)?.textContent;
      content(right,preview,node("strong",null,$("strong",card)?.textContent),node("small",null,edition),node("p",null,prompt));
      const send=$("[data-soda-send]",card);
      if(send&&!send.disabled)right.append(action("使用为创作台正文",()=>send.click()));
    }
    const first=()=>inspect($("[data-soda-row]",grid));
    const observer=new MutationObserver(first);
    observer.observe(grid,{childList:true});
    const sodaDialog=document.createElement("dialog");
    sodaDialog.className="library-image-dialog library-detail-modal";
    sodaDialog.innerHTML='<section class="library-detail"></section>';
    document.body.appendChild(sodaDialog);
    function closeSoda(){if(sodaDialog.open)sodaDialog.close();}
    sodaDialog.addEventListener("cancel",e=>{e.preventDefault();closeSoda();});
    sodaDialog.addEventListener("click",e=>{
      if(e.target===sodaDialog){const r=sodaDialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeSoda();return;}
      if(e.target.closest("[data-library-zoom],[data-library-zoom-btn]")){sodaDialog.querySelector(".library-modal-stage-viewport")?.classList.toggle("is-zoomed");}
    });
    function openSodaModal(card,preview){
      if(!card)return;
      const box=sodaDialog.querySelector(".library-detail");
      box.replaceChildren();
      const img=preview?.querySelector("img")||$("img",card);
      const imgSrc=img?.dataset?.originalUrl||img?.closest("a[href]")?.href||img?.src||"";
      const hasVisual=Boolean(imgSrc);
      sodaDialog.dataset.hasVisual=String(hasVisual);
      box.dataset.hasVisual=String(hasVisual);
      if(hasVisual){
        const stage=node("div","library-modal-stage");
        const vp=node("div","library-modal-stage-viewport");
        const large=document.createElement("img");
        large.src=imgSrc;large.alt=$("strong",card)?.textContent||"";large.dataset.libraryZoom="";
        vp.append(large);
        const bar=node("div","library-modal-stage-bar");
        const tools=node("div","library-stage-tools");
        const z=node("button","",words("放大 / 还原","放大 / 還原","Zoom"));z.type="button";z.dataset.libraryZoomBtn="";
        tools.append(z);
        bar.append(tools);
        stage.append(vp,bar);
        box.append(stage);
      }
      const info=node("div","library-modal-info");
      const head=node("header","library-modal-head");
      const copy=node("div","library-modal-head-copy");
      copy.append(node("h3",null,$("strong",card)?.textContent||""),node("p","library-modal-meta",$("[data-soda-edition]",card)?.selectedOptions[0]?.textContent||""));
      const closeBtn=node("button","library-modal-close","✕");closeBtn.type="button";closeBtn.onclick=closeSoda;
      const headActions=node("div","library-modal-head-actions");headActions.append(closeBtn);
      head.append(copy,headActions);
      const body=node("div","library-modal-body");
      const prompt=$("[data-soda-text]",card)?.textContent||"";
      const actions=node("div","library-modal-actions");
      const copyBtn=node("button","",words("复制原文","複製原文","Copy"));copyBtn.type="button";
      const status=node("span","library-modal-status","");
      copyBtn.onclick=()=>navigator.clipboard.writeText(prompt).then(()=>{status.textContent=words("已复制","已複製","Copied");}).catch(()=>{});
      actions.append(copyBtn);
      const send=$("[data-soda-send]",card);
      if(send&&!send.disabled){
        const applyBtn=node("button","library-apply",words("用作创作台正文","用作創作台正文","Use in workbench"));
        applyBtn.type="button";
        applyBtn.onclick=()=>{closeSoda();send.click();};
        actions.append(applyBtn);
      }
      body.append(actions,node("pre",null,prompt),status);
      info.append(head,body);
      box.append(info);
      if(!sodaDialog.open)sodaDialog.showModal();
      closeBtn.focus({preventScroll:true});
    }
    undo.push(()=>{closeSoda();sodaDialog.remove();observer.disconnect();$(".hub-col-selected",grid)?.classList.remove("hub-col-selected")});
    for(const event of ["change","focusin"])on(grid,event,e=>{
      const card=e.target.closest("[data-soda-row]");
      if(card)inspect(card);
    });
    on(grid,"click",e=>{
      const card=e.target.closest("[data-soda-row]");
      if(!card)return;
      inspect(card);
      const preview=e.target.closest(".soda-gallery-previews a");
      if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;
      if(preview)e.preventDefault();
      if((preview||e.target.closest("img, .gallery-image-button, strong")) && !e.target.closest("select, button[data-soda-send]")) openSodaModal(card,preview);
    });
    first();
  });

  page("#studioSettingsPage",{
    key:"settings",labels:["外观","聊天与视觉模型"],widths:[220,320],min:[185,240],centerMin:535,collapse:"right"
  },({root,left,center,right,move})=>{
    move(left,$(".studio-page-heading",root),$(".studio-appearance",root));
    move(center,$("#studioSettingsStatus"),$(".studio-settings-layout",root));
    right.append(node("h3",null,"聊天与视觉模型"));
    move(right,$(".studio-chat-connections",root));
  });
  page("#managementPage",{
    key:"management",labels:["来源筛选","资料库状态"],widths:[205,312],min:[164,235],centerMin:625,collapse:"right"
  },({root,left,center,right,move})=>{
    left.append(node("h3",null,"资料管理"));
    move(left,$("#sourceScope"),$(".sync-actions",root));
    move(right,$(".stats-panel",root));
    move(center,$(".archive-header",root),$(".management-sources",root),$(".source-center-grid",root));
  });
  page("#remotePage",{
    key:()=>"remote."+($("#remoteSectionTabs [aria-selected=true]")?.dataset.remoteView||"tasks"),
    listen:"#remoteSectionTabs",labels:["设备与任务","本机工具"],widths:[207,305],min:[175,230],centerMin:680,collapse:"right"
  },({root,left,center,right,move})=>{
    left.append(node("h3",null,"设备连接"));
    move(left,$("#remoteSectionTabs"));
    move(center,...all(".remote-section-panel",root));
    move(right,$(".model-installer-entry",root),...all(".remote-hero",root));
  });
  page("#homePage",{
    key:"about",labels:["快速入口","本地资料"],widths:[246,310],min:[195,245],centerMin:530,collapse:"left"
  },({root,left,center,right,move})=>{
    left.append(node("h3",null,words("快速入口","快速入口","Shortcuts")));
    move(left,$(".home-engines",root));
    move(center,$(".home-lead",root),$(".home-first-guide",root),$(".home-source-setup",root),$(".home-footnote",root));
    move(right,$(".home-guide",root));
  });
  const sync=()=>registry.forEach(fn=>fn());
  desktop.addEventListener("change",sync);
  new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:["data-app-view"]});
  sync();
})();
