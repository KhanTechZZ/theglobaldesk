import { DAILY_STORY_LIMIT, DAILY_AI_ATTEMPT_LIMIT, ATTEMPT_COOLDOWN_MINUTES, attemptKey, dueCountSql, todayCountSql, recentPublishSql, currentSlotPublishSql } from "../../shared/news-schedule.mjs";
import { imageLibrary, imageKey } from "../../shared/news-image-library.mjs";
import { validSource, editorialIssue, cleanNewsBody } from "../../shared/news-editorial.mjs";
import { AUTOMATIC_PUBLISHING_ENABLED } from "../../shared/news-automation-state.mjs";

const OWNER = "KhanTechZZ";
const REPO = "theglobaldesk";
const BRANCH = "main";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
  });
}

function equalSecret(left, right) {
  const a = new TextEncoder().encode(String(left || ""));
  const b = new TextEncoder().encode(String(right || ""));
  if (!a.length || a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
}

function safeText(value, maxLength) {
  return String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, maxLength);
}

function httpsUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : "";
  } catch { return ""; }
}

function slugify(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 72);
}

function toBase64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function githubHeaders(env) {
  return {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "The-Global-Desk-News-Automation"
  };
}

const CATEGORIES = new Set([
  "World", "Asia", "Europe", "Middle East", "Africa", "Americas", "Asia-Pacific",
  "United Nations", "Global Conflicts", "Environment", "Global Health", "Diplomacy",
  "Economy", "Politics", "Tech and AI", "Research", "Explainer"
]);
const EXPLORE_TOPICS = new Set(["economy", "politics", "innovation", "earth", "research", "sports", "global-health", "education", "food"]);

async function ensureNewsTable(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS automated_news_sources (
    path TEXT PRIMARY KEY, title TEXT NOT NULL, source_name TEXT NOT NULL, source_url TEXT NOT NULL,
    image_source_url TEXT NOT NULL, image_license TEXT NOT NULL, published_at TEXT NOT NULL
  )`).run();
}

async function ensureNewsQueueTable(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS automated_news_queue (
    source_url TEXT PRIMARY KEY, title TEXT NOT NULL, source_name TEXT NOT NULL, summary TEXT NOT NULL,
    published_at TEXT NOT NULL, queued_at TEXT NOT NULL, last_attempt_at TEXT, attempts INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending'
  )`).run();
}

async function enqueueNews(env, input) {
  await ensureNewsQueueTable(env);
  const items = Array.isArray(input.items) ? input.items.slice(0, 40) : [];
  const queuedAt = new Date().toISOString();
  const statements = [];
  for (const item of items) {
    const title = safeText(item?.title, 180);
    const sourceName = safeText(item?.source, 100);
    const sourceUrl = httpsUrl(item?.url);
    const summary = String(item?.summary || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 1800);
    const publishedAt = new Date(item?.publishedAt || 0);
    if (!title || !sourceName || !sourceUrl || !summary || !Number.isFinite(publishedAt.getTime()) || publishedAt.getTime() > Date.now() + 10 * 60 * 1000 || Date.now() - publishedAt.getTime() > 48 * 60 * 60 * 1000) continue;
    statements.push(env.DB.prepare(`INSERT OR IGNORE INTO automated_news_queue
      (source_url,title,source_name,summary,published_at,queued_at) VALUES (?,?,?,?,?,?)`)
      .bind(sourceUrl, title, sourceName, summary, publishedAt.toISOString(), queuedAt));
  }
  if (statements.length) await env.DB.batch(statements);
  return { received: items.length, queued: statements.length };
}

async function getQueuedNews(env) {
  await ensureNewsTable(env);
  await ensureNewsQueueTable(env);
  await env.DB.prepare("UPDATE automated_news_queue SET status = 'expired' WHERE status = 'pending' AND datetime(published_at) < datetime('now', '-48 hours')").run();
  await env.DB.prepare("DELETE FROM automated_news_queue WHERE status IN ('published','expired') AND datetime(queued_at) < datetime('now', '-30 days')").run();
  // Keep matching library stories visible even when a busy feed adds more than
  // sixty new items between attempts. Search terms come from the local library.
  const libraryMatch = imageLibrary.flatMap(image => [image.subject, ...(image.aliases || [])])
    .map(subject => subject.toLowerCase().match(/[a-z0-9]{3,}/g) || [])
    .filter(words => words.length)
    .map(words => "(" + words.map(word => `instr(lower(q.title), '${word.slice(0, 5)}') > 0`).join(" AND ") + ")")
    .join(" OR ");
  const result = await env.DB.prepare(`SELECT q.title, q.source_name AS source, q.source_url AS url,
      q.summary, q.published_at AS publishedAt, q.attempts
    FROM automated_news_queue q
    WHERE q.status = 'pending'
      AND NOT EXISTS (SELECT 1 FROM automated_news_sources s WHERE s.source_url = q.source_url)
    ORDER BY q.attempts ASC, COALESCE(q.last_attempt_at, '1970-01-01T00:00:00.000Z') ASC,
      CASE WHEN ${libraryMatch || "0"} THEN 0 ELSE 1 END, q.published_at DESC
    LIMIT 60`).all();
  return result.results || [];
}

async function markQueueAttempt(env, sourceUrl) {
  await ensureNewsQueueTable(env);
  await env.DB.prepare("UPDATE automated_news_queue SET last_attempt_at = ?, attempts = attempts + 1 WHERE source_url = ? AND status = 'pending'")
    .bind(new Date().toISOString(), sourceUrl).run();
}

async function reserveAiSlot(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS automated_news_ai_slots (
    hour_key TEXT PRIMARY KEY, claim_id TEXT NOT NULL, claimed_at TEXT NOT NULL
  )`).run();
  await env.DB.prepare("DELETE FROM automated_news_ai_slots WHERE claimed_at < datetime('now', '-30 days')").run();
  const hourKey = attemptKey();
  const claimId = crypto.randomUUID();
  // Claim at most one attempt per half hour, including overdue stories.
  await env.DB.prepare(`INSERT OR IGNORE INTO automated_news_ai_slots (hour_key,claim_id,claimed_at)
    SELECT ?, ?, ?
    WHERE (SELECT COUNT(*) FROM automated_news_ai_slots WHERE date(claimed_at, '+6 hours') = date('now', '+6 hours')) < ?
      AND ${todayCountSql} < (${dueCountSql}) AND NOT ${recentPublishSql} AND NOT ${currentSlotPublishSql}
      AND NOT EXISTS (SELECT 1 FROM automated_news_ai_slots WHERE julianday(claimed_at) > julianday('now', '-${ATTEMPT_COOLDOWN_MINUTES} minutes'))`)
    .bind(hourKey, claimId, new Date().toISOString(), DAILY_AI_ATTEMPT_LIMIT).run();
  const claim = await env.DB.prepare("SELECT claim_id FROM automated_news_ai_slots WHERE claim_id = ? LIMIT 1").bind(claimId).first();
  return { canAttempt: claim?.claim_id === claimId };
}

async function getPublishedToday(env) {
  await ensureNewsTable(env);
  const dateParts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map(part => [part.type, part.value]));
  const today = [dateParts.year, dateParts.month, dateParts.day].join("-");
  const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM automated_news_sources WHERE date(published_at, '+6 hours') = ?").bind(today).first();
  const last = await env.DB.prepare("SELECT MAX(published_at) AS published_at FROM automated_news_sources WHERE date(published_at, '+6 hours') = ?").bind(today).first();
  const progress = await env.DB.prepare(`SELECT (${dueCountSql}) AS due, ${recentPublishSql} AS recent, ${currentSlotPublishSql} AS slotFilled`).first();
  const dailyCount = Number(count?.count || 0);
  const dueCount = Number(progress?.due || 0);
  const recentCount = Number(progress?.recent || 0);
  const slotMs = 2 * 60 * 60 * 1000;
  const slotStart = Math.floor(Date.now() / slotMs) * slotMs;
  const nextDue = dailyCount >= DAILY_STORY_LIMIT ? null : slotStart + (progress?.slotFilled ? slotMs : 0);
  const overdueMinutes = nextDue === null || progress?.slotFilled ? 0 : Math.max(0, Math.floor((Date.now() - nextDue) / 60000));
  return { dailyCount, dueCount, hourlyCount: recentCount, limit: DAILY_STORY_LIMIT,
    lastPublishedAt: last?.published_at || null, nextDueAt: nextDue === null ? null : new Date(nextDue).toISOString(),
    overdueMinutes, canPublish: AUTOMATIC_PUBLISHING_ENABLED && dailyCount < dueCount && !recentCount && !progress?.slotFilled };
}

export async function onRequestGet({ request, env }) {
  const expected = String(env.AUTO_PUBLISH_TOKEN || "");
  const supplied = String(request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!equalSecret(supplied, expected)) return json({ error: "Unauthorized" }, 401);
  if (!env.DB) return json({ error: "Publishing service is not configured" }, 503);
  try {
    const url = new URL(request.url);
    if (url.searchParams.get("queue") === "1") {
      const items = await getQueuedNews(env);
      const recent = await env.DB.prepare("SELECT title, image_source_url, published_at FROM automated_news_sources WHERE julianday(published_at) > julianday('now', '-7 days')").all();
      return json({ items, recent: recent.results || [] });
    }
    return json(await getPublishedToday(env));
  } catch {
    return json({ error: "Could not check the daily publishing limit" }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  const expected = String(env.AUTO_PUBLISH_TOKEN || "");
  const supplied = String(request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!equalSecret(supplied, expected)) return json({ error: "Unauthorized" }, 401);
  if (!AUTOMATIC_PUBLISHING_ENABLED) return json({ error: "Automatic publishing is paused" }, 503);
  if (!env.DB || !env.GITHUB_TOKEN) return json({ error: "Publishing service is not configured" }, 503);
  if (Number(request.headers.get("Content-Length") || 0) > 50000) return json({ error: "Request is too large" }, 413);

  try {
    const input = await request.json();
    if (input?.action === "enqueue") return json(await enqueueNews(env, input));
    if (input?.action === "attempt") {
      const sourceUrl = httpsUrl(input.sourceUrl);
      if (!sourceUrl) return json({ error: "A valid source URL is required" }, 400);
      await markQueueAttempt(env, sourceUrl);
      return json({ ok: true });
    }
    if (input?.action === "reserve-ai") return json(await reserveAiSlot(env));

    const quota = await getPublishedToday(env);
    if (!quota.canPublish) return json({ error: quota.dailyCount >= quota.limit ? "Daily automated news limit reached" : "No story is due yet or a story was published recently", limitReached: quota.dailyCount >= quota.limit }, 429);

    const title = safeText(input.title, 180);
    const seoTitle = safeText(input.seoTitle, 80);
    const description = safeText(input.description, 360);
    const seoDescription = safeText(input.seoDescription, 180);
    const category = safeText(input.category, 40);
    const exploreTopics = Array.isArray(input.exploreTopics)
      ? [...new Set(input.exploreTopics.filter(topic => EXPLORE_TOPICS.has(topic)))].slice(0, 2) : [];
    const body = cleanNewsBody(input.body);
    const image = httpsUrl(input.image);
    const imageAlt = safeText(input.imageAlt || title, 180);
    const imageCaption = safeText(input.imageCaption, 500);
    const sourceName = safeText(input.sourceName, 100);
    const sourceUrl = httpsUrl(input.sourceUrl);
    const sourcePublishedAt = safeText(input.sourcePublishedAt, 40);
    const rawImageSourceUrl = httpsUrl(input.imageSourceUrl);
    const imageSourceUrl = rawImageSourceUrl ? imageKey(rawImageSourceUrl) : "";
    const imageLicense = safeText(input.imageLicense, 80);
    const licenseMatch = imageLicense.match(/^CC (BY(?:-SA)?) ([1-4]\.\d)$/i);
    const imageLicenseUrl = licenseMatch ? "https://creativecommons.org/licenses/" + licenseMatch[1].toLowerCase() + "/" + licenseMatch[2] + "/"
      : imageLicense === "CC0" ? "https://creativecommons.org/publicdomain/zero/1.0/" : "";
    const wordCount = body.replace(/<[^>]*>/g, " ").trim().split(/\s+/).filter(Boolean).length;
    const issue = editorialIssue({ title, seoTitle, description, seoDescription, body });
    if (issue) return json({ error: issue }, 400);
    if (!validSource(sourceName, sourceUrl, sourcePublishedAt) || !title || !seoTitle || !description || !seoDescription || !CATEGORIES.has(category) || !image ||
        !imageAlt || !imageCaption || !sourceName || !sourceUrl || !imageSourceUrl || !imageLicense ||
        wordCount < 15 || wordCount > 500 || body.length > 30000) {
      return json({ error: "The generated story is missing required editorial fields" }, 400);
    }

    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const publishedAt = new Date().toISOString();
    const slug = slugify(title);
    if (!slug) return json({ error: "The generated title cannot form a URL" }, 400);
    const path = `news/${date}-${slug}.md`;
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");

    const duplicateSource = await env.DB.prepare("SELECT path FROM automated_news_sources WHERE source_url = ? LIMIT 1").bind(sourceUrl).first();
    if (duplicateSource) return json({ ok: true, duplicate: true, path: duplicateSource.path });

    const existing = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${encodedPath}?ref=${BRANCH}`, { headers: githubHeaders(env) });
    if (existing.ok) return json({ ok: true, duplicate: true, path });
    if (existing.status !== 404) return json({ error: "Could not check the article URL" }, 502);

    const metadata = [
      `title: ${JSON.stringify(title)}`, `date: ${date}`, `publishedAt: ${JSON.stringify(publishedAt)}`,
      `dateModified: ${JSON.stringify(publishedAt)}`, `category: ${JSON.stringify(category)}`,
      `exploreTopics: ${JSON.stringify(exploreTopics)}`,
      `sourceName: ${JSON.stringify(sourceName)}`, `sourceUrl: ${JSON.stringify(sourceUrl)}`, `sourcePublishedAt: ${JSON.stringify(sourcePublishedAt)}`,
      `description: ${JSON.stringify(description)}`, `seoTitle: ${JSON.stringify(seoTitle)}`,
      `seoDescription: ${JSON.stringify(seoDescription)}`, `image: ${JSON.stringify(image)}`,
      `imageAlt: ${JSON.stringify(imageAlt)}`, `imageCaption: ${JSON.stringify(imageCaption)}`,
      `imageSourceUrl: ${JSON.stringify(imageSourceUrl)}`, `imageLicenseUrl: ${JSON.stringify(imageLicenseUrl)}`,
      `author: "The Global Desk"`, `createdBy: "automation"`, "published: true", `justInAt: ${JSON.stringify(publishedAt)}`, "justIn: true",
      "automation: true", "layout: article.njk"
    ].join("\n");
    const content = `---\n${metadata}\n---\n\n${body}\n`;

    const recentImage = await env.DB.prepare("SELECT 1 AS found FROM automated_news_sources WHERE image_source_url = ? AND julianday(published_at) > julianday('now', '-7 days') LIMIT 1")
      .bind(imageSourceUrl).first();
    if (recentImage) return json({ error: "This image was used recently" }, 409);
    const reservation = await env.DB.prepare(`INSERT OR IGNORE INTO automated_news_sources
      (path,title,source_name,source_url,image_source_url,image_license,published_at)
      SELECT ?,?,?,?,?,?,? WHERE
        ${todayCountSql} < (${dueCountSql}) AND NOT ${recentPublishSql} AND NOT ${currentSlotPublishSql}
        AND NOT EXISTS (SELECT 1 FROM automated_news_sources WHERE image_source_url = ? AND julianday(published_at) > julianday('now', '-7 days'))`)
      .bind(path, title, sourceName, sourceUrl, imageSourceUrl, imageLicense, publishedAt, imageSourceUrl).run();
    if (!reservation.meta?.changes) return json({ error: "This publishing slot is already filled" }, 429);
    const articleUrl = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${encodedPath}`;
    let response;
    try {
      response = await fetch(articleUrl, {
        method: "PUT", headers: { ...githubHeaders(env), "Content-Type": "application/json" },
        body: JSON.stringify({ message: `Auto publish: ${title.slice(0, 140)}`, content: toBase64(content), branch: BRANCH }),
        signal: AbortSignal.timeout(20000)
      });
    } catch { /* Check whether the write completed before releasing the slot. */ }
    if (!response?.ok) {
      let confirmed;
      try {
        confirmed = await fetch(`${articleUrl}?ref=${BRANCH}`, {
          headers: githubHeaders(env), signal: AbortSignal.timeout(10000)
        });
      } catch { /* Keep the reservation when the result is uncertain. */ }
      if (!confirmed?.ok) {
        if (confirmed?.status === 404) {
          await env.DB.prepare("DELETE FROM automated_news_sources WHERE path = ?").bind(path).run();
        }
        return json({ error: "GitHub could not confirm publication" }, 502);
      }
    }
    try { await env.DB.prepare("UPDATE automated_news_queue SET status = 'published' WHERE source_url = ?").bind(sourceUrl).run(); } catch {}
    return json({ ok: true, path, publishedAt });
  } catch {
    return json({ error: "The automated story could not be published" }, 500);
  }
}
