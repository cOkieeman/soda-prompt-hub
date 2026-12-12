const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = name => fs.readFileSync(path.join(__dirname, "../src/prompt_hub/web_assets", name), "utf8");
const script = read("base.js");

test("source links survive reload and clear when leaving the prompt library", () => {
  const location = new URL("http://localhost/?view=prompts&source=neons-local-moss");
  const window = {location, addEventListener() {}, history:{
    replaceState(_, _title, url) { location.href = url.href; },
  }};
  vm.runInNewContext(read("navigation.js"), {window, URL, URLSearchParams, clearTimeout});
  const nav = window.PromptHubNavigation;
  assert.equal(nav.read().source, "neons-local-moss");
  nav.commit({view:"prompts", source:"soda-wildcards"}, "replace", {preserveScroll:true});
  assert.equal(nav.read().source, "soda-wildcards");
  nav.commit({view:"characters", source:"soda-wildcards"}, "replace");
  assert.equal(location.searchParams.has("source"), false);
});

test("sources arriving on the character page are ready for the prompt library", () => {
  const host = {querySelectorAll: () => []};
  const context = {currentMode:"characters", escapeHtml:String, formatNumber:String,
    $:selector => selector === "#source" ? {value:"sample"} : host};
  vm.createContext(context);
  vm.runInContext(script.slice(script.indexOf("function renderSourceQuickFilters("),
    script.indexOf("function fillAnimadexFacets(")), context);
  context.renderSourceQuickFilters([{source_id:"sample", name:"Sample", entry_count:3}], 7);
  assert.match(host.innerHTML, /data-source-quick=""[^>]*>.*?>7<\/small>/);
  assert.match(host.innerHTML, /data-source-quick="sample" aria-pressed="true".*?>3<\/small>/);
});

test("home opens individual creative engines while the main action preserves the last engine", () => {
  const buttons = [...read("index.html").matchAll(/data-start="creative"(?: data-start-engine="(\w+)")?/g)]
    .map(match => ({dataset: {start:"creative", startEngine:match[1]}, addEventListener(key, fn) { this[key] = fn; }}));
  const routes = [];
  vm.runInNewContext(script.slice(script.indexOf("document.querySelectorAll('[data-start]')"),
    script.indexOf("$('#exampleButton').addEventListener")), {
    document:{querySelectorAll: () => buttons}, showNavigationError:assert.fail,
    setView:async (view, options) => routes.push([view, options.route?.engine]),
  });
  for (const button of buttons) button.click();
  assert.deepEqual(routes, [
    ["creative", undefined], ["creative", "comfyui"], ["creative", "novelai"], ["creative", "agent"]
  ]);
});

test("local mappings remain discoverable when disconnected and keep their filter on refresh", () => {
  const sources = [{local_only:true,status:"missing"}, {local_only:true,status:"local"},
    {local_only:false,status:"ready"}, {local_only:false,status:"dirty"}];
  const rows = sources.map(() => ({}));
  const buttons = ["all","local","ready","attention"].map(scope => ({
    dataset:{scope}, count:{}, querySelector() { return this.count; },
    setAttribute(name, state) { this[name] = state; },
  }));
  const empty = {};
  const context = {sourceSyncUi:{sources}, formatNumber:String, $: selector => ({
    "#sourceScope":{querySelectorAll:() => buttons},
    '#sourceScope [aria-pressed="true"]':buttons.find(button => button["aria-pressed"] === "true"),
    "#sourceSyncList":{querySelectorAll:() => rows}, "#sourceScopeEmpty":empty,
  })[selector]};
  vm.runInNewContext(script.slice(script.indexOf("function matchesSourceScope("),
    script.indexOf("function renderSourceRows(")), context);
  context.filterSourceRows("local");
  assert.deepEqual(rows.map(row => row.hidden), [false, false, true, true]);
  assert.deepEqual(buttons.map(button => button.count.textContent), ["4","2","1","2"]);
  sources[0].status = "local";
  context.filterSourceRows();
  assert.deepEqual(rows.map(row => row.hidden), [false, false, true, true]);
  assert.equal(buttons[3].count.textContent, "1");
  context.filterSourceRows("ready");
  sources[2].status = "missing";
  context.filterSourceRows();
  assert.equal(empty.hidden, false);
  context.filterSourceRows("all");
  assert.equal(empty.hidden, true);
  assert.ok(rows.every(row => !row.hidden));
});
