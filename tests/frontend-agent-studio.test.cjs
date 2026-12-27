const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const asset = name => fs.readFileSync(path.join(__dirname, "../src/prompt_hub/web_assets", name), "utf8");
const agent = asset("agent.js");
const workbench = asset("workbench.js");
const block = (title, text) => [title, "", "```text", text, "```"].join("\r\n");

// Run the actual Agent listeners and workbench draft merge. Only the DOM, storage,
// chat responses and navigation are stubbed out.
async function conversation(reply, existing = {}, revision = "a614a51") {
  const elements = {};
  const packages = [];
  function $(selector) {
    return elements[selector] ||= {
      dataset: {},
      value: selector === "#agentModel" ? "chat" : "",
      addEventListener(name, handler) { this[name] = handler; },
      dispatchEvent(event) { this[event.type](event); },
      setSelectionRange(start, end) { this.caret = [start, end]; },
      focus() { this.focused = true; },
      querySelectorAll(query) {
        if (query === "input:checked") return packages.filter(p => p.checked);
        if (query === "[data-prompt-studio]") return packages.filter(p => p.studio);
        return packages;
      },
      querySelector() { return packages.find(p => p.studio && p.checked); },
      click() { this.clicked = true; },
    };
  }
  const recipe = {characters: [], ...existing};
  const routes = [];
  const requests = [];
  const chat = {id: "conversation", messages: reply ? [{role: "assistant", content: reply}] : []};
  const storage = new Map([["soda-agent-chat", chat.id]]);
  const reviews = [];
  const context = {
    $, Event, requestAnimationFrame: fn => fn(), document: {querySelector: $}, crypto: {randomUUID: () => "new-id"},
    localStorage: {
      getItem: key => storage.get(key), setItem: (key,value) => storage.set(key,value),
      removeItem: key => storage.delete(key),
    },
    state:{serial:0}, api:async () => ({studio:recipe}),
    async open(view, {route}) { routes.push(route.engine); recipe.backend = route.engine; return true; },
    window: {SodaStudio: {
      current: () => ({project: {studio: recipe}}),
      setFields: fields => Object.assign(recipe, fields),
      async save() {},
    }, SodaPromptReview: {
      changes: (engine, before, after) => ({engine, before, after}),
      confirm: async (_engine, change) => { reviews.push(change); return false; },
    }},
    async fetch(url, request) {
      if (url === "/api/agent/bootstrap") return {ok: true, json: async () => ({
        models: [{id:"chat", name:"Chat"}], providers: [], chats: [chat],
        catalog: [{id: "image-prompt-studio", title: "Image Prompt Studio", revision: "a614a51"}],
        packages: [{id: "full", title: "Image Prompt Studio · Full", status: "ready", kind: "skill",
          prompt_studio: "full", catalog_id: "image-prompt-studio", revision}],
      })};
      if (url.endsWith("/messages")) requests.push(JSON.parse(request.body));
      return {ok: true, json: async () => chat};
    },
  };
  vm.createContext(context);
  vm.runInContext(workbench.slice(workbench.indexOf("  async function applySlots("),
    workbench.indexOf("  async function repair(")), context);
  context.window.SodaWorkbench = context;
  vm.runInContext(agent, context);
  await context.window.SodaAgent.open();
  const messages = $("#agentMessages");
  const click = dataset => messages.click({target: {closest: () => ({dataset})}});
  const apply = engine => click({agentApply: "0", agentEngine: engine});
  return {$, apply, click, html: messages.innerHTML, recipe, routes, requests, packages, storage, reviews,
    context, chat, agent: context.window.SodaAgent};
}

test("Hub headings replace individual ComfyUI fields, leaving Markdown and suggestions outside", async () => {
  const {html, apply, recipe, routes} = await conversation([
    "### MOSS", block("### **主题与风格**", "opaque watercolor"), block("「正文」", "blue\n<sky>"),
    block("负面词：", "blur"), block("**后缀与署名**", "signed"), "画幅与参数建议 4:3",
  ].join("\n"), {body:"old", prefix_rows:[{text:"old"}], locked_values:{prefix:"old"}, text_mode:"raffle"});
  assert.match(html, /data-agent-engine="comfyui"/);
  assert.match(html, /agent-prompt-slot/);
  assert.match(html, /blue\n&lt;sky&gt;/);
  assert.match(html, /画幅与参数建议 4:3/);
  assert.doesNotMatch(html, /```text/);
  assert.doesNotMatch(html, /data-agent-engine="novelai"|<sky>/);
  await apply("comfyui");
  assert.deepEqual(routes, ["comfyui"]);
  assert.deepEqual([recipe.prefix, recipe.body, recipe.negative, recipe.suffix],
    ["opaque watercolor", "blue\n<sky>", "blur", "signed"]);
  assert.equal(recipe.text_mode, "manual");
  assert.equal(recipe.prefix_rows.length, 0);
  assert.equal(recipe.locked_values.prefix, undefined);
});

test("NovelAI replacements merge characters by number and do not switch off quality tags", async () => {
  const character = {id:"old", name:"A", x:.25, y:.1, negative:"old negative", enabled:false};
  const {html, apply, recipe, $} = await conversation([
    block("### Base Prompt", "forest"), block("Character 2", "second"),
    block("**Character 1:**", "first"), block("UC", "fog"),
  ].join("\n"), {characters:[character], nai_uc:"strong", nai_uc_text:"old", suffix:"quality", nai_quality:"on"});
  assert.doesNotMatch(html, /data-agent-engine="comfyui"/);
  assert.match(html, /關閉原 UC 預設/);
  await apply("novelai");
  assert.deepEqual([recipe.body, recipe.negative, recipe.nai_uc, recipe.nai_uc_text], ["forest","fog","none",""]);
  assert.deepEqual([recipe.suffix, recipe.nai_quality], ["quality", "on"]);
  assert.deepEqual({...recipe.characters[0]}, {...character, prompt:"first"});
  assert.equal(recipe.characters[1].prompt, "second");
  assert.equal(recipe.characters[1].name, "Character 2");
  assert.equal($("#creationCharacters").open, true);
});

test("mixed engines stay separate and missing or empty fields do not clear a draft", async () => {
  const {html, apply, recipe} = await conversation([
    block("正文", "comfy"), block("負面詞", "soft"), block("Base Prompt", "nai"),
    block("UC", "沿用当前设置"), "画幅与步数建议 28 steps",
  ].join("\n"), {characters:[{prompt:"keep"}], negative:"keep", nai_uc:"light", locked_values:{negative:"locked"}});
  assert.match(html, /data-agent-engine="comfyui"/);
  assert.match(html, /data-agent-engine="novelai"/);
  assert.doesNotMatch(html, /關閉原 UC 預設/);
  await apply("novelai");
  assert.deepEqual([recipe.body, recipe.negative, recipe.nai_uc, recipe.characters[0].prompt,
    recipe.locked_values.negative], ["nai", "keep", "light", "keep", "locked"]);
});

test("ambiguous, truncated or unsupported fields never overwrite a draft", async () => {
  for (const extra of [block("Base Prompt", "other"), block("Character 2", "gap"),
    block("Character 7", "overflow"), "### UC\n```\ntruncated", "Character 1\nmissing fence",
    block("Character -1", "invalid")]) {
    const {html, apply, routes} = await conversation(block("Base Prompt", "first") + "\n" + extra);
    assert.doesNotMatch(html, /data-agent-apply/);
    await apply("novelai");
    assert.deepEqual(routes, []);
  }
});

test("ordinary Agent output keeps the existing append behavior", async () => {
  const {apply, recipe, routes} = await conversation("plain answer", {body:"first"});
  await apply("novelai");
  assert.equal(recipe.body, "first\nplain answer");
  assert.deepEqual(routes, ["novelai"]);
});

test("structured messages can be reviewed and cancelled without changing the draft", async () => {
  const {html, click, recipe, routes, reviews} = await conversation(block("正文","new"), {body:"old"});
  assert.match(html, /data-agent-review/);
  await click({agentApply:"0", agentEngine:"comfyui", agentReview:""});
  assert.equal(reviews[0].after.body, "new");
  assert.deepEqual(routes, []);
  assert.equal(recipe.body, "old");
});

test("empty conversation shortcuts append editable starters or open the file picker only", async () => {
  const {$, click, html, requests, storage} = await conversation("");
  const input = $("#agentInput");
  input.value = "Anima";
  for (const key of ["ideas", "lighting", "camera"]) {
    assert.ok(html.includes('data-agent-starter="' + key + '"'));
    const before = input.value;
    await click({agentStarter:key});
    assert.ok(input.value.startsWith(before + "\n"));
    assert.equal(storage.get("soda-agent-input-conversation"), input.value);
  }
  const draft = input.value;
  await click({agentStarter:"image"});
  assert.equal($("#agentAttachmentFile").clicked, true);
  assert.equal(input.value, draft);
  assert.deepEqual(requests, []);
});

test("draftRecipe appends without selecting packages, sending, or overwriting conflicting drafts", async () => {
  const {$, agent, storage, requests, packages} = await conversation("");
  const input = $("#agentInput");
  packages.push({value:"chosen", checked:true});
  input.value = "existing";
  $("#agentModel").value = "";
  assert.equal(await agent.draftRecipe("recipe"), true);
  assert.equal(input.value, "existing\nrecipe");
  assert.equal(storage.get("soda-agent-input-conversation"), input.value);
  assert.deepEqual(input.caret, [input.value.length, input.value.length]);
  assert.equal(input.focused, true);
  $("#agentComposer").submit({preventDefault() {}});
  assert.match($("#agentStatus").textContent, /接入聊天模型/);
  assert.equal(packages[0].checked, true);
  assert.deepEqual(requests, []);
  await assert.rejects(agent.draftRecipe("x".repeat(32000)), /32000/);
  await assert.rejects(agent.draftRecipe(""), /沒有可加入/);
  $("#workbenchAgentHost").hidden = true;
  await assert.rejects(agent.draftRecipe("stale"), /載入/);
  assert.equal(input.value, "existing\nrecipe");
});

test("only the designated three ideas turn into draft choices, never application actions", async () => {
  const list = "1. cool <light>\n2. golden\n3. mist";
  const {$, click, html, requests} = await conversation("### 画面提案\n" + list + "\n要用哪个模型？");
  assert.equal((html.match(/data-agent-idea=/g) || []).length, 3);
  assert.match(html, /&lt;light&gt;/);
  assert.doesNotMatch(html, /data-agent-apply/);
  $("#agentInput").value = "NAI5";
  await click({agentIdea:"0:2"});
  assert.equal($("#agentInput").value, "NAI5\n2");
  assert.deepEqual(requests, []);
  for (const text of [list, "### 画面提案\n" + list + "\n4. other", "### 画面提案\n1. A\n2. B\n2. C"]) {
    const ordinary = await conversation(text);
    assert.doesNotMatch(ordinary.html, /data-agent-idea/);
    assert.match(ordinary.html, /data-agent-apply/);
  }
});

test("a slow reply removes submitted attachments but keeps newly typed text and added images", async () => {
  const {$, agent, requests, storage} = await conversation("");
  await agent.draftRecipe("first");
  agent.attach({asset_id:"first"});
  $("#agentComposer").submit({preventDefault() {}});
  const input = $("#agentInput");
  input.value = "next";
  input.dispatchEvent(new Event("input"));
  agent.attach({asset_id:"next"});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests[0].text, "first");
  assert.deepEqual(requests[0].assets, ["first"]);
  assert.equal(input.value, "next");
  assert.equal(storage.get("soda-agent-input-conversation"), "next");
  assert.deepEqual(JSON.parse(storage.get("soda-agent-input-conversation-assets")), [{asset_id:"next"}]);
});

test("pending uploads block only their originating chat and stay with its draft", async () => {
  const {$, context, chat, storage, requests} = await conversation("ready");
  const originalFetch = context.fetch;
  const other = {id:"other", messages:[], model:"retired-model"};
  let finish;
  context.fetch = async (url, options) => {
    if (url.startsWith("/api/gallery/import")) return new Promise(resolve => { finish = resolve; });
    if (url.endsWith("/other")) return {ok:true, json:async () => other};
    return originalFetch(url, options);
  };
  const switchTo = async id => {
    $("#agentChats").click({target:{closest:() => ({dataset:{agentChat:id}})}});
    await new Promise(resolve => setImmediate(resolve));
  };
  const input = $("#agentInput");
  input.value = "waiting";
  input.dispatchEvent(new Event("input"));
  const upload = $("#agentAttachmentFile").change({target:{files:[{name:"a.png"}]}});
  assert.equal($("#agentSend").disabled, true);
  $("#agentComposer").submit({preventDefault() {}});
  assert.equal(requests.length, 0);
  await switchTo(other.id);
  input.value = "independent";
  input.dispatchEvent(new Event("input"));
  assert.equal($("#agentSend").disabled, false);
  assert.equal($("#agentModel").value, "chat");
  finish({ok:true, json:async () => ({asset_id:"from-first",thumbnail_url:"thumb"})});
  await upload;
  assert.equal($("#agentAttachments").innerHTML, "");
  assert.deepEqual(JSON.parse(storage.get("soda-agent-input-other-assets")), []);
  await switchTo(chat.id);
  assert.match($("#agentAttachments").innerHTML, /thumb/);
  assert.equal(input.value, "waiting");
  assert.equal($("#agentSend").disabled, false);
});

test("retry replays the earlier assets, leaving the current draft and references alone", async () => {
  const {$, agent, chat, requests, storage} = await conversation("");
  chat.messages.push({role:"user", content:"failed", assets:["earlier"]});
  await agent.draftRecipe("next");
  agent.attach({asset_id:"next"});
  await $("#agentRetry").click();
  assert.equal(requests[0].text, "failed");
  assert.deepEqual(requests[0].assets, ["earlier"]);
  assert.equal(requests[0].retry, true);
  assert.equal($("#agentInput").value, "next");
  assert.deepEqual(JSON.parse(storage.get("soda-agent-input-conversation-assets")), [{asset_id:"next"}]);
});

test("the catalog offers upgrades only when its pinned version differs", async () => {
  const old = await conversation("ready", {}, "old");
  assert.match(old.$("#agentCatalog").innerHTML, /更新.*Image Prompt Studio.*a614a51/);
  const current = await conversation("ready");
  assert.match(current.$("#agentCatalog").innerHTML, /disabled.*已安裝.*Image Prompt Studio.*a614a51/);
});

test("Studio editions are mutually exclusive and allow image-only messages when selected", async () => {
  const {$, packages, requests, agent} = await conversation("ready");
  assert.match($("#agentPackages").innerHTML, /data-prompt-studio/);
  const make = (value, studio, checked) => ({value, studio, checked, hasAttribute: () => studio});
  const full = make("full", true, false);
  packages.push(full, make("sfw", true, false), make("ordinary", false, true));
  agent.attach({asset_id: "image"});
  const submit = () => $("#agentComposer").submit({preventDefault() {}});
  submit();
  assert.equal(requests.length, 0);
  packages[1].checked = full.checked = true;
  $("#agentPackages").change({target:full});
  assert.equal($("#agentStudioTip").hidden, false);
  assert.equal(packages[1].checked, false);
  submit();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests[0].packages, ["full", "ordinary"]);
  assert.deepEqual(requests[0].assets, ["image"]);
  assert.equal(requests[0].text, "");
});
