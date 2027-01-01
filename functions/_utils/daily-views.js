let initializedDb;
let initialization;

export function ensureDailyViews(db) {
  if (initializedDb === db) return initialization;
  initializedDb = db;
  initialization = db.prepare("CREATE TABLE IF NOT EXISTS daily_page_views (day TEXT PRIMARY KEY, views INTEGER NOT NULL)").run().catch(error => { initializedDb = undefined; throw error; });
  return initialization;
}

export function incrementDailyViews(db) {
  return db.prepare("INSERT INTO daily_page_views (day, views) VALUES (date('now'), 1) ON CONFLICT(day) DO UPDATE SET views = views + 1");
}
