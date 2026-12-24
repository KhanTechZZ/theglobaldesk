const MODEL = "@cf/zai-org/glm-4.7-flash";
const MAX_AGE_MS = 48 * 60 * 60 * 1000;
const FEEDS = [
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  { name: "Deutsche Welle", url: "https://rss.dw.com/xml/rss-en-world" },
  { name: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml" }
];
const stopWords = new Set("about after again against among and are around before being between both could during from have into more most news other over said says should some than that their there these they this through under were what when where which while with would your".split(" "));
const imageStopWords = new Set("a an and are as at be become becomes been before being by can could did do does economically first for from had has have how in into is it its may might more new of on or over said says should split stay the their them then there these they this to under united was were what when where which while who why will with would".split(" "));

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
  if (!article.title || !article.seoTitle || !article.description || !article.seoDescription || count < 25 || count > 500) throw new Error(`Workers AI returned an incomplete story (words=${count}; title=${!!article.title}; seoTitle=${!!article.seoTitle}; description=${!!article.description}; seoDescription=${!!article.seoDescription})`);
  return article;
}

function cleanMetadata(value) { return plainText(value).replace(/\s+/g, " ").trim(); }

function imageCreditTitle(value) {
  return cleanMetadata(value).slice(0, 100);
}

function imageSearchTerms(value) {
  return [...words(value)].filter(word => !imageStopWords.has(word)).slice(0, 8).join(" ");
}

async function findLicensedImage(query, summary = "") {
  const titleTerms = imageSearchTerms(query) || query;
  const contextTerms = imageSearchTerms(summary).split(" ").slice(0, 2).join(" ");
  const imageSearches = [...new Set([titleTerms, contextTerms ? `${titleTerms} ${contextTerms}` : ""].filter(Boolean))];
  // Search only for the people, places and event named in the headline. Generic
  // category or world-news fallbacks can attach a misleading image to a story.
  const commonsSearches = imageSearches;
  for (const search of commonsSearches) {
    const url = new URL("https://commons.wikimedia.org/w/api.php");
    const relatedTerms = [...words(search)].join(" OR ");
    url.search = new URLSearchParams({ action: "query", generator: "search", gsrnamespace: "6", gsrsearch: relatedTerms, gsrlimit: "20", prop: "imageinfo", iiprop: "url|size|extmetadata", iiurlwidth: "1600", format: "json", formatversion: "2" });
    try {
      const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "TheGlobalDeskNewsroom/1.0" }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) { console.warn(`Commons image search returned HTTP ${response.status} for: ${search}`); continue; }
      const data = await response.json();
      console.log(`Commons image search returned ${data.query?.pages?.length || 0} candidates for: ${search}`);
      const selected = (data.query?.pages || []).map(page => {
        const info = page.imageinfo?.[0];
        const meta = info?.extmetadata || {};
        const title = cleanMetadata(meta.ObjectName?.value || page.title.replace(/^File:/, "").replace(/\.[^.]+$/, "").replace(/_/g, " "));
        const license = cleanMetadata(meta.LicenseShortName?.value || "");
        const artist = cleanMetadata(meta.Artist?.value || meta.Credit?.value || "").slice(0, 90);
        const allowed = /^(CC0|Public domain|PD(?:\b|[- ])|CC BY(?:-SA)?(?:\s*[1-4](?:\.\d)?)?\b)/i.test(license);
        const fileUrl = info?.thumburl || info?.url;
        const pageUrl = `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`;
        const ratio = info?.width && info?.height ? info.width / info.height : 0;
        const widescreen = info?.width >= 900 && info?.height >= 600 && ratio >= 1.25 && ratio <= 2.2;
        return { title, license, artist, provider: "Wikimedia Commons", fileUrl, pageUrl, overlap: similarity(search, title), allowed, widescreen };
      }).filter(image => image.allowed && image.widescreen && image.fileUrl && image.artist && image.overlap >= 0.35).sort((a, b) => b.overlap - a.overlap)[0];
      if (selected) return selected;
    } catch {}
  }
  return null;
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

  let saved = 0;
  for (let offset = 0; offset < unique.length; offset += 30) {
    const batch = unique.slice(offset, offset + 30).map(item => ({ ...item, summary: item.summary.slice(0, 1000) }));
    const enqueueResponse = await fetch("https://thegdesk.com/api/auto-publish", {
      method: "POST", headers: { Authorization: `Bearer ${publishToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "enqueue", items: batch }), signal: AbortSignal.timeout(20000)
    });
    if (!enqueueResponse.ok) throw new Error(`Could not save fresh stories to the newsroom queue (${enqueueResponse.status})`);
    const enqueueResult = await enqueueResponse.json();
    saved += Number(enqueueResult.queued || 0);
  }
  console.log(`Saved ${saved} fresh stories to the persistent newsroom queue.`);

  const queueResponse = await fetch("https://thegdesk.com/api/auto-publish?queue=1", {
    headers: { Authorization: `Bearer ${publishToken}` }, signal: AbortSignal.timeout(15000)
  });
  if (!queueResponse.ok) throw new Error(`Could not read the newsroom queue (${queueResponse.status})`);
  const queue = await queueResponse.json();
  const pending = Array.isArray(queue.items) ? queue.items : [];
  if (!pending.length) { console.log("No pending eligible stories are in the newsroom queue."); return; }

  const quotaResponse = await fetch("https://thegdesk.com/api/auto-publish?quota=1", {
    headers: { Authorization: `Bearer ${publishToken}` }, signal: AbortSignal.timeout(15000)
  });
  if (!quotaResponse.ok) throw new Error(`Could not reserve today's publishing allowance (${quotaResponse.status})`);
  const quota = await quotaResponse.json();
  if (!quota.canPublish) {
    console.log(quota.dailyCount >= quota.limit ? "The daily publishing limit has been reached." : "A story was already published this Dhaka hour.");
    return;
  }

  // Image-check queued stories before spending the single AI attempt. A missing
  // photo cannot remove a story from the persistent queue or block later items.
  let selected;
  for (const item of pending.slice(0, 8)) {
    const image = await findLicensedImage(item.title, item.summary);
    if (!image) {
      console.log(`No matching licensed landscape image for: ${item.title}; keeping it queued.`);
      const attemptResponse = await fetch("https://thegdesk.com/api/auto-publish", {
        method: "POST", headers: { Authorization: `Bearer ${publishToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "attempt", sourceUrl: item.url }), signal: AbortSignal.timeout(10000)
      });
      if (!attemptResponse.ok) throw new Error(`Could not record the image check (${attemptResponse.status})`);
      continue;
    }
    selected = { item, image };
    break;
  }
  if (!selected) { console.log("No matching licensed landscape image was found in this queue batch; items remain saved for the next check."); return; }

  try {
    const { item, image } = selected;
    const attemptResponse = await fetch("https://thegdesk.com/api/auto-publish", {
      method: "POST", headers: { Authorization: `Bearer ${publishToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "attempt", sourceUrl: item.url }), signal: AbortSignal.timeout(10000)
    });
    if (!attemptResponse.ok) throw new Error(`Could not record the story attempt (${attemptResponse.status})`);
    const aiSlotResponse = await fetch("https://thegdesk.com/api/auto-publish", {
      method: "POST", headers: { Authorization: `Bearer ${publishToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reserve-ai" }), signal: AbortSignal.timeout(10000)
    });
    if (!aiSlotResponse.ok) throw new Error(`Could not reserve this hour's AI attempt (${aiSlotResponse.status})`);
    const aiSlot = await aiSlotResponse.json();
    if (!aiSlot.canAttempt) { console.log("The AI attempt for this Dhaka hour is already reserved."); return; }
    const article = await writeStory(item, accountId, cloudflareToken);
      const imageCaption = `Photo: ${image.title.slice(0, 90)}; ${image.artist}; ${image.provider}, ${image.license}.`;
    const payload = { ...article, image: image.fileUrl, imageAlt: image.title || article.title, imageCaption, sourceName: item.source, sourceUrl: item.url, imageSourceUrl: image.pageUrl, imageLicense: image.license };
    const publishResponse = await fetch("https://thegdesk.com/api/auto-publish", {
      method: "POST", headers: { Authorization: `Bearer ${publishToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(30000)
    });
    if (!publishResponse.ok) {
      const detail = await publishResponse.json().catch(() => ({}));
      throw new Error(`The Global Desk publish endpoint returned ${publishResponse.status}: ${detail.error || "no detail"}`);
    }
    const result = await publishResponse.json();
    if (result.ok && !result.duplicate) { console.log(`Published one story to ${result.path}`); return; }
  } catch (error) { console.warn(`Skipped one candidate: ${error.message}`); }
  console.log("No eligible new story was published in this run.");
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
