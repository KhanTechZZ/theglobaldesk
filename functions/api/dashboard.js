import { getSessionUser, isAdmin, json, sameOrigin } from "../_utils/admin.js";

const OWNER = "KhanTechZZ";
const REPO = "theglobaldesk";
const BRANCH = "main";

const WORKSPACE = "md-zikrullahs-team-6054";
const LEGACY_COUNTER = "first-counter-6054";
const API_BASE = "https://api.counterapi.dev/v2";

function normalizeSlug(value) {
  return String(value || "")
    .split("/")
    .pop()
    .replace(/\.md$/i, "")
    .replace(/^\d{4}-\d{2}-\d{2}-/, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

async function readLegacyViews(env) {
  if (!env.COUNTERAPI_TOKEN) return 0;

  try {
    const response = await fetch(
      `${API_BASE}/${WORKSPACE}/${LEGACY_COUNTER}`,
      {
        headers: {
          Authorization: `Bearer ${env.COUNTERAPI_TOKEN}`,
          Accept: "application/json"
        }
      }
    );

    if (!response.ok) return 0;

    const result = await response.json();
    return Number(result.data?.up_count ?? result.up_count ?? 0) || 0;
  } catch {
    return 0;
  }
}

function getField(frontmatter, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = frontmatter.match(
    new RegExp("^\\s*" + escaped + "\\s*:\\s*(.*?)\\s*$", "mi")
  );

  return match ? match[1].replace(/^["']|["']$/g, "").trim() : "";
}

function setFrontmatterField(frontmatter, name, value) {
  const expression = new RegExp(`^[\\t ]*${name}\\s*:.*$`, "mi");
  return expression.test(frontmatter)
    ? frontmatter.replace(expression, `${name}: ${value}`)
    : `${frontmatter.trimEnd()}\n${name}: ${value}`;
}

const ARTICLE_CATEGORIES = new Set([
  "World", "Asia", "Europe", "Middle East", "Africa", "Americas", "Asia-Pacific", "Earth",
  "United Nations", "Global Conflicts", "Environment", "Global Health", "Diplomacy",
  "Economy", "Politics", "Tech and AI", "Research", "Featured Voices", "Explainer",
  "Editorial", "Perspectives", "Sports", "Digital Security", "Education", "Food"
]);

const ARTICLE_FORMATS = new Set(["", "why-it-matters", "1-minute"]);

function isArticlePath(value) {
  return typeof value === "string" &&
    /^news\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/.test(value) &&
    !value.includes("..") && value.length <= 180;
}

function toBase64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function safeImage(value) {
  const image = String(value || "").trim();
  if (!image) return "";
  if (image.startsWith("/") && !image.startsWith("//")) return image;
  try {
    return new URL(image).protocol === "https:" ? image : null;
  } catch {
    return null;
  }
}

function slugify(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 72);
}

function githubHeaders(env) {
  return {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "The-Global-Desk"
  };
}

async function getArticleFile(path, env) {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(
    `https://api.github.com/repos/${OWNER}/${REPO}/contents/${encodedPath}?ref=${BRANCH}`,
    { headers: githubHeaders(env) }
  );
  if (!response.ok) {
    return json({ error: response.status === 404 ? "Article not found" : "Could not read article" }, response.status);
  }
  const file = await response.json();
  const binary = atob(String(file.content || "").replace(/\s/g, ""));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return json({ ok: true, path, sha: file.sha, content: new TextDecoder().decode(bytes) });
}

async function ensureDraftStore(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS cms_drafts (id TEXT PRIMARY KEY, path TEXT NOT NULL, content TEXT NOT NULL, updated_at TEXT NOT NULL)`).run();
}

async function ensureRevisionStore(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS cms_revisions (id TEXT PRIMARY KEY, path TEXT NOT NULL, title TEXT NOT NULL, action TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL)`).run();
}

async function ensureTrashStore(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS cms_trash (id TEXT PRIMARY KEY, source_path TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, deleted_at TEXT NOT NULL, deleted_by TEXT NOT NULL, was_published INTEGER NOT NULL DEFAULT 0)`).run();
}

async function purgeExpiredTrash(env) {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare("DELETE FROM cms_trash WHERE deleted_at <= ?").bind(cutoff).run();
}

async function moveToTrash(env, { sourcePath, title, content, deletedBy, wasPublished }) {
  const id = crypto.randomUUID();
  await ensureTrashStore(env);
  await purgeExpiredTrash(env);
  await env.DB.prepare("INSERT INTO cms_trash (id,source_path,title,content,deleted_at,deleted_by,was_published) VALUES (?,?,?,?,?,?,?)")
    .bind(id, sourcePath, title || "Untitled", content, new Date().toISOString(), deletedBy || "admin", wasPublished ? 1 : 0).run();
  return id;
}

async function saveRevision(env, path, content, action) {
  const frontmatter = (String(content).match(/^---\s*\r?\n([\s\S]*?)\r?\n---/) || ["", ""])[1];
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO cms_revisions (id,path,title,action,content,created_at) VALUES (?,?,?,?,?,?)")
    .bind(id, path, getField(frontmatter, "title") || "Untitled", action, String(content), new Date().toISOString()).run();
  await env.DB.prepare("DELETE FROM cms_revisions WHERE path = ? AND id NOT IN (SELECT id FROM cms_revisions WHERE path = ? ORDER BY created_at DESC LIMIT 30)")
    .bind(path, path).run();
}

function draftSummary(row) {
  const frontmatter = (String(row.content).match(/^---\s*\r?\n([\s\S]*?)\r?\n---/) || ["", ""])[1];
  const title = getField(frontmatter, "title") || "Untitled draft";
  const description = getField(frontmatter, "description");
  const image = getField(frontmatter, "image");
  const imageAlt = getField(frontmatter, "imageAlt");
  const body = String(row.content).replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*\r?\n/, "");
  const bodyWordCount = body.replace(/!?(?:\[[^\]]*\])\([^)]*\)/g, " ").replace(/<[^>]*>/g, " ").trim().split(/\s+/).filter(Boolean).length;
  return { path: `draft:${row.id}`, sha: "", slug: `draft-${row.id}`, title, searchTitleLength: `${title} | The Global Desk`.length, date: getField(frontmatter, "date"), category: getField(frontmatter, "category"), createdBy: getField(frontmatter, "createdBy"), justIn: getField(frontmatter, "justIn").toLowerCase() === "true", published: false, status: "Draft", views: 0, hasDescription: !!description.trim(), descriptionLength: description.length, hasImage: !!image.trim(), hasImageAlt: !!imageAlt.trim(), bodyWordCount };
}

const JUST_IN_WINDOW_MS = 6 * 60 * 60 * 1000;
function justInIsActive(enabled, timestamp, now = Date.now()) {
  const publishedAt = Date.parse(timestamp || "");
  return enabled && Number.isFinite(publishedAt) && publishedAt <= now && now - publishedAt < JUST_IN_WINDOW_MS;
}

export async function onRequestGet({ request, env }) {
  try {
    const user = await getSessionUser(request, env);
    if (!user) return json({ error: "Unauthorized" }, 401);

    const query = new URL(request.url).searchParams;
    const requestedHistory = query.get("history");
    if (requestedHistory) {
      if (user.role !== "admin") return json({ error: "Unauthorized" }, 401);
      if (!isArticlePath(requestedHistory)) return json({ error: "Invalid article path" }, 400);
      if (!env.DB) return json({ error: "D1 binding DB is missing" }, 500);
      await ensureRevisionStore(env);
      const result = await env.DB.prepare("SELECT id,title,action,created_at FROM cms_revisions WHERE path = ? ORDER BY created_at DESC LIMIT 30").bind(requestedHistory).all();
      return json({ ok: true, revisions: result.results || [] });
    }
    if (query.get("trash") === "1") {
      if (user.role !== "admin") return json({ error: "Unauthorized" }, 401);
      if (!env.DB) return json({ error: "D1 binding DB is missing" }, 500);
      await ensureTrashStore(env);
      await purgeExpiredTrash(env);
      const result = await env.DB.prepare("SELECT id,source_path,title,deleted_at,was_published FROM cms_trash ORDER BY deleted_at DESC").all();
      const now = Date.now();
      return json({ ok: true, items: (result.results || []).map(item => ({ ...item, daysLeft: Math.max(0, 30 - Math.floor((now - Date.parse(item.deleted_at)) / 86400000)) })) });
    }
    const requestedDraft = query.get("draft");
    if (requestedDraft) {
      if (!/^[A-Za-z0-9-]{8,80}$/.test(requestedDraft)) return json({ error: "Invalid draft id" }, 400);
      if (!env.DB) return json({ error: "D1 binding DB is missing" }, 500);
      await ensureDraftStore(env);
      const row = await env.DB.prepare("SELECT id, content FROM cms_drafts WHERE id = ?").bind(requestedDraft).first();
      if (!row) return json({ error: "Draft not found" }, 404);
      const frontmatter = (String(row.content).match(/^---\s*\r?\n([\s\S]*?)\r?\n---/) || ["", ""])[1];
      if (user.role !== "admin" && getField(frontmatter,"createdBy") !== user.id) return json({error:"This draft belongs to another editor."},403);
      return json({ ok: true, path: `draft:${row.id}`, sha: "", content: row.content });
    }

    const requestedPath = query.get("path");
    if (requestedPath) {
      if (!isArticlePath(requestedPath)) return json({ error: "Invalid article path" }, 400);
      if (!env.GITHUB_TOKEN) return json({ error: "GITHUB_TOKEN is missing" }, 500);
      const response = await getArticleFile(requestedPath, env);
      if (!response.ok || user.role === "admin") return response;
      const article = await response.json();
      const frontmatter = (String(article.content || "").match(/^---\s*\r?\n([\s\S]*?)\r?\n---/) || ["", ""])[1];
      if (getField(frontmatter,"createdBy") !== user.id) return json({error:"This article belongs to another editor."},403);
      return json(article);
    }

    if (!env.DB) {
      return json({ error: "D1 binding DB is missing" }, 500);
    }
    await ensureDraftStore(env);
    await ensureTrashStore(env);
    await purgeExpiredTrash(env);
    if (!env.GITHUB_TOKEN) return json({ error: "GITHUB_TOKEN is missing" }, 500);

    const response = await fetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/contents/news?ref=${BRANCH}`,
      {
        headers: {
          Authorization: `Bearer ${env.GITHUB_TOKEN}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "The-Global-Desk"
        }
      }
    );

    if (response.status === 404) {
      return json({
        ok: true,
        articles: [],
        total: 0,
        published: 0,
        drafts: 0,
        views: user.role === "admin" ? await readLegacyViews(env) : 0,
        user
      });
    }

    if (!response.ok) {
      return json({
        error: "GitHub API request failed",
        status: response.status,
        details: (await response.text()).slice(0, 500)
      }, 502);
    }

    const files = await response.json();

    if (!Array.isArray(files)) {
      return json({ error: "Unexpected GitHub API response" }, 502);
    }

    const markdownFiles = files.filter(file =>
      file.type === "file" && file.name.toLowerCase().endsWith(".md")
    );

    const articles = await Promise.all(markdownFiles.map(async file => {
      const slug = normalizeSlug(file.path);
      const fallbackTitle = file.name
        .replace(/\.md$/i, "")
        .replace(/^\d{4}-\d{2}-\d{2}-/, "")
        .replace(/[-_]/g, " ");
      const dateMatch = file.name.match(/^\d{4}-\d{2}-\d{2}/);

      try {
        const detailResponse = await fetch(file.url, {
          headers: {
            Authorization: `Bearer ${env.GITHUB_TOKEN}`,
            Accept: "application/vnd.github.raw+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "The-Global-Desk"
          }
        });

        if (!detailResponse.ok) {
          throw new Error("Could not read article");
        }

        const raw = await detailResponse.text();
        const frontmatterMatch = raw.match(
          /^---\s*\r?\n([\s\S]*?)\r?\n---/
        );
        const frontmatter = frontmatterMatch ? frontmatterMatch[1] : "";

        const title = getField(frontmatter, "title") || fallbackTitle;
        const publishedValue = getField(frontmatter, "published").toLowerCase();
        const published = ["true", "yes", "1"].includes(publishedValue);
        const date = getField(frontmatter, "date") || (dateMatch ? dateMatch[0] : "");
        const description = getField(frontmatter, "description");
        const image = getField(frontmatter, "image");
        const imageAlt = getField(frontmatter, "imageAlt");
        const articleBody = raw.replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*\r?\n/, "");
        const bodyWordCount = articleBody.replace(/!?(?:\[[^\]]*\])\([^)]*\)/g, " ").replace(/<[^>]*>/g, " ").trim().split(/\s+/).filter(Boolean).length;

        return {
          path: file.path,
          sha: file.sha,
          slug,
          title,
          searchTitleLength: `${title} | The Global Desk`.length,
          date,
          publishedAt: getField(frontmatter, "publishedAt") || getField(frontmatter, "justInAt") || `${date}T00:00:00Z`,
          category: getField(frontmatter, "category"),
          createdBy: getField(frontmatter, "createdBy"),
          hasDescription: !!description.trim(),
          descriptionLength: description.length,
          hasImage: !!image.trim(),
          hasImageAlt: !!imageAlt.trim(),
          bodyWordCount,
          justIn: justInIsActive(
            ["true", "yes", "1"].includes(getField(frontmatter, "justIn").toLowerCase()),
            getField(frontmatter, "justInAt") || getField(frontmatter, "publishedAt") || date
          ),
          published,
          status: published ? "Published" : "Draft"
        };
      } catch {
        return {
          path: file.path,
          sha: file.sha,
          slug,
          title: fallbackTitle,
          searchTitleLength: `${fallbackTitle} | The Global Desk`.length,
          date: dateMatch ? dateMatch[0] : "",
          category: "",
          createdBy: "",
          hasDescription: false,
          descriptionLength: 0,
          hasImage: false,
          hasImageAlt: false,
          published: false,
          status: "Unknown"
        };
      }
    }));

    articles.sort((a, b) => b.date.localeCompare(a.date));

    const visibleArticles = articles.filter(article => user.role === "admin" || article.createdBy === user.id);
    const published = visibleArticles.filter(a => a.published).length;
    const drafts = visibleArticles.filter(a => a.status === "Draft").length;

    for (const article of articles) {
      if (!article.slug) continue;

      await env.DB.prepare(`
        INSERT INTO article_views (slug, views)
        VALUES (?, 0)
        ON CONFLICT(slug) DO NOTHING
      `).bind(article.slug).run();
    }

    const result = await env.DB.prepare(
      "SELECT slug, views FROM article_views"
    ).all();

    const viewsBySlug = new Map(
      (result.results || []).map(row => [
        row.slug,
        Number(row.views) || 0
      ])
    );

    const articlesWithViews = articles.map(article => ({
      ...article,
      views: viewsBySlug.get(article.slug) || 0
    })).filter(article => user.role === "admin" || article.createdBy === user.id);

    const draftsResult = await env.DB.prepare("SELECT id, content FROM cms_drafts ORDER BY updated_at DESC").all();
    const visibleDrafts = (draftsResult.results || []).map(draftSummary).filter(article => user.role === "admin" || article.createdBy === user.id);
    articlesWithViews.push(...visibleDrafts);

    const articleViews = articlesWithViews.reduce(
      (sum, article) => sum + article.views,
      0
    );

    const legacyViews = user.role === "admin" ? await readLegacyViews(env) : 0;

    return json({
      ok: true,
      articles: articlesWithViews,
      total: articlesWithViews.length,
      published,
      drafts: drafts + visibleDrafts.length,
      views: legacyViews + articleViews,
      user
    });
  } catch (error) {
    return json({
      error: "Dashboard request failed",
      details: error.message
    }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ error: "Unauthorized" }, 401);
  if (!sameOrigin(request)) return json({ error: "Request origin could not be verified" }, 403);
  if (!env.DB) return json({ error: "D1 binding DB is missing" }, 500);

  try {
    const input = await request.json();
    if (input.action === "restore_trash") {
      if (user.role !== "admin") return json({ error: "Unauthorized" }, 401);
      const trashId = typeof input.id === "string" ? input.id : "";
      if (!/^[A-Za-z0-9-]{8,80}$/.test(trashId)) return json({ error: "Invalid recycle bin item" }, 400);
      await ensureTrashStore(env);
      await purgeExpiredTrash(env);
      const item = await env.DB.prepare("SELECT id,source_path,content,was_published FROM cms_trash WHERE id = ?").bind(trashId).first();
      if (!item) return json({ error: "This story expired or is no longer in the recycle bin." }, 404);
      if (!item.was_published) {
        await ensureDraftStore(env);
        const draftId = crypto.randomUUID();
        const draftPath = isArticlePath(item.source_path) ? item.source_path : "news/restored-story.md";
        await env.DB.prepare("INSERT INTO cms_drafts (id,path,content,updated_at) VALUES (?,?,?,?)").bind(draftId,draftPath,item.content,new Date().toISOString()).run();
        await env.DB.prepare("DELETE FROM cms_trash WHERE id = ?").bind(trashId).run();
        return json({ ok: true, path: `draft:${draftId}`, message: "Story restored to drafts." });
      }
      if (!isArticlePath(item.source_path)) return json({ error: "The original story path is invalid; it cannot be restored safely." }, 422);
      if (!env.GITHUB_TOKEN) return json({ error: "GITHUB_TOKEN is missing" }, 500);
      const currentResponse = await getArticleFile(item.source_path, env);
      if (currentResponse.ok) return json({ error: "A story now uses the original URL. Rename or remove that story before restoring this one." }, 409);
      if (currentResponse.status !== 404) return currentResponse;
      const match = String(item.content || "").match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
      if (!match) return json({ error: "This story has an unsupported format and cannot be restored safely." }, 422);
      let frontmatter = setFrontmatterField(match[1], "published", "true");
      frontmatter = setFrontmatterField(frontmatter, "dateModified", JSON.stringify(new Date().toISOString()));
      const content = `---\n${frontmatter.trim()}\n---\n\n${match[2].trimStart()}`;
      const encodedPath = item.source_path.split("/").map(encodeURIComponent).join("/");
      const response = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${encodedPath}`, {
        method: "PUT", headers: { ...githubHeaders(env), "Content-Type": "application/json" },
        body: JSON.stringify({ message: `Restore from recycle bin: ${String(getField(frontmatter,"title") || "Story").slice(0,180)}`, content: toBase64(content), branch: BRANCH })
      });
      if (!response.ok) return json({ error: response.status === 409 || response.status === 422 ? "This URL is already in use. Refresh the newsroom and try again." : "GitHub could not restore this story." }, response.status === 409 || response.status === 422 ? 409 : 502);
      await env.DB.prepare("DELETE FROM cms_trash WHERE id = ?").bind(trashId).run();
      return json({ ok: true, path: item.source_path, message: "Story restored to the public site." });
    }
    if (input.action === "restore_revision") {
      if (user.role !== "admin") return json({ error: "Unauthorized" }, 401);
      const path = typeof input.path === "string" ? input.path : "";
      const revisionId = typeof input.revisionId === "string" ? input.revisionId : "";
      if (!isArticlePath(path) || !/^[A-Za-z0-9-]{8,80}$/.test(revisionId)) return json({ error: "Invalid revision request" }, 400);
      if (!env.GITHUB_TOKEN) return json({ error: "GITHUB_TOKEN is missing" }, 500);
      await ensureRevisionStore(env);
      const revision = await env.DB.prepare("SELECT content FROM cms_revisions WHERE id = ? AND path = ?").bind(revisionId, path).first();
      if (!revision) return json({ error: "Revision not found. Refresh the history and try again." }, 404);
      const currentResponse = await getArticleFile(path, env);
      if (!currentResponse.ok) return currentResponse;
      const current = await currentResponse.json();
      if (!input.sha || current.sha !== input.sha) return json({ error: "This story changed. Refresh the newsroom before restoring." }, 409);
      const oldMatch = String(revision.content || "").match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
      if (!oldMatch) return json({ error: "This revision cannot be restored safely." }, 422);
      const now = new Date().toISOString();
      let frontmatter = setFrontmatterField(oldMatch[1], "published", "true");
      frontmatter = setFrontmatterField(frontmatter, "publishedAt", JSON.stringify(now));
      frontmatter = setFrontmatterField(frontmatter, "dateModified", JSON.stringify(now));
      const content = `---\n${frontmatter.trim()}\n---\n\n${oldMatch[2].trimStart()}`;
      const encodedPath = path.split("/").map(encodeURIComponent).join("/");
      const response = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${encodedPath}`, {
        method: "PUT",
        headers: { ...githubHeaders(env), "Content-Type": "application/json" },
        body: JSON.stringify({ message: `Restore revision: ${getField(frontmatter, "title") || "Story"}`, content: toBase64(content), sha: current.sha, branch: BRANCH })
      });
      if (!response.ok) return json({ error: response.status === 409 || response.status === 422 ? "This story changed. Refresh the newsroom before restoring." : "Could not restore this revision." }, response.status === 409 || response.status === 422 ? 409 : 502);
      await saveRevision(env, path, String(current.content || ""), "Before revision restore").catch(() => {});
      return json({ ok: true, message: "Revision restored and published." });
    }
    const title = String(input.title || "").trim();
    const category = String(input.category || "").trim();
    const date = String(input.date || "").trim();
    const description = String(input.description || "").trim();
    const seoTitle = String(input.seoTitle || "").trim();
    const seoDescription = String(input.seoDescription || "").trim();
    const image = safeImage(input.image);
    const imageAlt = String(input.imageAlt || "").trim();
    const imageCaption = String(input.imageCaption || "").trim();
    const profileName = String(input.profileName || "").trim();
    const profileTitle = String(input.profileTitle || "").trim();
    const profileImage = safeImage(input.profileImage);
    const author = String(input.author || "The Global Desk").trim();
    const body = String(input.body || "").trim();
    const format = String(input.format || "").trim();
    const justIn = input.justIn === true;
    const published = input.published === true;
    if (user.role !== "admin" && published) return json({error:"Editors can save drafts. An admin must review and publish the story."},403);
    if (!title || title.length > 180 || seoTitle.length > 80 || seoDescription.length > 180 || !ARTICLE_CATEGORIES.has(category) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !description || description.length > 360 || image === null || imageAlt.length > 180 || imageCaption.length > 240 || profileName.length > 100 || profileTitle.length > 120 || profileImage === null || author.length > 100 || body.length < 20 || body.length > 100000 || !ARTICLE_FORMATS.has(format) || (format && category !== "Explainer")) {
      return json({ error: "Please check the title, category, date, summary, image URL, author, and article text." }, 400);
    }

    const existingPath = input.path ? String(input.path) : "";
    if (existingPath && !isArticlePath(existingPath) && !/^draft:[A-Za-z0-9-]{8,80}$/.test(existingPath)) return json({ error: "Invalid article path" }, 400);
    const isExistingDraft = existingPath.startsWith("draft:");
    await ensureDraftStore(env);
    let createdBy = user.id;
    let existingDraftPath = "";
    let previousLiveContent = "";
    let existingFrontmatter = "";
    if (existingPath) {
      if (user.role !== "admin" && !isExistingDraft) return json({error:"Editors can only save their own drafts."},403);
      let existingContent = "";
      if (isExistingDraft) {
        const savedDraft = await env.DB.prepare("SELECT content, path FROM cms_drafts WHERE id = ?").bind(existingPath.slice(6)).first();
        if (!savedDraft) return json({error:"Draft not found. Refresh the newsroom and try again."},404);
        existingContent = String(savedDraft.content || "");
        existingDraftPath = String(savedDraft.path || "");
      } else {
        const current = await getArticleFile(existingPath,env);
        if (!current.ok) return current;
        existingContent = String((await current.json()).content || "");
        previousLiveContent = existingContent;
      }
      existingFrontmatter = (existingContent.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/) || ["", ""])[1];
      const owner = getField(existingFrontmatter,"createdBy");
      if (user.role !== "admin" && owner !== user.id) return json({error:"This draft belongs to another editor."},403);
      if (owner) createdBy = owner;
    }
    const suppliedPublishedAt = typeof input.publishedAt === "string" ? input.publishedAt : "";
    const parsedPublishedAt = suppliedPublishedAt ? Date.parse(suppliedPublishedAt) : NaN;
    if (suppliedPublishedAt && (!Number.isFinite(parsedPublishedAt) || suppliedPublishedAt.length > 40)) return json({ error: "Invalid publication time" }, 400);
    const now = new Date().toISOString();
    const publishedAt = published
      ? (isExistingDraft || !existingPath ? now : (Number.isFinite(parsedPublishedAt) ? new Date(parsedPublishedAt).toISOString() : now))
      : (Number.isFinite(parsedPublishedAt) ? new Date(parsedPublishedAt).toISOString() : "");
    const wasPublished = ["true", "yes", "1"].includes(getField(existingFrontmatter, "published").toLowerCase());
    const wasJustIn = ["true", "yes", "1"].includes(getField(existingFrontmatter, "justIn").toLowerCase());
    const previousJustInAt = getField(existingFrontmatter, "justInAt") || getField(existingFrontmatter, "publishedAt") || getField(existingFrontmatter, "date");
    const justInAt = published && justIn
      ? (justInIsActive(wasPublished && wasJustIn, previousJustInAt, Date.parse(now)) ? new Date(Date.parse(previousJustInAt)).toISOString() : now)
      : "";
    const slug = slugify(title);
    if (!slug) return json({ error: "The title needs at least one English letter or number." }, 400);
    const metadata = [
      `title: ${JSON.stringify(title)}`,
      `date: ${date}`,
      ...(publishedAt ? [`publishedAt: ${JSON.stringify(publishedAt)}`, `dateModified: ${JSON.stringify(published ? now : publishedAt)}`] : []),
      `category: ${JSON.stringify(category)}`,
      `description: ${JSON.stringify(description)}`,
      ...(seoTitle ? [`seoTitle: ${JSON.stringify(seoTitle)}`] : []),
      ...(seoDescription ? [`seoDescription: ${JSON.stringify(seoDescription)}`] : []),
      `image: ${JSON.stringify(image)}`,
      `imageAlt: ${JSON.stringify(imageAlt || title)}`,
      `imageCaption: ${JSON.stringify(imageCaption)}`,
      `author: ${JSON.stringify(author)}`,
      `profileName: ${JSON.stringify(profileName)}`,
      `profileTitle: ${JSON.stringify(profileTitle)}`,
      `profileImage: ${JSON.stringify(profileImage)}`,
      `createdBy: ${JSON.stringify(createdBy)}`,
      `published: ${published ? "true" : "false"}`,
      `justIn: ${justIn ? "true" : "false"}`,
      ...(justInAt ? [`justInAt: ${JSON.stringify(justInAt)}`] : []),
      ...(format ? [`format: ${JSON.stringify(format)}`] : []),
      "layout: article.njk"
    ].join("\n");
    const content = `---\n${metadata}\n---\n\n${body}\n`;
    if (isExistingDraft && !/^draft:[A-Za-z0-9-]{8,80}$/.test(existingPath)) return json({ error: "Invalid draft id" }, 400);

    if (!published) {
      const id = isExistingDraft ? existingPath.slice(6) : crypto.randomUUID();
      const draftPath = isExistingDraft && isArticlePath(existingDraftPath) ? existingDraftPath : `news/${date}-${slug}.md`;
      await env.DB.prepare(`INSERT INTO cms_drafts (id, path, content, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET path = excluded.path, content = excluded.content, updated_at = excluded.updated_at`).bind(id, draftPath, content, new Date().toISOString()).run();
      if (existingPath && !isExistingDraft) {
        if (!env.GITHUB_TOKEN) return json({ error: "GITHUB_TOKEN is missing; the draft was saved, but the live article could not be unpublished." }, 500);
        if (!input.sha) return json({ error: "Article version is missing. Draft was saved, but the live article could not be unpublished." }, 409);
        const oldPath = existingPath.split("/").map(encodeURIComponent).join("/");
        const remove = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${oldPath}`, { method: "DELETE", headers: { ...githubHeaders(env), "Content-Type": "application/json" }, body: JSON.stringify({ message: `Unpublish: ${title}`, sha: String(input.sha), branch: BRANCH }) });
        if (!remove.ok) return json({ error: "Draft saved, but GitHub could not unpublish the existing article." }, 502);
      }
      return json({ ok: true, path: `draft:${id}`, sha: "", published: false, message: "Draft saved privately in the CMS." });
    }

    if (!env.GITHUB_TOKEN) return json({ error: "GITHUB_TOKEN is missing" }, 500);
    const publishingDraftId = isExistingDraft ? existingPath.slice(6) : "";
    const path = isExistingDraft ? (isArticlePath(existingDraftPath) ? existingDraftPath : `news/${date}-${slug}.md`) : (existingPath || `news/${date}-${slug}.md`);
    const payload = { message: `Publish: ${title}`, content: toBase64(content), branch: BRANCH };
    if (existingPath && !isExistingDraft) {
      if (!input.sha) return json({ error: "Article version is missing. Reload it before saving." }, 409);
      payload.sha = String(input.sha);
    }

    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    const response = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${encodedPath}`, {
      method: "PUT",
      headers: { ...githubHeaders(env), "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const details = await response.json().catch(() => ({}));
      const status = response.status === 409 || response.status === 422 ? 409 : response.status === 403 ? 403 : 502;
      return json({
        error: status === 403
          ? "GitHub token lacks write access. Grant Contents: Read and write for KhanTechZZ/theglobaldesk, then update Cloudflare's GITHUB_TOKEN."
          : status === 409
            ? "Could not save because the file changed or already exists. Reload and try again."
            : "GitHub could not save this article.",
        details: status === 403 ? "" : details.message || ""
      }, status);
    }
    const saved = await response.json();
    if (existingPath && !isExistingDraft && published && previousLiveContent) {
      await saveRevision(env, existingPath, previousLiveContent, "Before edit").catch(() => {});
    }
    if (publishingDraftId) await env.DB.prepare("DELETE FROM cms_drafts WHERE id = ?").bind(publishingDraftId).run();
    return json({ ok: true, path, sha: saved.content?.sha || "", published, message: "Article saved and queued for publishing." });
  } catch (error) {
    return json({ error: "Could not save article", details: error.message }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  if (!(await isAdmin(request, env))) return json({ error: "Unauthorized" }, 401);
  if (!sameOrigin(request)) return json({ error: "Request origin could not be verified" }, 403);

  try {
    const input = await request.json();
    const path = typeof input.path === "string" ? input.path : "";
    if (input.action === "purge_trash") {
      const trashId = typeof input.id === "string" ? input.id : "";
      if (!/^[A-Za-z0-9-]{8,80}$/.test(trashId)) return json({ error: "Invalid recycle bin item" }, 400);
      await ensureTrashStore(env);
      const result = await env.DB.prepare("DELETE FROM cms_trash WHERE id = ?").bind(trashId).run();
      if (!result.meta?.changes) return json({ error: "This story is no longer in the recycle bin." }, 404);
      return json({ ok: true, message: "Story permanently deleted." });
    }
    if (input.action === "unpublish") {
      if (!isArticlePath(path)) return json({ error: "Invalid article path" }, 400);
      if (!input.sha || typeof input.sha !== "string" || input.sha.length > 80) return json({ error: "Article version is missing. Refresh the newsroom and try again." }, 409);
      if (!env.DB) return json({ error: "D1 binding DB is missing" }, 500);
      if (!env.GITHUB_TOKEN) return json({ error: "GITHUB_TOKEN is missing" }, 500);

      const currentResponse = await getArticleFile(path, env);
      if (!currentResponse.ok) return currentResponse;
      const current = await currentResponse.json();
      if (current.sha !== input.sha) return json({ error: "This story changed since the newsroom loaded it. Refresh and try again." }, 409);

      const match = String(current.content || "").match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
      if (!match) return json({ error: "This story has an unsupported format and cannot be unpublished safely." }, 422);
      const frontmatter = match[1];
      if (!["true", "yes", "1"].includes(getField(frontmatter, "published").toLowerCase())) {
        return json({ error: "This story is already unpublished." }, 409);
      }

      let draftFrontmatter = setFrontmatterField(frontmatter, "published", "false");
      draftFrontmatter = setFrontmatterField(draftFrontmatter, "justIn", "false");
      draftFrontmatter = draftFrontmatter.replace(/^[\t ]*justInAt\s*:.*(?:\r?\n|$)/gmi, "");
      draftFrontmatter = draftFrontmatter.replace(/^[\t ]*(?:publishedAt|dateModified)\s*:.*(?:\r?\n|$)/gmi, "");
      const draftContent = `---\n${draftFrontmatter.trim()}\n---\n\n${match[2].trimStart()}`;
      const draftId = crypto.randomUUID();
      await ensureDraftStore(env);
      await env.DB.prepare("INSERT INTO cms_drafts (id, path, content, updated_at) VALUES (?, ?, ?, ?)")
        .bind(draftId, path, draftContent, new Date().toISOString()).run();

      const encodedPath = path.split("/").map(encodeURIComponent).join("/");
      const response = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${encodedPath}`, {
        method: "DELETE",
        headers: { ...githubHeaders(env), "Content-Type": "application/json" },
        body: JSON.stringify({ message: `Unpublish: ${String(getField(frontmatter, "title") || input.title || "Untitled").slice(0, 180)}`, sha: current.sha, branch: BRANCH })
      });
      if (!response.ok) {
        await env.DB.prepare("DELETE FROM cms_drafts WHERE id = ?").bind(draftId).run().catch(() => {});
        if (response.status === 404 || response.status === 409) return json({ error: "This story changed or is already unpublished. Refresh the newsroom and try again." }, 409);
        return json({ error: "The story was not unpublished because GitHub could not update it." }, 502);
      }
      await saveRevision(env, path, String(current.content || ""), "Before unpublish").catch(() => {});
      return json({ ok: true, path: `draft:${draftId}`, published: false, message: "Story unpublished and saved as a private draft." });
    }

    if (/^draft:[A-Za-z0-9-]{8,80}$/.test(path)) {
      if (!env.DB) return json({ error: "D1 binding DB is missing" }, 500);
      await ensureDraftStore(env);
      const id = path.slice(6);
      const draft = await env.DB.prepare("SELECT id,path,content FROM cms_drafts WHERE id = ?").bind(id).first();
      if (!draft) return json({ error: "Draft not found" }, 404);
      const frontmatter = (String(draft.content || "").match(/^---\s*\r?\n([\s\S]*?)\r?\n---/) || ["", ""])[1];
      const trashId = await moveToTrash(env, {sourcePath:draft.path,title:getField(frontmatter,"title"),content:draft.content,deletedBy:(await getSessionUser(request,env))?.id,wasPublished:false});
      const result = await env.DB.prepare("DELETE FROM cms_drafts WHERE id = ?").bind(id).run();
      if (!result.meta?.changes) {
        await env.DB.prepare("DELETE FROM cms_trash WHERE id = ?").bind(trashId).run();
        return json({ error: "Draft changed. Refresh the newsroom and try again." }, 409);
      }
      return json({ ok: true, message: "Draft moved to the recycle bin." });
    }

    if (!isArticlePath(path)) return json({ error: "Invalid article path" }, 400);
    if (!input.sha || typeof input.sha !== "string" || input.sha.length > 80) return json({ error: "Article version is missing. Reload and try again." }, 409);
    if (!env.GITHUB_TOKEN) return json({ error: "GITHUB_TOKEN is missing" }, 500);
    if (!env.DB) return json({ error: "D1 binding DB is missing" }, 500);
    const currentResponse = await getArticleFile(path, env);
    if (!currentResponse.ok) return currentResponse;
    const current = await currentResponse.json();
    if (current.sha !== input.sha) return json({ error: "This story changed. Refresh the newsroom and try again." }, 409);
    const frontmatter = (String(current.content || "").match(/^---\s*\r?\n([\s\S]*?)\r?\n---/) || ["", ""])[1];
    const trashId = await moveToTrash(env, {sourcePath:path,title:getField(frontmatter,"title") || input.title,content:current.content,deletedBy:(await getSessionUser(request,env))?.id,wasPublished:true});
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    const response = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/${encodedPath}`, {
      method: "DELETE",
      headers: { ...githubHeaders(env), "Content-Type": "application/json" },
      body: JSON.stringify({ message: `Delete article: ${String(input.title || "Untitled").slice(0, 180)}`, sha: input.sha, branch: BRANCH })
    });
    if (response.status === 404 || response.status === 409) {
      await env.DB.prepare("DELETE FROM cms_trash WHERE id = ?").bind(trashId).run();
      return json({ error: "Article changed or is already deleted. Refresh the newsroom and try again." }, 409);
    }
    if (!response.ok) {
      await env.DB.prepare("DELETE FROM cms_trash WHERE id = ?").bind(trashId).run();
      return json({ error: "GitHub could not move this story to the recycle bin." }, 502);
    }
    await saveRevision(env, path, String(current.content || ""), "Before recycle bin").catch(() => {});
    return json({ ok: true, message: "Story moved to the recycle bin." });
  } catch (error) {
    return json({ error: "Could not delete article", details: error.message }, 500);
  }
}
