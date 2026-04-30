const DEFAULT_API = "http://localhost:3000";

function normalizeBase(url) {
  const t = String(url || "").trim().replace(/\/+$/, "");
  return t || DEFAULT_API;
}

document.addEventListener("DOMContentLoaded", async () => {
  const input = document.getElementById("base");
  const s = await chrome.storage.sync.get(["ppaApiBase"]);
  input.value = s.ppaApiBase || DEFAULT_API;

  document.getElementById("form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const base = normalizeBase(input.value);
    await chrome.storage.sync.set({ ppaApiBase: base });
    const msg = document.getElementById("msg");
    msg.hidden = false;
    msg.textContent = "Saved: " + base;
    setTimeout(() => {
      msg.hidden = true;
    }, 2500);
  });
});
