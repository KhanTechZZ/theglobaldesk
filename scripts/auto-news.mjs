import fs from "node:fs/promises";
import path from "node:path";

const MODEL = "@cf/zai-org/glm-4.7-flash";
const MAX_AGE_MS = 36 * 60 * 60 * 1000;
const FEEDS = [
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  { name: "Deutsche Welle", url: "https://rss.dw.com/xml/rss-en-world" },
  { name: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml" }
];
const stopWords = new Set("about after again against among and are around before being between both could during from have into more most news other over said says should some than that their there these they this through under were what when where which while with would your".split(" "));

function decodeXml(value) {
  return String(value || "").replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/i, "$1")
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&nbsp;/g, " ");
}

function plainText(value) {
  return decodeXml(value).replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim();
}

function field(xml, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`, "i"));
  return match ? plainText(match[1]) : "";
}

function parseFeed(xml, source) {
  const items = [...String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([, block]) => {
    const title = field(block, "title");
    const linkMatch = block.match(/<link(?:\s[^>]*)?>([\s\S]*?)<\/link\s*>/i);
    const link = linkMatch ? decodeXml(linkMatch[1]).trim() : "";
    const description = field(block, "description");
    const content = field(block, "content:encoded");
    const published = field(block, "pubDate") || field(block, "published") || field(block, "dc:date");
    const publishedAt = Date.parse(published);
    let url = "";
    try { const parsed = new URL(link); if (parsed.protocol === "https:") url = parsed.toString(); } catch {}
    const summary = content.length > description.length ? content : description;
    return { title, url, summary, publishedAt: Number.isFinite(publishedAt) ? publishedAt : 0, source: source.name };
  });
  return items.filter(item => item.title && item.url && item.summary && item.publishedAt && Date.now() - item.publishedAt <= MAX_AGE_MS);
}

async function fetchFeed(source) {
  const response = await fetch(source.url, {
    headers: { Accept: "application/rss+xml, application/xml, text/xml", "User-Agent": "TheGlobalDeskNewsroom/1.0 (+https://thegdesk.com/)" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`${source.name} feed returned ${response.status}`);
  return parseFeed(await response.text(), source);
}

function words(text) {
  return new Set(String(text || "").toLowerCase().match(/[a-z0-9]{3,}/g)?.filter(word => !stopWords.has(word)) || []);
}

function similarity(left, right) {
  const a = words(left), b = words(right);
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const word of a) if (b.has(word)) common++;
  return common / Math.min(a.size, b.size);
}

function categoryFor(title, body, suggested) {
  const allowed = new Set(["World", "Asia", "Europe", "Middle East", "Africa", "Americas", "Asia-Pacific", "United Nations", "Global Conflicts", "Environment", "Global Health", "Diplomacy", "Economy", "Politics", "Tech and AI", "Research", "Explainer"]);
  if (allowed.has(suggested)) return suggested;
  const text = `${title} ${body}`.toLowerCase();
  if (/climate|environment|emissions|flood|storm|earthquake|wildfire/.test(text)) return "Environment";
  if (/health|hospital|disease|virus|vaccine|who /.test(text)) return "Global Health";
  if (/united nations|security council/.test(text)) return "United Nations";
  if (/war|conflict|missile|airstrike|ceasefire|military|attack|gaza|ukraine/.test(text)) return "Global Conflicts";
  if (/election|president|parliament|prime minister|government|minister/.test(text)) return "Politics";
  if (/economy|inflation|trade|tariff|bank|market|finance|business/.test(text)) return "Economy";
  if (/technology|artificial intelligence|\bai\b|cyber|software/.test(text)) return "Tech and AI";
  return "World";
}

function stripFence(value) {
  return String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
}

async function writeStory(item, accountId, token) {
  const request = {
    messages: [
      { role: "system", content: "You are The Global Desk newsroom editor. Write a clear, factual, original English news brief. Use only information explicitly present in the supplied RSS item. Do not invent names, numbers, quotations, causes, background facts, or outcomes. If source detail is thin, write a shorter brief instead of filling gaps. Do not reproduce distinctive source wording. Do not include source links or a Sources section in the public story. When a claim is explicitly attributed in the source, preserve the attribution in prose using the publisher name. Headlines should be search-friendly and compelling without clickbait. Use The Global Desk's calm, professional newsroom voice. Return only valid JSON." },
      { role: "user", content: `Return JSON with title, seoTitle, description, seoDescription, body, category. Keep title accurate and under 100 characters; seoTitle under 80; description 10–20 words; seoDescription 130–170 characters. Write 2–4 reader-friendly paragraphs. Aim for 80–150 words when the supplied facts support it; a concise 30–70 word brief is acceptable when the source provides fewer details. Never pad a short item with generic context or repeat the same fact. Category must be one of World, Asia, Europe, Middle East, Africa, Americas, Asia-Pacific, United Nations, Global Conflicts, Environment, Global Health, Diplomacy, Economy, Politics, Tech and AI, Research, Explainer. Do not add a byline or Sources heading.\n\nPublisher: ${item.source}\nHeadline: ${item.title}\nPublished: ${new Date(item.publishedAt).toISOString()}\nRSS summary: ${item.summary.slice(0, 12000)}` }
    ],
    max_tokens: 1800,
    chat_template_kwargs: { enable_thinking: false },
    temperature: 0.2
  };
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(request), signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`Workers AI returned ${response.status}`);
  const result = await response.json();
  const choice = result.result?.choices?.[0];
  const choiceContent = choice?.message?.content ?? choice?.text ?? "";
  const responseText = result.result?.response ?? result.result?.output_text ?? result.result?.output ?? choiceContent;
  if (!String(responseText).trim()) {
    throw new Error(`Workers AI returned no text (success=${result.success}; result keys=${Object.keys(result.result || {}).join(",")}; errors=${JSON.stringify(result.errors || [])})`);
  }
  const article = JSON.parse(stripFence(responseText));
  article.category = categoryFor(item.title, item.summary, article.category);
  article.body = String(article.body || "").trim();
  const count = article.body.split(/\s+/).filter(Boolean).length;
  if (!article.title || !article.seoTitle || !article.description || !article.seoDescription || count < 30 || count > 500) throw new Error(`Workers AI returned an incomplete story (words=${count}; title=${!!article.title}; seoTitle=${!!article.seoTitle}; description=${!!article.description}; seoDescription=${!!article.seoDescription})`);
  return article;
}

function cleanMetadata(value) { return plainText(value).replace(/\s+/g, " ").trim(); }

function fmValue(frontmatter, name) {
  const match = frontmatter.match(new RegExp(`^${name}:\\s*(.+)$`, "m"));
  if (!match) return "";
  try { return JSON.parse(match[1]); } catch { return match[1].replace(/^['"]|['"]$/g, ""); }
}

async function findCreditedArchiveImage(query, category) {
  const entries = await fs.readdir("news", { withFileTypes: true });
  const archived = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const text = await fs.readFile(path.join("news", entry.name), "utf8");
    const frontmatter = text.match(/^---\s*\n([\s\S]*?)\n---/);
    if (!frontmatter) continue;
    const data = frontmatter[1];
    const title = fmValue(data, "title");
    const image = fmValue(data, "image");
    const imageAlt = fmValue(data, "imageAlt");
    const caption = fmValue(data, "imageCaption");
    const oldCategory = fmValue(data, "category");
    if (!title || !image || !caption || !image.startsWith("/images/")) continue;
    archived.push({ title, image, imageAlt, caption, category: oldCategory, date: fmValue(data, "date"), path: entry.name });
  }
  if (!archived.length) return null;
  archived.sort((a, b) => {
    const aMatch = similarity(query, `${a.title} ${a.imageAlt} ${a.caption}`);
    const bMatch = similarity(query, `${b.title} ${b.imageAlt} ${b.caption}`);
    return bMatch - aMatch || Number(b.category === category) - Number(a.category === category) || String(b.date).localeCompare(String(a.date));
  });
  const image = archived[0];
  if (similarity(query, `${image.title} ${image.imageAlt} ${image.caption}`) < 0.18) return null;
  return {
    title: image.title,
    imageAlt: image.imageAlt || image.caption,
    artist: image.caption,
    license: "Existing The Global Desk image credit retained",
    fileUrl: `https://thegdesk.com${image.image}`,
    pageUrl: `https://thegdesk.com${image.image}`,
    archived: true
  };
}

async function findLicensedImage(query, category) {
  const imageSearches = [query, `${query} news photo`, `${category} news photo`, "world news photo"];
  for (const search of imageSearches) {
    const url = new URL("https://commons.wikimedia.org/w/api.php");
    url.search = new URLSearchParams({ action: "query", generator: "search", gsrnamespace: "6", gsrsearch: search, gsrlimit: "8", prop: "imageinfo", iiprop: "url|extmetadata", iiurlwidth: "1400", format: "json", formatversion: "2" });
    try {
      const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "TheGlobalDeskNewsroom/1.0" }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) continue;
      const data = await response.json();
      const selected = (data.query?.pages || []).map(page => {
        const info = page.imageinfo?.[0];
        const meta = info?.extmetadata || {};
        const title = cleanMetadata(meta.ObjectName?.value || page.title.replace(/^File:/, "").replace(/\.[^.]+$/, "").replace(/_/g, " "));
        const license = cleanMetadata(meta.LicenseShortName?.value || "");
        const artist = cleanMetadata(meta.Artist?.value || meta.Credit?.value || "").slice(0, 90);
        const allowed = /^(CC0|Public domain|PD(?:\b|[- ])|CC BY(?:-SA)?\s*4(?:\.0)?\b)/i.test(license);
        const fileUrl = info?.thumburl || info?.url;
        const pageUrl = `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`;
        return { title, license, artist, fileUrl, pageUrl, overlap: similarity(`${query} ${category}`, title), allowed };
      }).filter(image => image.allowed && image.fileUrl && image.artist && image.overlap >= 0.12).sort((a, b) => b.overlap - a.overlap)[0];
      if (selected) return selected;
    } catch {}
  }
  return findCreditedArchiveImage(query, category);
}

async function main() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const cloudflareToken = process.env.CLOUDFLARE_API_TOKEN;
  const publishToken = process.env.AUTO_PUBLISH_TOKEN;
  if (!accountId || !cloudflareToken || !publishToken) throw new Error("Add CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and AUTO_PUBLISH_TOKEN to repository settings before enabling publishing.");

  const feedResults = await Promise.allSettled(FEEDS.map(fetchFeed));
  feedResults.forEach((result, index) => {
    if (result.status === "fulfilled") console.log(`${FEEDS[index].name}: ${result.value.length} fresh RSS items parsed`);
    else console.warn(`${FEEDS[index].name} feed check failed: ${result.reason?.message || "unknown error"}`);
  });
  const candidates = feedResults.flatMap(result => result.status === "fulfilled" ? result.value : []).sort((a, b) => b.publishedAt - a.publishedAt);
  console.log(`Fresh RSS candidates before deduplication: ${candidates.length}`);
  const unique = [];
  for (const item of candidates) {
    if (unique.some(existing => similarity(existing.title, item.title) >= 0.62)) continue;
    if (item.summary.split(/\s+/).filter(Boolean).length < 1) continue;
    unique.push(item);
  }

  if (!unique.length) { console.log("No fresh eligible stories were found."); return; }
  const quotaResponse = await fetch("https://thegdesk.com/api/auto-publish?quota=1", {
    headers: { Authorization: `Bearer ${publishToken}` }, signal: AbortSignal.timeout(15000)
  });
  if (!quotaResponse.ok) throw new Error(`Could not reserve today's publishing allowance (${quotaResponse.status})`);
  const quota = await quotaResponse.json();
  if (!quota.canPublish) { console.log("The daily limit of 12 published stories has been reached."); return; }

  for (const item of unique.slice(0, 3)) {
    try {
      const article = await writeStory(item, accountId, cloudflareToken);
      const image = await findLicensedImage(`${item.title} ${item.summary.slice(0, 400)} ${article.title}`, article.category);
      if (!image) throw new Error("No real photo with an existing credit was available; the story stays queued for the next hourly check");
      const imageCaption = image.archived
        ? `Photo: ${image.artist.slice(0, 340)} (credit retained from The Global Desk archive). ${image.pageUrl}`
        : image.pageUrl.includes("commons.wikimedia.org")
        ? `Photo: ${image.title.slice(0, 70)} / ${image.artist}; Wikimedia Commons, ${image.license}. ${image.pageUrl}`
        : `Photo: ${image.artist}; ${image.license}. ${image.pageUrl}`;
      const payload = { ...article, image: image.fileUrl, imageAlt: image.imageAlt || article.title, imageCaption, sourceName: item.source, sourceUrl: item.url, imageSourceUrl: image.pageUrl, imageLicense: image.license };
      const publishResponse = await fetch("https://thegdesk.com/api/auto-publish", {
        method: "POST", headers: { Authorization: `Bearer ${publishToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(30000)
      });
      if (!publishResponse.ok) throw new Error(`The Global Desk publish endpoint returned ${publishResponse.status}`);
      const result = await publishResponse.json();
      if (result.ok && !result.duplicate) { console.log(`Published one story to ${result.path}`); return; }
    } catch (error) { console.warn(`Skipped one candidate: ${error.message}`); }
  }
  console.log("No eligible new story was published in this run.");
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
