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
  const today = new Element(), active = new Element();
  const panel = { hidden: true, querySelector: s => s.includes("today") ? today : active };
  const listeners = {};
  const document = {
    visibilityState: "visible", querySelector: () => panel,
    createElement: () => new Element(), addEventListener(name, fn) { listeners[name] = fn; }
  };
  let tick, calls = 0, now = Date.now();
  class Clock extends Date { static now() { return now; } }
  const methods = [];
  let beacon;
  const context = {
    document, window: { addEventListener() {} }, navigator: { sendBeacon(url, body) { beacon = body; return true; } }, Date: Clock, Blob,
    localStorage: { getItem: () => null, setItem() {} },
    crypto: { randomUUID: () => "12345678-1234-4123-8123-123456789abc" },
    matchMedia: () => ({ matches: false }), AbortSignal,
    setInterval(fn, ms) { tick = fn; assert.equal(ms, 15000); },
    async fetch(url, options) {
      methods.push(options.method || "GET");
      calls++;
      return Response.json({ today: calls === 1 ? 4 : 5, active: 2 });
    }
  };
  vm.runInNewContext(fs.readFileSync("reader-activity.js", "utf8"), context);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  assert.equal(panel.hidden, false);
  assert.equal(today.textContent, "4");
  now += 15000;
  await tick();
  await flush();
  assert.equal(today.textContent, "5");
  assert.deepEqual(methods, ["POST", "POST"]);
  assert.equal(animations.length, 2);
  assert.equal(animations[0][1].transform, "translateY(-100%)");
  assert.equal(animations[1][0].transform, "translateY(100%)");
  now += 45000;
  await tick();
  assert.deepEqual(methods, ["POST", "POST", "POST"]);
  assert.equal(animations.length, 2);
  document.visibilityState = "hidden";
  listeners.visibilitychange();
  assert.equal(JSON.parse(await beacon.text()).action, "leave");
});
