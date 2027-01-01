import { findCachedImage, findLicensedImage, sharesNamedSubject } from "./news-image-search.mjs";
import { validSource, hasOnlySourcedNumbers, relatedHeadline, editorialIssue, cleanNewsBody } from "../shared/news-editorial.mjs";
import { imageKey } from "../shared/news-image-library.mjs";
import { fetchSourceText } from "./news-source-text.mjs";
import { AUTOMATIC_PUBLISHING_ENABLED } from "../shared/news-automation-state.mjs";

const MODEL = "@cf/zai-org/glm-4.7-flash";
const MAX_AGE_MS = 48 * 60 * 60 * 1000;
const FEEDS = [
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/business/rss.xml" },
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/technology/rss.xml" },
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/health/rss.xml" },
  { name: "BBC News", url: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml" },
  { name: "BBC News", url: "https://feeds.bbci.co.uk/sport/rss.xml" },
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

async function imageAvailable(image) {
  if (image.fileUrl.startsWith("/images/")) return true;
  try {
    const response = await fetch(image.fileUrl, { method: "HEAD", signal: AbortSignal.timeout(10000) });
    return response.ok && /^image\/(?:jpeg|png|webp)/i.test(response.headers.get("content-type") || "");
  } catch { return false; }
}

async function writeStory(item, sourceText, accountId, token, ai, feedback = "") {
  const request = {
    messages: [
      { role: "system", content: "You are The Global Desk newsroom editor. Write a clear, factual, original English report using only the supplied public article facts. Do not invent names, numbers, quotations, causes, background facts, or outcomes. Do not reproduce distinctive source wording. Do not include publisher names, source links or a Sources section. Preserve attribution to officials and organizations and qualify unverified claims. Headlines should be descriptive without clickbait. Use a calm, professional newsroom voice. Return only valid JSON." },
      { role: "system", content: "Also include an exploreTopics array in the JSON. Use at most two of these labels only when the topic is central to the supplied story: economy, politics, innovation, earth, research, sports, global-health, education, food. Otherwise return an empty array. Do not infer unsupported topics." },
      { role: "system", content: "Write a substantive 150–350 word report in 3–6 paragraphs using only facts in the supplied source text. Aim for 180–260 words. Use a descriptive 45–110 character headline, 50–80 character SEO title, 100–180 character description and 140–170 character SEO description. Include the main subject and development naturally in the SEO title. Write a distinct, informative meta description. Do not pad or repeat facts. Return JSON. Do not include a source link or a Sources section." },
      { role: "user", content: `Return JSON with title, seoTitle, description, seoDescription, body, category and exploreTopics. Write a clear, descriptive headline and a useful search description. Write 3–5 original paragraphs, 180–260 words where the supplied facts support it. Never invent context or repeat facts. Category must be one of World, Asia, Europe, Middle East, Africa, Americas, Asia-Pacific, United Nations, Global Conflicts, Environment, Global Health, Diplomacy, Economy, Politics, Tech and AI, Research, Explainer. Do not add a byline or Sources heading.\n\nPublisher: ${item.source}\nHeadline: ${item.title}\nPublished: ${new Date(item.publishedAt).toISOString()}\nRSS summary: ${item.summary}\nPublic article facts: ${sourceText}${feedback ? "\\nPrevious attempt issue: " + feedback : ""}` }
    ],
    max_tokens: 2600,
    chat_template_kwargs: { enable_thinking: false },
    temperature: 0.2
  };
  let result;
  if (ai) {
    const output = await ai.run(MODEL, request);
    result = { result: output };
  } else {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(request), signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) throw new Error(`Workers AI returned ${response.status}`);
    result = await response.json();
  }
  const choice = result.result?.choices?.[0];
  const choiceContent = choice?.message?.content ?? choice?.text ?? "";
  const responseText = (typeof result.result === "string" ? result.result : undefined) ?? result.result?.response ?? result.result?.output_text ?? result.result?.output ?? choiceContent;
  if (!String(responseText).trim()) {
    throw new Error(`Workers AI returned no text (success=${result.success}; result keys=${Object.keys(result.result || {}).join(",")}; errors=${JSON.stringify(result.errors || [])})`);
  }
  const article = JSON.parse(stripFence(responseText));
  article.category = categoryFor(item.title, item.summary, article.category);
  article.body = cleanNewsBody(article.body);
  if (!relatedHeadline(article.title, item.title)) {
    throw new Error("The generated headline does not match the source headline closely enough");
  }
  if (!hasOnlySourcedNumbers([article.title, article.description, article.seoTitle, article.seoDescription, article.body].join(" "), item.title + " " + item.summary + " " + sourceText)) {
    throw new Error("The generated story contains a numeric figure absent from its source");
  }
  const issue = editorialIssue(article);
  if (issue) throw new Error(issue);
  return article;
}

export async function runNews({ accountId, cloudflareToken, publishToken, ai, maxImageCandidates = 24 }) {
  if (!AUTOMATIC_PUBLISHING_ENABLED) return { status: "paused" };
  if ((!ai && (!accountId || !cloudflareToken)) || !publishToken) throw new Error("Newsroom publishing settings are incomplete.");

  // Refresh the persistent candidate queue even between publishing slots.
  const quotaResponse = await fetch("https://thegdesk.com/api/auto-publish?quota=1", {
    headers: { Authorization: `Bearer ${publishToken}` }, signal: AbortSignal.timeout(15000)
  });
  if (!quotaResponse.ok) throw new Error(`Could not check today's publishing allowance (${quotaResponse.status})`);
  const quota = await quotaResponse.json();
  const feedResults = await Promise.allSettled(FEEDS.map(fetchFeed));
  feedResults.forEach((result, index) => {
    if (result.status === "fulfilled") console.log(`${FEEDS[index].name}: ${result.value.length} fresh RSS items parsed`);
    else console.warn(`${FEEDS[index].name} feed check failed: ${result.reason?.message || "unknown error"}`);
  });
  const candidates = feedResults.flatMap(result => result.status === "fulfilled" ? result.value : []).sort((a, b) => b.publishedAt - a.publishedAt);
  console.log(`Fresh RSS candidates before deduplication: ${candidates.length}`);
  const unique = [];
  for (const item of candidates) {
    if (!validSource(item.source, item.url, item.publishedAt)) continue;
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

  if (!quota.canPublish) {
    console.log(quota.dailyCount >= quota.limit ? "The daily publishing limit has been reached." : "This slot is filled or the next attempt is not due.");
    return { status: quota.dailyCount >= quota.limit ? "daily-limit" : "slot-limit" };
  }

  const queueResponse = await fetch("https://thegdesk.com/api/auto-publish?queue=1", {
    headers: { Authorization: `Bearer ${publishToken}` }, signal: AbortSignal.timeout(15000)
  });
  if (!queueResponse.ok) throw new Error(`Could not read the newsroom queue (${queueResponse.status})`);
  const queue = await queueResponse.json();
  const pending = Array.isArray(queue.items) ? queue.items : [];
  if (!pending.length) {
    if (feedResults.every(r => r.status === "rejected")) throw new Error("All news feeds are unavailable");
    return { status: "no-pending-stories" };
  }

  // Reserve the whole attempt, including image searches, so another scheduler
  // cannot retry a failed slot until thirty minutes have passed.
  const aiSlotResponse = await fetch("https://thegdesk.com/api/auto-publish", {
    method: "POST", headers: { Authorization: `Bearer ${publishToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ action: "reserve-ai" }), signal: AbortSignal.timeout(10000)
  });
  if (!aiSlotResponse.ok) throw new Error(`Could not reserve this slot's attempt (${aiSlotResponse.status})`);
  const aiSlot = await aiSlotResponse.json();
  if (!aiSlot.canAttempt) { console.log("The next attempt is not available yet."); return { status: "retry-deferred" }; }

  const recent = Array.isArray(queue.recent) ? queue.recent : [];
  const usedImages = new Set(recent.map(row => imageKey(row.image_source_url)).filter(Boolean));
  const recentTitles = recent.filter(row => Date.now() - Date.parse(row.published_at) < 48 * 3600000).map(row => row.title);
  const candidatesToTry = pending
    .filter(item => !recentTitles.some(title => {
      const overlap = similarity(title, item.title);
      return overlap >= 0.72 || (overlap >= 0.4 && sharesNamedSubject(title, item.title));
    }))
    .sort((a, b) => {
      const aCached = !!findCachedImage(a.title, usedImages), bCached = !!findCachedImage(b.title, usedImages);
      return Number(a.attempts || 0) - Number(b.attempts || 0) ||
        Number(bCached) - Number(aCached) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
    })
    .slice(0, maxImageCandidates);
  let generated = 0, onlineSearches = 0;
  const skipped = { source: 0, photo: 0, draft: 0 };
  for (const item of candidatesToTry) {
    const attemptResponse = await fetch("https://thegdesk.com/api/auto-publish", {
      method: "POST", headers: { Authorization: `Bearer ${publishToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "attempt", sourceUrl: item.url }), signal: AbortSignal.timeout(10000)
    });
    if (!attemptResponse.ok) throw new Error(`Could not record the story attempt (${attemptResponse.status})`);
    const sourceText = await fetchSourceText(item);
    if (!sourceText) { skipped.source++; console.log("Not enough publicly available source detail:", item.title); continue; }
    const cachedImage = findCachedImage(item.title, usedImages);
    let image = cachedImage;
    if (onlineSearches < 5) {
      onlineSearches++;
      image = await findLicensedImage(item.title, usedImages);
    }
    let available = image && await imageAvailable(image);
    if (!available && cachedImage) { image = cachedImage; available = true; }
    if (!available) {
      skipped.photo++;
      console.log("No unused matching licensed photo:", item.title);
      continue;
    }
    let article, feedback = "";
    for (let attempt = 0; attempt < 2 && generated < 4; attempt++) {
      generated++;
      try { article = await writeStory(item, sourceText, accountId, cloudflareToken, ai, feedback); break; }
      catch (error) { feedback = error.message; console.warn("Editorial draft rejected:", feedback); }
    }
    if (!article) {
      skipped.draft++;
      if (generated >= 4) break;
      continue;
    }
      const imageCaption = `${image.title.slice(0, 90)} · ${image.artist} / ${image.provider} · ${image.license}.`;
    const payload = { ...article, image: new URL(image.fileUrl, "https://thegdesk.com").href, imageAlt: image.title || article.title, imageCaption, sourceName: item.source, sourceUrl: item.url, sourcePublishedAt: new Date(item.publishedAt).toISOString(), imageSourceUrl: image.pageUrl, imageLicense: image.license };
    const publishResponse = await fetch("https://thegdesk.com/api/auto-publish", {
      method: "POST", headers: { Authorization: `Bearer ${publishToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(30000)
    });
    if (!publishResponse.ok) {
      const detail = await publishResponse.json().catch(() => ({}));
      if (publishResponse.status === 409) { console.log("Photo already used; trying another story."); continue; }
      throw new Error(`The Global Desk publish endpoint returned ${publishResponse.status}: ${detail.error || "no detail"}`);
    }
    const result = await publishResponse.json();
    if (result.ok && !result.duplicate) { console.log(`Published one story to ${result.path}`); return { status: "published" }; }
  }
  console.log("Candidates skipped:", JSON.stringify(skipped));
  return { status: "waiting-for-quality", skipped };
}
