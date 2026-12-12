const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const read = name => fs.readFileSync(path.join(__dirname,"../src/prompt_hub/web_assets",name),"utf8");
function context() {
  const scope = {window:{}};
  vm.createContext(scope);
  vm.runInContext(read("prompt_review.js"),scope);
  return scope;
}
test("review lists only changed fields, including disabled UC preset, offsets and preserved zero", () => {
  const {changes} = context().window.SodaPromptReview;
  const old = {body:"base",negative:"a",nai_uc:"heavy",nai_uc_text:"preset",cfg_rescale:.4,
    characters:[{id:"old",prompt:"keep",negative:"no"}]};
  const patch = {body:"base",negative:"b",cfg_rescale:0,
    characters:[{id:"old",prompt:"keep",negative:"no"},{id:"random",prompt:"bird"}]};
  const rows = structuredClone(changes("novelai",old,patch,false));
  assert.deepEqual(rows.map(row=>row.label),["UC","CFG Rescale","Character 2","UC 预设","UC 预设内容"]);
  assert.equal(rows[1].after,0);
  assert.equal(rows[3].after,"none");
  assert.equal(rows[2].before,"");
  assert.equal(old.nai_uc,"heavy");
  assert.deepEqual(structuredClone(changes("novelai",old,{body:"base"},false)),[]);
});

test("review discloses clearing multi-row prefixes, changing body mode and unlocking a slot", () => {
  const {changes} = context().window.SodaPromptReview;
  const rows = structuredClone(changes("comfyui", {prefix_rows:[{text:"ink"},{text:"paint"}],
    prefix:"old",body:"same",text_mode:"wildcard",locked_values:{body:"seeded"}},
    {prefix:"style",body:"same"},true));
  assert.equal(rows.find(row=>row.label==="分行前缀").before,"ink\npaint");
  assert.equal(rows.find(row=>row.label==="正文模式").after,"manual");
  assert.equal(rows.find(row=>row.label.includes("锁定")).before,"seeded");
});

test("cancelling review stays in place and a changed target cannot be applied", async () => {
  const scope = context();
  const source = read("workbench.js");
  vm.runInContext(source.slice(source.indexOf("  async function applyPromptFields("), source.indexOf("  async function repair(")),scope);
  let confirm = false, opens = 0, writes = 0;
  scope.state = {serial:1,engine:"novelai"};
  scope.api = async (url,data) => {
    assert.equal(url,"/api/workbench/drafts/novelai");
    assert.equal(data,undefined);
    return {studio:{body:"original"}};
  };
  scope.open = async () => {opens++;return true;};
  scope.message = () => {};
  scope.window.SodaPromptReview.confirm = async () => confirm;
  scope.window.SodaStudio = {
    current:()=>({project:{studio:{backend:"novelai",body:"revised"}}}),
    setFields:()=>{writes++;},
  };
  const apply = () => scope.applyPromptFields("novelai",()=>({body:"replacement"}),{review:true,manualBody:false});
  assert.equal(await apply(),false);
  assert.equal(opens,0);
  confirm = true;
  await assert.rejects(apply(), /草稿已更改/);
  assert.equal(opens,1);
  assert.equal(writes,0);
});

test("Agent handoff contains no source paths, unwanted negative prompts or private notes", () => {
  const scope = context();
  const src = read("nai_browser.js");
  vm.runInContext(src.slice(src.indexOf("  function agentDraft("),src.indexOf("  function create(")),scope);
  const draft = scope.agentDraft({source_id:"nai-korean",content:"private",negative_content:"private",user_note:"private",
    metadata:{image_paths:["private"],artist_string:"",steps:20,is_low_step_style:true,
      character_artist_strings:[{slot:3,artist_string:"1.2::ink::"}]}});
  assert.doesNotMatch(draft,/private|Base Prompt/);
  assert.match(draft,/Character 3 · 1.2::ink::/);
  assert.match(draft,/20 步/);
});

test("a pure NAI combination weights Base and character artists independently", () => {
  const scope = context();
  const src = read("library.js");
  vm.runInContext(src.slice(src.indexOf("  function appendStyle("),src.indexOf("  async function applyRecipeMix(")),scope);
  const mix = scope.combineRecipes([
    {source_id:"nai-whiteboard",weight:1.2,content:"wash",metadata:{}},
    {source_id:"nai-korean",weight:1.5,content:"role",metadata:{artist_string:"",character_artist_strings:[{slot:1,artist_string:"role"}]}},
  ],"novelai");
  const patch = scope.recipeUpdates({body:"scene",characters:[{prompt:"bird",negative:"keep"}]},mix,{});
  assert.equal(patch.body,"scene,\n1.2::wash::");
  assert.equal(patch.characters[0].prompt,"bird,\n1.5::role::");
  assert.equal(patch.characters[0].negative,"keep");
});
