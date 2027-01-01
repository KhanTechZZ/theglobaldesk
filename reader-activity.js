(() => {
  const panel = document.querySelector("[data-reader-stats]");
  const storageKey = "gd-daily-reader";
  const transitions = new WeakMap();
  let busy = false, failures = 0, presence;

  function dailyId() {
    const day = new Date().toISOString().slice(0, 10);
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey) || "null"); } catch {}
    if (saved?.day === day && saved.id) return saved.id;
    const id = crypto.randomUUID();
    localStorage.setItem(storageKey, JSON.stringify({ day, id }));
    return id;
  }

  function setNumber(element, value) {
    const next = value.toLocaleString();
    const previous = element.dataset.count;
    if (previous === next) return;
    element.dataset.count = next;
    const oldTransition = transitions.get(element);
    if (oldTransition) {
      transitions.delete(element);
      oldTransition.forEach(animation => animation.cancel());
    }
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!previous || panel.hidden || reduceMotion || !element.animate) {
      element.textContent = next;
      element.removeAttribute("aria-label");
      return;
    }
    const outgoing = document.createElement("span");
    const incoming = document.createElement("span");
    for (const frame of [outgoing, incoming]) {
      frame.className = "gd-reader-number__frame";
      frame.setAttribute("aria-hidden", "true");
    }
    outgoing.textContent = previous;
    incoming.textContent = next;
    element.setAttribute("aria-label", next);
    element.replaceChildren(outgoing, incoming);
    const options = { duration: 420, easing: "cubic-bezier(.22,.7,.25,1)", fill: "both" };
    const animations = [
      outgoing.animate([{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(-100%)", opacity: 0 }], options),
      incoming.animate([{ transform: "translateY(100%)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }], options)
    ];
    transitions.set(element, animations);
    Promise.all(animations.map(animation => animation.finished)).then(() => {
      if (transitions.get(element) !== animations) return;
      transitions.delete(element);
      element.textContent = next;
      element.removeAttribute("aria-label");
      animations.forEach(animation => animation.cancel());
    }).catch(() => {});
  }

  function render(stats) {
    if (!panel || !Number.isFinite(stats.today) || !Number.isFinite(stats.active)) return;
    setNumber(panel.querySelector("[data-reader-today]"), stats.today);
    setNumber(panel.querySelector("[data-reader-active]"), stats.active);
    panel.hidden = false;
  }

  function leave(target = presence) {
    if (!target) return;
    const body = JSON.stringify({ ...target, action: "leave" });
    let sent = false;
    try { sent = navigator.sendBeacon && navigator.sendBeacon("/api/reader-stats", new Blob([body], { type: "application/json" })); } catch {}
    if (!sent) fetch("/api/reader-stats", {
      method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true
    }).catch(() => {});
    if (presence === target) presence = undefined;
  }

  async function update() {
    if (!panel || busy || document.visibilityState !== "visible") return;
    busy = true;
    try {
      if (navigator.doNotTrack !== "1" && !navigator.globalPrivacyControl) {
        try {
          const browserId = dailyId();
          if (!presence || presence.browserId !== browserId) {
            presence = { browserId, sessionId: crypto.randomUUID() };
          }
        } catch {}
      }
      const sentPresence = presence;
      const response = await fetch("/api/reader-stats", sentPresence ? {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sentPresence), cache: "no-store", signal: AbortSignal.timeout(10000)
      } : { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("Reader counts unavailable");
      if (document.visibilityState !== "visible" || (sentPresence && sentPresence !== presence)) {
        leave(sentPresence); return;
      }
      render(await response.json());
      failures = 0;
    } catch {
      if (++failures >= 3) panel.hidden = true;
    } finally { busy = false; }
  }

  update();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") update();
    else leave();
  });
  window.addEventListener("pagehide", () => leave());
  window.addEventListener("pageshow", update);
  setInterval(update, 15000);
})();
