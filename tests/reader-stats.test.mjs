import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequestGet, onRequestPost } from "../functions/api/reader-stats.js";

test("counts browsers once per UTC day and active within five minutes", async () => {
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
  async function visit(browserId) {
    return onRequestPost({ env, request: new Request("https://example.com/api/reader-stats", {
      method: "POST", body: JSON.stringify({ browserId })
    }) });
  }
  try {
    const first = "12345678-1234-4123-8123-123456789abc";
    const second = "12345678-1234-4123-8123-123456789def";
    assert.equal((await visit("invalid")).status, 400);
    await visit(first);
    await visit(first);
    await visit(second);
    sqlite.prepare("UPDATE reader_daily_activity SET last_seen = unixepoch('now') - 600 WHERE browser_id = ?").run(second);
    const response = await onRequestGet({ env });
    assert.deepEqual(await response.json(), { today: 2, active: 1, windowMinutes: 5, timezone: "UTC" });
  } finally { sqlite.close(); }
});
