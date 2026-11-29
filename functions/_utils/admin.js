const enc = new TextEncoder();

function b64(bytes) {
  let s = "";
  for (const byte of bytes) s += String.fromCharCode(byte);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)), char => char.charCodeAt(0));
}

async function hmacKey(secret, usage) {
  return crypto.subtle.importKey("raw", enc.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, usage);
}

async function sign(value, secret) {
  return b64(new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret,["sign"]), enc.encode(value))));
}

async function verify(value, signature, secret) {
  try {
    return await crypto.subtle.verify("HMAC", await hmacKey(secret,["verify"]), unb64(signature), enc.encode(value));
  } catch { return false; }
}

export async function makeSession(secret, user = {id:"admin",role:"admin",name:"Newsroom admin"}) {
  const payload = b64(enc.encode(JSON.stringify({
    uid: user.id,
    role: user.role,
    exp: Date.now() + 8 * 60 * 60 * 1000
  })));
  return payload + "." + await sign(payload, secret);
}

export async function getSessionUser(request, env) {
  if (!env.SESSION_SECRET || !env.DB) return null;
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)tg_admin=([^;]+)/);
  if (!match) return null;
  const [payload, signature] = match[1].split(".");
  if (!payload || !signature || !(await verify(payload, signature, env.SESSION_SECRET))) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(unb64(payload)));
    if (!Number.isFinite(data.exp) || data.exp <= Date.now()) return null;
    // Existing signed administrator sessions stay valid through this deployment.
    if (!data.uid && !data.role) return {id:"admin",role:"admin",name:"Newsroom admin"};
    if (data.role === "admin" && data.uid === "admin") return {id:"admin",role:"admin",name:"Newsroom admin"};
    if (data.role !== "editor" || typeof data.uid !== "string") return null;
    const editor = await env.DB.prepare(
      "SELECT id, email, name, role, status FROM cms_users WHERE id = ?"
    ).bind(data.uid).first();
    if (!editor || editor.status !== "active" || editor.role !== "editor") return null;
    return {id:editor.id,role:editor.role,email:editor.email,name:editor.name};
  } catch { return null; }
}

export async function isAdmin(request, env) {
  return (await getSessionUser(request, env))?.role === "admin";
}

export async function isStaff(request, env) {
  return !!(await getSessionUser(request, env));
}

export async function ensureCmsUsers(env) {
  if (!env.DB) throw new Error("Dashboard database is not configured");
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS cms_users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'editor',
    status TEXT NOT NULL DEFAULT 'invited',
    password_salt TEXT,
    password_hash TEXT,
    invite_hash TEXT,
    invite_expires INTEGER,
    created_at TEXT NOT NULL
  )`).run();
}

export async function hashPassword(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt,iterations:310000}, key, 256);
  return {salt:b64(salt), hash:b64(new Uint8Array(bits))};
}

export async function verifyPassword(password, saltValue, expectedValue) {
  try {
    const result = await hashPassword(password, unb64(saltValue));
    const actual = unb64(result.hash), expected = unb64(expectedValue);
    if (actual.length !== expected.length) return false;
    let difference = 0;
    for (let index = 0; index < actual.length; index++) difference |= actual[index] ^ expected[index];
    return difference === 0;
  } catch { return false; }
}

export async function hashToken(token) {
  return b64(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(token))));
}

export function randomToken(bytes = 32) {
  return b64(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function constantTimeTextEqual(left, right) {
  const a = enc.encode(String(left || "")), b = enc.encode(String(right || ""));
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index++) difference |= (a[index] || 0) ^ (b[index] || 0);
  return difference === 0;
}

export function cookieHeaders(value, requestUrl) {
  const hostname = requestUrl ? new URL(requestUrl).hostname : "";
  const secure = ["localhost", "127.0.0.1", "::1"].includes(hostname) ? "" : " Secure;";
  return {
    "Set-Cookie": `tg_admin=${value}; HttpOnly;${secure} SameSite=Strict; Path=/; Max-Age=28800`,
    "Cache-Control": "no-store",
    "Content-Type": "application/json"
  };
}

export function clearCookieHeaders(requestUrl) {
  const hostname = requestUrl ? new URL(requestUrl).hostname : "";
  const secure = ["localhost", "127.0.0.1", "::1"].includes(hostname) ? "" : " Secure;";
  return {
    "Set-Cookie": `tg_admin=; HttpOnly;${secure} SameSite=Strict; Path=/; Max-Age=0`,
    "Cache-Control": "no-store",
    "Content-Type": "application/json"
  };
}

export function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  return !!origin && origin === new URL(request.url).origin;
}

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {"Content-Type":"application/json","Cache-Control":"no-store",...extra}
  });
}
