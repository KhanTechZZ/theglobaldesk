import { ensureDailyViews } from "../_utils/daily-views.js";

function json(data, status = 200, cache = "no-store") {
  return Response.json(data, { status, headers: { "Cache-Control": cache } });
}

let initializedDb;
let initialization;
async function ensureTable(db) {
  if (initializedDb === db) return initialization;
  initializedDb = db;
  initialization = (async () => {
    await ensureDailyViews(db);
    await db.prepare(`CREATE TABLE IF NOT EXISTS reader_daily_activity (
      day TEXT NOT NULL, browser_id TEXT NOT NULL, last_seen INTEGER NOT NULL,
      PRIMARY KEY (day, browser_id)
    )`).run();
    // Live presence is retired. Daily totals remain intact.
    await db.prepare("DROP TABLE IF EXISTS reader_live_sessions").run();
    await db.prepare("CREATE TABLE IF NOT EXISTS reader_daily_totals (day TEXT PRIMARY KEY, visitors INTEGER NOT NULL)").run();
    await db.prepare(`CREATE TRIGGER IF NOT EXISTS reader_count_new_browser AFTER INSERT ON reader_daily_activity
      BEGIN
        INSERT INTO reader_daily_totals (day, visitors) VALUES (NEW.day, 1)
        ON CONFLICT(day) DO UPDATE SET visitors = visitors + 1;
      END`).run();
  })().catch(error => { initializedDb = undefined; throw error; });
  return initialization;
}

async function readStats(db) {
  const row = await db.prepare("SELECT (SELECT visitors FROM reader_daily_totals WHERE day = date('now')) AS today, (SELECT views FROM daily_page_views WHERE day = date('now')) AS todayViews").first();
  return { today: Number(row?.today || 0), todayViews: Number(row?.todayViews || 0), timezone: "UTC" };
}

const isId = value => /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);

export async function onRequestGet({ env }) {
  if (!env.DB) return json({ error: "Reader statistics unavailable" }, 503);
  try {
    await ensureTable(env.DB);
    return json(await readStats(env.DB), 200, "public, max-age=60");
  } catch { return json({ error: "Reader statistics unavailable" }, 503); }
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "Reader statistics unavailable" }, 503);
  let input;
  try { input = await request.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const id = String(input?.browserId || "");
  if (!isId(id)) {
    return json({ error: "Invalid browser identifier" }, 400);
  }
  try {
    await ensureTable(env.DB);
    if (input?.action === "leave") return json(await readStats(env.DB));
    await env.DB.prepare(`INSERT OR IGNORE INTO reader_daily_activity (day, browser_id, last_seen)
      VALUES (date('now'), ?, unixepoch('now'))`).bind(id).run();
    await env.DB.prepare("DELETE FROM reader_daily_activity WHERE day < date('now', '-1 day')").run();
    return json(await readStats(env.DB));
  } catch { return json({ error: "Reader statistics unavailable" }, 503); }
}
