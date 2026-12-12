const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function read(name) {
  return fs.readFileSync(path.join(__dirname, "../src/prompt_hub/web_assets", name), "utf8");
}

class Element {
  constructor(text = "", value = "") {
    this.textContent = text;
    this.value = value;
    this.children = [];
    this.dataset = {};
    this.events = {};
  }
  append(...children) { this.children.push(...children); }
  contains(child) { return this.children.includes(child); }
  replaceChildren(...children) { this.children = children; this.textContent = ""; }
  setAttribute(key, value) { this[key] = value; }
  addEventListener(key, listener) { this.events[key] = listener; }
  click() { return this.events.click(); }
}

function setup(respond) {
  const host = new Element(), notices = [], requests = [];
  const context = {
    window:{}, document:{createElement:() => new Element()}, Option:Element,
    fetch:async (url, args) => {
      const body = args ? JSON.parse(args.body) : null;
      requests.push({url, body});
      const data = await respond(url, body);
      return {ok:data !== null, json:async () => data};
    },
  };
  vm.createContext(context);
  vm.runInContext(read("nai_history.js"), context);
  let changes = 0;
  const history = context.window.SodaNaiHistory.create({
    host, notice:message => notices.push(message), onFilter:() => ++changes,
  });
  const [toggle, label] = host.children;
  const params = (source_id = "nai-recipes") => {
    const out = new URLSearchParams({source_id, favorites_only:"false"});
    history.addParams(out);
    return out;
  };
  return {context, history, toggle, select:label.children[0], requests, notices, params,
    changes:() => changes};
}

test("history filters compose, reset without searching and never affect other sources", async () => {
  const ui = setup(() => [{name:"", count:2}, {name:"<summer>", count:1}]);
  await ui.history.refresh("soda-wildcards");
  assert.equal(ui.requests.length, 0);
  await ui.history.refresh("nai-recipes");
  assert.equal(ui.select.children[2].textContent, "<summer> · 1");
  ui.toggle.click();
  ui.select.value = ui.select.children[1].value;
  ui.select.events.change();
  assert.equal(ui.params().get("nai_group"), "");
  ui.select.value = ui.select.children[2].value;
  ui.select.events.change();
  assert.equal(ui.params().get("nai_group"), "<summer>");
  assert.equal(ui.params().get("nai_recent"), "true");
  assert.equal(ui.params().get("favorites_only"), "false");
  assert.equal(ui.params("soda-wildcards").has("nai_group"), false);
  ui.history.reset();
  assert.equal(ui.changes(), 3);
  assert.equal(ui.params().has("nai_recent"), false);
  assert.equal(ui.params().has("nai_group"), false);
});

test("group updates send only stable IDs and the name, and do not create usage", async () => {
  const ui = setup((url, body) => body ? {nai_group:body.group} : []);
  const item = {source_id:"nai-whiteboard", external_id:"W001", content:"private", favorite:false};
  const detail = new Element();
  await ui.history.refresh(item.source_id);
  ui.history.mountGroup(detail, item);
  assert.equal(detail.children.length, 0);
  item.favorite = true;
  ui.history.mountGroup(detail, item);
  const [label, save] = detail.children;
  label.children[0].value = "  透亮  ";
  await save.click();
  assert.equal(item.nai_group, "透亮");
  assert.deepEqual(ui.requests[1], {
    url:"/api/nai-recipes/group",
    body:{source_id:"nai-whiteboard", external_id:"W001", group:"透亮"},
  });
  assert.equal(ui.requests.some(request => request.url.endsWith("/use")), false);
});

test("only completed applications are recorded, and a failed history write is nonfatal", async () => {
  const ui = setup(() => null);
  const {context} = ui;
  const item = {source_id:"nai-whiteboard", external_id:"W021", content:"private", metadata:{}};
  const library = read("library.js");
  context.window.SodaPromptLibrary = {history:ui.history};
  const outcomes = [false, true];
  context.window.SodaWorkbench = {applyPromptFields:async () => outcomes.shift()};
  context.notice = message => ui.notices.push(message);
  vm.runInContext(library.slice(library.indexOf("  async function sendRecipe("),
    library.indexOf("  function inspect(")), context);
  await ui.history.record({source_id:"soda-wildcards"});
  await context.sendRecipe(item, {}, null, true);
  assert.equal(ui.requests.length, 0);
  await context.sendRecipe(item, {}, null, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(ui.requests, [{url:"/api/nai-recipes/use",
    body:{source_id:"nai-whiteboard", external_id:"W021"}}]);
  assert.match(ui.notices[0], /最近使用记录未保存/);
});

test("a stale group request cannot overwrite the newer source", async () => {
  let finish;
  const ui = setup(url => url.endsWith("nai-korean")
    ? new Promise(resolve => {finish = resolve;}) : [{name:"新组",count:1}]);
  const previous = ui.history.refresh("nai-korean");
  await ui.history.refresh("nai-whiteboard");
  finish([{name:"旧组",count:2}]);
  await previous;
  assert.match(ui.select.children[1].textContent, /新组/);
});
