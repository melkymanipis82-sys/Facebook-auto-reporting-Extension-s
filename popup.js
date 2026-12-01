// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
// v1.14: fixed double runOnTab / waitForConfirmation, fixed escaped $ and ${
// in regexes + template literals, fixed link normalizer.
// Bawat entry: { label, category, subType }.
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

// Adjust these to match whatever you actually have open -- Marketplace
// listing pages and normal post permalinks are both covered. Only used
// when no links are pasted into the textarea.
const TAB_URL_PATTERNS = [
  "*://www.facebook.com/marketplace/item/*",
  "*://facebook.com/marketplace/item/*",
  "*://www.facebook.com/*/posts/*",
  "*://facebook.com/*/posts/*",
  "*://www.facebook.com/permalink.php*",
  "*://facebook.com/permalink.php*",
];

// Matches a real FB post/listing link -- used to validate pasted links so
// obvious junk (wrong domain, profile links, typos) is skipped instantly
// instead of burning a tab-open + load-wait finding out the hard way.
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

// profile.php?id=... -- a profile page, not a post/listing. Never opened;
// listed in its own box.
const FB_PROFILE_RE = /^https:\/\/www\.facebook\.com\/profile\.php(\?|$)/i;

// Cleans a pasted line and forces it onto https://www.facebook.com so
// m.facebook.com / web.facebook.com / protocol-less links validate and open
// on a host the extension has permission for. Non-Facebook input is
// returned unchanged (and then fails FB_LINK_RE).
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

const TAB_LOAD_TIMEOUT_MS = 15000;
const GAP_BETWEEN_TABS_MS = 300;
const CONFIRM_WAIT_MS = 5000;

let mode = "tabs"; // "tabs" (use already-open tabs) or "links" (open pasted links one at a time)
let queue = [];
let currentIndex = -1;
let stopRequested = false;
const results = [];

// Pinipili mula sa UI; default = index 0 (Tobacco). -1 = "All modes".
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

// Punuin ang dropdown mula sa REPORT_MODES + "All modes" option.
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
  progress.textContent = "Stopping after current tab…";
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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Splits pasted lines into valid FB post/listing URLs vs. everything else.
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
    else invalidLinks.push(original); // keep exactly what was pasted
  }
  return { validLinks, profileLinks, invalidLinks };
}

async function startAutoRun() {
  currentIndex = 0;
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
  }

  startBtn.style.display = "none";
  stopBtn.style.display = "block";
  tabInfo.style.display = "block";
  linksInput.disabled = true;
  if (modeSelect) modeSelect.disabled = true;

  await runLoop();
}

// Opens a new tab.
function openTab(url) {
  return new Promise((resolve, reject) => {
    chrome.tabs.create({ url, active: true }, (tab) => {
      if (chrome.runtime.lastError || !tab) {
        reject(new Error((chrome.runtime.lastError && chrome.runtime.lastError.message) || "tab creation failed"));
        return;
      }
      resolve(tab);
    });
  });
}

// Event-driven replacement for the old flat 5-second sleep. Resolves as
// soon as Chrome reports the tab's load as "complete" (or after
// TAB_LOAD_TIMEOUT_MS, whichever comes first).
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
  while (currentIndex < queue.length && !stopRequested) {
    const item = queue[currentIndex];
    tabInfo.textContent = `Tab ${currentIndex + 1} of ${queue.length}: ${item.title || item.url}`;

    let tab;
    if (mode === "links") {
      progress.textContent = "Opening tab…";
      try {
        const created = await openTab(item.url);
        await waitForTabComplete(created.id);
        tab = await chrome.tabs.get(created.id);
      } catch (e) {
        const res = { success: false, notFound: false, stepLabel: "open tab", message: "Could not open tab: " + e.message };
        logResult({ url: item.url, title: item.url }, res);
        currentIndex += 1;
        continue;
      }
    } else {
      tab = { id: item.tabId, url: item.url, title: item.title, windowId: item.windowId };
      await chrome.tabs.update(tab.id, { active: true });
      const win = await chrome.windows.get(tab.windowId);
      if (!win.focused) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
    }

    progress.textContent = "Running report flow…";
    const res = await runOnTab(tab);
    logResult({ url: tab.url || item.url, title: tab.title || item.url }, res);

    // Every tab closes after processing EXCEPT enforced pages ("Content
    // isn't available"), which are left open for manual review.
    if (!res.enforced) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch (e) {
        // tab may have already been closed manually -- safe to ignore
      }
    }

    currentIndex += 1;

    if (currentIndex < queue.length && !stopRequested) {
      progress.textContent = "Waiting before next tab…";
      await sleep(GAP_BETWEEN_TABS_MS);
    }
  }

  finishRun();
}

async function runOnTab(tab) {
  // Buuin ang step list base sa piniling mode.
  // "All modes" (-1): i-loop lahat ng path. Kung isa lang: isang path lang.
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

  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: runReportFlowInPage,
      args: [steps, CONFIRM_WAIT_MS],
    });
    return result;
  } catch (e) {
    return { success: false, notFound: false, stepLabel: "injection", message: e.message };
  }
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
// Injected into each Facebook tab. Must be fully self-contained (no
// references to outer scope) since chrome.scripting serializes it.
// ---------------------------------------------------------------------------
function runReportFlowInPage(steps, confirmWaitMs) {
  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function textMatches(el, expected) {
    if (!el || !expected) return false;
    const t = (el.textContent || "").trim().toLowerCase();
    const exp = expected.trim().toLowerCase();
    if (!t) return false;
    return t.includes(exp) || exp.includes(t);
  }

  async function realClick(matchedEl, expectedText) {
    // Scroll the match into view, find whatever element is actually stacked
    // on top at that screen position (what a real click would hit), and click
    // that. Coordinate lookup can land on a neighbouring row if the list
    // shifts, so only trust it when its text still matches; else fall back.
    try {
      matchedEl.scrollIntoView({ block: "center", inline: "center" });
    } catch (e) {}
    await sleep(200);

    const rect = matchedEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    let target = matchedEl;
    if (typeof document.elementFromPoint === "function") {
      const topHit = document.elementFromPoint(cx, cy);
      if (topHit) {
        const candidate = rowSizedClickTarget(topHit);
        if (!expectedText || textMatches(candidate, expectedText)) {
          target = candidate;
        }
      }
    }

    fireClick(target);
  }

  function fireClick(el) {
    // A plain el.click() only fires "click". Some FB rows are wired to
    // pointerdown/mousedown, so dispatch the full real-interaction sequence
    // at the element's on-screen position.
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

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none") return false;
    if (typeof el.checkVisibility === "function") {
      if (!el.checkVisibility({ checkVisibilityCSS: true })) return false;
    }
    if (el.offsetParent === null && style.position !== "fixed") return false;
    if (rect.width <= 1 && rect.height <= 1) return false; // visually-hidden 1x1px
    return true;
  }

  function getSearchRoot() {
    // If a modal (post lightbox) is open, search only inside it -- otherwise a
    // hidden/background copy of the same post behind the modal can match first.
    const dialogs = document.querySelectorAll('[role="dialog"]');
    if (dialogs.length) return dialogs[dialogs.length - 1];
    return document.body;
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

    // Tier 1: svg[aria-label] matching one of FB's known menu-button labels.
    for (const s of scopes) {
      const svgs = s.querySelectorAll("svg[aria-label]");
      for (const svg of svgs) {
        if (MORE_LABEL_RE.test(svg.getAttribute("aria-label") || "")) {
          const btn = svg.closest('button, [role="button"]');
          if (btn && isVisible(btn)) return btn;
        }
      }
    }

    // Tier 2: aria-label on the clickable element itself.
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

    // Tier 3: <svg><title>More options</title></svg> pattern.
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

    // Tier 4: glyph-based -- small, roughly-square icon-only button whose svg
    // is built from three dots/circles.
    {
      const candidates = scope.querySelectorAll('button, [role="button"], div[tabindex]');
      for (const btn of candidates) {
        if (!isVisible(btn)) continue;
        const rect = btn.getBoundingClientRect();
        if (rect.width < 12 || rect.width > 56 || rect.height < 12 || rect.height > 56) continue;
        if (Math.abs(rect.width - rect.height) > 12) continue; // roughly square
        const text = (btn.textContent || "").trim();
        if (text.length > 2) continue; // icon-only
        const innerSvg = btn.querySelector("svg");
        if (svgLooksLikeDots(innerSvg)) return btn;
      }
    }

    // Tier 5: aria-haspopup="menu" -- React menu triggers often marked this
    // way even when the aria-label is missing. Prefer smallest/closest.
    {
      const candidates = Array.from(scope.querySelectorAll('[aria-haspopup="menu"], [aria-haspopup="true"]')).filter(
        (el) => isVisible(el)
      );
      if (candidates.length) {
        candidates.sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          return ra.width * ra.height - rb.width * rb.height;
        });
        return candidates[0];
      }
    }

    // Tier 6: last resort -- rightmost empty-text icon button in the header.
    if (scope !== document.body) {
      const header = scope.querySelector('[role="banner"], header') || scope;
      const headerButtons = Array.from(header.querySelectorAll('button, [role="button"], div[tabindex]')).filter((b) => {
        if (!isVisible(b)) return false;
        return (b.textContent || "").trim().length === 0;
      });
      if (headerButtons.length) {
        headerButtons.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
        return headerButtons[0];
      }
    }

    return null;
  }

  function rowSizedClickTarget(node) {
    // Climb from the matched text looking for the row's clickable wrapper, but
    // never climb past something row-sized (90px cap).
    const ROW_HEIGHT_CAP = 90;
    let el = node;
    let bestFit = node;
    let steps = 0;
    while (el && steps < 8) {
      const rect = el.getBoundingClientRect();
      if (rect.height > ROW_HEIGHT_CAP) break;
      if (rect.width > 0 && rect.height > 0) bestFit = el;
      if (el.matches && el.matches('button, [role="button"], a, [role="menuitem"], div[tabindex]')) {
        return el;
      }
      el = el.parentElement;
      steps++;
    }
    return bestFit;
  }

  function findClickableByText(text, avoidPhrases) {
    // Search whole document -- floating menus live outside the dialog root.
    const target = text.trim().toLowerCase();
    const avoid = (avoidPhrases || []).map((p) => p.toLowerCase());
    const INTERACTIVE_SELECTOR = 'button, [role="button"], a, [role="menuitem"], [role="radio"], [role="option"]';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    const candidates = [];
    let node;
    while ((node = walker.nextNode())) {
      if (!isVisible(node)) continue;
      const content = (node.textContent || "").trim().toLowerCase();
      if (!content) continue;
      if (avoid.some((a) => content.includes(a))) continue;
      const isInteractive = !!(node.matches && node.matches(INTERACTIVE_SELECTOR));
      const slack = isInteractive ? 120 : 25;
      if (content === target || (content.includes(target) && content.length <= target.length + slack)) {
        candidates.push({ node, isInteractive, len: node.textContent.trim().length });
      }
    }
    // Interactive-ness wins outright over length.
    candidates.sort((a, b) => {
      if (a.isInteractive !== b.isInteractive) return a.isInteractive ? -1 : 1;
      return a.len - b.len;
    });
    for (const { node: el } of candidates) {
      const clickable = rowSizedClickTarget(el);
      if (isVisible(clickable)) return clickable;
    }
    return null;
  }

  function findConfirmationSignal() {
    const doneBtn = findClickableByText("Done");
    if (doneBtn) return true;

    const phrases = [
      "thanks for your report",
      "thank you for your report",
      "we've received your report",
      "we have received your report",
      "your report has been submitted",
      "thanks for letting us know",
      "thank you for letting us know",
      "submitted to facebook for review",
    ];
    const bodyText = (document.body.innerText || "").toLowerCase();
    return phrases.some((p) => bodyText.includes(p));
  }

  function pageLooksEnforced() {
    const bodyText = (document.body.innerText || "").toLowerCase();
    const signals = [
      "isn't available at the moment",
      "isnt available at the moment",
    ];
    return signals.some((s) => bodyText.includes(s));
  }

  function pageLooksUnavailable() {
    const bodyText = (document.body.innerText || "").toLowerCase();
    const signals = [
      "isn't available",
      "isnt available",
      "the link you followed may be broken",
      "page not found",
      "sorry, something went wrong",
      "we're working on getting this fixed",
    ];
    return signals.some((s) => bodyText.includes(s));
  }

  async function waitForConfirmation(maxWaitMs) {
    // Exit the instant "Done" (or thank-you text) shows. Still clicks through
    // any intervening "Next" button while it polls.
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      if (findConfirmationSignal()) return true;
      const nextBtn = findClickableByText("Next");
      if (nextBtn) {
        await realClick(nextBtn, "Next");
        await sleep(400);
        continue;
      }
      await sleep(200);
    }
    return findConfirmationSignal();
  }

  async function waitFor(findFn, timeoutMs = 4000, intervalMs = 200) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const el = findFn();
      if (el) return el;
      await sleep(intervalMs);
    }
    return null;
  }

  async function waitForStepClickingThroughNext(text, avoidPhrases, timeoutMs, intervalMs = 200) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const el = findClickableByText(text, avoidPhrases);
      if (el) return el;
      const nextBtn = findClickableByText("Next");
      if (nextBtn) {
        await realClick(nextBtn, "Next");
        await sleep(400);
        continue;
      }
      await sleep(intervalMs);
    }
    return null;
  }

  // Buksan ang "..." menu at hintayin itong lumabas. Ginagamit pagkatapos ng
  // bawat Submit (para sa multi-path runs) at sa simula.
  async function openMenu() {
    const moreBtn = await waitFor(findMoreOptionsButton, 7000);
    if (!moreBtn) return false;
    await realClick(moreBtn);
    await sleep(700);
    return true;
  }

  return (async () => {
    await sleep(500); // let the SPA finish its own initial render pass

    if (pageLooksEnforced()) {
      return {
        success: false,
        notFound: false,
        enforced: true,
        stepLabel: "page check",
        message: "Content isn't available -- owner restricted who can see it, or it's been deleted. Likely already enforced or never existed.",
      };
    }
    if (pageLooksUnavailable()) {
      return {
        success: false,
        notFound: true,
        stepLabel: "page check",
        message: "Post looks unavailable (deleted, private, or already actioned).",
      };
    }

    // Standalone photo permalinks open in a lightbox; there's a "View Post"
    // link that routes to the actual post instead. Try it first (optional).
    const viewPostBtn = await waitFor(() => findClickableByText("View Post"), 1500);
    if (viewPostBtn) {
      await realClick(viewPostBtn, "View Post");
      await sleep(900);
      if (pageLooksEnforced()) {
        return {
          success: false,
          notFound: false,
          enforced: true,
          stepLabel: "page check",
          message: "Content isn't available after following 'View Post' -- owner restricted who can see it, or it's been deleted. Likely already enforced or never existed.",
        };
      }
      if (pageLooksUnavailable()) {
        return {
          success: false,
          notFound: true,
          stepLabel: "page check",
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

      // Kung bagong path na ito at hindi pa naka-open ang menu, buksan muli.
      // (Pagkatapos ng "Submit" + "Done", sarado na ang dialog at kailangan
      // bumalik sa simula para sa susunod na path.)
      if (step.newPath && i > 0) {
        // Isara muna ang "Done" kung meron pa, tapos buksan muli ang menu.
        const doneBtn = findClickableByText("Done");
        if (doneBtn) {
          await realClick(doneBtn, "Done");
          await sleep(700);
        }
        if (!(await openMenu())) {
          return {
            success: false,
            notFound: false,
            stepLabel: "Open menu (next path)",
            message: "Could not reopen the '...' menu for the next report path.",
          };
        }
      }

      const timeout = 5000;
      const el = await waitForStepClickingThroughNext(step.text, step.avoid, timeout);

      if (!el) {
        return {
          success: false,
          notFound: false,
          stepLabel: step.text,
          message: `Could not find "${step.text}" on screen after ${timeout / 1000} seconds.`,
        };
      }

      await realClick(el, step.text);
      await sleep(500);

      // Kung "Submit" ang kinlick, hintayin ang confirmation bago magpatuloy
      // sa susunod na path. Kung wala, tapos na ang run.
      if (step.text === "Submit") {
        lastConfirmed = await waitForConfirmation(confirmWaitMs);
        // Kung ito ang huling path, i-close ang "Done" nang malinis.
        if (i === steps.length - 1 && lastConfirmed) {
          try {
            const doneBtn = findClickableByText("Done");
            if (doneBtn) await realClick(doneBtn, "Done");
          } catch (e) {}
        }
        // Kung may susunod pang path, huwag munang isara ang Done -- ang
        // newPath handling sa taas ang magsasara bago bumukas muli.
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
