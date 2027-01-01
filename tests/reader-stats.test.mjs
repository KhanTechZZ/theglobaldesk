import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequestGet, onRequestPost } from "../functions/api/reader-stats.js";

test("counts daily browsers and removes or expires live sessions", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const db = {
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...args) { values = args; return statement; },
        async run() { return sqlite.prepare(sql).run(...values); },
        async first() { return sqlite.prepare(sql).get(...values); }
      };
      return statement;
    }
  };
  const env = { DB: db };
  async function visit(browserId, sessionId, action) {
    return onRequestPost({ env, request: new Request("https://example.com/api/reader-stats", {
      method: "POST", body: JSON.stringify({ browserId, sessionId, action })
    }) });
  }
  try {
    const first = "12345678-1234-4123-8123-123456789abc";
    const second = "12345678-1234-4123-8123-123456789def";
    const tab = "12345678-1234-4123-8123-123456789aaa";
    assert.equal((await visit("invalid")).status, 400);
    await visit(first);
    await visit(first, tab);
    await visit(second);
    await visit(first, first, "leave");
    let response = await onRequestGet({ env });
    assert.deepEqual(await response.json(), { today: 2, active: 2, windowSeconds: 45, timezone: "UTC" });
    await visit(first, tab, "leave");
    sqlite.prepare("UPDATE reader_live_sessions SET last_seen = unixepoch('now') - 60 WHERE browser_id = ?").run(second);
    response = await onRequestGet({ env });
    assert.deepEqual(await response.json(), { today: 2, active: 0, windowSeconds: 45, timezone: "UTC" });
  } finally { sqlite.close(); }
});
