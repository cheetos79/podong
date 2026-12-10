// 가입 신청, 가입 거절, 비밀번호 다시 정하기를 맡는 서버 기능.
// 가입은 누구나 부를 수 있고, 나머지는 총무(관리자)만 부를 수 있다.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";

const EMAIL_DOMAIN = "member.podong.invalid";
const MAX_PENDING = 10;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function serviceKey(): string {
  const dict = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (dict) {
    try {
      const key = JSON.parse(dict)["default"];
      if (key) return key;
    } catch (_) { /* 아래 예전 키로 넘어감 */ }
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  throw new Error("service_key_missing");
}

function validPassword(pw: string): boolean {
  return pw.length >= 8 && pw.length <= 72;
}

async function signup(db: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const username = String(body.username ?? "").trim().toLowerCase();
  const name = String(body.name ?? "").trim();
  const password = String(body.password ?? "");

  if (!/^[a-z0-9_]{3,20}$/.test(username)) return json(400, { code: "bad_username" });
  if (name.length < 1 || name.length > 20) return json(400, { code: "bad_name" });
  if (!validPassword(password) || password.toLowerCase() === username) {
    return json(400, { code: "bad_password" });
  }

  const pending = await db.from("members").select("id", { count: "exact", head: true })
    .eq("status", "pending");
  if (pending.error) throw pending.error;
  if ((pending.count ?? 0) >= MAX_PENDING) return json(429, { code: "too_many_pending" });

  const dup = await db.from("members").select("id").eq("username", username).maybeSingle();
  if (dup.error) throw dup.error;
  if (dup.data) return json(409, { code: "username_taken" });

  const created = await db.auth.admin.createUser({
    email: `${username}@${EMAIL_DOMAIN}`,
    password,
    email_confirm: true,
  });
  if (created.error || !created.data?.user) {
    const msg = created.error?.message ?? "";
    if (/already|exists/i.test(msg)) return json(409, { code: "username_taken" });
    throw created.error ?? new Error("create_user_failed");
  }

  const userId = created.data.user.id;
  const ins = await db.from("members").insert({
    user_id: userId,
    username,
    name,
    status: "pending",
    role: "member",
  });
  if (ins.error) {
    await db.auth.admin.deleteUser(userId);
    if (ins.error.code === "23505") return json(409, { code: "username_taken" });
    throw ins.error;
  }
  return json(200, { ok: true });
}

async function callerIsAdmin(db: SupabaseClient, req: Request): Promise<boolean> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const who = await db.auth.getUser(token);
  if (who.error || !who.data?.user) return false;
  const me = await db.from("members").select("role, status")
    .eq("user_id", who.data.user.id).maybeSingle();
  return !!me.data && me.data.status === "active" && me.data.role === "admin";
}

async function reject(db: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const id = String(body.member_id ?? "");
  const target = await db.from("members").select("id, user_id, status").eq("id", id).maybeSingle();
  if (target.error) throw target.error;
  if (!target.data || target.data.status !== "pending") return json(404, { code: "not_pending" });

  const del = await db.from("members").delete().eq("id", id).eq("status", "pending");
  if (del.error) throw del.error;
  if (target.data.user_id) {
    const gone = await db.auth.admin.deleteUser(target.data.user_id);
    if (gone.error) throw gone.error;
  }
  return json(200, { ok: true });
}

async function resetPassword(db: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const id = String(body.member_id ?? "");
  const password = String(body.new_password ?? "");
  if (!validPassword(password)) return json(400, { code: "bad_password" });

  const target = await db.from("members").select("user_id").eq("id", id).maybeSingle();
  if (target.error) throw target.error;
  if (!target.data?.user_id) return json(404, { code: "no_account" });

  const upd = await db.auth.admin.updateUserById(target.data.user_id, { password });
  if (upd.error) throw upd.error;
  return json(200, { ok: true });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { code: "method_not_allowed" });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch (_) {
    return json(400, { code: "bad_request" });
  }

  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (body.action === "signup") return await signup(db, body);

    if (body.action === "reject" || body.action === "reset_password") {
      if (!(await callerIsAdmin(db, req))) return json(403, { code: "not_admin" });
      return body.action === "reject" ? await reject(db, body) : await resetPassword(db, body);
    }
    return json(400, { code: "unknown_action" });
  } catch (e) {
    console.error("member-api error", e);
    return json(500, { code: "server_error" });
  }
});
