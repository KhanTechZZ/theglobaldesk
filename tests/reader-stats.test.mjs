import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequestGet, onRequestPost } from "../functions/api/reader-stats.js";

test("counts each browser once per UTC day without live sessions", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE reader_live_sessions (browser_id TEXT)");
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
  async function visit(browserId, action) {
    return onRequestPost({ env, request: new Request("https://example.com/api/reader-stats", {
      method: "POST", body: JSON.stringify({ browserId, action })
    }) });
  }
  try {
    const first = "12345678-1234-4123-8123-123456789abc";
    const second = "12345678-1234-4123-8123-123456789def";
    assert.equal((await visit("invalid")).status, 400);
    await visit(first);
    await visit(first);
    await visit(second);
    await visit(first, "leave");
    let response = await onRequestGet({ env });
    assert.deepEqual(await response.json(), { today: 2, todayViews: 0, timezone: "UTC" });
    assert.equal(sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'reader_live_sessions'").get(), undefined);
  } finally { sqlite.close(); }
});
