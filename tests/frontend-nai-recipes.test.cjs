const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function snippet(name, from, to) {
  const source = fs.readFileSync(path.join(__dirname, "../src/prompt_hub/web_assets", name), "utf8");
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start, end);
}

// Use both real merge functions, but never open a browser, the user's draft or a model endpoint.
function workspace(existing = {}) {
  const project = {studio:{
    backend:"novelai", prefix:"original style", body:"scene", suffix:"quality", negative:"old UC",
    locked_values:{negative:"locked UC", body:"draw"}, text_mode:"wildcard", nai_quality:"light",
    nai_uc:"heavy", nai_uc_text:"old UC", characters:[], steps:32, sampler:"k_euler",
    cfg:4, noise_schedule:"native", cfg_rescale:.1, ...existing,
  }};
  const studio = {project};
  const messages = [], routes = [];
  const context = {
    window:{SodaStudio:{
      current:() => studio, setFields:patch => Object.assign(project.studio, patch),
      save:async () => { studio.saves = (studio.saves || 0) + 1; },
    }},
    state:{engine:"novelai"}, crypto:{randomUUID:() => "id"}, escape:String,
    $:() => ({click() {}}), document:{querySelector:() => ({options:[{value:"karras"}, {value:"k_euler_ancestral"}]})},
    open:async (_, {route}) => { routes.push(route.engine); return true; },
    message:text => messages.push(text), notice:text => messages.push(text),
  };
  vm.createContext(context);
  vm.runInContext(snippet("workbench.js", "  async function applyPromptFields(", "  async function repair("), context);
  vm.runInContext(snippet("library.js", "  function recipeParameters(", "  function inspect("), context);
  context.window.SodaWorkbench = context;
  const send = (item, choices) => context.sendRecipe(item, {disabled:false}, choices && {
    querySelector:selector => ({checked:choices.some(key => selector === '[data-nai-sync="' + key + '"]')}),
  });
  return {context, studio, recipe:project.studio, routes, messages, send};
}

const white = {
  source_id:"nai-whiteboard", content:"clean style", negative_content:"custom UC",
  metadata:{raw_prompt:"placeholder, clean style, solo", is_low_step_style:true, steps:22, scale:5.5,
    sampler:"k_euler_ancestral", noise_schedule:"karras", cfg_rescale:0},
};

test("whiteboard card appends clean text once and keeps UC, quality, mode and sampling", async () => {
  const {recipe, messages, send, routes, context} = workspace();
  const before = structuredClone(recipe);
  const html = context.recipeControls(white);
  assert.match(html, /低步数.*22/);
  assert.match(html, /质量词和 UC/);
  assert.doesNotMatch(html, / checked/);
  await send(white);
  await send(white, []);
  assert.deepEqual(routes, ["novelai", "novelai"]);
  assert.match(messages[0], /低步数 22/);
  assert.deepEqual(structuredClone(recipe), {...before, body:"scene,\nclean style", locked_values:{negative:"locked UC"}});
});

test("opt-in fields replace only their settings, including zero rescale and custom UC", async () => {
  const {recipe, send} = workspace();
  await send(white, ["steps", "cfg", "cfg_rescale"]);
  assert.deepEqual([recipe.steps, recipe.cfg, recipe.cfg_rescale], [22, 5.5, 0]);
  assert.deepEqual([recipe.negative, recipe.nai_uc, recipe.sampler], ["old UC", "heavy", "k_euler"]);
  await send(white, ["negative", "sampler", "noise_schedule"]);
  assert.deepEqual([recipe.negative, recipe.nai_uc, recipe.nai_uc_text], ["custom UC", "none", ""]);
  assert.deepEqual([recipe.sampler, recipe.noise_schedule], ["k_euler_ancestral", "karras"]);
  assert.equal(recipe.locked_values.negative, undefined);
  assert.equal(recipe.nai_quality, "light");
});

test("unsupported sample values cannot overwrite the draft", async () => {
  const {recipe, send, context} = workspace();
  const unsupported = {...white, metadata:{steps:220, sampler:"custom", noise_schedule:"unknown", scale:99}};
  assert.match(context.recipeControls(unsupported), /disabled/);
  await send(unsupported, ["steps","sampler","cfg","noise_schedule"]);
  assert.deepEqual([recipe.steps,recipe.sampler,recipe.cfg,recipe.noise_schedule],[32,"k_euler",4,"native"]);
});

test("Korean character-only recipes respect slot numbers, including missing and disabled roles", async () => {
  const first = {prompt:"red", x:.2, enabled:false, negative:"keep"};
  const {recipe, send, context} = workspace({characters:[first]});
  const role = {source_id:"nai-korean", content:"fallback", metadata:{
    artist_string:"", character_artist_strings:[{slot:4, artist_string:"line"}, {slot:1, artist_string:"ink"}],
    steps:18, is_low_step_style:true,
  }};
  assert.match(context.recipeBadge(role), /样图.*低步数/);
  await send(role);
  assert.equal(recipe.body, "scene");
  assert.deepEqual({...recipe.characters[0]}, {...first, prompt:"red,\nink"});
  assert.deepEqual(Array.from(recipe.characters, c => c.enabled), [false,false,false,true]);
  assert.equal(recipe.characters[3].prompt, "line");
});

test("draft conflict and excess length stop application before changing the editor", async () => {
  const {studio, recipe, messages, send} = workspace();
  studio.pendingDraft = {owned:false};
  await send(white);
  assert.match(messages[0], /草稿/);
  studio.pendingDraft = null;
  await send({...white, content:"z".repeat(32000)}, ["negative"]);
  assert.match(messages.at(-1), /32000/);
  assert.equal(studio.saves, undefined);
  assert.deepEqual([recipe.body,recipe.negative], ["scene","old UC"]);
});
