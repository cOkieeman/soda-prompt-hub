"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = readFileSync(path.join(__dirname, "../src/prompt_hub/web_assets/activity_dock.js"), "utf8");
const response = (payload, status = 200) => ({
  status, ok:status < 400, clone() { return this; }, json:async () => payload
});
const settle = () => new Promise(resolve => setImmediate(resolve));

function setup() {
  const nodes = {}, events = {}, timers = new Map(), calls = [], replies = [], downloads = [];
  class TestURL extends URL {
    static createObjectURL(blob) { return blob; }
    static revokeObjectURL() {}
  }
  const node = id => nodes[id] ??= {dataset:{}, style:{}, classList:{toggle() {}}, setAttribute() {}};
  const dock = Object.assign(node("dock"), {
    querySelector:node, addEventListener:(name, fn) => { events[name] = fn; }
  });
  const window = {
    location:new URL("http://localhost/"),
    async fetch(input) {
      calls.push(input.url || input);
      if (!replies.length) throw Error("Unexpected request");
      return replies.shift()();
    }
  };
  vm.runInNewContext(script, {
    window, URL:TestURL, Blob,
    document:{readyState:"complete", currentScript:{dataset:{version:"1.4.0"}},
      createElement:tag => tag === "a" ? {click() { downloads.push(this); }} : dock,
      body:{appendChild(el) { el.isConnected = true; }}},
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  });
  return {
    node, dock, window, calls, replies, downloads,
    clickId:id => events.click({target:{closest:selector => selector === "#" + id}}),
    reply:(payload, status) => replies.push(() => response(payload, status)),
    async post(input) { await window.fetch(input, {method:"POST"}); await settle(); },
    async tick(delay) {
      const fn = [...timers.keys()].find(fn => timers.get(fn) === delay);
      assert.ok(fn, "missing timer at " + delay);
      timers.delete(fn);
      await fn();
    },
    click:button => events.click({target:{closest:() => button}, stopPropagation() {}})
  };
}

test("wrapped submissions survive a failed poll and leaving the recent jobs page", async () => {
  const ui = setup();
  const job = {job_id:"scan", job_type:"dataset_scan", status:"running", progress:{current:0, total:10}};
  ui.reply({job}, 202);
  await ui.post({url:"http://localhost/api/dataset-workspaces/import"});
  assert.equal(ui.node("#sodaActivityBarFill").style.width, "0%");
  ui.reply({}, 503);
  await ui.tick(250);
  assert.equal(ui.dock.dataset.state, "running");
  ui.reply([]);
  ui.reply({...job, status:"completed"});
  await ui.tick(4000);
  assert.equal(ui.calls.at(-1), "/api/jobs/scan");
  assert.equal(ui.dock.dataset.state, "completed");
  await ui.tick(4800);
  assert.equal(ui.dock.hidden, true);
});

test("Agent generation tracks every returned id, including a fast completion and a removed job", async () => {
  const ui = setup();
  ui.reply({job_ids:["a", "b"]}, 202);
  await ui.post("/api/agent/chats/c/generate");
  assert.match(ui.node("#sodaActivityBadge").textContent, /2/);
  ui.reply([{job_id:"a", status:"completed"}]);
  ui.reply({}, 404);
  await ui.tick(250);
  assert.equal(ui.calls.at(-1), "/api/jobs/b");
  assert.equal(ui.dock.dataset.state, "completed");
  ui.window.SodaActivity.clearCompleted();
  assert.equal(ui.dock.hidden, true);
});

test("cancel failure allows retry, and a stale poll cannot resurrect a canceled job", async () => {
  const ui = setup();
  const job = {job_id:"build", job_type:"local_visual_index", status:"running"};
  ui.reply(job, 202);
  await ui.post("/api/visual-index/build");
  const button = {dataset:{activityCancel:"build"}};
  ui.reply({}, 409);
  await ui.click(button);
  assert.equal(button.disabled, false);
  ui.window.SodaActivity.clearCompleted();
  let finish;
  ui.replies.push(() => new Promise(resolve => { finish = resolve; }));
  const pending = ui.tick(250);
  ui.reply({...job, status:"canceled"});
  await ui.click(button);
  finish(response([job]));
  await pending;
  assert.match(ui.node("#sodaActivityDetail").textContent, /取消/);
});

test("index rebuild uses its real route and unrelated origins never populate the dock", async () => {
  const ui = setup();
  ui.reply({job_id:"other", status:"running"}, 202);
  await ui.post("https://outside.invalid/api/import");
  assert.equal(ui.dock.hidden, true);
  ui.reply({}, 422);
  await ui.post("/api/import");
  assert.equal(ui.dock.dataset.state, "failed");
  assert.match(ui.node("#sodaActivityDetail").textContent, /422/);
});

test("exports failed activities locally without parameters, credentials or prompts", async () => {
  const ui = setup();
  ui.window.SodaActivity.start({title:"同步底模清单"}).done("success");
  await ui.clickId("sodaActivityPill");
  assert.equal(ui.node("#sodaActivityErrors").hidden, true);
  ui.window.SodaActivity.start({title:"同步 LoRA 清单"}).fail("当前 Worker 不支持 LoRA 清单，请核对 Worker 版本。");
  ui.window.SodaActivity.start({title:"导入工作流"}).fail("HTTP 422 · 节点 123 (secret) 的控件顺序无法确定");
  ui.window.SodaActivity.start({title:"secret"}).fail("prompt: private C:\\Users\\secret Authorization: Bearer secret");
  assert.equal(ui.node("#sodaActivityErrors").hidden, false);
  await ui.clickId("sodaActivityExport");
  assert.equal(ui.calls.length, 0);
  assert.match(ui.downloads[0].download, /错误日志.*\.txt$/);
  const report = await ui.downloads[0].href.text();
  assert.match(report, /1\.4\.0/);
  assert.match(report, /同步 LoRA 清单.*Worker 未启用/);
  assert.match(report, /导入工作流.*HTTP 422.*节点 123.*控件顺序无法确定/);
  assert.doesNotMatch(report, /secret|private|Users|同步底模清单/);
  ui.window.SodaActivity.clearCompleted();
  await ui.clickId("sodaActivityExport");
  assert.equal(ui.downloads.length, 1);
});

test("failed server jobs are included without their ids or payloads", async () => {
  const ui = setup();
  ui.reply({job_id:"sensitive", job_type:"studio_generate", status:"queued"}, 202);
  await ui.post("/api/jobs");
  ui.reply([{job_id:"sensitive", job_type:"studio_generate", status:"failed",
    error:"RuntimeError: CUDA out of memory, prompt=sensitive", updated_at:"2026-12-28T03:30:00Z"}]);
  await ui.tick(250);
  await ui.clickId("sodaActivityExport");
  const report = await ui.downloads[0].href.text();
  assert.match(report, /03:30:00.*创作台生图队列.*RuntimeError.*内存或显存不足/);
  assert.doesNotMatch(report, /sensitive/);
});
