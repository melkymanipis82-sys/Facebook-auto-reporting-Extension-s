// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
// v1.15: performance pass.
//  - fast path: querySelectorAll over interactive nodes instead of a
//    full-document TreeWalker (deep walk only as last resort, capped)
//  - fixed sleeps replaced with poll-until-present
//  - cheap visibility check (no per-node getComputedStyle storm)
//  - 3 concurrent workers, MessageChannel sleep so hidden tabs aren't
//    clamped to 1s timers
// ---------------------------------------------------------------------------
const REPORT_MODES = [
  { label: "Selling restricted items → Tobacco",     category: "Selling or promoting restricted items", subType: "Tobacco" },
  { label: "Selling restricted items → Weapons",     category: "Selling or promoting restricted items", subType: "Weapons" },
  { label: "Selling restricted items → Drugs",       category: "Selling or promoting restricted items", subType: "Drugs" },
  { label: "Selling restricted items → Alcohol",     category: "Selling or promoting restricted items", subType: "Alcohol" },
  { label: "Selling restricted items → Gambling",    category: "Selling or promoting restricted items", subType: "Gambling" },
  { label: "Selling restricted items → Animals",     category: "Selling or promoting restricted items", subType: "Animals" },
  { label: "Bullying / harassment / abuse → Bullying or harassment", category: "Bullying, harassment or abuse", subType: "Bullying or harassment" },
  { label: "Bullying / harassment / abuse → Sexual exploitation",    category: "Bullying, harassment or abuse", subType: "Seems like sexual exploitation" },
  { label: "Bullying / harassment / abuse → Human trafficking",      category: "Bullying, harassment or abuse", subType: "Seems like human trafficking" },
  { label: "Self-harm → Suicide or self-injury", category: "Suicide or self-harm", subType: "Suicide or self-injury" },
  { label: "Self-harm → Eating disorder",         category: "Suicide or self-harm", subType: "Eating disorder" },
  { label: "Violent content → Credible threat to safety", category: "Violent, hateful or disturbing content", subType: "Credible threat to safety" },
  { label: "Violent content → Terrorism",        category: "Violent, hateful or disturbing content", subType: "Seems like terrorism" },
  { label: "Violent content → Calling for violence", category: "Violent, hateful or disturbing content", subType: "Calling for violence" },
  { label: "Violent content → Organized crime",  category: "Violent, hateful or disturbing content", subType: "Seems like organized crime" },
  { label: "Violent content → Promoting hate",   category: "Violent, hateful or disturbing content", subType: "Promoting hate" },
  { label: "Violent content → Violence / death / injury", category: "Violent, hateful or disturbing content", subType: "Showing violence, death or severe injury" },
  { label: "Violent content → Animal abuse",     category: "Violent, hateful or disturbing content", subType: "Animal abuse" },
  { label: "Adult content → Prostitution",       category: "Adult content", subType: "Seems like prostitution" },
  { label: "Adult content → Nude images shared", category: "Adult content", subType: "My nude images have been shared" },
  { label: "Adult content → Sexual exploitation", category: "Adult content", subType: "Seems like sexual exploitation" },
  { label: "Adult content → Nudity or sexual activity", category: "Adult content", subType: "Nudity or sexual activity" },
  { label: "Scam / fraud → Fraud or scam",       category: "Scam, fraud or false information", subType: "Fraud or scam" },
  { label: "Scam / fraud → Sharing false information", category: "Scam, fraud or false information", subType: "Sharing false information" },
  { label: "Scam / fraud → Spam",                category: "Scam, fraud or false information", subType: "Spam" },
  { label: "Scam / fraud → Pretending to be a business", category: "Scam, fraud or false information", subType: "Pretending to be a business" },
];

const TAB_URL_PATTERNS = [
  "*://www.facebook.com/marketplace/item/*",
  "*://facebook.com/marketplace/item/*",
  "*://www.facebook.com/*/posts/*",
  "*://facebook.com/*/posts/*",
  "*://www.facebook.com/permalink.php*",
  "*://facebook.com/permalink.php*",
];

const FB_LINK_RE = new RegExp(
  "^https://www\\.facebook\\.com/(" +
    [
      "marketplace/item/\\d+",
      "groups/[^/?#]+/(posts|permalink)/[\\w-]+",
      "share/(p|v|r)/[\\w-]+",
      "reel/\\d+",
      "[^/?#]+/(posts|videos|photos)/[\\w-]+",
      "permalink\\.php(\\?|$)",
      "story\\.php(\\?|$)",
      "photo(\\.php)?/?(\\?|$)",
      "video\\.php(\\?|$)",
      "watch/?(\\?|$)",
    ].join("|") +
    ")",
  "i"
);

const FB_PROFILE_RE = /^https:\/\/www\.facebook\.com\/profile\.php(\?|$)/i;

function normalizeFbLink(raw) {
  let s = raw.trim().replace(/^[<"'(]+|[>"'),.;]+$/g, "");
  if (!/^https?:\/\//i.test(s)) s = "https://" + s.replace(/^\/+/, "");
  try {
    const u = new URL(s);
    if (/(^|\.)facebook\.com$/i.test(u.hostname)) {
      u.protocol = "https:";
      u.hostname = "www.facebook.com";
      return u.toString();
    }
  } catch (e) {}
  return raw.trim();
}

// --- tunables --------------------------------------------------------------
// 3 tabs in parallel is the sweet spot. 4-5 works but FB starts dropping
// dialog steps; 1 = fully serial (slowest, most reliable).
const CONCURRENCY = 3;
const TAB_LOAD_TIMEOUT_MS = 15000;
const GAP_BETWEEN_TABS_MS = 120;
const CONFIRM_WAIT_MS = 5000;
const STEP_TIMEOUT_MS = 5000;
const MENU_TIMEOUT_MS = 8000;
const MENU_READY_TIMEOUT_MS = 3500;
const DEEP_WALK_AFTER_MS = 1200;

let mode = "tabs";
let queue = [];
let nextIndex = 0;
let doneCount = 0;
let inFlight = 0;
let stopRequested = false;
const results = [];

let selectedMode = 0;

const startBtn = document.getElementById("startBtn");
const stopBtn = document.getElementById("stopBtn");
const tabInfo = document.getElementById("tabInfo");
const progress = document.getElementById("progress");
const logBox = document.getElementById("log");
const linksInput = document.getElementById("linksInput");
const enforcedBox = document.getElementById("enforcedBox");
const enforcedText = document.getElementById("enforcedText");
const enforcedTitle = document.getElementById("enforcedTitle");
const profileBox = document.getElementById("profileBox");
const profileText = document.getElementById("profileText");
const profileTitle = document.getElementById("profileTitle");
const attentionBox = document.getElementById("attentionBox");
const attentionText = document.getElementById("attentionText");
const attentionTitle = document.getElementById("attentionTitle");
const modeSelect = document.getElementById("modeSelect");

stopBtn.style.display = "none";
tabInfo.style.display = "none";

if (modeSelect) {
  const allOpt = document.createElement("option");
  allOpt.value = "-1";
  allOpt.textContent = "All modes (slow — reports every path)";
  modeSelect.appendChild(allOpt);
  REPORT_MODES.forEach((m, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = m.label;
    modeSelect.appendChild(opt);
  });
  modeSelect.value = String(selectedMode);
  modeSelect.addEventListener("change", () => {
    selectedMode = parseInt(modeSelect.value, 10);
  });
}

progress.textContent = "Ready. Safe to switch to other tabs while this runs.";

startBtn.addEventListener("click", startAutoRun);
stopBtn.addEventListener("click", () => {
  stopRequested = true;
  progress.textContent = "Stopping after current tabs…";
});

document.querySelectorAll(".copy-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const target = document.getElementById(btn.dataset.target);
    target.select();
    let copied = false;
    try {
      await navigator.clipboard.writeText(target.value);
      copied = true;
    } catch (e) {
      try {
        copied = document.execCommand("copy");
      } catch (e2) {}
    }
    const original = btn.textContent;
    btn.textContent = copied ? "Copied!" : "Copy failed";
    setTimeout(() => (btn.textContent = original), 1200);
  });
});

// MessageChannel-based sleep. Plain setTimeout gets clamped to ~1s in hidden
// tabs, which would make every poll interval 5x slower once 3 tabs are open.
function sleep(ms) {
  return new Promise((resolve) => {
    if (ms <= 0) return resolve();
    const end = performance.now() + ms;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const ch = new MessageChannel();
    const tick = () => {
      if (done) return;
      const left = end - performance.now();
      if (left <= 0) return finish();
      if (left > 40) ch.port2.postMessage(0);
      else setTimeout(finish, left);
    };
    ch.port1.onmessage = tick;
    setTimeout(tick, ms);
    ch.port2.postMessage(0);
  });
}

function splitValidLinks(raw) {
  const lines = raw
    .split(/[\r\n,]+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const validLinks = [];
  const profileLinks = [];
  const invalidLinks = [];
  for (const original of lines) {
    const url = normalizeFbLink(original);
    if (FB_LINK_RE.test(url)) validLinks.push(url);
    else if (FB_PROFILE_RE.test(url)) profileLinks.push(original);
    else invalidLinks.push(original);
  }
  return { validLinks, profileLinks, invalidLinks };
}

async function startAutoRun() {
  nextIndex = 0;
  doneCount = 0;
  inFlight = 0;
  stopRequested = false;
  results.length = 0;
  logBox.innerHTML = "";
  enforcedBox.style.display = "none";
  profileBox.style.display = "none";
  attentionBox.style.display = "none";

  const rawLinks = linksInput.value.trim();

  if (rawLinks) {
    mode = "links";
    const { validLinks, profileLinks, invalidLinks } = splitValidLinks(rawLinks);

    for (const url of profileLinks) {
      logResult(
        { url, title: url },
        { success: false, notFound: false, skipped: true, profile: true, stepLabel: "validate link", message: "profile link, not a post — never opened" }
      );
    }

    for (const url of invalidLinks) {
      logResult(
        { url, title: url },
        { success: false, notFound: false, skipped: true, stepLabel: "validate link", message: "link shape not recognized as a post/listing — never opened" }
      );
    }

    if (!validLinks.length) {
      progress.textContent = `No valid Facebook post/listing links found (${invalidLinks.length} skipped as invalid, ${profileLinks.length} profile links).`;
      finishRun();
      return;
    }

    queue = validLinks.map((url) => ({ url }));
  } else {
    mode = "tabs";
    const tabs = await chrome.tabs.query({ url: TAB_URL_PATTERNS });
    if (!tabs.length) {
      progress.textContent = "No links pasted, and no open Facebook post/listing tabs found.";
      return;
    }
    queue = tabs.map((t) => ({ url: t.url, tabId: t.id, title: t.title, windowId: t.windowId }));
    try {
      await chrome.windows.update(tabs[0].windowId, { focused: true });
    } catch (e) {}
  }

  startBtn.style.display = "none";
  stopBtn.style.display = "block";
  tabInfo.style.display = "block";
  linksInput.disabled = true;
  if (modeSelect) modeSelect.disabled = true;

  await runLoop();
}

function updateStatus() {
  if (tabInfo.style.display === "none") return;
  tabInfo.textContent = `${doneCount} of ${queue.length} done, ${inFlight} in flight`;
}

function openTab(url, active) {
  return new Promise((resolve, reject) => {
    chrome.tabs.create({ url, active: !!active }, (tab) => {
      if (chrome.runtime.lastError || !tab) {
        reject(new Error((chrome.runtime.lastError && chrome.runtime.lastError.message) || "tab creation failed"));
        return;
      }
      resolve(tab);
    });
  });
}

function waitForTabComplete(tabId, timeoutMs = TAB_LOAD_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    function listener(updatedTabId, info) {
      if (updatedTabId === tabId && info.status === "complete") finish();
    }
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs
      .get(tabId)
      .then((t) => {
        if (t && t.status === "complete") finish();
      })
      .catch(finish);
  });
}

async function runLoop() {
  const total = queue.length;
  const workers = [];
  const n = Math.max(1, Math.min(CONCURRENCY, total));
  for (let w = 0; w < n; w++) workers.push(workerLoop(total));
  await Promise.all(workers);
  finishRun();
}

async function workerLoop(total) {
  while (!stopRequested) {
    const i = nextIndex++;
    if (i >= total) return;
    const item = queue[i];

    inFlight++;
    updateStatus();
    progress.textContent = `Running report flow… (${doneCount}/${total})`;

    let tab;
    if (mode === "links") {
      try {
        const created = await openTab(item.url, CONCURRENCY === 1);
        await waitForTabComplete(created.id);
        tab = await chrome.tabs.get(created.id);
      } catch (e) {
        inFlight--;
        doneCount++;
        logResult(
          { url: item.url, title: item.url },
          { success: false, notFound: false, stepLabel: "open tab", message: "Could not open tab: " + e.message }
        );
        updateStatus();
        continue;
      }
    } else {
      tab = { id: item.tabId, url: item.url, title: item.title, windowId: item.windowId };
      if (CONCURRENCY === 1) {
        try {
          await chrome.tabs.update(tab.id, { active: true });
        } catch (e) {}
      }
    }

    let res;
    try {
      res = await runOnTab(tab);
    } catch (e) {
      res = { success: false, notFound: false, stepLabel: "injection", message: e.message };
    }
    logResult({ url: tab.url || item.url, title: tab.title || item.url }, res);

    if (!res.enforced) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch (e) {}
    }

    inFlight--;
    doneCount++;
    updateStatus();

    if (!stopRequested && nextIndex < total) await sleep(GAP_BETWEEN_TABS_MS);
  }
}

async function runOnTab(tab) {
  const paths =
    selectedMode < 0
      ? REPORT_MODES.map((m) => [m.category, m.subType])
      : [[REPORT_MODES[selectedMode].category, REPORT_MODES[selectedMode].subType]];

  const steps = [];
  for (const [cat, sub] of paths) {
    steps.push({ text: "Report post", avoid: ["report post to group admins"], newPath: true });
    steps.push({ text: cat });
    steps.push({ text: sub });
    steps.push({ text: "Submit" });
  }

  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: runReportFlowInPage,
        args: [steps, CONFIRM_WAIT_MS],
      });
      return result;
    } catch (e) {
      lastErr = e;
      await sleep(250);
    }
  }
  return { success: false, notFound: false, stepLabel: "injection", message: lastErr ? lastErr.message : "injection failed" };
}

function logResult(tab, res) {
  const url = tab.url || "";
  const title = tab.title || url;
  results.push({
    url,
    success: res.success,
    confirmed: res.confirmed,
    notFound: !!res.notFound,
    enforced: !!res.enforced,
    skipped: !!res.skipped,
    profile: !!res.profile,
    message: res.message,
  });

  const line = document.createElement("div");
  let cls, icon, detail;
  if (res.skipped) {
    cls = "log-warn";
    icon = "⤫";
    detail = res.message;
  } else if (res.enforced) {
    cls = "log-enforced";
    icon = "■";
    detail = `enforced / no longer exists — left open — ${res.message}`;
  } else if (res.notFound) {
    cls = "log-warn";
    icon = "○";
    detail = `not found / already actioned — ${res.message}`;
  } else if (!res.success) {
    cls = "log-fail";
    icon = "✗";
    detail = `failed at "${res.stepLabel || "?"}" — ${res.message}`;
  } else if (res.confirmed === false) {
    cls = "log-warn";
    icon = "△";
    detail = `unconfirmed — ${res.message}`;
  } else {
    cls = "log-ok";
    icon = "✓";
    detail = res.message;
  }
  line.className = "log-line " + cls;
  line.textContent = `${icon} ${title}: ${detail}`;
  logBox.prepend(line);
}

function finishRun() {
  stopBtn.style.display = "none";
  startBtn.style.display = "block";
  startBtn.textContent = "Run again";
  tabInfo.style.display = "none";
  linksInput.disabled = false;
  if (modeSelect) modeSelect.disabled = false;

  const confirmed = results.filter((r) => r.success && r.confirmed === true).length;
  const profile = results.filter((r) => r.profile);
  const skipped = results.filter((r) => r.skipped && !r.profile);
  const enforced = results.filter((r) => !r.skipped && r.enforced);
  const notFound = results.filter((r) => !r.skipped && !r.enforced && r.notFound);
  const failed = results.filter((r) => !r.skipped && !r.enforced && !r.notFound && (!r.success || r.confirmed === false));

  const uniqueUrls = (list) => [...new Set(list.map((r) => r.url))];

  const enforcedUrls = uniqueUrls(enforced);
  if (enforcedUrls.length > 0) {
    enforcedText.value = enforcedUrls.join("\n");
    enforcedTitle.textContent = `Enforced / no longer exists (${enforcedUrls.length})`;
    enforcedBox.style.display = "block";
  }

  const profileUrls = uniqueUrls(profile);
  if (profileUrls.length > 0) {
    profileText.value = profileUrls.join("\n");
    profileTitle.textContent = `Profile links, not posts (${profileUrls.length})`;
    profileBox.style.display = "block";
  }

  const attentionUrls = uniqueUrls([...skipped, ...notFound, ...failed]);
  if (attentionUrls.length > 0) {
    attentionText.value = attentionUrls.join("\n");
    attentionTitle.textContent =
      `Links not confirmed (${attentionUrls.length}) — ${skipped.length} skipped, ${notFound.length} not found, ${failed.length} failed`;
    attentionBox.style.display = "block";
  }

  const summary = `${confirmed} confirmed & closed, ${enforced.length} enforced (left open), ${profile.length} profile links, ${skipped.length} skipped, ${notFound.length} not found, ${failed.length} failed`;
  if (stopRequested) {
    progress.textContent = `Stopped. ${summary}.`;
  } else if (confirmed > 0 && confirmed === results.length) {
    progress.textContent = `Done. All ${confirmed} report(s) confirmed & closed.`;
  } else {
    progress.textContent = `Done. ${summary}.`;
  }
}

// ---------------------------------------------------------------------------
// Injected into each Facebook tab. Fully self-contained.
// ---------------------------------------------------------------------------
function runReportFlowInPage(steps, confirmWaitMs) {
  function sleep(ms) {
    return new Promise((resolve) => {
      if (ms <= 0) return resolve();
      const end = performance.now() + ms;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const ch = new MessageChannel();
      const tick = () => {
        if (done) return;
        const left = end - performance.now();
        if (left <= 0) return finish();
        if (left > 40) ch.port2.postMessage(0);
        else setTimeout(finish, left);
      };
      ch.port1.onmessage = tick;
      setTimeout(tick, ms);
      ch.port2.postMessage(0);
    });
  }

  function textMatches(el, expected) {
    if (!el || !expected) return false;
    const t = (el.textContent || "").trim().toLowerCase();
    const exp = expected.trim().toLowerCase();
    if (!t) return false;
    return t.includes(exp) || exp.includes(t);
  }

  function isVisible(el) {
    if (!el || !el.isConnected || el.hidden) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  }

  function getSearchRoot() {
    const dialogs = document.querySelectorAll('[role="dialog"]');
    if (dialogs.length) return dialogs[dialogs.length - 1];
    return document.body;
  }

  const INTERACTIVE_SELECTOR =
    'button, [role="button"], a, [role="menuitem"], [role="radio"], [role="option"], [role="tab"]';

  async function realClick(matchedEl, expectedText) {
    const r0 = matchedEl.getBoundingClientRect();
    const inView = r0.top >= 0 && r0.left >= 0 && r0.bottom <= window.innerHeight && r0.right <= window.innerWidth;
    if (!inView) {
      try {
        matchedEl.scrollIntoView({ block: "center", inline: "center" });
      } catch (e) {}
      await sleep(60);
    }

    const rect = matchedEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    let target = matchedEl;
    if (typeof document.elementFromPoint === "function") {
      const topHit = document.elementFromPoint(cx, cy);
      if (topHit) {
        const candidate = rowSizedClickTarget(topHit);
        if (!expectedText || textMatches(candidate, expectedText)) target = candidate;
      }
    }
    fireClick(target);
  }

  function fireClick(el) {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const base = { bubbles: true, cancelable: true, composed: true, view: window, clientX: cx, clientY: cy, button: 0 };
    try { el.dispatchEvent(new PointerEvent("pointerdown", { ...base, pointerId: 1, pointerType: "mouse" })); } catch (e) {}
    el.dispatchEvent(new MouseEvent("mousedown", base));
    try { el.dispatchEvent(new PointerEvent("pointerup", { ...base, pointerId: 1, pointerType: "mouse" })); } catch (e) {}
    el.dispatchEvent(new MouseEvent("mouseup", base));
    el.dispatchEvent(new MouseEvent("click", base));
    try { el.click(); } catch (e) {}
  }

  const MORE_LABEL_RE = /more options|actions for this post|more actions|post options/i;

  function svgLooksLikeDots(svg) {
    if (!svg) return false;
    if (svg.querySelectorAll("circle").length === 3) return true;
    const title = svg.querySelector("title");
    if (title && MORE_LABEL_RE.test(title.textContent || "")) return true;
    return false;
  }

  function findMoreOptionsButton() {
    const scope = getSearchRoot();
    const scopes = scope === document.body ? [document] : [scope, document];

    for (const s of scopes) {
      const svgs = s.querySelectorAll("svg[aria-label]");
      for (const svg of svgs) {
        if (MORE_LABEL_RE.test(svg.getAttribute("aria-label") || "")) {
          const btn = svg.closest('button, [role="button"]');
          if (btn && isVisible(btn)) return btn;
        }
      }
    }

    for (const s of scopes) {
      const labeled = s.querySelectorAll("[aria-label]");
      for (const el of labeled) {
        const label = el.getAttribute("aria-label") || "";
        if (/^more$/i.test(label) || MORE_LABEL_RE.test(label)) {
          const btn = el.closest('button, [role="button"]') || el;
          if (isVisible(btn)) return btn;
        }
      }
    }

    for (const s of scopes) {
      const svgs = s.querySelectorAll("svg");
      for (const svg of svgs) {
        const title = svg.querySelector("title");
        if (title && MORE_LABEL_RE.test(title.textContent || "")) {
          const btn = svg.closest('button, [role="button"]');
          if (btn && isVisible(btn)) return btn;
        }
      }
    }

    {
      const candidates = scope.querySelectorAll('button, [role="button"], div[tabindex]');
      for (const btn of candidates) {
        if (!isVisible(btn)) continue;
        const rect = btn.getBoundingClientRect();
        if (rect.width < 12 || rect.width > 56 || rect.height < 12 || rect.height > 56) continue;
        if (Math.abs(rect.width - rect.height) > 12) continue;
        if ((btn.textContent || "").trim().length > 2) continue;
        if (svgLooksLikeDots(btn.querySelector("svg"))) return btn;
      }
    }

    {
      const candidates = Array.from(
        scope.querySelectorAll('[aria-haspopup="menu"], [aria-haspopup="true"]')
      ).filter((el) => isVisible(el));
      if (candidates.length) {
        candidates.sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          return ra.width * ra.height - rb.width * rb.height;
        });
        return candidates[0];
      }
    }

    if (scope !== document.body) {
      const header = scope.querySelector('[role="banner"], header') || scope;
      const headerButtons = Array.from(
        header.querySelectorAll('button, [role="button"], div[tabindex]')
      ).filter((b) => isVisible(b) && (b.textContent || "").trim().length === 0);
      if (headerButtons.length) {
        headerButtons.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
        return headerButtons[0];
      }
    }

    return null;
  }

  function rowSizedClickTarget(node) {
    const ROW_HEIGHT_CAP = 90;
    let el = node;
    let bestFit = node;
    let hops = 0;
    while (el && hops < 8) {
      const rect = el.getBoundingClientRect();
      if (rect.height > ROW_HEIGHT_CAP) break;
      if (rect.width > 0 && rect.height > 0) bestFit = el;
      if (el.matches && el.matches('button, [role="button"], a, [role="menuitem"], div[tabindex]')) return el;
      el = el.parentElement;
      hops++;
    }
    return bestFit;
  }

  // Fast path: only interactive nodes, no full-document walk. This is the
  // hot loop -- it runs several times a second per tab.
  function fastFind(text, avoidPhrases) {
    const target = text.trim().toLowerCase();
    const avoid = (avoidPhrases || []).map((p) => p.toLowerCase());
    const maxLen = target.length + 120;
    const scope = getSearchRoot();
    const scopes = scope === document.body ? [document.body] : [scope, document.body];

    for (const s of scopes) {
      const hits = [];
      for (const el of s.querySelectorAll(INTERACTIVE_SELECTOR)) {
        const raw = el.textContent;
        if (!raw) continue;
        const trimmed = raw.trim();
        if (!trimmed || trimmed.length > maxLen) continue;
        const lc = trimmed.toLowerCase();
        if (avoid.some((a) => lc.includes(a))) continue;
        if (lc === target) hits.push([0, el]);
        else if (lc.includes(target)) hits.push([lc.length, el]);
      }
      if (!hits.length) continue;
      hits.sort((a, b) => a[0] - b[0]);
      for (const [, el] of hits) {
        if (!isVisible(el)) continue;
        const clickable = rowSizedClickTarget(el);
        return isVisible(clickable) ? clickable : el;
      }
    }
    return null;
  }

  // Last resort only: full walk, capped so a huge feed can't stall the frame.
  function deepFind(text, avoidPhrases) {
    const target = text.trim().toLowerCase();
    const avoid = (avoidPhrases || []).map((p) => p.toLowerCase());
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    const candidates = [];
    let node;
    let visited = 0;
    while ((node = walker.nextNode()) && visited < 6000) {
      visited++;
      if (!isVisible(node)) continue;
      const content = (node.textContent || "").trim().toLowerCase();
      if (!content || content.length > target.length + 120) continue;
      if (avoid.some((a) => content.includes(a))) continue;
      if (content === target || content.includes(target)) {
        candidates.push([content === target ? 0 : content.length, node]);
      }
    }
    candidates.sort((a, b) => a[0] - b[0]);
    for (const [, el] of candidates) {
      const clickable = rowSizedClickTarget(el);
      if (isVisible(clickable)) return clickable;
    }
    return null;
  }

  function findClickableByText(text, avoidPhrases, allowDeep) {
    const hit = fastFind(text, avoidPhrases);
    if (hit || !allowDeep) return hit;
    return deepFind(text, avoidPhrases);
  }

  function findDoneButton() {
    const scope = getSearchRoot();
    for (const el of scope.querySelectorAll('button, [role="button"]')) {
      if (/^done$/i.test((el.textContent || "").trim()) && isVisible(el)) return el;
    }
    return null;
  }

  let lastPhraseScan = 0;
  function bodyHasConfirmationPhrase() {
    const now = Date.now();
    if (now - lastPhraseScan < 300) return false;
    lastPhraseScan = now;
    const bodyText = (document.body.innerText || "").toLowerCase();
    return (
      bodyText.includes("thanks for your report") ||
      bodyText.includes("thank you for your report") ||
      bodyText.includes("received your report") ||
      bodyText.includes("your report has been submitted") ||
      bodyText.includes("letting us know") ||
      bodyText.includes("submitted to facebook for review")
    );
  }

  function findConfirmationSignal() {
    if (findDoneButton()) return true;
    return bodyHasConfirmationPhrase();
  }

  function pageLooksEnforced() {
    const t = (document.body.innerText || "").toLowerCase();
    return t.includes("isn't available at the moment") || t.includes("isnt available at the moment");
  }

  function pageLooksUnavailable() {
    const t = (document.body.innerText || "").toLowerCase();
    return (
      t.includes("isn't available") ||
      t.includes("isnt available") ||
      t.includes("the link you followed may be broken") ||
      t.includes("page not found") ||
      t.includes("sorry, something went wrong") ||
      t.includes("we're working on getting this fixed")
    );
  }

  async function waitFor(findFn, timeoutMs = 4000, intervalMs = 80) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const el = findFn();
      if (el) return el;
      await sleep(intervalMs);
    }
    return null;
  }

  async function waitForConfirmation(maxWaitMs) {
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      if (findConfirmationSignal()) return true;
      const nextBtn = fastFind("Next");
      if (nextBtn) {
        await realClick(nextBtn, "Next");
        await sleep(120);
        continue;
      }
      await sleep(80);
    }
    return findConfirmationSignal();
  }

  async function waitForStep(text, avoidPhrases, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const deep = Date.now() - start > 1200;
      const el = findClickableByText(text, avoidPhrases, deep);
      if (el) return el;
      const nextBtn = fastFind("Next");
      if (nextBtn) {
        await realClick(nextBtn, "Next");
        await sleep(120);
        continue;
      }
      await sleep(80);
    }
    return null;
  }

  // Opens the "..." menu and returns only once the menu actually shows a
  // report entry -- no blind 700ms sleep.
  async function openMenu() {
    const moreBtn = await waitFor(findMoreOptionsButton, 8000, 120);
    if (!moreBtn) return false;
    await realClick(moreBtn);
    const ready = await waitFor(() => fastFind("Report post", ["report post to group admins"]), 3500);
    return !!ready;
  }

  return (async () => {
    // Wait for the SPA to be interactive rather than a flat 500ms sleep.
    await waitFor(
      () => (document.readyState === "interactive" || document.readyState === "complete" ? document.body : null),
      8000,
      50
    );

    if (pageLooksEnforced()) {
      return {
        success: false, notFound: false, enforced: true, stepLabel: "page check",
        message: "Content isn't available -- owner restricted who can see it, or it's been deleted. Likely already enforced or never existed.",
      };
    }
    if (pageLooksUnavailable()) {
      return {
        success: false, notFound: true, stepLabel: "page check",
        message: "Post looks unavailable (deleted, private, or already actioned).",
      };
    }

    // Photo permalinks open in a lightbox; "View Post" routes to the real post.
    const viewPostBtn = await waitFor(() => fastFind("View Post"), 1200);
    if (viewPostBtn) {
      await realClick(viewPostBtn, "View Post");
      await waitFor(findMoreOptionsButton, 3000, 100);
      if (pageLooksEnforced()) {
        return {
          success: false, notFound: false, enforced: true, stepLabel: "page check",
          message: "Content isn't available after following 'View Post' -- owner restricted who can see it, or it's been deleted. Likely already enforced or never existed.",
        };
      }
      if (pageLooksUnavailable()) {
        return {
          success: false, notFound: true, stepLabel: "page check",
          message: "Post looks unavailable after following 'View Post' (deleted, private, or already actioned).",
        };
      }
    }

    if (!(await openMenu())) {
      const nowEnforced = pageLooksEnforced();
      const nowUnavailable = !nowEnforced && pageLooksUnavailable();
      return {
        success: false,
        notFound: nowUnavailable,
        enforced: nowEnforced,
        stepLabel: "Open menu (...)",
        message: nowEnforced
          ? "Content isn't available -- owner restricted who can see it, or it's been deleted. Likely already enforced or never existed."
          : nowUnavailable
          ? "Post looks unavailable (deleted, private, or already actioned)."
          : "Could not find the post's '...' menu button on this page.",
      };
    }

    let lastConfirmed = false;
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];

      if (step.newPath && i > 0) {
        const doneBtn = findDoneButton();
        if (doneBtn) {
          await realClick(doneBtn, "Done");
          await waitFor(() => !findDoneButton(), 1500, 60);
        }
        if (!(await openMenu())) {
          return {
            success: false, notFound: false, stepLabel: "Open menu (next path)",
            message: "Could not reopen the '...' menu for the next report path.",
          };
        }
      }

      const el = await waitForStep(step.text, step.avoid, STEP_TIMEOUT_MS);
      if (!el) {
        return {
          success: false, notFound: false, stepLabel: step.text,
          message: `Could not find "${step.text}" on screen after ${STEP_TIMEOUT_MS / 1000} seconds.`,
        };
      }

      await realClick(el, step.text);

      if (step.text === "Submit") {
        lastConfirmed = await waitForConfirmation(confirmWaitMs);
        if (i === steps.length - 1 && lastConfirmed) {
          try {
            const doneBtn = findDoneButton();
            if (doneBtn) await realClick(doneBtn, "Done");
          } catch (e) {}
        }
      } else {
        await sleep(60); // let React swap the row before the next lookup
      }
    }

    return {
      success: true,
      notFound: false,
      confirmed: lastConfirmed,
      message: lastConfirmed
        ? `Report submitted -- "Done" confirmation detected.`
        : `Report flow completed; no "Done" confirmation detected after ${confirmWaitMs / 1000}s wait.`,
    };
  })();
}
