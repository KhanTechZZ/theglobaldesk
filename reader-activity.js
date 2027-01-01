(() => {
  const panel = document.querySelector("[data-reader-stats]");
  if (!panel) return;
  const storageKey = "gd-daily-reader";
  let busy = false, failures = 0, lastFetch = 0, lastDay = "";
  const animations = new WeakMap();

  function dailyRecord() {
    const day = new Date().toISOString().slice(0, 10);
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey) || "null"); } catch {}
    if (saved?.day === day && saved.id) return saved;
    const record = { day, id: crypto.randomUUID(), counted: false };
    localStorage.setItem(storageKey, JSON.stringify(record));
    return record;
  }

  function markCounted(record) {
    try {
      const current = JSON.parse(localStorage.getItem(storageKey) || "null");
      if (current?.day === record.day && current.id === record.id) {
        localStorage.setItem(storageKey, JSON.stringify({ ...current, counted: true }));
      }
    } catch {}
  }

  function setNumber(element, value, repeat = false, delay = 0) {
    const next = value.toLocaleString();
    const previous = element.dataset.count;
    if (previous === next && !repeat) return;
    if (repeat && (panel.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
    element.dataset.count = next;
    element.dataset.value = String(value);
    const animation = animations.get(element);
    if (animation) { animation.forEach(a => a.cancel()); animations.delete(element); }
    if (!previous || panel.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches || !element.animate) {
      element.textContent = next;
      element.removeAttribute("aria-label");
      return;
    }
    const outgoing = document.createElement("span"), incoming = document.createElement("span");
    for (const frame of [outgoing, incoming]) {
      frame.className = "gd-reader-number__frame";
      frame.setAttribute("aria-hidden", "true");
    }
    outgoing.textContent = previous;
    incoming.textContent = next;
    element.setAttribute("aria-label", next);
    element.replaceChildren(outgoing, incoming);
    const options = { duration: 850, delay, easing: "cubic-bezier(.22,.6,.3,1)", fill: "both" };
    const current = [
      outgoing.animate([{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(-100%)", opacity: 0 }], options),
      incoming.animate([{ transform: "translateY(100%)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }], options)
    ];
    animations.set(element, current);
    Promise.all(current.map(a => a.finished)).then(() => {
      if (animations.get(element) !== current) return;
      element.textContent = next;
      element.removeAttribute("aria-label");
      current.forEach(a => a.cancel());
      animations.delete(element);
    }).catch(() => {});
  }

  function revealNumber(element) {
    if (!element?.dataset.count || !element.animate ||
        matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const previous = animations.get(element);
    if (previous) { previous.forEach(a => a.cancel()); animations.delete(element); }
    const frame = document.createElement("span");
    frame.className = "gd-reader-number__frame";
    frame.setAttribute("aria-hidden", "true");
    frame.textContent = element.dataset.count;
    element.setAttribute("aria-label", element.dataset.count);
    element.replaceChildren(frame);
    const current = [frame.animate(
      [{ transform: "translateY(100%)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }],
      { duration: 1400, easing: "cubic-bezier(.22,.6,.3,1)", fill: "both" }
    )];
    animations.set(element, current);
    current[0].finished.then(() => {
      if (animations.get(element) !== current) return;
      element.textContent = element.dataset.count;
      element.removeAttribute("aria-label");
      animations.delete(element);
      current[0].cancel();
    }).catch(() => {});
  }

  function finishReveal(element) {
    const current = animations.get(element);
    if (!current) return;
    animations.delete(element);
    current.forEach(a => a.cancel());
    element.textContent = element.dataset.count;
    element.removeAttribute("aria-label");
  }

  async function update() {
    if (busy || document.visibilityState !== "visible") return;
    const day = new Date().toISOString().slice(0, 10);
    if (lastDay === day && Date.now() - lastFetch < 60000) return;
    busy = true;
    try {
      let record;
      if (navigator.doNotTrack !== "1" && !navigator.globalPrivacyControl) {
        try { record = dailyRecord(); } catch {}
      }
      const register = record && !record.counted;
      const response = await fetch("/api/reader-stats", register ? {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ browserId: record.id }), cache: "no-store", signal: AbortSignal.timeout(10000)
      } : { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("Visitor count unavailable");
      const stats = await response.json();
      if (!Number.isFinite(stats.today)) throw new Error("Invalid visitor count");
      if (register) markCounted(record);
      lastFetch = Date.now();
      lastDay = day;
      setNumber(panel.querySelector("[data-reader-today]"), stats.today);
      if (Number.isFinite(stats.todayViews)) setNumber(panel.querySelector("[data-views-today]"), stats.todayViews, false, 1400);
      panel.hidden = false;
      failures = 0;
    } catch {
      if (++failures >= 3) panel.hidden = true;
    } finally { busy = false; }
  }

  let inView = false, viewDelay;
  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const visible = entry.isIntersecting && entry.intersectionRatio >= 0.5;
        if (visible === inView) continue;
        inView = visible;
        const visitors = panel.querySelector("[data-reader-today]");
        const views = panel.querySelector("[data-views-today]");
        clearTimeout(viewDelay);
        if (visible && !panel.hidden && document.visibilityState === "visible") {
          revealNumber(visitors);
          viewDelay = setTimeout(() => { if (inView && !panel.hidden) revealNumber(views); }, 1500);
        } else {
          finishReveal(visitors);
          finishReveal(views);
        }
      }
    }, { threshold: 0.5 });
    observer.observe(panel);
  }

  update();
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") update(); });
  window.addEventListener("pageshow", update);
  setInterval(update, 300000);
})();
