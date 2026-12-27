export const DAILY_STORY_LIMIT = 12;
export const SLOT_SECONDS = 2 * 60 * 60;
export const DAILY_AI_ATTEMPT_LIMIT = DAILY_STORY_LIMIT * 2;

// Dhaka is UTC+6, so two-hour UTC boundaries also align with Dhaka midnight.
export const slotKey = (date = new Date()) => `slot:${Math.floor(date.getTime() / (SLOT_SECONDS * 1000))}`;
export const sameSlotSql = column => `CAST(strftime('%s', ${column}) AS INTEGER) / ${SLOT_SECONDS} = CAST(strftime('%s', 'now') AS INTEGER) / ${SLOT_SECONDS}`;
