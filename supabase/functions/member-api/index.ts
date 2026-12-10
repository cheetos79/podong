// 휴대폰 번호 뒷 4자리로 들어오는 로그인을 맡는 서버 기능.
// 번호가 맞으면 그 회원의 로그인 표(한 번만 쓸 수 있는 값)를 돌려주고, 화면이 그것으로 로그인한다.
// 틀린 횟수 세기와 잠금은 DB 함수 pin_login_check 가 맡는다.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";

const EMAIL_DOMAIN = "member.podong.invalid";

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

function clientIp(req: Request): string {
  const forwarded = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  return forwarded || "unknown";
}

// 회원의 로그인 계정 이메일을 돌려준다. 처음 들어오는 회원이면 계정을 만들어 회원 줄에 붙인다.
async function accountEmail(db: SupabaseClient, memberId: string, userId: string | null): Promise<string> {
  let uid = userId;
  if (!uid) {
    const email = `m-${memberId}@${EMAIL_DOMAIN}`;
    const created = await db.auth.admin.createUser({ email, email_confirm: true });
    if (created.data?.user) {
      const upd = await db.from("members").update({ user_id: created.data.user.id })
        .eq("id", memberId).is("user_id", null).select("id");
      if (upd.error) throw upd.error;
      if (upd.data && upd.data.length === 1) return email;
      // 같은 순간에 다른 요청이 먼저 붙였으면 방금 만든 계정은 지우고 아래에서 다시 읽는다.
      await db.auth.admin.deleteUser(created.data.user.id);
    }
    const again = await db.from("members").select("user_id").eq("id", memberId).maybeSingle();
    if (again.error) throw again.error;
    uid = again.data?.user_id ?? null;
    if (!uid) throw created.error ?? new Error("create_user_failed");
  }
  const user = await db.auth.admin.getUserById(uid);
  if (user.error || !user.data?.user?.email) throw user.error ?? new Error("user_missing");
  return user.data.user.email;
}

async function pinLogin(db: SupabaseClient, req: Request, body: Record<string, unknown>): Promise<Response> {
  const pin = String(body.pin ?? "");
  const check = await db.rpc("pin_login_check", { p_pin: pin, p_ip: clientIp(req) });
  if (check.error) throw check.error;
  const result = check.data as { ok: boolean; code?: string; member_id?: string; user_id?: string | null };
  if (!result.ok || !result.member_id) {
    return json(result.code === "locked" ? 429 : 401, { code: result.code ?? "bad_pin" });
  }

  const email = await accountEmail(db, result.member_id, result.user_id ?? null);
  const link = await db.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link.data?.properties?.hashed_token;
  if (link.error || !tokenHash) throw link.error ?? new Error("link_failed");
  return json(200, { token_hash: tokenHash });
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
    if (body.action === "pin_login") return await pinLogin(db, req, body);
    return json(400, { code: "unknown_action" });
  } catch (e) {
    console.error("member-api error", e);
    return json(500, { code: "server_error" });
  }
});
