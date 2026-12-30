  const rv = name => $("#rv" + name);
  const primary = $("#creationReverseImage"), vision = $("#creationReverseModel");
  const finalText = $("#creationReverseResult"), statusLine = $("#creationReverseStatus");
  const runReverse = $("#creationReverseRun");
  const names = {person:"人物", clothing:"服裝", action:"動作", scene:"場景", style:"畫風", light:"光影", composition:"構圖", color:"色彩"};
  const rows = Object.entries(names).map(([key,label]) => {
    const section = document.createElement("section");
    section.innerHTML = '<div class="rvButtons"><label><input type="checkbox" checked>' + translate(label) + '</label><label><input type="checkbox">' + translate("鎖定") + '</label><button type="button">' + translate("複製") + '</button><button type="button">' + translate("重推") + '</button></div><select></select><textarea rows="2"></textarea>';
    rv("Fields").append(section);
    const [use,lock] = section.querySelectorAll("input");
    const [copy,rerun] = section.querySelectorAll("button");
    const source = section.querySelector("select"), text = section.querySelector("textarea");
    text.setAttribute("aria-label", translate(label));
    source.setAttribute("aria-label", translate(label) + " · " + translate("選擇參考圖"));
    const row = {key,use,lock,source,text,rerun};
    copy.onclick = () => copyReverse(text.value);
    rerun.onclick = () => reversePrompt(row);
    text.oninput = () => { cancelReverse(); row.edited = true; compose(); };
    lock.onchange = use.onchange = () => { cancelReverse(); compose(); };
    source.onchange = () => { cancelReverse(); if (!lock.checked) clearRow(row); compose(); };
    return row;
  });
  const rowFor = key => rows.find(row => row.key === key);
  const technique = document.createElement("div");
  technique.id = "rvTechnique";
  rowFor("style").text.before(technique);
  const axes = Object.entries({brushwork:"筆觸",linework:"線稿",coloring:"上色技法",materials:"材質表現"});
  function renderTechnique() {
    const row = rowFor("style");
    const parts = row.data?.parts;
    technique.hidden = !parts || row.edited;
    if (technique.hidden) { technique.replaceChildren(); return; }
    if (technique.parts !== parts || !technique.childElementCount) {
      technique.parts = parts;
      technique.replaceChildren();
      for (const [key,label] of axes) {
        const line = document.createElement("label");
        const choice = document.createElement("input");
        choice.type = "checkbox";
        choice.checked = !!parts[key];
        choice.value = key;
        choice.onchange = () => {
          cancelReverse();
          const selected = [...technique.querySelectorAll("input:checked")].map(el=>parts[el.value]);
          row.data.tags = [...new Set(selected)];
          row.data.long = selected.length ? row.data.tags.join(". ")+".": "";
          formatField(row);
          compose();
        };
        const title = document.createElement("strong");
        title.textContent = translate(label);
        const detail = document.createElement("span");
        detail.textContent = parts[key] || translate("無法辨識");
        line.append(choice,title,detail);
        technique.append(line);
      }
    }
    technique.querySelectorAll("input").forEach(el=>el.disabled=row.lock.checked || !parts[el.value]);
  }
  let reverseProject;
  function clearRow(row) {
    row.text.value = "";
    row.data = row.evidence = null;
    row.edited = false;
  }
  function cancelReverse() {
    state.reverseRequest?.controller.abort();
    state.reverseRequest = null;
    statusLine.textContent = "";
    runReverse.disabled = !primary.options.length || primary.options.length === 1;
  }
  function resetReversePrompt() {
    cancelReverse();
    reverseProject = current().project;
    rv("Replace").value = "";
    for (const row of rows) {
      row.lock.checked = false;
      row.source.value = "";
      clearRow(row);
    }
    compose();
  }
  function refreshReverse() {
    if (reverseProject !== current().project) {
      resetReversePrompt();
      const target = recipe().backend === "novelai" ? "nai5" : current().project?.target_profile;
      rv("Format").value = {anima:"Anima",krea2:"Krea2",moss:"MOSS",nai5:"NAI5"}[target] || "NAI5";
    }
    for (const row of rows) {
      const old = row.source.value;
      row.source.innerHTML = primary.innerHTML;
      row.source.options[0].textContent = translate("跟隨主圖");
      row.source.value = old;
      if (row.source.selectedIndex < 0) { row.source.value = ""; cancelReverse(); if (!row.lock.checked) clearRow(row); }
    }
    if (state.reverseRequest && state.reverseRequest.signature !== signature()) cancelReverse();
    runReverse.disabled = !!state.reverseRequest || primary.options.length <= 1;
    compose();
  }
  function signature() {
    return JSON.stringify([primary.value,vision.value,rows.map(r=>r.source.value)]);
  }
  function imageChanged() {
    cancelReverse();
    if (!rowFor("person").lock.checked) rv("Replace").value = "";
    rows.filter(r=>!r.source.value && !r.lock.checked).forEach(clearRow);
    compose();
  }
  primary.onchange = imageChanged;
  vision.onchange = cancelReverse;
  function formatField(row) {
    if (row.edited || !row.data || row.lock.checked) return;
    const {tags,long} = row.data;
    const words = tags.map(t=>t.replaceAll("_"," ")).join(", ");
    row.text.value = ["Anima","NAI5"].includes(rv("Format").value) ? words || long : long || words;
  }
  function joinFields(list) {
    const format = rv("Format").value;
    const order = {
      NAI5:["person","clothing","action","scene","composition","light","color","style"],
      Anima:["style","person","clothing","action","composition","scene","light","color"],
      MOSS:["scene","composition","person","clothing","action","light","color","style"],
      Krea2:["person","action","clothing","scene","composition","light","style","color"]
    }[format];
    const parts = [...list].sort((a,b)=>order.indexOf(a.key)-order.indexOf(b.key)).map(r=>r.key==="person" && rv("Replace").value.trim() ? rv("Replace").value.trim() : r.text.value.trim()).filter(Boolean);
    if (format==="NAI5") return parts.join(", ");
    if (format==="Anima") return parts.join(",\n");
    return parts.map(s=>/[.!?]$/.test(s)?s:s+".").join(format==="MOSS"?"\n":" ");
  }
  function compose() {
    renderTechnique();
    const selected = rows.filter(r=>r.use.checked);
    const evidence = [...new Set(selected.map(r=>r.evidence).filter(Boolean))];
    rv("Raw").textContent = evidence.map(e=>e.title+"\n"+JSON.stringify(e.raw,null,2)).join("\n");
    rv("Analysis").textContent = evidence.map(e=>[e.title,e.tags.join(", "),e.long].join("\n")).join("\n");
    rows.forEach(r=>{
      r.text.readOnly = r.lock.checked;
      r.source.disabled = r.lock.checked;
      r.rerun.disabled = !r.use.checked || r.lock.checked;
    });
    rv("Replace").disabled = rowFor("person").lock.checked || !rowFor("person").use.checked;
    finalText.value = joinFields(selected);
    finalText.hidden = $("#creationReverseApply").hidden = !finalText.value;
    for (const id of ["Copy","Append","Fill"]) rv(id).disabled = !finalText.value;
  }
  const settings = ["Mode","GeneralOn","General","CharacterOn","Character","RatingOn","Rating","Limit","Format"];
  function updateOptions() {
    cancelReverse();

    rv("Local").parentElement.hidden = rv("Advanced").hidden = rv("Mode").value==="vision";
    rows.forEach(formatField);
    compose();
  }
  settings.forEach(id=>rv(id).onchange=updateOptions);
  rv("Replace").oninput = compose;
  rv("Only").onclick = rv("All").onclick = event=>{
    rows.forEach(r=>r.use.checked = event.currentTarget===rv("All") || r.key==="style");
    cancelReverse(); compose();
  };
  function threshold(id) {
    return rv(id+"On").checked ? rv(id).valueAsNumber : null;
  }
  async function reversePrompt(single) {
    cancelReverse();
    const mode = rv("Mode").value;
    const groups = new Map();
    for (const row of rows.filter(r=>r.use.checked && !r.lock.checked && (!single || single===r))) {
      const item = row.source.value || primary.value;
      if (!item) { statusLine.textContent = translate("選擇圖片"); return; }
      if (!groups.has(item)) groups.set(item,[]);
      groups.get(item).push(row);
    }
    if (!groups.size) { statusLine.textContent = translate("沒有可更新的欄位"); return; }
    const styleOnly = [...groups.values()].flat().every(r=>r.key==="style");
    if ((mode==="vision" || styleOnly) && !vision.value) { statusLine.textContent = translate("選擇視覺模型"); return; }
    if (mode!=="vision" && !styleOnly && [...rv("Advanced").querySelectorAll("input[type=number]")].some(n=>!n.value || !n.checkValidity())) {
      rv("Advanced").open=true; statusLine.textContent=translate("請檢查閾值與上限"); return;
    }
    const request = {project:current().project,signature:signature(),controller:new AbortController()};
    state.reverseRequest = request;
    const valid = ()=>state.reverseRequest===request && current().project===request.project && request.signature===signature();
    runReverse.disabled = true;
    statusLine.textContent = translate("正在反推提示詞…");
    const messages = [];
    try {
      for (const [item,group] of groups) {
        const body = {item, mode, model:vision.value, local:"eva",
          general:threshold("General"), character:threshold("Character"), rating:threshold("Rating"),
          limit:rv("Limit").valueAsNumber, sections:group.map(r=>r.key)};
        if (group.every(r=>r.key==="style")) {
          for (const key of ["general","character","rating","limit"]) delete body[key];
        }
        const title = [...primary.options].find(o=>o.value===item).textContent;
        try {
          const data = await api('/api/studio/projects/'+encodeURIComponent(request.project.project_id)+'/reverse',
            {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:request.controller.signal});
          if (!valid()) return;
          data.title = title+" · "+data.sources.map(name=>name==="eva"?"WD-EVA02-2026":name).join(" + ");
          messages.push(data.title+(data.failed.length?" · "+translate("不可用")+" "+data.failed.map(k=>k==="style"?translate("畫風"):k).join(", "):""));
          for (const row of group) {
            if (row.lock.checked) continue;
            if (row.key==="style" && data.failed.includes("style")) continue;
            clearRow(row);
            row.evidence=data;
            row.data=data.fields[row.key];
            formatField(row);
          }
        } catch (error) {
          if (!valid()) return;
          group.filter(r=>r.key!=="style").forEach(clearRow);
          messages.push(title+" · "+translate("反推失敗"));
        }
      }
      compose();
      statusLine.textContent = messages.join(" / ")+(finalText.value?"":" · "+translate("沒有符合的內容"));
    } finally {
      if (state.reverseRequest===request) { state.reverseRequest=null; runReverse.disabled=false; }
    }
  }
  async function copyReverse(value) {
    if (!value) return;
    try { await navigator.clipboard.writeText(value); statusLine.textContent=translate("已複製"); }
    catch { statusLine.textContent=translate("複製失敗"); }
  }
  function applyReverse(action) {
    if (reverseProject!==current().project || !finalText.value || state.reverseRequest) return;
    const fields = {}, skipped = [];
    const selected = rows.filter(r=>r.use.checked);
    const parts = action==="fill" ? {
      prefix:joinFields(selected.filter(r=>r.key==="style")),
      body:joinFields(selected.filter(r=>["person","action","clothing","scene"].includes(r.key))),
      suffix:joinFields(selected.filter(r=>["color","composition","light"].includes(r.key)))
    } : {body:finalText.value};
    for (const [key,value] of Object.entries(parts)) {
      if (!value) continue;
      if ($('[data-lock="'+key+'"]')?.checked || recipe().locks?.[key]) { skipped.push(key); continue; }
      if (key==="prefix" && recipe().prefix_rows?.length) {
        fields.prefix_rows = [...recipe().prefix_rows,{text:value,enabled:true}];
        continue;
      }
      const old = $('[data-recipe="'+key+'"]').value;
      fields[key] = action==="apply" || !old ? value : old+"\n"+value;
    }
    if (Object.keys(fields).length) { setFields(fields); selectTab("positive"); }
    statusLine.textContent = skipped.length ? translate("已跳過鎖定欄位")+" · "+skipped.join(", ") : translate("已套用");
  }
  rv("Copy").onclick=()=>copyReverse(finalText.value);
  rv("Append").onclick=()=>applyReverse("append");
  rv("Fill").onclick=()=>applyReverse("fill");
  rv("Save").onclick=()=>{
    localStorage.setItem("soda.reverse.v1",JSON.stringify({values:settings.map(id=>id.endsWith("On")?rv(id).checked:rv(id).value),keys:rows.filter(r=>r.use.checked).map(r=>r.key)}));
    statusLine.textContent=translate("已儲存");
  };
  rv("Restore").onclick=()=>{
    const preset=JSON.parse(localStorage.getItem("soda.reverse.v1")||"null");
    if (!preset) return;
    // Legacy presets stored the model and consensus profile at positions 1 and 9.
    if (preset.values.length===11) preset.values=preset.values.filter((_,i)=>i!==1 && i!==9);
    settings.forEach((id,i)=>rv(id)[id.endsWith("On")?"checked":"value"]=preset.values[i]);
    rows.forEach(r=>r.use.checked=preset.keys.includes(r.key));
    updateOptions();
  };
  const styles=JSON.parse(localStorage.getItem("soda.reverse.styles.v1")||"[]");
  function listStyles() {
    rv("Styles").replaceChildren(new Option(translate("收藏畫風"),""),...styles.map(s=>new Option(s.slice(0,45),s)));
  }
  rv("Star").onclick=()=>{
    const value=rowFor("style").text.value.trim();
    if (!value || styles.includes(value)) return;
    styles.unshift(value);
    localStorage.setItem("soda.reverse.styles.v1",JSON.stringify(styles));
    listStyles();
  };
  rv("Styles").onchange=()=>{
    const row=rowFor("style");
    if (!row.lock.checked && rv("Styles").value) {
      cancelReverse(); clearRow(row); row.edited=true; row.use.checked=true;
      row.text.value=rv("Styles").value; compose();
    }
    rv("Styles").value="";
  };
  listStyles();
  updateOptions();
