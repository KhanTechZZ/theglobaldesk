import test from "node:test";
import assert from "node:assert/strict";
import { validSource, hasOnlySourcedNumbers, relatedHeadline } from "../shared/news-editorial.mjs";

test("source must match its publisher and be recent", () => {
  const now = Date.now();
  assert.equal(validSource("BBC News", "https://www.bbc.com/news/example", new Date(now).toISOString(), now), true);
  assert.equal(validSource("BBC News", "https://example.com/news", new Date(now).toISOString(), now), false);
  assert.equal(validSource("BBC News", "https://www.bbc.com/news/example", new Date(now - 49 * 3600000).toISOString(), now), false);
  assert.equal(validSource("BBC News", "https://www.bbc.com/news/example", "invalid", now), false);
});

test("new numeric claims are flagged", () => {
  assert.equal(hasOnlySourcedNumbers("Three people, including 2 adults", "2 adults and one child"), true);
  assert.equal(hasOnlySourcedNumbers("12 people", "2 adults"), false);
});

test("a generated headline retains the source subject", () => {
  assert.equal(relatedHeadline("Beirut airport operations resume", "Beirut airport operations resume"), true);
  assert.equal(relatedHeadline("London markets rise", "Beirut airport operations resume"), false);
});
