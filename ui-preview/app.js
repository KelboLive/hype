// Hype dashboard. Talks to the local engine at 127.0.0.1.

// ---------- Screen navigation ----------
const screens = document.querySelectorAll(".screen");
const navItems = document.querySelectorAll(".nav-item");

function showScreen(id, updateHash = true) {
  const target = document.getElementById("screen-" + id) ? id : "home";
  screens.forEach(s => s.classList.toggle("active", s.id === "screen-" + target));
  navItems.forEach(n => n.classList.toggle("active", n.dataset.screen === target));
  if (updateHash) location.hash = target;
  if (target === "events") setTimeout(renderEventConsole, 0);
  if (target === "home") setTimeout(refreshHomeRecap, 0);
  if (target === "overlays") setTimeout(() => {
    canvas.querySelectorAll(".widget").forEach(scaleWidget);
    const current = selected && document.contains(selected) ? selected : canvas.querySelector(".widget");
    selectWidget(current);
  }, 0);
  if (target === "settings") setTimeout(() => window.refreshHypeUpdater?.(), 0);
  if (target === "flow") setTimeout(renderFlowState, 0);
  if (target === "moments") setTimeout(refreshMomentState, 0);
  if (target === "recap") setTimeout(refreshRecap, 0);
  if (target !== "recap") {
    const shareModal = document.getElementById("recap-share-modal");
    if (shareModal && !shareModal.hidden) {
      shareModal.hidden = true;
      clearRecapShareTimer();
    }
  }
  if (target !== "flow" && typeof closeCueEditor === "function") closeCueEditor();
  if (target !== "moments") {
    if (typeof closeMomentEditor === "function") closeMomentEditor();
    if (typeof closeMomentPreview === "function") closeMomentPreview();
  }
  setTimeout(syncConsoleSubscription, 0);
}

const FEATURE_DEFS = [
  { id: "alerts", name: "Alerts & rules", desc: "Rule-driven popups and the Show alert action.", icon: "#i-bell", group: "Core" },
  { id: "sounds", name: "Sound effects", desc: "Sound library and Play sound actions.", icon: "#i-volume", group: "Core" },
  { id: "tts", name: "Text to speech", desc: "Engine TTS, voices, per-action output and GoXLR routing.", icon: "#i-mic", group: "Core" },
  { id: "localVoices", name: "Local voices", desc: "Download and use Piper or Kokoro voice packs.", icon: "#i-zap", group: "Core" },
  { id: "welcomes", name: "Welcomes", desc: "Spoken greetings for new, returning and following viewers.", icon: "#i-users", group: "Viewers" },
  { id: "eventReplay", name: "Event replay", desc: "Replay the last minute from the Events console.", icon: "#i-activity", group: "Events" },
  { id: "flow", name: "Flow", desc: "Scheduled run-of-show cues with alerts, sounds and TTS.", icon: "#i-clock", group: "Core" },
  { id: "moments", name: "Moments", desc: "Full-screen clips for gift combos and stream milestones.", icon: "#i-zap", group: "Core" },
  { id: "recap", name: "Recap", desc: "An end-of-stream card with stats, moments and top gifters.", icon: "#i-recap", group: "Core" }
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
  document.querySelectorAll("[data-feature-nav]").forEach(element => {
    element.hidden = !featureEnabled(element.dataset.featureNav);
  });
  if (!featureEnabled("flow") && document.getElementById("screen-flow")?.classList.contains("active")) {
    showScreen("home");
  }
  if (!featureEnabled("moments") && document.getElementById("screen-moments")?.classList.contains("active")) {
    showScreen("home");
  }
  if (!featureEnabled("recap") && document.getElementById("screen-recap")?.classList.contains("active")) {
    showScreen("home");
  }
  if (!featureEnabled("recap")) {
    const homeRecap = document.getElementById("home-recap");
    if (homeRecap) homeRecap.hidden = true;
  }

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
  const flowToggle = document.getElementById("flow-master");
  if (flowToggle) flowToggle.disabled = !featureEnabled("flow");
  const momentToggle = document.getElementById("moment-master");
  if (momentToggle) momentToggle.disabled = !featureEnabled("moments");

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
  if (typeof refreshWelcome === "function") refreshWelcome();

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
let lastEventAt = 0;
let eventCount = 0;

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
  if (tag.startsWith("Read") || tag.startsWith("Chat")) return ICONS.voice;
  if (tag.startsWith("Welcome") || tag.startsWith("Join")) return ICONS.return;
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
}

setInterval(() => {
  if (!lastEventAt) return;
  if (!document.getElementById("screen-home")?.classList.contains("active")) return;
  const seconds = Math.round((Date.now() - lastEventAt) / 1000);
  lastEventEl.textContent = seconds < 2 ? "Just now" : seconds + " s ago";
}, 1000);

const TEST_USER = { uniqueId: "hype_test", nickname: "TestViewer", profilePictureUrl: "" };

function testEvent(kind) {
  const base = { id: Date.now(), timestamp: Date.now(), user: TEST_USER };
  if (kind === "gift") return { ...base, type: "gift", giftId: 5655, giftName: "Rose", giftImage: "", repeatCount: 1, totalDiamonds: 1, streaking: false };
  if (kind === "follow") return { ...base, type: "follow", visits: 1 };
  if (kind === "like") return { ...base, type: "like", likeCount: 10, totalLikeCount: 10 };
  return { ...base, type: "chat", comment: "hello from the test button", firstChat: false };
}

document.querySelectorAll("[data-test]").forEach(btn =>
  btn.addEventListener("click", async event => {
    event.preventDefault();
    try {
      const response = await fetch("/api/rules/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(testEvent(btn.dataset.test))
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      toast("Test " + btn.dataset.test + " sent to the engine");
    } catch (error) {
      toast("Could not send the test event: " + error.message);
    }
  })
);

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
  "effects": "Effects",
  "flow": "Flow next up"
};

const TEMPLATES = {
  "goal-bar": '<div class="w-title">Like goal</div><div class="track"><div class="fill" style="width:64%"></div></div><div class="w-sub">3,204 / 50,000</div>',
  "chat-box": '<div class="w-title">Chat</div><div class="chat-line"><b>ana</b><span>hello!</span></div><div class="chat-line"><b>zoe</b><span>this is so fun</span></div>',
  "gift-feed": '<div class="w-title">Gifts</div><div class="w-line"><span class="w-avatar">K</span><span>Kofi</span><span class="w-amount">Lion</span></div>',
  "top-gifter": '<div class="w-title">Top gifter</div><div class="w-line"><span class="w-avatar">M</span><span>milo</span><span class="w-amount">2,150</span></div>',
  "top-liker": '<div class="w-title">Top liker</div><div class="w-line"><span class="w-avatar">A</span><span>ana</span><span class="w-amount">1,870</span></div>',
  "viewer-count": '<div class="w-title">Viewers</div><div class="w-line"><span>486</span></div>',
  "alert-area": '<div class="w-title">Alert area</div><div class="w-sub">Alerts appear here</div>',
  "effects": '<div class="w-title">Effects</div><div class="w-sub">Lightning for likes</div>',
  "flow": '<div class="w-title">Next up</div><div class="flow-next-name">Follow reminder</div><div class="w-sub">7:12</div>'
};

const WIDGET_TIPS = {
  "goal-bar": "A progress bar for likes, follows, coins or viewers.",
  "chat-box": "Shows the latest chat messages.",
  "gift-feed": "Shows recent gifts and combo counts.",
  "top-gifter": "The viewer who has gifted the most this stream.",
  "top-liker": "The viewer who has sent the most likes.",
  "viewer-count": "Current number of viewers in the LIVE.",
  "alert-area": "Where gift, follow and share alert art appears.",
  "effects": "Screen effects such as lightning for likes.",
  "flow": "The next scheduled cue and its countdown."
};

const DEFAULT_POS = {
  "goal-bar": { left: 6, top: 22, width: 56 },
  "chat-box": { left: 6, top: 38, width: 58 },
  "gift-feed": { left: 6, top: 55, width: 58 },
  "top-gifter": { left: 6, top: 11, width: 46 },
  "top-liker": { left: 6, top: 11, width: 46 },
  "viewer-count": { left: 6, top: 11, width: 34 },
  "alert-area": { left: 6, top: 30, width: 58 },
  "effects": { left: 6, top: 45, width: 50 },
  "flow": { left: 6, top: 66, width: 52 }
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
  return `${origin}/widget.html?type=${encodeURIComponent(type)}`;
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

// ---------- Engine voice lab ----------
function fillWave(wave) {
  if (!wave || wave.childElementCount) return;
  for (let i = 0; i < 14; i++) {
    const bar = document.createElement("span");
    bar.style.height = 5 + Math.round(Math.random() * 11) + "px";
    bar.style.animationDelay = (i * 0.09).toFixed(2) + "s";
    bar.style.animationDuration = (1.2 + (i % 4) * 0.25).toFixed(2) + "s";
    wave.appendChild(bar);
  }
}

function labText() {
  const input = document.getElementById("lab-text");
  const value = input && input.value.trim();
  return value || "Hey everyone, welcome in. I am really glad you are here tonight.";
}

function engineVoiceRows() {
  const rows = [];
  ttsVoices.forEach(name => rows.push({ id: name, name, engine: "Windows", meta: "system fallback" }));
  if (featureEnabled("localVoices")) {
    localVoices.filter(voice => voice.installed && voice.engine !== "sapi").forEach(voice => {
      rows.push({
        id: voice.id,
        name: voice.name,
        engine: voice.engine === "piper" ? "Piper" : "Kokoro",
        meta: [voice.language, voice.gender].filter(Boolean).join(" · ") || (voice.engine === "piper" ? "Local · fast" : "Local · HQ")
      });
    });
  }
  return rows;
}

function selectedVoiceId() {
  const selected = document.querySelector("#voice-lab-list .voice.selected");
  return (selected && selected.dataset.voice) || audioSettings.ttsVoice || "";
}

function previewEngineVoice(voiceId, label) {
  if (!featureEnabled("tts")) {
    toast("Text to speech is turned off in Features");
    return;
  }
  testEngineTts(labText(), audioSettings.ttsDevice || "same-as-alerts", voiceId, label);
}

function renderVoiceLab() {
  const list = document.getElementById("voice-lab-list");
  if (!list) return;
  const rows = engineVoiceRows();
  const current = selectedVoiceId();
  list.innerHTML = "";
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.style.padding = "10px";
    empty.textContent = "No engine voices found. Start Hype from the installed app.";
    list.appendChild(empty);
  }
  rows.forEach(voice => {
    const row = document.createElement("div");
    row.className = "voice" + (voice.id === current ? " selected" : "");
    row.dataset.voice = voice.id;

    const play = document.createElement("button");
    play.className = "play";
    play.type = "button";
    play.setAttribute("aria-label", "Play " + voice.name);
    play.innerHTML = '<svg class="icon"><use href="#i-play"/></svg>';
    play.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      previewEngineVoice(voice.id, voice.name);
    });

    const info = document.createElement("div");
    const title = document.createElement("div");
    title.className = "item-title";
    title.textContent = voice.name;
    const sub = document.createElement("div");
    sub.className = "item-sub";
    sub.textContent = voice.engine + " · " + voice.meta;
    info.append(title, sub);

    const wave = document.createElement("div");
    wave.className = "wave";
    wave.dataset.wave = "";
    fillWave(wave);

    row.append(play, info, wave);
    row.addEventListener("click", () => {
      list.querySelectorAll(".voice").forEach(item => item.classList.toggle("selected", item === row));
      audioSettings.ttsVoice = voice.id;
      saveAudioSettings();
      applyAudioSettings();
      updateLabChips();
    });
    list.appendChild(row);
  });

  const local = rows.filter(voice => voice.engine !== "Windows").length;
  const summary = document.getElementById("voice-library-summary");
  if (summary) summary.textContent = rows.length + " installed · " + local + " local · Windows fallback";
  updateLabChips(rows);
}

function updateLabChips(rows) {
  const container = document.getElementById("lab-voices");
  if (!container) return;
  if (!rows) rows = engineVoiceRows();
  container.innerHTML = "";
  const picks = [];
  const windows = rows.find(voice => voice.engine === "Windows");
  if (windows) picks.push(windows);
  ["Piper", "Kokoro"].forEach(engine => {
    const voice = rows.find(item => item.engine === engine);
    if (voice) picks.push(voice);
  });
  picks.slice(0, 3).forEach(voice => {
    const chip = document.createElement("button");
    chip.className = "lab-chip";
    chip.type = "button";
    chip.dataset.lab = voice.id;
    const dot = document.createElement("span");
    dot.className = "lab-dot " + (voice.engine === "Kokoro" ? "kokoro" : voice.engine === "Piper" ? "piper" : "clone");
    const name = document.createElement("b");
    name.textContent = voice.name;
    const small = document.createElement("small");
    small.textContent = voice.engine + (voice.engine === "Windows" ? " · fallback" : " · local");
    chip.append(dot, name, small);
    chip.addEventListener("click", event => {
      event.preventDefault();
      previewEngineVoice(voice.id, voice.name);
    });
    container.appendChild(chip);
  });
}

document.getElementById("lab-text")?.addEventListener("keydown", event => {
  if (event.key === "Enter") {
    event.preventDefault();
    previewEngineVoice(selectedVoiceId(), "");
  }
});

document.getElementById("test-voice")?.addEventListener("click", event => {
  event.preventDefault();
  previewEngineVoice(selectedVoiceId(), "");
});

document.getElementById("voices-open-routing")?.addEventListener("click", event => {
  event.preventDefault();
  showScreen("integrations");
  setTimeout(() => document.getElementById("goxlr-status")?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
});

function openLocalVoices() {
  showScreen("integrations");
  setTimeout(() => document.getElementById("local-voices-card")?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
}

document.getElementById("voice-manage")?.addEventListener("click", event => {
  event.preventDefault();
  openLocalVoices();
});
document.getElementById("voice-add")?.addEventListener("click", event => {
  event.preventDefault();
  openLocalVoices();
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

async function testEngineTts(text, fader, voice, label, options = {}) {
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
    if (!options.quiet) {
      const device = data.device === "default" ? "the default output" : data.device;
      toast("TTS queued on " + device + (label ? " with " + label : ""));
    }
    return true;
  } catch (error) {
    if (!options.quiet) toast("TTS failed: " + error.message);
    return false;
  }
}

function speakWelcome(text, voiceId, options = {}) {
  if (!text) return;
  if (!featureEnabled("welcomes")) return;
  if (!featureEnabled("tts")) return;
  const voice = voiceId || audioSettings.ttsVoice || "";
  testEngineTts(text, audioSettings.ttsDevice || "same-as-alerts", voice, "", { quiet: options.quiet !== false });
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

// ---------- Hype Flow ----------
let flowSet = { version: 1, activeFlowId: "main", flows: [] };
let flowState = null;
let editingCueId = null;
let cueDraft = null;

const flowListEl = document.getElementById("flow-list");
const flowCuesEl = document.getElementById("flow-cues");
const flowNameEl = document.getElementById("flow-name");
const flowSummaryEl = document.getElementById("flow-summary");
const flowNextBadge = document.getElementById("flow-next-badge");
const flowMaster = document.getElementById("flow-master");
const flowEditor = document.getElementById("flow-editor");
const cueActionList = document.getElementById("cue-action-list");
const cueTriggerFields = document.getElementById("cue-trigger-fields");

const FLOW_TRIGGERS = [
  ["start", "At stream start"],
  ["elapsed", "After N minutes"],
  ["interval", "Every N minutes"],
  ["clock", "At a clock time"],
  ["end", "At stream end"],
  ["manual", "Manual only"]
];

const FLOW_ACTION_TYPES = [
  ["alert", "Show alert"],
  ["sound", "Play sound"],
  ["tts", "Text to speech"],
  ["wait", "Wait"]
];

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function activeFlow() {
  return (flowSet.flows || []).find(flow => flow.id === flowSet.activeFlowId) || flowSet.flows[0] || null;
}

function flowCueLabel(cue) {
  const trigger = cue.trigger || {};
  if (trigger.type === "start") return "Stream start";
  if (trigger.type === "elapsed") return "+" + (trigger.minutes || 0) + " min";
  if (trigger.type === "interval") return "Every " + (trigger.everyMinutes || 1) + " min";
  if (trigger.type === "clock") return "At " + (trigger.time || "—");
  if (trigger.type === "end") return "Stream end";
  return "Manual";
}

function formatCountdown(seconds) {
  const value = Math.max(0, Math.round(seconds));
  if (value >= 3600) {
    return Math.floor(value / 3600) + "h " + Math.floor((value % 3600) / 60) + "m";
  }
  return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
}

function renderFlowState() {
  if (!flowNextBadge) return;
  if (!flowState || !flowState.active) {
    flowNextBadge.textContent = flowState && flowState.active === false ? "Flow paused" : "Next: —";
    flowNextBadge.classList.toggle("off", true);
    return;
  }
  flowNextBadge.classList.toggle("off", false);
  const next = flowState.next;
  if (!next) {
    flowNextBadge.textContent = "Next: —";
    return;
  }
  const seconds = Math.max(0, Math.round((next.at - Date.now()) / 1000));
  flowNextBadge.textContent = "Next: " + next.name + " · " + formatCountdown(seconds);
  const flow = activeFlow();
  if (flow && flowSummaryEl) {
    const enabled = flow.cues.filter(cue => cue.enabled).length;
    flowSummaryEl.textContent = flow.cues.length + " cue" + (flow.cues.length === 1 ? "" : "s") + " · " + enabled + " enabled · next " + next.name;
  }
}

function applyFlowState(state) {
  if (!state) return;
  flowState = state;
  renderFlowState();
}

function flowVoiceOptions(selected) {
  const options = [["Windows default", ""]];
  ttsVoices.forEach(name => options.push([name, name]));
  localVoices
    .filter(voice => voice.installed && voice.engine !== "sapi" && featureEnabled("localVoices"))
    .forEach(voice => options.push([(voice.engine === "piper" ? "Piper — " : "Kokoro — ") + voice.name, voice.id]));
  if (selected && !options.some(option => option[1] === selected)) options.push([selected, selected]);
  return options.map(([label, value]) => '<option value="' + esc(value) + '"' + (value === selected ? " selected" : "") + ">" + esc(label) + "</option>").join("");
}

function flowFaderOptions(selected) {
  const options = [
    ["Use TTS default", "settings"],
    ["Default Windows output", "default"],
    ["Same as fallback output", "same-as-alerts"]
  ];
  audioDevices.forEach(device => options.push([device.name, device.name]));
  if (selected && !options.some(option => option[1] === selected)) options.push([selected, selected]);
  return options.map(([label, value]) => '<option value="' + esc(value) + '"' + (value === selected ? " selected" : "") + ">" + esc(label) + "</option>").join("");
}

function defaultCueActionConfig(type) {
  if (type === "alert") return { layout: "Gift burst", duration: 4, useGiftArt: true, image: "" };
  if (type === "sound") {
    const sound = allSounds()[0];
    return { name: sound ? sound.name : "Card Fan 1", file: sound ? sound.file : "", trim: 3, volume: 80 };
  }
  if (type === "tts") return { template: "It's {minutes} minutes into the stream. Quick check-in!", voice: "", fader: "settings" };
  return { seconds: 1 };
}

function cueActionConfigHtml(type, config) {
  if (type === "alert") {
    const layouts = ["Gift burst", "Spotlight", "Slide in", "Minimal toast"];
    return '<select class="select" data-k="layout">' + layouts.map(layout => '<option' + (layout === (config.layout || "Gift burst") ? " selected" : "") + ">" + esc(layout) + "</option>").join("") + "</select>" +
      '<label>Seconds <input class="input" type="number" min="1" max="30" data-k="duration" value="' + Number(config.duration || 4) + '"></label>' +
      '<label><input type="checkbox" data-k="useGiftArt"' + (config.useGiftArt !== false ? " checked" : "") + '> Use gift art</label>' +
      '<input type="hidden" data-k="image" value="' + esc(config.image || "") + '">';
  }
  if (type === "sound") {
    const sounds = allSounds();
    const current = config.name || (sounds[0] && sounds[0].name) || "";
    const options = sounds.map(sound => '<option value="' + esc(sound.name) + '"' + (sound.name === current ? " selected" : "") + ">" + esc(sound.name) + "</option>").join("");
    return '<select class="select" data-k="name">' + options + "</select>" +
      '<label>Trim <input class="input" type="number" min="0" max="30" data-k="trim" value="' + Number(config.trim ?? 3) + '"></label>' +
      '<label>Volume <input class="input" type="number" min="0" max="100" data-k="volume" value="' + Number(config.volume ?? 80) + '"></label>';
  }
  if (type === "tts") {
    return '<input class="input" data-k="template" style="flex:1;min-width:220px" value="' + esc(config.template || "") + '" placeholder="Say something">' +
      '<select class="select" data-k="voice">' + flowVoiceOptions(config.voice || "") + "</select>" +
      '<select class="select" data-k="fader">' + flowFaderOptions(config.fader || "settings") + "</select>";
  }
  return '<label>Seconds <input class="input" type="number" min="0" step="0.5" data-k="seconds" value="' + Number(config.seconds ?? 1) + '"></label>';
}

function addCueActionRow(type = "tts", config = null, enabled = true) {
  const row = document.createElement("div");
  row.className = "flow-action";
  row.dataset.type = type;

  const typeSelect = document.createElement("select");
  typeSelect.className = "select flow-action-type";
  FLOW_ACTION_TYPES.forEach(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    typeSelect.appendChild(option);
  });
  typeSelect.value = type;

  const configBox = document.createElement("div");
  configBox.className = "flow-action-config";
  configBox.innerHTML = cueActionConfigHtml(type, config || defaultCueActionConfig(type));

  const toggleLabel = document.createElement("label");
  toggleLabel.className = "switch-label";
  toggleLabel.innerHTML = '<span class="toggle"><input type="checkbox" class="flow-action-enabled"' + (enabled !== false ? " checked" : "") + '><i></i></span>';
  toggleLabel.title = "Enable or disable this action";

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "flow-action-x";
  remove.textContent = "×";
  remove.setAttribute("aria-label", "Remove action");
  remove.addEventListener("click", () => row.remove());

  typeSelect.addEventListener("change", () => {
    row.dataset.type = typeSelect.value;
    configBox.innerHTML = cueActionConfigHtml(typeSelect.value, defaultCueActionConfig(typeSelect.value));
  });

  row.append(typeSelect, configBox, toggleLabel, remove);
  cueActionList.appendChild(row);
  return row;
}

function captureCueAction(row) {
  const type = row.querySelector(".flow-action-type").value;
  const config = {};
  row.querySelectorAll("[data-k]").forEach(input => {
    const key = input.dataset.k;
    if (input.type === "checkbox") config[key] = input.checked;
    else if (input.type === "number") config[key] = Number(input.value) || 0;
    else config[key] = input.value;
  });
  if (type === "sound") {
    const sound = allSounds().find(item => item.name === config.name);
    if (sound) config.file = sound.file;
  }
  return {
    type,
    enabled: row.querySelector(".flow-action-enabled").checked,
    config
  };
}

function renderCueActions(actions) {
  cueActionList.innerHTML = "";
  (actions || []).forEach(action => addCueActionRow(action.type, action.config, action.enabled));
}

function renderCueTriggerFields() {
  const type = document.getElementById("cue-trigger").value;
  const trigger = (cueDraft && cueDraft.trigger) || {};
  let html = "";
  if (type === "start" || type === "end") {
    html = '<div class="field"><label>Delay (seconds)</label><input class="input" type="number" min="0" data-k="delaySeconds" value="' + Number(trigger.delaySeconds ?? (type === "end" ? 10 : 0)) + '"></div>';
  } else if (type === "elapsed") {
    html = '<div class="field"><label>Minutes after start</label><input class="input" type="number" min="1" data-k="minutes" value="' + Number(trigger.minutes || 30) + '"></div>';
  } else if (type === "interval") {
    html = '<div class="field"><label>Every (minutes)</label><input class="input" type="number" min="1" data-k="everyMinutes" value="' + Number(trigger.everyMinutes || 20) + '"></div>' +
      '<div class="field"><label>Start after (minutes)</label><input class="input" type="number" min="0" data-k="afterMinutes" value="' + Number(trigger.afterMinutes || 0) + '"></div>';
  } else if (type === "clock") {
    html = '<div class="field"><label>Time of day</label><input class="input" type="time" data-k="time" value="' + esc(trigger.time || "21:00") + '"></div>';
  }
  cueTriggerFields.innerHTML = html;
}

function openCueEditor(cue) {
  editingCueId = cue ? cue.id : null;
  cueDraft = cue ? JSON.parse(JSON.stringify(cue)) : {
    id: "cue-" + Date.now().toString(36),
    name: "New cue",
    enabled: true,
    trigger: { type: "manual", minutes: 0, everyMinutes: 20, afterMinutes: 0, delaySeconds: 0, time: "21:00" },
    conditions: { liveOnly: true, maxRuns: 0, graceSeconds: 90 },
    actions: [],
    playback: { queue: "Wait in line", priority: "Normal" }
  };
  document.getElementById("cue-editor-title").textContent = cue ? "Edit cue" : "New cue";
  document.getElementById("cue-name").value = cueDraft.name || "";
  document.getElementById("cue-trigger").value = (cueDraft.trigger && cueDraft.trigger.type) || "manual";
  document.getElementById("cue-max-runs").value = String(cueDraft.conditions.maxRuns || 0);
  document.getElementById("cue-grace").value = String(cueDraft.conditions.graceSeconds || 90);
  document.getElementById("cue-live-only").checked = cueDraft.conditions.liveOnly !== false;
  renderCueTriggerFields();
  renderCueActions(cueDraft.actions);
  flowEditor.hidden = false;
}

function closeCueEditor() {
  flowEditor.hidden = true;
  editingCueId = null;
  cueDraft = null;
}

function captureCue() {
  const triggerType = document.getElementById("cue-trigger").value;
  const trigger = { type: triggerType, minutes: 0, everyMinutes: 20, afterMinutes: 0, delaySeconds: 0, time: "21:00" };
  cueTriggerFields.querySelectorAll("[data-k]").forEach(input => {
    trigger[input.dataset.k] = input.type === "number" ? Number(input.value) || 0 : input.value;
  });
  return {
    id: cueDraft.id,
    name: document.getElementById("cue-name").value.trim() || "Untitled cue",
    enabled: cueDraft.enabled !== false,
    trigger,
    conditions: {
      liveOnly: document.getElementById("cue-live-only").checked,
      maxRuns: Number(document.getElementById("cue-max-runs").value) || 0,
      graceSeconds: Math.max(1, Number(document.getElementById("cue-grace").value) || 90)
    },
    actions: [...cueActionList.querySelectorAll(".flow-action")].map(captureCueAction),
    playback: cueDraft.playback || { queue: "Wait in line", priority: "Normal" }
  };
}

async function commitCue(close = true) {
  const flow = activeFlow();
  if (!flow) return null;
  const cue = captureCue();
  const index = flow.cues.findIndex(item => item.id === cue.id);
  if (index >= 0) flow.cues[index] = cue;
  else flow.cues.push(cue);
  if (close) closeCueEditor();
  await saveFlow();
  return cue;
}

async function saveFlow() {
  try {
    const response = await fetch("/api/flow", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(flowSet)
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    if (data.flow) flowSet = data.flow;
  } catch (error) {
    toast("Could not save the flow: " + error.message);
  }
  renderFlow();
}

function renderFlow() {
  if (!flowListEl) return;
  flowListEl.innerHTML = "";
  flowSet.flows.forEach(flow => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "flow-list-item" + (flow.id === flowSet.activeFlowId ? " active" : "");
    button.innerHTML = '<span class="flow-list-dot"></span><span><b>' + esc(flow.name || "Untitled flow") + "</b><small>" + flow.cues.length + " cue" + (flow.cues.length === 1 ? "" : "s") + "</small></span>";
    button.addEventListener("click", async () => {
      flowSet.activeFlowId = flow.id;
      renderFlow();
      await saveFlow();
    });
    flowListEl.appendChild(button);
  });

  const flow = activeFlow();
  const enabled = flow ? flow.enabled !== false : false;
  flowMaster.checked = enabled;
  flowNameEl.textContent = flow ? flow.name : "No flow";
  const cueCount = flow ? flow.cues.length : 0;
  const activeCount = flow ? flow.cues.filter(cue => cue.enabled).length : 0;
  flowSummaryEl.textContent = flow ? cueCount + " cue" + (cueCount === 1 ? "" : "s") + " · " + activeCount + " enabled" + (flowState && flowState.next ? " · next " + flowState.next.name : "") : "Waiting for the engine…";
  flowCuesEl.innerHTML = "";

  if (!flow) {
    document.getElementById("flow-empty").hidden = false;
    return;
  }

  document.getElementById("flow-empty").hidden = flow.cues.length > 0;
  flow.cues.forEach(cue => {
    const card = document.createElement("div");
    card.className = "flow-cue" + (cue.enabled ? "" : " is-off");

    const when = document.createElement("span");
    when.className = "flow-cue-time";
    when.textContent = flowCueLabel(cue);

    const main = document.createElement("div");
    main.className = "flow-cue-main";
    const title = document.createElement("b");
    title.textContent = cue.name || "Untitled cue";
    const sub = document.createElement("small");
    sub.textContent = cue.actions.length + " action" + (cue.actions.length === 1 ? "" : "s") + (cue.conditions.liveOnly ? " · live only" : "");

    const buttons = document.createElement("div");
    buttons.className = "flow-cue-buttons";
    const toggle = document.createElement("label");
    toggle.className = "toggle";
    toggle.title = "Enable or disable this cue";
    toggle.innerHTML = '<input type="checkbox"' + (cue.enabled ? " checked" : "") + '><i></i>';
    const toggleInput = toggle.querySelector("input");
    toggleInput.addEventListener("change", async () => {
      cue.enabled = toggleInput.checked;
      renderFlow();
      await saveFlow();
    });

    const run = document.createElement("button");
    run.type = "button";
    run.className = "btn";
    run.textContent = "Run";
    run.addEventListener("click", async () => {
      try {
        const response = await fetch("/api/flow/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: cue.id })
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data || !data.ok) throw new Error((data && data.error) || "HTTP " + response.status);
        toast("Ran " + cue.name);
      } catch (error) {
        toast("Could not run the cue: " + error.message);
      }
    });

    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "btn";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => openCueEditor(cue));

    const duplicate = document.createElement("button");
    duplicate.type = "button";
    duplicate.className = "btn";
    duplicate.textContent = "Duplicate";
    duplicate.addEventListener("click", async () => {
      const copy = JSON.parse(JSON.stringify(cue));
      copy.id = "cue-" + Date.now().toString(36);
      copy.name = (cue.name || "Cue") + " copy";
      copy.enabled = false;
      flow.cues.push(copy);
      await saveFlow();
    });

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "flow-cue-x";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Delete cue");
    remove.addEventListener("click", async () => {
      if (!confirm("Delete “" + (cue.name || "this cue") + "”?")) return;
      flow.cues = flow.cues.filter(item => item.id !== cue.id);
      await saveFlow();
    });

    main.append(title, sub);
    buttons.append(toggle, run, edit, duplicate, remove);
    card.append(when, main, buttons);
    flowCuesEl.appendChild(card);
  });
}

async function loadFlow() {
  try {
    const response = await fetch("/api/flow", { cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    if (data.flow) flowSet = data.flow;
    applyFlowState(data.state);
  } catch (error) {
    flowSummaryEl.textContent = "The engine is offline.";
  }
  renderFlow();
}

flowMaster?.addEventListener("change", async () => {
  const flow = activeFlow();
  if (!flow) return;
  flow.enabled = flowMaster.checked;
  await saveFlow();
});

document.getElementById("flow-add")?.addEventListener("click", async () => {
  const id = "flow-" + Date.now().toString(36);
  flowSet.flows.push({ id, name: "New flow", enabled: true, cues: [] });
  flowSet.activeFlowId = id;
  await saveFlow();
});

document.getElementById("flow-rename")?.addEventListener("click", async () => {
  const flow = activeFlow();
  if (!flow) return;
  const name = prompt("Flow name", flow.name || "Flow");
  if (name === null) return;
  flow.name = name.trim() || "Untitled flow";
  await saveFlow();
});

document.getElementById("flow-delete")?.addEventListener("click", async () => {
  const flow = activeFlow();
  if (!flow) return;
  if (flowSet.flows.length <= 1) {
    toast("Keep at least one flow");
    return;
  }
  if (!confirm("Delete the flow “" + (flow.name || "this flow") + "” and its cues?")) return;
  flowSet.flows = flowSet.flows.filter(item => item.id !== flow.id);
  flowSet.activeFlowId = flowSet.flows[0].id;
  await saveFlow();
});

document.getElementById("flow-reset")?.addEventListener("click", async () => {
  try {
    const response = await fetch("/api/flow/reset", { method: "POST" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    toast("Flow counters reset for this stream");
  } catch (error) {
    toast("Could not reset the flow: " + error.message);
  }
});

document.getElementById("flow-cue-add")?.addEventListener("click", () => openCueEditor(null));
document.getElementById("cue-close")?.addEventListener("click", closeCueEditor);
flowEditor?.addEventListener("click", event => {
  if (event.target === flowEditor) closeCueEditor();
});
document.getElementById("cue-trigger")?.addEventListener("change", renderCueTriggerFields);
document.getElementById("cue-action-add")?.addEventListener("click", () => addCueActionRow("tts"));
document.getElementById("cue-save")?.addEventListener("click", async () => {
  const cue = await commitCue(true);
  if (cue) toast("Cue saved");
});
document.getElementById("cue-test")?.addEventListener("click", async () => {
  const cue = await commitCue(false);
  if (!cue) return;
  try {
    const response = await fetch("/api/flow/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: cue.id, test: true })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.ok) throw new Error((data && data.error) || "HTTP " + response.status);
    toast("Tested " + cue.name);
  } catch (error) {
    toast("Could not test the cue: " + error.message);
  }
});

loadFlow();
setInterval(() => {
  if (!document.getElementById("screen-flow")?.classList.contains("active")) return;
  renderFlowState();
}, 1000);

// ---------- Hype Moments ----------
const MOMENT_BUILTINS = [
  ["gift-burst", "Gift burst"],
  ["spotlight", "Spotlight"],
  ["confetti", "Confetti"],
  ["like-wave", "Like wave"],
  ["wipe", "Wipe"]
];

let momentSet = { version: 1, enabled: true, volume: 80, fit: "cover", maxSeconds: 8, packs: [] };
let momentAssets = [];
let momentState = null;
let editingPackId = null;
let momentDraft = null;
let momentGift = null;

const momentPacksEl = document.getElementById("moment-packs");
const momentAssetListEl = document.getElementById("moment-asset-list");
const momentAssetSummaryEl = document.getElementById("moment-asset-summary");
const momentSourceStatus = document.getElementById("moment-source-status");
const momentEditor = document.getElementById("moment-editor");
const momentLevelList = document.getElementById("moment-level-list");
const momentPackMenu = document.getElementById("moment-pack-menu");

function momentIcon(kind) {
  if (kind === "giftCombo") return "#i-gift";
  if (kind === "follows") return "#i-users";
  if (kind === "shares") return "#i-share";
  if (kind === "likes") return "#i-heart";
  return "#i-zap";
}

function momentTriggerText(pack) {
  const trigger = pack.trigger || {};
  if (trigger.type === "giftCombo") return "Gift combo · " + (trigger.giftName || "Gift");
  if (trigger.type === "follows") return "New followers this stream";
  if (trigger.type === "shares") return "Shares this stream";
  if (trigger.type === "likes") return "Likes this stream";
  return "Manual";
}

function momentLevelText(pack, level) {
  if (pack.trigger.type === "giftCombo") return "x" + level.threshold;
  if (pack.trigger.type === "manual") return "Manual";
  return "+" + Number(level.threshold).toLocaleString("en-US");
}

function momentLabel(pack, level) {
  if (pack.trigger.type === "giftCombo") return (pack.trigger.giftName || "Gift") + " x" + level.threshold;
  if (pack.trigger.type === "follows") return "+" + level.threshold + " followers";
  if (pack.trigger.type === "shares") return "+" + level.threshold + " shares";
  if (pack.trigger.type === "likes") return Number(level.threshold).toLocaleString("en-US") + " likes";
  return pack.name || "Moment";
}

function momentBytes(size) {
  if (size >= 1024 * 1024) return (size / (1024 * 1024)).toFixed(1) + " MB";
  if (size >= 1024) return Math.round(size / 1024) + " KB";
  return size + " B";
}

function momentAsset(file) {
  return momentAssets.find(asset => asset.file === file) || null;
}

function momentClipOptions(selected) {
  const options = MOMENT_BUILTINS.map(([id, name]) => '<option value="builtin:' + id + '"' + (selected === "builtin:" + id ? " selected" : "") + ">" + name + "</option>").join("");
  const files = momentAssets.map(asset => {
    const meta = asset.duration ? " · " + asset.duration.toFixed(1) + "s" : "";
    return '<option value="file:' + esc(asset.file) + '"' + (selected === "file:" + asset.file ? " selected" : "") + ">" + esc(asset.name) + meta + "</option>";
  }).join("");
  const custom = selected === "file:__missing" ? '<option value="file:__missing" selected>Missing clip</option>' : "";
  return options + files + custom;
}

function renderMomentAssets() {
  momentAssetListEl.innerHTML = "";
  momentAssetSummaryEl.textContent = momentAssets.length ? momentAssets.length + " clip" + (momentAssets.length === 1 ? "" : "s") + " stored on this PC." : "No clips uploaded.";
  if (!momentAssets.length) {
    const empty = document.createElement("p");
    empty.className = "item-sub";
    empty.style.padding = "10px 0";
    empty.textContent = "Upload an MP4, WebM, GIF, PNG or WebP clip. It stays on this PC.";
    momentAssetListEl.appendChild(empty);
    return;
  }
  momentAssets.forEach(asset => {
    const row = document.createElement("div");
    row.className = "moment-asset";
    const thumb = document.createElement("span");
    thumb.className = "moment-asset-thumb";
    thumb.textContent = asset.kind === "video" ? "VID" : "IMG";
    const info = document.createElement("div");
    info.className = "moment-asset-info";
    const title = document.createElement("b");
    title.textContent = asset.name;
    const meta = document.createElement("small");
    const parts = [];
    if (asset.duration) parts.push(asset.duration.toFixed(1) + "s");
    if (asset.width && asset.height) parts.push(asset.width + "×" + asset.height);
    if (asset.size) parts.push(momentBytes(asset.size));
    meta.textContent = parts.join(" · ") || (asset.kind === "video" ? "Video clip" : "Image");
    info.append(title, meta);
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "btn sm";
    preview.textContent = "Preview";
    preview.addEventListener("click", () => openMomentPreview({ kind: "file", file: asset.file }, asset.name));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn sm";
    remove.textContent = "Delete";
    remove.addEventListener("click", () => deleteMomentAsset(asset));
    row.append(thumb, info, preview, remove);
    momentAssetListEl.appendChild(row);
  });
}

function renderMomentPacks() {
  momentPacksEl.innerHTML = "";
  document.getElementById("moment-empty").hidden = momentSet.packs.length > 0;
  momentSet.packs.forEach(pack => {
    const card = document.createElement("div");
    card.className = "moment-pack-card" + (pack.enabled ? "" : " is-off");

    const head = document.createElement("div");
    head.className = "moment-pack-head";
    const icon = document.createElement("span");
    icon.className = "moment-pack-icon";
    icon.innerHTML = '<svg class="icon"><use href="' + momentIcon(pack.trigger.type) + '"/></svg>';
    const info = document.createElement("div");
    info.className = "moment-pack-info";
    const title = document.createElement("b");
    title.textContent = pack.name;
    const sub = document.createElement("small");
    sub.textContent = momentTriggerText(pack);
    info.append(title, sub);
    const toggle = document.createElement("label");
    toggle.className = "toggle";
    toggle.title = "Enable or disable this pack";
    toggle.innerHTML = '<input type="checkbox"' + (pack.enabled ? " checked" : "") + '><i></i>';
    toggle.querySelector("input").addEventListener("change", async event => {
      pack.enabled = event.target.checked;
      await saveMoments();
      renderMomentPacks();
    });
    head.append(icon, info, toggle);

    const levels = document.createElement("div");
    levels.className = "moment-pack-levels";
    pack.levels.forEach(level => {
      const chip = document.createElement("span");
      chip.className = "moment-level-chip" + (level.enabled ? "" : " is-off");
      chip.textContent = momentLevelText(pack, level);
      levels.appendChild(chip);
    });

    const actions = document.createElement("div");
    actions.className = "moment-pack-actions";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "btn sm";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => openMomentEditor(pack));
    const first = pack.levels.find(level => level.enabled) || pack.levels[0];
    const test = document.createElement("button");
    test.type = "button";
    test.className = "btn sm";
    test.textContent = pack.trigger.type === "manual" ? "Run" : "Test";
    test.disabled = !first;
    test.addEventListener("click", () => {
      if (!first) return;
      if (pack.trigger.type === "manual") triggerMoment(pack, first);
      else testMomentLevel(pack, first);
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "moment-pack-x";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Delete pack");
    remove.addEventListener("click", async () => {
      if (!confirm("Delete the pack “" + pack.name + "”?")) return;
      momentSet.packs = momentSet.packs.filter(item => item.id !== pack.id);
      await saveMoments();
      renderMomentPacks();
    });
    actions.append(edit, test, remove);
    card.append(head, levels, actions);
    momentPacksEl.appendChild(card);
  });
}

function applyMomentState(state) {
  if (!state) return;
  momentState = state;
  const connected = Number(state.sourceConnected || 0);
  momentSourceStatus.textContent = connected ? "Source connected" + (connected > 1 ? " · " + connected : "") : "Source not connected";
  momentSourceStatus.classList.toggle("off", !connected);
}

function renderMomentToolbar() {
  document.getElementById("moment-master").checked = momentSet.enabled !== false;
  document.getElementById("moment-volume").value = String(momentSet.volume ?? 80);
  document.getElementById("moment-fit").value = momentSet.fit || "cover";
  document.getElementById("moment-max").value = String(momentSet.maxSeconds || 8);
}

function renderMoments() {
  renderMomentToolbar();
  renderMomentPacks();
  renderMomentAssets();
}

async function loadMoments() {
  try {
    const response = await fetch("/api/moments", { cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    if (data.moments) momentSet = data.moments;
    momentAssets = Array.isArray(data.assets) ? data.assets : [];
    applyMomentState(data.state);
  } catch (error) {
    momentSourceStatus.textContent = "Engine offline";
    momentSourceStatus.classList.add("off");
  }
  renderMoments();
}

async function saveMoments() {
  try {
    const response = await fetch("/api/moments", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(momentSet)
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    if (data.moments) momentSet = data.moments;
  } catch (error) {
    toast("Could not save moments: " + error.message);
  }
  renderMomentToolbar();
}

function newMomentLevel(threshold, builtin) {
  return {
    id: "level-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
    threshold,
    enabled: true,
    clip: { kind: "builtin", id: builtin || "gift-burst", file: "" },
    volume: 100,
    queue: ""
  };
}

function newMomentPack(kind) {
  const id = "pack-" + Date.now().toString(36);
  if (kind === "giftCombo") {
    const rose = (giftCatalog || []).find(gift => gift.name === "Rose") || (giftCatalog || [])[1] || { id: 5655, name: "Rose" };
    return {
      id,
      name: "Gift combo",
      enabled: true,
      trigger: { type: "giftCombo", giftId: rose.id, giftName: rose.name },
      levels: [newMomentLevel(10, "gift-burst"), newMomentLevel(50, "gift-burst"), newMomentLevel(100, "gift-burst")]
    };
  }
  if (kind === "follows") return { id, name: "New followers", enabled: true, trigger: { type: "follows" }, levels: [newMomentLevel(5, "confetti"), newMomentLevel(10, "confetti"), newMomentLevel(25, "spotlight")] };
  if (kind === "shares") return { id, name: "Shares", enabled: true, trigger: { type: "shares" }, levels: [newMomentLevel(10, "spotlight"), newMomentLevel(25, "spotlight"), newMomentLevel(50, "confetti")] };
  if (kind === "likes") return { id, name: "Likes", enabled: true, trigger: { type: "likes" }, levels: [newMomentLevel(1000, "like-wave"), newMomentLevel(5000, "like-wave"), newMomentLevel(10000, "like-wave")] };
  return { id, name: "By hand", enabled: true, trigger: { type: "manual" }, levels: [newMomentLevel(0, "spotlight")] };
}

function renderMomentGift() {
  document.getElementById("moment-gift-selected").textContent = momentGift ? momentGift.name + " · ID " + momentGift.id : "No gift selected";
  const input = document.getElementById("moment-gift-input");
  if (momentGift && !input.value) input.value = momentGift.name;
}

function renderMomentGiftResults(query) {
  const box = document.getElementById("moment-gift-results");
  const needle = query.trim().toLowerCase();
  if (!needle) {
    box.hidden = true;
    return;
  }
  const hits = (giftCatalog || []).filter(gift => gift.name.toLowerCase().includes(needle) || String(gift.id).includes(needle)).slice(0, 12);
  box.innerHTML = "";
  if (!hits.length) {
    box.hidden = true;
    return;
  }
  hits.forEach(gift => {
    const button = document.createElement("button");
    button.type = "button";
    button.innerHTML = '<span>' + esc(gift.name) + '</span><small>ID ' + gift.id + "</small>";
    button.addEventListener("click", () => {
      momentGift = { id: gift.id, name: gift.name };
      document.getElementById("moment-gift-input").value = gift.name;
      renderMomentGift();
      box.hidden = true;
    });
    box.appendChild(button);
  });
  box.hidden = false;
}

function renderMomentTriggerUI() {
  const kind = document.getElementById("moment-trigger").value;
  document.getElementById("moment-gift-field").hidden = kind !== "giftCombo";
  if (kind === "giftCombo" && !momentGift) {
    const rose = (giftCatalog || []).find(gift => gift.name === "Rose") || (giftCatalog || [])[1];
    if (rose) {
      momentGift = { id: rose.id, name: rose.name };
      document.getElementById("moment-gift-input").value = rose.name;
      renderMomentGift();
    }
  }
  const note = document.getElementById("moment-trigger-note");
  note.textContent = kind === "giftCombo"
    ? "Tracks each viewer's combo for this gift. A second viewer starts their own combo."
    : kind === "manual"
      ? "Manual packs have no threshold. Run them from here or from the tray."
      : "Counts reset when a new stream starts. Hype starts counting from the moment it connects.";
}

function momentLevelRow(level) {
  const row = document.createElement("div");
  row.className = "moment-level";
  row.dataset.id = level.id;

  const threshold = document.createElement("label");
  threshold.className = "moment-threshold";
  const kind = document.getElementById("moment-trigger").value;
  if (kind === "manual") threshold.innerHTML = "<span class=\"item-sub\">Manual</span>";
  else threshold.innerHTML = '<span class="item-sub">At</span><input class="input" type="number" min="1" data-k="threshold" value="' + Number(level.threshold || 1) + '">';

  const clip = document.createElement("select");
  clip.className = "select";
  clip.dataset.k = "clip";
  const selected = level.clip.kind === "file"
    ? "file:" + level.clip.file
    : "builtin:" + (level.clip.id || "gift-burst");
  clip.innerHTML = momentClipOptions(momentAsset(level.clip.file) || level.clip.kind !== "file" ? selected : "file:__missing");
  clip.addEventListener("change", () => {
    const value = clip.value;
    const preview = document.createElement("span");
    preview.className = "moment-clip-note";
    preview.textContent = value.startsWith("file:") ? "Local clip" : "Built-in animation";
    row.querySelector(".moment-clip-note")?.remove();
    row.appendChild(preview);
  });

  const volume = document.createElement("label");
  volume.className = "moment-volume";
  volume.innerHTML = '<span class="item-sub">Vol</span><input class="input" type="number" min="0" max="100" data-k="volume" value="' + Number(level.volume ?? 100) + '">';

  const queue = document.createElement("select");
  queue.className = "select";
  queue.dataset.k = "queue";
  queue.innerHTML = '<option value="">Use default</option><option value="queue">Queue</option><option value="interrupt">Interrupt</option><option value="skip">Skip if busy</option>';
  queue.value = level.queue || "";

  const enabled = document.createElement("label");
  enabled.className = "switch-label";
  enabled.innerHTML = '<span class="toggle"><input type="checkbox" data-k="enabled"' + (level.enabled !== false ? " checked" : "") + '><i></i></span>';

  const preview = document.createElement("button");
  preview.type = "button";
  preview.className = "btn sm";
  preview.textContent = "Preview";
  preview.addEventListener("click", () => {
    const draft = captureMomentLevel(row);
    const pack = captureMomentPack();
    openMomentPreview(draft.clip, momentLabel(pack, draft));
  });

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "flow-action-x";
  remove.textContent = "×";
  remove.setAttribute("aria-label", "Remove level");
  remove.addEventListener("click", () => row.remove());

  row.append(threshold, clip, volume, queue, enabled, preview, remove);
  return row;
}

function renderMomentLevels(levels) {
  momentLevelList.innerHTML = "";
  levels.forEach(level => momentLevelList.appendChild(momentLevelRow(level)));
}

function captureMomentLevel(row) {
  const clipValue = row.querySelector('[data-k="clip"]').value;
  const clip = clipValue.startsWith("file:")
    ? { kind: "file", id: "", file: clipValue.slice(5) === "__missing" ? "" : clipValue.slice(5) }
    : { kind: "builtin", id: clipValue.slice(8), file: "" };
  const threshold = row.querySelector('[data-k="threshold"]');
  return {
    id: row.dataset.id,
    threshold: threshold ? Number(threshold.value) || 1 : 0,
    enabled: row.querySelector('[data-k="enabled"]').checked,
    clip,
    volume: Number(row.querySelector('[data-k="volume"]').value) || 0,
    queue: row.querySelector('[data-k="queue"]').value
  };
}

function captureMomentPack() {
  return {
    id: momentDraft.id,
    name: document.getElementById("moment-pack-name").value.trim() || "Untitled pack",
    enabled: momentDraft.enabled !== false,
    trigger: {
      type: document.getElementById("moment-trigger").value,
      giftId: momentGift ? Number(momentGift.id) || 0 : 0,
      giftName: momentGift ? momentGift.name : ""
    },
    levels: [...momentLevelList.querySelectorAll(".moment-level")].map(captureMomentLevel)
  };
}

function openMomentEditor(pack) {
  editingPackId = pack ? pack.id : null;
  momentDraft = pack ? JSON.parse(JSON.stringify(pack)) : newMomentPack("manual");
  document.getElementById("moment-editor-title").textContent = pack ? "Edit pack" : "New pack";
  document.getElementById("moment-pack-name").value = momentDraft.name;
  document.getElementById("moment-trigger").value = momentDraft.trigger.type || "manual";
  momentGift = momentDraft.trigger.giftId
    ? { id: momentDraft.trigger.giftId, name: momentDraft.trigger.giftName || "Gift" }
    : null;
  document.getElementById("moment-gift-input").value = momentGift ? momentGift.name : "";
  renderMomentGift();
  renderMomentTriggerUI();
  renderMomentLevels(momentDraft.levels || []);
  momentEditor.hidden = false;
}

function closeMomentEditor() {
  momentEditor.hidden = true;
  editingPackId = null;
  momentDraft = null;
  momentGift = null;
}

async function saveMomentPack() {
  const pack = captureMomentPack();
  const index = momentSet.packs.findIndex(item => item.id === pack.id);
  if (index >= 0) momentSet.packs[index] = pack;
  else momentSet.packs.push(pack);
  closeMomentEditor();
  await saveMoments();
  renderMomentPacks();
  toast("Pack saved");
}

function testMomentLevel(pack, level) {
  if (momentState && Number(momentState.sourceConnected || 0) > 0) {
    fetch("/api/moments/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ packId: pack.id, levelId: level.id })
    }).then(async response => {
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || !data.ok) throw new Error((data && data.error) || "HTTP " + response.status);
      toast("Sent to the moments source");
    }).catch(error => toast("Could not test the moment: " + error.message));
    return;
  }
  openMomentPreview(level.clip, momentLabel(pack, level));
}

function triggerMoment(pack, level) {
  fetch("/api/moments/trigger", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ packId: pack.id, levelId: level.id })
  }).then(async response => {
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.ok) throw new Error((data && data.error) || "HTTP " + response.status);
    toast("Ran " + pack.name);
  }).catch(error => toast("Could not run the moment: " + error.message));
}

function openMomentPreview(clip, label) {
  const origin = location.protocol === "http:" || location.protocol === "https:" ? location.origin : "http://127.0.0.1:7788";
  const params = new URLSearchParams({ preview: "1", muted: "1", label: label || "Moment" });
  if (clip.kind === "file" && clip.file) {
    params.set("file", "1");
    params.set("url", "/media/moments/" + encodeURIComponent(clip.file));
  } else {
    params.set("builtin", clip.id || "gift-burst");
  }
  document.getElementById("moment-preview-label").textContent = label || "Moment";
  document.getElementById("moment-preview-frame").src = origin + "/moments.html?" + params.toString();
  document.getElementById("moment-preview").hidden = false;
}

function closeMomentPreview() {
  document.getElementById("moment-preview").hidden = true;
  document.getElementById("moment-preview-frame").src = "about:blank";
}

async function deleteMomentAsset(asset) {
  if (!confirm("Delete the clip “" + asset.name + "”?")) return;
  try {
    const response = await fetch("/api/moments/assets/" + encodeURIComponent(asset.id), { method: "DELETE" });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.ok) throw new Error((data && data.error) || "HTTP " + response.status);
    momentAssets = momentAssets.filter(item => item.id !== asset.id);
    renderMomentAssets();
    toast("Clip deleted");
  } catch (error) {
    toast("Could not delete the clip: " + error.message);
  }
}

function readMomentMetadata(file) {
  return new Promise(resolve => {
    const video = file.type.startsWith("video/");
    const url = URL.createObjectURL(file);
    const media = video ? document.createElement("video") : new Image();
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      const duration = video ? Number(media.duration) || 0 : 0;
      const width = video ? media.videoWidth || 0 : media.naturalWidth || 0;
      const height = video ? media.videoHeight || 0 : media.naturalHeight || 0;
      URL.revokeObjectURL(url);
      resolve({ duration, width, height });
    };
    media.onloadedmetadata = done;
    media.onload = done;
    media.onerror = done;
    setTimeout(done, 5000);
    if (video) {
      media.preload = "metadata";
      media.src = url;
    } else {
      media.src = url;
    }
  });
}

async function uploadMomentClip(file) {
  if (!file) return;
  if (file.size > 50 * 1024 * 1024) {
    toast("Moment clips must be 50 MB or smaller");
    return;
  }
  const button = document.getElementById("moment-upload");
  button.disabled = true;
  button.textContent = "Uploading…";
  try {
    const meta = await readMomentMetadata(file);
    const form = new FormData();
    form.append("name", file.name.replace(/\.[^.]+$/, ""));
    form.append("file", file, file.name);
    form.append("duration", String(meta.duration));
    form.append("width", String(meta.width));
    form.append("height", String(meta.height));
    const response = await fetch("/api/moments/assets", { method: "POST", body: form });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.ok) throw new Error((data && data.error) || "HTTP " + response.status);
    momentAssets.push(data.asset);
    renderMomentAssets();
    toast("Clip uploaded");
  } catch (error) {
    toast("Could not upload the clip: " + error.message);
  } finally {
    button.disabled = false;
    button.textContent = "Upload clip";
    document.getElementById("moment-upload-input").value = "";
  }
}

document.getElementById("moment-master")?.addEventListener("change", async event => {
  momentSet.enabled = event.target.checked;
  await saveMoments();
});

document.getElementById("moment-volume")?.addEventListener("change", async event => {
  momentSet.volume = Number(event.target.value) || 0;
  await saveMoments();
});

document.getElementById("moment-fit")?.addEventListener("change", async event => {
  momentSet.fit = event.target.value;
  await saveMoments();
});

document.getElementById("moment-max")?.addEventListener("change", async event => {
  momentSet.maxSeconds = Number(event.target.value) || 8;
  await saveMoments();
});

document.getElementById("moment-reset")?.addEventListener("click", async () => {
  try {
    const response = await fetch("/api/moments/reset", { method: "POST" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    toast("Moment counters reset for this stream");
  } catch (error) {
    toast("Could not reset the counters: " + error.message);
  }
});

document.getElementById("moment-add")?.addEventListener("click", event => {
  event.preventDefault();
  momentPackMenu.hidden = !momentPackMenu.hidden;
});

document.querySelectorAll("[data-moment-pack]").forEach(button => {
  button.addEventListener("click", () => {
    const kind = button.dataset.momentPack;
    momentPackMenu.hidden = true;
    const pack = newMomentPack(kind);
    momentSet.packs.push(pack);
    openMomentEditor(pack);
  });
});

document.addEventListener("click", event => {
  if (!momentPackMenu || momentPackMenu.hidden) return;
  if (!event.target.closest("#moment-add") && !event.target.closest("#moment-pack-menu")) momentPackMenu.hidden = true;
});

document.getElementById("moment-editor-close")?.addEventListener("click", closeMomentEditor);
momentEditor?.addEventListener("click", event => {
  if (event.target === momentEditor) closeMomentEditor();
});
document.getElementById("moment-trigger")?.addEventListener("change", () => {
  renderMomentTriggerUI();
  renderMomentLevels([...momentLevelList.querySelectorAll(".moment-level")].map(captureMomentLevel));
});
document.getElementById("moment-gift-input")?.addEventListener("input", event => renderMomentGiftResults(event.target.value));
document.getElementById("moment-gift-input")?.addEventListener("focus", event => renderMomentGiftResults(event.target.value));
document.getElementById("moment-level-add")?.addEventListener("click", () => {
  const levels = [...momentLevelList.querySelectorAll(".moment-level")].map(captureMomentLevel);
  const last = levels[levels.length - 1];
  const kind = document.getElementById("moment-trigger").value;
  const step = kind === "likes" ? 1000 : last && last.threshold >= 100 ? 50 : 10;
  const threshold = last ? last.threshold + step : step;
  const builtin = kind === "follows" ? "confetti" : kind === "likes" ? "like-wave" : kind === "shares" || kind === "manual" ? "spotlight" : "gift-burst";
  momentLevelList.appendChild(momentLevelRow(newMomentLevel(threshold, builtin)));
});
document.getElementById("moment-save")?.addEventListener("click", saveMomentPack);
document.getElementById("moment-pack-test")?.addEventListener("click", () => {
  const pack = captureMomentPack();
  const first = pack.levels.find(level => level.enabled);
  if (!first) {
    toast("Enable a level first");
    return;
  }
  openMomentPreview(first.clip, momentLabel(pack, first));
});

document.getElementById("moment-preview-close")?.addEventListener("click", closeMomentPreview);
document.getElementById("moment-preview")?.addEventListener("click", event => {
  if (event.target === document.getElementById("moment-preview")) closeMomentPreview();
});

document.getElementById("moment-upload")?.addEventListener("click", () => document.getElementById("moment-upload-input").click());
document.getElementById("moment-upload-input")?.addEventListener("change", event => uploadMomentClip(event.target.files[0]));

async function refreshMomentState() {
  try {
    const response = await fetch("/api/moments/state", { cache: "no-store" });
    if (response.ok) applyMomentState(await response.json());
  } catch (error) {
    // The engine is offline.
  }
}

loadMoments();
setInterval(() => {
  if (!document.getElementById("screen-moments")?.classList.contains("active")) return;
  refreshMomentState();
}, 5000);

// ---------- Command palette ----------
const COMMANDS = [
  { group: "Go to", label: "Home", hint: "Status and recent activity", icon: "i-home", run: () => showScreen("home") },
  { group: "Go to", label: "Features", hint: "Turn features on or off", icon: "i-sliders", run: () => showScreen("features") },
  { group: "Go to", label: "Events", hint: "Live event console and replay", icon: "i-activity", run: () => showScreen("events") },
  { group: "Go to", label: "Alerts", hint: "Rules, media and sounds", icon: "i-bell", run: () => showScreen("alerts") },
  { group: "Go to", label: "Flow", hint: "Scheduled run-of-show cues", icon: "i-clock", feature: "flow", run: () => showScreen("flow") },
  { group: "Go to", label: "Moments", hint: "Full-screen milestone clips", icon: "i-zap", feature: "moments", run: () => showScreen("moments") },
  { group: "Go to", label: "Recap", hint: "Last stream as a designed post", icon: "i-recap", feature: "recap", run: () => showScreen("recap") },
  { group: "Go to", label: "Overlays", hint: "Widgets and layout", icon: "i-layout", run: () => showScreen("overlays") },
  { group: "Go to", label: "Voices", hint: "Text to speech", icon: "i-mic", run: () => showScreen("voices") },
  { group: "Go to", label: "Viewers", hint: "Spoken welcomes", icon: "i-users", run: () => showScreen("viewers") },
  { group: "Go to", label: "Integrations", hint: "OBS browser source, GoXLR and voices", icon: "i-link", run: () => showScreen("integrations") },
  { group: "Go to", label: "Settings", hint: "App updates", icon: "i-settings", run: () => showScreen("settings") },
  { group: "Actions", label: "Toggle dark and light theme", hint: "Change the dashboard appearance", icon: "i-settings", run: () => themeToggle.click() },
  { group: "Actions", label: "Copy overlay link", hint: "Paste into OBS or your app", icon: "i-copy", run: () => copyText(document.getElementById("overlay-url").value).then(ok => toast(ok ? "Overlay link copied" : "Could not copy")) },
  { group: "Actions", label: "Test a gift alert", hint: "Send a rose to the overlay", icon: "i-gift", run: () => document.querySelector('[data-test="gift"]').click() },
  { group: "Actions", label: "Test a follow alert", hint: "Send a follow to the overlay", icon: "i-users", run: () => document.querySelector('[data-test="follow"]').click() },
  { group: "Actions", label: "Replay last 60s", hint: "Re-run recent events for overlays", icon: "i-activity", feature: "eventReplay", run: () => { showScreen("events"); setTimeout(startReplay, 800); } },
  { group: "Open preview", label: "Live combined overlay", hint: "The browser source used in OBS", icon: "i-layout", run: () => window.open("overlay.html", "_blank") },
  { group: "Open preview", label: "All overlay widgets", hint: "Alerts, chat, goals and more", icon: "i-layout", run: () => window.open("overlay-gallery.html", "_blank") },
  { group: "Open preview", label: "Gift jar", hint: "Physics jar with real gift art", icon: "i-gift", run: () => window.open("overlay-demo.html", "_blank") },
  { group: "Open preview", label: "Like counter", hint: "Three styles and Auto", icon: "i-heart", run: () => window.open("like-counter.html", "_blank") },
  { group: "Open preview", label: "Webcam borders", hint: "Animated seasonal frames", icon: "i-layout", run: () => window.open("webcam-borders.html", "_blank") },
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

document.getElementById("home-open-alerts")?.addEventListener("click", event => {
  event.preventDefault();
  showScreen("alerts");
});

function fillWelcomeVoice() {
  const select = document.getElementById("welcome-voice");
  if (!select) return;
  const current = select.value;
  select.innerHTML = "";
  select.appendChild(option("Use the global TTS voice", ""));
  if (ttsVoices.length) {
    const group = document.createElement("optgroup");
    group.label = "Windows voices";
    ttsVoices.forEach(name => group.appendChild(option(name, "sapi:" + name)));
    select.appendChild(group);
  }
  const local = localVoices.filter(voice => voice.installed && voice.engine !== "sapi" && featureEnabled("localVoices"));
  if (local.length) {
    const group = document.createElement("optgroup");
    group.label = "Local voices";
    local.forEach(voice => {
      const prefix = voice.engine === "piper" ? "Piper — " : "Kokoro — ";
      group.appendChild(option(prefix + voice.name, voice.id));
    });
    select.appendChild(group);
  }
  const wanted = welcomeSettings.voice || current;
  if (wanted && [...select.options].some(item => item.value === wanted)) select.value = wanted;
  else if (!wanted) select.value = "";
}

function fillAlertVoice() {
  const select = document.getElementById("alert-voice");
  if (!select) return;
  const current = select.value;
  select.innerHTML = "";
  select.appendChild(option("Use the global TTS voice", ""));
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
  fillWelcomeVoice();
  if (typeof renderVoiceLab === "function") renderVoiceLab();
}

// ---------- Welcome behavior ----------
const WELCOME_SAMPLES = {
  new: { name: "sam", greeting: "Welcome in", visits: 1, label: "new viewers" },
  returning: { name: "Kofi", greeting: "Welcome back", visits: 14, label: "returning viewers" },
  follower: { name: "zoe", greeting: "Thanks for the follow", visits: 3, label: "new followers" },
  firstchat: { name: "ana", greeting: "Welcome in", visits: 4, label: "first-time chatters" }
};
const WELCOME_AUDIENCE_LABELS = { new: "New viewer", returning: "Returning viewer", follower: "New follower", firstchat: "First chat" };
const WELCOME_STORE = "hype-welcome-v1";
const welcomeState = { new: "tts", returning: "tts", follower: "tts", firstchat: "tts" };
const welcomeCard = document.getElementById("welcome-card");
const welcomeMaster = document.getElementById("welcome-master");
const welcomeSummary = document.getElementById("welcome-summary");
const welcomeTts = document.getElementById("welcome-tts");
const welcomeWho = document.getElementById("welcome-preview-who");
const welcomePreviewLabels = new Map([...welcomeWho.options].map(option => [option.value, option.textContent]));
const welcomeVoiceSelect = document.getElementById("welcome-voice");
const welcomeVoicePreview = document.getElementById("welcome-voice-preview");
const welcomePreviewLive = document.getElementById("welcome-preview-live");
const welcomeGap = document.getElementById("welcome-gap");
let welcomeSettings = { voice: "", tts: welcomeTts.value, gap: "8 seconds" };

function renderWelcomeTemplate(template, sample) {
  return template
    .replace(/\{name\}/gi, sample.name || sample.displayName || "friend")
    .replace(/\{greeting\}/gi, sample.greeting || "Welcome in")
    .replace(/\{visits\}/gi, String(sample.visits || 1));
}

function stripEmoji(text) {
  return text
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function welcomeGapMs() {
  return (parseInt(welcomeGap.value, 10) || 8) * 1000;
}

function saveWelcomeSettings() {
  welcomeSettings = {
    master: welcomeMaster.checked,
    state: { ...welcomeState },
    tts: welcomeTts.value,
    voice: welcomeVoiceSelect.value || "",
    gap: welcomeGap.value
  };
  try { localStorage.setItem(WELCOME_STORE, JSON.stringify(welcomeSettings)); } catch (error) { /* ignore */ }
}

function loadWelcomeSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(WELCOME_STORE) || "null");
    if (!saved) return;
    welcomeMaster.checked = saved.master !== false;
    if (saved.state) {
      Object.keys(welcomeState).forEach(key => {
        welcomeState[key] = saved.state[key] === "off" ? "off" : "tts";
      });
    }
    if (saved.tts) welcomeTts.value = saved.tts;
    if (saved.gap) welcomeGap.value = saved.gap;
    welcomeSettings.voice = saved.voice || "";
  } catch (error) { /* ignore */ }
}

function updateWelcomeSummary() {
  if (!featureEnabled("welcomes")) {
    welcomeSummary.textContent = "Off in Features";
    welcomeSummary.classList.add("off");
    return;
  }
  if (!welcomeMaster.checked) {
    welcomeSummary.textContent = "Paused";
    welcomeSummary.classList.add("off");
    return;
  }
  welcomeSummary.classList.remove("off");
  const voices = Object.values(welcomeState).filter(mode => mode === "tts").length;
  welcomeSummary.textContent = voices ? voices + " voice" : "All off";
}

function updateWelcomePreview() {
  if (welcomePreviewLive) welcomePreviewLive.hidden = true;
  welcomeWho.querySelectorAll("option").forEach(option => {
    if (welcomePreviewLabels.has(option.value)) option.textContent = welcomePreviewLabels.get(option.value);
  });
  const sample = WELCOME_SAMPLES[welcomeWho.value];
  const disabled = !featureEnabled("welcomes");
  const paused = !welcomeMaster.checked;
  const voiceOn = !disabled && !paused && welcomeState[welcomeWho.value] === "tts" && featureEnabled("tts");
  const ttsText = stripEmoji(renderWelcomeTemplate(welcomeTts.value, sample));

  welcomeVoicePreview.classList.toggle("off", !voiceOn);
  welcomeVoicePreview.querySelector("p").textContent = disabled
    ? "Welcomes are turned off in Features."
    : paused
      ? "Welcomes are paused."
      : voiceOn
        ? (ttsText || "Add a spoken welcome.")
        : "Voice is off for " + sample.label + ".";
}

function updateWelcomeCounts() {
  const counter = document.getElementById("welcome-tts-count");
  if (counter) counter.textContent = welcomeTts.value.length + "/200";
  welcomeTts.classList.toggle("over", welcomeTts.value.length > 200);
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
      welcomeState[audience] = button.dataset.val === "off" ? "off" : "tts";
      group.querySelectorAll("button").forEach(item => {
        const on = item === button;
        item.classList.toggle("on", on);
        item.setAttribute("aria-pressed", String(on));
      });
      refreshWelcome();
      saveWelcomeSettings();
    });
  });
});

welcomeMaster.addEventListener("change", () => {
  welcomeCard.classList.toggle("off", !welcomeMaster.checked);
  refreshWelcome();
  saveWelcomeSettings();
});

welcomeTts.addEventListener("input", () => {
  refreshWelcome();
  saveWelcomeSettings();
});

welcomeGap.addEventListener("change", saveWelcomeSettings);
welcomeVoiceSelect.addEventListener("change", saveWelcomeSettings);

document.querySelectorAll(".token").forEach(tokenButton => {
  tokenButton.addEventListener("click", event => {
    event.preventDefault();
    const token = tokenButton.dataset.token;
    const active = document.activeElement;
    const input = active && active.id === "welcome-tts" ? active : welcomeTts;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    input.value = input.value.slice(0, start) + token + input.value.slice(end);
    input.focus();
    input.selectionStart = input.selectionEnd = start + token.length;
    refreshWelcome();
    saveWelcomeSettings();
  });
});

welcomeWho.addEventListener("change", updateWelcomePreview);

document.getElementById("welcome-play").addEventListener("click", event => {
  event.preventDefault();
  if (!featureEnabled("welcomes")) {
    toast("Welcomes are turned off in Features");
    return;
  }
  if (!featureEnabled("tts")) {
    toast("Text to speech is turned off in Features");
    return;
  }
  if (!welcomeMaster.checked) {
    toast("Welcomes are paused");
    return;
  }
  const sample = WELCOME_SAMPLES[welcomeWho.value];
  const text = stripEmoji(renderWelcomeTemplate(welcomeTts.value, sample)) || "Welcome in!";
  speakWelcome(text, welcomeVoiceSelect.value, { quiet: false });
});

// The live connector calls this for a member join, first chat or follow:
// handleWelcomeEvent("new" | "returning" | "follower" | "firstchat", viewer)
const welcomedUsers = new Set();
let lastWelcomeAt = 0;

function addRecentWelcome(user, audience, label) {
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
  detail.textContent = WELCOME_AUDIENCE_LABELS[audience] + " · " + label;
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
  if (!featureEnabled("welcomes")) {
    return { ok: false, message: "Welcomes are turned off in Features" };
  }
  if (!welcomeMaster.checked) {
    return { ok: false, message: "Welcomes are paused" };
  }
  if (welcomeState[audience] !== "tts") {
    return { ok: false, message: "Welcomes are off for " + user.label };
  }
  if (!featureEnabled("tts")) {
    return { ok: false, message: "Text to speech is turned off in Features" };
  }

  const key = String(user.id || user.name).toLowerCase();
  if (!options.ignoreHistory && welcomedUsers.has(key)) {
    return { ok: false, message: user.name + " was already welcomed this stream" };
  }

  if (!options.bypassLimit && Date.now() - lastWelcomeAt < welcomeGapMs()) {
    const wait = Math.ceil((welcomeGapMs() - (Date.now() - lastWelcomeAt)) / 1000);
    return { ok: false, message: "Holding welcomes for another " + wait + "s" };
  }

  const ttsText = stripEmoji(renderWelcomeTemplate(welcomeTts.value, user)) || "Welcome in!";
  if (!options.ignoreHistory) welcomedUsers.add(key);
  if (!options.bypassLimit) lastWelcomeAt = Date.now();
  if (welcomeWho.value !== audience) {
    welcomeWho.value = audience;
    updateWelcomePreview();
  }

  if (welcomeVoicePreview) {
    welcomeVoicePreview.classList.remove("off");
    welcomeVoicePreview.querySelector("p").textContent = ttsText;
  }
  if (welcomePreviewLive) {
    welcomePreviewLive.hidden = !!options.bypassLimit && !options.replay;
    welcomePreviewLive.textContent = options.replay ? "Replay" : "Live event";
  }
  if (!options.bypassLimit || options.replay) {
    const selectedOption = welcomeWho.selectedOptions[0];
    if (selectedOption) selectedOption.textContent = WELCOME_AUDIENCE_LABELS[audience] + " · " + (user.displayName || user.name);
  }

  if (!options.silent) {
    speakWelcome(ttsText, welcomeVoiceSelect.value, { quiet: true });
  }

  if (!options.replay) addRecentWelcome(user, audience, "voice");

  return {
    ok: true,
    message: "Welcomed " + user.name + " with voice",
    mode: "tts",
    voiceOn: true,
    ttsText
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
  if (stamp) stamp.textContent = "Test queued";
  toast(result.message);
});

loadWelcomeSettings();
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

function updateIdentity() {
  const username = String(liveStatus?.username || "Hype").replace(/^@/, "");
  const initial = (username.charAt(0) || "H").toUpperCase();
  const accountName = document.getElementById("account-name");
  const accountAvatar = document.getElementById("account-avatar");
  const topbarAvatar = document.getElementById("topbar-avatar");
  if (accountName) accountName.textContent = liveStatus?.username ? "@" + username : "Hype";
  if (accountAvatar) accountAvatar.textContent = initial;
  if (topbarAvatar) topbarAvatar.textContent = initial;

  const greeting = document.getElementById("home-greeting");
  if (greeting) greeting.textContent = liveStatus?.state === "live" ? "Good to see you, " + username + "." : "Hype is ready.";
  const lead = document.getElementById("home-lead");
  if (lead) {
    lead.textContent = liveStatus?.state === "live"
      ? (liveStatus.title || "TikTok LIVE is connected and the overlay is listening.")
      : liveStatus?.state === "offline"
        ? "The TikTok account is offline. Hype is waiting for the next stream."
        : "Waiting for the TikTok LIVE connection.";
  }

  const tiktok = document.getElementById("home-tiktok-state");
  if (tiktok) {
    const label = liveStatus?.state === "live" ? "Connected"
      : liveStatus?.state === "offline" ? "Offline"
        : liveStatus?.state === "error" ? "Error"
          : "Connecting";
    tiktok.innerHTML = '<span class="dot"></span>' + label;
  }

  if (liveStatus?.state !== "live") {
    const viewers = document.getElementById("home-viewers");
    if (viewers) viewers.textContent = "—";
    const uptime = document.getElementById("home-uptime");
    if (uptime) uptime.textContent = "—";
  }

  const footer = document.getElementById("footer-status");
  if (footer) {
    footer.textContent = liveStatus?.state === "live" ? "Connected to TikTok"
      : liveStatus?.state === "offline" ? "TikTok offline"
        : liveStatus?.state === "error" ? "TikTok connection error"
          : "Connecting to TikTok";
  }
  const started = document.getElementById("stream-started");
  if (started) {
    if (liveStatus?.startedAt) {
      const time = new Date(liveStatus.startedAt).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
      started.textContent = "Stream started at " + time;
    } else {
      started.textContent = "Waiting for the stream";
    }
  }
}

async function refreshRuntimeStatus() {
  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    if (data.status) setLiveStatus(data.status);
    if (typeof data.clients === "number") {
      const overlay = document.getElementById("home-overlay-state");
      if (overlay) overlay.textContent = data.clients + " connected";
    }
  } catch (error) { /* engine offline */ }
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

  updateIdentity();
  renderLiveBanner();
}

refreshRuntimeStatus();
setInterval(refreshRuntimeStatus, 5000);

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

  if (message.type === "flow-state") {
    applyFlowState(message);
    return;
  }

  if (message.type === "moment-state") {
    applyMomentState(message);
    return;
  }

  if (message.type === "moment-assets" && Array.isArray(message.assets)) {
    momentAssets = message.assets;
    renderMomentAssets();
    return;
  }

  if (message.type === "flow") {
    if (message.flow) flowSet = message.flow;
    renderFlow();
    return;
  }

  if (message.type === "rule-run") {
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
  if (!liveSocket || liveSocket.readyState !== 1) {
    consoleSubscribed = false;
    return;
  }
  if (consoleSubscribed) return;
  consoleSubscribed = true;
  liveSocket.send(JSON.stringify({ type: "console", enabled: true }));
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
  eventCount = total;
  if (countEl) countEl.textContent = total.toLocaleString("en-US");
  const homeEvents = document.getElementById("home-events");
  if (homeEvents) homeEvents.textContent = total.toLocaleString("en-US");
  const homeRate = document.getElementById("home-rate");
  if (homeRate) homeRate.textContent = recent.toLocaleString("en-US");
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

function activityForEvent(event) {
  const name = eventDisplayName(event);
  if (event.type === "chat") return [name + ": " + (event.comment || ""), "Chat"];
  if (event.type === "gift") return [name + " sent " + (event.giftName || "a gift") + " ×" + (event.repeatCount || 1), "Gift"];
  if (event.type === "like") return [name + " liked ×" + (event.likeCount || 1), "Like"];
  if (event.type === "join") return [event.returning === false ? name + " joined" : name + " is back", "Join"];
  if (event.type === "follow") return [name + " followed", "Follow"];
  if (event.type === "share") return [name + " shared the stream", "Share"];
  return null;
}

function ingestConsoleEvent(event) {
  if (!event || !event.type || event.type === "viewers") return;
  if (!event.id) event.id = "ui-" + Date.now() + "-" + (++eventSeq);
  eventBuffer.push(event);
  if (eventBuffer.length > EVENT_LIMIT) {
    eventBuffer.splice(0, eventBuffer.length - EVENT_LIMIT);
  }
  const activityEvent = activityForEvent(event);
  if (activityEvent) addActivity(activityEvent[0], activityEvent[1]);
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

// ---------- Recap ----------
let recapState = null;
let recapUsername = "";
let recapLoading = false;
let recapSaving = false;
let recapRecording = false;
let recapReelSignature = "";
let recapShareTimer = null;

function recapNumber(value) {
  return window.HypeRecap ? HypeRecap.formatNumber(value) : String(value || 0);
}

function recapDuration(value) {
  return window.HypeRecap ? HypeRecap.formatDuration(value) : "";
}

function recapOptions() {
  return {
    hideNames: !!document.getElementById("recap-hide-names")?.checked,
    hideTotals: !!document.getElementById("recap-hide-totals")?.checked
  };
}

function recapPayload() {
  if (recapState) return recapState;
  const username = recapUsername || liveStatus?.username || "yourhandle";
  return window.HypeRecap ? HypeRecap.sample(username) : null;
}

function recapSignature(data) {
  const payload = data || recapState;
  if (!payload) return "";
  return JSON.stringify({
    username: payload.username,
    session: payload.session,
    options: recapOptions()
  });
}

function setRecapProgress(text) {
  const element = document.getElementById("recap-export-progress");
  if (element) element.textContent = text || "";
}

function renderRecap() {
  const canvas = document.getElementById("recap-canvas");
  if (!canvas || !window.HypeRecap) return;
  const data = recapPayload();
  if (!data) return;
  const sample = !!data.sample;

  HypeRecap.render(canvas, data, recapOptions());

  const pill = document.getElementById("recap-live-pill");
  if (pill) {
    pill.classList.toggle("off", sample);
    pill.innerHTML = sample
      ? '<span class="dot"></span>Preview'
      : data.live
        ? '<span class="dot"></span>Live session'
        : '<span class="dot"></span>Last stream';
  }

  const sampleTag = document.getElementById("recap-sample");
  if (sampleTag) sampleTag.hidden = !sample;

  const label = document.getElementById("recap-session-label");
  if (label) {
    label.textContent = sample
      ? "Sample data until your first stream"
      : data.live
        ? "In progress · updates live"
        : "Finished · saved locally";
  }

  const metrics = document.getElementById("recap-metrics");
  if (metrics && data.session) {
    const session = data.session;
    const items = [
      ["Coins", recapNumber(session.coins)],
      ["Live time", recapDuration(session.durationMs)],
      ["Peak viewers", recapNumber(session.peakViewers)],
      ["New followers", recapNumber(session.followers)],
      ["Likes", recapNumber(session.likes)],
      ["Shares", recapNumber(session.shares)]
    ];
    metrics.innerHTML = items.map(([key, value]) =>
      '<div class="recap-metric"><span>' + key + '</span><b>' + value + '</b></div>'
    ).join("");
  }

  const exportButton = document.getElementById("recap-export");
  const downloadButton = document.getElementById("recap-download");
  const reelButton = document.getElementById("recap-reel");
  const shareButton = document.getElementById("recap-share");
  const busy = recapSaving || recapRecording;
  if (exportButton) exportButton.disabled = sample || busy;
  if (reelButton) reelButton.disabled = sample || busy;
  if (shareButton) shareButton.disabled = sample || busy;
  if (downloadButton) downloadButton.disabled = sample || busy;

  const note = document.getElementById("recap-export-note");
  if (note) {
    note.textContent = sample
      ? "Preview only. Export unlocks after your first captured stream."
      : "Save the card locally, then post it from your phone.";
  }

  const updated = document.getElementById("recap-updated");
  if (updated) {
    updated.textContent = sample
      ? "Sample"
      : new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
}

function renderHomeRecap(data) {
  const card = document.getElementById("home-recap");
  if (!card) return;
  if (!featureEnabled("recap") || !data || !data.available || !data.session) {
    card.hidden = true;
    return;
  }
  const session = data.session;
  card.hidden = false;
  const summary = document.getElementById("home-recap-summary");
  if (summary) {
    summary.textContent = (data.live ? "Live now · " : "")
      + recapNumber(session.coins) + " coins · "
      + recapDuration(session.durationMs) + " · "
      + recapNumber(session.peakViewers) + " peak";
  }
}

async function refreshHomeRecap() {
  try {
    const response = await fetch("/api/recap", { cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    renderHomeRecap(await response.json());
  } catch (error) {
    renderHomeRecap(null);
  }
}

async function refreshRecap() {
  if (!featureEnabled("recap") || recapLoading) return;
  recapLoading = true;
  try {
    const response = await fetch("/api/recap", { cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    if (data && data.username) recapUsername = data.username;
    recapState = data && data.available ? data : null;
    renderHomeRecap(data);
    renderRecap();
  } catch (error) {
    renderRecap();
    const note = document.getElementById("recap-export-note");
    if (note && !recapState) {
      note.textContent = "Start Hype from the installed app to capture a stream.";
    }
  } finally {
    recapLoading = false;
  }
}

async function exportRecapPng(silent) {
  if (!recapState) throw new Error("No stream captured yet");
  const canvas = document.getElementById("recap-canvas");
  if (!canvas || !window.HypeRecap) throw new Error("The recap renderer is not ready");
  await HypeRecap.fontsReady();
  const blob = await HypeRecap.toBlob(canvas);
  if (!blob) throw new Error("Could not encode the PNG");
  const response = await fetch("/api/recap/export", {
    method: "POST",
    headers: { "Content-Type": "image/png" },
    body: blob
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Export failed");
  if (!silent) {
    const saved = document.getElementById("recap-saved");
    if (saved) saved.textContent = "Saved · " + (data.file || "recaps/");
    toast("Recap PNG saved to recaps/");
  }
  return data;
}

async function saveRecapPng() {
  if (!recapState || recapSaving || recapRecording) return;
  recapSaving = true;
  renderRecap();
  setRecapProgress("Saving PNG…");
  try {
    await exportRecapPng(false);
  } catch (error) {
    toast("Could not save the recap: " + error.message);
  } finally {
    recapSaving = false;
    setRecapProgress("");
    renderRecap();
  }
}

async function saveRecapReel(silent) {
  if (!recapState || recapRecording) return null;
  const canvas = document.getElementById("recap-canvas");
  if (!canvas || !window.HypeRecap) return null;
  const data = recapState;
  const signature = recapSignature(data);
  recapRecording = true;
  renderRecap();
  setRecapProgress("Rendering reel… 0%");
  try {
    await HypeRecap.fontsReady();
    const reel = await HypeRecap.recordReel(canvas, data, recapOptions(), progress => {
      setRecapProgress("Rendering reel… " + Math.round(progress * 100) + "%");
    });
    setRecapProgress("Saving reel…");
    const response = await fetch("/api/recap/export/reel", {
      method: "POST",
      headers: { "Content-Type": reel.mime },
      body: reel.blob
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not save the reel");
    recapReelSignature = signature;
    if (!silent) {
      const saved = document.getElementById("recap-saved");
      if (saved) saved.textContent = "Reel saved · " + (payload.file || "recaps/");
      toast(reel.mime === "video/mp4" ? "Recap reel saved as MP4" : "Recap reel saved as WebM");
    }
    return payload;
  } catch (error) {
    if (!silent) toast("Could not save the reel: " + error.message);
    throw error;
  } finally {
    recapRecording = false;
    setRecapProgress("");
    if (window.HypeRecap) HypeRecap.render(canvas, data, recapOptions());
    renderRecap();
  }
}

function downloadRecapPng() {
  if (!recapState) return;
  const canvas = document.getElementById("recap-canvas");
  if (!canvas || !window.HypeRecap) return;
  HypeRecap.toBlob(canvas).then(blob => {
    if (!blob) {
      toast("Could not encode the PNG");
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "hype-recap-" + new Date().toISOString().slice(0, 10) + ".png";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  });
}

function clearRecapShareTimer() {
  if (recapShareTimer) {
    clearInterval(recapShareTimer);
    recapShareTimer = null;
  }
}

function openRecapShare(data) {
  const modal = document.getElementById("recap-share-modal");
  if (!modal) return;
  const qr = document.getElementById("recap-share-qr");
  if (qr) qr.innerHTML = data.qrSvg || "";
  const url = document.getElementById("recap-share-url");
  if (url) url.value = data.url || "";
  const sub = document.getElementById("recap-share-sub");
  if (sub) {
    sub.textContent = data.hasVideo
      ? "Scan to save the image card or the reel."
      : "Scan to save the image card.";
  }
  modal.hidden = false;

  clearRecapShareTimer();
  const expires = Number(data.expiresAt) || Date.now() + 10 * 60 * 1000;
  const tick = () => {
    const element = document.getElementById("recap-share-expiry");
    if (!element) return;
    const left = Math.max(0, expires - Date.now());
    if (left <= 0) {
      element.textContent = "Link expired.";
      return;
    }
    const minutes = Math.floor(left / 60000);
    const seconds = Math.floor((left % 60000) / 1000);
    element.textContent = "Expires in " + minutes + ":" + String(seconds).padStart(2, "0");
  };
  tick();
  recapShareTimer = setInterval(tick, 1000);
}

async function stopRecapShare(closeModal) {
  clearRecapShareTimer();
  await fetch("/api/recap/share/stop", { method: "POST" }).catch(() => {});
  const qr = document.getElementById("recap-share-qr");
  if (qr) qr.innerHTML = "";
  if (closeModal) {
    const modal = document.getElementById("recap-share-modal");
    if (modal) modal.hidden = true;
  }
}

async function shareRecapToPhone() {
  if (!recapState || recapSaving || recapRecording) return;
  recapSaving = true;
  renderRecap();
  try {
    setRecapProgress("Preparing the card…");
    await exportRecapPng(true);
    if (recapReelSignature !== recapSignature(recapState)) {
      setRecapProgress("Rendering the reel…");
      try {
        await saveRecapReel(true);
      } catch (error) {
        // The PNG card is still shareable if the reel fails.
      }
    }
    setRecapProgress("Opening the phone link…");
    const includeVideo = recapReelSignature === recapSignature(recapState);
    const response = await fetch("/api/recap/share", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video: includeVideo })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not start sharing");
    openRecapShare(data);
  } catch (error) {
    toast("Could not share the recap: " + error.message);
  } finally {
    recapSaving = false;
    setRecapProgress("");
    renderRecap();
  }
}

document.getElementById("recap-export")?.addEventListener("click", saveRecapPng);
document.getElementById("recap-reel")?.addEventListener("click", () => saveRecapReel(false));
document.getElementById("recap-share")?.addEventListener("click", shareRecapToPhone);
document.getElementById("recap-download")?.addEventListener("click", downloadRecapPng);
document.getElementById("recap-refresh")?.addEventListener("click", refreshRecap);
document.getElementById("home-recap-open")?.addEventListener("click", () => showScreen("recap"));
document.getElementById("recap-share-close")?.addEventListener("click", () => stopRecapShare(true));
document.getElementById("recap-share-stop")?.addEventListener("click", () => {
  stopRecapShare(true);
  toast("Sharing stopped");
});
document.getElementById("recap-share-copy")?.addEventListener("click", async () => {
  const input = document.getElementById("recap-share-url");
  if (!input) return;
  try {
    await navigator.clipboard.writeText(input.value);
    toast("Share link copied");
  } catch (error) {
    input.select();
    document.execCommand("copy");
    toast("Share link copied");
  }
});
const recapShareOverlay = document.getElementById("recap-share-modal");
recapShareOverlay?.addEventListener("click", event => {
  if (event.target === recapShareOverlay) stopRecapShare(true);
});
["recap-hide-names", "recap-hide-totals"].forEach(id => {
  document.getElementById(id)?.addEventListener("change", renderRecap);
});

if (window.HypeRecap) {
  HypeRecap.fontsReady().then(renderRecap);
}

setInterval(() => {
  const screen = document.getElementById("screen-recap");
  if (screen && screen.classList.contains("active") && !document.hidden) refreshRecap();
}, 15000);

// ---------- Start on the screen named in the address ----------
showScreen(location.hash.slice(1), false);
selectWidget(canvas.querySelector(".widget.selected"));

function syncOverlayUrls() {
  const origin = location.protocol === "http:" || location.protocol === "https:"
    ? location.origin
    : "http://127.0.0.1:7788";
  const url = origin + "/overlay.html";
  ["overlay-url", "overlay-url-2", "overlay-url-obs"].forEach(id => {
    const input = document.getElementById(id);
    if (input) input.value = url;
  });
  const momentUrl = document.getElementById("moment-url");
  if (momentUrl) momentUrl.value = origin + "/moments.html";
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
    "Use the gift's own art": "Use the gift's real TikTok artwork instead of one custom alert image."
  };

  const ID_TIPS = {
    "theme-toggle": "Switch between the dark Studio Glass and light dashboard theme.",
    "open-palette": "Search pages, actions and previews. Shortcut: Ctrl/Cmd+K.",
    "events-pause": "Freeze the event list without stopping the engine or missing events.",
    "events-clear": "Clear the console list. Session totals stay.",
    "events-replay": "Replay the last 60 seconds through the welcome engine for testing.",
    "alert-test": "Send a test alert to the overlay.",
    "sound-test": "Preview the selected alert sound.",
    "sound-show": "Browse the bundled sound library.",
    "test-voice": "Hear the selected engine voice with a sample message.",
    "welcome-run": "Run the full welcome behavior for the selected audience.",
    "welcome-play": "Hear the spoken welcome for the selected audience.",
    "welcome-master": "Turn all welcome behavior on or off.",
    "voice-manage": "Open Local voices in Integrations to install Piper or Kokoro packs.",
    "voice-add": "Open Local voices in Integrations to install Piper or Kokoro packs.",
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
