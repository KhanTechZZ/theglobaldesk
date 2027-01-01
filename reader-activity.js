(() => {
  const panel = document.querySelector("[data-reader-stats]");
  const storageKey = "gd-daily-reader";
  let busy = false;
  function dailyId() {
    const day = new Date().toISOString().slice(0, 10);
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey) || "null"); } catch {}
    if (saved?.day === day && saved.id) return saved.id;
    const id = crypto.randomUUID();
    localStorage.setItem(storageKey, JSON.stringify({ day, id }));
    return id;
  }
  function render(stats) {
    if (!panel || !Number.isFinite(stats.today) || !Number.isFinite(stats.active)) return;
    for (const [selector, value] of [["[data-reader-today]", stats.today], ["[data-reader-active]", stats.active]]) {
      const element = panel.querySelector(selector);
      const next = value.toLocaleString();
      if (element.textContent !== next) {
        const previouslyVisible = !panel.hidden;
        element.textContent = next;
        if (previouslyVisible && element.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
          element.animate([{ opacity: .45, transform: "translateY(2px)" }, { opacity: 1, transform: "translateY(0)" }], { duration: 320, easing: "ease-out" });
        }
      }
    }
    panel.hidden = false;
  }
  async function update() {
    if (busy || document.visibilityState !== "visible") return;
    busy = true;
    try {
      let browserId;
      if (navigator.doNotTrack !== "1" && !navigator.globalPrivacyControl) {
        try { browserId = dailyId(); } catch {}
      }
      const response = await fetch("/api/reader-stats", browserId ? {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ browserId }), cache: "no-store"
      } : { cache: "no-store" });
      if (response.ok) render(await response.json());
      else if (panel) panel.hidden = true;
    } catch { if (panel) panel.hidden = true; }
    finally { busy = false; }
  }
  update();
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") update(); });
  setInterval(update, 60000);
})();
