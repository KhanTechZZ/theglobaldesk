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

async function reserveDailyAttempt(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS automated_news_attempts (
    id TEXT PRIMARY KEY, dhaka_date TEXT NOT NULL, created_at TEXT NOT NULL
  )`).run();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM automated_news_attempts WHERE dhaka_date = ?").bind(today).first();
  if (Number(count?.count || 0) >= 12) return { canPublish: false, dailyCount: Number(count?.count || 0), limit: 12 };
  await env.DB.prepare("INSERT INTO automated_news_attempts (id, dhaka_date, created_at) VALUES (?, ?, ?)")
    .bind(crypto.randomUUID(), today, new Date().toISOString()).run();
  return { canPublish: true, dailyCount: Number(count?.count || 0) + 1, limit: 12 };
}

export async function onRequestGet({ request, env }) {
  const expected = String(env.AUTO_PUBLISH_TOKEN || "");
  const supplied = String(request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!equalSecret(supplied, expected)) return json({ error: "Unauthorized" }, 401);
  if (!env.DB) return json({ error: "Publishing service is not configured" }, 503);
  try {
    const quota = await reserveDailyAttempt(env);
    return json(quota);
  } catch {
    return json({ error: "Could not check the daily publishing limit" }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  const expected = String(env.AUTO_PUBLISH_TOKEN || "");
  const supplied = String(request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!equalSecret(supplied, expected)) return json({ error: "Unauthorized" }, 401);
  if (!env.DB || !env.GITHUB_TOKEN) return json({ error: "Publishing service is not configured" }, 503);
  if (Number(request.headers.get("Content-Length") || 0) > 50000) return json({ error: "Request is too large" }, 413);

  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS automated_news_sources (
      path TEXT PRIMARY KEY, title TEXT NOT NULL, source_name TEXT NOT NULL, source_url TEXT NOT NULL,
      image_source_url TEXT NOT NULL, image_license TEXT NOT NULL, published_at TEXT NOT NULL
    )`).run();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const daily = await env.DB.prepare("SELECT COUNT(*) AS count FROM automated_news_sources WHERE date(published_at, '+6 hours') = ?").bind(today).first();
    if (Number(daily?.count || 0) >= 12) return json({ error: "Daily automated news limit reached", limitReached: true }, 429);

    const input = await request.json();
    const title = safeText(input.title, 180);
    const seoTitle = safeText(input.seoTitle, 80);
    const description = safeText(input.description, 360);
    const seoDescription = safeText(input.seoDescription, 180);
    const category = safeText(input.category, 40);
    const body = String(input.body || "").trim();
    const image = httpsUrl(input.image);
    const imageAlt = safeText(input.imageAlt || title, 180);
    const imageCaption = safeText(input.imageCaption, 500);
    const sourceName = safeText(input.sourceName, 100);
    const sourceUrl = httpsUrl(input.sourceUrl);
    const imageSourceUrl = httpsUrl(input.imageSourceUrl);
    const imageLicense = safeText(input.imageLicense, 80);
    const wordCount = body.replace(/<[^>]*>/g, " ").trim().split(/\s+/).filter(Boolean).length;
    if (!title || !seoTitle || !description || !seoDescription || !CATEGORIES.has(category) || !image ||
        !imageAlt || !imageCaption || !sourceName || !sourceUrl || !imageSourceUrl || !imageLicense ||
        wordCount < 140 || wordCount > 500 || body.length > 30000) {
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
      `description: ${JSON.stringify(description)}`, `seoTitle: ${JSON.stringify(seoTitle)}`,
      `seoDescription: ${JSON.stringify(seoDescription)}`, `image: ${JSON.stringify(image)}`,
      `imageAlt: ${JSON.stringify(imageAlt)}`, `imageCaption: ${JSON.stringify(imageCaption)}`,
      `author: "The Global Desk"`, `createdBy: "automation"`, "published: true", `justInAt: ${JSON.stringify(publishedAt)}`, "justIn: true",
      "automation: true", "layout: article.njk"
    ].join("\n");
    const content = `---\n${metadata}\n---\n\n${body}\n`;

    await env.DB.prepare(`INSERT INTO automated_news_sources
      (path,title,source_name,source_url,image_source_url,image_license,published_at) VALUES (?,?,?,?,?,?,?)`)
      .bind(path, title, sourceName, sourceUrl, imageSourceUrl, imageLicense, publishedAt).run();
    const response = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${encodedPath}`, {
      method: "PUT", headers: { ...githubHeaders(env), "Content-Type": "application/json" },
      body: JSON.stringify({ message: `Auto publish: ${title.slice(0, 140)}`, content: toBase64(content), branch: BRANCH })
    });
    if (!response.ok) {
      await env.DB.prepare("DELETE FROM automated_news_sources WHERE path = ?").bind(path).run();
      return json({ error: "GitHub could not publish the generated story" }, 502);
    }
    return json({ ok: true, path, publishedAt });
  } catch {
    return json({ error: "The automated story could not be published" }, 500);
  }
}
