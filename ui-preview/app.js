// UI preview only. Nothing here talks to TikTok or OBS yet.

// ---------- Screen navigation ----------
const screens = document.querySelectorAll(".screen");
const navItems = document.querySelectorAll(".nav-item");

function showScreen(id, updateHash = true) {
  const target = document.getElementById("screen-" + id) ? id : "home";
  screens.forEach(s => s.classList.toggle("active", s.id === "screen-" + target));
  navItems.forEach(n => n.classList.toggle("active", n.dataset.screen === target));
  if (updateHash) location.hash = target;
  if (target === "events") setTimeout(renderEventConsole, 0);
  if (target === "overlays") setTimeout(() => {
    canvas.querySelectorAll(".widget").forEach(scaleWidget);
    const current = selected && document.contains(selected) ? selected : canvas.querySelector(".widget");
    selectWidget(current);
  }, 0);
  if (target === "settings") setTimeout(() => window.refreshHypeUpdater?.(), 0);
  setTimeout(syncConsoleSubscription, 0);
}

const FEATURE_DEFS = [
  { id: "alerts", name: "Alerts & rules", desc: "Rule-driven popups and the Show alert action.", icon: "#i-bell", group: "Core" },
  { id: "sounds", name: "Sound effects", desc: "Sound library and Play sound actions.", icon: "#i-volume", group: "Core" },
  { id: "tts", name: "Text to speech", desc: "Engine TTS, voices, per-action output and GoXLR routing.", icon: "#i-mic", group: "Core" },
  { id: "localVoices", name: "Local voices", desc: "Download and use Piper or Kokoro voice packs.", icon: "#i-zap", group: "Core" },
  { id: "welcomes", name: "Welcomes", desc: "Greet new, returning and following viewers.", icon: "#i-users", group: "Viewers" },
  { id: "points", name: "Points & levels", desc: "Viewer points, levels and leaderboards.", icon: "#i-chart", group: "Viewers" },
  { id: "giftJar", name: "Gift jar", desc: "Gift jar overlay and preview.", icon: "#i-gift", group: "Overlays" },
  { id: "likeCounter", name: "Like counter", desc: "Like counter overlay and preview.", icon: "#i-heart", group: "Overlays" },
  { id: "webcamBorders", name: "Webcam borders", desc: "Webcam border overlays.", icon: "#i-eye", group: "Overlays" },
  { id: "eventReplay", name: "Event replay", desc: "Replay the last minute from the Events console.", icon: "#i-activity", group: "Events" }
];
let featureFlags = {};
FEATURE_DEFS.forEach(def => { featureFlags[def.id] = true; });

function actionFeatureEnabled(type) {
  if (type === "alert") return featureFlags.alerts !== false;
  if (type === "sound") return featureFlags.sounds !== false;
  if (type === "tts") return featureFlags.tts !== false;
  return true;
}

navItems.forEach(item =>
  item.addEventListener("click", event => {
    event.preventDefault();
    showScreen(item.dataset.screen);
  })
);
window.addEventListener("hashchange", () => showScreen(location.hash.slice(1), false));

// ---------- Feature switches ----------
function featureEnabled(id) {
  return featureFlags[id] !== false;
}

function renderFeatureCards() {
  const grid = document.getElementById("feature-grid");
  if (!grid) return;
  grid.innerHTML = "";
  const groups = [...new Set(FEATURE_DEFS.map(def => def.group))];
  groups.forEach(group => {
    const heading = document.createElement("div");
    heading.className = "feature-group";
    heading.style.gridColumn = "1 / -1";
    heading.innerHTML = '<span class="eyebrow"></span>';
    heading.querySelector(".eyebrow").textContent = group;
    grid.appendChild(heading);

    FEATURE_DEFS.filter(def => def.group === group).forEach(def => {
      const card = document.createElement("div");
      card.className = "feature-card" + (featureEnabled(def.id) ? "" : " is-off");
      card.dataset.featureCard = def.id;

      const icon = document.createElement("span");
      icon.className = "feature-ico";
      icon.innerHTML = '<svg class="icon"><use href="' + def.icon + '"/></svg>';

      const copy = document.createElement("div");
      copy.className = "feature-copy";
      const name = document.createElement("b");
      name.textContent = def.name;
      const desc = document.createElement("small");
      desc.textContent = def.desc;
      const state = document.createElement("span");
      state.className = "feature-state";
      state.textContent = featureEnabled(def.id) ? "On" : "Off";
      copy.append(name, desc, state);

      const toggle = document.createElement("label");
      toggle.className = "toggle";
      toggle.title = (featureEnabled(def.id) ? "Turn off " : "Turn on ") + def.name;
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = featureEnabled(def.id);
      input.setAttribute("aria-label", def.name);
      input.addEventListener("change", () => setFeature(def.id, input.checked));
      const track = document.createElement("i");
      toggle.append(input, track);

      card.append(icon, copy, toggle);
      grid.appendChild(card);
    });
  });
}

function applyFeatureFlags() {
  document.querySelectorAll("[data-feature]").forEach(element => {
    element.hidden = !featureEnabled(element.dataset.feature);
  });

  const ttsCard = document.getElementById("goxlr-status")?.closest(".card");
  if (ttsCard) ttsCard.classList.toggle("feature-off-card", !featureEnabled("tts"));
  const localCard = document.getElementById("local-voices-card");
  if (localCard) localCard.classList.toggle("feature-off-card", !featureEnabled("tts") || !featureEnabled("localVoices"));

  ["goxlr-tts", "goxlr-voice", "goxlr-tts-test"].forEach(id => {
    const element = document.getElementById(id);
    if (element) element.disabled = !featureEnabled("tts");
  });

  const replay = document.getElementById("events-replay");
  if (replay) replay.disabled = !featureEnabled("eventReplay");

  if (typeof buildActionMenu === "function") buildActionMenu();
  document.querySelectorAll("#action-list .action-card").forEach(card => {
    const off = !actionFeatureEnabled(card.dataset.action);
    card.classList.toggle("feature-off", off);
    const toggle = card.querySelector(".action-enabled");
    if (toggle) toggle.disabled = off;
  });

  if (typeof syncAudioSelects === "function" && audioDevices.length) syncAudioSelects();
  if (typeof applyAudioSettings === "function") applyAudioSettings();
  if (typeof fillAlertVoice === "function") fillAlertVoice();

  const summary = document.getElementById("features-summary");
  if (summary) {
    const off = FEATURE_DEFS.filter(def => !featureEnabled(def.id)).length;
    summary.textContent = off ? off + " off" : "All features on";
    summary.classList.toggle("off", off > 0);
  }
}

async function saveFeatures() {
  try { localStorage.setItem("hype-features-v1", JSON.stringify(featureFlags)); } catch (error) { /* ignore */ }
  try {
    const response = await fetch("/api/features", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(featureFlags)
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
  } catch (error) {
    toast("Saved locally; the engine is offline");
  }
}

function setFeature(id, enabled) {
  featureFlags[id] = enabled;
  renderFeatureCards();
  applyFeatureFlags();
  saveFeatures();
}

async function loadFeatures() {
  try {
    const response = await fetch("/api/features", { cache: "no-store" });
    if (response.ok) {
      const data = await response.json();
      if (data && data.features) {
        FEATURE_DEFS.forEach(def => {
          featureFlags[def.id] = data.features[def.id] !== false;
        });
      }
    } else {
      throw new Error("HTTP " + response.status);
    }
  } catch (error) {
    try {
      const saved = JSON.parse(localStorage.getItem("hype-features-v1") || "null");
      if (saved) FEATURE_DEFS.forEach(def => { featureFlags[def.id] = saved[def.id] !== false; });
    } catch (storageError) { /* ignore */ }
  }
  renderFeatureCards();
  applyFeatureFlags();
}

// ---------- Theme ----------
const themeToggle = document.getElementById("theme-toggle");

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeToggle.textContent = theme === "dark" ? "Light theme" : "Dark theme";
}

let savedTheme = null;
try { savedTheme = localStorage.getItem("preview-theme"); } catch (e) { /* storage can be blocked */ }
const params = new URLSearchParams(location.search);
applyTheme(params.get("theme") || savedTheme || "dark");

themeToggle.addEventListener("click", event => {
  event.preventDefault();
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  try { localStorage.setItem("preview-theme", next); } catch (e) { /* ignore */ }
});

// ---------- Small helpers ----------
let toastTimer;

function toast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2000);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* fall through */ }
  const area = document.createElement("textarea");
  area.value = text;
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (e) { /* ignore */ }
  area.remove();
  return ok;
}

const timeNow = () =>
  new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });

// Any button without its own behavior explains that it is a preview.
// Buttons with real behavior call event.preventDefault() first.
document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (button && !event.defaultPrevented) toast("Preview only: this will work in the real app.");
});

// ---------- Copy buttons ----------
document.querySelectorAll("[data-copy]").forEach(btn =>
  btn.addEventListener("click", async event => {
    event.preventDefault();
    const ok = await copyText(document.querySelector(btn.dataset.copy).value);
    toast(ok ? "Copied" : "Could not copy in this browser");
  })
);

// ---------- Live activity on the home screen ----------
const activity = document.getElementById("activity");
const lastEventEl = document.getElementById("last-event");
const countEl = document.getElementById("event-count");
let lastEventAt = Date.now() - 3000;
let eventCount = 1204;

const ICONS = {
  gift: ["gift", "i-gift"],
  follow: ["follow", "i-users"],
  like: ["like", "i-heart"],
  share: ["share", "i-share"],
  voice: ["voice", "i-volume"],
  return: ["return", "i-heart"]
};

function iconForTag(tag) {
  if (tag.startsWith("Gift") || tag.startsWith("Big")) return ICONS.gift;
  if (tag.startsWith("Follow")) return ICONS.follow;
  if (tag.startsWith("Like")) return ICONS.like;
  if (tag.startsWith("Share")) return ICONS.share;
  if (tag.startsWith("Read")) return ICONS.voice;
  if (tag.startsWith("Welcome")) return ICONS.return;
  return ["", "i-zap"];
}

function addActivity(text, tag) {
  const row = document.createElement("div");
  row.className = "activity-row";

  const time = document.createElement("span");
  time.className = "time";
  time.textContent = timeNow();

  const [iconClass, symbol] = iconForTag(tag);
  const icon = document.createElement("span");
  icon.className = "ev-icon " + iconClass;
  icon.innerHTML = '<svg class="icon"><use href="#' + symbol + '"/></svg>';

  const what = document.createElement("span");
  what.textContent = text;

  const label = document.createElement("span");
  label.className = "tag";
  label.textContent = tag;

  row.append(time, icon, what, label);
  activity.prepend(row);
  while (activity.children.length > 8) activity.lastElementChild.remove();

  lastEventAt = Date.now();
  eventCount += 1;
  countEl.textContent = eventCount.toLocaleString("en-US");
}

setInterval(() => {
  const seconds = Math.round((Date.now() - lastEventAt) / 1000);
  lastEventEl.textContent = seconds < 2 ? "Just now" : seconds + " s ago";
}, 1000);

const tests = {
  gift: ["Test: Rose x1 from you", "Gift alert"],
  follow: ["Test: a viewer followed", "Follow alert"],
  like: ["Test: 10 likes", "Like goal +10"],
  chat: ["Test: sam wrote: hello", "Read aloud"]
};

document.querySelectorAll("[data-test]").forEach(btn =>
  btn.addEventListener("click", event => {
    event.preventDefault();
    const [text, tag] = tests[btn.dataset.test];
    addActivity(text, tag);
    toast("Sent to the overlay");
  })
);

const demoEvents = [
  ["Rose x1 from ana", "Gift alert"],
  ["Jules liked the stream x12", "Like goal +12"],
  ["zoe is back for the 5th stream", "Welcome back"],
  ["sam wrote: gg", "Read aloud"],
  ["Kofi sent a Lion", "Big gift alert"],
  ["A new viewer followed", "Follow alert"]
];
const demoToggle = document.getElementById("demo-events");

setInterval(() => {
  if (!demoToggle.checked) return;
  if (!document.getElementById("screen-home").classList.contains("active")) return;
  const [text, tag] = demoEvents[Math.floor(Math.random() * demoEvents.length)];
  addActivity(text, tag);
}, 6500);

// ---------- Tabs ----------
document.querySelectorAll("[data-tabs]").forEach(group => {
  const scope = group.closest(".screen");
  group.querySelectorAll("[role=tab]").forEach(tab =>
    tab.addEventListener("click", event => {
      event.preventDefault();
      group.querySelectorAll("[role=tab]").forEach(t => t.classList.toggle("active", t === tab));
      scope.querySelectorAll("[data-panel]").forEach(p => { p.hidden = p.dataset.panel !== tab.dataset.tab; });
    })
  );
});

// ---------- Alerts ----------
const alertRules = document.getElementById("alert-rules");
const ruleListEl = document.getElementById("rule-list");
const alertEditor = document.getElementById("rule-editor");
const alertTitle = document.getElementById("alert-title");
const alertSub = document.getElementById("alert-sub");
const ruleEvent = document.getElementById("rule-event");
const triggerLabel = document.getElementById("trigger-label");
const alertIcon = document.getElementById("alert-icon");
const ruleSaveState = document.getElementById("rule-save-state");

const EVENT_META = {
  gift: { label: "a gift arrives", sub: "When a gift arrives", icon: "#i-gift" },
  follow: { label: "a viewer follows", sub: "When a viewer follows", icon: "#i-users" },
  like: { label: "the like goal is reached", sub: "When the like goal is reached", icon: "#i-heart" },
  chat: { label: "a chat message arrives", sub: "When a chat message arrives", icon: "#i-chat" },
  share: { label: "someone shares the LIVE", sub: "When someone shares the LIVE", icon: "#i-share" }
};

const ruleAction = (type, config) => ({ type, enabled: true, config });
const DEFAULT_RULES = [
  {
    id: "gift-alert",
    name: "Gift alert",
    enabled: true,
    event: "gift",
    trigger: { gift: "Any gift", value: "Any value" },
    filters: [
      { type: "from", value: "Everyone" },
      { type: "cooldown", value: "Once per viewer per minute" }
    ],
    actions: [
      ruleAction("alert", { layout: "Gift burst", duration: 4, useGiftArt: true }),
      ruleAction("sound", { name: "Card Fan 1", trim: 3, volume: 80 }),
      ruleAction("tts", { voice: "Use event default (Ryan)", template: "{user} sent {gift}!" }),
      ruleAction("wait", { seconds: 1 })
    ],
    playback: { queue: "Wait in line", priority: "Normal" }
  },
  {
    id: "follow-alert",
    name: "Follow alert",
    enabled: true,
    event: "follow",
    trigger: { who: "New followers", cooldown: "No cooldown" },
    filters: [{ type: "from", value: "Everyone" }],
    actions: [
      ruleAction("alert", { layout: "Gift burst", duration: 4, useGiftArt: true }),
      ruleAction("sound", { name: "Card Fan 1", trim: 3, volume: 80 }),
      ruleAction("tts", { voice: "Use event default (Ryan)", template: "Thanks for the follow, {user}!" })
    ],
    playback: { queue: "Wait in line", priority: "Normal" }
  },
  {
    id: "like-goal",
    name: "Like goal",
    enabled: true,
    event: "like",
    trigger: { goal: 50000 },
    filters: [],
    actions: [
      ruleAction("alert", { layout: "Minimal toast", duration: 4, useGiftArt: true }),
      ruleAction("sound", { name: "Card Fan 1", trim: 2, volume: 70 })
    ],
    playback: { queue: "Wait in line", priority: "Normal" }
  },
  {
    id: "big-gift",
    name: "Big gift",
    enabled: false,
    event: "gift",
    trigger: { gift: "Any gift", value: "At least 999 coins" },
    filters: [{ type: "cooldown", value: "No cooldown" }],
    actions: [
      ruleAction("alert", { layout: "Spotlight", duration: 5, useGiftArt: true }),
      ruleAction("sound", { name: "Card Fan 1", trim: 5, volume: 90 }),
      ruleAction("tts", { voice: "Use event default (Ryan)", template: "Huge gift from {user}!" })
    ],
    playback: { queue: "Interrupt what is playing", priority: "High" }
  }
];

let ruleSet = { version: 1, rules: [] };
let activeRuleId = null;
let hydrating = false;
let rulesDirty = false;
let saveTimer = null;

function editorValue(id) {
  const element = document.getElementById(id);
  return element ? element.value : "";
}

function activeRule() {
  return ruleSet.rules.find(rule => rule.id === activeRuleId) || null;
}

function setSaveState(kind, text) {
  if (!ruleSaveState) return;
  ruleSaveState.className = "save-state" + (kind === "saving" ? " saving" : kind === "error" ? " error" : "");
  ruleSaveState.textContent = text;
}

function scheduleSave() {
  rulesDirty = true;
  setSaveState("saving", "Saving…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeRules, 500);
}

async function writeRules() {
  if (!rulesDirty) return;
  rulesDirty = false;
  clearTimeout(saveTimer);
  const payload = JSON.stringify(ruleSet);
  try {
    const response = await fetch("/api/rules", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: payload
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    setSaveState("saved", "Saved");
  } catch (error) {
    try {
      localStorage.setItem("hype-rules-v1", payload);
      setSaveState("saved", "Saved locally");
    } catch (storageError) {
      rulesDirty = true;
      setSaveState("error", "Not saved");
    }
  }
}

async function flushRules() {
  rulesDirty = true;
  clearTimeout(saveTimer);
  await writeRules();
}

function iconForEvent(event) {
  return (EVENT_META[event] || EVENT_META.gift).icon;
}

function ruleSubtitle(rule) {
  const trigger = rule.trigger || {};
  if (rule.event === "like") {
    const step = Number(trigger.goal) || 50000;
    return "Every " + step.toLocaleString("en-US") + " likes";
  }
  if (rule.event === "gift") {
    const gift = trigger.gift && trigger.gift !== "Any gift" ? trigger.gift : "a gift";
    const value = trigger.value && trigger.value !== "Any value" ? String(trigger.value).toLowerCase() : "";
    if (value) return "When " + gift + " is " + value;
    return gift === "a gift" ? "When a gift arrives" : "When " + gift + " is given";
  }
  if (rule.event === "chat" && trigger.contains) {
    return 'When chat contains "' + trigger.contains + '"';
  }
  return (EVENT_META[rule.event] || EVENT_META.gift).sub;
}

function renderRuleList() {
  if (!ruleListEl) return;
  ruleListEl.innerHTML = "";
  ruleSet.rules.forEach(rule => {
    const meta = EVENT_META[rule.event] || EVENT_META.gift;
    const sub = ruleSubtitle(rule);
    const item = document.createElement("div");
    item.className = "list-item alert-item" + (rule.id === activeRuleId ? " selected" : "");
    item.dataset.id = rule.id;
    item.dataset.alert = rule.name;
    item.dataset.sub = sub;
    item.dataset.trigger = rule.event;
    item.innerHTML = '<div class="list-item-head"><div class="row" style="gap:10px;flex-wrap:nowrap"><span class="chip-icon"><svg class="icon icon-sm"><use href="' + meta.icon + '"/></svg></span><div><div class="item-title"></div><div class="item-sub"></div></div></div><label class="toggle"><input type="checkbox" ' + (rule.enabled ? "checked" : "") + '><i></i></label></div>';
    item.querySelector(".item-title").textContent = rule.name;
    item.querySelector(".item-sub").textContent = sub;
    ruleListEl.appendChild(item);
  });
}

function updateRuleRow() {
  const rule = activeRule();
  if (!rule || !ruleListEl) return;
  const meta = EVENT_META[rule.event] || EVENT_META.gift;
  const sub = ruleSubtitle(rule);
  const item = ruleListEl.querySelector('.alert-item[data-id="' + rule.id + '"]');
  if (!item) return;
  item.dataset.alert = rule.name;
  item.dataset.sub = sub;
  item.dataset.trigger = rule.event;
  item.querySelector(".item-title").textContent = rule.name;
  item.querySelector(".item-sub").textContent = sub;
  const use = item.querySelector(".chip-icon use");
  if (use) use.setAttribute("href", meta.icon);
  const toggle = item.querySelector(".toggle input");
  if (toggle) toggle.checked = rule.enabled;
}

function syncTriggerUI() {
  const meta = EVENT_META[ruleEvent.value] || EVENT_META.gift;
  triggerLabel.textContent = meta.label;
  alertSub.textContent = meta.sub;
  alertIcon.setAttribute("href", meta.icon);
  document.querySelectorAll(".trigger-fields").forEach(field => {
    field.hidden = field.dataset.event !== ruleEvent.value;
  });
}

// ---------- Gift catalog and picker ----------
const giftPicker = document.getElementById("gift-picker");
const giftPickerName = document.getElementById("gift-picker-name");
const giftPickerMeta = document.getElementById("gift-picker-meta");
const giftPop = document.getElementById("gift-pop");
const giftSearch = document.getElementById("gift-search");
const giftList = document.getElementById("gift-list");
const giftNameInput = document.getElementById("trigger-gift");
const giftIdInput = document.getElementById("trigger-gift-id");

let giftCatalog = [
  { id: 0, name: "Any gift", coins: 0, image: "" },
  { id: 5655, name: "Rose", coins: 1, image: "" },
  { id: 5269, name: "TikTok", coins: 1, image: "" },
  { id: 7985, name: "Lion's Mane", coins: 500, image: "" },
  { id: 12872, name: "Lion", coins: 29999, image: "" },
  { id: 14219, name: "TikTok Universe", coins: 44999, image: "" }
];
let giftFiltered = [];
let giftHighlight = 0;

function applyGiftIcon(node, gift) {
  if (!node) return;
  const fallback = '<svg class="icon icon-sm"><use href="#i-gift"/></svg>';
  if (!gift || !gift.image) {
    node.innerHTML = fallback;
    return;
  }
  node.innerHTML = "";
  const image = document.createElement("img");
  image.alt = "";
  image.loading = "lazy";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.src = gift.image;
  image.addEventListener("error", () => { node.innerHTML = fallback; }, { once: true });
  node.appendChild(image);
}

function selectedGift() {
  const id = Number(giftIdInput.value) || 0;
  const name = giftNameInput.value || "Any gift";
  return giftCatalog.find(gift => gift.id === id)
    || giftCatalog.find(gift => gift.name === name)
    || { id, name, coins: 0, image: "" };
}

function syncGiftPicker() {
  if (!giftPickerName) return;
  const gift = selectedGift();
  giftPickerName.textContent = gift.name;
  giftPickerMeta.textContent = gift.id === 0
    ? "Every gift"
    : gift.coins.toLocaleString("en-US") + " coins · #" + gift.id;
  applyGiftIcon(giftPicker.querySelector(".gift-picker-icon"), gift);
}

function renderGiftList() {
  if (!giftList) return;
  const query = giftSearch.value.trim().toLowerCase();
  giftFiltered = query
    ? giftCatalog.filter(gift => gift.name.toLowerCase().includes(query) || String(gift.id).includes(query))
    : giftCatalog.slice();
  if (!giftFiltered.length) {
    giftList.innerHTML = '<div class="gift-empty">No gifts match that search.</div>';
    return;
  }
  giftHighlight = Math.max(0, Math.min(giftHighlight, giftFiltered.length - 1));
  giftList.innerHTML = giftFiltered.map((gift, index) => {
    const selected = gift.id === (Number(giftIdInput.value) || 0) && gift.name === giftNameInput.value;
    const meta = gift.id === 0 ? "Every gift" : "#" + gift.id;
    return '<button type="button" class="gift-option' + (selected ? " selected" : "") + (index === giftHighlight ? " highlight" : "") + '" data-gift-index="' + index + '">'
      + '<span class="go-icon"><svg class="icon icon-sm"><use href="#i-gift"/></svg></span>'
      + '<span class="go-copy"><span class="go-name"></span><span class="go-id">' + meta + '</span></span>'
      + '<span class="go-coins">' + (gift.id === 0 ? "All" : gift.coins.toLocaleString("en-US")) + '</span>'
      + '</button>';
  }).join("");
  giftList.querySelectorAll(".gift-option").forEach(button => {
    const gift = giftFiltered[Number(button.dataset.giftIndex)];
    button.querySelector(".go-name").textContent = gift.name;
    applyGiftIcon(button.querySelector(".go-icon"), gift);
    button.addEventListener("click", () => chooseGift(gift));
  });
}

function openGiftPop() {
  if (!giftPop) return;
  giftHighlight = 0;
  giftSearch.value = "";
  giftPop.hidden = false;
  giftPicker.setAttribute("aria-expanded", "true");
  renderGiftList();
  giftSearch.focus();
}

function closeGiftPop() {
  if (!giftPop) return;
  giftPop.hidden = true;
  giftPicker.setAttribute("aria-expanded", "false");
}

function chooseGift(gift) {
  giftNameInput.value = gift.name;
  giftIdInput.value = String(gift.id);
  syncGiftPicker();
  closeGiftPop();
  markEditorChanged();
}

if (giftPicker) {
  giftPicker.addEventListener("click", event => {
    event.preventDefault();
    if (giftPop.hidden) openGiftPop();
    else closeGiftPop();
  });
  giftSearch.addEventListener("input", () => {
    giftHighlight = 0;
    renderGiftList();
  });
  giftSearch.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeGiftPop();
      giftPicker.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      giftHighlight = Math.max(0, Math.min(giftFiltered.length - 1, giftHighlight + (event.key === "ArrowDown" ? 1 : -1)));
      renderGiftList();
      const active = giftList.querySelector(".gift-option.highlight");
      if (active) active.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      chooseGift(giftFiltered[giftHighlight] || giftFiltered[0]);
    }
  });
  document.addEventListener("click", event => {
    if (!giftPop.hidden && !event.target.closest(".gift-field")) closeGiftPop();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !giftPop.hidden) closeGiftPop();
  });
  fetch("data/gifts.json", { cache: "no-store" })
    .then(response => response.ok ? response.json() : null)
    .then(list => {
      if (!Array.isArray(list) || !list.length) return;
      giftCatalog = [{ id: 0, name: "Any gift", coins: 0, image: "" }].concat(
        list.map(gift => ({
          id: Number(gift.id) || 0,
          name: String(gift.name || ""),
          coins: Number(gift.coins) || 0,
          image: String(gift.image || "")
        }))
          .filter(gift => gift.id && gift.name)
          .sort((a, b) => a.coins - b.coins || a.name.localeCompare(b.name))
      );
      syncGiftPicker();
      if (!giftPop.hidden) renderGiftList();
    })
    .catch(() => {});
  syncGiftPicker();
}

function captureAction(type) {
  if (type === "alert") {
    return {
      layout: editorValue("alert-layout") || "Gift burst",
      duration: parseInt(editorValue("alert-duration"), 10) || 4,
      useGiftArt: useGiftArt.checked,
      image: !useGiftArt.checked && customImage ? customImage.url : ""
    };
  }
  if (type === "sound") {
    return {
      name: selectedSound ? selectedSound.name : "Card Fan 1",
      file: selectedSound && selectedSound.file ? selectedSound.file : "",
      trim: TRIM,
      volume: Math.round(VOLUME * 100)
    };
  }
  if (type === "tts") {
    return {
      voice: editorValue("alert-voice"),
      fader: editorValue("tts-fader") || "settings",
      template: editorValue("tts-template")
    };
  }
  if (type === "wait") {
    return { seconds: Number(editorValue("wait-seconds")) || 0 };
  }
  return {};
}

function captureEditor() {
  const rule = activeRule();
  if (!rule) return;
  rule.name = alertTitle.value.trim() || "Untitled rule";
  rule.enabled = document.getElementById("rule-enabled").checked;
  rule.event = ruleEvent.value;
  rule.trigger = (() => {
    switch (rule.event) {
      case "gift":
        return {
          gift: editorValue("trigger-gift"),
          giftId: Number(editorValue("trigger-gift-id")) || 0,
          value: editorValue("trigger-gift-value")
        };
      case "follow":
        return { who: editorValue("trigger-follow-who"), cooldown: editorValue("trigger-follow-cooldown") };
      case "like":
        return { goal: Number(editorValue("trigger-like-goal")) || 50000 };
      case "chat":
        return { contains: editorValue("trigger-chat-contains"), from: editorValue("trigger-chat-from") };
      default:
        return {};
    }
  })();
  rule.filters = [...filterList.querySelectorAll(".filter-row")].map(row => {
    const type = row.querySelector(".filter-type").value;
    const selects = [...row.querySelectorAll(".filter-control select")];
    if (type === "coins") {
      return {
        type,
        op: selects[0] ? selects[0].value : "at least",
        value: Number(row.querySelector(".filter-control input")?.value) || 1
      };
    }
    return { type, value: selects[0] ? selects[0].value : "" };
  });
  rule.actions = [...actionList.querySelectorAll(".action-card")].map(card => ({
    type: card.dataset.action,
    enabled: card.querySelector(".action-enabled").checked,
    config: captureAction(card.dataset.action)
  }));
  rule.playback = {
    queue: editorValue("playback-queue") || "Wait in line",
    priority: editorValue("playback-priority") || "Normal"
  };
}

function findSoundByName(name, file) {
  const sounds = allSounds();
  if (file) {
    const byFile = sounds.find(sound => sound.file === file || sound.url === file);
    if (byFile) return byFile;
  }
  return sounds.find(sound => sound.name === name) || null;
}

function soundFromConfig(config) {
  const found = findSoundByName(config.name, config.file);
  if (found) return found;
  if (config.name) {
    return {
      id: "missing-" + config.name,
      name: config.name,
      cat: "Your uploads",
      file: config.file || "",
      url: config.file || ""
    };
  }
  return SOUNDS[0] || null;
}

function applyActionConfig(type, config) {
  if (type === "alert") {
    const layout = document.getElementById("alert-layout");
    const duration = document.getElementById("alert-duration");
    if (layout) layout.value = config.layout || "Gift burst";
    if (duration) duration.value = (config.duration || 4) + " seconds";
    customImage = config.image ? { url: config.image, name: "Custom image" } : null;
    useGiftArt.checked = config.useGiftArt !== false && !config.image;
    if (customImage) {
      showCustomImage(customImage.url, customImage.name);
    } else {
      showGiftArt();
    }
    updateAlertSummary();
  }

  if (type === "sound") {
    selectedSound = soundFromConfig(config);
    if (selectedSound) soundBadge.textContent = selectedSound.name;
    TRIM = typeof config.trim === "number" ? config.trim : 3;
    VOLUME = typeof config.volume === "number" ? Math.max(0, Math.min(100, config.volume)) / 100 : 0.8;
    const trim = document.getElementById("sound-trim");
    const volume = document.getElementById("sound-volume");
    if (trim) trim.value = String(TRIM);
    if (volume) volume.value = String(Math.round(VOLUME * 100));
    updateSoundSummary();
  }

  if (type === "tts") {
    const voice = document.getElementById("alert-voice");
    if (voice) {
      if (config.voice) {
        const wanted = config.voice;
        if (![...voice.options].some(option => option.value === wanted)) {
          const pending = document.createElement("option");
          pending.value = wanted;
          pending.textContent = wanted;
          voice.appendChild(pending);
        }
        voice.value = wanted;
      } else {
        voice.selectedIndex = 0;
      }
      const summary = document.getElementById("sum-tts");
      if (summary) {
        const selected = voice.options[voice.selectedIndex];
        summary.textContent = selected && !selected.value.startsWith("Use event default")
          ? selected.textContent
          : "Event default voice";
      }
    }
    const template = document.getElementById("tts-template");
    if (template) template.value = config.template || "{user} sent {gift}!";
    const fader = document.getElementById("tts-fader");
    if (fader) {
      const wanted = config.fader || "settings";
      if (![...fader.options].some(option => option.value === wanted)) {
        const pending = document.createElement("option");
        pending.value = wanted;
        pending.textContent = wanted;
        fader.appendChild(pending);
      }
      fader.value = wanted;
    }
  }

  if (type === "wait") {
    const wait = document.getElementById("wait-seconds");
    if (wait) wait.value = String(config.seconds ?? 1);
    const summary = document.getElementById("sum-wait");
    if (summary) summary.textContent = Number(config.seconds ?? 1) === 1 ? "1 second" : (config.seconds ?? 1) + " seconds";
  }
}

function applyEditor(rule) {
  if (!rule) return;
  hydrating = true;
  customImage = null;
  alertTitle.value = rule.name;
  document.getElementById("rule-enabled").checked = rule.enabled !== false;
  ruleEvent.value = rule.event || "gift";
  syncTriggerUI();

  const trigger = rule.trigger || {};
  const setValue = (id, value) => {
    const element = document.getElementById(id);
    if (element && value !== undefined && value !== null) element.value = value;
  };
  setValue("trigger-gift", trigger.gift || "Any gift");
  setValue("trigger-gift-id", trigger.giftId ?? 0);
  setValue("trigger-gift-value", trigger.value || "Any value");
  setValue("trigger-follow-who", trigger.who || "New followers");
  setValue("trigger-follow-cooldown", trigger.cooldown || "No cooldown");
  setValue("trigger-like-goal", trigger.goal ?? 50000);
  setValue("trigger-chat-contains", trigger.contains || "");
  setValue("trigger-chat-from", trigger.from || "Everyone");

  filterList.innerHTML = "";
  (rule.filters || []).forEach(filter => addFilter(filter.type || "from", filter));

  const wanted = new Set((rule.actions || []).map(action => action.type));
  [...actionList.querySelectorAll(".action-card")].forEach(card => {
    if (!wanted.has(card.dataset.action)) actionStash.appendChild(card);
  });

  (rule.actions || []).forEach(action => {
    const card = restoreAction(action.type, false);
    if (!card) return;
    card.dataset.open = "false";
    const enabled = action.enabled !== false;
    const toggle = card.querySelector(".action-enabled");
    toggle.checked = enabled;
    card.classList.toggle("is-off", !enabled);
    applyActionConfig(action.type, action.config || {});
  });

  setValue("playback-queue", rule.playback?.queue || "Wait in line");
  setValue("playback-priority", rule.playback?.priority || "Normal");

  alertSub.textContent = ruleSubtitle(rule);
  syncGiftPicker();
  syncGoalPresets();
  renumberActions();
  buildActionMenu();
  hydrating = false;
}

function selectRuleById(id) {
  if (!id || id === activeRuleId) return;
  if (!hydrating && activeRuleId) captureEditor();
  const rule = ruleSet.rules.find(item => item.id === id);
  if (!rule) return;
  activeRuleId = id;
  renderRuleList();
  applyEditor(rule);
}

function markEditorChanged() {
  if (hydrating || !activeRuleId) return;
  captureEditor();
  updateRuleRow();
  alertSub.textContent = ruleSubtitle(activeRule());
  syncGoalPresets();
  updateAlertSummary();
  scheduleSave();
}

function syncGoalPresets() {
  const value = editorValue("trigger-like-goal");
  document.querySelectorAll(".goal-preset").forEach(button => {
    button.classList.toggle("active", button.dataset.goalStep === value);
  });
}

document.querySelectorAll(".goal-preset").forEach(button => {
  button.addEventListener("click", event => {
    event.preventDefault();
    const input = document.getElementById("trigger-like-goal");
    if (!input) return;
    input.value = button.dataset.goalStep;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    syncGoalPresets();
  });
});

ruleEvent.addEventListener("change", () => {
  syncTriggerUI();
  markEditorChanged();
});

alertRules.addEventListener("click", event => {
  if (event.target.closest(".toggle")) return;
  const item = event.target.closest(".alert-item");
  if (!item) return;
  selectRuleById(item.dataset.id);
});

alertRules.addEventListener("change", event => {
  if (!event.target.closest(".alert-item .toggle")) return;
  const item = event.target.closest(".alert-item");
  const rule = ruleSet.rules.find(entry => entry.id === item.dataset.id);
  if (!rule) return;
  rule.enabled = event.target.checked;
  if (rule.id === activeRuleId) document.getElementById("rule-enabled").checked = rule.enabled;
  scheduleSave();
});

alertEditor.addEventListener("input", markEditorChanged);
alertEditor.addEventListener("change", markEditorChanged);

document.getElementById("new-rule").addEventListener("click", event => {
  event.preventDefault();
  if (!hydrating && activeRuleId) captureEditor();
  const rule = {
    id: "rule-" + Date.now().toString(36),
    name: "Untitled rule",
    enabled: true,
    event: "chat",
    trigger: { contains: "", from: "Everyone" },
    filters: [],
    actions: [],
    playback: { queue: "Wait in line", priority: "Normal" }
  };
  ruleSet.rules.push(rule);
  activeRuleId = rule.id;
  renderRuleList();
  applyEditor(rule);
  alertTitle.focus();
  alertTitle.select();
  markEditorChanged();
  toast("New rule added");
});

document.getElementById("alert-test").addEventListener("click", async event => {
  event.preventDefault();
  if (!activeRuleId) return;
  markEditorChanged();
  await flushRules();
  try {
    const response = await fetch("/api/rules/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: activeRuleId })
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    toast("Testing " + (activeRule()?.name || "this rule") + " on the overlay");
  } catch (error) {
    toast("Test needs the local engine running");
  }
});

async function loadRuleSet() {
  try {
    const response = await fetch("/api/rules", { cache: "no-store" });
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data.rules) && data.rules.length) return data;
    }
  } catch (error) {
    // Preview opened straight from disk: use the local copy.
  }
  try {
    const saved = localStorage.getItem("hype-rules-v1");
    if (saved) {
      const data = JSON.parse(saved);
      if (Array.isArray(data.rules) && data.rules.length) return data;
    }
  } catch (error) {
    // Ignore storage failures.
  }
  return { version: 1, rules: JSON.parse(JSON.stringify(DEFAULT_RULES)) };
}

async function initRules() {
  await loadUploadedSounds();
  const data = await loadRuleSet();
  ruleSet = { version: 1, rules: data.rules };
  activeRuleId = ruleSet.rules[0]?.id || null;
  renderRuleList();
  applyEditor(activeRule());
  renderSoundCats();
  renderSounds();
  setSaveState("saved", "Saved");
}

// ---------- Alert media and sound ----------
const mediaInput = document.getElementById("media-input");
const mediaImg = document.getElementById("media-img");
const mediaTitle = document.getElementById("media-title");
const mediaHint = document.getElementById("media-hint");
const mediaReset = document.getElementById("media-reset");
const mediaDrop = document.getElementById("media-drop");
const useGiftArt = document.getElementById("use-gift-art");
let customImage = null;

function updateAlertSummary() {
  const art = ruleEvent.value === "gift"
    ? (useGiftArt.checked ? "gift art" : (customImage ? "custom image" : "no image"))
    : "alert image";
  const summary = document.getElementById("sum-alert");
  if (summary) summary.textContent = "Gift burst · " + art + " · 4s";
}

function showGiftArt() {
  mediaImg.src = "gifts/lion.png";
  mediaTitle.textContent = "Using each gift's own art";
  mediaHint.textContent = "Every gift shows its own artwork. Upload a transparent PNG or WebP to use one image for all gifts in this rule.";
  mediaReset.hidden = true;
  updateAlertSummary();
}

function showCustomImage(url, name) {
  mediaImg.src = url;
  mediaTitle.textContent = name;
  mediaHint.textContent = "Your image replaces the gift's own art for this alert.";
  mediaReset.hidden = false;
  useGiftArt.checked = false;
  updateAlertSummary();
}

function loadImageFile(file) {
  if (!file || !file.type.startsWith("image/")) {
    toast("That file is not an image");
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    toast("Use an image smaller than 2 MB");
    return;
  }
  const reader = new FileReader();
  reader.addEventListener("load", () => {
    customImage = { url: reader.result, name: file.name };
    showCustomImage(customImage.url, file.name);
    markEditorChanged();
    toast("Image added");
  });
  reader.addEventListener("error", () => toast("Could not read that image"));
  reader.readAsDataURL(file);
}

document.getElementById("media-choose").addEventListener("click", event => {
  event.preventDefault();
  event.stopPropagation();
  mediaInput.click();
});

mediaInput.addEventListener("change", () => loadImageFile(mediaInput.files[0]));

mediaDrop.addEventListener("click", event => {
  if (event.target.closest("button") || event.target === mediaInput) return;
  mediaInput.click();
});

["dragenter", "dragover"].forEach(name =>
  mediaDrop.addEventListener(name, event => {
    event.preventDefault();
    mediaDrop.classList.add("drag");
  })
);
["dragleave", "drop"].forEach(name =>
  mediaDrop.addEventListener(name, () => mediaDrop.classList.remove("drag"))
);
mediaDrop.addEventListener("drop", event => {
  event.preventDefault();
  loadImageFile(event.dataTransfer.files[0]);
});

useGiftArt.addEventListener("change", () => {
  if (useGiftArt.checked) {
    showGiftArt();
  } else if (customImage) {
    showCustomImage(customImage.url, customImage.name);
  } else {
    mediaTitle.textContent = "Choose an image for this alert";
    mediaHint.textContent = "Transparent PNG or WebP works best.";
  }
  updateAlertSummary();
});

mediaReset.addEventListener("click", event => {
  event.preventDefault();
  event.stopPropagation();
  useGiftArt.checked = true;
  showGiftArt();
  mediaInput.value = "";
  markEditorChanged();
});

// --- Sound library ---
// Populated by sounds/library.js (CC0 sounds bundled with the app).
let VOLUME = 0.8;
const SOUNDS = (window.SOUND_LIBRARY || []).map(sound => ({
  ...sound,
  url: "sounds/" + sound.file
}));

const soundNote = document.querySelector(".sound-note");
if (soundNote && SOUNDS.length) {
  soundNote.textContent = SOUNDS.length + " bundled CC0 sounds from Kenney, plus your uploads. Music plays as a short snippet by default.";
}

let TRIM = 3;
let playingAudio = null;

function updateSoundSummary() {
  const summary = document.getElementById("sum-sound");
  if (!summary) return;
  const trim = TRIM > 0 ? TRIM + "s" : "full";
  summary.textContent = (selectedSound ? selectedSound.name : "No sound") + " · " + trim + " · " + Math.round(VOLUME * 100) + "%";
}

document.getElementById("sound-trim").addEventListener("change", event => {
  TRIM = parseFloat(event.target.value) || 0;
  const label = event.target.options[event.target.selectedIndex].text;
  updateSoundSummary();
  toast("Alerts will play " + label.toLowerCase());
});


const soundGrid = document.getElementById("sound-grid");
const soundSearch = document.getElementById("sound-search");
const soundCats = document.getElementById("sound-cats");
const soundBadge = document.getElementById("sound-current");
const soundPanel = document.getElementById("sound-panel");
let selectedSound = SOUNDS[0];
let uploadedSounds = [];
let soundCategory = "All";

async function loadUploadedSounds() {
  try {
    const response = await fetch("/api/sounds", { cache: "no-store" });
    if (!response.ok) return;
    const payload = await response.json();
    const list = Array.isArray(payload.sounds) ? payload.sounds : [];
    uploadedSounds = list
      .filter(record => record && record.file)
      .map(record => {
        const url = record.url || "/media/sounds/" + record.file;
        return {
          id: record.id || record.file,
          name: record.name || record.file,
          cat: "Your uploads",
          file: url,
          url,
          size: Number(record.size) || 0,
          uploadedAt: Number(record.uploadedAt) || 0,
          persisted: true
        };
      })
      .sort((a, b) => b.uploadedAt - a.uploadedAt);
  } catch (error) {
    // Opened without the engine: uploads stay session-only.
  }
}

async function uploadSoundFile(file, cat) {
  const data = new FormData();
  data.append("name", file.name.replace(/\.[^.]+$/, ""));
  data.append("file", file, file.name);
  const response = await fetch("/api/sounds", { method: "POST", body: data });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || !payload.ok || !payload.sound) {
    throw new Error((payload && payload.error) || "Could not upload " + file.name);
  }
  const record = payload.sound;
  const url = record.url || "/media/sounds/" + record.file;
  return {
    id: record.id,
    name: record.name,
    cat,
    file: url,
    url,
    size: Number(record.size) || 0,
    uploadedAt: Number(record.uploadedAt) || Date.now(),
    persisted: true
  };
}

async function removeUploadedSound(sound) {
  if (!sound || !sound.id || !sound.persisted) return;
  try {
    const response = await fetch("/api/sounds/" + encodeURIComponent(sound.id), { method: "DELETE" });
    if (!response.ok) throw new Error("HTTP " + response.status);
  } catch (error) {
    toast("Could not remove that sound");
    return;
  }
  uploadedSounds = uploadedSounds.filter(item => item !== sound);
  if (selectedSound === sound) {
    selectedSound = SOUNDS[0] || null;
    soundBadge.textContent = selectedSound ? selectedSound.name : "No sound";
    updateSoundSummary();
    markEditorChanged();
  }
  renderSoundCats();
  renderSounds();
  toast("Sound removed");
}

function allSounds() {
  return SOUNDS.concat(uploadedSounds);
}

function renderSoundCats() {
  const cats = ["All"].concat([...new Set(allSounds().map(s => s.cat))]);
  soundCats.innerHTML = "";
  cats.forEach(cat => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.style.cursor = "pointer";
    chip.style.borderColor = cat === soundCategory ? "rgba(45,212,191,.6)" : "";
    chip.style.background = cat === soundCategory ? "var(--accent-soft)" : "";
    chip.style.color = cat === soundCategory ? "var(--accent)" : "";
    chip.textContent = cat;
    chip.addEventListener("click", event => {
      event.preventDefault();
      soundCategory = cat;
      renderSoundCats();
      renderSounds();
    });
    soundCats.appendChild(chip);
  });
}

function renderSounds() {
  const query = soundSearch.value.trim().toLowerCase();
  const list = allSounds().filter(s => {
    const inCat = soundCategory === "All" || s.cat === soundCategory;
    const inQuery = !query || (s.name + " " + s.cat + " " + (s.tags || "")).toLowerCase().includes(query);
    return inCat && inQuery;
  });

  soundGrid.innerHTML = "";
  list.forEach(sound => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "sound-tile" + (sound === selectedSound ? " selected" : "");
    const title = document.createElement("b");
    title.textContent = sound.name;
    const cat = document.createElement("span");
    cat.textContent = sound.cat;
    tile.append(title, cat);
    if (sound.persisted) {
      const remove = document.createElement("span");
      remove.className = "sound-remove";
      remove.textContent = "\u00d7";
      remove.title = "Remove this uploaded sound";
      remove.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        removeUploadedSound(sound);
      });
      tile.appendChild(remove);
    }
    tile.addEventListener("click", event => {
      event.preventDefault();
      selectedSound = sound;
      soundBadge.textContent = sound.name;
      updateSoundSummary();
      renderSounds();
      playSelected();
      markEditorChanged();
    });
    soundGrid.appendChild(tile);
  });

  if (!list.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.style.gridColumn = "1 / -1";
    empty.textContent = "No sounds match that search.";
    soundGrid.appendChild(empty);
  }
}

function playSelected() {
  if (!selectedSound || !selectedSound.url) {
    toast("No sound selected");
    return;
  }

  if (playingAudio) {
    playingAudio.pause();
    playingAudio = null;
  }

  const audio = new Audio(selectedSound.url);
  audio.volume = VOLUME;
  playingAudio = audio;

  audio.addEventListener("loadedmetadata", () => {
    const duration = isFinite(audio.duration) ? audio.duration : 0;
    document.getElementById("sound-duration").textContent = duration ? duration.toFixed(1) + "s clip" : "";
  });

  // Snippet mode: cut the clip after TRIM seconds with a short fade.
  audio.addEventListener("timeupdate", () => {
    if (TRIM <= 0) return;
    if (audio.currentTime >= TRIM) {
      audio.pause();
    } else if (audio.currentTime >= TRIM - 0.18) {
      audio.volume = Math.max(0, VOLUME * ((TRIM - audio.currentTime) / 0.18));
    }
  });

  audio.play().catch(() => toast("The browser blocked playback"));
}

document.getElementById("sound-test").addEventListener("click", event => {
  event.preventDefault();
  playSelected();
});

document.getElementById("sound-show").addEventListener("click", event => {
  event.preventDefault();
  soundPanel.hidden = !soundPanel.hidden;
  if (!soundPanel.hidden) {
    renderSoundCats();
    renderSounds();
  }
});

document.getElementById("sound-upload-btn").addEventListener("click", event => {
  event.preventDefault();
  document.getElementById("sound-input").click();
});

document.getElementById("sound-input").addEventListener("change", async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    const sound = await uploadSoundFile(file, "Your uploads");
    uploadedSounds.unshift(sound);
    selectedSound = sound;
    soundBadge.textContent = sound.name;
    updateSoundSummary();
    renderSoundCats();
    renderSounds();
    playSelected();
    markEditorChanged();
    toast("Sound saved");
  } catch (error) {
    const sound = {
      id: "upload-" + Date.now(),
      name: file.name.replace(/\.[^.]+$/, ""),
      cat: "Your uploads",
      url: URL.createObjectURL(file)
    };
    uploadedSounds.unshift(sound);
    selectedSound = sound;
    soundBadge.textContent = sound.name;
    updateSoundSummary();
    renderSoundCats();
    renderSounds();
    playSelected();
    markEditorChanged();
    toast(error.message + " \u2014 kept for this session only");
  }
});

soundSearch.addEventListener("input", renderSounds);

document.getElementById("sound-pack-btn").addEventListener("click", event => {
  event.preventDefault();
  document.getElementById("sound-pack-input").click();
});

document.getElementById("sound-pack-input").addEventListener("change", async event => {
  const files = Array.from(event.target.files || []);
  event.target.value = "";
  if (!files.length) return;
  let added = 0;
  let failed = 0;
  for (const file of files) {
    try {
      const sound = await uploadSoundFile(file, "Your packs");
      uploadedSounds.unshift(sound);
      selectedSound = sound;
      added += 1;
    } catch (error) {
      failed += 1;
    }
  }
  if (added) {
    soundBadge.textContent = selectedSound.name;
    updateSoundSummary();
    markEditorChanged();
  }
  renderSoundCats();
  renderSounds();
  if (added) toast(added + " sounds imported" + (failed ? ", " + failed + " failed" : ""));
  else toast(failed ? "Could not import those sounds" : "No sounds selected");
});

const soundVolume = document.getElementById("sound-volume");
soundVolume.addEventListener("input", event => {
  VOLUME = event.target.value / 100;
  updateSoundSummary();
});

if (SOUNDS[0]) soundBadge.textContent = SOUNDS[0].name;
updateSoundSummary();
renderSoundCats();
renderSounds();

// ---------- Rule actions and filters ----------
const filterList = document.getElementById("filter-list");
const actionList = document.getElementById("action-list");
const actionStash = document.getElementById("action-stash");
const actionMenu = document.getElementById("action-menu");
const actionAdd = document.getElementById("action-add");
const actionEmpty = document.getElementById("action-empty");

const FILTER_DEFS = {
  from: {
    name: "Who sent it",
    html: '<select class="select"><option>Everyone</option><option>Followers</option><option>Subscribers</option><option>VIPs only</option></select>'
  },
  coins: {
    name: "Coins per gift",
    html: '<div class="inline-field"><select class="select"><option>at least</option><option>exactly</option><option>less than</option></select><input class="input" type="number" value="1" min="0"></div>'
  },
  cooldown: {
    name: "Cooldown",
    html: '<select class="select"><option>Once per viewer per minute</option><option>No cooldown</option><option>Once per minute for everyone</option></select>'
  }
};

function addFilter(type = "from", config = {}) {
  const row = document.createElement("div");
  row.className = "filter-row";

  const typeSelect = document.createElement("select");
  typeSelect.className = "select filter-type";
  Object.entries(FILTER_DEFS).forEach(([key, def]) => {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = def.name;
    typeSelect.appendChild(option);
  });
  typeSelect.value = type;

  const control = document.createElement("div");
  control.className = "filter-control";
  control.innerHTML = FILTER_DEFS[type].html;

  const selects = [...control.querySelectorAll("select")];
  if (type === "coins") {
    if (config.op && selects[0]) selects[0].value = config.op;
    const input = control.querySelector("input");
    if (input) input.value = String(config.value ?? 1);
  } else if (selects[0] && config.value) {
    selects[0].value = config.value;
  }

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "filter-x";
  remove.textContent = "×";
  remove.setAttribute("aria-label", "Remove filter");
  remove.addEventListener("click", () => {
    row.remove();
    markEditorChanged();
  });

  typeSelect.addEventListener("change", () => {
    control.innerHTML = FILTER_DEFS[typeSelect.value].html;
    markEditorChanged();
  });

  row.append(typeSelect, control, remove);
  filterList.appendChild(row);
  return row;
}

document.getElementById("filter-add").addEventListener("click", event => {
  event.preventDefault();
  const existing = [...filterList.querySelectorAll(".filter-type")].map(select => select.value);
  const next = Object.keys(FILTER_DEFS).find(type => !existing.includes(type)) || "from";
  addFilter(next);
  markEditorChanged();
});

const ACTION_META = {
  alert: { name: "Show alert", desc: "Visual alert on the overlay", icon: "#i-layout" },
  sound: { name: "Play sound", desc: "Clip from the sound library", icon: "#i-volume" },
  tts: { name: "Text to speech", desc: "Read the event out loud", icon: "#i-mic" },
  wait: { name: "Wait", desc: "Pause before the next action", icon: "#i-clock" }
};

function renumberActions() {
  const cards = [...actionList.querySelectorAll(".action-card")];
  cards.forEach((card, index) => {
    const badge = card.querySelector(".num-badge");
    if (badge) badge.textContent = index + 1;
  });

  const enabled = cards.filter(card => !card.classList.contains("is-off")).length;
  const count = document.getElementById("action-count");
  if (count) {
    count.textContent = !cards.length
      ? "none yet"
      : enabled === cards.length
        ? cards.length + (cards.length === 1 ? " action" : " actions")
        : enabled + " of " + cards.length + " active";
  }

  actionEmpty.hidden = cards.length > 0;
  const allowedActions = Object.keys(ACTION_META).filter(type => actionFeatureEnabled(type));
  actionAdd.disabled = cards.length >= allowedActions.length;
}

function buildActionMenu() {
  const inList = new Set([...actionList.querySelectorAll(".action-card")].map(card => card.dataset.action));
  actionMenu.innerHTML = "";

  Object.entries(ACTION_META).forEach(([type, meta]) => {
    if (inList.has(type) || !actionFeatureEnabled(type)) return;
    const button = document.createElement("button");
    button.type = "button";
    button.innerHTML = '<span class="action-icon"><svg class="icon icon-sm"><use href="' + meta.icon + '"/></svg></span><span><span class="am-name">' + meta.name + '</span><span class="am-desc">' + meta.desc + '</span></span>';
    button.addEventListener("click", () => {
      restoreAction(type);
      actionMenu.hidden = true;
    });
    actionMenu.appendChild(button);
  });

  if (!actionMenu.childElementCount) {
    const empty = document.createElement("p");
    empty.className = "action-menu-empty";
    empty.textContent = "Every action is already on this rule.";
    actionMenu.appendChild(empty);
  }
}

function restoreAction(type, refresh = true) {
  const selector = '.action-card[data-action="' + type + '"]';
  const card = actionStash.querySelector(selector) || actionList.querySelector(selector);
  if (!card) return null;
  actionList.appendChild(card);
  card.dataset.open = "true";
  if (refresh) {
    renumberActions();
    buildActionMenu();
    markEditorChanged();
  }
  return card;
}

function removeAction(card) {
  card.dataset.open = "false";
  actionStash.appendChild(card);
  renumberActions();
  buildActionMenu();
  markEditorChanged();
}

actionList.addEventListener("click", event => {
  const card = event.target.closest(".action-card");
  if (!card) return;
  if (event.target.closest(".action-remove")) {
    removeAction(card);
    return;
  }
  if (event.target.closest(".action-chevron")) {
    card.dataset.open = card.dataset.open === "true" ? "false" : "true";
    return;
  }
  if (event.target.closest(".toggle, button, input, select, label")) return;
  if (event.target.closest(".action-head")) {
    card.dataset.open = card.dataset.open === "true" ? "false" : "true";
  }
});

actionList.addEventListener("change", event => {
  const card = event.target.closest(".action-card");
  if (!card) return;
  if (event.target.classList.contains("action-enabled")) {
    card.classList.toggle("is-off", !event.target.checked);
    renumberActions();
    markEditorChanged();
  }
});

actionAdd.addEventListener("click", event => {
  event.preventDefault();
  event.stopPropagation();
  buildActionMenu();
  actionMenu.hidden = !actionMenu.hidden;
});

document.addEventListener("click", event => {
  if (!actionMenu.hidden && !event.target.closest(".action-add-wrap")) actionMenu.hidden = true;
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") actionMenu.hidden = true;
});

const waitSeconds = document.getElementById("wait-seconds");
waitSeconds.addEventListener("input", () => {
  const value = parseFloat(waitSeconds.value) || 0;
  const summary = document.getElementById("sum-wait");
  if (summary) summary.textContent = value === 1 ? "1 second" : value + " seconds";
});

const alertVoice = document.getElementById("alert-voice");
if (alertVoice) {
  alertVoice.addEventListener("change", () => {
    const summary = document.getElementById("sum-tts");
    if (!summary) return;
    summary.textContent = alertVoice.value.startsWith("Use event default") ? "Event default voice" : alertVoice.value;
  });
}

renumberActions();
buildActionMenu();
initRules();
loadFeatures();

// ---------- Overlay editor ----------
const canvas = document.getElementById("canvas");
const settingsBox = document.getElementById("widget-settings");
const ws = {
  name: document.getElementById("ws-name"),
  w: document.getElementById("ws-w"),
  h: document.getElementById("ws-h"),
  pos: document.getElementById("ws-pos"),
  url: document.getElementById("ws-url"),
  copy: document.getElementById("ws-copy"),
  remove: document.getElementById("ws-remove")
};

const NAMES = {
  "goal-bar": "Goal bar",
  "chat-box": "Chat box",
  "gift-feed": "Gift feed",
  "top-gifter": "Top gifter",
  "top-liker": "Top liker",
  "viewer-count": "Viewer count",
  "alert-area": "Alert area",
  "effects": "Effects"
};

const TEMPLATES = {
  "goal-bar": '<div class="w-title">Like goal</div><div class="track"><div class="fill" style="width:64%"></div></div><div class="w-sub">3,204 / 50,000</div>',
  "chat-box": '<div class="w-title">Chat</div><div class="chat-line"><b>ana</b><span>hello!</span></div><div class="chat-line"><b>zoe</b><span>this is so fun</span></div>',
  "gift-feed": '<div class="w-title">Gifts</div><div class="w-line"><span class="w-avatar">K</span><span>Kofi</span><span class="w-amount">Lion</span></div>',
  "top-gifter": '<div class="w-title">Top gifter</div><div class="w-line"><span class="w-avatar">M</span><span>milo</span><span class="w-amount">2,150</span></div>',
  "top-liker": '<div class="w-title">Top liker</div><div class="w-line"><span class="w-avatar">A</span><span>ana</span><span class="w-amount">1,870</span></div>',
  "viewer-count": '<div class="w-title">Viewers</div><div class="w-line"><span>486</span></div>',
  "alert-area": '<div class="w-title">Alert area</div><div class="w-sub">Alerts appear here</div>',
  "effects": '<div class="w-title">Effects</div><div class="w-sub">Lightning for likes</div>'
};

const WIDGET_TIPS = {
  "goal-bar": "A progress bar for likes, follows, coins or viewers.",
  "chat-box": "Shows the latest chat messages.",
  "gift-feed": "Shows recent gifts and combo counts.",
  "top-gifter": "The viewer who has gifted the most this stream.",
  "top-liker": "The viewer who has sent the most likes.",
  "viewer-count": "Current number of viewers in the LIVE.",
  "alert-area": "Where gift, follow and share alert art appears.",
  "effects": "Screen effects such as lightning for likes."
};

const DEFAULT_POS = {
  "goal-bar": { left: 6, top: 22, width: 56 },
  "chat-box": { left: 6, top: 38, width: 58 },
  "gift-feed": { left: 6, top: 55, width: 58 },
  "top-gifter": { left: 6, top: 11, width: 46 },
  "top-liker": { left: 6, top: 11, width: 46 },
  "viewer-count": { left: 6, top: 11, width: 34 },
  "alert-area": { left: 6, top: 30, width: 58 },
  "effects": { left: 6, top: 45, width: 50 }
};

const safeToggle = document.getElementById("safe-zones-toggle");
const safePreset = document.getElementById("safe-zone-preset");
const safeNote = document.getElementById("safe-zone-note");

function applySafeZones() {
  if (!safeToggle || !safePreset || !safeNote) return;
  canvas.dataset.safe = safePreset.value;
  canvas.classList.toggle("show-safe", safeToggle.checked);
  safeNote.textContent = safePreset.value === "ads"
    ? "Top 12.5% · bottom 34.4% · sides 11.1% · right CTA 27.8%"
    : "Top 10% · bottom 30% · right 13% · left 5%";
}

if (safeToggle && safePreset) {
  safeToggle.addEventListener("change", applySafeZones);
  safePreset.addEventListener("change", applySafeZones);
}

let selected = null;

function widgetUrl(type) {
  const origin = location.protocol === "http:" || location.protocol === "https:"
    ? location.origin
    : "http://127.0.0.1:7788";
  return `${origin}/widget.html?type=${encodeURIComponent(type)}&token=7f3a9c`;
}

function updateSettings() {
  if (!selected) return;
  const c = canvas.getBoundingClientRect();
  const r = selected.getBoundingClientRect();
  if (!c.width || !c.height || !r.width) return;
  ws.name.textContent = NAMES[selected.dataset.type];
  ws.w.value = Math.round((r.width / c.width) * 1080);
  ws.h.value = Math.round((r.height / c.height) * 1920);
  if (ws.url) ws.url.value = widgetUrl(selected.dataset.type);

  const left = (r.left - c.left) / c.width;
  const top = (r.top - c.top) / c.height;
  const center = left + (r.width / c.width) / 2;
  const middle = top + (r.height / c.height) / 2;
  const vertical = middle < 1 / 3 ? "Top" : middle < 2 / 3 ? "Middle" : "Bottom";
  const horizontal = center < 1 / 3 ? "left" : center < 2 / 3 ? "center" : "right";
  ws.pos.value = vertical + " " + horizontal;
}

function selectWidget(widget) {
  selected = widget;
  canvas.querySelectorAll(".widget").forEach(w => w.classList.toggle("selected", w === widget));
  settingsBox.hidden = !widget;
  if (widget) updateSettings();
}

function syncPaletteState() {
  document.querySelectorAll(".card.palette [data-add]").forEach(btn => {
    btn.classList.toggle("on-canvas", !!canvas.querySelector(`.widget[data-type="${btn.dataset.add}"]`));
  });
  const count = canvas.querySelectorAll(".widget").length;
  const badge = document.getElementById("widget-count");
  if (badge) badge.textContent = count;
}

const LAYOUT_KEY = "hype-overlay-layout";
let layoutSaveTimer = null;

function saveOverlayLayout() {
  const bounds = canvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const layout = [...canvas.querySelectorAll(".widget")].map(widget => {
    const rect = widget.getBoundingClientRect();
    return {
      type: widget.dataset.type,
      left: Number((((rect.left - bounds.left) / bounds.width) * 100).toFixed(2)),
      top: Number((((rect.top - bounds.top) / bounds.height) * 100).toFixed(2)),
      width: Number(((rect.width / bounds.width) * 100).toFixed(2))
    };
  });
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch (error) {
    // Storage can be blocked; the server copy below still works.
  }
  clearTimeout(layoutSaveTimer);
  layoutSaveTimer = setTimeout(() => {
    fetch("/api/layout", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 1, widgets: layout })
    }).catch(() => {});
  }, 150);
}

async function applyOverlayLayout() {
  let layout = null;
  try {
    const response = await fetch("/api/layout", { cache: "no-store" });
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data && data.widgets)) layout = data.widgets;
    }
  } catch (error) {
    // Preview opened straight from disk: use the local copy.
  }
  if (!Array.isArray(layout)) {
    try {
      const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || "null");
      if (Array.isArray(saved)) layout = saved;
    } catch (error) {
      layout = null;
    }
  }
  if (!Array.isArray(layout)) {
    saveOverlayLayout();
    return;
  }

  canvas.querySelectorAll(".widget").forEach(widget => widget.remove());
  layout.forEach(item => {
    if (!NAMES[item.type]) return;
    const widget = document.createElement("div");
    widget.className = "widget" + (canvas.querySelector(".widget") ? "" : " selected");
    widget.dataset.type = item.type;
    widget.style.left = item.left + "%";
    widget.style.top = item.top + "%";
    widget.style.width = item.width + "%";
    widget.innerHTML = TEMPLATES[item.type] + '<span class="handle"></span>';
    canvas.appendChild(widget);
    makeDraggable(widget);
    addWidgetRemove(widget);
  });
  syncPaletteState();
  selectWidget(canvas.querySelector(".widget.selected") || canvas.querySelector(".widget"));
}

function addWidgetRemove(widget) {
  if (widget.querySelector(".widget-remove")) return;
  const button = document.createElement("button");
  button.className = "widget-remove";
  button.type = "button";
  button.setAttribute("aria-label", "Remove widget");
  button.title = "Remove widget";
  button.textContent = "×";
  button.addEventListener("pointerdown", event => event.stopPropagation());
  button.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    removeWidget(widget);
  });
  widget.appendChild(button);
}

function removeWidget(widget) {
  if (!widget) return;
  const name = NAMES[widget.dataset.type] || "Widget";
  const wasSelected = selected === widget;
  widget.remove();
  if (wasSelected) {
    const remaining = [...canvas.querySelectorAll(".widget")];
    selectWidget(remaining.length ? remaining[remaining.length - 1] : null);
  }
  syncPaletteState();
  saveOverlayLayout();
  toast(name + " removed");
}

function addWidget(type) {
  const existing = canvas.querySelector(`.widget[data-type="${type}"]`);
  if (existing) {
    selectWidget(existing);
    toast(NAMES[type] + " is already on the canvas.");
    return;
  }

  const position = DEFAULT_POS[type] || { left: 6, top: 20, width: 52 };
  const widget = document.createElement("div");
  widget.className = "widget";
  widget.dataset.type = type;
  widget.style.left = position.left + "%";
  widget.style.top = position.top + "%";
  widget.style.width = position.width + "%";
  widget.innerHTML = TEMPLATES[type] + '<span class="handle"></span>';
  canvas.appendChild(widget);
  makeDraggable(widget);
  addWidgetRemove(widget);
  syncPaletteState();
  selectWidget(widget);
  saveOverlayLayout();
  toast(NAMES[type] + " added. Drag it into place.");
}

function clearCanvas() {
  canvas.querySelectorAll(".widget").forEach(widget => widget.remove());
  selectWidget(null);
  syncPaletteState();
  saveOverlayLayout();
  toast("Canvas cleared. Add widgets one at a time.");
}

// Drag a widget to move it, or drag any corner to scale it.
function ensureHandles(widget) {
  widget.querySelectorAll(".handle").forEach(handle => handle.remove());
  ["nw", "ne", "sw", "se"].forEach(corner => {
    const handle = document.createElement("span");
    handle.className = "handle " + corner;
    handle.dataset.corner = corner;
    widget.appendChild(handle);
  });
}

function scaleWidget(widget) {
  if (!widget) return;
  const rect = widget.getBoundingClientRect();
  if (!rect.width) return;
  const font = Math.max(7, rect.width * 0.064);
  widget.style.fontSize = font.toFixed(2) + "px";
}

function makeDraggable(widget) {
  ensureHandles(widget);
  scaleWidget(widget);

  widget.addEventListener("pointerdown", event => {
    if (event.target.closest(".widget-remove")) return;
    event.preventDefault();
    selectWidget(widget);

    const c = canvas.getBoundingClientRect();
    const r = widget.getBoundingClientRect();
    const handle = event.target.closest(".handle");
    const corner = handle ? handle.dataset.corner : "";
    const start = {
      x: event.clientX,
      y: event.clientY,
      left: r.left - c.left,
      top: r.top - c.top,
      width: r.width,
      height: r.height,
      bottom: r.bottom - c.top
    };

    widget.setPointerCapture(event.pointerId);

    const move = ev => {
      if (handle) {
        const dx = ev.clientX - start.x;
        const dy = ev.clientY - start.y;
        let delta = dx;
        if (corner === "se") delta = Math.max(dx, dy);
        else if (corner === "ne") delta = Math.max(dx, -dy);
        else if (corner === "sw") delta = Math.max(-dx, dy);
        else if (corner === "nw") delta = Math.max(-dx, -dy);

        let width = start.width + delta;
        const maxWidth = corner.includes("e") ? c.width - start.left : start.left + start.width;
        width = Math.max(70, Math.min(width, maxWidth));

        widget.style.width = (width / c.width) * 100 + "%";
        if (corner.includes("w")) {
          const left = start.left + start.width - width;
          widget.style.left = (left / c.width) * 100 + "%";
        }
        scaleWidget(widget);

        if (corner.includes("n")) {
          const height = widget.getBoundingClientRect().height;
          const top = Math.max(0, start.bottom - height);
          widget.style.top = (top / c.height) * 100 + "%";
        }
      } else {
        const left = Math.min(Math.max(start.left + ev.clientX - start.x, 0), c.width - start.width);
        const top = Math.min(Math.max(start.top + ev.clientY - start.y, 0), c.height - start.height);
        widget.style.left = (left / c.width) * 100 + "%";
        widget.style.top = (top / c.height) * 100 + "%";
      }
      updateSettings();
    };

    const stop = () => {
      widget.removeEventListener("pointermove", move);
      widget.removeEventListener("pointerup", stop);
      widget.removeEventListener("pointercancel", stop);
      saveOverlayLayout();
    };

    widget.addEventListener("pointermove", move);
    widget.addEventListener("pointerup", stop);
    widget.addEventListener("pointercancel", stop);
  });
}

canvas.querySelectorAll(".widget").forEach(widget => {
  makeDraggable(widget);
  addWidgetRemove(widget);
});

applyOverlayLayout();

document.querySelectorAll(".card.palette [data-add]").forEach(btn => {
  btn.dataset.tip = WIDGET_TIPS[btn.dataset.add] || "Add this widget to the canvas.";
  btn.addEventListener("click", event => {
    event.preventDefault();
    addWidget(btn.dataset.add);
  });
});

document.getElementById("widget-clear")?.addEventListener("click", event => {
  event.preventDefault();
  clearCanvas();
});

ws.copy?.addEventListener("click", event => {
  event.preventDefault();
  copyText(ws.url.value).then(ok => toast(ok ? "Widget link copied" : "Could not copy"));
});

ws.remove?.addEventListener("click", event => {
  event.preventDefault();
  removeWidget(selected);
});

document.addEventListener("keydown", event => {
  if (!selected || (event.key !== "Delete" && event.key !== "Backspace")) return;
  if (!document.getElementById("screen-overlays").classList.contains("active")) return;
  const active = document.activeElement;
  if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT" || active.isContentEditable)) return;
  event.preventDefault();
  removeWidget(selected);
});

applySafeZones();
syncPaletteState();

// ---------- Appearance preview ----------
const preview = document.getElementById("theme-preview");
document.getElementById("accent-color").addEventListener("input", event =>
  preview.style.setProperty("--pv-accent", event.target.value)
);

// ---------- Voice preview engine ----------
const VOICE_PRESETS = {
  Amy:      { lang: "en-US", gender: "female", rate: 1.04, pitch: 1.12 },
  Ryan:     { lang: "en-US", gender: "male",   rate: 0.94, pitch: 0.78 },
  Cori:     { lang: "en-GB", gender: "female", rate: 1.0,  pitch: 1.02 },
  David:    { lang: "en-US", gender: "male",   rate: 0.97, pitch: 0.9 },
  Sofia:    { lang: "es-ES", gender: "female", rate: 0.98, pitch: 1.05 },
  Heart:    { lang: "en-US", gender: "female", rate: 0.88, pitch: 1.0 },
  Lessac:   { lang: "en-US", gender: "female", rate: 1.02, pitch: 1.08 },
  LJSpeech: { lang: "en-US", gender: "female", rate: 1.0,  pitch: 1.05 },
  Alan:     { lang: "en-GB", gender: "male",   rate: 0.96, pitch: 0.85 },
  Anna:     { lang: "de-DE", gender: "female", rate: 0.98, pitch: 1.05 },
  Karl:     { lang: "de-DE", gender: "male",   rate: 0.96, pitch: 0.85 },
  Gilles:   { lang: "fr-FR", gender: "male",   rate: 0.97, pitch: 0.86 },
  Siwis:    { lang: "fr-FR", gender: "female", rate: 0.98, pitch: 1.04 },
  Bella:    { lang: "en-US", gender: "female", rate: 0.9,  pitch: 1.06 },
  Nicole:   { lang: "en-US", gender: "female", rate: 0.92, pitch: 1.02 },
  Adam:     { lang: "en-US", gender: "male",   rate: 0.92, pitch: 0.82 },
  Michael:  { lang: "en-US", gender: "male",   rate: 0.94, pitch: 0.8 },
  George:   { lang: "en-GB", gender: "male",   rate: 0.94, pitch: 0.82 },
  Emma:     { lang: "en-GB", gender: "female", rate: 0.96, pitch: 1.04 },
  Isabella: { lang: "en-US", gender: "female", rate: 0.9,  pitch: 1.03 },
  Sarah:    { lang: "en-US", gender: "female", rate: 0.95, pitch: 1.06 },
  Sky:      { lang: "en-US", gender: "female", rate: 0.94, pitch: 1.08 }
};

const KOKORO_NAMES = ["Heart", "Bella", "Nicole", "Adam", "Michael", "George", "Emma", "Isabella", "Sarah", "Sky"];
const MALE_HINTS = /(david|mark|ryan|george|adam|michael|karl|gilles|alan|joe|male|guy|alex|daniel|fred|tom|james|paul|richard)/i;
const FEMALE_HINTS = /(zira|hazel|susan|female|sofia|maria|monica|anna|emma|bella|nicole|sarah|isabella|cori|amy|lessac|lj|heart|aria|jenny|michelle|samantha|victoria|linda|karen|moira|tessa|fiona|alice|elsa|natasha|sonia)/i;

let systemVoices = [];
let activeVoice = null;
let speechUtterance = null;
let voiceAudio = null;
let speechTimer = null;

function loadSystemVoices() {
  if (!("speechSynthesis" in window)) return [];
  systemVoices = window.speechSynthesis.getVoices() || [];
  return systemVoices;
}

loadSystemVoices();
if ("speechSynthesis" in window) {
  if (typeof window.speechSynthesis.addEventListener === "function") {
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      loadSystemVoices();
      if (systemVoices.length && !activeVoice) setLabStatus("Ready");
    });
  }
}

function presetFor(name) {
  if (VOICE_PRESETS[name]) return VOICE_PRESETS[name];
  const seed = name.split("").reduce((total, letter) => total + letter.charCodeAt(0), 0);
  return { lang: "en-US", gender: seed % 2 ? "female" : "male", rate: 0.95 + (seed % 6) * 0.015, pitch: seed % 2 ? 1.05 : 0.88 };
}

function pickSystemVoice(preset) {
  if (!systemVoices.length) loadSystemVoices();
  const voices = systemVoices.filter(voice => voice.lang);
  if (!voices.length) return null;

  const lang = preset.lang.toLowerCase();
  const base = lang.split("-")[0];
  let pool = voices.filter(voice => voice.lang.toLowerCase() === lang);
  if (!pool.length) pool = voices.filter(voice => voice.lang.toLowerCase().startsWith(base));
  if (!pool.length) pool = voices;

  const genderPool = pool.filter(voice =>
    preset.gender === "male" ? MALE_HINTS.test(voice.name) : FEMALE_HINTS.test(voice.name)
  );
  return (genderPool.length ? genderPool : pool)[0] || null;
}

function engineFor(name) {
  if (name === "Your voice") return recordedVoiceUrl ? "your recording" : "not recorded";
  if (KOKORO_NAMES.includes(name)) return "Kokoro";
  if (name === "David") return "Windows";
  return "Piper";
}

function labText() {
  const input = document.getElementById("lab-text");
  const value = input && input.value.trim();
  return value || "Hey everyone, welcome in. I am really glad you are here tonight.";
}

function setLabStatus(text) {
  const status = document.getElementById("lab-status");
  if (status) status.textContent = text;
}

function findVoiceRow(name) {
  return [...document.querySelectorAll(".voice")].find(row => row.dataset.voice === name || (row.querySelector(".item-title") || {}).textContent === name) || null;
}

function setVoiceRowState(name, playing) {
  document.querySelectorAll(".voice").forEach(row => {
    const on = playing && row.dataset.voice === name;
    row.classList.toggle("playing", !!on);
    const button = row.querySelector(".play");
    if (button) {
      button.setAttribute("aria-label", on ? "Stop" : "Play");
      button.innerHTML = '<svg class="icon"><use href="#' + (on ? "i-stop" : "i-play") + '"/></svg>';
    }
  });
  document.querySelectorAll(".lab-chip").forEach(chip => chip.classList.toggle("active", playing && chip.dataset.lab === name));
}

function finishSpeech() {
  clearTimeout(speechTimer);
  speechTimer = null;
  speechUtterance = null;
  activeVoice = null;
  setVoiceRowState(null, false);
  setLabStatus("Ready");
}

function stopVoice() {
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  if (voiceAudio) {
    voiceAudio.pause();
    voiceAudio.currentTime = 0;
    voiceAudio = null;
  }
  finishSpeech();
}

function playRecordingPreview() {
  if (!recordedVoiceUrl) {
    openRecorder();
    toast("Record your voice first");
    return;
  }
  stopVoice();
  const audio = new Audio(recordedVoiceUrl);
  voiceAudio = audio;
  activeVoice = "Your voice";
  setVoiceRowState("Your voice", true);
  setLabStatus("Playing your recording");
  audio.addEventListener("ended", () => {
    if (voiceAudio === audio) voiceAudio = null;
    finishSpeech();
  });
  audio.addEventListener("error", () => {
    if (voiceAudio === audio) voiceAudio = null;
    finishSpeech();
    toast("Could not play that recording");
  });
  audio.play().catch(() => {
    voiceAudio = null;
    finishSpeech();
    toast("The browser blocked playback. Click once more.");
  });
}

function playVoice(name, text) {
  if (name === "Your voice") {
    playRecordingPreview();
    return;
  }
  if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
    toast("This browser has no speech engine");
    return;
  }

  stopVoice();
  const preset = presetFor(name);
  const phrase = text || labText();
  const utterance = new SpeechSynthesisUtterance(phrase);
  utterance.lang = preset.lang;
  utterance.rate = preset.rate;
  utterance.pitch = preset.pitch;
  utterance.volume = 1;

  const picked = pickSystemVoice(preset);
  if (picked) utterance.voice = picked;

  activeVoice = name;
  speechUtterance = utterance;
  setVoiceRowState(name, true);
  setLabStatus("Playing " + name + " · " + engineFor(name));

  utterance.addEventListener("end", () => {
    if (speechUtterance === utterance) finishSpeech();
  });
  utterance.addEventListener("error", () => {
    if (speechUtterance === utterance) finishSpeech();
  });

  clearTimeout(speechTimer);
  speechTimer = setTimeout(() => {
    if (speechUtterance === utterance) stopVoice();
  }, Math.max(5000, phrase.length * 130 + 3000));

  window.speechSynthesis.speak(utterance);
}

function toggleVoice(name, text) {
  if (activeVoice === name) stopVoice();
  else playVoice(name, text);
}

document.querySelectorAll(".voice").forEach(row => {
  const title = row.querySelector(".item-title");
  if (title) row.dataset.voice = title.textContent.trim();
});

document.querySelector(".voice-list").addEventListener("click", event => {
  const row = event.target.closest(".voice");
  if (!row) return;
  if (event.target.closest(".play")) {
    event.preventDefault();
    event.stopPropagation();
    toggleVoice(row.dataset.voice, labText());
    return;
  }
  document.querySelectorAll(".voice").forEach(item => item.classList.toggle("selected", item === row));
});

document.querySelectorAll(".lab-chip").forEach(chip =>
  chip.addEventListener("click", event => {
    event.preventDefault();
    toggleVoice(chip.dataset.lab, labText());
  })
);

document.getElementById("lab-text").addEventListener("keydown", event => {
  if (event.key === "Enter") {
    event.preventDefault();
    const selected = document.querySelector(".voice.selected");
    toggleVoice((selected && selected.dataset.voice) || "Amy", labText());
  }
});

document.getElementById("test-voice").addEventListener("click", event => {
  event.preventDefault();
  const name = document.getElementById("voice-chat").value || "Amy";
  toggleVoice(name, "sam says: this is so fun");
});

const alertVoicePlay = document.getElementById("alert-voice-play");
if (alertVoicePlay) {
  alertVoicePlay.addEventListener("click", async event => {
    event.preventDefault();
    const select = document.getElementById("alert-voice");
    let name = select.value;
    if (name.startsWith("Use event default") || name === "Your voice") name = "";
    const fader = editorValue("tts-fader") || "settings";
    const text = (editorValue("tts-template") || "Hype text to speech preview.")
      .replace(/\{user\}/g, "TestViewer")
      .replace(/\{name\}/g, "TestViewer")
      .replace(/\{gift\}/g, "Rose")
      .replace(/\{count\}/g, "1")
      .replace(/\{comment\}/g, "this is a test");
    const label = select.options[select.selectedIndex]?.textContent || "Windows default";
    await testEngineTts(text, fader, name, label);
  });
}

// ---------- Waveforms ----------
document.querySelectorAll("[data-wave]").forEach(wave => {
  for (let i = 0; i < 14; i++) {
    const bar = document.createElement("span");
    bar.style.height = 5 + Math.round(Math.random() * 11) + "px";
    bar.style.animationDelay = (i * 0.09).toFixed(2) + "s";
    bar.style.animationDuration = (1.2 + (i % 4) * 0.25).toFixed(2) + "s";
    wave.appendChild(bar);
  }
});

// ---------- Blocked words ----------
const chips = document.getElementById("chips");
const chipInput = document.getElementById("chip-input");

function addChip(word) {
  const chip = document.createElement("span");
  chip.className = "chip";

  const text = document.createElement("span");
  text.textContent = word;

  const remove = document.createElement("button");
  remove.setAttribute("aria-label", "Remove " + word);
  remove.innerHTML = "&times;";
  remove.addEventListener("click", event => {
    event.preventDefault();
    chip.remove();
  });

  chip.append(text, remove);
  chips.appendChild(chip);
}

chips.querySelectorAll("button").forEach(button =>
  button.addEventListener("click", event => {
    event.preventDefault();
    button.closest(".chip").remove();
  })
);

chipInput.addEventListener("keydown", event => {
  if (event.key !== "Enter") return;
  const word = chipInput.value.trim();
  if (word) addChip(word);
  chipInput.value = "";
});

// ---------- Report chart ----------
// Coin totals for each five-minute slot of the stream.
const coinSlots = [8, 14, 22, 19, 28, 31, 44, 38, 57, 49, 66, 71, 63, 78, 85, 92, 80, 88, 74, 69, 61, 55, 47, 40, 33, 26, 18];
const bars = document.getElementById("coins-bars");
const tallest = Math.max(...coinSlots);

coinSlots.forEach(value => {
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.style.height = Math.round((value / tallest) * 100) + "%";
  bars.appendChild(bar);
});

// ---------- GoXLR and engine audio routing ----------
const goxlrStatus = document.getElementById("goxlr-status");
const goxlrTts = document.getElementById("goxlr-tts");
const goxlrAlerts = document.getElementById("goxlr-alerts");
const goxlrVoice = document.getElementById("goxlr-voice");
const goxlrNote = document.getElementById("goxlr-audio-note");
let audioDevices = [];
let ttsVoices = [];
let localVoices = [];
let piperReady = false;
let kokoroReady = false;
let installingVoices = new Set();
let audioSettings = {
  alertsDevice: "default",
  ttsDevice: "same-as-alerts",
  ttsVoice: "",
  ttsRate: 0,
  ttsVolume: 100
};

function option(text, value) {
  const item = document.createElement("option");
  item.textContent = text;
  item.value = value;
  return item;
}

function fillDeviceSelect(select, firstOptions, includeDevices = true) {
  if (!select) return;
  const current = select.value;
  select.innerHTML = "";
  firstOptions.forEach(([text, value]) => select.appendChild(option(text, value)));
  if (includeDevices) {
    audioDevices.forEach(device => {
      const label = device.isGoxlr ? device.name + " · GoXLR" : device.name + (device.isDefault ? " · default" : "");
      select.appendChild(option(label, device.name));
    });
  }
  if ([...select.options].some(item => item.value === current)) select.value = current;
}

function syncAudioSelects() {
  fillDeviceSelect(goxlrAlerts, [["Same as this PC", "default"]]);
  fillDeviceSelect(goxlrTts, [
    ["Same as fallback output", "same-as-alerts"],
    ["Default Windows output", "default"]
  ]);
  fillDeviceSelect(goxlrVoice, [["Windows default", ""]], false);
  ttsVoices.forEach(name => goxlrVoice.appendChild(option(name, name)));
  localVoices.filter(voice => voice.installed && voice.engine !== "sapi" && featureEnabled("localVoices")).forEach(voice => {
    const label = voice.engine === "piper" ? "Piper — " + voice.name : "Kokoro — " + voice.name;
    goxlrVoice.appendChild(option(label, voice.id));
  });
  const actionFader = document.getElementById("tts-fader");
  if (actionFader) {
    fillDeviceSelect(actionFader, [
      ["Use TTS default", "settings"],
      ["Default Windows output", "default"],
      ["Same as fallback output", "same-as-alerts"]
    ]);
  }
}

function applyAudioSettings() {
  if (goxlrAlerts) goxlrAlerts.value = audioSettings.alertsDevice || "default";
  if (goxlrTts) goxlrTts.value = audioSettings.ttsDevice || "same-as-alerts";
  if (goxlrVoice) {
    const wanted = audioSettings.ttsVoice || "";
    if (![...goxlrVoice.options].some(option => option.value === wanted)) {
      const pending = document.createElement("option");
      pending.value = wanted;
      pending.textContent = wanted || "Windows default";
      goxlrVoice.appendChild(pending);
    }
    goxlrVoice.value = wanted;
  }
}

async function loadAudioSettings(showToast = false) {
  try {
    const response = await fetch("/api/audio", { cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    audioSettings = Object.assign(audioSettings, data.settings || {});
    audioDevices = Array.isArray(data.devices) ? data.devices : [];
    ttsVoices = Array.isArray(data.voices) ? data.voices : [];
    syncAudioSelects();
    applyAudioSettings();

    const goxlrCount = audioDevices.filter(device => device.isGoxlr).length;
    goxlrStatus.classList.remove("off");
    if (goxlrCount) {
      goxlrStatus.textContent = goxlrCount + " GoXLR output" + (goxlrCount === 1 ? "" : "s");
      goxlrNote.textContent = "GoXLR outputs found. TTS plays through the selected fader, so the physical fader controls the level.";
    } else {
      goxlrStatus.textContent = "Audio ready";
      goxlrNote.textContent = "No GoXLR outputs found. Connect the GoXLR, or choose another Windows output. Ducking and fader automation need GoXLR Utility.";
    }
    if (showToast) toast(goxlrCount ? goxlrCount + " GoXLR outputs found" : "Audio devices refreshed");
    if (typeof fillAlertVoice === "function") fillAlertVoice();
  } catch (error) {
    goxlrStatus.textContent = "Engine offline";
    goxlrStatus.classList.add("off");
    goxlrNote.textContent = "Start Hype from the installed app to list audio devices and route TTS.";
    if (showToast) toast("The audio engine is not reachable");
  }
}

async function saveAudioSettings() {
  audioSettings = {
    ...audioSettings,
    alertsDevice: goxlrAlerts ? goxlrAlerts.value : audioSettings.alertsDevice,
    ttsDevice: goxlrTts ? goxlrTts.value : audioSettings.ttsDevice,
    ttsVoice: goxlrVoice ? goxlrVoice.value : audioSettings.ttsVoice
  };
  try {
    await fetch("/api/audio", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(audioSettings)
    });
  } catch (error) {
    toast("Could not save the audio routing");
  }
}

function renderLocalVoiceStatus() {
  const status = document.getElementById("local-voices-status");
  if (!status) return;
  const installed = localVoices.filter(voice => voice.engine !== "sapi" && voice.installed).length;
  status.classList.remove("off");
  if (installed) {
    status.textContent = installed + " installed";
  } else if (piperReady || kokoroReady) {
    status.textContent = "Ready";
  } else {
    status.textContent = "Not installed";
    status.classList.add("off");
  }
}

function renderLocalVoiceList() {
  const list = document.getElementById("voice-pack-list");
  if (!list) return;
  const packs = localVoices.filter(voice => voice.engine !== "sapi");
  list.innerHTML = "";
  if (!packs.length) {
    const empty = document.createElement("p");
    empty.className = "item-sub";
    empty.textContent = "No local voice packs available.";
    list.appendChild(empty);
    return;
  }
  packs.forEach(voice => {
    const row = document.createElement("div");
    const installing = installingVoices.has(voice.id);
    row.className = "voice-pack" + (voice.installed ? " installed" : "") + (installing ? " installing" : "");
    row.title = voice.license || "";

    const badge = document.createElement("span");
    badge.className = "vp-engine";
    badge.textContent = voice.engine === "piper" ? "PI" : "KO";

    const copy = document.createElement("div");
    copy.className = "vp-copy";
    const name = document.createElement("div");
    name.className = "vp-name";
    name.textContent = voice.name;
    const meta = document.createElement("div");
    meta.className = "vp-meta";
    meta.textContent = [voice.language, voice.gender, voice.quality].filter(Boolean).join(" · ");
    copy.append(name, meta);

    const size = document.createElement("span");
    size.className = "vp-size";
    size.textContent = voice.sizeMb ? voice.sizeMb + " MB" : "";

    const action = document.createElement("button");
    action.type = "button";
    action.className = "btn sm";
    if (installing) {
      action.textContent = "Installing…";
      action.disabled = true;
    } else if (voice.installed) {
      action.textContent = "Remove";
      action.addEventListener("click", event => {
        event.preventDefault();
        removeVoicePack(voice.id);
      });
    } else {
      action.textContent = "Install";
      action.addEventListener("click", event => {
        event.preventDefault();
        installVoicePack(voice.id);
      });
    }

    row.append(badge, copy, size, action);
    list.appendChild(row);
  });
}

async function loadVoices(showToast = false) {
  try {
    const response = await fetch("/api/voices", { cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    localVoices = Array.isArray(data.voices) ? data.voices : [];
    piperReady = !!data.piperRuntime;
    kokoroReady = !!data.kokoroRuntime;
    renderLocalVoiceStatus();
    renderLocalVoiceList();
    syncAudioSelects();
    applyAudioSettings();
    if (typeof fillAlertVoice === "function") fillAlertVoice();
    if (showToast) toast(piperReady ? "Local voices refreshed" : "Piper is not installed yet");
  } catch (error) {
    localVoices = [];
    piperReady = false;
    kokoroReady = false;
    renderLocalVoiceStatus();
    renderLocalVoiceList();
    if (showToast) toast("Could not load local voices");
  }
}

async function installVoicePack(id) {
  if (installingVoices.has(id)) return;
  installingVoices.add(id);
  renderLocalVoiceList();
  try {
    const response = await fetch("/api/voices/install", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.ok) {
      throw new Error((data && data.error) || "HTTP " + response.status);
    }
    toast("Downloading voice pack…");
    const started = Date.now();
    while (Date.now() - started < 600000 && installingVoices.has(id)) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      await loadVoices(false);
      const voice = localVoices.find(item => item.id === id);
      if (voice && voice.installed) break;
    }
  } catch (error) {
    toast("Voice install failed: " + error.message);
  } finally {
    installingVoices.delete(id);
    renderLocalVoiceStatus();
    renderLocalVoiceList();
    await loadVoices(false);
    const installed = localVoices.find(voice => voice.id === id && voice.installed);
    if (installed && !audioSettings.ttsVoice) {
      audioSettings.ttsVoice = id;
      if (goxlrVoice) goxlrVoice.value = id;
      await saveAudioSettings();
      const label = (installed.engine === "piper" ? "Piper — " : "Kokoro — ") + installed.name;
      toast("Set " + label + " as the default TTS voice");
    }
  }
}

async function removeVoicePack(id) {
  try {
    const response = await fetch("/api/voices/remove", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.ok) {
      throw new Error((data && data.error) || "HTTP " + response.status);
    }
    if (audioSettings.ttsVoice === id) {
      audioSettings.ttsVoice = "";
      await saveAudioSettings();
    }
    toast("Voice removed");
    await loadVoices(false);
  } catch (error) {
    toast("Could not remove the voice: " + error.message);
  }
}

async function testEngineTts(text, fader, voice, label) {
  try {
    const response = await fetch("/api/tts/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, fader, voice, rate: audioSettings.ttsRate, volume: audioSettings.ttsVolume })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.ok) {
      throw new Error((data && data.error) || "HTTP " + response.status);
    }
    const device = data.device === "default" ? "the default output" : data.device;
    toast("TTS queued on " + device + (label ? " with " + label : ""));
    return true;
  } catch (error) {
    toast("TTS failed: " + error.message);
    return false;
  }
}

function detectGoxlr() {
  return loadAudioSettings(true);
}

document.getElementById("goxlr-detect").addEventListener("click", event => {
  event.preventDefault();
  detectGoxlr();
});

document.getElementById("goxlr-tts-test").addEventListener("click", event => {
  event.preventDefault();
  const voice = goxlrVoice.value || "";
  const fader = goxlrTts.value || "same-as-alerts";
  const label = goxlrVoice.options[goxlrVoice.selectedIndex]?.textContent || "Windows default";
  testEngineTts("Hype text to speech is online. This is the GoXLR routing test.", fader, voice, label);
});

[goxlrAlerts, goxlrTts, goxlrVoice].forEach(select => {
  if (!select) return;
  select.addEventListener("change", () => {
    saveAudioSettings();
    if (select === goxlrTts) {
      toast(select.value === "same-as-alerts" ? "TTS follows the fallback output" : select.value === "default" ? "TTS uses the default Windows output" : "TTS will play on " + select.value);
    }
  });
});

loadAudioSettings();
loadVoices();

document.getElementById("goxlr-duck").addEventListener("change", event => {
  const row = document.getElementById("goxlr-duck-row");
  row.hidden = !event.target.checked;
  toast(event.target.checked ? "The chosen fader will duck while TTS speaks" : "Ducking off");
});

document.getElementById("goxlr-duck-level").addEventListener("input", event => {
  document.getElementById("goxlr-duck-value").textContent = event.target.value + "%";
});

document.getElementById("goxlr-release").addEventListener("change", event => {
  toast("The fader comes back over " + event.target.value + " seconds");
});

document.getElementById("goxlr-duck-alerts").addEventListener("change", event => {
  toast(event.target.checked ? "Big gift alerts will duck the fader too" : "Only TTS ducks the fader");
});

// Open the ducking control for screenshots.
if (params.get("duck") === "1") {
  document.getElementById("goxlr-duck").checked = true;
  document.getElementById("goxlr-duck-row").hidden = false;
}

// ---------- Command palette ----------
const COMMANDS = [
  { group: "Go to", label: "Home", hint: "Status and recent activity", icon: "i-home", run: () => showScreen("home") },
  { group: "Go to", label: "Features", hint: "Turn features on or off", icon: "i-sliders", run: () => showScreen("features") },
  { group: "Go to", label: "Events", hint: "Live event console and replay", icon: "i-activity", run: () => showScreen("events") },
  { group: "Go to", label: "Alerts", hint: "Rules, media and sounds", icon: "i-bell", run: () => showScreen("alerts") },
  { group: "Go to", label: "Overlays", hint: "Widgets, layout and themes", icon: "i-layout", run: () => showScreen("overlays") },
  { group: "Go to", label: "Voices", hint: "Text to speech", icon: "i-mic", run: () => showScreen("voices") },
  { group: "Go to", label: "Viewers", hint: "Points, levels and regulars", icon: "i-users", run: () => showScreen("viewers") },
  { group: "Go to", label: "Reports", hint: "Session summaries", icon: "i-chart", run: () => showScreen("reports") },
  { group: "Go to", label: "Integrations", hint: "OBS, GoXLR and automation", icon: "i-link", run: () => showScreen("integrations") },
  { group: "Go to", label: "Settings", hint: "Account, profiles and data", icon: "i-settings", run: () => showScreen("settings") },
  { group: "Actions", label: "Toggle dark and light theme", hint: "Change the dashboard appearance", icon: "i-settings", run: () => themeToggle.click() },
  { group: "Actions", label: "Copy overlay link", hint: "Paste into OBS or your app", icon: "i-copy", run: () => copyText(document.getElementById("overlay-url").value).then(ok => toast(ok ? "Overlay link copied" : "Could not copy")) },
  { group: "Actions", label: "Test a gift alert", hint: "Send a rose to the overlay", icon: "i-gift", run: () => document.querySelector('[data-test="gift"]').click() },
  { group: "Actions", label: "Test a follow alert", hint: "Send a follow to the overlay", icon: "i-users", run: () => document.querySelector('[data-test="follow"]').click() },
  { group: "Actions", label: "Replay last 60s", hint: "Re-run recent events for overlays", icon: "i-activity", feature: "eventReplay", run: () => { showScreen("events"); setTimeout(startReplay, 800); } },
  { group: "Open preview", label: "Live combined overlay", hint: "The browser source used in OBS", icon: "i-layout", run: () => window.open("overlay.html", "_blank") },
  { group: "Open preview", label: "All overlay widgets", hint: "Alerts, chat, goals and more", icon: "i-layout", run: () => window.open("overlay-gallery.html", "_blank") },
  { group: "Open preview", label: "Gift jar", hint: "Physics jar with real gift art", icon: "i-gift", feature: "giftJar", run: () => window.open("overlay-demo.html", "_blank") },
  { group: "Open preview", label: "Like counter", hint: "Three styles and Auto", icon: "i-heart", feature: "likeCounter", run: () => window.open("like-counter.html", "_blank") },
  { group: "Open preview", label: "Webcam borders", hint: "Animated seasonal frames", icon: "i-layout", feature: "webcamBorders", run: () => window.open("webcam-borders.html", "_blank") },
  { group: "Open preview", label: "More overlays", hint: "Song requests, wheel and more", icon: "i-chart", run: () => window.open("overlay-more.html", "_blank") }
];

const paletteOverlay = document.getElementById("palette-overlay");
const paletteInput = document.getElementById("palette-input");
const paletteList = document.getElementById("palette-list");
let paletteResults = [];
let paletteIndex = 0;

function openPalette() {
  paletteOverlay.hidden = false;
  paletteInput.value = "";
  renderPalette("");
  setTimeout(() => paletteInput.focus(), 30);
}

function closePalette() {
  paletteOverlay.hidden = true;
}

function renderPalette(query) {
  const q = query.trim().toLowerCase();
  paletteResults = COMMANDS.filter(c => (!c.feature || featureEnabled(c.feature)) && (c.label + " " + c.hint + " " + c.group).toLowerCase().includes(q));
  paletteIndex = 0;
  paletteList.innerHTML = "";

  let group = "";
  paletteResults.forEach((command, index) => {
    if (command.group !== group) {
      group = command.group;
      const heading = document.createElement("div");
      heading.className = "palette-group";
      heading.textContent = group;
      paletteList.appendChild(heading);
    }
    const item = document.createElement("button");
    item.type = "button";
    item.className = "palette-item" + (index === 0 ? " active" : "");
    item.innerHTML = '<span class="p-ico"><svg class="icon icon-sm"><use href="#' + command.icon + '"/></svg></span><span><b>' + command.label + '</b><small>' + command.hint + '</small></span>';
    item.addEventListener("click", event => {
      event.preventDefault();
      runCommand(index);
    });
    paletteList.appendChild(item);
  });

  if (!paletteResults.length) {
    paletteList.innerHTML = '<p class="muted" style="padding:14px">No matches. Try "alert", "overlay" or "test".</p>';
  }
}

function highlightPalette() {
  paletteList.querySelectorAll(".palette-item").forEach((el, index) => el.classList.toggle("active", index === paletteIndex));
}

function runCommand(index) {
  const command = paletteResults[index];
  if (!command) return;
  closePalette();
  setTimeout(command.run, 40);
}

paletteInput.addEventListener("input", () => renderPalette(paletteInput.value));
paletteInput.addEventListener("keydown", event => {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    paletteIndex = Math.min(paletteResults.length - 1, paletteIndex + 1);
    highlightPalette();
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    paletteIndex = Math.max(0, paletteIndex - 1);
    highlightPalette();
  } else if (event.key === "Enter") {
    event.preventDefault();
    runCommand(paletteIndex);
  } else if (event.key === "Escape") {
    closePalette();
  }
});
paletteOverlay.addEventListener("click", event => {
  if (event.target === paletteOverlay) closePalette();
});
document.getElementById("open-palette").addEventListener("click", event => {
  event.preventDefault();
  openPalette();
});

// ---------- Notifications ----------
const notifBtn = document.getElementById("notif-btn");
const notifPanel = document.getElementById("notif-panel");

notifBtn.addEventListener("click", event => {
  event.preventDefault();
  notifPanel.hidden = !notifPanel.hidden;
  if (!notifPanel.hidden) document.getElementById("notif-dot").hidden = true;
});

document.addEventListener("click", event => {
  if (!notifPanel.hidden && !event.target.closest(".notif-wrap")) notifPanel.hidden = true;
});

notifPanel.querySelectorAll("[data-screen]").forEach(item =>
  item.addEventListener("click", event => {
    event.preventDefault();
    notifPanel.hidden = true;
    showScreen(item.dataset.screen);
  })
);

// ---------- Setup checklist ----------
const setupTest = document.getElementById("setup-test");
setupTest.addEventListener("click", event => {
  event.preventDefault();
  document.querySelector('[data-test="gift"]').click();
  setupTest.classList.add("done");
  setupTest.querySelector(".s-check").textContent = "✓";
  setupTest.querySelector("b").textContent = "Test complete";
  setupTest.querySelector("small").textContent = "A test gift reached the overlay";
  setupTest.disabled = true;
  document.getElementById("setup-progress").textContent = "4 of 4 done";
});

// ---------- Voice library ----------
const VOICE_PACKS = [
  { id: "us", name: "Piper · English (US)", meta: "4 of 14 voices installed · 68 MB", installed: true, voices: [["Amy", "English (US) · local · fast"], ["Ryan", "English (US) · local · deep"], ["Lessac", "English (US) · local"], ["LJSpeech", "English (US) · local"]] },
  { id: "uk", name: "Piper · English (UK)", meta: "1 of 8 voices installed · 40 MB", installed: true, voices: [["Cori", "English (UK) · local"], ["Alan", "English (UK) · local"]] },
  { id: "es", name: "Piper · Spanish", meta: "1 of 6 voices installed · 30 MB", installed: true, voices: [["Sofia", "Spanish · local"]] },
  { id: "win", name: "Windows voices", meta: "System voices · installed with Windows", installed: true, voices: [["David", "Windows voice"]] },
  { id: "de", name: "Piper · German", meta: "6 voices · 32 MB", installed: false, voices: [["Anna", "German · local"], ["Karl", "German · local"]] },
  { id: "fr", name: "Piper · French", meta: "5 voices · 26 MB", installed: false, voices: [["Gilles", "French · local"], ["Siwis", "French · local"]] },
  { id: "kokoro", name: "Kokoro · HQ", meta: "20 voices · 310 MB", installed: false, voices: [["Heart", "English (US) · HQ"], ["Bella", "English (US) · HQ"], ["Nicole", "English (US) · HQ"], ["Adam", "English (US) · HQ"]] }
];

const vlibOverlay = document.getElementById("vlib-overlay");
const vlibList = document.getElementById("vlib-list");

function renderVoicePacks() {
  vlibList.innerHTML = "";
  VOICE_PACKS.forEach(pack => {
    const row = document.createElement("div");
    row.className = "vlib-row";

    const icon = document.createElement("span");
    icon.className = "vlib-ico";
    icon.textContent = pack.id === "kokoro" ? "HQ" : "◉";

    const info = document.createElement("div");
    info.className = "vlib-info";
    info.innerHTML = "<b>" + pack.name + "</b><small>" + pack.meta + "</small>";

    const action = document.createElement("div");
    action.className = "vlib-action";

    if (pack.downloading) {
      const bar = document.createElement("div");
      bar.className = "vlib-bar";
      const fill = document.createElement("i");
      fill.style.width = pack.progress + "%";
      bar.appendChild(fill);
      const pct = document.createElement("small");
      pct.textContent = pack.progress + "%";
      action.append(bar, pct);
    } else if (pack.installed) {
      const preview = document.createElement("button");
      preview.type = "button";
      preview.className = "play sm";
      preview.title = "Preview " + pack.voices[0][0];
      preview.setAttribute("aria-label", "Preview " + pack.voices[0][0]);
      preview.innerHTML = '<svg class="icon"><use href="#i-play"/></svg>';
      preview.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        toggleVoice(pack.voices[0][0], labText());
      });
      action.appendChild(preview);

      const pill = document.createElement("span");
      pill.className = "pill";
      pill.textContent = "Installed";
      action.appendChild(pill);
    } else {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.textContent = "Download";
      button.addEventListener("click", event => {
        event.preventDefault();
        startPackDownload(pack);
      });
      action.appendChild(button);
    }

    row.append(icon, info, action);
    vlibList.appendChild(row);
  });
}

function startPackDownload(pack) {
  pack.downloading = true;
  pack.progress = 0;
  renderVoicePacks();
  const timer = setInterval(() => {
    pack.progress = Math.min(100, pack.progress + 5 + Math.floor(Math.random() * 7));
    if (pack.progress >= 100) {
      clearInterval(timer);
      pack.downloading = false;
      pack.installed = true;
      pack.voices.forEach(([name, sub]) => addVoiceRow(name, sub));
      fillVoiceSelects();
      renderVoicePacks();
      toast(pack.name + " installed");
      return;
    }
    renderVoicePacks();
  }, 90);
}

function addVoiceRow(name, sub) {
  if ([...document.querySelectorAll(".voice .item-title")].some(el => el.textContent === name)) return;
  const list = document.querySelector(".voice-list");
  const row = document.createElement("div");
  row.className = "voice";
  row.dataset.voice = name;
  row.innerHTML = '<button class="play" aria-label="Play"><svg class="icon"><use href="#i-play"/></svg></button><div><div class="item-title">' + name + '</div><div class="item-sub">' + sub + '</div></div><div class="wave" data-wave></div>';
  const wave = row.querySelector("[data-wave]");
  for (let i = 0; i < 14; i++) {
    const bar = document.createElement("span");
    bar.style.height = 5 + Math.round(Math.random() * 11) + "px";
    bar.style.animationDelay = (i * 0.09).toFixed(2) + "s";
    bar.style.animationDuration = (1.2 + (i % 4) * 0.25).toFixed(2) + "s";
    wave.appendChild(bar);
  }
  list.appendChild(row);
}

const defaultSelects = ["voice-chat", "voice-gifts", "voice-follows", "voice-subs", "voice-shares", "welcome-voice"].map(id => document.getElementById(id));

let voiceReady = false;

function voiceNames() {
  return [...document.querySelectorAll(".voice .item-title")]
    .map(el => el.textContent)
    .filter(name => name !== "Your voice" || voiceReady);
}

function fillAlertVoice() {
  const select = document.getElementById("alert-voice");
  if (!select) return;
  const current = select.value;
  const fallback = (document.getElementById("voice-gifts") || {}).value || "Amy";
  select.innerHTML = "";
  select.appendChild(option("Use event default (" + fallback + ")", "Use event default (" + fallback + ")"));
  voiceNames().forEach(name => select.appendChild(option(name, name)));
  if (ttsVoices.length) {
    const group = document.createElement("optgroup");
    group.label = "Windows voices";
    const existing = new Set([...select.options].map(item => item.value));
    ttsVoices.forEach(name => {
      if (!existing.has(name)) {
        group.appendChild(option(name, name));
        existing.add(name);
      }
    });
    if (group.children.length) select.appendChild(group);
  }
  const local = localVoices.filter(voice => voice.installed && voice.engine !== "sapi" && featureEnabled("localVoices"));
  if (local.length) {
    const group = document.createElement("optgroup");
    group.label = "Local voices";
    const existing = new Set([...select.options].map(item => item.value));
    local.forEach(voice => {
      if (!existing.has(voice.id)) {
        const prefix = voice.engine === "piper" ? "Piper — " : "Kokoro — ";
        group.appendChild(option(prefix + voice.name, voice.id));
        existing.add(voice.id);
      }
    });
    if (group.children.length) select.appendChild(group);
  }
  if ([...select.options].some(item => item.value === current)) select.value = current;
}

function fillVoiceSelects(preserve = true) {
  const names = voiceNames();
  defaultSelects.forEach(select => {
    const current = preserve ? select.value : "";
    select.innerHTML = names.map(name => "<option>" + name + "</option>").join("");
    if (current && names.includes(current)) select.value = current;
  });
  fillAlertVoice();
}

function openVoiceLibrary() {
  vlibOverlay.hidden = false;
  renderVoicePacks();
}

function closeVoiceLibrary() {
  vlibOverlay.hidden = true;
}

fillVoiceSelects(false);
document.getElementById("voice-chat").value = "Amy";
document.getElementById("voice-gifts").value = "Ryan";
document.getElementById("voice-follows").value = "Amy";
document.getElementById("voice-subs").value = "Sofia";
document.getElementById("voice-shares").value = "Amy";
if (document.getElementById("welcome-voice")) document.getElementById("welcome-voice").value = "Amy";
fillAlertVoice();

document.getElementById("voice-manage").addEventListener("click", event => {
  event.preventDefault();
  openVoiceLibrary();
});
document.getElementById("voice-add").addEventListener("click", event => {
  event.preventDefault();
  openVoiceLibrary();
});
document.getElementById("vlib-close").addEventListener("click", event => {
  event.preventDefault();
  closeVoiceLibrary();
});
vlibOverlay.addEventListener("click", event => {
  if (event.target === vlibOverlay) closeVoiceLibrary();
});

// ---------- Record your own voice ----------
const recOverlay = document.getElementById("rec-overlay");
const recBody = document.getElementById("rec-body");
let recInterval = null;
let recStream = null;
let recRecorder = null;
let recChunks = [];
let recAudioCtx = null;
let recAnalyser = null;
let recRAF = null;
let recProcessTimer = null;
let recSeconds = 0;
let recLevels = [];
let recordedVoiceUrl = null;
let recordedVoiceDuration = 0;
let recPlayback = null;

function openRecorder() {
  stopVoice();
  recOverlay.hidden = false;
  renderRecIntro();
}

function teardownRecording() {
  clearInterval(recInterval);
  clearTimeout(recProcessTimer);
  recInterval = null;
  recProcessTimer = null;
  if (recRAF) cancelAnimationFrame(recRAF);
  recRAF = null;
  if (recRecorder) {
    recRecorder.ondataavailable = null;
    recRecorder.onstop = null;
    if (recRecorder.state !== "inactive") {
      try { recRecorder.stop(); } catch (error) { /* already stopped */ }
    }
    recRecorder = null;
  }
  if (recStream) {
    recStream.getTracks().forEach(track => track.stop());
    recStream = null;
  }
  if (recAudioCtx) {
    recAudioCtx.close().catch(() => {});
    recAudioCtx = null;
  }
  recAnalyser = null;
}

function closeRecorder() {
  if (recPlayback) {
    recPlayback.pause();
    recPlayback = null;
  }
  teardownRecording();
  recOverlay.hidden = true;
}

function formatTake(seconds) {
  const value = Math.max(0, Math.round(seconds));
  return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
}

function renderRecIntro() {
  recBody.innerHTML =
    '<p class="muted">Read this phrase in your normal voice. A quiet room helps.</p>' +
    '<div class="rec-quote">"Hey everyone, welcome in. I am really glad you are here tonight. Let us have some fun."</div>' +
    '<label class="rec-check"><input type="checkbox" id="rec-consent">This is my own voice and I agree to use it.</label>' +
    '<p class="rec-note" style="margin-top:10px">Recording and the cloned voice stay on this PC. You can delete it at any time.</p>' +
    '<div class="rec-actions"><button class="btn btn-primary" id="rec-start">Start recording</button></div>';
  document.getElementById("rec-start").addEventListener("click", event => {
    event.preventDefault();
    if (!document.getElementById("rec-consent").checked) {
      toast("Confirm that this is your own voice first");
      return;
    }
    startRecording();
  });
}

async function startRecording() {
  teardownRecording();
  recChunks = [];
  recSeconds = 0;
  recLevels = [];

  recBody.innerHTML =
    '<div class="rec-mic recording"><svg class="icon" style="width:30px;height:30px"><use href="#i-mic"/></svg></div>' +
    '<div class="rec-timer">Connecting</div>' +
    '<p class="muted" style="text-align:center">Waiting for the microphone. Allow access if your browser asks.</p>';

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    renderRecError({ name: "NotSupportedError" });
    return;
  }

  try {
    recStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
  } catch (error) {
    renderRecError(error);
    return;
  }

  if (recOverlay.hidden) {
    recStream.getTracks().forEach(track => track.stop());
    recStream = null;
    return;
  }

  const mimeTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
  const mimeType = window.MediaRecorder ? mimeTypes.find(type => MediaRecorder.isTypeSupported(type)) : null;

  try {
    recRecorder = mimeType ? new MediaRecorder(recStream, { mimeType }) : new MediaRecorder(recStream);
  } catch (error) {
    renderRecError({ name: "NotSupportedError" });
    return;
  }

  recRecorder.ondataavailable = event => {
    if (event.data && event.data.size) recChunks.push(event.data);
  };
  recRecorder.onstop = finalizeRecording;
  try {
    recRecorder.start(120);
  } catch (error) {
    renderRecError({ name: "NotSupportedError" });
    return;
  }

  recBody.innerHTML =
    '<div class="rec-mic recording"><svg class="icon" style="width:30px;height:30px"><use href="#i-mic"/></svg></div>' +
    '<div class="rec-take">Recording · take 1</div>' +
    '<div class="rec-timer" id="rec-timer">0:00</div>' +
    '<div class="rec-wave live" id="rec-wave"></div>' +
    '<p class="muted" style="text-align:center">Read the line naturally. It stops at 30 seconds.</p>' +
    '<div class="rec-actions"><button class="btn" id="rec-cancel">Cancel</button><button class="btn btn-primary" id="rec-stop">Stop recording</button></div>';

  const wave = document.getElementById("rec-wave");
  for (let i = 0; i < 24; i++) {
    const bar = document.createElement("span");
    bar.style.height = "5px";
    wave.appendChild(bar);
  }

  setupRecorderLevels();

  clearInterval(recInterval);
  recInterval = setInterval(() => {
    recSeconds++;
    const timer = document.getElementById("rec-timer");
    if (timer) timer.textContent = formatTake(recSeconds);
    if (recSeconds >= 30) stopRecording();
  }, 1000);

  document.getElementById("rec-cancel").addEventListener("click", event => {
    event.preventDefault();
    closeRecorder();
  });
  document.getElementById("rec-stop").addEventListener("click", event => {
    event.preventDefault();
    stopRecording();
  });
}

function setupRecorderLevels() {
  try {
    recAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
    recAudioCtx.resume().catch(() => {});
    const source = recAudioCtx.createMediaStreamSource(recStream);
    recAnalyser = recAudioCtx.createAnalyser();
    recAnalyser.fftSize = 64;
    recAnalyser.smoothingTimeConstant = 0.72;
    source.connect(recAnalyser);
    const data = new Uint8Array(recAnalyser.frequencyBinCount);

    const tick = () => {
      if (!recAnalyser || recOverlay.hidden) return;
      recAnalyser.getByteFrequencyData(data);
      const bars = recBody.querySelectorAll(".rec-wave span");
      const step = Math.max(1, Math.floor(data.length / (bars.length || 1)));
      recLevels = [];
      bars.forEach((bar, index) => {
        const level = 6 + (data[index * step] / 255) * 32;
        recLevels.push(level);
        bar.style.height = level + "px";
      });
      recRAF = requestAnimationFrame(tick);
    };
    tick();
  } catch (error) {
    recAnalyser = null;
  }
}

function stopRecording() {
  clearInterval(recInterval);
  recInterval = null;
  if (!recRecorder || recRecorder.state === "inactive") return;
  recRecorder.stop();
  recBody.innerHTML =
    '<div class="rec-mic"><svg class="icon" style="width:30px;height:30px"><use href="#i-mic"/></svg></div>' +
    '<div class="rec-timer">Processing</div>' +
    '<p class="muted" style="text-align:center">Building your voice on this PC. This can take a moment.</p>';
}

function finalizeRecording() {
  if (recOverlay.hidden) {
    teardownRecording();
    return;
  }

  const type = (recRecorder && recRecorder.mimeType) || "audio/webm";
  const blob = new Blob(recChunks, { type });
  recChunks = [];

  if (recStream) {
    recStream.getTracks().forEach(track => track.stop());
    recStream = null;
  }
  if (recAudioCtx) {
    recAudioCtx.close().catch(() => {});
    recAudioCtx = null;
  }
  if (recRAF) cancelAnimationFrame(recRAF);
  recRAF = null;
  recAnalyser = null;
  recRecorder = null;

  if (!blob.size) {
    renderRecError({ name: "NoAudioError" });
    return;
  }

  if (recPlayback) {
    recPlayback.pause();
    recPlayback = null;
  }
  if (recordedVoiceUrl) URL.revokeObjectURL(recordedVoiceUrl);
  recordedVoiceUrl = URL.createObjectURL(blob);
  recordedVoiceDuration = recSeconds;

  clearTimeout(recProcessTimer);
  recProcessTimer = setTimeout(() => {
    if (!recOverlay.hidden) renderRecReady();
  }, 900);
}

function renderRecError(error) {
  teardownRecording();
  const name = (error && error.name) || "";
  let message = "The microphone could not start. Close other apps using it and try again.";
  if (name === "NotAllowedError" || name === "SecurityError") {
    message = "Microphone access was blocked. Allow it in your browser's address bar, then try again.";
  } else if (name === "NotFoundError") {
    message = "No microphone was found. Plug one in and try again.";
  } else if (name === "NotSupportedError") {
    message = "This browser cannot record audio. Try Chrome or Edge.";
  } else if (name === "NoAudioError") {
    message = "No audio was captured. Check the microphone level and try again.";
  }

  recBody.innerHTML =
    '<div class="rec-mic"><svg class="icon" style="width:30px;height:30px"><use href="#i-mic"/></svg></div>' +
    '<div class="rec-timer">No mic</div>' +
    '<div class="rec-error">' + message + '</div>' +
    '<p class="rec-note" style="margin-top:10px">Audio is processed on this PC and is never uploaded.</p>' +
    '<div class="rec-actions"><button class="btn" id="rec-back">Back</button><button class="btn btn-primary" id="rec-retry">Try again</button></div>';

  document.getElementById("rec-retry").addEventListener("click", event => {
    event.preventDefault();
    startRecording();
  });
  document.getElementById("rec-back").addEventListener("click", event => {
    event.preventDefault();
    renderRecIntro();
  });
}

function updateYourVoiceRow() {
  const row = findVoiceRow("Your voice");
  if (row) {
    row.dataset.voice = "Your voice";
    const sub = row.querySelector(".item-sub");
    if (sub) sub.textContent = "Ready · your take";
  }
  const chip = document.querySelector('.lab-chip[data-lab="Your voice"] small');
  if (chip) chip.textContent = "Ready · " + formatTake(recordedVoiceDuration) + " take";
}

function renderRecReady() {
  voiceReady = true;
  updateYourVoiceRow();
  fillVoiceSelects();
  fillAlertVoice();

  recBody.innerHTML =
    '<div class="rec-mic"><svg class="icon" style="width:30px;height:30px"><use href="#i-mic"/></svg></div>' +
    '<div class="rec-take">Your take · ' + formatTake(recordedVoiceDuration) + '</div>' +
    '<div class="rec-timer">Ready</div>' +
    '<div class="rec-wave playback" id="rec-playback-wave"></div>' +
    '<p class="muted" style="text-align:center">Preview the take, then use it for alerts and chat.</p>' +
    '<div class="rec-actions"><button class="btn" id="rec-again">Record again</button><button class="btn" id="rec-sample">Hear it back</button><button class="btn btn-primary" id="rec-use">Use it</button></div>';

  const wave = document.getElementById("rec-playback-wave");
  const levels = recLevels.length ? recLevels : Array.from({ length: 24 }, (_, index) => 8 + Math.abs(Math.sin(index * 0.7)) * 18);
  levels.forEach((height, index) => {
    const bar = document.createElement("span");
    bar.style.height = height + "px";
    bar.style.animationDelay = (index * 0.045).toFixed(2) + "s";
    wave.appendChild(bar);
  });

  document.getElementById("rec-sample").addEventListener("click", event => {
    event.preventDefault();
    if (!recordedVoiceUrl) return;
    if (recPlayback) {
      recPlayback.pause();
      recPlayback.currentTime = 0;
      recPlayback = null;
      wave.classList.remove("playing");
      setLabStatus("Ready");
      return;
    }
    recPlayback = new Audio(recordedVoiceUrl);
    wave.classList.add("playing");
    setLabStatus("Playing your take");
    recPlayback.addEventListener("ended", () => {
      wave.classList.remove("playing");
      recPlayback = null;
      setLabStatus("Ready");
    });
    recPlayback.addEventListener("error", () => {
      wave.classList.remove("playing");
      recPlayback = null;
      setLabStatus("Ready");
      toast("Could not play the recording");
    });
    recPlayback.play().catch(() => toast("The browser blocked playback"));
  });

  document.getElementById("rec-again").addEventListener("click", event => {
    event.preventDefault();
    if (recPlayback) {
      recPlayback.pause();
      recPlayback = null;
    }
    startRecording();
  });

  document.getElementById("rec-use").addEventListener("click", event => {
    event.preventDefault();
    const status = document.getElementById("your-voice-status");
    if (status) status.textContent = "Ready · " + formatTake(recordedVoiceDuration) + " recorded on this PC";
    voiceReady = true;
    fillVoiceSelects();
    fillAlertVoice();
    closeRecorder();
    toast("Your voice is ready to use");
  });
}

document.getElementById("record").addEventListener("click", event => {
  event.preventDefault();
  openRecorder();
});

document.getElementById("rec-close").addEventListener("click", event => {
  event.preventDefault();
  closeRecorder();
});
recOverlay.addEventListener("click", event => {
  if (event.target === recOverlay) closeRecorder();
});

// ---------- Welcome behavior ----------
const WELCOME_SAMPLES = {
  new: { name: "sam", greeting: "Welcome in", visits: 1, label: "new viewers" },
  returning: { name: "Kofi", greeting: "Welcome back", visits: 14, label: "returning viewers" },
  follower: { name: "zoe", greeting: "Thanks for the follow", visits: 3, label: "new followers" },
  firstchat: { name: "ana", greeting: "Welcome in", visits: 4, label: "first-time chatters" }
};
const WELCOME_AUDIENCE_LABELS = { new: "New viewer", returning: "Returning viewer", follower: "New follower", firstchat: "First chat" };
const welcomeState = { new: "both", returning: "both", follower: "chat", firstchat: "tts" };
const welcomeCard = document.getElementById("welcome-card");
const welcomeMaster = document.getElementById("welcome-master");
const welcomeSummary = document.getElementById("welcome-summary");
const welcomeTts = document.getElementById("welcome-tts");
const welcomeChat = document.getElementById("welcome-chat");
const welcomeWho = document.getElementById("welcome-preview-who");
const welcomePreviewLabels = new Map([...welcomeWho.options].map(option => [option.value, option.textContent]));
const welcomeVoiceSelect = document.getElementById("welcome-voice");
const welcomeVoicePreview = document.getElementById("welcome-voice-preview");
const welcomeChatPreview = document.getElementById("welcome-chat-preview");
const welcomePreviewLive = document.getElementById("welcome-preview-live");

function renderWelcomeTemplate(template, sample) {
  return template
    .replace(/\{name\}/gi, sample.name)
    .replace(/\{greeting\}/gi, sample.greeting)
    .replace(/\{visits\}/gi, String(sample.visits));
}

function stripEmoji(text) {
  return text
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function welcomeModeOn(mode, channel) {
  return mode === channel || mode === "both";
}

function updateWelcomeSummary() {
  if (!welcomeMaster.checked) {
    welcomeSummary.textContent = "Paused";
    welcomeSummary.classList.add("off");
    return;
  }
  welcomeSummary.classList.remove("off");
  const modes = Object.values(welcomeState);
  const voices = modes.filter(mode => welcomeModeOn(mode, "tts")).length;
  const chats = modes.filter(mode => welcomeModeOn(mode, "chat")).length;
  welcomeSummary.textContent = voices || chats ? voices + " voice · " + chats + " chat" : "All off";
}

function updateWelcomePreview() {
  if (welcomePreviewLive) welcomePreviewLive.hidden = true;
  welcomeWho.querySelectorAll("option").forEach(option => {
    if (welcomePreviewLabels.has(option.value)) option.textContent = welcomePreviewLabels.get(option.value);
  });
  const sample = WELCOME_SAMPLES[welcomeWho.value];
  const mode = welcomeState[welcomeWho.value];
  const paused = !welcomeMaster.checked;
  const ttsOn = !paused && welcomeModeOn(mode, "tts");
  const chatOn = !paused && welcomeModeOn(mode, "chat");
  const ttsText = stripEmoji(renderWelcomeTemplate(welcomeTts.value, sample));
  const chatText = renderWelcomeTemplate(welcomeChat.value, sample);

  welcomeVoicePreview.classList.toggle("off", !ttsOn);
  welcomeChatPreview.classList.toggle("off", !chatOn);
  welcomeVoicePreview.querySelector("p").textContent = paused
    ? "Welcomes are paused."
    : ttsOn
      ? (ttsText || "Add a spoken welcome.")
      : "Voice is off for " + sample.label + ".";
  welcomeChatPreview.querySelector("p").textContent = paused
    ? "Chat welcomes are paused."
    : chatOn
      ? (chatText || "Add a chat welcome.")
      : "Chat is off for " + sample.label + ".";
}

function updateWelcomeCounts() {
  [[welcomeTts, 200, "welcome-tts-count"], [welcomeChat, 150, "welcome-chat-count"]].forEach(([input, max, id]) => {
    const counter = document.getElementById(id);
    if (counter) counter.textContent = input.value.length + "/" + max;
    input.classList.toggle("over", input.value.length > max);
  });
}

function refreshWelcome() {
  updateWelcomeSummary();
  updateWelcomeCounts();
  updateWelcomePreview();
}

document.querySelectorAll(".seg[data-audience]").forEach(group => {
  group.querySelectorAll("button").forEach(button => {
    button.addEventListener("click", event => {
      event.preventDefault();
      const audience = group.dataset.audience;
      welcomeState[audience] = button.dataset.val;
      group.querySelectorAll("button").forEach(item => {
        const on = item === button;
        item.classList.toggle("on", on);
        item.setAttribute("aria-pressed", String(on));
      });
      refreshWelcome();
    });
  });
});

welcomeMaster.addEventListener("change", () => {
  welcomeCard.classList.toggle("off", !welcomeMaster.checked);
  refreshWelcome();
});

[welcomeTts, welcomeChat].forEach(input => {
  input.addEventListener("input", refreshWelcome);
});

document.querySelectorAll(".token").forEach(tokenButton => {
  tokenButton.addEventListener("click", event => {
    event.preventDefault();
    const token = tokenButton.dataset.token;
    const field = tokenButton.closest(".welcome-field");
    const input = (field && field.querySelector(".input")) || welcomeChat;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    input.value = input.value.slice(0, start) + token + input.value.slice(end);
    input.focus();
    input.selectionStart = input.selectionEnd = start + token.length;
    refreshWelcome();
  });
});

welcomeWho.addEventListener("change", updateWelcomePreview);

document.getElementById("welcome-play").addEventListener("click", event => {
  event.preventDefault();
  if (!welcomeMaster.checked) {
    toast("Welcomes are paused");
    return;
  }
  const sample = WELCOME_SAMPLES[welcomeWho.value];
  const text = stripEmoji(renderWelcomeTemplate(welcomeTts.value, sample)) || "Welcome in!";
  toggleVoice(welcomeVoiceSelect.value || "Amy", text);
});

// The live connector calls this for a member join, first chat or follow:
// handleWelcomeEvent("new" | "returning" | "follower" | "firstchat", viewer)
const welcomedUsers = new Set();
let lastWelcomeAt = 0;

function welcomeChannelLabel(mode) {
  if (mode === "both") return "voice + chat";
  if (mode === "tts") return "voice";
  if (mode === "chat") return "chat";
  return "off";
}

function welcomeGapMs() {
  const value = document.getElementById("welcome-gap").value;
  return (parseInt(value, 10) || 8) * 1000;
}

function addRecentWelcome(user, audience, mode) {
  const list = document.querySelector(".welcome-recent");
  if (!list) return;

  const displayName = user.displayName || user.name;
  const row = document.createElement("div");
  row.className = "recent-row";

  const avatar = document.createElement("span");
  avatar.className = "avatar sm";
  if (user.avatarUrl) {
    const image = document.createElement("img");
    image.src = user.avatarUrl;
    image.alt = "";
    image.loading = "lazy";
    image.addEventListener("error", () => {
      image.remove();
      avatar.textContent = displayName.charAt(0).toUpperCase();
    });
    avatar.appendChild(image);
  } else {
    avatar.textContent = displayName.charAt(0).toUpperCase();
  }

  const info = document.createElement("div");
  const name = document.createElement("b");
  name.textContent = displayName;
  const detail = document.createElement("small");
  detail.textContent = WELCOME_AUDIENCE_LABELS[audience] + " · " + welcomeChannelLabel(mode);
  info.append(name, detail);

  const time = document.createElement("span");
  time.className = "item-sub";
  time.textContent = "now";

  const ok = document.createElement("span");
  ok.className = "recent-ok";
  ok.textContent = "✓";

  row.append(avatar, info, time, ok);
  const header = list.firstElementChild;
  if (header) header.insertAdjacentElement("afterend", row);
  else list.appendChild(row);

  const rows = list.querySelectorAll(".recent-row");
  if (rows.length > 4) rows[rows.length - 1].remove();
}

function handleWelcomeEvent(audience, user, options = {}) {
  if (!welcomeMaster.checked) {
    return { ok: false, message: "Welcomes are paused" };
  }

  const mode = welcomeState[audience];
  if (!mode || mode === "off") {
    return { ok: false, message: "Welcomes are off for " + user.label };
  }

  const key = String(user.id || user.name).toLowerCase();
  if (!options.ignoreHistory && welcomedUsers.has(key)) {
    return { ok: false, message: user.name + " was already welcomed this stream" };
  }

  if (!options.bypassLimit && Date.now() - lastWelcomeAt < welcomeGapMs()) {
    const wait = Math.ceil((welcomeGapMs() - (Date.now() - lastWelcomeAt)) / 1000);
    return { ok: false, message: "Holding welcomes for another " + wait + "s" };
  }

  const voiceOn = welcomeModeOn(mode, "tts");
  const chatOn = welcomeModeOn(mode, "chat");
  const ttsText = stripEmoji(renderWelcomeTemplate(welcomeTts.value, user)) || "Welcome in!";
  const chatText = renderWelcomeTemplate(welcomeChat.value, user) || "Welcome in!";

  if (chatOn && chatText.length > 150) {
    return { ok: false, message: "Chat welcome is over 150 characters" };
  }

  if (!options.ignoreHistory) welcomedUsers.add(key);
  if (!options.bypassLimit) lastWelcomeAt = Date.now();
  if (welcomeWho.value !== audience) {
    welcomeWho.value = audience;
    updateWelcomePreview();
  }

  if (welcomeVoicePreview) {
    welcomeVoicePreview.classList.toggle("off", !voiceOn);
    welcomeVoicePreview.querySelector("p").textContent = voiceOn ? ttsText : "Voice is off for " + user.label + ".";
  }
  if (welcomeChatPreview) {
    welcomeChatPreview.classList.toggle("off", !chatOn);
    welcomeChatPreview.querySelector("p").textContent = chatOn ? chatText : "Chat is off for " + user.label + ".";
  }
  if (welcomePreviewLive) {
    welcomePreviewLive.hidden = !!options.bypassLimit && !options.replay;
    welcomePreviewLive.textContent = options.replay ? "Replay" : "Live event";
  }
  if (!options.bypassLimit || options.replay) {
    const selectedOption = welcomeWho.selectedOptions[0];
    if (selectedOption) selectedOption.textContent = WELCOME_AUDIENCE_LABELS[audience] + " · " + (user.displayName || user.name);
  }

  if (voiceOn && !options.silent) {
    playVoice(welcomeVoiceSelect.value || "Amy", ttsText);
  }

  if (chatOn) {
    welcomeChatPreview.classList.remove("sent");
    void welcomeChatPreview.offsetWidth;
    welcomeChatPreview.classList.add("sent");
  }

  if (!options.replay) addRecentWelcome(user, audience, mode);

  return {
    ok: true,
    message: "Welcomed " + user.name + " with " + welcomeChannelLabel(mode),
    mode,
    voiceOn,
    chatOn,
    ttsText,
    chatText
  };
}

window.handleWelcomeEvent = handleWelcomeEvent;

// Connector entry points: the live engine calls these from TikTok events.
const seenChatters = new Set();

function handleViewerJoin(viewer, options) {
  return handleWelcomeEvent(viewer.returning ? "returning" : "new", viewer, options);
}

function handleViewerChat(viewer, options) {
  const key = String(viewer.id || viewer.name).toLowerCase();
  if (!options?.ignoreHistory && seenChatters.has(key)) {
    return { ok: false, message: viewer.name + " has already chatted this stream" };
  }
  if (!options?.ignoreHistory) seenChatters.add(key);
  return handleWelcomeEvent("firstchat", viewer, options);
}

function handleViewerFollow(viewer, options) {
  return handleWelcomeEvent("follower", viewer, options);
}

window.welcomeEvents = {
  join: handleViewerJoin,
  chat: handleViewerChat,
  follow: handleViewerFollow
};

document.getElementById("welcome-run").addEventListener("click", event => {
  event.preventDefault();
  const audience = welcomeWho.value;
  const result = handleWelcomeEvent(audience, WELCOME_SAMPLES[audience], { bypassLimit: true });
  if (!result.ok) {
    toast(result.message);
    return;
  }
  const stamp = document.getElementById("welcome-last-test");
  if (stamp) stamp.textContent = "Test complete";
  toast(result.message);
});

refreshWelcome();

// ---------- Live bridge ----------
const liveChips = [...document.querySelectorAll("[data-live-chip]")];
const liveLabels = [...document.querySelectorAll("[data-live-label]")];
const previewBanner = document.getElementById("preview-banner");
let liveSocket = null;
let liveRetryTimer = null;
let liveStatus = null;
let liveStats = null;
let announcedLive = false;
let consoleSubscribed = false;

function setLiveChip(state, label) {
  liveChips.forEach(chip => {
    chip.classList.toggle("connecting", state === "connecting" || state === "starting");
    chip.classList.toggle("offline", state === "offline" || state === "preview" || state === "error");
  });
  liveLabels.forEach(node => {
    node.textContent = label;
  });
}

function setPreviewBanner(text, live = false) {
  if (!previewBanner) return;
  previewBanner.textContent = text;
  previewBanner.classList.toggle("live", live);
}

function renderLiveBanner() {
  if (!liveStatus) return;

  if (liveStatus.state !== "live") {
    if (liveStatus.state === "connecting" || liveStatus.state === "starting") {
      setPreviewBanner(`Connecting to @${liveStatus.username}…`);
    } else if (liveStatus.state === "reconnecting") {
      setPreviewBanner(`Reconnecting to @${liveStatus.username}…`);
    } else if (liveStatus.state === "offline") {
      setPreviewBanner(`@${liveStatus.username} is offline. The bridge is waiting.`);
    } else if (liveStatus.state === "error") {
      setPreviewBanner(`TikTok connection error: ${liveStatus.message || "unknown"}`);
    }
    return;
  }

  const parts = ["LIVE", "@" + liveStatus.username];
  if (liveStatus.title) parts.push(liveStatus.title);
  if (liveStatus.viewers) parts.push(liveStatus.viewers.toLocaleString() + " viewers");
  if (liveStats?.total) parts.push(liveStats.total.toLocaleString() + " events");
  setPreviewBanner(parts.join(" · "), true);
  updateHomeLive();
}

function updateHomeLive() {
  const viewers = document.getElementById("home-viewers");
  if (viewers) {
    viewers.textContent = liveStatus?.viewers ? liveStatus.viewers.toLocaleString() : "—";
  }

  const uptime = document.getElementById("home-uptime");
  if (uptime) {
    if (liveStatus?.state === "live" && liveStatus.startedAt) {
      const minutes = Math.max(0, Math.floor((Date.now() - liveStatus.startedAt) / 60000));
      uptime.textContent = minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} m` : `${minutes} m`;
    } else {
      uptime.textContent = "—";
    }
  }
}

function setLiveStatus(next) {
  liveStatus = { ...(liveStatus || {}), ...next };

  if (liveStatus.state === "live") {
    setLiveChip("live", "LIVE");
    if (!announcedLive) {
      announcedLive = true;
      toast(`Connected to @${liveStatus.username}`);
    }
  } else if (liveStatus.state === "connecting" || liveStatus.state === "starting" || liveStatus.state === "reconnecting") {
    setLiveChip("connecting", "CONNECTING");
  } else {
    setLiveChip("offline", "OFFLINE");
  }

  renderLiveBanner();
}

function liveUserFromMessage(message) {
  const user = message.user || {};
  const uniqueId = user.uniqueId || "";
  const nickname = user.nickname || uniqueId;
  if (!uniqueId && !nickname) return null;
  return {
    id: uniqueId || nickname,
    name: nickname,
    displayName: nickname,
    avatarUrl: user.profilePictureUrl || "",
    visits: message.visits || 1
  };
}

function pulseWelcomeCard() {
  if (!welcomeCard) return;
  welcomeCard.classList.remove("pulse");
  void welcomeCard.offsetWidth;
  welcomeCard.classList.add("pulse");
  setTimeout(() => welcomeCard.classList.remove("pulse"), 1200);
}

function handleLiveWelcome(message) {
  const base = liveUserFromMessage(message);
  if (!base) return;
  let result = null;

  if (message.kind === "join") {
    const returning = !!message.returning;
    result = welcomeEvents.join({
      ...base,
      returning,
      greeting: returning ? "Welcome back" : "Welcome in",
      label: returning ? "returning viewers" : "new viewers"
    });
  } else if (message.kind === "chat") {
    result = welcomeEvents.chat({
      ...base,
      greeting: "Welcome in",
      label: "first-time chatters"
    });
  } else if (message.kind === "follow") {
    result = welcomeEvents.follow({
      ...base,
      greeting: "Thanks for the follow",
      label: "new followers"
    });
  }

  if (result?.ok) pulseWelcomeCard();
}

function handleLiveMessage(event) {
  let message;
  try {
    message = JSON.parse(event.data);
  } catch (error) {
    return;
  }

  if (message.type === "status") {
    setLiveStatus(message);
    return;
  }

  if (message.type === "stats") {
    liveStats = message.counts || message;
    if (typeof message.viewers === "number" && liveStatus) {
      liveStatus = { ...liveStatus, viewers: message.viewers };
    }
    renderLiveBanner();
    updateEventStats();
    return;
  }

  if (message.type === "snapshot") {
    if (Array.isArray(message.events)) {
      eventBuffer.length = 0;
      for (const item of message.events) {
        eventBuffer.push(item);
        if (eventBuffer.length > EVENT_LIMIT) eventBuffer.shift();
      }
    }
    if (message.counts) liveStats = message.counts;
    updateEventStats();
    if (eventsScreenVisible()) renderEventConsole();
    return;
  }

  if (message.type === "events" && Array.isArray(message.events)) {
    message.events.forEach(ingestConsoleEvent);
    return;
  }

  if (message.type === "event" && message.event) {
    ingestConsoleEvent(message.event);
    return;
  }

  if (message.type === "voice-status") {
    const id = message.id || "";
    if (message.phase === "error") {
      installingVoices.delete(id);
      toast("Voice install failed: " + (message.error || "unknown error"));
      renderLocalVoiceList();
      loadVoices(false);
    } else if (message.phase === "installed") {
      installingVoices.delete(id);
      toast("Voice installed");
      loadVoices(false);
    } else {
      if (id) installingVoices.add(id);
      const status = document.getElementById("local-voices-status");
      if (status) {
        status.textContent = message.message || "Installing…";
        status.classList.remove("off");
      }
      renderLocalVoiceList();
    }
    return;
  }

  if (message.type === "rule-run") {
    const run = message.run || {};
    addActivity("Rule fired: " + (run.ruleName || "rule"), "Rule");
    return;
  }

  if (message.type === "welcome") {
    handleLiveWelcome(message);
  }
}

function scheduleLiveReconnect() {
  clearTimeout(liveRetryTimer);
  liveRetryTimer = setTimeout(connectLiveBridge, 5000);
}

function syncConsoleSubscription() {
  const enabled = eventsScreenVisible();
  if (!liveSocket || liveSocket.readyState !== 1) {
    consoleSubscribed = false;
    return;
  }
  if (consoleSubscribed === enabled) return;
  consoleSubscribed = enabled;
  liveSocket.send(JSON.stringify({ type: "console", enabled }));
}

function connectLiveBridge() {
  clearTimeout(liveRetryTimer);
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${protocol}//${location.host}/ws`;

  setLiveChip("connecting", "CONNECTING");
  setPreviewBanner("Connecting to the live bridge…");

  try {
    liveSocket = new WebSocket(url);
  } catch (error) {
    scheduleLiveReconnect();
    return;
  }

  liveSocket.addEventListener("open", () => {
    setLiveChip("connecting", "CONNECTING");
    consoleSubscribed = false;
    syncConsoleSubscription();
  });

  liveSocket.addEventListener("message", handleLiveMessage);

  liveSocket.addEventListener("close", () => {
    consoleSubscribed = false;
    if (liveStatus?.state === "live") liveStatus = { ...liveStatus, state: "offline" };
    setLiveChip("offline", "OFFLINE");
    setPreviewBanner("Live bridge disconnected. Reconnecting…");
    scheduleLiveReconnect();
  });

  liveSocket.addEventListener("error", () => {
    try { liveSocket.close(); } catch (error) {}
  });
}

if (location.protocol === "http:" || location.protocol === "https:") {
  connectLiveBridge();
} else {
  setLiveChip("preview", "PREVIEW");
}

// ---------- Event console ----------
const EVENT_LIMIT = 600;
const EVENT_RENDER_LIMIT = 120;
const eventBuffer = [];
let eventFilter = "all";
let eventSearch = "";
let eventPaused = false;
let eventRenderTimer = null;
let lastEventRenderAt = 0;
let replayTimer = null;
let replayActive = false;
let replayQueue = [];
let replayIndex = 0;
let replayTotal = 0;
let eventSeq = 0;

const eventList = document.getElementById("event-list");
const eventEmpty = document.getElementById("event-empty");
const eventShown = document.getElementById("event-shown");
const eventSearchInput = document.getElementById("event-search");
const eventsPause = document.getElementById("events-pause");
const eventsClear = document.getElementById("events-clear");
const eventsReplay = document.getElementById("events-replay");
const eventReplayBar = document.getElementById("event-replay-bar");
const eventReplayCount = document.getElementById("event-replay-count");
const eventReplayLast = document.getElementById("event-replay-last");
const eventReplayStop = document.getElementById("event-replay-stop");
const eventProgress = document.getElementById("event-progress");
const eventRate = document.getElementById("event-rate");
const EVENT_ICONS = {
  join: "i-users",
  chat: "i-chat",
  gift: "i-gift",
  like: "i-heart",
  follow: "i-users",
  share: "i-share"
};

function eventsScreenVisible() {
  const screen = document.getElementById("screen-events");
  return !!screen && screen.classList.contains("active");
}

function formatEventTime(timestamp) {
  const date = new Date(timestamp || Date.now());
  const pad = value => String(value).padStart(2, "0");
  return pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
}

function eventDisplayName(event) {
  return event.user?.nickname || event.user?.uniqueId || "system";
}

function buildEventRow(event) {
  const row = document.createElement("div");
  row.className = "event-row";

  const time = document.createElement("span");
  time.className = "event-time";
  time.textContent = formatEventTime(event.timestamp);

  const icon = document.createElement("span");
  icon.className = "event-type " + event.type;
  icon.innerHTML = '<svg class="icon"><use href="#' + (EVENT_ICONS[event.type] || "i-activity") + '"/></svg>';

  const displayName = eventDisplayName(event);
  const avatarUrl = event.user && event.user.profilePictureUrl;
  const avatar = document.createElement("span");
  avatar.className = "avatar xs";
  const fallback = (displayName || "?").trim().charAt(0).toUpperCase() || "?";
  if (avatarUrl) {
    const image = document.createElement("img");
    image.src = avatarUrl;
    image.alt = "";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => {
      image.remove();
      avatar.textContent = fallback;
    }, { once: true });
    avatar.appendChild(image);
  } else {
    avatar.textContent = fallback;
  }

  const body = document.createElement("div");
  body.className = "event-body";
  const name = document.createElement("b");
  name.textContent = displayName;
  body.appendChild(name);

  if (event.type === "join") {
    body.append(document.createTextNode(" joined"));
  } else if (event.type === "chat") {
    body.append(document.createTextNode(": "));
    const message = document.createElement("span");
    message.className = "event-message";
    message.textContent = event.comment || "";
    body.appendChild(message);
  } else if (event.type === "gift") {
    body.append(document.createTextNode(" sent "));
    const gift = document.createElement("span");
    gift.className = "event-gift";
    gift.textContent = event.giftName || "a gift";
    body.appendChild(gift);
    if (event.repeatCount > 1) body.append(document.createTextNode(" ×" + event.repeatCount));
  } else if (event.type === "like") {
    body.append(document.createTextNode(" liked"));
  } else if (event.type === "follow") {
    body.append(document.createTextNode(" followed"));
  } else if (event.type === "share") {
    body.append(document.createTextNode(" shared the stream"));
  }

  const meta = document.createElement("span");
  meta.className = "event-meta";

  if (event.type === "join") {
    const badge = document.createElement("span");
    badge.className = "event-badge " + (event.duplicate || event.returning ? "back" : "new");
    badge.textContent = event.duplicate ? "again" : event.returning ? "back" : "new";
    meta.appendChild(badge);
  } else if (event.type === "chat" && event.firstChat) {
    const badge = document.createElement("span");
    badge.className = "event-badge first";
    badge.textContent = "first chat";
    meta.appendChild(badge);
  } else if (event.type === "gift") {
    if (event.streaking) {
      const combo = document.createElement("span");
      combo.className = "event-badge combo";
      combo.textContent = "combo";
      meta.appendChild(combo);
    }
    const coins = document.createElement("span");
    coins.textContent = (event.totalDiamonds || 0) + " coins";
    meta.appendChild(coins);
  } else if (event.type === "like") {
    const amount = document.createElement("span");
    amount.textContent = "+" + (event.likeCount || 0);
    meta.appendChild(amount);
  }

  row.append(time, icon, avatar, body, meta);
  return row;
}

function countEvents(type) {
  let total = 0;
  for (const event of eventBuffer) {
    if (event.type === type) total++;
  }
  return total;
}

function updateEventStats() {
  const source = liveStats || null;
  const joins = source ? source.join || 0 : countEvents("join");
  const chats = source ? source.chat || 0 : countEvents("chat");
  const gifts = source ? source.gift || 0 : countEvents("gift");
  const likes = source ? source.like || 0 : countEvents("like");
  const follows = source ? source.follow || 0 : countEvents("follow");
  const shares = source ? source.share || 0 : countEvents("share");
  const total = joins + chats + gifts + likes + follows + shares;

  document.getElementById("event-total").textContent = total.toLocaleString();
  document.getElementById("event-joins").textContent = joins.toLocaleString();
  document.getElementById("event-chats").textContent = chats.toLocaleString();
  document.getElementById("event-gifts").textContent = gifts.toLocaleString();
  document.getElementById("event-likes").textContent = likes.toLocaleString();
  document.getElementById("event-follows").textContent = follows.toLocaleString();

  const cutoff = Date.now() - 60000;
  let recent = 0;
  for (let i = eventBuffer.length - 1; i >= 0; i--) {
    if ((eventBuffer[i].timestamp || 0) < cutoff) break;
    recent++;
  }
  eventRate.textContent = recent.toLocaleString();
}

function renderEventConsole() {
  if (!eventList) return;

  const query = eventSearch.trim().toLowerCase();
  const filtered = [];

  for (let i = eventBuffer.length - 1; i >= 0 && filtered.length < EVENT_RENDER_LIMIT; i--) {
    const event = eventBuffer[i];
    if (eventFilter !== "all" && event.type !== eventFilter) continue;
    if (query) {
      const haystack = [
        event.user?.nickname,
        event.user?.uniqueId,
        event.comment,
        event.giftName,
        event.type
      ].filter(Boolean).join(" ").toLowerCase();
      if (!haystack.includes(query)) continue;
    }
    filtered.push(event);
  }

  const fragment = document.createDocumentFragment();
  filtered.forEach(event => fragment.appendChild(buildEventRow(event)));

  const scrollTop = eventList.scrollTop;
  eventList.replaceChildren(fragment);
  eventList.scrollTop = scrollTop;

  const hasFilter = eventFilter !== "all" || query.length > 0;
  eventEmpty.hidden = filtered.length > 0;
  eventList.hidden = filtered.length === 0;
  eventEmpty.querySelector("b").textContent = eventBuffer.length || hasFilter ? "No matching events" : "Waiting for events";
  eventEmpty.querySelector("span").textContent = eventBuffer.length || hasFilter
    ? "Try another filter or search."
    : "Start the bridge and go live, or replay the last minute.";
  eventShown.textContent = filtered.length + (filtered.length === EVENT_RENDER_LIMIT ? "+" : "") + " shown";

  updateEventStats();
}

function scheduleEventRender() {
  if (!eventsScreenVisible() || eventPaused || replayActive) return;
  if (eventRenderTimer) return;
  const wait = Math.max(0, 180 - (performance.now() - lastEventRenderAt));
  eventRenderTimer = setTimeout(() => {
    eventRenderTimer = null;
    lastEventRenderAt = performance.now();
    renderEventConsole();
  }, wait);
}

function ingestConsoleEvent(event) {
  if (!event || !event.type || event.type === "viewers") return;
  if (!event.id) event.id = "ui-" + Date.now() + "-" + (++eventSeq);
  eventBuffer.push(event);
  if (eventBuffer.length > EVENT_LIMIT) {
    eventBuffer.splice(0, eventBuffer.length - EVENT_LIMIT);
  }
  scheduleEventRender();
}

function replayUser(event) {
  const user = event.user || {};
  const uniqueId = user.uniqueId || "";
  const nickname = user.nickname || uniqueId;
  return {
    id: uniqueId || nickname,
    name: nickname,
    displayName: nickname,
    avatarUrl: user.profilePictureUrl || "",
    visits: event.visits || 1
  };
}

function describeReplayEvent(event) {
  const name = eventDisplayName(event);
  if (event.type === "chat") return "Chat · " + name;
  if (event.type === "gift") return "Gift · " + (event.giftName || "gift") + " ×" + (event.repeatCount || 1);
  if (event.type === "like") return "Like · " + name;
  if (event.type === "join") return "Join · " + name;
  if (event.type === "follow") return "Follow · " + name;
  if (event.type === "share") return "Share · " + name;
  return event.type;
}

function dispatchReplayEvent(event) {
  const base = replayUser(event);
  if (!base.name) return;
  const options = { ignoreHistory: true, bypassLimit: true, silent: true, replay: true };

  if (event.type === "join") {
    const returning = !!event.returning;
    welcomeEvents.join({
      ...base,
      returning,
      greeting: returning ? "Welcome back" : "Welcome in",
      label: returning ? "returning viewers" : "new viewers"
    }, options);
  } else if (event.type === "chat" && event.firstChat) {
    welcomeEvents.chat({ ...base, greeting: "Welcome in", label: "first-time chatters" }, options);
  } else if (event.type === "follow") {
    welcomeEvents.follow({ ...base, greeting: "Thanks for the follow", label: "new followers" }, options);
  }
}

function updateReplayProgress(event) {
  const percent = replayTotal ? Math.round((replayIndex / replayTotal) * 100) : 0;
  eventProgress.style.width = percent + "%";
  eventReplayCount.textContent = replayIndex + " / " + replayTotal;
  if (event) eventReplayLast.textContent = describeReplayEvent(event);
}

function stepReplay() {
  if (!replayActive) return;
  if (replayIndex >= replayTotal) {
    finishReplay();
    return;
  }

  const event = replayQueue[replayIndex++];
  dispatchReplayEvent(event);
  updateReplayProgress(event);

  const gap = replayTotal > 1 ? Math.min(250, Math.max(50, Math.round(10000 / replayTotal))) : 250;
  replayTimer = setTimeout(stepReplay, gap);
}

function finishReplay() {
  replayActive = false;
  clearTimeout(replayTimer);
  replayTimer = null;
  eventReplayBar.hidden = true;
  eventsReplay.disabled = false;
  eventProgress.style.width = "0%";
  toast("Replay finished · " + replayTotal + " events");
  scheduleEventRender();
}

function stopReplay() {
  if (!replayActive) return;
  replayActive = false;
  clearTimeout(replayTimer);
  replayTimer = null;
  eventReplayBar.hidden = true;
  eventsReplay.disabled = false;
  toast("Replay stopped");
  scheduleEventRender();
}

function startReplay() {
  if (!featureEnabled("eventReplay")) {
    toast("Event replay is turned off in Features");
    return;
  }
  if (replayActive) return;

  const cutoff = Date.now() - 60000;
  const events = eventBuffer
    .filter(event => (event.timestamp || 0) >= cutoff)
    .slice(-200)
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

  if (!events.length) {
    toast("No events in the last 60 seconds yet");
    return;
  }

  replayQueue = events;
  replayIndex = 0;
  replayTotal = replayQueue.length;
  replayActive = true;
  eventsReplay.disabled = true;
  eventReplayBar.hidden = false;
  updateReplayProgress();
  toast("Replaying " + replayTotal + " events to overlays");
  stepReplay();
}

document.querySelectorAll("#event-filter button").forEach(button => {
  button.addEventListener("click", event => {
    event.preventDefault();
    eventFilter = button.dataset.filter;
    document.querySelectorAll("#event-filter button").forEach(item => {
      item.classList.toggle("on", item === button);
    });
    renderEventConsole();
  });
});

let eventSearchTimer = null;
eventSearchInput.addEventListener("input", () => {
  clearTimeout(eventSearchTimer);
  eventSearchTimer = setTimeout(() => {
    eventSearch = eventSearchInput.value;
    renderEventConsole();
  }, 120);
});

eventsPause.addEventListener("click", event => {
  event.preventDefault();
  eventPaused = !eventPaused;
  eventsPause.textContent = eventPaused ? "Resume" : "Pause";
  if (!eventPaused) scheduleEventRender();
});

eventsClear.addEventListener("click", event => {
  event.preventDefault();
  eventBuffer.length = 0;
  renderEventConsole();
  toast("Console cleared · session totals stay");
});

eventsReplay.addEventListener("click", event => {
  event.preventDefault();
  startReplay();
});
eventReplayStop.addEventListener("click", event => {
  event.preventDefault();
  stopReplay();
});

// ---------- Keyboard shortcuts ----------
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    paletteOverlay.hidden ? openPalette() : closePalette();
  }
  if (event.key === "Escape") {
    if (!paletteOverlay.hidden) closePalette();
    if (!vlibOverlay.hidden) closeVoiceLibrary();
    if (!recOverlay.hidden) closeRecorder();
  }
});

// ---------- Updates ----------
(function initUpdaterCard() {
  const version = document.getElementById("update-version");
  const phase = document.getElementById("update-phase");
  const notes = document.getElementById("update-notes");
  const check = document.getElementById("update-check");
  const install = document.getElementById("update-install");
  const meter = document.getElementById("update-meter");
  const fill = document.getElementById("update-meter-fill");
  if (!version || !phase || !notes || !check || !install) return;

  const base = "http://127.0.0.1:7790";
  const labels = {
    idle: "Ready",
    checking: "Checking…",
    available: "Update available",
    downloading: "Downloading…",
    installing: "Installing…",
    installed: "Installed",
    uptodate: "Up to date",
    error: "Check failed"
  };
  let latest = null;

  async function refresh() {
    try {
      const response = await fetch(base + "/status", { cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const state = await response.json();
      latest = state;
      version.textContent = "Hype " + state.currentVersion;
      phase.textContent = labels[state.phase] || state.phase;
      phase.className = "pill" + (state.phase === "error" ? " off" : "");
      check.disabled = ["checking", "downloading", "installing"].includes(state.phase);
      install.hidden = state.phase !== "available";
      install.textContent = state.version ? "Install " + state.version : "Install update";

      if (state.phase === "downloading") {
        const percent = state.total ? Math.min(100, Math.round((state.progress / state.total) * 100)) : 0;
        notes.textContent = "Downloading update… " + (state.total ? percent + "%" : "");
        meter.hidden = false;
        fill.style.width = percent + "%";
      } else if (state.phase === "installing") {
        notes.textContent = "Installing. Hype will close and restart.";
        meter.hidden = false;
        fill.style.width = "100%";
      } else if (state.phase === "available") {
        notes.textContent = "Version " + state.version + " is ready." + (state.notes ? " " + state.notes : "");
        meter.hidden = true;
      } else if (state.phase === "uptodate") {
        notes.textContent = state.notes || "You are on the latest version.";
        meter.hidden = true;
      } else if (state.phase === "error") {
        notes.textContent = state.error || "Could not check for updates.";
        meter.hidden = true;
      } else if (state.phase === "checking") {
        notes.textContent = "Checking the update channel…";
        meter.hidden = true;
      } else {
        notes.textContent = "Check for a new build.";
        meter.hidden = true;
      }
    } catch (error) {
      version.textContent = latest ? "Hype " + latest.currentVersion : "Hype";
      phase.textContent = "Updater unavailable";
      phase.className = "pill off";
      notes.textContent = "Start Hype from the installed app to check for updates.";
      check.disabled = false;
      install.hidden = true;
      meter.hidden = true;
    }
  }

  check.addEventListener("click", async () => {
    check.disabled = true;
    await fetch(base + "/check", { method: "POST" }).catch(() => {});
    setTimeout(refresh, 300);
  });

  install.addEventListener("click", async () => {
    if (!confirm("Install the update now? Hype will close and restart.")) return;
    await fetch(base + "/install", { method: "POST" }).catch(() => {});
    setTimeout(refresh, 500);
  });

  window.refreshHypeUpdater = refresh;
  refresh();
  setInterval(() => {
    const settings = document.getElementById("screen-settings");
    if (settings && settings.classList.contains("active") && !document.hidden) refresh();
  }, 3000);
})();

// ---------- Start on the screen named in the address ----------
showScreen(location.hash.slice(1), false);
selectWidget(canvas.querySelector(".widget.selected"));

function syncOverlayUrls() {
  const origin = location.protocol === "http:" || location.protocol === "https:"
    ? location.origin
    : "http://127.0.0.1:7788";
  const url = origin + "/overlay.html?token=7f3a9c";
  ["overlay-url", "overlay-url-2"].forEach(id => {
    const input = document.getElementById(id);
    if (input) input.value = url;
  });
}

syncOverlayUrls();

// ---------- Hover help ----------
(function initHelpTooltips() {
  const tip = document.createElement("div");
  tip.className = "ui-tip";
  tip.id = "ui-tip";
  tip.setAttribute("role", "tooltip");
  document.body.appendChild(tip);

  const FIELD_TIPS = {
    "Width (px)": "Widget width in the 1080 × 1920 overlay canvas. The standalone OBS source uses this size.",
    "Height (px)": "Widget height in the 1080 × 1920 overlay canvas. The standalone OBS source uses this size.",
    "Position": "Where the widget sits on the 9:16 canvas. Drag it on the phone to change this.",
    "Goal": "What the goal bar tracks: likes, follows, coins or viewers.",
    "Target": "The number the goal bar fills toward.",
    "Style": "Visual style for this widget.",
    "Gift": "Which gift triggers this rule.",
    "Value": "The gift value filter for this rule.",
    "Coins per gift": "Only run this rule when a gift is worth at least this many coins.",
    "From": "Who can trigger this rule: everyone, followers, subscribers or moderators.",
    "Cooldown": "Minimum time before this rule can fire again.",
    "Queue": "What happens if another alert is already playing.",
    "Priority": "Higher priority alerts can interrupt lower priority alerts.",
    "Volume": "Alert sound volume.",
    "Play for": "How much of the sound file to play.",
    "Voice for this rule": "Override the event's default TTS voice for this rule.",
    "Chat": "TTS voice for chat messages.",
    "Gifts": "TTS voice for gift messages.",
    "Follows": "TTS voice for follows.",
    "Subs": "TTS voice for subscriptions.",
    "Shares": "TTS voice for shares.",
    "Read messages from": "Filter chat TTS by viewer relationship.",
    "Only read messages written in": "Only read chat in this language.",
    "Longest wait in the queue": "Drop messages that have been waiting too long.",
    "When the queue is full": "Skip older messages or read everything.",
    "Space welcomes by": "Minimum gap between welcome messages.",
    "At most per minute": "Hard cap on welcomes per minute.",
    "During a raid": "What happens when many viewers arrive at once.",
    "Welcome voice": "Voice used for welcome messages.",
    "Spoken welcome": "Text the TTS reads. Tokens: {name}, {greeting}, {visits}.",
    "Chat welcome": "Text posted from your account. Emojis stay in chat and are skipped by voice.",
    "Widget source": "A browser-source URL for just this widget. Add one source per widget to place them separately.",
    "Accent color": "Accent color used by overlay widgets and highlights.",
    "Font": "Font used inside overlay widgets.",
    "Animation style": "How widgets animate when they appear or update.",
    "Corner radius": "Rounded corners for widget panels.",
    "Background opacity": "Opacity of the dark widget panel behind text. Lower values show more video."
  };

  const CHECK_TIPS = {
    "Safe zones": "Show the areas TikTok's LIVE interface covers. Keep widgets out of the red bands.",
    "Chat messages": "Read chat messages aloud with TTS.",
    "Gifts": "Read gift messages aloud.",
    "Follows": "Read new follows aloud.",
    "Shares": "Read new shares aloud.",
    "Simulate live events": "Add sample events to the activity feed for demos.",
    "Use the gift's own art": "Use the gift's real TikTok artwork instead of one custom alert image.",
    "This is my own voice and I agree to use it.": "Required before recording. It confirms the voice is yours and you consent to using it."
  };

  const ID_TIPS = {
    "theme-toggle": "Switch between the dark Studio Glass and light dashboard theme.",
    "open-palette": "Search pages, actions and previews. Shortcut: Ctrl/Cmd+K.",
    "notif-btn": "Notifications and warnings that need attention.",
    "events-pause": "Freeze the event list without stopping the engine or missing events.",
    "events-clear": "Clear the console list. Session totals stay.",
    "events-replay": "Replay the last 60 seconds through the welcome engine for testing.",
    "alert-test": "Send a test alert to the overlay.",
    "sound-test": "Preview the selected alert sound.",
    "sound-show": "Browse the bundled sound library.",
    "record": "Record about 30 seconds of your voice for the local clone.",
    "test-voice": "Hear the chat voice with a sample message.",
    "welcome-run": "Run the full welcome behavior for the selected audience.",
    "welcome-play": "Hear the spoken welcome for the selected audience.",
    "welcome-master": "Turn all welcome behavior on or off.",
    "voice-manage": "Install voice packs and choose which voices are available.",
    "voice-add": "Open the voice library to install another pack.",
    "lab-text": "The line each voice engine reads in the comparison lab.",
    "welcome-preview-who": "Choose which sample audience the welcome preview shows.",
    "event-search": "Search events by viewer, message, gift or type.",
    "sound-search": "Search the bundled and imported sounds.",
    "ws-copy": "Copy this widget's standalone browser-source URL.",
    "ws-remove": "Remove this widget from the canvas. Add it again from the widget list.",
    "widget-clear": "Remove every widget and start with a blank canvas.",
    "safe-zones-toggle": "Show the areas TikTok's LIVE interface covers.",
    "safe-zone-preset": "Switch between TikTok LIVE margins and TikTok's In-Feed ad template."
  };

  function genericTip(name, control) {
    if (control.tagName === "SELECT") return "Choose " + name.toLowerCase() + ".";
    if (control.type === "range") return "Adjust " + name.toLowerCase() + ".";
    if (control.type === "checkbox") return "Turn " + name.toLowerCase() + " on or off.";
    return "Set " + name.toLowerCase() + ".";
  }

  document.querySelectorAll(".field").forEach(field => {
    const label = field.querySelector("label");
    const control = field.querySelector("input, select, textarea");
    if (!label || !control) return;
    const name = label.textContent.trim();
    const text = control.dataset.tip || FIELD_TIPS[name] || genericTip(name, control);
    control.dataset.tip = text;
    label.dataset.tip = text;
  });

  document.querySelectorAll(".check").forEach(label => {
    const input = label.querySelector("input");
    if (!input) return;
    const name = label.textContent.trim();
    const text = input.dataset.tip || CHECK_TIPS[name] || ("Turn " + name.toLowerCase() + " on or off.");
    input.dataset.tip = text;
    label.dataset.tip = text;
  });

  document.querySelectorAll("label[for]").forEach(label => {
    const target = document.getElementById(label.htmlFor);
    if (!target) return;
    const text = target.dataset.tip || FIELD_TIPS[label.textContent.trim()];
    if (!text) return;
    target.dataset.tip = text;
    label.dataset.tip = text;
  });

  Object.entries(ID_TIPS).forEach(([id, text]) => {
    const element = document.getElementById(id);
    if (element && !element.dataset.tip) element.dataset.tip = text;
  });

  document.querySelectorAll("[title]").forEach(element => {
    if (!element.dataset.tip) element.dataset.tip = element.title;
    element.removeAttribute("title");
  });

  let timer = null;
  let active = null;

  function hideTip() {
    if (active) active.removeAttribute("aria-describedby");
    active = null;
    tip.classList.remove("show");
  }

  function showTip(target) {
    const text = target.dataset.tip;
    if (!text) return;
    clearTimeout(timer);
    if (active && active !== target) active.removeAttribute("aria-describedby");
    active = target;
    tip.textContent = text;
    tip.classList.add("show");
    tip.style.left = "0px";
    tip.style.top = "0px";

    const rect = target.getBoundingClientRect();
    const width = tip.offsetWidth;
    const height = tip.offsetHeight;
    let left = rect.left + rect.width / 2 - width / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    let top = rect.top - height - 10;
    if (top < 8) top = rect.bottom + 10;
    top = Math.min(top, window.innerHeight - height - 8);

    tip.style.left = left + "px";
    tip.style.top = top + "px";
    target.setAttribute("aria-describedby", "ui-tip");
  }

  document.addEventListener("pointerover", event => {
    const target = event.target.closest("[data-tip]");
    if (!target) return;
    clearTimeout(timer);
    timer = setTimeout(() => showTip(target), 320);
  });

  document.addEventListener("pointerout", event => {
    const target = event.target.closest("[data-tip]");
    if (!target) return;
    if (target.contains(event.relatedTarget)) return;
    clearTimeout(timer);
    if (active === target) hideTip();
  });

  document.addEventListener("focusin", event => {
    const target = event.target.closest("[data-tip]");
    if (target) showTip(target);
  });

  document.addEventListener("focusout", event => {
    const target = event.target.closest("[data-tip]");
    if (target && active === target) hideTip();
  });

  document.addEventListener("mousedown", () => {
    clearTimeout(timer);
    hideTip();
  });

  window.addEventListener("scroll", () => {
    clearTimeout(timer);
    hideTip();
  }, true);
  window.addEventListener("resize", () => {
    clearTimeout(timer);
    hideTip();
    canvas.querySelectorAll(".widget").forEach(scaleWidget);
  });
})();

if (params.get("palette") === "1") setTimeout(openPalette, 200);
if (params.get("notif") === "1") {
  notifPanel.hidden = false;
  document.getElementById("notif-dot").hidden = true;
}
if (params.get("vlib") === "1") openVoiceLibrary();
if (params.get("rec") === "1") openRecorder();

// Open the sound library for the media screenshot / direct link.
if (params.get("media") === "1") {
  document.getElementById("sound-panel").hidden = false;
  renderSoundCats();
  renderSounds();
  if (params.get("q")) {
    soundSearch.value = params.get("q");
    renderSounds();
  }
  setTimeout(() => {
    document.getElementById("sound-panel").scrollIntoView({ block: "center" });
  }, 200);
}
