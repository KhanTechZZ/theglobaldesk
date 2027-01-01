export const DAILY_STORY_LIMIT = 12;
export const SLOT_SECONDS = 2 * 60 * 60;
export const DAILY_AI_ATTEMPT_LIMIT = DAILY_STORY_LIMIT * 4;
export const RETRY_MINUTES = 25;
export const ATTEMPT_COOLDOWN_MINUTES = 30;
export const attemptKey = (date = new Date()) => `attempt:${Math.floor(date.getTime() / 1800000)}`;
export const dueCountSql = `1 + CAST(strftime('%H', 'now', '+6 hours') AS INTEGER) / 2`;
export const todayCountSql = `(SELECT COUNT(*) FROM automated_news_sources WHERE date(published_at, '+6 hours') = date('now', '+6 hours'))`;
export const recentPublishSql = `EXISTS (SELECT 1 FROM automated_news_sources WHERE julianday(published_at) > julianday('now', '-${RETRY_MINUTES} minutes'))`;

// Dhaka is UTC+6, so two-hour UTC boundaries also align with Dhaka midnight.
export const slotKey = (date = new Date()) => `slot:${Math.floor(date.getTime() / (SLOT_SECONDS * 1000))}`;
export const sameSlotSql = column => `CAST(strftime('%s', ${column}) AS INTEGER) / ${SLOT_SECONDS} = CAST(strftime('%s', 'now') AS INTEGER) / ${SLOT_SECONDS}`;
export const currentSlotPublishSql = `EXISTS (SELECT 1 FROM automated_news_sources WHERE ${sameSlotSql("published_at")})`;
