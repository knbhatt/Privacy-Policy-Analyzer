const DEFAULT_API = "http://localhost:3000";

function normalizeBase(url) {
  return String(url || DEFAULT_API).trim().replace(/\/+$/, "");
}

async function getApiBase() {
  const s = await chrome.storage.sync.get(["ppaApiBase"]);
  return normalizeBase(s.ppaApiBase || DEFAULT_API);
}

function extractFromPage() {
  const pick =
    document.querySelector("main") ||
    document.querySelector('[role="main"]') ||
    document.querySelector("article") ||
    document.body;
  const text = (pick?.innerText || pick?.textContent || "").trim();
  return {
    text,
    title: document.title,
    url: location.href
  };
}

function renderSummary(data) {
  const box = document.getElementById("summary");
  const raw = document.getElementById("raw");
  if (!data.summary || !data.risk) {
    box.classList.add("hidden");
    raw.textContent = JSON.stringify(data, null, 2);
    raw.classList.remove("hidden");
    return;
  }
  raw.classList.add("hidden");
  const level = data.risk.level || "medium";
  const score = data.risk.score ?? "—";
  const bullets = (data.summary.bullets || []).map((b) => `<li>${escapeHtml(b)}</li>`).join("");
  box.innerHTML = `
    <div class="risk ${riskClass(level)}">Risk: ${escapeHtml(level)} (${escapeHtml(String(score))})</div>
    <p>${escapeHtml(data.summary.short || "")}</p>
    <ul>${bullets}</ul>
  `;
  box.classList.remove("hidden");
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function riskClass(level) {
  const v = String(level || "").toLowerCase();
  if (v === "low" || v === "medium" || v === "high") return v;
  return "medium";
}

document.getElementById("analyze").addEventListener("click", async () => {
  const btn = document.getElementById("analyze");
  const status = document.getElementById("status");
  const summary = document.getElementById("summary");
  const raw = document.getElementById("raw");
  summary.classList.add("hidden");
  raw.classList.add("hidden");
  status.classList.remove("error");
  status.textContent = "";

  btn.disabled = true;
  try {
    status.textContent = "Reading this tab…";
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      throw new Error("No active tab.");
    }

    const injected = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractFromPage
    });

    const result = injected[0]?.result;
    if (!result?.text) {
      throw new Error("Could not read page text (restricted page like chrome:// ?).");
    }
    if (result.text.length < 80) {
      throw new Error(
        "Very little text here—open the full policy page, wait for it to load, then try again."
      );
    }

    status.textContent = "Sending to analyzer…";
    const base = await getApiBase();
    const res = await fetch(`${base}/api/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pageUrl: result.url,
        policyText: result.text,
        pageTitle: result.title
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.error || res.statusText || "Request failed";
      throw new Error(msg);
    }

    status.textContent = `Analyzed ${data.policy?.textCharCount ?? result.text.length} characters.`;
    renderSummary(data);
  } catch (e) {
    status.classList.add("error");
    let msg = e instanceof Error ? e.message : String(e);
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      msg +=
        " — Is `npm run dev` running? In extension settings try http://127.0.0.1:3000 " +
        "instead of localhost. Reload the extension after updating the API.";
    }
    status.textContent = msg;
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("openOptions").addEventListener("click", (ev) => {
  ev.preventDefault();
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  } else {
    window.open(chrome.runtime.getURL("options.html"));
  }
});
