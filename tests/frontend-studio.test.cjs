const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const assets = path.join(__dirname, "../src/prompt_hub/web_assets");
function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    get length() { return values.size; },
    key: index => Array.from(values.keys())[index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
}

function navigation(initialUrl, local = storage(), session = storage()) {
  const listeners = {};
  const frames = [];
  const history = [];
  const window = {
    location: new URL(initialUrl), scrollY: 0,
    addEventListener: (event, callback) => { listeners[event] = callback; },
    history: {
      scrollRestoration: "auto",
      pushState: (state, _, url) => { history.push(state); window.location = new URL(url); },
      replaceState: (state, _, url) => { history[history.length - 1] = state; window.location = new URL(url); },
    },
    scrollTo: ({top}) => { window.scrollY = top; },
  };
  const context = {window, localStorage: local, sessionStorage: session, URL, URLSearchParams,
    requestAnimationFrame: callback => frames.push(callback), setTimeout, clearTimeout};
  vm.runInNewContext(fs.readFileSync(path.join(assets, "navigation.js"), "utf8"), context);
  return {
    window, listeners, history, nav: window.PromptHubNavigation,
    frame: () => { while (frames.length) frames.shift()(); },
  };
}

test("opening the root starts creation even after a saved introduction", () => {
  for (const view of ["home", "gallery", "creative"]) {
    const app = navigation("http://localhost/", storage({"soda-prompt-hub-route-v1":JSON.stringify({view})}));
    assert.equal(app.nav.read().view, "creative");
  }
});

test("query route wins over a previously saved homepage", () => {
  const app = navigation("http://localhost/?view=studio&project=p1&step=caption",
    storage({"soda-prompt-hub-route-v1":'{"view":"home"}'}));
  assert.equal(app.nav.read().project, "p1");
  assert.equal(app.nav.read().step, "caption");
});

test("tagger route keeps its project across refresh", () => {
  const app = navigation("http://localhost/?view=tagger&project=p1");
  assert.equal(app.nav.read().view, "tagger");
  assert.equal(app.nav.read().project, "p1");
  app.nav.commit({view:"tagger",project:"p2"});
  const refreshed = navigation(app.window.location.href);
  assert.equal(refreshed.nav.read().view, "tagger");
  assert.equal(refreshed.nav.read().project, "p2");
});

test("tagger global navigation waits for saving before leaving the project", async () => {
  const source = fs.readFileSync(path.join(assets, "workbench.js"), "utf8");
  const handler = source.slice(source.indexOf("  async function saveBeforeNavigation("), source.indexOf("  function hideScreens()"));
  const base = fs.readFileSync(path.join(assets, "base.js"), "utf8");
  const setView = base.slice(base.indexOf("    async function setView(view"), base.indexOf("      window.SodaWorkbench?.hide();"));
  const calls = [];
  const pendingSaves = [];
  const context = {
    document: {body:{dataset:{appView:"tagger"}}},
    window: {
      SodaStudio: {save: () => new Promise(resolve => { pendingSaves.push(resolve); })},
      SodaWorkbench: {handles: () => false},
    },
    calls, navigationRun:0, state:{serial:0},
    message: () => assert.fail("Successful exit must not show an error"),
  };
  vm.runInNewContext(handler + "window.SodaWorkbench.saveBeforeNavigation = saveBeforeNavigation;\n" + setView + "calls.push(view);}", context);
  const exiting = context.setView("home");
  assert.deepEqual(calls, []);
  const latest = context.setView("prompts");
  pendingSaves[1]();
  await latest;
  pendingSaves[0]();
  await exiting;
  assert.deepEqual(calls, ["prompts"]);
});

test("a failed save keeps the tagger open and reports the error", async () => {
  const source = fs.readFileSync(path.join(assets, "workbench.js"), "utf8");
  const handler = source.slice(source.indexOf("  async function saveBeforeNavigation("), source.indexOf("  function hideScreens()"));
  const messages = [];
  const context = {
    root:{hidden:true}, state:{serial:0},
    window: {
      SodaStudio: {save: async () => { throw new Error("Save failed"); }},
      setPromptHubView: () => assert.fail("Failed save must not navigate"),
    },
    message: (text, error) => messages.push({text, error}),
  };
  vm.runInNewContext(handler, context);
  assert.equal(await context.saveBeforeNavigation(), false);
  assert.equal(context.root.hidden, false);
  assert.deepEqual(messages, [{text: "Save failed", error: true}]);
});

test("chat model manager retains its subpage on refresh and history navigation", () => {
  const first = navigation("http://localhost/?view=settings");
  first.nav.commit({view: "remote", tab: "endpoints"});
  const refreshed = navigation(first.window.location.href);
  assert.equal(refreshed.nav.read().view, "remote");
  assert.equal(refreshed.nav.read().tab, "endpoints");
  refreshed.nav.commit({view: "remote", tab: "tasks"});
  assert.equal(refreshed.nav.current().tab, "tasks");
});

test("opening chat connections carries an explicit endpoint route", () => {
  const source = fs.readFileSync(path.join(assets, "../remote_web.py"), "utf8");
  let observed;
  const context = {window: {setPromptHubView: (view, options) => {observed = {view, options};}}};
  vm.runInNewContext(source.split('\n').find(line => line.includes('window.openModelEndpoints=')), context);
  context.window.openModelEndpoints();
  assert.equal(observed.view, 'remote');
  assert.equal(observed.options.route.tab, 'endpoints');
});

test("dataset project list is a separate refreshable route from original home", () => {
  const app = navigation("http://localhost/?view=projects");
  assert.equal(app.nav.read().view, "projects");
  app.nav.commit({view:"home"}); app.nav.restore({view:"home"}); app.frame();
  assert.equal(app.nav.current().view,"home");
});

test("refresh restores project, subpage and scroll position", () => {
  const local = storage(), session = storage();
  const first = navigation("http://localhost/?view=studio&project=p1&step=generate", local, session);
  first.nav.commit(first.nav.read(), "replace");
  first.nav.restore(first.nav.current()); first.frame();
  first.window.scrollY = 1193; first.listeners.pagehide();
  const second = navigation(first.window.location.href, local, session);
  second.nav.commit(second.nav.read(), "replace");
  second.nav.restore(second.nav.current()); second.frame();
  assert.equal(second.window.scrollY, 1193);
  assert.equal(second.nav.current().step, "generate");
});

test("same navigation button preserves scroll and does not push duplicate history", () => {
  const app = navigation("http://localhost/?view=studio&project=p1&step=generate");
  app.nav.commit(app.nav.read(), "replace"); app.nav.restore(app.nav.current()); app.frame();
  app.window.scrollY = 980;
  app.nav.commit(app.nav.current()); app.nav.restore(app.nav.current()); app.frame();
  assert.equal(app.window.scrollY, 980);
  assert.equal(app.history.length, 0);
});

test("slow loading cannot overwrite the destination scroll position", () => {
  const app = navigation("http://localhost/?view=studio&project=p1&step=generate");
  const generate = app.nav.read(), caption = {...generate, step:"caption"};
  app.nav.commit(caption); app.nav.restore(caption); app.frame();
  app.window.scrollY = 435;
  app.nav.commit(generate); app.nav.restore(generate); app.frame();
  app.nav.commit(caption);
  app.window.scrollY = 0; app.nav.capture();
  app.nav.restore(caption); app.frame();
  assert.equal(app.window.scrollY, 435);
});

test("stale async restoration cannot scroll a newer route", () => {
  const app = navigation("http://localhost/?view=home");
  app.nav.commit({view:"home"}); app.nav.restore({view:"home"});
  app.nav.commit({view:"settings"}); app.window.scrollY = 720;
  app.frame();
  assert.equal(app.window.scrollY, 720);
});

test("back and forward use URL route and do not create another history entry", () => {
  const app = navigation("http://localhost/?view=home");
  let observed;
  app.window.setPromptHubView = (view, options) => { observed = {view, options}; };
  app.window.location = new URL("http://localhost/?view=studio&project=p2&step=review");
  app.listeners.popstate();
  assert.equal(observed.options.route.project, "p2");
  assert.equal(observed.options.route.step, "review");
  assert.equal(observed.options.historyMode, "none");
});

function studio(fetch, localStorage = storage(), sessionStorage = storage(), navigationType = "navigate", stubRecipeForm = false) {
  const nodes = new Map();
  const document = {
    body:{dataset:{}},
    querySelector: selector => {
      if (!nodes.has(selector)) nodes.set(selector, {textContent:"",innerHTML:"",value:"",dataset:{},querySelectorAll:() => []});
      return nodes.get(selector);
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  const events = {};
  const window = {dispatchEvent:() => {}, addEventListener:(name, listener) => {events[name] = listener;}};
  const context = {window, document, localStorage, sessionStorage, structuredClone, crypto:require("node:crypto").webcrypto,
    performance:{getEntriesByType:() => [{type:navigationType}]},
    fetch, File:class File {}, Option:class Option {}, Event, setTimeout, clearTimeout, setInterval:() => {}, URLSearchParams};
  let source = fs.readFileSync(path.join(assets, "studio.js"), "utf8");
  if (stubRecipeForm) source = source.replace("  function populateRecipe() {", "  function populateRecipe() { return;");
  source = source.replace('  document.addEventListener("DOMContentLoaded", () => {',
    '  window.testStudio = {state, loadDraft, otherDrafts, bindOtherDrafts, showDraftChoice, markChanged, saveCurrent, resolveDraft, persistCaptionDraft, saveCaption, renderCaptionEditor, previewBatch, usePreview, queueBatch, generationProgress};\n  document.addEventListener("DOMContentLoaded", () => {');
  vm.runInNewContext(source, context);
  window.testStudio.state.project = {
    project_id:"project-1", revision:3,
    studio:{body:"original",backend:"comfyui",locks:{},locked_values:{}},
  };
  return {...window.testStudio, nodes, document, localStorage, sessionStorage, events};
}

test("Wildcard V2 queues the preview, retries it by ID, and advances past the last seed after reload", async () => {
  const draws = [], submissions = [];
  let start = 42;
  const app = studio(async (url, options) => {
    let data;
    if (options.method === "PUT") {
      const update = JSON.parse(options.body);
      start = update.studio.text_seed;
      data = {revision:update.expected_revision + 1};
    } else if (url.endsWith("/preview")) {
      const seeds = [start, start + 1];
      draws.push(seeds);
      data = {preview_id:"batch-" + draws.length, rows:seeds.map(text_seed => ({text_seed}))};
    } else if (url.endsWith("/generate")) {
      submissions.push(JSON.parse(options.body).preview_id);
      if (submissions.length === 1) throw Error("lost response");
      data = {job_ids:["job-1", "job-2"]};
    } else {
      data = {images:[],jobs:[]};
    }
    return {ok:true,json:async () => data};
  });
  Object.assign(app.state.project.studio, {count:2, text_seed:start, text_mode:"wildcard", wildcard_v2:{enabled:true}});
  await app.previewBatch();
  await assert.rejects(app.queueBatch(), /lost response/);
  await app.queueBatch();
  const saved = JSON.parse(app.localStorage.getItem("soda-studio-preview-project-1"));
  assert.equal(saved.value.queued, true);
  app.usePreview(saved.value);
  await app.queueBatch();
  await app.queueBatch();
  assert.deepEqual(draws, [[42,43], [44,45], [46,47]]);
  assert.deepEqual(submissions, ["batch-1","batch-1","batch-2","batch-3"]);
});

for (const failed of [false,true]) {
  test(`a superseded preview cannot replace the latest draw or report an old error, failed=${failed}`, async () => {
    const requests = [];
    const app = studio((_url, options) => new Promise(resolve => requests.push({body:JSON.parse(options.body),resolve})));
    const older = app.previewBatch(1);
    await new Promise(resolve => setImmediate(resolve));
    const newer = app.previewBatch();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests.map(r => r.body),[{expected_revision:3,count:1},{expected_revision:3}]);
    const shown = {preview_id:"latest",rows:[{seed:222,text_seed:222}]};
    requests[1].resolve({ok:true,json:async () => shown});
    await newer;
    requests[0].resolve({ok:!failed,status:failed ? 409 : 200,json:async () => ({preview_id:"older",rows:[{seed:111,text_seed:111}]})});
    assert.equal(await older,null);
    assert.equal(app.state.preview.preview_id,"latest");
    assert.equal(app.state.lastDraw.seed,222);
    assert.equal(JSON.parse(app.localStorage.getItem("soda-studio-preview-project-1")).value.preview_id,"latest");
  });
}

for (const cached of [false,true]) {
  test(`a stale tab cannot silently generate from the saved recipe, cached=${cached}`, async () => {
    const calls = [];
    const app = studio(async (url, options) => {
      calls.push([url.split("/").at(-1), JSON.parse(options.body)]);
      return {ok:false,status:409,json:async () => ({detail:"review the current recipe"})};
    });
    app.state.project.studio.count = 1;
    if (cached) app.usePreview({preview_id:"cached",rows:[{seed:10}]});
    await assert.rejects(app.queueBatch(), /review the current recipe/);
    assert.deepEqual(calls,cached ? [["generate",{preview_id:"cached",expected_revision:3}]] : [["preview",{expected_revision:3}]]);
  });
}

test("generate waits for a redraw and submits its ID exactly once even with an older cached preview", async () => {
  let finish;
  const generated = [], app = studio(async (url, options) => {
    if (url.endsWith("/preview")) return new Promise(resolve => {finish = resolve;});
    if (url.endsWith("/generate")) generated.push(JSON.parse(options.body));
    return {ok:true,json:async () => ({job_ids:["job"],images:[],jobs:[]})};
  });
  app.state.project.studio.count = 1;
  app.usePreview({preview_id:"old",rows:[{seed:1}]});
  const draw = app.previewBatch(), queue = app.queueBatch();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(generated.length,0);
  finish({ok:true,json:async () => ({preview_id:"new",rows:[{seed:2}]})});
  await Promise.all([draw,queue]);
  assert.deepEqual(generated,[{preview_id:"new",expected_revision:3}]);
});

test("a newer draw supersedes the preview being prepared for generation without submitting either ID", async () => {
  const requests = [], generated = [];
  const app = studio(async (url, options) => {
    if (url.endsWith("/preview")) return new Promise(resolve => requests.push(resolve));
    if (url.endsWith("/generate")) generated.push(JSON.parse(options.body));
    return {ok:true,json:async () => ({job_ids:[],images:[],jobs:[]})};
  });
  app.state.project.studio.count = 1;
  const queue = app.queueBatch();
  await new Promise(resolve => setImmediate(resolve));
  const draw = app.previewBatch(1);
  await new Promise(resolve => setImmediate(resolve));
  requests[1]({ok:true,json:async () => ({preview_id:"latest",rows:[{seed:2}]})});
  await draw;
  requests[0]({ok:true,json:async () => ({preview_id:"superseded",rows:[{seed:1}]})});
  await queue;
  assert.deepEqual(generated,[]);
  assert.equal(app.state.preview.preview_id,"latest");
});

test("generation progress distinguishes queued, active, complete, and failed jobs", () => {
  const app = studio();
  const queued = app.generationProgress([{status:"queued"}]);
  assert.equal(queued.label, "排隊中，尚未出圖");
  assert.equal(queued.value, 0);

  const running = app.generationProgress([{status:"running",progress_current:0,progress_total:1}]);
  assert.equal(running.label, "正在出圖");
  assert.equal(running.value, null);

  const batch = app.generationProgress([{status:"completed"},{status:"running",progress_current:0,progress_total:1}]);
  assert.equal(batch.value, 50);

  const completed = app.generationProgress([{status:"completed"}]);
  assert.equal(completed.label, "已出圖，圖片已加入畫廊");
  assert.equal(completed.value, 100);

  const failed = app.generationProgress([{status:"failed",error:"provider unavailable"}]);
  assert.equal(failed.label, "出圖失敗");
  assert.equal(failed.value, 0);
});

test("typing creates a synchronous draft before the debounce can run", async () => {
  const app = studio(async () => ({ok:true,json:async () => ({revision:4})}));
  app.state.project.studio.body = "edited immediately before refresh";
  app.markChanged();
  const saved = JSON.parse(app.sessionStorage.getItem("soda-studio-draft-project-1"));
  assert.equal(saved.studio.body, "edited immediately before refresh");
  assert.equal(saved.revision, 3);
  await app.saveCurrent();
});

test("overlapping saves are serialized and preserve edits made during a request", async () => {
  const pending = [], bodies = [];
  const app = studio((url, options) => new Promise(resolve => {
    bodies.push(JSON.parse(options.body));
    pending.push(() => resolve({ok:true,json:async () => ({revision:3 + bodies.length})}));
  }));
  app.markChanged();
  const first = app.saveCurrent();
  app.state.project.studio.body = "newer text";
  app.markChanged();
  pending.shift()(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].expected_revision, 4);
  assert.equal(bodies[1].studio.body, "newer text");
  pending.shift()(); await first;
  assert.equal(app.sessionStorage.getItem("soda-studio-draft-project-1"), null);
});

test("failed save retains the local draft for recovery", async () => {
  const app = studio(async () => ({ok:false,status:409,json:async () => ({detail:"revision conflict"})}));
  app.markChanged();
  await assert.rejects(app.saveCurrent(), /revision conflict/);
  assert.ok(app.sessionStorage.getItem("soda-studio-draft-project-1"));
  assert.equal(app.state.dirty, true);
});

for (const keep of [false, true]) {
  test(`a late save cannot erase a second tab's conflicting draft, reload and keep=${keep}`, async () => {
    const key = "soda-studio-draft-project-1", backups = storage(), secondTab = storage();
    let finish, current;
    const response = (data, status = 200) => ({ok:status < 400, status, json:async () => data});
    const server = async (_url, options) => {
      if (options.method !== "PUT") return response({project:current});
      const body = JSON.parse(options.body);
      if (body.expected_revision !== current.revision) return response({detail:"revision conflict"},409);
      current = {...current, revision:current.revision + 1, studio:body.studio};
      return response(current);
    };
    const a = studio((url, options) => new Promise(resolve => { finish = () => resolve(server(url,options)); }),backups);
    const b = studio(server,backups,secondTab);
    current = structuredClone(a.state.project);
    a.state.project.studio.body = "accepted A";
    a.markChanged();
    const saving = a.saveCurrent();
    b.state.project.studio.body = "keep B";
    b.markChanged();
    const bRaw = secondTab.getItem(key);
    finish();
    await saving;
    assert.equal(secondTab.getItem(key),bRaw);
    assert.equal(backups.getItem(key + ":" + JSON.parse(bRaw).editor),bRaw);
    await assert.rejects(b.saveCurrent(), /revision conflict/);
    assert.equal(b.nodes.get("#studioDraftRecovery").hidden,false);
    const reopened = studio(server,backups,secondTab,"reload",true);
    reopened.state.project = structuredClone(current);
    reopened.loadDraft(reopened.state.project);
    assert.equal(reopened.state.project.studio.body,"keep B");
    assert.equal(reopened.state.pendingDraft.owned,true);
    await reopened.resolveDraft(keep);
    assert.equal(current.studio.body,keep ? "keep B" : "accepted A");
    assert.equal(current.revision,keep ? 5 : 4);
    assert.equal(reopened.state.project.studio.body,current.studio.body);
    assert.equal(secondTab.getItem(key),null);
    assert.equal(backups.getItem(key + ":" + JSON.parse(bRaw).editor),null);
  });
}

test("legacy project drafts migrate before the shared key is removed", async () => {
  const key = "soda-studio-draft-project-1";
  const old = {revision:3,studio:{body:"pre-update project draft"},step:"generate"};
  const backups = storage({[key]:JSON.stringify(old)});
  const app = studio(async () => ({ok:true,json:async () => ({revision:4})}),backups);
  app.loadDraft(app.state.project);
  const migrated = JSON.parse(app.sessionStorage.getItem(key));
  assert.equal(migrated.studio.body,old.studio.body);
  assert.equal(app.state.dirty,true);
  assert.equal(backups.getItem(key),null);
  assert.equal(JSON.parse(backups.getItem(key + ":" + migrated.editor)).studio.body,old.studio.body);
  await app.saveCurrent();
  assert.equal(backups.getItem(key + ":" + migrated.editor),null);
});

test("editing a conflicting draft and reloading again still requires a decision", async () => {
  const key = "soda-studio-draft-project-1", shared = storage(), tab = storage();
  const old = studio(undefined,shared,tab);
  old.state.project.studio.body = "older local draft";
  old.markChanged();
  clearTimeout(old.state.saveTimer);
  const server = {project_id:"project-1",revision:4,studio:{body:"server version"}};
  let puts = 0;
  const response = async () => {puts++;return {ok:true,json:async () => ({revision:5})};};
  const reloaded = studio(response,shared,tab,"reload");
  reloaded.state.project = structuredClone(server);
  reloaded.loadDraft(reloaded.state.project);
  assert.equal(reloaded.state.pendingDraft.owned,true);
  reloaded.state.project.studio.body = "edit after reloading the conflict";
  reloaded.markChanged();
  assert.equal(JSON.parse(tab.getItem(key)).unresolved,true);
  const again = studio(response,shared,tab,"reload");
  again.state.project = structuredClone(server);
  again.loadDraft(again.state.project);
  assert.equal(again.state.project.studio.body,"edit after reloading the conflict");
  assert.equal(again.state.pendingDraft.owned,true);
  await assert.rejects(again.saveCurrent(), /草稿版本/);
  assert.equal(puts,0);
});

test("other-draft choices captured for one project cannot be used after a project switch", async () => {
  const shared = storage();
  const first = studio(undefined,shared);
  first.state.project.studio.body = "draft belonging to project 1";
  first.markChanged();
  clearTimeout(first.state.saveTimer);
  const other = studio(undefined,shared);
  let onOpen, onChoose;
  const select = {value:"0",replaceChildren() {}};
  const button = {addEventListener(_event,callback) {onChoose = callback;}};
  const panel = {open:true,querySelector:name => name === "select" ? select : button,
    addEventListener(_event,callback) {onOpen = callback;}};
  other.document.createElement = () => panel;
  other.nodes.set("#studioDraftRecovery",{after() {}});
  other.bindOtherDrafts();
  onOpen();
  assert.equal(button.disabled,false);
  other.state.project = {...other.state.project,project_id:"project-2"};
  await onChoose();
  assert.equal(other.state.pendingDraft,undefined);
  assert.equal(other.state.project.studio.body,"original");
});

test("a fresh tab can explicitly recover a crash backup without claiming a live writer's edits", async () => {
  const key = "soda-studio-draft-project-1", backups = storage();
  const old = studio(undefined,backups);
  old.state.project.studio.body = "unsubmitted draft";
  old.markChanged();
  clearTimeout(old.state.saveTimer);
  let current = {revision:4,studio:{body:"current saved recipe"}};
  const newcomer = studio(async (_url, options) => {
    if (options.method === "PUT") {
      const body = JSON.parse(options.body);
      assert.equal(body.expected_revision,current.revision);
      current = {revision:5,studio:body.studio};
    }
    return {ok:true,json:async () => options.method === "PUT" ? current : {project:current}};
  },backups,storage(),"navigate",true);
  Object.assign(newcomer.state.project,structuredClone(current));
  newcomer.loadDraft(newcomer.state.project);
  assert.equal(newcomer.state.project.studio.body,"current saved recipe");
  assert.equal(newcomer.state.pendingDraft,undefined);
  const [option] = newcomer.otherDrafts(newcomer.state.project);
  assert.equal(option.draft.studio.body,"unsubmitted draft");
  newcomer.showDraftChoice(option.raw,false);
  await newcomer.resolveDraft(true);
  assert.equal(current.studio.body,"unsubmitted draft");
  assert.equal(old.sessionStorage.getItem(key),option.raw);
  assert.equal(backups.getItem(key + ":" + option.draft.editor),option.raw);
  newcomer.state.project.studio.body = "later unrelated edit";
  assert.equal(newcomer.otherDrafts(newcomer.state.project).length,0);
  old.state.project.studio.body = "the writer kept editing";
  old.markChanged();
  clearTimeout(old.state.saveTimer);
  assert.equal(newcomer.otherDrafts(newcomer.state.project)[0].draft.studio.body,"the writer kept editing");
});

test("retrying a recovered draft after a conflict and reload acknowledges the original backup", async () => {
  const key = "soda-studio-draft-project-1", shared = storage(), tab = storage();
  const writer = studio(undefined,shared);
  writer.state.project.studio.body = "recovered text";
  writer.markChanged();
  clearTimeout(writer.state.saveTimer);
  let current = {project_id:"project-1",revision:4,studio:{body:"server recipe"}};
  const puts = [];
  const server = async (_url, options) => {
    if (options.method !== "PUT") return {ok:true,json:async () => ({project:structuredClone(current)})};
    const update = JSON.parse(options.body);
    puts.push(update.expected_revision);
    if (puts.length === 1) current = {...current,revision:5,studio:{body:"intervening edit"}};
    if (update.expected_revision !== current.revision) return {ok:false,status:409,json:async () => ({detail:"revision conflict"})};
    current = {...current,revision:current.revision + 1,studio:update.studio};
    return {ok:true,json:async () => ({revision:current.revision})};
  };
  const editor = studio(server,shared,tab,"navigate",true);
  editor.state.project = structuredClone(current);
  const [record] = editor.otherDrafts(editor.state.project);
  editor.showDraftChoice(record.raw,false);
  await assert.rejects(editor.resolveDraft(true), /revision conflict/);
  assert.equal(current.studio.body,"intervening edit");
  assert.equal(editor.state.pendingDraft.owned,true);
  assert.deepEqual(JSON.parse(tab.getItem(key)).recovered,{editor:record.draft.editor,version:record.draft.version});
  const reload = studio(server,shared,tab,"reload",true);
  reload.state.project = structuredClone(current);
  reload.loadDraft(reload.state.project);
  assert.equal(reload.state.project.studio.body,"recovered text");
  assert.equal(reload.state.pendingDraft.owned,true);
  await reload.resolveDraft(true);
  assert.deepEqual(puts,[4,5]);
  assert.equal(current.studio.body,"recovered text");
  assert.equal(current.revision,6);
  assert.equal(tab.getItem(key),null);
  assert.equal(shared.getItem(key + ":" + record.draft.editor),record.raw);
  reload.state.project.studio.body = "later edit";
  assert.equal(reload.otherDrafts(reload.state.project).length,0);
});

test("Studio starts and saves through the API with browser draft storage blocked", async () => {
  const unavailable = {getItem() {throw Error("storage blocked");},setItem() {throw Error("storage blocked");},
    removeItem() {throw Error("storage blocked");}};
  const app = studio(async () => ({ok:true,json:async () => ({revision:4})}),unavailable,unavailable,"reload");
  app.markChanged();
  await app.saveCurrent();
  assert.equal(app.state.project.revision,4);
});

test("typing in the visible recipe cancels an unconfirmed external draft choice", async () => {
  const shared = storage(), writer = studio(undefined,shared);
  writer.state.project.studio.body = "foreign draft";
  writer.markChanged();
  clearTimeout(writer.state.saveTimer);
  let submitted;
  const editor = studio(async (_url, options) => {
    submitted = JSON.parse(options.body);
    return {ok:true,json:async () => ({revision:4})};
  },shared);
  const [record] = editor.otherDrafts(editor.state.project);
  editor.showDraftChoice(record.raw,false);
  editor.state.project.studio.body = "own edit";
  editor.markChanged();
  assert.equal(editor.state.pendingDraft,null);
  assert.equal(editor.nodes.get("#studioDraftRecovery").hidden,true);
  await editor.saveCurrent();
  assert.equal(submitted.studio.body,"own edit");
  assert.equal(editor.otherDrafts(editor.state.project)[0].raw,record.raw);
});

test("a newly opened tab with cloned sessionStorage cannot publish or remove its opener's edits", async () => {
  const key = "soda-studio-draft-project-1", shared = storage();
  const writer = studio(undefined,shared);
  writer.state.project.studio.body = "opener work in progress";
  writer.markChanged();
  clearTimeout(writer.state.saveTimer);
  const raw = writer.sessionStorage.getItem(key);
  const clone = storage({[key]:raw, "soda-studio-draft-editor":JSON.parse(raw).editor});
  const duplicate = studio(async () => ({ok:true,json:async () => ({revision:4})}),shared,clone);
  duplicate.loadDraft(duplicate.state.project);
  assert.equal(duplicate.state.project.studio.body,"original");
  assert.equal(duplicate.state.dirty,false);
  duplicate.state.project.studio.body = "independent edit";
  duplicate.markChanged();
  await duplicate.saveCurrent();
  assert.equal(writer.sessionStorage.getItem(key),raw);
  assert.equal(shared.getItem(key + ":" + JSON.parse(raw).editor),raw);
});

test("tagger keeps the caption of an unindexed image accessible without requesting its original", () => {
  const app = studio();
  app.document.body.dataset.appView = "tagger";
  app.state.images = [{item_id:"lost", title:"Missing image", availability:"missing", caption:{long:"Saved caption"}}];
  app.renderCaptionEditor("lost");
  const editor = app.nodes.get("#studioCaptionEditor").innerHTML;
  assert.match(editor, /圖庫索引已移除/);
  assert.match(editor, /Saved caption/);
  assert.doesNotMatch(editor, /<img\b/);
});

test("caption typing preserves every field and confirmation per image", () => {
  const app = studio();
  const form = {elements:{
    long:{value:"long draft"},medium:{value:"medium draft"},short:{value:"short draft"},
    json:{value:'{"regions":[]}'},confirmed:{checked:true},
  }};
  app.nodes.set("#studioCaptionForm", form);
  app.state.selectedImage = "image-1";
  app.state.images = [{item_id:"image-1",updated_at:"version-1"}];
  app.persistCaptionDraft();
  const saved = JSON.parse(app.localStorage.getItem("soda-studio-caption-project-1-image-1"));
  assert.equal(saved.long, "long draft");
  assert.equal(saved.json, '{"regions":[]}');
  assert.equal(saved.confirmed, true);
});

for (const edit of ["unchanged", "same image", "another image", "another project", "save failed"]) {
  test(`caption save handles a pending request with ${edit}`, async () => {
    let finish;
    const images = ["a","b"].map(item_id => ({
      item_id, title:item_id, updated_at:"v1", kind:"candidate", review:"approved", caption:{},
    }));
    const requests = [];
    const app = studio((url, options) => {
      requests.push(url);
      if (options.method !== "PUT") return Promise.resolve({ok:true,json:async () => ({images,jobs:[]})});
      assert.equal(JSON.parse(options.body).caption.long, "submitted");
      return new Promise(resolve => {
        finish = () => resolve({ok:edit !== "save failed",json:async () => ({detail:"save failed"})});
      });
    });
    const form = {elements:{
      long:{value:"submitted"},medium:{value:""},short:{value:""},json:{value:"{}"},confirmed:{checked:true},
    }};
    app.nodes.set("#studioCaptionForm", form);
    app.state.images = images;
    app.state.selectedImage = "a";
    app.persistCaptionDraft();
    const submittedKey = "soda-studio-caption-project-1-a";
    const saving = app.saveCaption(form);
    if (edit === "another image") app.state.selectedImage = "b";
    if (edit === "another project") app.state.project = {...app.state.project, project_id:"project-2"};
    if (!["unchanged","save failed"].includes(edit)) {
      form.elements.long.value = "edited while saving";
      app.persistCaptionDraft();
    }
    finish();
    if (edit === "save failed") await assert.rejects(saving, /save failed/);
    else await saving;
    assert.equal(requests[0], "/api/studio/projects/project-1/images/a");
    if (edit === "another project") assert.equal(requests.length, 1);
    const status = app.nodes.get("#studioCaptionSaveState").textContent;
    if (edit === "unchanged") {
      assert.equal(app.localStorage.getItem(submittedKey), null);
      assert.equal(status, "標注已保存");
    } else {
      const activeKey = `soda-studio-caption-${app.state.project.project_id}-${app.state.selectedImage}`;
      assert.equal(JSON.parse(app.localStorage.getItem(activeKey)).long, form.elements.long.value);
      if (activeKey !== submittedKey) assert.equal(app.localStorage.getItem(submittedKey), null);
      assert.notEqual(status, "標注已保存");
    }
  });
}

test("saving a reopened caption editor sends its edits after the earlier PUT", async () => {
  const images = [{item_id:"a", title:"a", updated_at:"v1", kind:"candidate", review:"approved", caption:{}}];
  const saves = [];
  const app = studio((_url, options) => {
    if (options.method !== "PUT") return Promise.resolve({ok:true, json:async () => ({images,jobs:[]})});
    const body = JSON.parse(options.body);
    return new Promise(resolve => saves.push({body, finish:() => resolve({ok:true, json:async () => ({})})}));
  });
  app.state.images = images;
  app.state.selectedImage = "a";
  const form = {elements:{long:{value:"first"},medium:{value:""},short:{value:""},json:{value:"{}"},confirmed:{checked:false}}};
  app.nodes.set("#studioCaptionForm", form);
  app.persistCaptionDraft();
  const first = app.saveCaption(form);
  const reopened = structuredClone(form);
  reopened.elements.long.value = "second";
  reopened.elements.confirmed.checked = true;
  app.nodes.set("#studioCaptionForm", reopened);
  app.persistCaptionDraft();
  const second = app.saveCaption(reopened);
  assert.equal(saves.length, 1);
  saves[0].finish();
  await first;
  assert.equal(saves[1].body.caption.long, "second");
  assert.equal(saves[1].body.caption_confirmed, true);
  const key = "soda-studio-caption-project-1-a";
  assert.equal(JSON.parse(app.localStorage.getItem(key)).long, "second");
  saves[1].finish();
  await second;
  assert.equal(app.localStorage.getItem(key), null);
  assert.equal(app.nodes.get("#studioCaptionSaveState").textContent, "標注已保存");
});

function theme(saved, darkSystem = false) {
  const localStorage = storage(saved ? {"soda-prompt-hub-theme-v1":saved} : {});
  const listeners = {}, systemListeners = {};
  const selects = [{value:""},{value:""}];
  const document = {
    documentElement:{dataset:{}},
    querySelectorAll: () => selects,
    addEventListener: (name, callback) => { listeners[name] = callback; },
  };
  const system = {matches:darkSystem,addEventListener:(name,callback) => { systemListeners[name] = callback; }};
  const window = {
    matchMedia: () => system,
    addEventListener: (name, callback) => { listeners[name] = callback; },
    location:{reload:() => assert.fail("Theme change must not reload the document")},
  };
  vm.runInNewContext(fs.readFileSync(path.join(assets,"theme.js"),"utf8"),{window,document,localStorage});
  return {document,selects,system,systemListeners,listeners,localStorage};
}

test("dark theme is applied in the head before the first page render", () => {
  const app = theme();
  assert.equal(app.document.documentElement.dataset.theme,"dark");
  assert.equal(app.selects[0].value,"dark");
});

test("manual light selection persists through refresh without changing route", () => {
  const app = theme();
  app.listeners.change({target:{matches:() => true,value:"light"}});
  assert.equal(app.localStorage.getItem("soda-prompt-hub-theme-v1"),"light");
  assert.equal(app.selects[1].value,"light");
  assert.equal(theme("light").document.documentElement.dataset.theme,"light");
});

test("system preference responds to OS changes and preserves manual dark", () => {
  const app = theme("system",false);
  assert.equal(app.document.documentElement.dataset.theme,"light");
  app.system.matches = true; app.systemListeners.change();
  assert.equal(app.document.documentElement.dataset.theme,"dark");
  app.listeners.change({target:{matches:() => true,value:"dark"}});
  app.system.matches = false; app.systemListeners.change();
  assert.equal(app.document.documentElement.dataset.theme,"dark");
});

test("appearance stays synchronized between open pages", () => {
  const app = theme();
  app.listeners.storage({key:"soda-prompt-hub-theme-v1",newValue:"light"});
  assert.equal(app.document.documentElement.dataset.theme,"light");
  assert.equal(app.selects[0].value,"light");
});

function palette(dark) {
  const tokens = {};
  for (const name of ["base.css", "studio.css", "theme.css"]) {
    const css = fs.readFileSync(path.join(assets, name), "utf8");
    const blocks = [...css.matchAll(/:root\s*\{([^}]+)\}/g)].map(match => match[1]);
    if (dark) blocks.push(...[...css.matchAll(/html\[data-theme="dark"\]\s*\{([^}]+)\}/g)].map(match => match[1]));
    for (const block of blocks) {
      for (const match of block.matchAll(/(--[\w-]+):\s*(#[\da-f]{6})\s*;/gi)) tokens[match[1]] = match[2];
    }
  }
  return tokens;
}

function contrast(foreground, background) {
  function luminance(hex) {
    const channels = hex.slice(1).match(/../g).map(channel => {
      const value = Number.parseInt(channel, 16) / 255;
      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
    });
    return channels.reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  }
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + .05) / (values[1] + .05);
}

for (const dark of [false, true]) {
  test(`${dark ? "dark" : "light"} palette keeps text, fields and selected actions above 4.5:1`, () => {
    const tokens = palette(dark);
    for (const [foreground, background] of [
      ["--ink", "--paper"], ["--muted", "--paper-deep"], ["--muted", "--field-bg"],
      ["--on-acid", "--acid"], ["--on-signal", "--signal-fill"],
      ["--inverse-text", "--inverse-bg"], ["--inverse-muted", "--inverse-bg"],
      ["--studio-muted", "--studio-paper"],
    ]) {
      const ratio = contrast(tokens[foreground], tokens[background]);
      assert.ok(ratio >= 4.5, `${foreground} on ${background} has contrast ${ratio.toFixed(2)}`);
    }
  });
}

test("legacy panel backgrounds keep their own inverse and action tokens", () => {
  const files = [
    ...["base.css", "creative.css", "gallery.css", "optional_models.css"].map(name => path.join(assets, name)),
    ...["search", "workspace", "lora", "comfy", "remote", "source_center"].map(name => path.join(assets, `../${name}_web.py`)),
  ];
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(source, /background(?:-color)?:\s*var\(--(?:ink|signal)\)/, file);
    assert.doesNotMatch(source, /font(?:-size)?:[^;{}\n]*\b(?:[6-9]|1[0-2])px\b/, file);
  }
});

test("dataset preview growth keeps browser scroll anchoring disabled inside its page", () => {
  const css = fs.readFileSync(path.join(assets, "studio.css"), "utf8");
  assert.match(css, /\.studio-page\s*\{\s*overflow-anchor:\s*none;\s*\}/);
});

for (const [locale, title, count, preview] of [
  ["zh-CN", "数据集生成", "MOSS · 3 张图片 · 2 张已采用", "已准备 6 组提示词。"],
  ["zh-TW", "資料集生成", "MOSS · 3 張圖片 · 2 張已採用", "已準備 6 組提示詞。"],
  ["en", "Dataset generation", "MOSS · 3 images · 2 selected", "6 prompts prepared."],
]) {
  test(`dataset studio uses the shared ${locale} locale for static and dynamic messages`, () => {
    const context = {
      window: {}, navigator: {language: locale},
      document: {documentElement: {}, addEventListener: () => {}},
      localStorage: storage({"soda-prompt-hub-ui-language": locale}),
    };
    vm.createContext(context);
    for (const name of ["workbench_i18n.js", "studio_i18n.js", "i18n.js"]) {
      vm.runInContext(fs.readFileSync(path.join(assets, name), "utf8"), context);
    }
    const t = context.window.promptHubI18n.t;
    assert.equal(context.window.promptHubI18n.getLocale(), locale);
    assert.equal(t("資料集生成"), title);
    assert.equal(t("MOSS · 3 張圖片 · 2 張已採用"), count);
    assert.equal(t("已準備 6 組提示詞。"), preview);
    assert.equal(t(t("資料集生成")), title);
    assert.equal(t("1girl, solo, __pose/standing__"), "1girl, solo, __pose/standing__");
    assert.equal(t("https://example.test/v1"), "https://example.test/v1");
  });
}


test("creation engine survives refresh independently of dataset routes", () => {
  const app=navigation("http://localhost/?view=creative&engine=novelai&project=draft-nai");
  assert.equal(app.nav.read().engine,"novelai");
  app.nav.commit(app.nav.read(),"replace");app.nav.restore(app.nav.current());app.frame();
  const restored=navigation(app.window.location.href);
  assert.equal(restored.nav.read().project,"draft-nai");
  assert.equal(restored.nav.read().engine,"novelai");
});

test("gallery detail route updates preserve scroll capture", () => {
  const app=navigation("http://localhost/?view=gallery&tab=local");
  app.nav.commit(app.nav.read(),"replace");app.nav.restore(app.nav.current());app.frame();
  app.window.scrollY=800;
  app.nav.commit({...app.nav.current(),asset:"asset-one"},"replace",{preserveScroll:true});
  app.window.scrollY=850;app.nav.capture();
  app.nav.restore(app.nav.current());app.frame();
  assert.equal(app.window.scrollY,850);
  assert.equal(app.nav.current().asset,"asset-one");
});

test("online gallery tab is restored from its explicit URL", () => {
  const app=navigation("http://localhost/?view=gallery&tab=online");
  assert.equal(app.nav.read().tab,"online");
  assert.equal(app.nav.read().view,"gallery");
});

test("a local gallery category can be bookmarked and stays local when switching tabs", () => {
  const app = navigation("http://localhost/?view=gallery&tab=local&kind=work");
  assert.equal(app.nav.read().kind, "work");
  app.nav.commit({...app.nav.read(), kind:"reference"}, "replace");
  assert.equal(navigation(app.window.location.href).nav.read().kind, "reference");
  app.nav.commit({...app.nav.read(), tab:"online"});
  assert.equal(app.window.location.searchParams.has("kind"), false);
  assert.equal(navigation("http://localhost/?view=gallery&kind=unknown").nav.read().kind, undefined);
});

test("Soda gallery cards show both source previews and the selected compiled edition", () => {
  const source = fs.readFileSync(path.join(assets, "gallery_workbench.js"), "utf8");
  const available = [
    {key:"anima/flex",name:"Anima",text:"tag one, tag two"},
    {key:"moss/wide_21x9",name:"MOSS · 21:9",text:"Wide shot."},
  ];
  const context = {library:{editions:() => available, defaultEdition:() => available[1]}, esc:value => String(value ?? "")};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function sodaCard("), source.indexOf("  async function searchSodaGallery")), context);
  const item = {title:"Sample",metadata:{line:"cinema_style",image_refs:[{model_family:"krea2"},{model_family:"anima"}]},
    visuals:[{original_url:"/first",thumbnail_url:"/thumb1"},{original_url:"/second",thumbnail_url:"/thumb2"}]};
  const card = context.sodaCard(item, 0);
  assert.match(card, /href="\/first".*src="\/thumb1".*KREA2/);
  assert.match(card, /href="\/second".*src="\/thumb2".*ANIMA/);
  assert.match(card, /value="moss\/wide_21x9" selected/);
  assert.match(card, /data-soda-text data-i18n-ignore>Wide shot\./);
  assert.match(card, /data-soda-send/);
  assert.doesNotMatch(card, /data-gallery-select|galleryDelete|soda-gallery-rendered/);
});

test("Soda gallery restores its tab and pages a source-filtered search without stale results", async () => {
  assert.equal(navigation("http://localhost/?view=gallery&tab=soda-wildcards").nav.read().tab, "soda-wildcards");
  const source = fs.readFileSync(path.join(assets, "gallery_workbench.js"), "utf8");
  assert.match(source, /type="checkbox" name="has_visual" checked/);
  const fields = {category:{value:"cinema_style/geometry_depth",options:[{},{}]}, query:{value:"old"},has_visual:{checked:true}};
  let finishOld;
  const requests = [];
  const grid = {innerHTML:""};
  const context = {sodaForm:{elements:fields}, sodaStatus:{}, sodaGrid:grid, $:() => ({}),
    soda:{querySelectorAll:() => [], querySelector:() => ({})}, URLSearchParams, sodaCard:item => item.title,
    fetch:async url => {
      const params = new URL(url, "http://localhost").searchParams;
      requests.push(params);
      if (params.get("query") === "old") await new Promise(resolve => {finishOld = resolve;});
      const total = params.get("query") === "absent" ? 0 : 55;
      return {ok:true, json:async () => ({total, results:total ? [{title:params.get("query")}] : []})};
    }};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  const pageSize ="), source.indexOf("  function sodaCard(")), context);
  vm.runInContext(source.slice(source.indexOf("  async function searchSodaGallery"), source.indexOf("  sodaForm.addEventListener")), context);
  const waiting = context.searchSodaGallery(1);
  fields.query.value = "new";
  await context.searchSodaGallery(2);
  finishOld();
  await waiting;
  assert.equal(grid.innerHTML, "new");
  assert.equal(requests[1].get("source_id"), "soda-wildcards");
  assert.equal(requests[1].get("category"), "cinema_style/geometry_depth");
  assert.equal(requests[1].get("offset"), requests[1].get("limit"));
  assert.equal(requests[1].get("has_visual"), "true");
  fields.query.value = "absent";
  await context.searchSodaGallery(1);
  assert.match(context.sodaStatus.textContent, /取消「只看有預覽」/);
  fields.has_visual.checked = false;
  await context.searchSodaGallery(1);
  assert.equal(requests.at(-1).get("has_visual"), "false");
  assert.equal(requests.at(-1).get("offset"), "0");
  assert.match(context.sodaStatus.textContent, /沒有符合條件/);
  fields.category.options = [{}];
  await context.searchSodaGallery(1);
  assert.match(context.sodaStatus.textContent, /匯入本地目錄/);
});

test("launcher quality and UC presets follow the selected model and preserve user text", () => {
  const context = {window: {}};
  vm.runInNewContext(fs.readFileSync(path.join(assets, "novelai_presets.js"), "utf8"), context);
  const presets = context.window.SodaNaiPresets;
  assert.equal(presets.quality("nai-diffusion-5-full", "light"), "very aesthetic, amazing quality, no text");
  assert.equal(presets.quality("nai-diffusion-4-5-full", "standard"), "location, very aesthetic, masterpiece, no text");
  assert.match(presets.negative("nai-diffusion-5-full", "light"), /0::ai-generated::/);
  assert.doesNotMatch(presets.negative("nai-diffusion-4-5-full", "light"), /0::ai-generated::/);
  const heavy = presets.negative("nai-diffusion-5-full", "heavy");
  const light = presets.negative("nai-diffusion-5-full", "light");
  const manual = "-3::artist collaboration::, watermark";
  assert.equal(presets.replace(heavy + ", " + manual, heavy, light, true), light + ", " + manual);
  assert.equal(presets.replace(manual, heavy, "", true), manual);
  assert.equal(presets.replace(light + ", " + manual, light, "", true), manual);
  assert.equal(presets.replace("signature, no text", "", "no text", false), "signature, no text");
});

test("typing into the canvas seed updates the inputs saved in the recipe immediately", () => {
  const source = fs.readFileSync(path.join(assets, "creation_canvas.js"), "utf8");
  const start = source.indexOf("  function updateSeed(event) {");
  const end = source.indexOf('  $("#creationSeed").addEventListener', start);
  const saved = {seed: 1, seed_mode: "increment"};
  const errors = [];
  const fields = {};
  for (const name of ["seed", "seed_mode"]) {
    fields[`[data-recipe="${name}"]`] = {
      value: saved[name],
      dispatchEvent(event) { assert.equal(event.type, "input"); saved[name] = this.value; },
    };
  }
  fields["#creationSeedLock"] = {setAttribute() {}, innerHTML: ""};
  const context = {
    $: selector => fields[selector], state: {engine: "novelai"}, recipe: () => saved,
    icon: value => value, translate: value => value, showError: error => errors.push(error),
    Event: class {constructor(type) {this.type = type;}},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const input = {value: "123456"};
  context.updateSeed({type: "input", target: input});
  assert.equal(Number(saved.seed), 123456);
  assert.equal(saved.seed_mode, "fixed");
  input.value = "";
  context.updateSeed({type: "input", target: input});
  assert.equal(saved.seed_mode, "random");
  assert.equal(Number(saved.seed), 123456);
  input.value = String(2 ** 32);
  context.updateSeed({type: "change", target: input});
  assert.equal(errors.length, 1);
  assert.equal(Number(saved.seed), 123456);
});

test("reverse extraction only displays and applies a result in its originating project", async () => {
  const source = fs.readFileSync(path.join(assets, "creation_canvas.js"), "utf8");
  const a = {project_id:"a"}, b = {project_id:"b"};
  let project = a, finish;
  const edits = [], finalText = {value:""};
  const row = {key:"person", use:{checked:true}, lock:{checked:false}, source:{value:""}};
  const context = vm.createContext({
    AbortController, reverseProject:a, current:()=>({project}), state:{}, rows:[row], finalText,
    primary:{value:"i",options:[{value:"i",textContent:"image"}]}, vision:{value:"model"},
    statusLine:{}, runReverse:{}, signature:()=>"i", translate:v=>v, threshold:()=>null,
    rv:()=>({value:"vision"}), cancelReverse(){}, clearRow(){}, formatField(){},
    compose(){finalText.value=row.data.long;}, recipe:()=>({}), $:()=>({value:""}),
    setFields:f=>edits.push(f.body), selectTab(){},
    api:()=>new Promise(resolve=>{finish=long=>resolve({fields:{person:{long}},sources:["model"],failed:[]});}),
  });
  vm.runInContext(source.slice(source.indexOf("  async function reversePrompt("),
    source.indexOf('  rv("Copy").onclick')),context);
  const run = context.reversePrompt();
  finish("caption A");
  await run;
  context.applyReverse("apply");
  project=b;
  context.applyReverse("apply");
  assert.deepEqual(edits,["caption A"]);
  project=a;
  const late=context.reversePrompt();
  project=b;
  finish("stale");
  await late;
  assert.equal(finalText.value,"caption A");
});

test("canvas blocks Precise on V4 and reports incompatible active references on V4.5", () => {
  const source = fs.readFileSync(path.join(assets, "creation_canvas.js"), "utf8");
  const inputs = ["vibe","precise","img2img","reverse"].map(kind => ({dataset:{canvasReference:kind}}));
  const notes = {vibe:{}, precise:{}};
  let model = "nai-diffusion-4-full";
  const images = ["vibe","precise"].map(mode => ({kind:"reference", mode, review:"pending"}));
  const context = vm.createContext({referenceInputs:inputs, state:{referenceImporting:false},
    current:() => ({images}), recipe:() => ({novelai_mode:"mixed"}), referenceKind:image => image.mode,
    modelName:() => model, translate:value => value, $:selector => notes[selector.split('"')[1]],
  });
  vm.runInContext(source.slice(source.indexOf("  function updateReferenceInputs()"), source.indexOf("  async function api(")), context);
  context.updateReferenceInputs();
  assert.deepEqual(inputs.map(input => input.disabled), [false,true,false,false]);
  model = "nai-diffusion-4-5-full";
  context.updateReferenceInputs();
  assert.equal(inputs[1].disabled, false);
  assert.match(notes.vibe.textContent, /Vibe 與 Precise/);
  assert.equal(notes.precise.hidden, false);
  images[1].review = "excluded";
  context.updateReferenceInputs();
  assert.equal(notes.vibe.hidden, true);
  assert.equal(notes.precise.hidden, true);
});

test("gallery detail loading hides the previous image and its actions", () => {
  const source = fs.readFileSync(path.join(assets, "online_gallery_viewer.js"), "utf8");
  const fields = {};
  const layout = {hidden: false};
  const state = {item: {id: "previous"}, media: [{url: "previous.png"}]};
  const nodes = {
    onlineFavorite: {disabled: false},
    onlineSourceLink: {removeAttribute(name) {this.removed = name;}},
  };
  const context = {
    state, nodes, translate: value => value,
    $: selector => fields[selector] ||= {},
    dialog: {setAttribute() {}, querySelector: () => layout},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function loading("), source.indexOf("  function show(")), context);
  context.loading();
  assert.equal(layout.hidden, true);
  assert.equal(state.item, null);
  assert.equal(state.media.length, 0);
  assert.equal(nodes.onlineFavorite.disabled, true);
  assert.equal(nodes.onlineSourceLink.removed, "href");
  assert.equal(fields["#onlineByline"].textContent, "");
  assert.equal(fields["#onlineViewerLoading"].hidden, false);
});

test("a slow gallery detail cannot overwrite a newer inspected work", async () => {
  const source = fs.readFileSync(path.join(assets, "online_gallery.js"), "utf8");
  const fields = {};
  const pending = [];
  const displayed = [];
  let loadingCount = 0;
  const context = {
    state: {detailRun: 0}, mediaUrl: value => value,
    refreshRemoteFavorite: async () => {},
    $: selector => fields[selector] ||= {removeAttribute() {}},
    dialog: {open: false, showModal() {this.open = true;}},
    api: () => new Promise(resolve => pending.push(resolve)),
    window: {SodaOnlineViewer: {loading() {loadingCount++;}, show: item => displayed.push(item.id)}},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  async function inspect("), source.indexOf("  async function loadAccount(")), context);
  const first = context.inspect({id: "first", source: "aitag", title: "First"});
  const second = context.inspect({id: "second", source: "aitag", title: "Second"});
  assert.equal(loadingCount, 2);
  pending[1]({id: "second", title: "Second", prompt: "second prompt", media: []});
  await second;
  pending[0]({id: "first", title: "First", prompt: "first prompt", media: []});
  await first;
  assert.deepEqual(displayed, ["second"]);
  assert.equal(context.state.active.id, "second");
  assert.equal(fields["#onlinePrompt"].textContent, "second prompt");
});

async function onlineMediaFixture() {
  const nodes = new Map(), saves = [], used = [];
  const node = () => ({
    textContent:"", value:"", selectedOptions:[], appendChild() {}, removeAttribute() {}, setAttribute() {},
    addEventListener(type, handler) { this[type] = handler; },
    showModal() { this.open = true; }, close() { this.open = false; },
  });
  const get = selector => {
    if (!nodes.has(selector)) nodes.set(selector, node());
    return nodes.get(selector);
  };
  const dialog = node();
  const document = {body:node(),querySelector:get,querySelectorAll:() => [],createElement:tag => tag === "dialog" ? dialog : node()};
  const window = {SodaWorkbench:{
    addToDataset:async ([id]) => used.push(["dataset", id]),
    repair:async id => used.push(["reverse", id]),
  }};
  const item = {source:"aitag",id:"entry",original_url:"0.png",media:[{url:"0.png"},{url:"1.png"}]};
  const fetch = (url, options) => {
    if (url.endsWith("/save")) return new Promise(resolve => {
      const body = JSON.parse(options.body);
      saves.push({body, finish:(ok = true) => resolve({ok,json:async () => ({asset_id:"asset-" + body.media_index,detail:"save failed"})})});
    });
    const result = url.endsWith("/account") ? {} : url.includes("/search?") ? {items:[item]} : item;
    return Promise.resolve({ok:true,json:async () => result});
  };
  vm.runInNewContext(fs.readFileSync(path.join(assets, "online_gallery.js"), "utf8"), {
    document, window, fetch, localStorage:storage(), AbortController, DOMException, URLSearchParams,
  });
  const viewer = fs.readFileSync(path.join(assets, "online_gallery_viewer.js"), "utf8");
  const start = viewer.indexOf('  $("#onlineReverse").addEventListener');
  const end = viewer.indexOf('  $("#onlineExpandJson").addEventListener', start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(viewer.slice(start, end), {
    $:get, window, nodes:{onlineDetailStatus:get("#onlineDetailStatus")},
  });
  const click = (selector, dataset) => {
    const currentTarget = get(selector);
    return currentTarget.click({currentTarget,target:{closest:() => ({dataset})}});
  };
  await window.SodaOnlineGallery.open("online");
  click("#onlineGrid", {onlineOpen:"0"});
  await new Promise(resolve => setImmediate(resolve));
  return {saves, used, dialog, get, save:() => click("#onlineSave"),
    select:index => click("#onlineMediaChoices", {onlineMedia:String(index)}),
    dataset:() => click("#onlineDataset"), reverse:() => click("#onlineReverse")};
}

for (const destination of ["dataset", "reverse"]) {
  test(`online ${destination} uses the selected medium after a late save`, async () => {
    const gallery = await onlineMediaFixture();
    const first = gallery.save();
    gallery.select(1);
    gallery.saves[0].finish();
    await first;
    assert.equal(gallery.get("#onlineDetailStatus").textContent, "");
    const saving = gallery.save();
    const sending = gallery[destination]();
    assert.deepEqual(gallery.saves.map(save => save.body), [
      {source:"aitag", id:"entry", media_index:0}, {source:"aitag", id:"entry", media_index:1},
    ]);
    gallery.saves[1].finish();
    await Promise.all([saving, sending]);
    assert.deepEqual(gallery.used, [[destination, "asset-1"]]);
    assert.equal(gallery.dialog.open, false);
  });

  test(`switching media during online ${destination} leaves the new selection open`, async () => {
    const gallery = await onlineMediaFixture();
    const sending = gallery[destination]();
    gallery.select(1);
    const saving = gallery.save();
    gallery.saves[1].finish();
    await saving;
    gallery.saves[0].finish();
    await sending;
    assert.deepEqual(gallery.used, []);
    assert.equal(gallery.dialog.open, true);
    assert.equal(gallery.get("#onlineDetailStatus").textContent, "已保存到本地畫廊");
    await gallery[destination]();
    assert.equal(gallery.saves.length, 2);
    assert.deepEqual(gallery.used, [[destination, "asset-1"]]);
  });
}

test("online gallery can retry a failed save for the same medium", async () => {
  const gallery = await onlineMediaFixture();
  const failed = gallery.save();
  gallery.saves[0].finish(false);
  await failed;
  assert.equal(gallery.get("#onlineDetailStatus").textContent, "save failed");
  const retry = gallery.dataset();
  gallery.saves[1].finish();
  await retry;
  assert.deepEqual(gallery.used, [["dataset", "asset-0"]]);
});

test("adding a character preserves the global prompt and enforces the six-character limit", () => {
  const source = fs.readFileSync(path.join(assets, "novelai_characters.js"), "utf8");
  const saved = {body: "garden, watercolor", characters: []};
  const context = {
    recipe: () => saved, state: {}, section: {}, t: value => value,
    crypto: {randomUUID: () => String(saved.characters.length)},
    $: () => ({}), persistCharacters: values => {saved.characters = values;},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function addCharacter("), source.indexOf("  function editor(")), context);
  for (let index = 0; index < 6; index++) assert.equal(context.addCharacter({gender: "female", prompt: "girl,"}), true);
  assert.equal(context.addCharacter({prompt: "boy,"}), false);
  assert.equal(saved.body, "garden, watercolor");
  assert.equal(saved.characters.length, 6);
});

test("editing a replaced character card does not trigger outside-click collapse", () => {
  const source = fs.readFileSync(path.join(assets, "novelai_characters.js"), "utf8");
  const section = {};
  const state = {selected: "character-one"};
  let handler;
  let renders = 0;
  const context = {
    state, section, render: () => {renders++;}, window: {},
    document: {addEventListener: (_name, callback) => {handler = callback;}, querySelectorAll: () => []},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('  document.addEventListener("click"'), source.indexOf('  $("#naiClosePositions")')), context);
  handler({target: {closest: () => null}, composedPath: () => [section]});
  assert.equal(state.selected, "character-one");
  assert.equal(renders, 0);
  handler({target: {closest: () => null}, composedPath: () => []});
  assert.equal(state.selected, "");
  assert.equal(renders, 1);
});

test("position markers number only enabled characters while retaining their saved indices", () => {
  const source = fs.readFileSync(path.join(assets, "novelai_characters.js"), "utf8");
  const fields = {};
  const context = {
    recipe: () => ({width: 1216, height: 832, characters: [
      {name: "Disabled", enabled: false}, {name: "First", enabled: true}, {name: "Second"},
    ]}),
    state: {}, t: value => value, escape: value => value, gender: () => "other", key: (_character, index) => index,
    $: selector => fields[selector] ||= {style: {setProperty() {}}},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function renderPositions("), source.indexOf("  async function saveToLibrary(")), context);
  context.renderPositions();
  const markers = fields["#naiPositionBoard"].innerHTML;
  assert.doesNotMatch(markers, /data-position-character="0"/);
  assert.match(markers, /data-position-character="1"[^>]*><span>1<\/span><\/button>/);
  assert.match(markers, /data-position-character="2"[^>]*><span>2<\/span><\/button>/);
});

test("NovelAI login modes submit only their active credentials and reset secret visibility", () => {
  const source = fs.readFileSync(path.join(assets, "novelai_account.js"), "utf8");
  const fields = {};
  const form = {elements: {token: {value: "test-only"}, email: {}, password: {value: "test-only"}}};
  const context = {
    state: {}, form, status() {},
    $: selector => fields[selector] ||= {},
    dialog: {querySelectorAll: () => []},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function setMode("), source.indexOf('  $("#naiAccountButton").addEventListener')), context);
  context.setMode("credentials");
  assert.equal(form.elements.token.disabled, true);
  assert.equal(form.elements.token.required, false);
  assert.equal(form.elements.email.disabled, false);
  assert.equal(form.elements.password.required, true);
  assert.equal(form.elements.token.value, "");
  assert.equal(form.elements.password.value, "");
  assert.equal(form.elements.password.type, "password");
  context.setMode("token");
  assert.equal(form.elements.token.disabled, false);
  assert.equal(form.elements.token.required, true);
  assert.equal(form.elements.email.disabled, true);
  assert.equal(form.elements.password.disabled, true);
});

for (const switchProject of [false, true]) {
  test(`a closed NovelAI login cannot bind a late result after project switch=${switchProject}`, async () => {
    const source = fs.readFileSync(path.join(assets, "novelai_account.js"), "utf8");
    const state = {run: 0, mode: "token"};
    let activeProject = {project_id: "original"};
    let handler;
    let resolveLogin;
    let pending;
    const bindings = [];
    const context = {
      state, current: () => ({project: activeProject}), select: {value: ""},
      form: {addEventListener: (_name, callback) => {handler = callback;}},
      FormData: class {[Symbol.iterator]() {return [][Symbol.iterator]();}},
      action: callback => {pending = callback();}, status() {}, renderAccounts() {}, renderSession() {},
      api: () => new Promise(resolve => {resolveLogin = resolve;}),
      window: {SodaStudio: {reloadConnections: async () => {}, setFields: fields => bindings.push(fields), save: async () => {}}},
    };
    vm.createContext(context);
    vm.runInContext(source.slice(source.indexOf('  form.addEventListener("submit"'), source.indexOf('  $("#naiAccountRefresh").addEventListener')), context);
    handler({preventDefault() {}});
    state.run++;
    if (switchProject) activeProject = {project_id: "different"};
    resolveLogin({provider: {id: "test-account"}});
    await pending;
    assert.deepEqual(bindings, []);
  });
}

test("switching NovelAI accounts loads the new account cache before a failed refresh", async () => {
  const source = fs.readFileSync(path.join(assets, "novelai_account.js"), "utf8");
  const state = {session: {provider: {id: "old"}}};
  const provider = {id: "new", has_api_key: true};
  let handler;
  let pending;
  const calls = [];
  const context = {
    state, select: {value: "new", addEventListener: (_name, callback) => {handler = callback;}},
    current: () => ({bootstrap: {connections: {providers: [provider]}}}),
    status() {}, renderSession: value => {state.session = value;},
    action: callback => {pending = callback().catch(() => {});},
    session: async refresh => {
      calls.push(Boolean(refresh));
      if (refresh) throw Error("offline");
      state.session = {provider, subscription: {fixed_anlas: 50}};
    },
    window: {SodaStudio: {setFields() {}, reloadConnections: async () => {}}},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('  select.addEventListener("change"'), source.indexOf('  form.addEventListener("submit"')), context);
  handler();
  assert.equal(state.session.provider.id, "new");
  await pending;
  assert.deepEqual(calls, [false, true]);
  assert.equal(state.session.provider.id, "new");
  assert.equal(state.session.subscription.fixed_anlas, 50);
});

test("a slow Agent conversation cannot replace a more recently selected conversation", async () => {
  const source = fs.readFileSync(path.join(assets, "agent.js"), "utf8");
  const requests = [];
  const state = {busy: false, run: 0, polls: new Map(), bootstrap:{models:[{id:"available"}]}};
  const fields = {};
  const context = {
    state, api: () => new Promise(resolve => requests.push(resolve)),
    $: selector => fields[selector] ||= {value: "", querySelectorAll: () => []},
    localStorage: storage(), draftKey: () => "test-draft",
    renderAttachments() {}, render() {}, status() {},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function savedAttachments("), source.indexOf('  $("#agentAttachmentFile").addEventListener')), context);
  vm.runInContext(source.slice(source.indexOf("  async function openChat("), source.indexOf("  async function pollChat(")), context);
  context.$("#agentModel").value = "available";
  const older = context.openChat("older");
  const newer = context.openChat("newer");
  requests[1]({id: "newer", model:"retired", messages: []});
  await newer;
  requests[0]({id: "older", messages: []});
  await older;
  assert.equal(state.chat.id, "newer");
  assert.equal(fields["#agentModel"].value, "available");
});

for (const remembered of [false, true]) {
  test(`Agent refresh keeps the chosen image provider with remembered=${remembered}`, async () => {
    const source = fs.readFileSync(path.join(assets, "agent.js"), "utf8");
    const fields = {};
    for (const selector of ["#agentModel", "#agentImageProvider", "#agentPackages", "#agentCatalog"]) {
      const field = {value: "", querySelectorAll: () => []};
      Object.defineProperty(field, "innerHTML", {set(markup) {this.value = /value="([^"]*)"/.exec(markup)?.[1] || "";}});
      fields[selector] = field;
    }
    fields["#agentImageProvider"].value = remembered ? "" : "image-second";
    const context = {
      state: {}, $: selector => fields[selector], esc: value => value, render() {},
      localStorage: storage({"soda-agent-image-provider": "image-second"}),
      api: async () => ({models: [{id: "chat", name: "Chat"}], providers: [
        {id: "image-first", label: "First", model: "test"}, {id: "image-second", label: "Second", model: "test"},
      ], packages: []}),
    };
    vm.createContext(context);
    vm.runInContext(source.slice(source.indexOf("  async function bootstrap("), source.indexOf("  async function send(")), context);
    await context.bootstrap();
    assert.equal(fields["#agentImageProvider"].value, "image-second");
  });
}

test("an earlier conversation's image poll cannot update the current conversation", async () => {
  const source = fs.readFileSync(path.join(assets, "agent.js"), "utf8");
  let resolveJob;
  const field = {textContent: "current job"};
  const state = {chat: {id: "older"}, polls: new Map()};
  const context = {
    state, host: {querySelector: () => field},
    api: () => new Promise(resolve => {resolveJob = resolve;}),
    clearTimeout() {}, setTimeout: () => assert.fail("Stale poll must stop"),
    status: () => assert.fail("Stale poll must not change status"),
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  async function pollJob("), source.indexOf('  host.addEventListener("click"')), context);
  const pending = context.pollJob("old-job", "1:0");
  state.chat = {id: "newer"};
  resolveJob({status: "running", progress_message: "old job"});
  await pending;
  assert.equal(field.textContent, "current job");
});

test("an image submission finishing after a chat switch cannot attach to the new chat", async () => {
  const source = fs.readFileSync(path.join(assets, "agent.js"), "utf8");
  const start = source.indexOf("      if(button.dataset.agentGenerate!==undefined)");
  const end = source.indexOf("    }catch(error)", start);
  let resolveRequest;
  const state = {chat: {id: "older", messages: [{proposals: [{}]}]}};
  const context = {
    state, button: {dataset: {agentGenerate: "0:0"}},
    $: () => ({value: "test-provider"}),
    api: () => new Promise(resolve => {resolveRequest = resolve;}),
    status: () => assert.fail("Previous chat must not update current status"),
    pollJob: () => assert.fail("Previous chat must not poll in current chat"),
  };
  vm.createContext(context);
  vm.runInContext("async function generate() {" + source.slice(start, end) + "}", context);
  const pending = context.generate();
  state.chat = {id: "newer", messages: [{proposals: [{}]}]};
  resolveRequest({job_ids: ["older-job"]});
  await pending;
  assert.equal(state.chat.messages[0].proposals[0].job_ids, undefined);
});

test("gallery generation versions use their recorded submitted prompt, including empty negative", () => {
  const source = fs.readFileSync(path.join(assets, "gallery.js"), "utf8");
  const context = {};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function records("), source.indexOf("  function compactEvidence(")), context);
  const older = {backend: "novelai", request: {input: "old submitted", parameters: {uc: ""}}, prompt: {positive: "assembled old"}};
  const newer = {backend: "novelai", request: {input: "new submitted", parameters: {uc: "negative"}}};
  assert.equal(context.generationEvidence({hub_generation: older}).prompts.positive.text, "old submitted");
  assert.equal(context.generationEvidence({hub_generation: older}).prompts.negative.text, "");
  assert.equal(context.generationEvidence({hub_generation: newer}).prompts.positive.text, "new submitted");
  assert.equal(context.generationEvidence({hub_generation: {backend: "comfyui", prompt: {positive: "composed"}}}).prompts.positive.text, "composed");
});

test("prompt completion replaces the active tag while preserving weights and neighboring tags", () => {
  const source = fs.readFileSync(path.join(assets, "prompt_editor.js"), "utf8");
  const context = {};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function tokenAt("), source.indexOf("  function closeSuggestions(")), context);
  const text = "1girl, 1.5::artist:blue_hair::, sunset";
  const cursor = text.indexOf("hair") + 2;
  const token = context.tokenAt({value: text, selectionStart: cursor});
  assert.equal(text.slice(token.start, token.end), "blue_hair");
  assert.equal(text.slice(0, token.start), "1girl, 1.5::artist:");
  assert.equal(text.slice(token.end), "::, sunset");
});

test("prompt history keeps character and positive-negative edits in separate sessions", () => {
  const source = fs.readFileSync(path.join(assets, "prompt_editor.js"), "utf8");
  const context = {localStorage: storage()};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function history("), source.indexOf("  function markup(")), context);
  context.remember("first-positive", "first");
  context.remember("first-negative", "negative");
  context.remember("second-positive", "second");
  context.remember("first-positive", "revised");
  assert.equal(context.history("first-positive")[0].text, "revised");
  assert.equal(context.history("first-positive")[1].text, "first");
  assert.equal(context.history("first-negative")[0].text, "negative");
  assert.equal(context.history("second-positive")[0].text, "second");
});

for (const replace of [false, true]) {
  test(`gallery slot restore preserves explicit empty fields with replace=${replace}`, async () => {
    const source = fs.readFileSync(path.join(assets, "workbench.js"), "utf8");
    const recipe = {prefix: "existing prefix", body: "existing body", negative: "existing negative", suffix: "existing suffix"};
    const routes = [];
    let saved = 0;
    const context = {
      state: {engine: "agent"},
      open: async (view, options) => routes.push({view, options}),
      window: {SodaStudio: {
        current: () => ({project: {studio: recipe}}),
        setFields: fields => Object.assign(recipe, fields),
        save: async () => { saved++; },
      }},
    };
    vm.createContext(context);
    vm.runInContext(source.slice(source.indexOf("  async function applySlots("), source.indexOf("  async function repair(")), context);
    await context.applySlots({prefix: "restored prefix", body: "restored body", negative: "", suffix: ""}, {replace, engine: "novelai"});
    assert.equal(routes[0].options.route.engine, "novelai");
    assert.equal(recipe.body, replace ? "restored body" : "existing body\nrestored body");
    assert.equal(recipe.negative, replace ? "" : "existing negative");
    assert.equal(recipe.suffix, replace ? "" : "existing suffix");
    assert.equal(saved, 1);
  });
}

test("explicit library details move keyboard focus while selecting a card keeps it in the grid", async () => {
  const source = fs.readFileSync(path.join(assets, "library.js"), "utf8");
  const item = {source_id:"test", external_id:"first"};
  const heading = {focus() { this.focused = true; }, scrollIntoView() { this.scrolled = true; }};
  const selection = [];
  let click;
  vm.runInNewContext(source.slice(source.indexOf('  grid.addEventListener("click"'), source.indexOf('  tabs.addEventListener("click"')), {
    grid:{addEventListener:(_type, fn) => { click = fn; }}, results:[item], selection,
    inspect:selected => assert.equal(selected, item), key:entry => entry.external_id,
    renderSelection() {}, editionFor() {}, find:selector => { assert.equal(selector, "#libraryDetail h3"); return heading; },
  });
  const press = async (field, attribute) => {
    const button = {dataset:{[field]:"0"}, hasAttribute:name => name === attribute};
    await click({target:{closest:selector => selector === "[data-library-send]" ? null : button}});
  };
  await press("libraryIndex", "data-library-index");
  assert.equal(selection.length, 1);
  assert.equal(heading.focused, undefined);
  await press("libraryInspect", "data-library-inspect");
  assert.equal(heading.tabIndex, -1);
  assert.equal(heading.focused, true);
  assert.equal(selection.length, 1);
});

test("cycling preview shots keeps the current controls and updates the picture and its caption", async () => {
  const source = fs.readFileSync(path.join(assets, "library.js"), "utf8");
  const image = {}, counter = {}, caption = {};
  const fields = {"#libraryDetail img":image, "[data-library-shot-count]":counter, "[data-library-shot-family]":caption};
  const inspected = {visuals:[{thumbnail_url:"first.webp"}, {thumbnail_url:"second.webp"}],
    metadata:{image_refs:[{model_family:"anima"}, {model_family:"krea2"}]}};
  let click;
  vm.runInNewContext(source.slice(source.indexOf('  side.addEventListener("click"'), source.indexOf('  side.addEventListener("dragstart"')), {
    side:{addEventListener:(_type, fn) => { click = fn; }}, inspected, visualIndex:0,
    familyNames:{anima:"Anima", krea2:"Krea2"}, find:selector => fields[selector],
    inspect:() => assert.fail("Switching previews must preserve the focused button and note editor"),
  });
  const next = {dataset:{libraryShot:"1"}, closest:() => null, hasAttribute:name => name === "data-library-shot"};
  await click({target:{closest:() => next}});
  assert.deepEqual([image.src, counter.textContent, caption.textContent], ["second.webp", "2 / 2", "Krea2"]);
  await click({target:{closest:() => next}});
  assert.deepEqual([image.src, counter.textContent, caption.textContent], ["first.webp", "1 / 2", "Anima"]);
});

test("library chooses an available Soda edition and sends its exact text to the ComfyUI draft", async () => {
  const source = fs.readFileSync(path.join(assets, "library.js"), "utf8");
  const recipe = {backend:"comfyui", wildcard_v2:{family:"anima"}};
  let received;
  const context = {notice:() => {}, window:{
    SodaStudio:{current:() => ({project:{studio:recipe}})},
    SodaWorkbench:{applySlots:async (fields, options) => { received = {fields, options}; }},
  }};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  const familyNames"), source.indexOf("  function inspect(")), context);
  const item = {source_id:"soda-wildcards", metadata:{compiled:{
    moss:{flex:"MOSS standard", wide_21x9:"MOSS wide."}, anima:{flex:"anima, tags"},
  }}};
  const variants = context.editions(item);
  assert.deepEqual(Array.from(variants, edition => edition.key), ["moss/flex", "moss/wide_21x9", "anima/flex"]);
  assert.equal(context.defaultEdition(variants).key, "anima/flex");
  recipe.wildcard_v2.family = "krea2";
  assert.equal(context.defaultEdition(variants).key, "moss/flex");
  const button = {disabled:false};
  await context.sendEdition(variants[1], button);
  assert.equal(received.fields.body, "MOSS wide.");
  assert.equal(received.options.engine, "comfyui");
  assert.equal(received.options.replace, true);
  assert.equal(received.options.manualBody, true);
  assert.equal(button.disabled, false);
});

test("Soda library selections retain their edition and weight across a search or reload", () => {
  const source = fs.readFileSync(path.join(assets, "library.js"), "utf8");
  const item = {source_id:"soda-wildcards", external_id:"cs_001", weight:1.25, content:"Krea default", metadata:{compiled:{
    krea2:{flex:"Krea default"}, anima:{wide_21x9:"Anima wide"},
  }}};
  const other = {source_id:"legacy", external_id:"x", content:"legacy text"};
  const context = {window:{}, key:entry => entry.source_id + "/" + entry.external_id,
    selection:[item, other], editionChoices:new Map(), find:() => ({value:"sd"})};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function combined()"), source.indexOf("  function renderSelection()")), context);
  vm.runInContext(source.slice(source.indexOf("  const familyNames"), source.indexOf("  async function sendEdition")), context);
  assert.equal(context.editionFor(item).key, "krea2/flex"); // Stored before version selection existed.
  context.editionChoices.set("soda-wildcards/cs_001", "anima/wide_21x9");
  item.editionKey = context.editionFor(item).key;
  context.selection = JSON.parse(JSON.stringify(context.selection));
  context.editionChoices.clear();
  assert.equal(context.editionFor({...item}).key, "anima/wide_21x9");
  assert.equal(context.combined(), "(Anima wide:1.25)\n\nlegacy text");
  delete context.selection[0].metadata.compiled.anima; // Edition removed in a later import.
  assert.equal(context.editionFor(context.selection[0]).key, "krea2/flex");
  assert.equal(context.combined(), "(Krea default:1.25)\n\nlegacy text");
});

test("library marks stay with the submitted entry and preserve newer drafts on return", async () => {
  const source = fs.readFileSync(path.join(assets, "library.js"), "utf8");
  const nodes = new Map(), requests = [], listeners = {};
  const find = id => {
    if (!nodes.has(id)) nodes.set(id, {value:"", hidden:true});
    return nodes.get(id);
  };
  const entries = ["A", "B"].map(id => ({source_id:"test", external_id:id, title:id, user_note:id+" original"}));
  const context = {inspected:null, key:item => item.source_id+"/"+item.external_id, visualIndex:0,
    noteDrafts:new Map(), pendingMarks:new Set(), results:entries, selection:[], editions:() => [],
    itemTrackFor:() => "comfyui",
    find, escape:String, notice:() => {}, side:{addEventListener:(name, fn) => { listeners[name] = fn; }},
    fetch:(_url, options) => new Promise(resolve => requests.push({body:JSON.parse(options.body), resolve}))};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function inspect("), source.indexOf("  async function request(")), context);
  vm.runInContext(source.slice(source.indexOf("  function updateMarkButtons("), source.indexOf('  side.addEventListener("change"')), context);
  const type = value => { find("#libraryNote").value = value; listeners.input({target:{id:"libraryNote", value}}); };
  const reply = index => {
    const {body,resolve} = requests[index];
    resolve({ok:true, json:async () => ({favorite:body.favorite, user_note:body.note.trim(), user_rating:body.rating})});
  };
  context.inspect(entries[0]);
  type("A submitted");
  const pending = context.saveInspectedMark(true);
  type("A newer draft");
  await context.saveInspectedMark(true);
  assert.equal(requests.length, 1);
  context.inspect(entries[1]);
  type("B draft");
  reply(0); await pending;
  assert.equal(find("#libraryNote").value, "B draft");
  assert.equal(entries[1].user_note, "B original");
  const favorite = context.saveInspectedMark(false);
  assert.equal(requests[1].body.external_id, "B");
  assert.equal(requests[1].body.note, "B original");
  context.inspect({...entries[0]});
  assert.equal(find("#libraryNote").value, "A newer draft");
  reply(1); await favorite;
  assert.equal(find("#libraryNote").value, "A newer draft");
  const second = context.saveInspectedMark(true);
  context.inspect(entries[1]);
  assert.equal(find("#libraryNote").value, "B draft");
  context.inspect({...entries[0]});
  assert.equal(find("[data-library-note]").disabled, true);
  type("A latest");
  reply(2); await second;
  assert.equal(context.inspected.user_note, "A newer draft");
  assert.equal(find("#libraryNote").value, "A latest");
  assert.equal(find("[data-library-note]").disabled, false);
});

test("a late source facet response cannot clear Animadex filters or replace its search", async () => {
  const source = fs.readFileSync(path.join(assets, "base.js"), "utf8");
  for (const fail of [false, true]) {
    const queries = [], delayed = {}, nodes = new Map();
    const select = id => {
      if (!nodes.has(id)) nodes.set(id, {value:"", options:[{value:"red"}]});
      return nodes.get(id);
    };
    const context = {$:select, sourceChangeRun:0, navigationRun:1, archiveSearchRun:0, archivePage:1,
      document:{querySelectorAll:() => []}, escapeHtml:String,
      fetchJsonWithTimeout:url => url.includes("soda-wildcards")
        ? new Promise((resolve,reject) => Object.assign(delayed,{resolve,reject}))
        : Promise.resolve({hair_colors:["red"]}),
      searchPrompts:async () => queries.push([select("#source").value, select("#animadexHair").value])};
    vm.createContext(context);
    vm.runInContext(source.slice(source.indexOf("    function fillAnimadexFacets"), source.indexOf("    function sourceSetupSignature")), context);
    select("#source").value = "soda-wildcards";
    const old = context.handleSourceChange();
    select("#source").value = "animadex";
    await context.handleSourceChange();
    select("#animadexHair").value = "red";
    await context.searchPrompts();
    if (fail) delayed.reject(new Error("old request failed")); else delayed.resolve({});
    await old;
    assert.equal(select("#animadexFilters").hidden, false);
    assert.equal(select("#animadexHair").value, "red");
    assert.deepEqual(queries, [["animadex",""],["animadex","red"]]);
    assert.notEqual(select("#status").textContent, "old request failed");
  }
});

test("an older archive search error cannot replace the status of a newer query", async () => {
  const source = fs.readFileSync(path.join(assets, "base.js"), "utf8");
  const nodes = new Map();
  const select = id => {
    if (!nodes.has(id)) nodes.set(id, {value:""});
    return nodes.get(id);
  };
  let rejectOlder;
  const context = {$:select, document:{querySelectorAll:() => []}, sourceChangeRun:0, navigationRun:0,
    archiveSearchRun:0, archivePage:1, searchPrompts:async () => {
      if (++context.archiveSearchRun === 2) return new Promise((_, reject) => { rejectOlder = reject; });
      select("#status").textContent = "new result";
    }};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("    async function handleSourceChange"), source.indexOf("    function sourceSetupSignature")), context);
  const pending = context.handleSourceChange();
  await context.searchPrompts();
  rejectOlder(new Error("old search failed"));
  await pending;
  assert.equal(select("#status").textContent, "new result");
});

test("archive reload preserves Animadex filters and page even if facets are unavailable", async () => {
  const source = fs.readFileSync(path.join(assets, "base.js"), "utf8");
  const session = new Map(), queries = [];
  function newPage(failFacets = false) {
    const nodes = new Map();
    const select = id => {
      if (!nodes.has(id)) nodes.set(id, {value:"", options:(failFacets ? [""] : ["","series","red","green"]).map(value => ({value})),
        add(option) { this.options.push(option); },
        classList:{remove() {}}, setAttribute() {}, getAttribute:() => "false"});
      return nodes.get(id);
    };
    const context = {$:select, URLSearchParams, Option:class { constructor(text,value) { this.text = text; this.value = value; } },
      sourceChangeRun:0, navigationRun:1, archiveSearchRun:0, archivePage:1,
      archivePageSize:48, archiveTotal:0, currentMode:"prompts", initialStats:Promise.resolve(), sourceDetails:new Map(),
      document:{querySelectorAll:() => []}, escapeHtml:String, tagValuesFromItem:() => [], ensureTagLabels:async () => {},
      sessionStorage:{getItem:key => session.get(key), setItem:(key,value) => session.set(key,value)},
      fetchJsonWithTimeout:async url => {
        if (url.includes("/facets")) {
          if (failFacets) throw new Error("facets unavailable");
          return {categories:["series"], hair_colors:["red"], eye_colors:["green"]};
        }
        queries.push(new URLSearchParams(url.split("?")[1]));
        return {total:96, results:[]};
      }};
    vm.createContext(context);
    for (const [from,to] of [["function fillAnimadexFacets","function sourceSetupSignature"],["async function searchPrompts","async function searchCharacters"],["async function setMode","const VIEW_MOTION_SELECTORS"]]) {
      vm.runInContext(source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from))), context);
    }
    return context;
  }
  const first = newPage();
  for (const [id,value] of Object.entries({source:"animadex", animadexCopyright:"series", animadexHair:"red", animadexEyes:"green"})) first.$("#"+id).value = value;
  first.archivePage = 2;
  await first.searchPrompts(false);
  await newPage().setMode("prompts");
  assert.equal(queries.length, 2);
  assert.equal(queries[1].toString(), queries[0].toString());
  assert.deepEqual(["category","hair_color","eye_color","offset"].map(key => queries[1].get(key)), ["series","red","green","48"]);
  const saved = session.get("soda-prompt-filters");
  const offline = newPage(true);
  await offline.setMode("prompts");
  assert.equal(queries.length, 3);
  assert.equal(queries[2].toString(), queries[0].toString());
  assert.equal(session.get("soda-prompt-filters"), saved);
  assert.ok(offline.$("#animadexHair").options.some(option => option.value === "red"));
  offline.$("#source").value = "soda-wildcards";
  await offline.handleSourceChange(true, {sodaLine:"cinema_style"});
  assert.equal(queries.at(-1).get("source_id"), "soda-wildcards");
  assert.equal(queries.at(-1).get("category"), "cinema_style");
  assert.equal(queries.at(-1).get("hair_color"), "");
});

test("applying a Soda combination to the body activates the appended text", async () => {
  const source = fs.readFileSync(path.join(assets, "library.js"), "utf8");
  const button = {id:"libraryApply", closest:() => null, hasAttribute:() => false};
  const event = {target:{closest:() => button}};
  const calls = [];
  let slot = "body", click;
  const context = {side:{addEventListener:(_, fn) => { click = fn; }}, selection:[{source_id:"soda-wildcards"}],
    find:() => ({value:slot}), combined:() => "combo", window:{SodaWorkbench:{applySlots:(fields, options) => {
      calls.push([Object.entries(fields), options.manualBody, options.replace === true]);
    }}}};
  vm.runInNewContext(source.slice(source.indexOf('  side.addEventListener("click"'), source.indexOf('  side.addEventListener("dragstart"')), context);
  await click(event);
  slot = "prefix";
  await click(event);
  slot = "body";
  context.selection = [{source_id:"legacy"}];
  await click(event);
  assert.deepEqual(calls, [
    [[["body","combo"]], true, false],
    [[["prefix","combo"]], false, false],
    [[["body","combo"]], false, false],
  ]);
});

test("sending a library prompt replaces a locked Studio body and retains the other fields", async () => {
  const source = fs.readFileSync(path.join(assets, "workbench.js"), "utf8");
  const recipe = {text_mode:"wildcard", body:"old", prefix:"my style", locked_values:{body:"old draw", prefix:"my style"}};
  let saved = false;
  const context = {open:async () => true, window:{SodaStudio:{
    current:() => ({project:{studio:recipe}}),
    setFields:fields => Object.assign(recipe, fields),
    save:async () => { saved = true; },
  }}};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  async function applySlots("), source.indexOf("  async function repair(")), context);
  await context.applySlots({body:"chosen sentence"}, {engine:"comfyui", manualBody:true, replace:true});
  assert.equal(recipe.text_mode, "manual");
  assert.equal(recipe.body, "chosen sentence");
  assert.equal(recipe.locked_values.body, undefined);
  assert.equal(recipe.locked_values.prefix, "my style");
  assert.equal(recipe.prefix, "my style");
  assert.equal(saved, true);
  recipe.prefix_rows = [{text:"my style",enabled:true}];
  recipe.locked_values = {prefix:"old prefix",body:"old body",negative:"keep"};
  await context.applySlots({prefix:"extra",body:"new"}, {engine:"comfyui", replaceBody:true});
  assert.equal(recipe.body, "new");
  assert.equal(recipe.prefix, "my style\nextra");
  assert.deepEqual(Array.from(recipe.prefix_rows, row => row.text), ["my style", "extra"]);
  assert.deepEqual({...recipe.locked_values}, {negative:"keep"});
  await context.applySlots({prefix:"only"}, {engine:"comfyui", replace:true});
  assert.equal(recipe.prefix_rows.length, 0);
});

for (const [kind, expected, scripts, tools] of [
  ['preset', '提示詞預設', [], []],
  ['skill', 'SKILL 指南', [], []],
  ['dsh', 'DSH 插件', ['index.js'], []],
]) {
  test(`package ${kind} is labelled by its content without claiming executable tools`, () => {
    const source = fs.readFileSync(path.join(assets, "agent.js"), "utf8");
    const field = {innerHTML: ""};
    const context = {
      state: {bootstrap: {packages: [{id: 'package-test', title: 'Example', status: 'ready', kind, tool_files: scripts, tools}]}},
      $: () => field, window: {}, esc: value => value,
    };
    vm.createContext(context);
    vm.runInContext(source.slice(source.indexOf('    $("#agentPackages").innerHTML ='), source.indexOf('    $("#agentCatalog").innerHTML =')), context);
    assert.ok(field.innerHTML.includes(expected));
    assert.ok(!field.innerHTML.includes('已註冊工具'));
    assert.ok(!field.innerHTML.includes('附帶腳本'));
  });
}

test("NovelAI gallery reuse replaces prompt fields and resets preset selectors", async () => {
  const source = fs.readFileSync(path.join(assets, "gallery_workbench.js"), "utf8");
  let handler;
  let restored;
  const notice = {textContent:""};
  const context = {
    active: {hub_generation: {backend: "novelai", prompt: {prefix:"", body:"gallery prompt", negative:"", suffix:""}, recipe: {}}},
    $: () => ({addEventListener: (_name, callback) => {handler = callback;}}),
    document: {querySelector: () => notice},
    structuredClone,
    window: {SodaGallery: {close() {}}, SodaWorkbench: {applySlots: async (fields, options) => {restored = {fields, options};}}},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('  $("#galleryReusePrompt").addEventListener'), source.indexOf('  const filterIds=')), context);
  await handler();
  assert.equal(restored.fields.body, "gallery prompt");
  assert.equal(restored.fields.prefix, "");
  assert.equal(restored.fields.negative, "");
  assert.equal(restored.fields.nai_quality, "");
  assert.equal(restored.fields.nai_uc, "none");
  assert.equal(restored.fields.nai_uc_text, "");
  assert.equal(restored.options.engine, "novelai");
  assert.equal(restored.options.replace, true);
  assert.equal(notice.textContent, "已用畫廊提示詞替換目前內容。");
});

function wildcardV2StudioSource() {
  return fs.readFileSync(path.join(assets, "studio.js"), "utf8");
}

test("enabling Wildcard V2 and changing model family updates sampling and negative defaults", () => {
  const source = wildcardV2StudioSource();
  const presets = {
    anima: {width:1024, height:1536, steps:12, cfg:1.0, negative:"lowres, blurry, bad anatomy, extra fingers, extra limbs, deformed, watermark, signature, text, logo, loli, child, kid"},
    moss: {width:832, height:1216, steps:25, cfg:2.5, negative:"worst quality, low quality, blurry, jpeg artifacts, overexposed, blown-out highlights, blinding glare, harsh white specular patches, washed out, bad anatomy, bad hands, deformed hands, fused fingers, extra fingers, missing fingers, extra limbs, deformed, text, watermark, signature"},
    krea2: {width:832, height:1216, steps:10, cfg:1.0, negative:""},
  };
  const recipe = {backend:"comfyui", text_mode:"wildcard", width:512, height:768, steps:25, cfg:4.0,
    negative:"old negative", locked_values:{negative:"old locked negative"}, wildcard_v2:{enabled:false, family:"anima"}};
  const renderedSampling = [];
  const context = {
    state:{bootstrap:{wildcard_v2_sampling_presets:presets}, project:{studio:recipe}},
    populateRecipe:() => renderedSampling.push([recipe.width, recipe.height, recipe.steps, recipe.cfg, recipe.negative]),
    renderWildcardV2:() => {}, markChanged:() => {}, structuredClone,
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  const wildcardV2Active"), source.indexOf("  const v2RandomModes")), context);
  vm.runInContext(source.slice(source.indexOf("  function applyWildcardV2SamplingPreset"), source.indexOf("  async function loadWildcardV2Pools")), context);
  vm.runInContext(source.slice(source.indexOf("  function bindStudioWorkflow"), source.indexOf("  function translated")), context);

  context.setWildcardV2Value("enabled", true);
  assert.equal(recipe.wildcard_v2_sampling_family, "anima");
  assert.equal(Object.hasOwn(recipe.locked_values, "negative"), false);
  context.setWildcardV2Value("family", "moss");
  assert.equal(recipe.wildcard_v2_sampling_family, "moss");
  context.setWildcardV2Value("family", "krea2");
  assert.equal(recipe.wildcard_v2_sampling_family, "krea2");
  for (const [index, preset] of Object.values(presets).entries()) {
    assert.deepEqual(renderedSampling[index], Object.values(preset));
  }
  recipe.steps = 14;
  context.bindStudioWorkflow(recipe, {profile_id:"legacy", bindings:{},
    source_values:{width:512, height:768, steps:25, cfg:4.0, negative:"legacy negative"}});
  assert.deepEqual([recipe.width, recipe.height, recipe.steps, recipe.cfg, recipe.negative], [832, 1216, 14, 1.0, ""]);
});

test("Wildcard V2 switches to a fixed character only after the user enters a specific trigger", () => {
  const source = wildcardV2StudioSource();
  const recipe = {wildcard_v2:{character_mode:"random", character:""}};
  const context = {
    state:{bootstrap:{wildcard_v2_generic_character_tags:["1girl", "adult woman", "solo"]}, project:{studio:recipe}},
    renderWildcardV2:() => {}, markChanged:() => {},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function hasSpecificWildcardV2Character"), source.indexOf("  async function loadWildcardV2Pools")), context);
  context.setWildcardV2Value("character_mode", "fixed");
  assert.equal(context.state.v2CharacterEditing, true);
  assert.equal(recipe.wildcard_v2.character_mode, "random");
  context.setWildcardV2Value("character", "1girl，adult_woman\n solo.");
  assert.equal(recipe.wildcard_v2.character_mode, "random");
  context.setWildcardV2Value("character", "anima_oc_trigger, 1girl");
  assert.equal(recipe.wildcard_v2.character_mode, "fixed");
  context.setWildcardV2Value("character", "solo");
  assert.equal(recipe.wildcard_v2.character_mode, "random");
});

test("Soda pool variants follow the model and change only resolution when the aspect changes", () => {
  const source = wildcardV2StudioSource();
  const presets = {anima:{width:1024,height:1536}, krea2:{width:832,height:1216}};
  const recipe = {backend:"comfyui", text_mode:"wildcard", steps:17, cfg:1.2,
    ...presets.anima, wildcard_v2:{enabled:true, family:"anima", layout:"soda", soda_pool:"all_pure_2d"}};
  const shared = {"all_pure_2d":{flex:true,wide:false}, "new_line/scene":{flex:true,wide:true}};
  const context = {
    state:{project:{studio:recipe}, sodaFamilies:{anima:{...shared,"extra/wide_only":{flex:false,wide:true}},krea2:shared},
      bootstrap:{wildcard_v2_sampling_presets:presets, wildcard_v2_wide_resolutions:{anima:{width:1472,height:640},krea2:{width:1536,height:704}}}},
    populateRecipe() {}, renderWildcardV2() {}, markChanged() {},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  const wildcardV2Active"), source.indexOf("  const v2RandomModes")), context);
  vm.runInContext(source.slice(source.indexOf("  function applyWildcardV2SamplingPreset"), source.indexOf("  async function loadWildcardV2Pools")), context);
  context.setWildcardV2Value("soda_pool", "new_line/scene");
  context.setWildcardV2Value("soda_wide", true);
  assert.deepEqual([recipe.width,recipe.height,recipe.steps,recipe.cfg],[1472,640,17,1.2]);
  context.setWildcardV2Value("family", "krea2");
  assert.equal(recipe.wildcard_v2.soda_pool, "new_line/scene");
  assert.deepEqual([recipe.width,recipe.height],[1536,704]);
  context.setWildcardV2Value("soda_pool", "all_pure_2d");
  assert.equal(recipe.wildcard_v2.soda_wide, false);
  assert.deepEqual([recipe.width,recipe.height],[832,1216]);
  context.setWildcardV2Value("family", "anima");
  context.setWildcardV2Value("soda_pool", "extra/wide_only");
  assert.equal(recipe.wildcard_v2.soda_wide, true);
  context.setWildcardV2Value("character_mode", "fixed");
  context.setWildcardV2Value("character", "1gril");
  assert.equal(recipe.wildcard_v2.character_mode, "fixed");
  context.setWildcardV2Value("family", "krea2");
  assert.equal(recipe.wildcard_v2.soda_pool, "all_pure_2d");
  assert.equal(recipe.wildcard_v2.soda_wide, false);
  assert.deepEqual([recipe.width,recipe.height],[832,1216]);
});

test("general Wildcard V2 slot suggestions exclude whole-prompt pools", async () => {
  const source = wildcardV2StudioSource();
  const scenePools = ["__moss_lora_v2/girl/scene__", "__moss_lora_v2/anima/slots/lighting__"];
  const wholePools = ["world/scenery", "world/creature", "world/still_life", "all"]
    .map(pool => `__moss_lora_v2/${pool}__`);
  const status = {};
  const datalist = {options:[], replaceChildren(...options) {this.options = options;}};
  const slots = {};
  const context = {
    state:{v2PoolsRequest:null},
    v2Slots:[["outfit", "Outfit", [["random", "Random"]]]],
    v2PairedPoolLists:{},
    $:selector => selector === "#studioWildcardV2Pools" ? datalist : status,
    document:{createElement:() => ({})},
    api:async () => ({pools:[...scenePools, ...wholePools], scene_pools:scenePools}),
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  function mountWildcardV2Slots"), source.indexOf("  function renderWildcardV2Slot")), context);
  vm.runInContext(source.slice(source.indexOf("  function replaceWildcardV2PoolOptions"), source.indexOf("  function populateRecipe")), context);
  context.mountWildcardV2Slots(slots);
  await context.loadWildcardV2Pools();
  assert.match(slots.innerHTML, /data-v2-setting="outfit_pool"[^>]+list="studioWildcardV2Pools"/);
  assert.deepEqual(datalist.options.map(option => option.value), scenePools);
  assert.equal(status.hidden, true);
});

test("editorial Wildcard V2 presents ordered independent slots and applies either pool pair", () => {
  const source = wildcardV2StudioSource();
  const html = fs.readFileSync(path.join(assets, "studio.html"), "utf8");
  const recipe = {wildcard_v2:{layout:"bundled", layout_mode:"fixed", layout_text:"saved layout",
    outfit_mode:"fixed", layout_pool:"custom layout", scene_light_mode:"none", scene_light_pool:"custom scene"}};
  const context = {
    state:{project:{studio:recipe}},
    renderWildcardV2() {}, markChanged() {},
    setWildcardV2Value(key, value) {recipe.wildcard_v2[key] = value;},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  const v2NoneMode"), source.indexOf("  const state =")), context);
  vm.runInContext(source.slice(source.indexOf("  function mountWildcardV2Slots"), source.indexOf("  function renderWildcardV2Slot")), context);
  vm.runInContext(source.slice(source.indexOf("  function setWildcardV2Preset"), source.indexOf("  function wildcardV2TagChoices")), context);
  const slots = {};
  context.mountWildcardV2Slots(slots);
  const categories = [...slots.innerHTML.matchAll(/data-v2-category="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(categories.slice(0, 6), ["layout", "style", "character", "outfit", "action", "scene_light"]);
  assert.match(slots.innerHTML, /data-v2-setting="layout_text"[^>]*data-v2-long/);
  assert.match(slots.innerHTML, /type="text" data-v2-setting="layout_pool"[^>]+list="studioWildcardV2LayoutPools"/);
  assert.match(slots.innerHTML, /type="text" data-v2-setting="scene_light_pool"[^>]+list="studioWildcardV2SceneLightPools"/);
  const styleModes = slots.innerHTML.slice(slots.innerHTML.indexOf('data-v2-category="style"'),
    slots.innerHTML.indexOf('data-v2-category="character"'));
  assert.deepEqual([...styleModes.matchAll(/data-v2-mode="([^"]+)"/g)].map(match => match[1]), ["preset", "fixed", "wildcard", "none"]);
  assert.deepEqual([...html.matchAll(/data-v2-preset="([^"]+)"/g)].map(match => match[1]), ["design", "world", "bundled"]);
  assert.match(html, /<details id="studioWildcardV2TestLight" hidden>/);

  for (const preset of ["design", "world"]) {
    context.setWildcardV2Preset(preset);
    assert.equal(recipe.wildcard_v2.scene_preset, preset);
    assert.equal(recipe.wildcard_v2.layout, "independent");
    assert.equal(recipe.wildcard_v2.layout_mode, "random");
    assert.equal(recipe.wildcard_v2.scene_light_mode, "random");
    assert.equal(recipe.wildcard_v2.layout_pool, "");
    assert.equal(recipe.wildcard_v2.scene_light_pool, "");
    assert.equal(recipe.wildcard_v2.outfit_mode, "fixed");
    assert.equal(recipe.wildcard_v2.layout_text, "saved layout");
  }
  context.setWildcardV2Preset("bundled");
  assert.equal(recipe.wildcard_v2.layout, "bundled");
});

test("layout and scene-light offer the two official references for the current family", () => {
  const source = wildcardV2StudioSource();
  const layoutList = {options:[], replaceChildren(...options) {this.options = options;}};
  const sceneLightList = {options:[], replaceChildren(...options) {this.options = options;}};
  const context = {
    $:selector => selector === "#studioWildcardV2LayoutPools" ? layoutList : sceneLightList,
    document:{createElement:() => ({})},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  const v2PairedPoolLists"), source.indexOf("  const v2TestLightActive")), context);
  vm.runInContext(source.slice(source.indexOf("  function renderWildcardV2PairOptions"), source.indexOf("  function renderWildcardV2(recipe")), context);
  vm.runInContext(source.slice(source.indexOf("  function replaceWildcardV2PoolOptions"), source.indexOf("  async function loadWildcardV2Pools")), context);
  for (const branch of ["anima", "nl"]) {
    const ref = name => `__moss_lora_v2/${branch}/slots/${name}__`;
    const designLayout = ref("layout_design");
    const worldLayout = ref("layout_camera");
    const designSceneLight = ref("scene_light_design");
    const worldSceneLight = ref("scene_light_world");
    context.renderWildcardV2PairOptions({design:{layout:[designLayout], scene_light:[designSceneLight]},
      world:{layout:[worldLayout], scene_light:[worldSceneLight]}});
    assert.deepEqual(layoutList.options.map(option => option.value), [designLayout, worldLayout]);
    assert.deepEqual(sceneLightList.options.map(option => option.value), [designSceneLight, worldSceneLight]);
  }
});

test("Wildcard V2 tag chips use active pool metadata and retain removable saved choices", () => {
  const source = wildcardV2StudioSource();
  const context = {};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  const v2NoneMode"), source.indexOf("  const state =")), context);
  vm.runInContext(source.slice(source.indexOf("  function wildcardV2TagChoices"), source.indexOf("  function renderWildcardV2TagFilters")), context);
  const settings = {layout:"independent", style_mode:"wildcard", style_pool:"__style/pool__", action_mode:"fixed",
    tag_filters:{style:["saved style"]}};
  const tagsByPool = {
    "__style/pool__":{style:["ink"], line:["linework"]},
    "__layout/pool__":{style:["ink"]},
    "__outfit/pool__":{clothing:["coat"]},
    "__action/unused__":{style:["unused action"]},
    "__light/unused__":{style:["unused light"]},
    "__scene/pool__":{line:["scene"]},
  };
  const defaults = {layout:["__layout/pool__"], outfit:["__outfit/pool__"],
    action:["__action/unused__"], scene_light:["__scene/pool__"], test_lighting:["__light/unused__"]};
  const choices = context.wildcardV2TagChoices(settings, "design", tagsByPool, defaults);
  assert.equal(JSON.stringify(choices), JSON.stringify({style:["ink", "saved style"], line:["linework", "scene"], clothing:["coat"]}));
  const overrideChoices = context.wildcardV2TagChoices({...settings, test_lighting_mode:"random"}, "design", tagsByPool, defaults);
  assert.equal(JSON.stringify(overrideChoices), JSON.stringify({style:["ink", "saved style", "unused light"], line:["linework"], clothing:["coat"]}));
  const noHeaders = context.wildcardV2TagChoices({}, "world", {}, defaults);
  assert.equal(JSON.stringify(noHeaders), JSON.stringify({style:[], line:[], clothing:[]}));
});

test("workflow controls are compact, named, and exclude unused serialized state", () => {
  const source = fs.readFileSync(path.join(assets, "studio.js"), "utf8");
  const start = source.indexOf("  function selectedWorkflow()");
  const end = source.indexOf("  function renderPrefixRows()", start);
  assert.ok(start >= 0 && end > start);

  const fields = [
    {key:"prompt::text", title:"Prompt", input:"text", type:"text", value:""},
    {key:"controls::SlidersState#/sliders/0/value", title:"Pixaroma", input:"value_1", type:"boolean", value:true,
      control:{kind:"toggle",connected:true,targets:[{class_type:"ComfySwitchNode",input:"switch",title:"Turbo 模型切换"}]}},
    {key:"controls::SlidersState#/sliders/1/value", title:"Pixaroma", input:"value_2", type:"number", value:12,
      control:{kind:"int",connected:true,min:1,max:50,step:1,targets:[{class_type:"ComfySwitchNode",input:"on_true",title:"实际主采样步数",mode:"turbo"}]}},
    {key:"controls::SlidersState#/sliders/2/value", title:"Pixaroma", input:"value_3", type:"number", value:5,
      control:{kind:"float",connected:true,targets:[{class_type:"ComfySwitchNode",input:"on_false",title:"实际主采样 CFG",mode:"turbo"}]}},
    {key:"controls::SlidersState#/sliders/3/value", title:"Pixaroma", input:"value_4", type:"text", value:"er_sde",
      control:{kind:"combo",connected:true,targets:[{class_type:"Sampler Selector (Image Saver)",input:"sampler_name",title:"主采样器"}]}},
    {key:"controls::SlidersState#/sliders/4/value", title:"Pixaroma", input:"value_5", type:"text", value:"sgm_uniform",
      control:{kind:"combo",connected:true,targets:[{class_type:"Scheduler Selector (Image Saver)",input:"scheduler",title:"主调度器"}]}},
    {key:"controls::SlidersState#/sliders/5/value", title:"Pixaroma", input:"value_6", type:"number", value:0.4,
      control:{kind:"float",connected:false}},
    {key:"controls::SlidersState", title:"Pixaroma", input:"SlidersState", type:"text", value:'{"sliders":[]}'},
    {key:"sampler::steps#", title:"Sampler", input:"steps", type:"number", value:12,
      source_key:"controls::SlidersState#/sliders/1/value"},
  ];
  const workflow = {profile_id:"test-workflow",fields,bindings:{steps:["sampler::steps#"]},postprocess:[],
    image_outputs:[{node_id:"7",label:"Final preview",class_type:"PreviewImage"}]};
  const recipe = {workflow_id:"test-workflow",comfy_output_node:"7",bindings:{prefix:["prompt::text"]},overrides:{},branches:{},reference_bindings:{}};
  const selectors = ["#studioOutputNode","#studioWorkflowControls","#studioWorkflowSummary","#studioWorkflowParametersToggle",
    "#studioWorkflowParameters","#studioWorkflowBindings","#studioWorkflowOverrides",
    "#studioWorkflowStateOverrides","#studioWorkflowUnconnected","#studioPostprocess","#studioReferenceBindings"];
  const elements = new Map(selectors.map(selector => {
    const attributes = {};
    return [selector,{innerHTML:"",hidden:false,textContent:"",value:"",
      setAttribute:(name,value) => {attributes[name] = String(value);},
      getAttribute:name => attributes[name] ?? (name === "aria-expanded" ? "false" : null)}];
  }));
  const escape = value => String(value ?? "").replace(/[&<>"']/g, character =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[character]);
  const context = {
    state:{bootstrap:{workflows:[workflow]},project:{studio:recipe},images:[]},
    $:selector => elements.get(selector),
    document:{querySelectorAll:() => []},
    window:{t:value => ({
      "工作流常用參數":"工作流常用参数",
      "步數":"步数",
      "標準":"标准",
      "採樣器":"采样器",
      "調度器":"调度器",
      "其他工作流參數":"其他工作流参数",
    })[value] || value},
    escape,
    roles:{},
    wildcardV2Active:recipe => Boolean(recipe.wildcard_v2?.enabled),
    v2SamplingFields:new Set(["width", "height", "steps", "cfg", "negative"]),
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start,end) + "\nrenderWorkflow();",context);

  const parameters = elements.get("#studioWorkflowParameters").innerHTML;
  const bindings = elements.get("#studioWorkflowBindings").innerHTML;
  assert.equal(elements.get("#studioWorkflowControls").hidden,false);
  assert.match(elements.get("#studioOutputNode").innerHTML,/Final preview · #7/);
  assert.equal(elements.get("#studioOutputNode").value,"7");
  assert.equal(elements.get("#studioWorkflowParametersToggle").textContent,"工作流常用参数 · 5");
  assert.match(parameters,/Turbo 模式/);
  assert.match(parameters,/Turbo · 步数/);
  assert.match(parameters,/标准 · CFG/);
  assert.match(parameters,/采样器/);
  assert.match(parameters,/调度器/);
  assert.match(parameters,/其他工作流参数 · 4/);
  assert.doesNotMatch(parameters,/value_6/);
  assert.match(parameters,/<details class="studio-workflow-branches"/);
  assert.match(bindings,/data-binding-choice="prefix"/);
  assert.doesNotMatch(bindings,/multiple size="2"/);
  assert.match(elements.get("#studioWorkflowStateOverrides").innerHTML,/SlidersState/);

  recipe.wildcard_v2 = {enabled:true};
  vm.runInContext("renderWorkflow();", context);
  const v2Parameters = elements.get("#studioWorkflowParameters").innerHTML;
  recipe.workflow_id = "";
  recipe.reference_bindings = {ref: "old::image"};
  Object.assign(context, {recipe, element: {id:"studioWorkflow"}, structuredClone,
    populateRecipe: () => context.renderWorkflow(), markChanged() {}});
  const handlerStart = source.indexOf('      if (element.id === "studioWorkflow")');
  const handlerEnd = source.indexOf('      if (element.id === "studioWordlistInsert"', handlerStart);
  vm.runInContext(source.slice(handlerStart, handlerEnd), context);
  assert.equal(recipe.comfy_output_node, "");
  assert.equal(Object.keys(recipe.reference_bindings).length, 0);
  assert.equal(elements.get("#studioWorkflowControls").hidden, true);
  assert.doesNotMatch(elements.get("#studioOutputNode").innerHTML, /Final preview/);
  assert.doesNotMatch(v2Parameters, /Turbo · 步数/);
  assert.match(v2Parameters, /标准 · CFG/);
});

test("workflow mode buttons update the saved override and expansion state", () => {
  const source = fs.readFileSync(path.join(assets, "studio.js"), "utf8");
  const start = source.indexOf('    $("#studioWorkflowParametersToggle").addEventListener("click"');
  const end = source.indexOf('    $("#studioPage").addEventListener("input"',start);
  assert.ok(start >= 0 && end > start);
  const handlers = {};
  const attributes = {"aria-expanded":"false"};
  const parameterButton = {
    getAttribute:name => attributes[name] ?? null,
    setAttribute:(name,value) => {attributes[name] = String(value);},
    addEventListener:(name,handler) => {handlers.parameters = handler;},
  };
  const parameterPanel = {hidden:true};
  const choices = [
    {dataset:{value:"false"},setAttribute(name,value){this[name]=value;}},
    {dataset:{value:"true"},setAttribute(name,value){this[name]=value;}},
  ];
  const group = {querySelectorAll:() => choices};
  const modeButton = {
    dataset:{value:"true",overrideChoice:"controls::SlidersState#/sliders/0/value"},
    closest:selector => selector === '[role="group"]' ? group : null,
  };
  const controls = {addEventListener:(name,handler) => {handlers.controls = handler;}};
  const state = {project:{studio:{overrides:{}}}};
  let changes = 0;
  const context = {
    $:selector => selector === "#studioWorkflowParametersToggle" ? parameterButton :
      selector === "#studioWorkflowParameters" ? parameterPanel : controls,
    state,
    markChanged:() => {changes++;},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start,end),context);
  handlers.parameters({currentTarget:parameterButton});
  assert.equal(parameterPanel.hidden,false);
  assert.equal(attributes["aria-expanded"],"true");
  handlers.controls({target:{closest:selector => selector === "[data-override-choice]" ? modeButton : null}});
  assert.equal(state.project.studio.overrides[modeButton.dataset.overrideChoice],true);
  assert.equal(choices[0]["aria-pressed"],"false");
  assert.equal(choices[1]["aria-pressed"],"true");
  assert.equal(changes,1);
});

test("ComfyUI creation keeps the simple workflow controls in its visible workflow strip", () => {
  const source = fs.readFileSync(path.join(assets, "creation_canvas.js"), "utf8");
  const layout = fs.readFileSync(path.join(assets, "approved_layout.css"), "utf8");
  assert.match(source,/workflowTop\.append\(\$\("#studioWorkflowControls"\)\)/);
  assert.match(source,/\$\("#creationComfyContent"\)\.append\(\$\("#studioWorkflowControls"\)\)/);
  assert.doesNotMatch(source,/"#studioWorkflowBindings"\s*,\s*"#studioPostprocess"/);
  assert.match(layout,/#creationWorkflowTop\s*\{[^}]*display:\s*grid/s);
  assert.match(layout,/#creationWorkflowTop\s*>\s*#studioWorkflowControls\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s);
});

test("Agent Enter submits, Shift+Enter inserts a newline, and IME confirmation is preserved", () => {
  const source = fs.readFileSync(path.join(assets, "agent.js"), "utf8");
  const handlers = {};
  let submitted = 0;
  const input = {addEventListener: (name, handler) => {handlers[name] = handler;}};
  const form = {requestSubmit: () => {submitted++;}};
  const context = {$: selector => selector === "#agentInput" ? input : form};
  const start = source.indexOf('  $("#agentInput").addEventListener("keydown"');
  const end = source.indexOf('  $("#agentInput").addEventListener("input"', start);
  assert.ok(start >= 0 && end > start);
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);

  let prevented = false;
  handlers.keydown({key:"Enter",shiftKey:false,isComposing:false,keyCode:13,preventDefault:() => {prevented = true;}});
  assert.equal(submitted, 1);
  assert.equal(prevented, true);

  prevented = false;
  handlers.keydown({key:"Enter",shiftKey:true,isComposing:false,keyCode:13,preventDefault:() => {prevented = true;}});
  assert.equal(submitted, 1);
  assert.equal(prevented, false);

  handlers.keydown({key:"Enter",shiftKey:false,isComposing:true,keyCode:13,preventDefault:() => {prevented = true;}});
  handlers.keydown({key:"Enter",shiftKey:false,isComposing:false,keyCode:229,preventDefault:() => {prevented = true;}});
  assert.equal(submitted, 1);
  assert.equal(prevented, false);
});

function imageProviderForm(api) {
  const source = fs.readFileSync(path.join(assets, "studio.js"), "utf8");
  const handlers = {};
  const fields = {};
  for (const name of ['id', 'kind', 'label', 'base_url', 'model', 'api_key']) fields[name] = {value: ''};
  Object.assign(fields.kind, {value: 'openai'});
  fields.references = {checked: true};
  const form = {elements: fields, addEventListener: (name, callback) => {handlers[name] = callback;}};
  let pending;
  const state = {providerFormRun: 0};
  const context = {
    state, api, $: () => form, bootstrap: async () => {}, renderSettings() {}, notice() {},
    FormData: class {[Symbol.iterator]() {return Object.entries(fields).filter(([name]) => name !== 'references').map(([name, field]) => [name, field.value])[Symbol.iterator]();}},
    action: (_button, callback) => {pending = callback();},
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('    $("#studioProviderForm").addEventListener("submit"'), source.indexOf('    $("#studioNewProvider").addEventListener')), context);
  return {fields, state, submit: () => {handlers.submit({target: form, preventDefault() {}, submitter: {}});return pending;}};
}

test("workflow directory and output mapping forms submit separate settings", async () => {
  const html = fs.readFileSync(path.join(assets, "studio.html"), "utf8");
  const source = fs.readFileSync(path.join(assets, "studio.js"), "utf8");
  const forms = [
    ["studioLocalToolsForm", {comfy_root:"workflow-root"}, "studioWorkerForm"],
    ["studioOutputMappingForm", {comfy_output_url:"http://localhost:8190", comfy_output_root:"shared-output"}, "studioRestoreDraft"],
  ];
  for (const [id, values, next] of forms) {
    const markup = html.split(`<form id="${id}"`)[1].split("</form>")[0];
    assert.deepEqual([...markup.matchAll(/<input name="([^"]+)"/g)].map(m => m[1]), Object.keys(values));
    const start = source.indexOf(`    $("#${id}").addEventListener`);
    const end = source.indexOf(`    $("#${next}").addEventListener`, start);
    const elements = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, {value}]));
    let onSubmit, pending, sent;
    const form = {elements, addEventListener: (_type, fn) => {onSubmit = fn;}};
    const context = {$: () => form, state: {}, notice() {}, action: (_btn, fn) => {pending = fn();},
      api: async (_path, {body}) => {sent = JSON.stringify(body);},
      FormData: class { [Symbol.iterator]() {return Object.entries(values)[Symbol.iterator]();} }};
    vm.runInNewContext(source.slice(start, end), context);
    onSubmit({target:form, submitter:{}, preventDefault() {}});
    await pending;
    assert.deepEqual(JSON.parse(sent), values);
  }
});

test("saving an image provider twice edits the id returned by its first save", async () => {
  const requests = [];
  const form = imageProviderForm(async (_url, options) => {requests.push(options.body.provider);return {saved_provider_id: 'image-saved'};});
  form.fields.api_key.value = 'test-only-key';
  await form.submit();
  assert.equal(form.fields.id.value, 'image-saved');
  assert.equal(form.fields.api_key.value, '');
  await form.submit();
  assert.equal(requests[0].id, '');
  assert.equal(requests[1].id, 'image-saved');
});

for (const switched of [false, true]) {
  test(`a slow provider save preserves new credential input with editor switched=${switched}`, async () => {
    let resolveSave;
    const form = imageProviderForm(() => new Promise(resolve => {resolveSave = resolve;}));
    form.fields.api_key.value = 'submitted-test-only-key';
    const pending = form.submit();
    form.fields.api_key.value = 'new-test-only-key';
    if (switched) {form.state.providerFormRun++;form.fields.id.value = 'other-editor';}
    resolveSave({saved_provider_id: 'image-saved'});
    await pending;
    assert.equal(form.fields.api_key.value, 'new-test-only-key');
    assert.equal(form.fields.id.value, switched ? 'other-editor' : 'image-saved');
  });
}

test("an earlier provider model fetch cannot populate another connection's editor", async () => {
  const source = fs.readFileSync(path.join(assets, "studio.js"), "utf8");
  const fields = {};
  const state = {providerDiscoveryRun: 0};
  let handler;
  let pending;
  let resolveModels;
  const form = {elements: {base_url: {reportValidity: () => true}, model: {value: ''}}};
  const context = {
    state, window: {}, AbortController,
    $: selector => selector === '#studioProviderForm' ? form : fields[selector] ||= {innerHTML: '', addEventListener: (_name, callback) => {handler = callback;}},
    FormData: class {[Symbol.iterator]() {return [][Symbol.iterator]();}},
    clearProviderModels: () => {state.providerDiscoveryRun++;}, notice() {},
    action: (_button, callback) => {pending = callback();},
    api: () => new Promise(resolve => {resolveModels = resolve;}),
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('    $("#studioDiscoverProviderModels").addEventListener'), source.indexOf('    $("#studioProviderModelSelect").addEventListener')), context);
  handler({currentTarget: {}});
  state.providerDiscoveryRun++;
  resolveModels({models: [{id: 'stale-model', name: 'Stale model'}]});
  await pending;
  assert.equal(fields['#studioProviderModelSelect'], undefined);
});

test("Agent connection management opens the chat model endpoint manager", () => {
  const source = fs.readFileSync(path.join(assets, "agent.js"), "utf8");
  let handler;
  let opened = 0;
  vm.runInNewContext(source.split('\n').find(line => line.includes('$("#agentConnections").addEventListener')), {
    $: () => ({addEventListener: (_name, callback) => {handler = callback;}}),
    window: {openModelEndpoints: () => {opened++;}},
  });
  handler();
  assert.equal(opened, 1);
});

test("Soda family selection reconciles a pending scan, preserves edits and refreshes wide canvas controls", async () => {
  const source = wildcardV2StudioSource();
  const recipe = {backend:"comfyui", text_mode:"wildcard", width:1536, height:704, steps:14,
    wildcard_v2:{enabled:true,layout:"soda",family:"moss",soda_pool:"line/moss_only",soda_wide:true}};
  const cold = {moss:{"line/moss_only":{flex:false,wide:true}},krea2:{all_pure_2d:{flex:true,wide:false}}};
  let respond, populated = 0;
  const state = {project:{studio:recipe},bootstrap:{wildcard_v2_sampling_presets:{krea2:{width:832,height:1216}},
    wildcard_v2_wide_resolutions:{krea2:{width:1536,height:704}}}};
  const context = {state, api:() => new Promise(resolve => {respond = resolve;}), $:() => ({}),
    populateRecipe:() => {populated++;}, markChanged() {}, renderSodaPools() {}, renderWildcardV2() {}};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  const wildcardV2Active"), source.indexOf("  const v2RandomModes")), context);
  vm.runInContext(source.slice(source.indexOf("  async function loadSodaPools"), source.indexOf("  function renderWildcardV2(recipe")), context);
  vm.runInContext(source.slice(source.indexOf("  function applyWildcardV2SamplingPreset"), source.indexOf("  async function loadWildcardV2Pools")), context);
  const pending = context.loadSodaPools();
  context.setWildcardV2Value("family", "krea2");
  context.setWildcardV2Value("character", "typed while loading");
  recipe.width = 960;
  respond({families:cold});
  await pending;
  assert.equal(recipe.wildcard_v2.soda_pool, "all_pure_2d");
  assert.equal(recipe.wildcard_v2.character, "typed while loading");
  assert.equal(recipe.wildcard_v2.soda_wide, false);
  assert.deepEqual([recipe.width, recipe.height, recipe.steps], [960,1216,14]);

  // A scan without a model change exposes missing saved pools for the user to resolve.
  recipe.wildcard_v2.soda_pool = "uninstalled/saved";
  const rescan = context.loadSodaPools();
  respond({families:cold});
  await rescan;
  assert.equal(recipe.wildcard_v2.soda_pool, "uninstalled/saved");
  recipe.wildcard_v2.soda_wide = true;
  populated = 0;
  context.setWildcardV2Value("enabled", false);
  assert.equal(populated, 1);
});

test("Soda expansion errors keep the pool key visible in the current Studio language", () => {
  const context = {window:{}};
  vm.runInNewContext(fs.readFileSync(path.join(assets, "studio_i18n.js"), "utf8"), context);
  const message = "本機找不到 Soda-Wildcards 詞池 soda_moss/cinema_style/all，請檢查 ComfyUI 目錄與已同步的詞庫";
  const translate = context.window.promptHubStudioI18n.translate;
  assert.match(translate(message, "en"), /Soda-Wildcards pool soda_moss\/cinema_style\/all was not found/);
  assert.match(translate(message, "zh-CN"), /本地找不到 Soda-Wildcards 词池 soda_moss\/cinema_style\/all/);
  assert.equal(translate("Impact 多選數量範圍有誤", "en"), "Invalid Impact draw count range.");
  assert.equal(translate("詞庫循環引用或巢狀層數過多", "zh-CN"), "词库存在循环引用或嵌套层数过多");
});

function galleryWallLayout() {
  const context = {window:{}};
  vm.runInNewContext(fs.readFileSync(path.join(assets, "gallery_wall_layout.js"), "utf8"), context);
  return context.window.SodaGalleryWallLayout;
}

test("gallery wall fits mixed aspect ratios in order and leaves breathing room on the last row", () => {
  const items = [1, 0.5, 2, 1, 0.5].map(ratio => ({width: ratio * 100, height: 100}));
  const layout = galleryWallLayout();
  const widths = Array.from(layout(items, 720, 12, 245));
  assert.deepEqual(widths, [199, 99, 398, 245, 123]);
  assert.equal(widths[0] + widths[1] + widths[2] + 24, 720);
  assert.deepEqual(Array.from(layout([items[1]], 720, 12, 245)), [123]);
});

test("gallery wall fits narrow screens, bounds extreme frames and tolerates missing dimensions", () => {
  const layout = galleryWallLayout();
  const items = [{width: 1000, height: 1}, {width: 1, height: 1000}, {}, {width: 1, height: 0}];
  assert.deepEqual(items.map(layout.aspectRatio), [4, 0.25, 1, 1]);
  assert.deepEqual(Array.from(layout(items.slice(0, 1), 320, 8, 180)), [320]);
  const squares = [{width: 1024, height: 1024}, {width: 1024, height: 1024}, {width: 1024, height: 1024}];
  assert.deepEqual(Array.from(layout(squares, 374.75, 9.5, 190)), [182, 182, 190]);
  assert.deepEqual(Array.from(layout(items, 1, 8, 180)), [1, 1, 1, 1]);
  assert.deepEqual(Array.from(layout(items, 0, 8, 180)), [0, 0, 0, 0]);
  assert.deepEqual(Array.from(layout([], 320, 8, 180)), []);
});

test("management rows keep reference portraits usable at mobile and desktop widths", () => {
  const layout = galleryWallLayout();
  const items = [{width:967, height:2160}, {width:1920, height:1920}, {width:3072, height:2048}];
  const desktop = Array.from(layout(items, 1024, 9.5, 232, 144));
  assert.equal(desktop[0], 144);
  assert.ok(desktop.reduce((sum, width) => sum + width, 19) <= 1024);
  const heights = desktop.map((width, i) => width / layout.aspectRatio(items[i]));
  assert.ok(Math.max(...heights) - Math.min(...heights) < 2);
  for (const available of [97, 144, 320, 374.75, 560, 720, 1600]) {
    const widths = layout(items, available, 9.5, 148, 144);
    assert.ok(widths.every(width => width >= Math.min(144, available) && width <= available));
  }
  const strip = {width:1, height:4}, wide = {width:4, height:1};
  assert.deepEqual(Array.from(layout([strip, wide], 1600, 9, 232, 144)), [144, 928]);
  assert.deepEqual(Array.from(layout([strip, strip, strip, wide], 1600, 9, 232, 144)), [144, 144, 144, 928]);
});

function galleryWallBrowser() {
  const elements = new Map();
  function element(selector) {
    if (!elements.has(selector)) {
      elements.set(selector, Object.assign(new EventTarget(), {
        dataset: {}, value: "", setAttribute(key, value) { this[key] = value; },
        focus() { context.document.activeElement = this; }, scrollIntoView() { this.scrolled = true; },
      }));
    }
    return elements.get(selector);
  }
  const tabs = ["all", "work", "reference"].map(kind => {
    const tab = element(kind);
    tab.dataset.galleryKind = kind;
    return tab;
  });
  const requests = [];
  const context = {
    document: {querySelector: element, querySelectorAll: () => tabs},
    window: {dispatchEvent() {}, SodaGalleryWallLayout: galleryWallLayout()},
    ResizeObserver: class { observe() {} }, URLSearchParams, CustomEvent,
    fetch: (url, options) => new Promise((resolve, reject) => requests.push({url, options, resolve, reject})),
  };
  vm.runInNewContext(fs.readFileSync(path.join(assets, "gallery.js"), "utf8"), context);

  function clickTab(kind) {
    element(kind).dispatchEvent(new Event("click"));
    const request = requests.shift();
    assert.equal(new URL(request.url, "http://localhost").searchParams.get("kind"), kind);
    return request;
  }
  const settled = () => new Promise(resolve => setImmediate(resolve));
  return {element, requests, context, clickTab, settled};
}

test("only management and reference cards reserve space for their controls", async () => {
  const {context, clickTab, element, settled} = galleryWallBrowser();
  const grid = element("#galleryGrid");
  grid.clientWidth = 1024;
  grid.children = [{style:{}}];
  context.getComputedStyle = () => ({columnGap:"12px", getPropertyValue: () => "148"});
  async function openTab(kind) {
    const item = {asset_id:"portrait", width:1, height:4, kind};
    clickTab(kind).resolve({ok:true, json:async () => ({items:[item], total:1})});
    await settled();
  }
  await openTab("work");
  assert.equal(grid.children[0].style.width, "37px");
  element("#galleryManage").dispatchEvent(new Event("click"));
  assert.equal(grid.children[0].style.width, "144px");
  await openTab("reference");
  assert.equal(grid.children[0].style.width, "144px");
  await openTab("work");
  assert.equal(grid.children[0].style.width, "37px");
});

test("gallery reads the fractional grid width before sizing a row of landscape images", async () => {
  const {element, context, clickTab, settled} = galleryWallBrowser();
  const items = [0, 1, 2].map(i => ({asset_id: "item" + i, kind: "work", width: 600, height: 300}));
  const grid = element("#galleryGrid");
  grid.clientWidth = 1141;
  grid.children = items.map(() => ({style:{}}));
  context.getComputedStyle = () => ({width:"1140.5px", columnGap:"13.75px", getPropertyValue:() => "340"});
  clickTab("work").resolve({ok:true, json:async () => ({items, total:items.length})});
  await settled();
  const [first, second] = grid.children.map(card => parseFloat(card.style.width));
  assert.ok(first + second + 13.75 <= 1140.5);
  assert.ok(first + second + 13.75 > 1139);
});

test("only loaded works enter the wall and a failed category switch preserves the displayed works", async () => {
  const {element, requests, clickTab, settled} = galleryWallBrowser();
  async function respond(request, kind) {
    const item = {asset_id: kind + "-id", kind, title: '雪樱 <花影> & "特写"', width: 768, height: 1024};
    request.resolve({ok: true, status: 200, json: async () => ({items: [item], total: 1})});
    await settled();
  }
  const host = element("#galleryLocalHost"), grid = element("#galleryGrid"), manage = element("#galleryManage");
  await respond(clickTab("work"), "work");
  assert.equal(host.dataset.workView, "wall");
  assert.match(grid.innerHTML, /data-gallery-open="work-id"/);
  assert.doesNotMatch(grid.innerHTML, /<details\b|data-gallery-delete/);
  manage.dispatchEvent(new Event("click"));
  assert.equal(host.dataset.workView, "manage");
  const panel = grid.innerHTML.match(/<details\b([^>]*)>\s*<summary\b[^>]*>(.*?)<\/summary>(.*?)<\/details>/s);
  assert.ok(panel, "management fields belong in a native disclosure");
  const [, attributes, summary, contents] = panel;
  assert.doesNotMatch(attributes, /\bopen\b/);
  assert.match(summary, />\s*雪樱 &lt;花影&gt; &amp; &quot;特写&quot;\s*</);
  assert.doesNotMatch(grid.innerHTML, /<花影>/);
  assert.match(contents, /768\s*×\s*1024/);
  assert.match(contents, /data-gallery-favorite="work-id"/);
  assert.match(contents, /data-gallery-delete="work-id"/);
  const outside = grid.innerHTML.replace(panel[0], "");
  assert.match(outside, /<button\b[^>]*data-gallery-open="work-id"/);
  assert.doesNotMatch(outside + summary, /768\s*×\s*1024|data-gallery-(?:favorite|delete)/);

  const stale = clickTab("all");
  clickTab("reference").reject(new Error("source unavailable"));
  await settled();
  await respond(stale, "reference");
  assert.equal(element("work")["aria-pressed"], "true");
  assert.equal(host.dataset.workView, "manage");
  assert.match(grid.innerHTML, /data-gallery-open="work-id"/);
  assert.equal(element("#galleryStatus").textContent, "source unavailable");
  element("#galleryFavoriteOnly").dispatchEvent(new Event("change"));
  const retry = requests.shift();
  assert.equal(new URL(retry.url, "http://localhost").searchParams.get("kind"), "work");
  await respond(retry, "work");

  await respond(clickTab("reference"), "reference");
  assert.equal(manage.hidden, true);
  assert.match(grid.innerHTML, /data-gallery-favorite="reference-id"/);
  await respond(clickTab("work"), "work");
  assert.equal(manage.hidden, false);
  assert.equal(host.dataset.workView, "wall");
});

test("exhibition captions preserve edited titles and keep export specifications in the original name", () => {
  const {context} = galleryWallBrowser();
  const label = context.window.SodaGallery.artworkTitle;
  const filename = "14_画集_花影特写_4K静态桌面壁纸_3840x2160.png";
  const imported = {filename, title:filename.slice(0, -4), albums:["画集"]};
  assert.equal(label(imported), "画集 · 花影特写");
  assert.equal(label({...imported, title:"作者_自题_4K"}), "作者_自题_4K");
  assert.equal(label({...imported, albums:[]}), imported.title);
  assert.equal(label({filename:"系列__10_city_rain.png"}), "系列 · 10 city rain");
  assert.notEqual(label({filename:"系列__10_city_rain.png"}), label({filename:"系列__11_city_rain.png"}));
  assert.equal(label({filename:"系列__2026-10-01-213045_seed.png"}), "系列 · 2026-10-01 21:30:45");
});

function artworkViewer() {
  const nodes = new Map();
  const cards = new Map();
  const details = [];
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {
      handlers: {}, textContent: "",
      addEventListener(name, fn) { this.handlers[name] = fn; },
      focus() { document.activeElement = this; },
      showModal() { this.open = true; }, close() { this.open = false; },
    });
    return nodes.get(id);
  }
  const mount = node("galleryViewerImageMount");
  mount.children = [];
  mount.replaceChildren = () => { mount.children = []; };
  mount.append = child => { mount.children.push(child); };
  mount.contains = child => mount.children.includes(child);
  Object.defineProperty(mount, "image", {get: () => mount.children.find(child => child.tagName === "img") || null});
  const document = {
    getElementById: node,
    createElement: tagName => ({
      tagName, setAttribute(key, value) { this[key] = value; },
      getContext() { return {drawImage: source => { this.drawn = source; }}; },
      remove() { mount.children = mount.children.filter(child => child !== this); },
    }),
    querySelector: selector => selector.endsWith(" img") ? cards.get(selector.slice(0, -4))?.thumbnail : cards.get(selector),
  };
  const window = node("window");
  window.SodaGallery = {open: (id, target) => details.push({id, target})};
  vm.runInNewContext(fs.readFileSync(path.join(assets, "gallery_viewer.js"), "utf8"),
    {window, document, CSS: {escape: String}, AbortController});
  const renderCards = items => {
    cards.clear();
    items.forEach(item => cards.set('#galleryGrid [data-gallery-open="' + item.asset_id + '"]', node(item.asset_id)));
  };
  const open = (items, index = 0, collection) => {
    renderCards(items);
    window.SodaGalleryViewer.open(items, items[index].asset_id, node(items[index].asset_id), collection);
  };
  return {node, document, mount, open, details, renderCards};
}

test("artwork viewer falls back to the thumbnail and ignores late callbacks from the preceding artwork", () => {
  const {node, mount, open} = artworkViewer();
  open([
    {asset_id: "first", title: "First", original_url: "/original", thumbnail_url: "/preview"},
    {asset_id: "second", title: "Second", original_url: "/second"},
  ]);
  const first = mount.image;
  assert.equal(first.src, "/original");
  first.onerror();
  assert.equal(first.src, "/preview");
  first.onload();
  assert.equal(first.hidden, false);
  assert.match(node("galleryViewerNote").textContent, /缩略图/);
  node("galleryViewerNext").handlers.click();
  const second = mount.image;
  first.onload();
  first.onerror();
  assert.equal(mount.image, second);
  assert.equal(node("galleryViewerTitle").textContent, "Second");
  assert.match(node("galleryViewerMessage").textContent, /载入/);
  assert.equal(node("galleryViewerNote").textContent, "");
  second.onload();
  assert.equal(node("galleryViewerMessage").textContent, "");
  assert.equal(second.hidden, false);
});

test("artwork viewer uses only the offline thumbnail and handles missing media and a single item", () => {
  const {node, mount, open} = artworkViewer();
  open([{asset_id: "offline", availability: "offline", original_url: "/absent", thumbnail_url: "/cached"}]);
  assert.equal(mount.image.src, "/cached");
  assert.equal(node("galleryViewerNav").hidden, true);
  mount.image.onload();
  assert.match(node("galleryViewerNote").textContent, /原图离线/);
  mount.image.onerror();
  assert.equal(mount.image, null);
  assert.match(node("galleryViewerMessage").textContent, /暂无预览/);
  open([{asset_id: "missing"}]);
  assert.equal(mount.image, null);
  assert.match(node("galleryViewerMessage").textContent, /暂无可用图像/);
});

test("artwork viewer returns focus and opens details on the current card after keyboard navigation", async () => {
  const {node, open, document, details} = artworkViewer();
  const items = [{asset_id: "first"}, {asset_id: "second"}];
  const dialog = node("galleryViewerDialog");
  open(items);
  assert.equal(dialog.open, true);
  assert.equal(node("galleryViewerPrevious").disabled, true);
  dialog.handlers.keydown({key: "ArrowRight", preventDefault() {}});
  assert.equal(node("galleryViewerCount").textContent, "2 / 2");
  assert.equal(node("galleryViewerNext").disabled, true);
  dialog.handlers.cancel({preventDefault() {}});
  assert.equal(dialog.open, false);
  assert.equal(document.activeElement, node("second"));
  open(items, 1);
  dialog.handlers.keydown({key: "ArrowLeft", preventDefault() {}});
  await node("galleryViewerDetails").handlers.click();
  assert.equal(dialog.open, false);
  assert.deepEqual(details, [{id: "first", target: node("first")}]);
  open(items);
  document.querySelector = () => null;
  node("galleryManage").hidden = false;
  node("galleryViewerClose").handlers.click();
  assert.equal(document.activeElement, node("galleryManage"));
  open(items);
  node("window").handlers.popstate();
  assert.equal(dialog.open, false);
});

test("Agent image upload stays isolated to its originating chat after switching sessions", async () => {
  const source = fs.readFileSync(path.join(assets, "agent.js"), "utf8");
  const start = source.indexOf("  function savedAttachments(");
  const end = source.indexOf('  $("#agentAttachments").addEventListener("click"', start);
  assert.ok(start >= 0 && end > start);
  let handler, resolveUpload;
  const local = storage();
  const state = {chat: {id: "chat-a"}, assets: [], uploading: new Map()};
  let rendered = 0;
  const statuses = [];
  const context = {
    state, localStorage: local, t: s => s,
    draftKey: (chatId = state.chat?.id) => "soda-agent-input-" + (chatId || "new"),
    $: () => ({addEventListener: (_n, fn) => { handler = fn; }}),
    api: () => new Promise(resolve => { resolveUpload = resolve; }),
    syncComposerState() {},
    renderAttachments: () => { rendered++; },
    status: text => { statuses.push(text); },
  };
  vm.runInNewContext(source.slice(start, end), context);
  const input = {files: [{name: "ref.png"}], value: "ref.png"};
  const pending = handler({target: input});
  assert.equal(state.uploading.get("chat-a"), 1);
  // Switch to chat-b before upload finishes
  state.chat = {id: "chat-b"};
  state.assets = [];
  resolveUpload({asset_id: "asset-1", thumbnail_url: "/thumb/1.png"});
  await pending;
  assert.equal(state.assets.length, 0, "new chat must not receive previous chat's uploaded attachment");
  assert.equal(state.uploading.size, 0);
  assert.equal(rendered, 0);
  assert.deepEqual(JSON.parse(local.getItem("soda-agent-input-chat-a-assets")), [{asset_id: "asset-1", thumbnail_url: "/thumb/1.png"}]);
  assert.equal(local.getItem("soda-agent-input-chat-b-assets"), null);
});

test("Agent bootstrap deduplicates concurrent requests", async () => {
  const source = fs.readFileSync(path.join(assets, "agent.js"), "utf8");
  const fields = {};
  for (const selector of ["#agentModel", "#agentImageProvider", "#agentPackages", "#agentCatalog"]) {
    const field = {value: "", querySelectorAll: () => []};
    Object.defineProperty(field, "innerHTML", {set() {}});
    fields[selector] = field;
  }
  let calls = 0, resolveApi;
  const context = {
    state: {bootstrapPromise: null}, $: selector => fields[selector], esc: v => v, render() {},
    localStorage: storage(),
    api: () => { calls++; return new Promise(resolve => { resolveApi = resolve; }); },
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf("  async function bootstrap("), source.indexOf("  async function send(")), context);
  const first = context.bootstrap();
  const second = context.bootstrap();
  assert.equal(calls, 1);
  resolveApi({models: [], providers: [], packages: [], chats: []});
  await Promise.all([first, second]);
  assert.equal(context.state.bootstrapPromise, null);
});

require("./frontend-gallery-navigation.test.cjs")(artworkViewer, galleryWallBrowser);
