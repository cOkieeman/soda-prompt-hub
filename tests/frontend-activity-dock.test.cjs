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
  const nodes = {}, events = {}, timers = new Map(), calls = [], replies = [];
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
    window, URL,
    document:{readyState:"complete", createElement:() => dock, body:{appendChild(el) { el.isConnected = true; }}},
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  });
  return {
    node, dock, window, calls, replies,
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
