import test from "node:test";
import assert from "node:assert/strict";
import { scoreImage, findCachedImage, findLicensedImage } from "../scripts/news-image-search.mjs";
import { imageKey } from "../shared/news-image-library.mjs";

test("prefers a relevant landscape photograph", () => {
  const title = "European Central Bank interest rates";
  const photo = { title: "European Central Bank headquarters", width: 1600, height: 900 };
  assert.ok(scoreImage(title, photo) > 0);
  assert.equal(scoreImage(title, { ...photo, title: "Graffiti near European Central Bank" }), -1);
  assert.equal(scoreImage(title, { ...photo, width: 400, height: 300 }), -1);
  assert.equal(scoreImage(title, { ...photo, title: "London railway station" }), -1);
});

test("rejects emblems and charts even when headline words match", () => {
  const dimensions = { width: 1600, height: 900 };
  assert.equal(scoreImage("Damascus car explosion", { ...dimensions, title: "Damascus car explosion emblem" }), -1);
  assert.equal(scoreImage("Iran university rankings", { ...dimensions, title: "Iran university rankings chart" }), -1);
});

test("rejects a photo of the same person when the story subject is absent", () => {
  const photo = { title: "Kim Jong Un meets Vladimir Putin in North Korea", width: 1600, height: 900 };
  assert.equal(scoreImage("Kim Jong Un opens new ski resort near Chinese border", photo), -1);
  assert.ok(scoreImage("Kim Jong Un opens new ski resort near Chinese border", {
    ...photo, title: "Kim Jong Un at a ski resort in North Korea"
  }) > 0);
});

test("uses an attributed local photo only for its matching subject", () => {
  assert.equal(findCachedImage("Chaos lingers at Beirut airport")?.subject, "Beirut airport");
  assert.equal(findCachedImage("Beirut officials meet over elections"), null);
  assert.equal(findCachedImage("West Africa election results"), null);
});

test("does not reuse a recently published photo", () => {
  const first = findCachedImage("Chaos lingers at Beirut airport");
  const next = findCachedImage("Chaos lingers at Beirut airport", new Set([imageKey(first.pageUrl)]));
  assert.ok(next);
  assert.notEqual(imageKey(first.pageUrl), imageKey(next.pageUrl));
  assert.equal(findCachedImage("NBA expansion in Las Vegas")?.title, "T-Mobile Arena in Las Vegas");
});

test("normalizes encoded Wikimedia file URLs for reuse checks", () => {
  assert.equal(imageKey("https://commons.wikimedia.org/wiki/File%3ABeirut%20Airport.jpg"),
    imageKey("https://commons.wikimedia.org/wiki/File:Beirut_Airport.jpg"));
});

test("compares online photographs before falling back to the library", async () => {
  const originalFetch = globalThis.fetch;
  const photo = (title, file) => ({
    title: "File:" + file,
    imageinfo: [{
      url: "https://upload.example/" + file, width: 1600, height: 900, mime: "image/jpeg",
      extmetadata: { ObjectName: { value: title }, LicenseShortName: { value: "CC BY 4.0" }, Artist: { value: "Photographer" } }
    }]
  });
  globalThis.fetch = async url => String(url).includes("commons.wikimedia.org")
    ? Response.json({ query: { pages: [
      photo("European Central Bank headquarters", "building.jpg"),
      photo("European Central Bank interest rates briefing", "briefing.jpg")
    ] } })
    : Response.json({ results: [] });
  try {
    const result = await findLicensedImage("European Central Bank interest rates");
    assert.equal(result.title, "European Central Bank interest rates briefing");
  } finally { globalThis.fetch = originalFetch; }
});
