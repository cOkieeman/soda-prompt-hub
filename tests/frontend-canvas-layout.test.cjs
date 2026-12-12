const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../src/prompt_hub/web_assets/creation_canvas.js"), "utf8");
function functions(from, until, globals) {
  const start = source.indexOf(from);
  const end = source.indexOf(until, start);
  assert.ok(start >= 0 && end > start);
  const context = vm.createContext({translate: text => text, ...globals});
  vm.runInContext(source.slice(start, end), context);
  return context;
}

test("empty canvas and sampling summary follow draft dimensions, including a zero CFG", () => {
  const fields = {};
  const $ = selector => fields[selector] ||= {dataset:{}, style:{setProperty(name, value) { this[name] = value; }}};
  const {updateCanvasLabels} = functions("  function updateCanvasLabels(", "  function restoreSections(", {$});
  const recipe = Object.freeze({width:832, height:1216, steps:20, cfg:0, seed_mode:"fixed", seed:123});
  updateCanvasLabels(recipe);
  assert.equal($("#workbenchCanvasEmpty").dataset.size, "832 × 1216");
  assert.equal(Number($("#workbenchCanvasEmpty").style["--canvas-ratio"]), 832/1216);
  assert.equal($("#creationSeedLabel").textContent, "123");
  assert.equal($("#creationSamplingLabel").textContent, "20 步 · CFG 0");
  updateCanvasLabels({...recipe, seed_mode:"random", height:0});
  assert.equal($("#creationSeedLabel").textContent, "隨機");
  assert.equal($("#workbenchCanvasEmpty").style["--canvas-ratio"], "1");
});

test("size and seed are visible initially and advanced settings are remembered per engine", () => {
  const panels = ["creationGeometry", "creationParameters", "creationAdvanced", "creationRandom"].map(id => ({id}));
  const saved = new Map([["soda-canvas-open-novelai-creationGeometry","false"],
    ["soda-canvas-open-novelai-creationAdvanced","true"]]);
  const {restoreSections} = functions("  function restoreSections(", "  function renderRecipe(", {
    document:{querySelectorAll: () => panels}, localStorage:{getItem: key => saved.get(key) ?? null},
  });
  restoreSections("novelai");
  assert.deepEqual(panels.map(panel => panel.open), [false,false,true,false]);
  restoreSections("comfyui");
  assert.deepEqual(panels.map(panel => panel.open), [true,false,false,false]);
});

test("preview focus closes floating parameters and leaves an accessible edit action", () => {
  const collapseButton = {setAttribute(name, value) { this[name] = value; }};
  const parameters = {open:true};
  const layout = {classList:{toggle(name, value) { this[name] = value; }}};
  const {setCanvasCollapsed} = functions("  function setCanvasCollapsed(", "  collapseButton.addEventListener(", {
    collapseButton, parameters, layout,
  });
  setCanvasCollapsed(true);
  assert.equal(layout.classList["creation-collapsed"], true);
  assert.equal(parameters.open, false);
  assert.equal(collapseButton["aria-expanded"], "false");
  assert.equal(collapseButton["aria-label"], "編輯");
  setCanvasCollapsed(false);
  assert.equal(collapseButton["aria-expanded"], "true");
  assert.equal(collapseButton["aria-label"], "查看畫布");
});
