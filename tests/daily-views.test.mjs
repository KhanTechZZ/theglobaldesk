import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequestPost } from "../functions/api/views.js";
import { onRequestGet } from "../functions/api/reader-stats.js";

test("counts tracked opens today while preserving lifetime article totals", async () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE article_views (slug TEXT PRIMARY KEY, views INTEGER NOT NULL, updated_at TEXT)");
  sqlite.exec("INSERT INTO article_views VALUES ('first', 200, CURRENT_TIMESTAMP)");
  const db = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async run() { return sqlite.prepare(sql).run(...values); },
        async first() { return sqlite.prepare(sql).get(...values); },
        execute() { return sqlite.prepare(sql).run(...values); }
      };
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map(statement => statement.execute());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    }
  };
  const env = { DB: db };
  const stats = async () => (await onRequestGet({ env })).json();
  const open = async slug => onRequestPost({ env, request: new Request("https://example.com/api/views", {
    method: "POST", body: JSON.stringify({ slug })
  }) });
  try {
    assert.equal((await stats()).todayViews, 0);
    assert.equal((await open("first")).status, 200);
    assert.equal((await open("first")).status, 200);
    assert.equal((await open("second")).status, 200);
    assert.equal((await stats()).todayViews, 3);
    assert.equal(sqlite.prepare("SELECT views FROM article_views WHERE slug = 'first'").get().views, 202);
  } finally { sqlite.close(); }
});
