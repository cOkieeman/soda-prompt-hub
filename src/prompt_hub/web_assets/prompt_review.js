(() => {
  "use strict";
  const t = text => window.promptHubI18n?.t(text) || text;
  const labels = {prefix:"主题与风格", body:"正文", negative:"负面词", suffix:"后缀与署名",
    steps:"步数", cfg:"CFG", sampler:"采样器", noise_schedule:"噪声调度", cfg_rescale:"CFG Rescale"};

  // Compare the destination's visible fields. A newly allocated character ID is not a prompt change.
  function changes(engine, recipe, patch, manualBody) {
    const rows = [];
    const novel = engine === "novelai";
    const add = (label, before, after) => {
      if ((before ?? "") !== (after ?? "")) rows.push({label, before:before ?? "", after:after ?? ""});
    };
    for (const [key, label] of Object.entries(labels)) {
      if (!Object.hasOwn(patch, key)) continue;
      const title = novel && key === "body" ? "Base Prompt" : novel && key === "negative" ? "UC" : label;
      add(title, recipe[key], patch[key]);
      if (Object.hasOwn(recipe.locked_values || {}, key)) add(title + " · 锁定",recipe.locked_values[key],"");
    }
    for (const [i, role] of (patch.characters || []).entries()) {
      add("Character " + (i + 1),recipe.characters?.[i]?.prompt,role.prompt);
    }
    if ("prefix" in patch && recipe.prefix_rows?.length) {
      add("分行前缀",recipe.prefix_rows.map(row => row.text).join("\n"),"");
    }
    if (manualBody && "body" in patch) add("正文模式",recipe.text_mode,"manual");
    if (novel && "negative" in patch) {
      add("UC 预设",recipe.nai_uc,"none");
      add("UC 预设内容",recipe.nai_uc_text,"");
    }
    return rows;
  }
  function parts(before, after) {
    const left = Array.from(String(before)), right = Array.from(String(after));
    let start = 0, end = 0;
    const length = Math.min(left.length,right.length);
    while (start < length && left[start] === right[start]) start++;
    while (end < length - start && left.at(-end-1) === right.at(-end-1)) end++;
    return [left,right].map(text => [text.slice(0,start).join(""),text.slice(start,text.length-end).join(""),text.slice(text.length-end).join("")]);
  }
  function confirm(engine, rows) {
    const dialog = document.createElement("dialog");
    dialog.className = "prompt-review";
    dialog.setAttribute("aria-labelledby", "promptReviewTitle");
    dialog.innerHTML = '<header><h2 id="promptReviewTitle"></h2><span>未列出的设置保持不变</span></header>'
      + '<div class="prompt-review-body"></div><form method="dialog">'
      + '<button type="submit" value="cancel" autofocus>取消</button><button type="submit" value="apply">确认应用</button></form>';
    const body = dialog.querySelector(".prompt-review-body");
    dialog.querySelector("h2").textContent = (engine === "novelai" ? "NovelAI" : "ComfyUI") + " · " + t("应用前对照");
    for (const row of rows) {
      const section = document.createElement("section");
      section.innerHTML = '<h3></h3><div><small>当前</small><pre data-i18n-ignore></pre></div>'
        + '<div><small>应用后</small><pre data-i18n-ignore></pre></div>';
      section.querySelector("h3").textContent = t(row.label);
      const columns = section.querySelectorAll("pre");
      parts(row.before,row.after).forEach(([before,difference,after],index) => {
        const mark = document.createElement("mark");
        mark.textContent = difference;
        columns[index].append(before,mark,after);
        if (!columns[index].textContent) columns[index].textContent = t("（空）");
      });
      body.appendChild(section);
    }
    if (!rows.length) {
      body.textContent = t("与当前草稿相同，无需应用。");
      dialog.querySelector('button[value="apply"]').disabled = true;
    }
    document.body.appendChild(dialog);
    return new Promise(resolve => {
      dialog.addEventListener("close", () => {
        dialog.remove();
        resolve(dialog.returnValue === "apply");
      },{once:true});
      dialog.showModal();
    });
  }
  window.SodaPromptReview = {changes,confirm};
})();
