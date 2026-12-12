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
      value: "",
      addEventListener(name, handler) { this[name] = handler; },
      querySelectorAll(query) {
        if (query === "input:checked") return packages.filter(p => p.checked);
        if (query === "[data-prompt-studio]") return packages.filter(p => p.studio);
        return packages;
      },
      querySelector() { return packages.find(p => p.studio && p.checked); },
      click() {},
    };
  }
  const recipe = {characters: [], ...existing};
  const routes = [];
  const requests = [];
  const chat = {id: "conversation", messages: [{role: "assistant", content: reply}]};
  const context = {
    $, document: {querySelector: $}, crypto: {randomUUID: () => "new-id"},
    localStorage: {getItem: key => key === "soda-agent-chat" ? chat.id : null, setItem() {}, removeItem() {}},
    async open(view, {route}) { routes.push(route.engine); recipe.backend = route.engine; return true; },
    window: {SodaStudio: {
      current: () => ({project: {studio: recipe}}),
      setFields: fields => Object.assign(recipe, fields),
      async save() {},
    }},
    async fetch(url, request) {
      if (url === "/api/agent/bootstrap") return {ok: true, json: async () => ({
        models: [], providers: [], chats: [chat],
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
  const apply = engine => messages.click({target: {closest: () => ({dataset: {agentApply: "0", agentEngine: engine}})}});
  return {$, apply, html: messages.innerHTML, recipe, routes, requests, packages, agent: context.window.SodaAgent};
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
