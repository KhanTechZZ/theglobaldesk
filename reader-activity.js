(() => {
  const panel = document.querySelector("[data-reader-stats]");
  if (!panel) return;
  const storageKey = "gd-daily-reader";
  let busy = false, failures = 0, lastFetch = 0, lastDay = "";
  const animations = new WeakMap();
  const rolls = new WeakMap();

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
    stopRoll(element);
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
    const options = { duration: repeat ? 1300 : 850, delay, easing: "cubic-bezier(.22,.6,.3,1)", fill: "both" };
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

  function stopRoll(element) {
    const roll = rolls.get(element);
    if (!roll) return;
    rolls.delete(element);
    roll.frames.forEach(a => a.cancel());
    element.textContent = element.dataset.count;
    element.removeAttribute("aria-label");
  }

  function rollCount(element) {
    if (!element?.dataset.count || !element.animate ||
        matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    stopRoll(element);
    finishReveal(element);
    const value = Number(element.dataset.value);
    const steps = value <= 1 ? [value, value] : Array.from(
      { length: Math.min(value, 6) },
      (_, i) => Math.round(1 + i * (value - 1) / (Math.min(value, 6) - 1))
    );
    const roll = { frames: [] };
    rolls.set(element, roll);
    element.setAttribute("aria-label", element.dataset.count);
    async function run() {
      for (let i = 1; i < steps.length; i++) {
        if (rolls.get(element) !== roll || document.visibilityState !== "visible") break;
        const outgoing = document.createElement("span"), incoming = document.createElement("span");
        for (const frame of [outgoing, incoming]) {
          frame.className = "gd-reader-number__frame";
          frame.setAttribute("aria-hidden", "true");
        }
        outgoing.textContent = steps[i - 1].toLocaleString();
        incoming.textContent = steps[i].toLocaleString();
        element.replaceChildren(outgoing, incoming);
        const options = { duration: 110, easing: "cubic-bezier(.22,.6,.3,1)", fill: "both" };
        roll.frames = [
          outgoing.animate([{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(-100%)", opacity: 0 }], options),
          incoming.animate([{ transform: "translateY(100%)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }], options)
        ];
        try { await Promise.all(roll.frames.map(a => a.finished)); } catch { break; }
        roll.frames.forEach(a => a.cancel());
      }
      if (rolls.get(element) === roll) stopRoll(element);
    }
    return run();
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

  let inView = false, viewDelay, rollTimer, secondTimer, entered = false, scrollingUp = false, lastY = window.scrollY || 0;
  function stopRepeating() {
    clearTimeout(rollTimer);
    clearTimeout(secondTimer);
  }
  function scheduleRoll() {
    clearTimeout(rollTimer);
    if (!inView || panel.hidden || document.visibilityState !== "visible" ||
        matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    rollTimer = setTimeout(() => {
      if (!inView || panel.hidden || document.visibilityState !== "visible") return;
      const visitors = panel.querySelector("[data-reader-today]");
      const views = panel.querySelector("[data-views-today]");
      if (visitors?.dataset.count) setNumber(visitors, Number(visitors.dataset.value), true);
      secondTimer = setTimeout(() => {
        if (inView && !panel.hidden && document.visibilityState === "visible" && views?.dataset.count)
          setNumber(views, Number(views.dataset.value), true);
      }, 1500);
      scheduleRoll();
    }, 12000);
  }
  window.addEventListener("scroll", () => {
    const y = window.scrollY || 0;
    if (y !== lastY) scrollingUp = y < lastY;
    lastY = y;
  }, { passive: true });
  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const visible = entry.isIntersecting && entry.intersectionRatio >= 0.5;
        if (visible === inView) continue;
        inView = visible;
        const visitors = panel.querySelector("[data-reader-today]");
        const views = panel.querySelector("[data-views-today]");
        clearTimeout(viewDelay);
        if (visible && !panel.hidden && document.visibilityState === "visible" && (!entered || scrollingUp)) {
          entered = true;
          rollCount(visitors);
          viewDelay = setTimeout(async () => {
            if (!inView || panel.hidden) return;
            await rollCount(views);

          }, 220);
          scheduleRoll();
        } else if (!visible) {
          stopRepeating();
          stopRoll(visitors);
          stopRoll(views);
          finishReveal(visitors);
          finishReveal(views);
        }
      }
    }, { threshold: 0.5 });
    observer.observe(panel);
  }

  update();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { update(); scheduleRoll(); }
    else {
      clearTimeout(viewDelay); stopRepeating();
      for (const selector of ["[data-reader-today]", "[data-views-today]"]) {
        const element = panel.querySelector(selector); stopRoll(element); finishReveal(element);
      }
    }
  });
  window.addEventListener("pageshow", update);
  setInterval(update, 300000);
})();
