(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const escape = value => String(value ?? "").replace(/[&<>"']/g, character =>
    ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"})[character]);
  const targets = {moss:"MOSS", anima:"Anima", krea2:"Krea 2", h3:"MiniMax H3 Image"};
  const stepLabels = {references:"參考素材", generate:"生圖", review:"挑圖", caption:"打標", export:"匯出"};
  const roles = {identity:"角色外觀", outfit:"服裝", style:"畫風", pose:"姿勢", depth:"深度", composition:"構圖", mask:"遮罩"};
  const wildcardV2Active = recipe => recipe?.backend === "comfyui" && recipe.text_mode === "wildcard" && Boolean(recipe.wildcard_v2?.enabled);
  const v2SamplingFields = new Set(["width", "height", "steps", "cfg", "negative"]);
  const v2NoneMode = ["none", "省略"];
  const v2RandomModes = [["random", "隨機"], ["fixed", "固定"], v2NoneMode];
  const v2Slots = [
    ["layout", "構圖版式", v2RandomModes],
    ["style", "畫風", [["preset", "預設"], ["fixed", "固定"], ["wildcard", "詞庫", "從詞庫隨機抽取"], v2NoneMode]],
    ["character", "角色", v2RandomModes],
    ["outfit", "服裝", v2RandomModes],
    ["action", "動作", v2RandomModes],
    ["scene_light", "場景與光影", v2RandomModes],
    ["lighting", "光線", v2RandomModes],
  ];
  const v2TestLightingSlot = [["test_lighting", "光線", [v2NoneMode, ...v2RandomModes.slice(0, 2)]]];
  const v2BundledSlots = new Set(["style", "character", "lighting"]);
  const v2PairedPoolLists = {layout:"studioWildcardV2LayoutPools", scene_light:"studioWildcardV2SceneLightPools"};
  const v2TestLightActive = settings => settings.layout === "independent" && ["random", "fixed"].includes(settings.test_lighting_mode);
  const v2TagGroups = [["style", "畫風"], ["line", "線條"], ["clothing", "服裝"]];
  const state = {bootstrap:null, project:null, images:[], jobs:[], generationJobIds:[], preview:null, lastDraw:null, selectedImage:"", captionSelection:new Set(),
    v2Editor:"", v2CharacterEditing:false, v2PoolsRequest:null, v2PoolData:null,
    sodaFamilies:null, sodaPoolsRequest:null, sodaPoolsFailed:false, sodaPendingFamily:null,
    step:"generate", saving:null, dirty:false, saveTimer:null, uploadBusy:false,
    providerFormRun:0, providerDiscoveryRun:0, providerDiscoveryController:null, deletingProviderId:"", graphSelection:"", graphZoom:100,
    graphFilter:"all", graphMinConfidence:0, graphKinds:{entity:true,group:true,relation:true,image:true}, graphDrawMode:false, graphCaptionMode:"detail",
    graphIncludeUnscored:true, graphObjectSearch:""};
  const draftKey = id => "soda-studio-draft-" + id;
  // A duplicated tab can inherit sessionStorage. Give a new document its own backup
  // slot, while a refresh keeps the slot for that tab's outstanding edits.
  const editorKey = "soda-studio-draft-editor";
  const navigationType = globalThis.performance?.getEntriesByType("navigation")[0]?.type;
  const newEditorId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16).padStart(8, "0")).join("");
  const editorId = (navigationType === "reload" && tabDraft(editorKey)) || newEditorId();
  try { sessionStorage.setItem(editorKey, editorId); } catch { /* Use the in-memory editor ID. */ }
  const previewKey = id => "soda-studio-preview-" + id;
  const captionKey = id => "soda-studio-caption-" + state.project.project_id + "-" + id;
  const captionSaves = new Map();

  async function api(path, options = {}) {
    const headers = {...options.headers};
    if (options.body && !(options.body instanceof File) && typeof options.body !== "string") {
      options.body = JSON.stringify(options.body);
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch("/api/studio" + path, {...options, headers});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(typeof data.detail === "string" ? data.detail : `請求失敗 ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function notice(message, error = false, selector = "#studioStatus") {
    const element = $(selector);
    element.textContent = message;
    element.dataset.error = String(error);
  }

  async function action(button, callback) {
    if (button.disabled) return;
    button.disabled = true;
    try { await callback(); }
    catch (error) { notice(error.message, true, button.closest("#studioSettingsPage") ? "#studioSettingsStatus" : button.closest("#studioProjectsPage") ? "#studioHomeStatus" : "#studioStatus"); }
    finally { button.disabled = false; }
  }

  /* @include studio/drafts.js */

  /* @include studio/projects.js */

  /* @include studio/wildcards.js */

  /* @include studio/workflow.js */

  /* @include studio/review.js */

  /* @include studio/jobs.js */

  /* @include studio/generation.js */

  /* @include studio/graph.js */

  /* @include studio/captions.js */

  /* @include studio/settings.js */

  /* @include studio/events_project.js */
  /* @include studio/events_editor.js */
  /* @include studio/events_actions.js */
  /* @include studio/events_imports.js */
  /* @include studio/events_settings.js */
  /* @include studio/events_loras.js */

  document.addEventListener("DOMContentLoaded", () => {
    bindProjectEvents();
    bindEditorEvents();
    bindWildcardEvents();
    bindJobEvents();
    bindActionEvents();
    bindImportEvents();
    bindProviderEvents();
    bindToolEvents();
    bindDraftEvents();
    bindLoraEvents();
    startJobPolling();
  });

  /* @include studio/loras.js */

  /* @include studio/materials.js */
})();
