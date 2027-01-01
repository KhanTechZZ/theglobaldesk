import { imageLibrary, imageKey } from "../shared/news-image-library.mjs";

const STOP = new Set("about after again against among and are around as at be become becomes been before being between both by can could did do does first for from had has have how in into is it its may might more new news of on or over said says should some than that their them then there these they this through to under was were what when where which while who why will with would your world latest report reports after amid says said".split(" "));
const words = text => [...new Set((String(text || "").toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(w => !STOP.has(w)))];
const clean = text => String(text || "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const https = value => { try { const u = new URL(value); return u.protocol === "https:" && !u.username && !u.password ? u.href : ""; } catch { return ""; } };
const short = w => w.length > 5 ? w.replace(/ies$/, "y").replace(/(?:ing|ed|s)$/, "") : w;
function terms(title) { return words(title).slice(0, 9); }
const GENERIC_ACTIONS = new Set("opens opened opening unveils unveiled launches launched launch halts halted stops stopped suspends suspended slips slipping rises rising falls falling becomes become wins won meets meeting marks marked says announces announced shows makes made near top first global new".split(" "));
function subjectTerms(title, target) {
  const names = (String(title).match(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*/g) || []).flatMap(words);
  const nameSet = new Set(names);
  return target.filter(word => !nameSet.has(word) && !GENERIC_ACTIONS.has(word));
}
function searches(title) {
  const t = terms(title);
  const names = (String(title).match(/\b[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})*/g) || [])
    .flatMap(words).filter(w => t.includes(w));
  const priority = [...new Set([...names, ...t])];
  const phrase = clean(title).replace(/[“”"'“”]/g, "").slice(0, 100);
  return [...new Set([phrase, priority.slice(0, 4).join(" "), priority.slice(0, 3).join(" ")].filter(Boolean))];
}
export function scoreImage(title, image) {
  const target = terms(title);
  const titleWords = new Set(words(image.title).map(short));
  const tagWords = new Set(words(image.tags).map(short));
  const direct = target.filter(w => titleWords.has(short(w)));
  const related = target.filter(w => titleWords.has(short(w)) || tagWords.has(short(w)));
  if (!target.length || related.length < 3 || direct.length < 2) return -1;
  const names = (String(title).match(/\b[A-Z][a-z]{2,}\b|\b[A-Z]{3,}\b/g) || [])
    .map(w => w.toLowerCase()).filter(w => !STOP.has(w) && !GENERIC_ACTIONS.has(w) && !["chaos", "supporters", "protesters"].includes(w));
  if (names.length && !names.some(w => titleWords.has(short(w)) || tagWords.has(short(w)))) return -1;
  const subjects = subjectTerms(title, target);
  const institutionalPhoto = direct.length >= 3 && /\b(headquarters|campus|entrance)\b/i.test(image.title || "");
  if (subjects.length && !institutionalPhoto && !subjects.some(w => titleWords.has(short(w)) || tagWords.has(short(w)))) return -1;
  const unwanted = /\b(graffiti|logos?|flags?|stamps?|cartoons?|memes?|posters?|screenshots?|diagrams?|charts?|graphs?|maps?|paintings?|drawings?|emblems?|insignia|crests?|symbols?|icons?|illustrations?|vectors?|silhouettes?|coat of arms|coats of arms|rankings?)\b/gi;
  for (const match of String(image.title).matchAll(unwanted)) {
    return -1;
  }
  const ratio = image.width / image.height;
  if (!Number.isFinite(ratio) || image.width < 900 || image.height < 550 || ratio < 1.15 || ratio > 2.5) return -1;
  return direct.length * 30 + related.length * 8 + Math.min(image.width, 2400) / 240
    + (ratio >= 1.4 && ratio <= 1.9 ? 5 : 0);
}
async function commons(query) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({ action: "query", generator: "search", gsrnamespace: "6",
    gsrsearch: query, gsrlimit: "30", prop: "imageinfo", iiprop: "url|size|mime|extmetadata",
    iiurlwidth: "1600", format: "json", formatversion: "2" });
  const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "TheGlobalDeskNewsroom/1.0" }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error("Commons HTTP " + res.status);
  const data = await res.json();
  if (data.error) throw new Error("Commons: " + data.error.code);
  return (data.query?.pages || []).flatMap(p => {
    const i = p.imageinfo?.[0], m = i?.extmetadata || {};
    const license = clean(m.LicenseShortName?.value);
    const artist = clean(m.Artist?.value || m.Credit?.value).slice(0, 100);
    if (!i || !/^image\/(jpeg|webp)$/.test(i.mime || "") || !/^(?:CC0(?: 1\.0)?|Public domain|PD(?:[- ][\w -]+)?|CC BY(?:-SA)?(?: [1-4]\.\d)?)$/i.test(license) || !artist) return [];
    return [{ title: clean(m.ObjectName?.value || p.title.replace(/^File:/, "").replace(/_/g, " ").replace(/\.[^.]+$/, "")),
      tags: clean(m.ImageDescription?.value).slice(0, 600), width: i.width, height: i.height,
      fileUrl: https(i.thumburl || i.url), pageUrl: "https://commons.wikimedia.org/wiki/" + encodeURIComponent(p.title.replace(/ /g, "_")),
      license, artist, provider: "Wikimedia Commons" }];
  });
}
async function openverse(query) {
  const url = new URL("https://api.openverse.org/v1/images/");
  url.search = new URLSearchParams({ q: query, license: "cc0,pdm,by,by-sa", page_size: "20", aspect_ratio: "wide", mature: "false" });
  const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error("Openverse HTTP " + res.status);
  const data = await res.json();
  return (data.results || []).flatMap(i => {
    const ext = String(i.filetype || String(i.url || "").split("?")[0].split(".").pop()).toLowerCase();
    if (i.mature || !["cc0", "pdm", "by", "by-sa"].includes(i.license) || !["jpg", "jpeg", "webp"].includes(ext)) return [];
    const license = i.license === "cc0" ? "CC0" : i.license === "pdm" ? "Public domain" : "CC " + i.license.toUpperCase() + (i.license_version ? " " + i.license_version : "");
    return [{ title: clean(i.title), tags: (i.tags || []).map(t => clean(t.name)).join(" "),
      width: i.width, height: i.height, fileUrl: https(i.url), pageUrl: https(i.foreign_landing_url),
      license, artist: clean(i.creator || (["cc0", "pdm"].includes(i.license) ? "Public domain contributor" : "")).slice(0, 100), provider: "Openverse" }];
  });
}

async function wikipediaImages(query) {
  const search = new URL("https://en.wikipedia.org/w/api.php");
  search.search = new URLSearchParams({ action: "opensearch", search: query, limit: "5", namespace: "0", format: "json" });
  const response = await fetch(search, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("Wikipedia HTTP " + response.status);
  const data = await response.json();
  const pages = await Promise.allSettled((data[1] || []).map(async title => {
    const res = await fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(title.replace(/ /g, "_")), { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const page = await res.json();
    const src = page.originalimage?.source;
    if (!src) return null;
    const u = new URL(src);
    if (u.hostname !== "upload.wikimedia.org" || !u.pathname.startsWith("/wikipedia/commons/")) return null;
    return { title: page.title, file: "File:" + decodeURIComponent(u.pathname.split("/").pop()).replace(/_/g, " ") };
  }));
  const found = pages.flatMap(r => r.status === "fulfilled" && r.value ? [r.value] : []);
  if (!found.length) return [];
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({ action: "query", titles: [...new Set(found.map(p => p.file))].join("|"),
    redirects: "1", prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiurlwidth: "1600", format: "json", formatversion: "2" });
  const result = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!result.ok) throw new Error("Commons metadata HTTP " + result.status);
  const meta = await result.json();
  return (meta.query?.pages || []).flatMap(p => {
    const i = p.imageinfo?.[0], m = i?.extmetadata || {};
    const license = clean(m.LicenseShortName?.value);
    const artist = clean(m.Artist?.value || m.Credit?.value).slice(0, 100);
    if (!i || !/^image\/(jpeg|png|webp)$/.test(i.mime || "") || !/^(?:CC0(?: 1\.0)?|Public domain|PD(?:[- ][\w -]+)?|CC BY(?:-SA)?(?: [1-4]\.\d)?)$/i.test(license) || !artist) return [];
    return [{ title: clean(m.ObjectName?.value || p.title.replace(/^File:/, "").replace(/_/g, " ")),
      tags: clean(m.ImageDescription?.value).slice(0, 600), width: i.width, height: i.height,
      fileUrl: https(i.thumburl || i.url), pageUrl: "https://commons.wikimedia.org/wiki/" + encodeURIComponent(p.title.replace(/ /g, "_")),
      license, artist, provider: "Wikimedia Commons" }];
  });
}
export function findCachedImage(title, excluded = new Set()) {
  const target = new Set(words(title).map(short));
  return imageLibrary.find(image => !excluded.has(imageKey(image.pageUrl)) && [image.subject, ...(image.aliases || [])].some(subject =>
    words(subject).every(word => target.has(short(word)))) &&
    (!image.topics || image.topics.some(word => target.has(short(word)))) ) || null;
}

export function sharesNamedSubject(left, right) {
  const a = new Set(words(left).map(short)), b = new Set(words(right).map(short));
  return imageLibrary.some(image => words(image.subject).every(word => a.has(short(word)) && b.has(short(word))));
}

const unavailable = new Set();
async function tryProvider(name, operation) {
  if (unavailable.has(name)) return [];
  try { return await operation(); }
  catch (error) {
    console.warn(`${name} image search: ${error.message}`);
    if (/429|503|too.busy/i.test(error.message)) unavailable.add(name);
    return [];
  }
}

export async function findLicensedImage(title, excluded = new Set()) {
  const cached = findCachedImage(title, excluded);
  const queries = searches(title);
  if (!queries.length) return cached;
  const rank = candidates => candidates.filter(i => i.fileUrl && i.pageUrl && i.artist && !excluded.has(imageKey(i.pageUrl)))
    .map(i => ({ ...i, score: scoreImage(title, i) })).filter(i => i.score >= 0)
    .sort((a, b) => b.score - a.score);
  // Compare results across the headline and subject searches before choosing.
  const results = await Promise.all(queries.map(query => Promise.all([
    tryProvider("Commons", () => commons(query)),
    tryProvider("Openverse", () => openverse(query))
  ])));
  const ranked = rank(results.flat(2));
  if (ranked.length) return ranked[0];
  if (cached) return cached;
  for (const q of queries) {
    const fallback = rank(await tryProvider("Wikipedia", () => wikipediaImages(q)));
    if (fallback.length) return fallback[0];
  }
  return null;
}
