import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { DAILY_STORY_LIMIT, SLOT_SECONDS, slotKey, sameSlotSql, attemptKey, dueCountSql } from "../shared/news-schedule.mjs";

test("twelve two-hour slots align with Dhaka midnight", () => {
  const midnight = new Date("2026-12-25T18:00:00Z");
  assert.equal(DAILY_STORY_LIMIT, 12);
  assert.equal(SLOT_SECONDS * DAILY_STORY_LIMIT, 86400);
  const slots = Array.from({ length: 12 }, (_, i) => slotKey(new Date(midnight.getTime() + i * SLOT_SECONDS * 1000)));
  assert.equal(new Set(slots).size, 12);
  assert.equal(slotKey(new Date(midnight.getTime() + 1000)), slots[0]);
  assert.notEqual(slotKey(new Date(midnight.getTime() + 86400000)), slots[0]);
});

test("overdue slots become available throughout the Dhaka day", () => {
  const db = new DatabaseSync(":memory:");
  try {
    for (const [utc, expected] of [["2026-12-25T18:00:00Z", 1], ["2026-12-25T20:11:00Z", 2], ["2026-12-26T17:59:00Z", 12]]) {
      const query = dueCountSql.replace("'now'", "?");
      assert.equal(db.prepare(`SELECT (${query}) AS due`).get(utc).due, expected);
    }
    assert.notEqual(attemptKey(new Date("2026-12-25T18:11:00Z")), attemptKey(new Date("2026-12-25T18:41:00Z")));
  } finally { db.close(); }
});

test("database slot comparison agrees with the current slot", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const now = new Date();
    const current = slotKey(now);
    const older = new Date(now.getTime() - SLOT_SECONDS * 1000);
    const query = db.prepare(`SELECT ${sameSlotSql("?")} AS matches`);
    assert.equal(query.get(now.toISOString()).matches, 1);
    assert.equal(query.get(older.toISOString()).matches, 0);
    assert.notEqual(current, slotKey(older));
  } finally { db.close(); }
});
