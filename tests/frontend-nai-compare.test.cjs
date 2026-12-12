const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../src/prompt_hub/web_assets/nai_compare.js"), "utf8");

class Element {
  constructor(tag) {
    this.tag = tag;
    this.dataset = {};
    this.children = [];
    this.listeners = {};
    this.style = {setProperty:(name, value) => {this.style[name] = value;}};
    this.attrs = {};
    this.textContent = "";
  }
  // Imported strings must always go through DOM text APIs.
  set innerHTML(_) { throw Error("Unsafe HTML sink"); }
  append(...nodes) {
    for (const element of nodes) {
      if (typeof element === "string") this.textContent += element;
      else { this.children.push(element); element.parent = this; }
    }
  }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this.attrs[name] = value; }
  removeAttribute(name) { delete this.attrs[name]; }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [
      ...(child.tag === selector || "." + child.className === selector ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  fire(type, event = {}) { this.listeners[type](event); }
  click(label) {
    const target = this.querySelectorAll("button").find(button => button.textContent === label);
    assert.ok(target, label);
    target.fire("click");
  }
  showModal() { this.open = true; }
  close() { this.open = false; this.fire("close"); }
  setPointerCapture(id) { this.captured = id; }
}

function comparison() {
  const body = new Element("body"), events = [], counts = [], notices = [];
  const context = {
    window:{}, document:{body, createElement:tag => new Element(tag)},
    ResizeObserver:class { disconnect() {} },
  };
  vm.runInNewContext(source, context);
  const cmp = context.window.SodaNaiCompare.create({
    onChange:() => counts.push(cmp.count()),
    onSend:(item, control) => events.push(["send", item, control.tag]),
    onArtist:name => events.push(["artist", name]),
    onInspect:item => events.push(["inspect", item]),
    notice:text => notices.push(text),
  });
  return {cmp, body, events, counts, notices};
}

function style(id, source = "nai-whiteboard") {
  return {
    source_id:source, external_id:id, title:"白板 " + id,
    visuals:[{original_url:"/media/" + source + "/original/" + id + ".png"}],
    content:"ink " + id, negative_content:"strong contrast",
    metadata:{artists:["artist:ink_cat"], steps:20, is_low_step_style:true, cfg_rescale:0},
  };
}

test("selection survives result replacement, deduplicates per source and stops at four", () => {
  const {cmp, body, counts, notices} = comparison();
  cmp.toggle(style("bad", "soda-wildcards"));
  cmp.toggle(style("W001"));
  cmp.open();
  assert.equal(body.children.length, 0);
  assert.match(notices[0], /2 至 4/);
  assert.ok(cmp.has(style("W001")));
  cmp.toggle(style("W001", "nai-korean"));
  cmp.toggle(style("W002"));
  cmp.toggle(style("W003"));
  cmp.toggle(style("W004"));
  assert.match(notices[1], /4 张/);
  assert.equal(cmp.has(style("W004")), false);
  cmp.open();
  body.click("移除");
  assert.equal(body.querySelector("output").textContent, "3 / 4");
  assert.equal(body.querySelectorAll("section").length, 3);
  body.click("清空");
  assert.equal(body.children.length, 0);
  assert.deepEqual(counts, [1, 2, 3, 4, 3, 0]);
});

test("local originals only, inert imported text, exact role-only prompt and zero rescale", () => {
  const {cmp, body} = comparison();
  const white = style("W001"), korean = style("sample", "nai-korean");
  white.title = '<img src="https://invalid.example/">';
  white.content = "<script>bad()</script>";
  korean.metadata = {artist_string:"", character_artist_strings:[{slot:4,artist_string:"ink"}]};
  korean.visuals[0].original_url = "//invalid.example/private.png";
  cmp.toggle(white);
  cmp.toggle(korean);
  cmp.open();
  assert.equal(body.querySelectorAll("img").length, 1);
  assert.equal(body.querySelector("img").src, white.visuals[0].original_url);
  assert.equal(body.querySelector("strong").textContent, white.title);
  assert.equal(body.querySelector("pre").textContent, white.content);
  assert.equal(body.querySelector("pre").dataset.i18nIgnore, "");
  assert.equal(body.querySelector("b").textContent, "低步数");
  assert.ok(body.querySelectorAll("dd").some(value => value.textContent === 0));
  const second = body.querySelectorAll("section")[1];
  assert.equal(second.querySelector(".nai-compare-photo").textContent, "暂无预览");
  assert.equal(second.querySelector(".nai-compare-prompt").querySelector("strong").textContent, "Character 4");
  assert.deepEqual(second.querySelectorAll("pre").map(p => p.textContent), ["ink", "strong contrast"]);
  body.querySelector("img").fire("error");
  assert.equal(body.querySelector(".nai-compare-photo").textContent, "原图不可用");
});

test("send, inspect and artist search close the dialog without dropping picks", () => {
  const {cmp, body, events} = comparison();
  const item = style("W001");
  cmp.toggle(item);
  cmp.toggle(style("W002"));
  for (const label of ["关闭", "追加到 NovelAI", "查看详情", "ink_cat"]) {
    cmp.open();
    body.click(label);
    assert.equal(body.children.length, 0);
    assert.equal(cmp.count(), 2);
  }
  assert.deepEqual(events, [["send", item, "button"], ["inspect", item], ["artist", "ink_cat"]]);
  cmp.open();
  body.click("移除");
  assert.equal(body.children.length, 0);
  assert.equal(cmp.count(), 1);
});

test("synchronized zoom constrains touch drag and keyboard pan to available image travel", () => {
  const {cmp, body} = comparison();
  cmp.toggle(style("W001"));
  cmp.toggle(style("W002"));
  cmp.open();
  const [first, second] = body.querySelectorAll("img");
  Object.assign(first, {clientWidth:200, clientHeight:200, naturalWidth:400, naturalHeight:400});
  Object.assign(second, {clientWidth:200, clientHeight:200, naturalWidth:400, naturalHeight:800});
  body.click("2×");
  const frame = first.parent;
  frame.fire("pointerdown", {pointerId:1, button:0, clientX:100, clientY:100});
  frame.fire("pointermove", {pointerId:1, clientX:-900, clientY:50});
  assert.equal(first.style.transform, "translate(-100px,-50px) scale(2)");
  assert.equal(second.style.transform, "translate(0px,-50px) scale(2)");
  frame.fire("keydown", {key:"ArrowDown", preventDefault() {}});
  assert.equal(second.style.transform, "translate(0px,-70px) scale(2)");
  body.click("适应画框");
  assert.equal(first.style.transform, "translate(0px,0px) scale(1)");
});
