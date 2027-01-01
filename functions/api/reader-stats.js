function json(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

let initializedDb;
let initialization;
async function ensureTable(db) {
  if (initializedDb === db) return initialization;
  initializedDb = db;
  initialization = (async () => {
    await db.prepare(`CREATE TABLE IF NOT EXISTS reader_daily_activity (
      day TEXT NOT NULL, browser_id TEXT NOT NULL, last_seen INTEGER NOT NULL,
      PRIMARY KEY (day, browser_id)
    )`).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS reader_activity_recent ON reader_daily_activity (day, last_seen)").run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS reader_live_sessions (
      day TEXT NOT NULL, browser_id TEXT NOT NULL, session_id TEXT NOT NULL, last_seen INTEGER NOT NULL,
      PRIMARY KEY (day, browser_id, session_id)
    )`).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS reader_live_recent ON reader_live_sessions (day, last_seen, browser_id)").run();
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
  const row = await db.prepare(`SELECT
    COALESCE((SELECT visitors FROM reader_daily_totals WHERE day = date('now')), 0) AS today,
    (SELECT COUNT(DISTINCT browser_id) FROM reader_live_sessions
      WHERE day = date('now') AND last_seen >= unixepoch('now') - 45) AS active`).first();
  return { today: Number(row?.today || 0), active: Number(row?.active || 0), windowSeconds: 45, timezone: "UTC" };
}

const isId = value => /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);

export async function onRequestGet({ env }) {
  if (!env.DB) return json({ error: "Reader statistics unavailable" }, 503);
  try {
    await ensureTable(env.DB);
    return json(await readStats(env.DB));
  } catch { return json({ error: "Reader statistics unavailable" }, 503); }
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "Reader statistics unavailable" }, 503);
  let input;
  try { input = await request.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const id = String(input?.browserId || "");
  const sessionId = String(input?.sessionId || id);
  if (!isId(id) || !isId(sessionId)) {
    return json({ error: "Invalid browser identifier" }, 400);
  }
  try {
    await ensureTable(env.DB);
    if (input?.action === "leave") {
      await env.DB.prepare("DELETE FROM reader_live_sessions WHERE day = date('now') AND browser_id = ? AND session_id = ?")
        .bind(id, sessionId).run();
      return json(await readStats(env.DB));
    }
    await env.DB.prepare(`INSERT INTO reader_daily_activity (day, browser_id, last_seen)
      VALUES (date('now'), ?, unixepoch('now'))
      ON CONFLICT(day, browser_id) DO UPDATE SET last_seen = unixepoch('now')`).bind(id).run();
    await env.DB.prepare(`INSERT INTO reader_live_sessions (day, browser_id, session_id, last_seen)
      VALUES (date('now'), ?, ?, unixepoch('now'))
      ON CONFLICT(day, browser_id, session_id) DO UPDATE SET last_seen = unixepoch('now')`).bind(id, sessionId).run();
    await env.DB.prepare("DELETE FROM reader_live_sessions WHERE day < date('now') OR last_seen < unixepoch('now') - 120").run();
    await env.DB.prepare("DELETE FROM reader_daily_activity WHERE day < date('now', '-1 day')").run();
    return json(await readStats(env.DB));
  } catch { return json({ error: "Reader statistics unavailable" }, 503); }
}
