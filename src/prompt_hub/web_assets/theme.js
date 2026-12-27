(() => {
  "use strict";
  const key = "soda-prompt-hub-theme-v1";
  const fontKey = "soda-prompt-hub-font-v1";
  const sizeKey = "soda-prompt-hub-font-size-v1";
  const choices = new Set(["dark", "light", "system"]);
  const fontAliases = {claude: "editorial", "claude-serif": "serif"};
  const fontChoices = new Set(["editorial", "serif", "modern", "system"]);
  const sizeChoices = new Set(["compact", "standard", "large", "xlarge", "xxlarge"]);
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  let preference = "dark";
  let fontPreference = "editorial";
  let sizePreference = "standard";
  try {
    const saved = localStorage.getItem(key);
    if (choices.has(saved)) preference = saved;
    const rawFont = localStorage.getItem(fontKey);
    const normalizedFont = fontAliases[rawFont] || rawFont;
    if (fontChoices.has(normalizedFont)) fontPreference = normalizedFont;
    const savedSize = localStorage.getItem(sizeKey);
    if (sizeChoices.has(savedSize)) sizePreference = savedSize;
  } catch { }

  function apply(value, persist = true) {
    preference = choices.has(value) ? value : "dark";
    document.documentElement.dataset.theme = preference === "system"
      ? (system.matches ? "dark" : "light") : preference;
    document.documentElement.dataset.themePreference = preference;
    if (persist) {
      try { localStorage.setItem(key, preference); } catch { }
    }
    document.querySelectorAll("[data-theme-select]").forEach(select => {
      select.value = preference;
    });
  }

  function applyFont(value, persist = true) {
    const normalized = fontAliases[value] || value;
    fontPreference = fontChoices.has(normalized) ? normalized : "editorial";
    document.documentElement.dataset.fontStyle = fontPreference;
    if (persist) {
      try { localStorage.setItem(fontKey, fontPreference); } catch { }
    }
    document.querySelectorAll("[data-font-select]").forEach(select => {
      if (typeof select.hasAttribute === "function" && select.hasAttribute("data-font-select")) {
        select.value = fontPreference;
      }
    });
  }

  function applySize(value, persist = true) {
    sizePreference = sizeChoices.has(value) ? value : "standard";
    document.documentElement.dataset.fontSize = sizePreference;
    if (persist) {
      try { localStorage.setItem(sizeKey, sizePreference); } catch { }
    }
    document.querySelectorAll("[data-font-size-select]").forEach(select => {
      if (typeof select.hasAttribute === "function" && select.hasAttribute("data-font-size-select")) {
        select.value = sizePreference;
      }
    });
  }

  apply(preference, false);
  applyFont(fontPreference, false);
  applySize(sizePreference, false);
  document.addEventListener("DOMContentLoaded", () => {
    apply(preference, false);
    applyFont(fontPreference, false);
    applySize(sizePreference, false);
  }, {once:true});
  document.addEventListener("change", event => {
    if (event.target.matches("[data-theme-select]")) apply(event.target.value);
    else if (event.target.matches("[data-font-select]")) applyFont(event.target.value);
    else if (event.target.matches("[data-font-size-select]")) applySize(event.target.value);
  });
  system.addEventListener("change", () => {
    if (preference === "system") apply(preference, false);
  });
  window.addEventListener("storage", event => {
    if (event.key === key) apply(event.newValue || "dark", false);
    if (event.key === fontKey) applyFont(event.newValue || "editorial", false);
    if (event.key === sizeKey) applySize(event.newValue || "standard", false);
  });
})();
