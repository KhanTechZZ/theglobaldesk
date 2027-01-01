const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("polls without refresh and rolls only changed counts upward", async () => {
  const animations = [];
  class Element {
    constructor() { this.dataset = {}; this.textContent = "—"; }
    setAttribute() {}
    removeAttribute() {}
    replaceChildren(...children) { this.children = children; }
    animate(frames) {
      animations.push(frames);
      return { finished: Promise.resolve(), cancel() {} };
    }
  }
  const today = new Element();
  const views = new Element();
  const panel = { hidden: true, querySelector: selector => selector === "[data-views-today]" ? views : today };
  const listeners = {};
  const document = {
    visibilityState: "visible", documentElement: { scrollHeight: 4000 }, querySelector: selector => selector === "#gd-main-content" ? { getBoundingClientRect: () => ({ top: 160 }) } : panel,
    createElement: () => new Element(), addEventListener(name, fn) { listeners[name] = fn; }
  };
  const timers = new Map();
  const delays = new Map();
  let intersection;
  const windowEvents = {};
  const scrolls = [];
  const frames = new Map();
  let frameId = 0;
  const window = { scrollY: 0, innerHeight: 800, location: { pathname: "/", hash: "" }, scrollTo(options) { scrolls.push(options); }, addEventListener(name, fn) { windowEvents[name] = fn; } };
  let calls = 0, now = Date.now();
  class Clock extends Date { static now() { return now; } }
  const methods = [];
  const storage = new Map();
  const context = {
    document, window, navigator: {}, Date: Clock,
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    crypto: { randomUUID: () => "12345678-1234-4123-8123-123456789abc" },
    matchMedia: () => ({ matches: false }), AbortSignal,
    requestAnimationFrame(fn) { frames.set(++frameId, fn); return frameId; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setInterval(fn, ms) { timers.set(ms, fn); },
    setTimeout(fn, ms) { delays.set(ms, fn); return ms; },
    clearTimeout(id) { delays.delete(id); },
    IntersectionObserver: class {
      constructor(callback) { intersection = callback; }
      observe() {}
    },
    async fetch(url, options) {
      methods.push(options.method || "GET");
      calls++;
      return Response.json({ today: calls === 1 ? 4 : 5, todayViews: calls === 1 ? 12 : 13 });
    }
  };
  vm.runInNewContext(fs.readFileSync("reader-activity.js", "utf8"), context);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  assert.equal(panel.hidden, false);
  assert.equal(today.textContent, "4");
  assert.equal(views.textContent, "12");
  intersection([{ isIntersecting: true, intersectionRatio: 1 }]);
  assert.equal(animations.length, 2);
  await flush();
  assert.equal(today.textContent, "4");
  assert.equal(views.textContent, "12");
  assert.equal(animations.length, 6);
  delays.get(220)();
  await flush();
  assert.equal(animations.length, 16);
  delays.get(350)();
  function frame(time) {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(fn => fn(time));
  }
  frame(0); frame(50); frame(100);
  assert.equal(scrolls.length, 3);
  assert.ok(scrolls[2].top > scrolls[1].top);
  assert.equal(scrolls[2].behavior, "instant");
  windowEvents.wheel();
  assert.equal(frames.size, 0);
  assert.equal(views.textContent, "12");
  assert.equal(methods.length, 1);
  assert.equal(animations[0][1].transform, "translateY(-100%)");
  assert.equal(animations[1][0].transform, "translateY(100%)");
  window.scrollY = 500; windowEvents.scroll();
  intersection([{ isIntersecting: false, intersectionRatio: 0 }]);
  window.scrollY = 100; windowEvents.scroll();
  intersection([{ isIntersecting: true, intersectionRatio: 1 }]);
  await flush();
  assert.equal(animations.length, 22);
  intersection([{ isIntersecting: false, intersectionRatio: 0 }]);
  assert.equal(delays.has(220), false);
  now += 300000;
  await timers.get(300000)();
  await flush();
  assert.equal(today.textContent, "5");
  assert.deepEqual(methods, ["POST", "GET"]);
  assert.equal(animations.length, 26);
  now += 300000;
  await timers.get(300000)();
  assert.deepEqual(methods, ["POST", "GET", "GET"]);
  assert.equal(animations.length, 26);
  document.visibilityState = "hidden";
  listeners.visibilitychange();
  assert.equal(methods.length, 3);
});
