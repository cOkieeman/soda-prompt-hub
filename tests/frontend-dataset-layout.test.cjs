const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const read = file => fs.readFileSync(path.join(__dirname, "../src/prompt_hub/web_assets", file), "utf8");
function section(file, start, end) {
  const code = read(file);
  const from = code.indexOf(start), until = code.indexOf(end, from);
  assert.ok(from >= 0 && until > from);
  return code.slice(from, until);
}

const images = [
  {item_id:"a", kind:"candidate", title:"Sunrise.png", review:"approved"},
  {item_id:"b", kind:"candidate", title:"Sunday.png", review:"pending"},
  {item_id:"c", kind:"candidate", title:"Sunset.png", review:"pending", availability:"missing"},
  {item_id:"d", kind:"candidate", title:"Sea.png", review:"excluded"},
  {item_id:"e", kind:"reference", title:"Sun.png", review:"pending"},
  {item_id:"f", kind:"candidate", title:"Sky.png", review:"approved", caption_confirmed:true},
];
const ids = rows => Array.from(rows, row => row.item_id);

test("project search leaves rows intact and distinguishes no matches from an empty library", () => {
  const context = {};
  vm.runInNewContext(section("workbench.js", "function filterProjects(", "function bindProjectSearch("), context);
  const rows = ["清晨 · MOSS", "Cafe · Krea2"].map(textContent => ({firstElementChild:{textContent}}));
  const query = {value:"  MoSs", nextElementSibling:{}}, empty = {};
  const list = {querySelectorAll:() => rows, querySelector:() => empty};
  context.filterProjects(query, list);
  assert.deepEqual(rows.map(row => row.hidden), [false, true]);
  assert.equal(query.nextElementSibling.textContent, "1 / 2");
  query.value = "absent";
  context.filterProjects(query, list);
  assert.equal(empty.hidden, false);
  rows.length = 0;
  context.filterProjects(query, list);
  assert.equal(empty.hidden, true);
});

test("dataset status counts, filename search and bulk approval share the same scope", () => {
  const context = {};
  vm.runInNewContext(section("studio.js", "function reviewScope(", "function currentReview("), context);
  const matched = context.reviewScope(images, "pending", "  SUN ");
  assert.deepEqual({...matched.counts}, {all:3, pending:2, approved:1, excluded:0});
  assert.deepEqual(ids(matched.visible), ["b", "c"]);
  assert.deepEqual(ids(matched.available), ["b"]);
  assert.deepEqual(ids(context.reviewScope(images, "all", "").visible), ["a","b","c","d","f"]);
  assert.match(read("studio.js"), /currentReview\(\)\.available\.filter/);
});

test("refreshing a batch keeps its button locked until the updated scope is known", async () => {
  const button = {}, state = {images:[{...images[1]}]};
  const controls = {"#studioApproveVisible":button, "#studioReviewFilter":{value:"all"}, "#studioReviewSearch":{value:""}};
  const context = {state, $:id => controls[id]};
  vm.runInNewContext(
    section("studio.js", "async function action(", "function tabDraft(")
      + section("studio.js", "function reviewScope(", "function renderReview("),
    context
  );
  context.updateApprovalButton();
  assert.equal(button.disabled, false);
  let locked;
  await context.batchAction(button, async () => {
    context.updateApprovalButton();
    locked = button.disabled;
    state.images[0].review = "approved";
  }, context.updateApprovalButton);
  assert.equal(locked, true);
  assert.equal(button.ariaBusy, "false");
  assert.equal(button.disabled, true);
});

test("batch count matches the queue for selected, unselected and unavailable files", () => {
  const nodes = new Map();
  const state = {images, captionSelection:new Set()};
  const context = {state, document:{body:{dataset:{appView:"tagger"}}}, $:selector => {
    if (!nodes.has(selector)) nodes.set(selector, {});
    return nodes.get(selector);
  }};
  vm.runInNewContext(
    section("studio.js", "function captionBatchItems(", "function renderImages(")
      + section("studio.js", "function canAutoCaption(", "function resizeGraphCanvas("),
    context
  );
  for (const [mode, selected, expected] of [
    ["tagger", [], ["a","b"]],
    ["tagger", ["b","c","e"], ["b"]],
    ["tagger", ["d","f"], []],
    ["datasets", ["b"], ["a"]],
  ]) {
    context.document.body.dataset.appView = mode;
    state.captionSelection = new Set(selected);
    context.renderBatchCount();
    assert.equal(nodes.get("#studioBatchCount b").textContent, String(expected.length));
    assert.equal(nodes.get("#studioCaptionBatch").disabled, !expected.length);
    assert.deepEqual(ids(context.captionBatchItems(images, mode === "tagger", state.captionSelection)), expected);
  }
});

test("LoRA next step and per-format progress reflect the actual readiness report", () => {
  const button = {dataset:{}}, progress = {};
  const context = {window:{}, escapeHtml:String, $:id => id === "#loraNextStep" ? button : progress};
  vm.runInNewContext(section("../lora_web.py", "function preparationAction(", "function renderReadiness("), context);
  const project = {coverage_report:{total_assets:0}, target_families:["anima","krea2"]};
  context.renderPreparation(project, null);
  assert.equal(button.dataset.step, "2");
  assert.doesNotMatch(progress.innerHTML, /<progress/);
  project.coverage_report.total_assets = 4;
  context.renderPreparation(project, null);
  assert.equal(button.disabled, true);
  context.renderPreparation(project, {eligible_count:0});
  assert.equal(button.dataset.step, "3");
  const readiness = {eligible_count:3, duplicate_count:1, ready:false, families:{
    anima:{total:3, complete:3}, krea2:{total:3, complete:1}
  }};
  context.renderPreparation(project, readiness);
  assert.equal(button.textContent, "排除重复图片");
  assert.match(progress.innerHTML, /Anima.*3\/3.*Krea 2.*1\/3/);
  readiness.duplicate_count = 0;
  context.renderPreparation(project, readiness);
  assert.equal(button.textContent, "核对说明");
  readiness.families.krea2.complete = 3;
  readiness.ready = true;
  context.renderPreparation(project, readiness);
  assert.equal(button.dataset.step, "5");
  assert.equal(button.textContent, "查看交付");
});
