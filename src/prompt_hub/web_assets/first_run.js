/* A modal keeps the workbench inert while the frame tracks its actual controls. */
(() => {
  const key = "soda-creation-guide-v1";
  const $ = selector => document.querySelector(selector);
  const replay = $("#replayGuide");
  const language = () => ({"zh-TW":1, en:2})[document.documentElement.lang] || 0;
  const t = (...words) => words[language()];
  function labels() {
    replay.textContent = t("新手引导","新手引導","Quick tour");
    $("#aboutHub").textContent = t("关于与资源","關於與資源","About & resources");
  }
  labels();
  new MutationObserver(labels).observe(document.documentElement,{attributes:true,attributeFilter:["lang"]});
  const modal = document.createElement("dialog");
  modal.id = "creationGuide";
  modal.dataset.i18nIgnore = "";
  modal.setAttribute("aria-labelledby","guideTitle");
  modal.innerHTML = `<div class="guide-frame"></div>
    <section class="guide-card">
      <header><span class="guide-progress"></span><button type="button" id="guideSkip"></button></header>
      <div class="guide-copy" aria-live="polite" aria-atomic="true"><h2 id="guideTitle"></h2><p></p></div>
      <footer><button type="button" id="guideBack"></button><button type="button" id="guideNext" autofocus></button></footer>
    </section>`;
  document.body.append(modal);
  const card = $(".guide-card"), frame = $(".guide-frame");
  const next = $("#guideNext"), back = $("#guideBack");
  let steps, index, target, originalY, replaying=false, seen=false, closing=false;
  try { seen = localStorage.getItem(key)==="done"; } catch {}
  const clamp = (x,max) => Math.max(12,Math.min(x,max));
  function position() {
    if (!modal.open || closing) return;
    if (!target.getClientRects().length) {
      if (target.matches("#appNavToggle,[data-view=gallery]")) {
        target=$("#appNavToggle").getClientRects().length ? $("#appNavToggle") : $(".app-nav-items [data-view=gallery]");
        steps[index][0]=target;
      } else return finish();
    }
    let r = target.getBoundingClientRect();
    if (target.matches("[data-generation-engine]")) {
      const controls = [...document.querySelectorAll(".workbench-switches [data-generation-engine]")]
        .filter(button=>button.getClientRects().length).map(button=>button.getBoundingClientRect());
      r = {
        left:Math.min(...controls.map(box=>box.left)), right:Math.max(...controls.map(box=>box.right)),
        top:Math.min(...controls.map(box=>box.top)), bottom:Math.max(...controls.map(box=>box.bottom))
      };
    }
    const w = modal.clientWidth, h = modal.clientHeight;
    const x = Math.max(5,r.left-6), y = Math.max(5,r.top-6);
    const right = Math.min(w-5,r.right+6), bottom = Math.min(h-5,r.bottom+6);
    Object.assign(frame.style,{left:x+"px",top:y+"px",width:right-x+"px",height:bottom-y+"px"});
    const cw = card.offsetWidth, ch = card.offsetHeight;
    let left = x, top = bottom+16;
    if (top+ch>h-12) {
      if (y>ch+28) top=y-ch-16;
      else if (x>cw+28 || right+cw+28<w) {
        left=x>cw+28 ? x-cw-16 : right+16;
        top=y;
      } else top=y>h-bottom ? 12 : h-ch-12;
    }
    card.style.left=clamp(left,w-cw-12)+"px";
    card.style.top=clamp(top,h-ch-12)+"px";
  }
  const observer = new ResizeObserver(position);
  function render(i) {
    if (closing) return;
    index=i;
    observer.disconnect();
    const [node,title,body]=steps[i];
    target=node;
    target.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
    $("#guideTitle").textContent=title;
    $(".guide-copy p").textContent=body;
    $(".guide-progress").textContent="0"+(i+1)+"  /  0"+steps.length;
    card.style.setProperty("--progress",((i+1)/steps.length*100)+"%");
    $("#guideSkip").textContent=t("跳过","跳過","Skip");
    back.textContent=t("上一步","上一步","Back");
    back.hidden=!i;
    next.textContent=i===steps.length-1 ? t("开始创作","開始創作","Start creating") : t("下一步","下一步","Next");
    position();
    observer.observe(target);
    observer.observe(card);
    observer.observe($(".workbench-switches"));
    next.focus({preventScroll:true});
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      $(".guide-copy").animate([{opacity:0,transform:"translateY(6px)"},{opacity:1,transform:"none"}],{duration:240,easing:"ease-out"});
  }
  async function finish() {
    if (closing || !modal.open) return;
    closing=true;
    observer.disconnect();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      await modal.animate([{opacity:1},{opacity:0}],{duration:155,easing:"ease-in"}).finished.catch(()=>{});
    modal.close();
    closing=false;
    seen=true;
    try { localStorage.setItem(key,"done"); } catch {}
    window.scrollTo({top:originalY,behavior:"instant"});
    $(".workbench-switches [aria-pressed=true]")?.focus({preventScroll:true});
  }
  function start() {
    if (modal.open || document.body.dataset.appView!=="creative" || (seen&&!replaying)) return;
    steps=[
      [$(".workbench-switches [aria-pressed=true]"),t("选择创作方式","選擇創作方式","Choose a workspace"),
        $("#sodaLayoutBar")?.getClientRects().length
          ? t("这里切换绘图工具。拖动分隔线调整栏宽，点击顶栏右侧的布局按钮收起侧栏，每页都会记住自己的布局。","這裡切換繪圖工具。拖曳分隔線調整欄寬，點擊頂欄右側的配置按鈕收起側欄，每頁都會記住自己的配置。","Switch drawing tools here. Drag dividers to resize, or use the top-right layout toggles to fold panels. Each page remembers its layout.")
          : t("在这里切换 ComfyUI 工作流、NovelAI 和插件。下次打开时会记住你的选择。","在這裡切換 ComfyUI 工作流、NovelAI 和外掛。下次開啟時會記住你的選擇。","Switch between ComfyUI, NovelAI and plugins. Your choice is remembered.")],
      [$("#studioWorkflow"),t("接入工作流","接入工作流","Connect a workflow"),
        t("选择已有的 ComfyUI 工作流，或从这里导入新工作流。","選擇已有的 ComfyUI 工作流，或從這裡匯入新工作流。","Select an existing ComfyUI workflow or import one here.")],
      [$("#studioBody")?.getClientRects().length ? $("#studioBody") : $(".creation-prompt-toolbar"),t("写下画面","寫下畫面","Describe the image"),
        t("在正文里写人物、动作和场景。想避开的细节放进负面提示词。","在正文裡寫人物、動作和場景。想避開的細節放進負面提示詞。","Write what you want in Positive and what to avoid in Negative.")],
      [$("#creationFooter"),t("检查出图设置","檢查出圖設定","Check generation settings"),
        t("展开参数确认模型和采样设置。准备好后，再从这里出图。","展開參數確認模型和取樣設定。準備好後，再從這裡出圖。","Expand parameters to check the model and sampling settings before generating.")],
      [$(".app-nav-items [data-view=gallery]").getClientRects().length ? $(".app-nav-items [data-view=gallery]") : $("#appNavToggle"),
        t("去画廊找灵感","去畫廊找靈感","Explore the gallery"),
        t("在画廊浏览本地作品和在线参考。想再看一次引导，打开「设置」即可。","在畫廊瀏覽本機作品和線上參考。想再看一次引導，打開「設定」即可。","Browse local work and online references. Replay this tour from Settings.")]
    ].filter(([node])=>node?.getClientRects().length);
    if (!steps.length) return;
    replaying=false;
    originalY=window.scrollY;
    modal.showModal();
    render(0);
  }
  next.onclick=()=>index+1===steps.length ? finish() : render(index+1);
  back.onclick=()=>render(index-1);
  $("#guideSkip").onclick=finish;
  modal.oncancel=e=>{e.preventDefault();finish()};
  modal.onkeydown=e=>{
    e.stopPropagation();
    if(e.key==="ArrowRight") next.click();
    if(e.key==="ArrowLeft"&&index) back.click();
  };
  window.addEventListener("resize",position);
  document.addEventListener("scroll",position,true);
  window.addEventListener("soda-creation-ready",()=>requestAnimationFrame(()=>requestAnimationFrame(start)));
  replay.onclick=()=>{
    $("#appSettingsMenu").open=false;
    if ($("#appNavToggle").getAttribute("aria-expanded")==="true") $("#appNavToggle").click();
    replaying=true;
    if(document.body.dataset.appView==="creative") start();
    else $(".app-nav-items [data-view=creative]").click();
  };
})();
