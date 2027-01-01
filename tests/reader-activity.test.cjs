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
    visibilityState: "visible", querySelector: () => panel,
    createElement: () => new Element(), addEventListener(name, fn) { listeners[name] = fn; }
  };
  const timers = new Map();
  const delays = new Map();
  let intersection;
  let calls = 0, now = Date.now();
  class Clock extends Date { static now() { return now; } }
  const methods = [];
  const storage = new Map();
  const context = {
    document, window: { addEventListener() {} }, navigator: {}, Date: Clock,
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    crypto: { randomUUID: () => "12345678-1234-4123-8123-123456789abc" },
    matchMedia: () => ({ matches: false }), AbortSignal,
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
  assert.equal(animations.length, 1);
  await flush();
  assert.equal(today.textContent, "4");
  assert.equal(views.textContent, "12");
  delays.get(1500)();
  await flush();
  assert.equal(animations.length, 2);
  assert.equal(views.textContent, "12");
  assert.equal(methods.length, 1);
  assert.equal(animations[0][0].transform, "translateY(100%)");
  intersection([{ isIntersecting: false, intersectionRatio: 0 }]);
  now += 300000;
  await timers.get(300000)();
  await flush();
  assert.equal(today.textContent, "5");
  assert.deepEqual(methods, ["POST", "GET"]);
  assert.equal(animations.length, 6);
  assert.equal(animations[2][1].transform, "translateY(-100%)");
  assert.equal(animations[3][0].transform, "translateY(100%)");
  now += 300000;
  await timers.get(300000)();
  assert.deepEqual(methods, ["POST", "GET", "GET"]);
  assert.equal(animations.length, 6);
  document.visibilityState = "hidden";
  listeners.visibilitychange();
  assert.equal(methods.length, 3);
});
