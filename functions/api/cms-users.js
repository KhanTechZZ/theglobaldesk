import { isAdmin, sameOrigin, json, ensureCmsUsers, randomToken, hashToken } from "../_utils/admin.js";

function publicUser(row) {
  return {id:row.id,email:row.email,name:row.name,role:row.role,status:row.status,hasPassword:!!(row.password_salt&&row.password_hash),createdAt:row.created_at};
}

function inviteUrl(request, token) {
  const link = new URL("/desk-9c41b7e2/", new URL(request.url).origin);
  link.hash = `invite=${encodeURIComponent(token)}`;
  return link.toString();
}

export async function onRequestGet({request,env}) {
  if (!(await isAdmin(request,env))) return json({error:"Unauthorized"},401);
  if (!env.DB) return json({error:"Dashboard database is not configured"},503);
  try {
    await ensureCmsUsers(env);
    const result = await env.DB.prepare("SELECT id,email,name,role,status,password_salt,password_hash,created_at FROM cms_users ORDER BY created_at DESC").all();
    return json({ok:true,users:(result.results||[]).map(publicUser)});
  } catch (error) { return json({error:"Could not load newsroom accounts",details:error.message},500); }
}

export async function onRequestPost({request,env}) {
  if (!(await isAdmin(request,env))) return json({error:"Unauthorized"},401);
  if (!sameOrigin(request)) return json({error:"Request origin could not be verified"},403);
  if (!env.DB) return json({error:"Dashboard database is not configured"},503);
  try {
    await ensureCmsUsers(env);
    const input = await request.json();
    const action = String(input.action || "invite");
    if (action === "invite") {
      const name = String(input.name || "").trim();
      const email = String(input.email || "").trim().toLowerCase();
      if (name.length < 2 || name.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:"Enter a name and a valid work email."},400);
      const id = crypto.randomUUID();
      const token = randomToken();
      const expires = Date.now() + 48 * 60 * 60 * 1000;
      await env.DB.prepare("INSERT INTO cms_users (id,email,name,role,status,invite_hash,invite_expires,created_at) VALUES (?,?,?,'editor','invited',?,?,?)").bind(id,email,name,await hashToken(token),expires,new Date().toISOString()).run();
      return json({ok:true,inviteUrl:inviteUrl(request,token),expiresAt:new Date(expires).toISOString(),user:{id,email,name,role:"editor",status:"invited"}});
    }

    const id = String(input.id || "");
    if (!/^[A-Za-z0-9-]{20,40}$/.test(id)) return json({error:"Invalid account"},400);
    const editor = await env.DB.prepare("SELECT id,email,name,role,status,password_salt,password_hash FROM cms_users WHERE id = ?").bind(id).first();
    if (!editor || editor.role !== "editor") return json({error:"Editor account not found"},404);
    if (action === "enable" && (editor.status !== "disabled" || !editor.password_salt || !editor.password_hash)) return json({error:"This account needs a fresh setup link before it can be enabled."},409);
    if (action === "disable" || action === "enable") {
      const status = action === "disable" ? "disabled" : "active";
      await env.DB.prepare("UPDATE cms_users SET status = ?, invite_hash = NULL, invite_expires = NULL WHERE id = ?").bind(status,id).run();
      return json({ok:true,user:{...publicUser({...editor,created_at:""}),status}});
    }
    if (action === "reset") {
      const token = randomToken();
      const expires = Date.now() + 48 * 60 * 60 * 1000;
      await env.DB.prepare("UPDATE cms_users SET status='invited',password_salt=NULL,password_hash=NULL,invite_hash=?,invite_expires=? WHERE id=?").bind(await hashToken(token),expires,id).run();
      return json({ok:true,inviteUrl:inviteUrl(request,token),expiresAt:new Date(expires).toISOString(),user:publicUser({...editor,status:"invited",created_at:""})});
    }
    return json({error:"Unsupported account action"},400);
  } catch (error) {
    if (/UNIQUE constraint failed/i.test(error.message)) return json({error:"An account with that email already exists."},409);
    return json({error:"Could not update newsroom accounts",details:error.message},500);
  }
}
