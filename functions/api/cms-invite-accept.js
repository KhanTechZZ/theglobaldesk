import { sameOrigin, json, ensureCmsUsers, hashPassword, hashToken, makeSession, cookieHeaders } from "../_utils/admin.js";

export async function onRequestPost({request,env}) {
  if (!sameOrigin(request)) return json({error:"Request origin could not be verified"},403);
  if (!env.DB || !env.SESSION_SECRET) return json({error:"Account setup is temporarily unavailable."},503);
  try {
    await ensureCmsUsers(env);
    const input = await request.json();
    const token = String(input.token || "");
    const password = String(input.password || "");
    if (token.length < 30 || token.length > 100) return json({error:"This invitation is invalid or expired. Ask your newsroom admin for a new one."},400);
    if (password.length < 12 || password.length > 128) return json({error:"Choose a password between 12 and 128 characters."},400);
    const editor = await env.DB.prepare("SELECT id,email,name,role,status,invite_expires FROM cms_users WHERE invite_hash = ?").bind(await hashToken(token)).first();
    if (!editor || editor.role !== "editor" || editor.status !== "invited" || Number(editor.invite_expires) <= Date.now()) return json({error:"This invitation is invalid or expired. Ask your newsroom admin for a new one."},400);
    const credentials = await hashPassword(password);
    const updated = await env.DB.prepare("UPDATE cms_users SET password_salt=?,password_hash=?,status='active',invite_hash=NULL,invite_expires=NULL WHERE id=? AND status='invited' AND invite_hash=?").bind(credentials.salt,credentials.hash,editor.id,await hashToken(token)).run();
    if (!updated.meta?.changes) return json({error:"This invitation has already been used. Sign in instead."},409);
    const user = {id:editor.id,role:"editor",name:editor.name,email:editor.email};
    const session = await makeSession(env.SESSION_SECRET,user);
    return json({ok:true,user},200,cookieHeaders(session,request.url));
  } catch (error) { return json({error:"Could not activate this account",details:error.message},500); }
}
