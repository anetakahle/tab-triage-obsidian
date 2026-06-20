const BACKEND = "http://127.0.0.1:8000";
const SNIPPET_CHARS = 800;
const EXTRACT_CONCURRENCY = 8;
const TRIAGE_BATCH = 60;
const SKIP_PREFIXES = [
  "chrome://", "edge://", "brave://", "about:", "chrome-extension://",
  "view-source:", "https://chromewebstore.google.com", "https://chrome.google.com/webstore"
];
const GROUP_COLORS = ["blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange", "grey"];
const ACTIONS = ["keep_open", "save_and_close", "close"];

const $ = (id) => document.getElementById(id);
let lastDecisions = [];

const setStatus = (m) => { $("status").textContent = m; };
const escapeHtml = (s) =>
  (s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const eligible = (tab) =>
  !!tab.url && !SKIP_PREFIXES.some((p) => tab.url.startsWith(p));

async function extract(tab) {
  try {
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), 4000)
    );
    const [inj] = await Promise.race([
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const title = document.title || "";
          const text = (document.body ? document.body.innerText : "") || "";
          return { title, text: text.replace(/\n{3,}/g, "\n\n").trim() };
        }
      }),
      timeout
    ]);
    return inj?.result || { title: tab.title || "", text: "" };
  } catch (e) {
    return { title: tab.title || "", text: "" };
  }
}

async function extractAll(tabs) {
  const results = new Array(tabs.length);
  let done = 0;
  const queue = tabs.map((tab, i) => ({ tab, i }));
  const workers = Array.from({ length: EXTRACT_CONCURRENCY }, async () => {
    while (queue.length) {
      const { tab, i } = queue.shift();
      results[i] = await extract(tab);
      done++;
      if (done % 10 === 0 || done === tabs.length) {
        setStatus(`Extracting content... ${done}/${tabs.length}`);
      }
    }
  });
  await Promise.all(workers);
  return results;
}

async function triageBatch(batch) {
  const res = await fetch(`${BACKEND}/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tabs: batch })
  });
  if (!res.ok) throw new Error(`backend ${res.status}`);
  return (await res.json()).decisions;
}

async function scan() {
  $("apply").disabled = true;
  $("results").innerHTML = "";
  setStatus("Reading tabs...");

  const tabs = (await chrome.tabs.query({})).filter(eligible);
  setStatus(`Extracting content... 0/${tabs.length}`);

  const contents = await extractAll(tabs);

  const extracted = tabs.map((t, i) => ({
    id: t.id,
    url: t.url,
    pinned: t.pinned,
    windowId: t.windowId,
    title: contents[i].title || t.title || t.url,
    text: (contents[i].text || "").slice(0, SNIPPET_CHARS)
  }));

  const batches = [];
  for (let i = 0; i < extracted.length; i += TRIAGE_BATCH) {
    batches.push(extracted.slice(i, i + TRIAGE_BATCH));
  }

  let allDecisions = [];
  for (let b = 0; b < batches.length; b++) {
    setStatus(`Asking AI... batch ${b + 1}/${batches.length}`);
    try {
      const decisions = await triageBatch(batches[b]);
      allDecisions = allDecisions.concat(decisions);
    } catch (e) {
      setStatus(`Backend error: ${e.message}. Is uvicorn running on :8000?`);
      return;
    }
  }

  const meta = Object.fromEntries(extracted.map((t) => [t.id, t]));
  lastDecisions = allDecisions
    .filter((d) => meta[d.id])
    .map((d) => ({ ...meta[d.id], ...d }));

  render(lastDecisions);
  $("apply").disabled = false;
  setStatus(`${lastDecisions.length} tabs triaged. Review / override, then Apply.`);
}

function render(items) {
  const root = $("results");
  root.innerHTML = "";
  for (const it of items) {
    const row = document.createElement("div");
    row.className = "row";

    const sel = document.createElement("select");
    sel.dataset.id = it.id;
    for (const a of ACTIONS) {
      const o = document.createElement("option");
      o.value = a;
      o.textContent = a.replace(/_/g, " ");
      if (a === it.action) o.selected = true;
      sel.appendChild(o);
    }

    row.innerHTML =
      `<div class="t">${escapeHtml(it.title)}</div>` +
      `<div class="u">${escapeHtml(it.category || "")} · ${escapeHtml((it.url || "").slice(0, 70))}</div>` +
      `<div class="s">${escapeHtml(it.summary || "")}</div>`;
    row.prepend(sel);
    root.appendChild(row);
  }
}

async function apply() {
  $("apply").disabled = true;

  const choice = {};
  document.querySelectorAll("#results select").forEach((s) => {
    choice[Number(s.dataset.id)] = s.value;
  });
  const items = lastDecisions.map((d) => ({ ...d, action: choice[d.id] ?? d.action }));

  const toSave = items
    .filter((i) => i.action === "save_and_close")
    .map((i) => ({ url: i.url, title: i.title, category: i.category, summary: i.summary, text: i.text }));

  if (toSave.length) {
    setStatus(`Saving ${toSave.length} notes to Obsidian...`);
    try {
      const r = await fetch(`${BACKEND}/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: toSave })
      });
      if (!r.ok) throw new Error(`backend ${r.status}`);
    } catch (e) {
      setStatus(`Save failed: ${e.message}. Nothing closed.`);
      $("apply").disabled = false;
      return;
    }
  }

  const toClose = items
    .filter((i) => (i.action === "save_and_close" || i.action === "close") && !i.pinned)
    .map((i) => i.id);
  if (toClose.length) await chrome.tabs.remove(toClose);

  const keepers = items.filter((i) => i.action === "keep_open");
  const buckets = {};
  for (const k of keepers) {
    const key = `${k.windowId}::${k.category || "Misc"}`;
    (buckets[key] ||= []).push(k.id);
  }
  let ci = 0;
  for (const [key, ids] of Object.entries(buckets)) {
    if (!ids.length) continue;
    try {
      const gid = await chrome.tabs.group({ tabIds: ids });
      await chrome.tabGroups.update(gid, {
        title: key.split("::")[1],
        color: GROUP_COLORS[ci % GROUP_COLORS.length]
      });
      ci++;
    } catch (e) {}
  }

  setStatus(
    `Done. Saved ${toSave.length}, closed ${toClose.length}, grouped ${keepers.length}. ` +
    `Ctrl+Shift+T reopens a closed tab.`
  );
  $("results").innerHTML = "";
}

document.addEventListener("DOMContentLoaded", () => {
  $("scan").addEventListener("click", scan);
  $("apply").addEventListener("click", apply);
});
