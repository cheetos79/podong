// 체중계 사진과 걸음수 화면을 받아 보관하고, 사진 속 숫자를 읽어 돌려주는 서버 기능.
// 숫자 읽기는 Claude(이미지 읽기)에 맡긴다. ANTHROPIC_API_KEY 가 없으면 사진만 보관하고 숫자는 사람이 적는다.
// 사진에는 회원 이름이나 번호를 붙여 보내지 않는다.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import Anthropic from "npm:@anthropic-ai/sdk@1.20.0";

const BUCKET = "proofs";
const MAX_BYTES = 4_500_000;
const MODEL = "claude-opus-5-5";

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

/* ---------- 날짜(한국 시간) ---------- */
const DAY = 86_400_000;
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => toIso(new Date(toDate(iso).getTime() + n * DAY));

function thisMonday(): string {
  const kst = new Date(Date.now() + 9 * 3_600_000);
  const today = toIso(kst);
  return addDays(today, -((toDate(today).getUTCDay() + 6) % 7));
}

function isMonday(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = toDate(value);
  return !Number.isNaN(d.getTime()) && toIso(d) === value && d.getUTCDay() === 1;
}

/* ---------- 누가 불렀는지 ---------- */
type Member = { id: string; role: string };

// 로그인한 사람의 회원 줄. 로그인이 없으면 "none", 이용 중인 회원이 아니면 "outsider".
async function caller(db: SupabaseClient, req: Request): Promise<Member | "none" | "outsider"> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return "none";
  const user = await db.auth.getUser(token);
  if (user.error || !user.data?.user) return "none";
  const found = await db.from("members").select("id, role")
    .eq("user_id", user.data.user.id).eq("status", "active").maybeSingle();
  if (found.error) throw found.error;
  return found.data ?? "outsider";
}

// 본인은 이번 주 자기 사진만, 총무는 누구의 어느 주든 다룬다.
async function allowed(db: SupabaseClient, me: Member, memberId: string, weekStart: string): Promise<boolean> {
  if (me.role !== "admin") return memberId === me.id && weekStart === thisMonday();
  if (weekStart < "2023-01-02" || weekStart > addDays(thisMonday(), 7)) return false;
  if (memberId === me.id) return true;
  const target = await db.from("members").select("id").eq("id", memberId).maybeSingle();
  if (target.error) throw target.error;
  return !!target.data;
}

/* ---------- 사진 읽기 ---------- */
type Kind = "weight" | "steps";
type Status = "ok" | "unsure" | "unreadable" | "wrong_kind" | "no_reader" | "error";
type Reading = { status: Status; value: number | null; detail: Record<string, unknown> };

const SYSTEM = `You read numbers off photos for a small weight-tracking club. Each request carries one image and says which kind of photo was expected. Report what is actually visible. When a digit is unclear, lower the confidence instead of guessing: a wrong number that looks certain causes more trouble here than an honest "can't tell".

Bathroom scale photos
- Return the weight shown on the scale's display, in kilograms, with exactly the decimals shown (72.4 stays 72.4, 85.33 stays 85.33).
- The photo is usually taken from above while standing on the scale, so the display can be small, rotated, or upside down relative to the image. Read the digits in the display's own orientation.
- Many scales show a smaller second number near the weight, such as room temperature (23.5°C) or body-fat figures. That is not the weight.
- Glare or the edge of the frame can hide a digit. If any digit of the weight is hidden or blurred, say so through confidence.

Samsung Health step screenshots
- The expected screen is the "걸음 수" page on its "7일" tab. It shows a date range such as "8월 23일 - 29일", a large headline number followed by "걸음/일" (the daily average), and a smaller line "총 걸음" with the total for the seven days.
- steps_total is the "총 걸음" figure. The large headline number is the daily average, not the total; report it as steps_daily_average.
- range_start and range_end are the first and last day of the date range shown, written as MM-DD. When the range is written like "8월 23일 - 29일", the month applies to both days.
- If the screenshot shows a single day, the "31일" or "12개월" tab, or a different app, classify it as steps_other or other and leave the step fields null.

Fields
- shows: "scale" for a bathroom scale display, "steps_week" for the 7-day steps screen, "steps_other" for any other step-count screen, "other" for anything else.
- confidence: "high" when every digit of the reported value is clearly legible, "medium" when it is legible but one digit could plausibly be a different digit, "low" when part of the value is a guess.
- note: one short sentence in Korean saying what made the reading uncertain, or an empty string when nothing did.
- Fields that do not apply to the photo are null.`;

const nullable = (type: string) => ({ anyOf: [{ type }, { type: "null" }] });
const SCHEMA = {
  type: "object",
  properties: {
    shows: { type: "string", enum: ["scale", "steps_week", "steps_other", "other"] },
    weight_kg: nullable("number"),
    steps_total: nullable("integer"),
    steps_daily_average: nullable("integer"),
    range_start: nullable("string"),
    range_end: nullable("string"),
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    note: { type: "string" },
  },
  required: ["shows", "weight_kg", "steps_total", "steps_daily_average", "range_start", "range_end", "confidence", "note"],
  additionalProperties: false,
};

type Seen = {
  shows: "scale" | "steps_week" | "steps_other" | "other";
  weight_kg: number | null;
  steps_total: number | null;
  steps_daily_average: number | null;
  range_start: string | null;
  range_end: string | null;
  confidence: "high" | "medium" | "low";
  note: string;
};

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

// 화면에 적힌 "월-일"을 측정 주에 가까운 해의 날짜로 바꾼다.
function nearDate(monthDay: string | null, weekStart: string): string | null {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(monthDay ?? "");
  if (!m) return null;
  const year = Number(weekStart.slice(0, 4));
  let best: string | null = null;
  for (const y of [year - 1, year, year + 1]) {
    const iso = `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    const d = toDate(iso);
    if (Number.isNaN(d.getTime()) || toIso(d) !== iso) continue;
    const gap = Math.abs(d.getTime() - toDate(weekStart).getTime());
    if (best === null || gap < Math.abs(toDate(best).getTime() - toDate(weekStart).getTime())) best = iso;
  }
  return best;
}

// 모델이 본 것을 이 사진 자리에 맞는 결과로 바꾼다.
function judge(kind: Kind, seen: Seen, weekStart: string): Reading {
  const detail: Record<string, unknown> = { confidence: seen.confidence, note: seen.note };
  const sure = seen.confidence === "high";

  if (kind === "weight") {
    if (seen.shows !== "scale") return { status: "wrong_kind", value: null, detail: { ...detail, reason: "not_scale" } };
    const kg = seen.weight_kg;
    if (kg == null || !(kg >= 30 && kg <= 250)) return { status: "unreadable", value: null, detail };
    return { status: sure ? "ok" : "unsure", value: Math.round(kg * 100) / 100, detail };
  }

  if (seen.shows === "steps_other") return { status: "wrong_kind", value: null, detail: { ...detail, reason: "not_week" } };
  if (seen.shows !== "steps_week") return { status: "wrong_kind", value: null, detail: { ...detail, reason: "not_steps" } };
  const total = seen.steps_total;
  if (total == null || !(total >= 0 && total <= 1_000_000)) return { status: "unreadable", value: null, detail };

  let status: Status = sure ? "ok" : "unsure";
  // 하루 평균 × 7 이 총 걸음과 맞는지(반올림 차이까지는 허용).
  const average = seen.steps_daily_average;
  if (average != null && Math.abs(average * 7 - total) > 7) {
    status = "unsure";
    detail.reason = "average";
  }
  // 화면의 7일이 이번 측정일 즈음에 끝나는지.
  const start = nearDate(seen.range_start, weekStart);
  const end = nearDate(seen.range_end, weekStart);
  if (start && end) {
    detail.range = `${start.slice(5).replace("-", ".")}~${end.slice(5).replace("-", ".")}`;
    const lag = Math.round((toDate(end).getTime() - toDate(weekStart).getTime()) / DAY);
    const span = Math.round((toDate(end).getTime() - toDate(start).getTime()) / DAY);
    if (span !== 6 || lag < -2 || lag > 6) {
      status = "unsure";
      detail.reason = "range";
    }
  }
  return { status, value: total, detail };
}

// 비밀 값으로 넣어 둔 API 키. 붙여 넣다 섞인 공백·줄바꿈·보이지 않는 글자는 걷어 낸다.
const INVISIBLE = new Set([0x200b, 0x200c, 0x200d, 0xfeff]);
function readerKey(): string | null {
  const raw = Deno.env.get("ANTHROPIC_API_KEY");
  if (!raw) return null;
  return [...raw].filter((c) => !/\s/.test(c) && !INVISIBLE.has(c.charCodeAt(0))).join("") || null;
}

// 키가 키처럼 생겼는지만 본다. 아니면 로그에 생김새(길이 등)만 남기고 키 내용은 남기지 않는다.
function keyUsable(key: string): boolean {
  if (/^sk-ant-[\x21-\x7E]{20,}$/.test(key)) return true;
  console.error("proof-api reader: key not usable", JSON.stringify({
    length: key.length,
    prefix: key.startsWith("sk-ant-"),
    nonAscii: [...key].filter((c) => c.charCodeAt(0) > 126).length,
  }));
  return false;
}

async function readPhoto(kind: Kind, bytes: Uint8Array, weekStart: string, apiKey: string): Promise<Reading> {
  const client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 });
  let response;
  try {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      // 모델이 안전 이유로 답을 거절하면 같은 요청을 다른 모델로 한 번 더 돌린다.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: toBase64(bytes) } },
          {
            type: "text",
            text: kind === "weight"
              ? "Expected kind: bathroom scale photo."
              : "Expected kind: Samsung Health 걸음 수 screenshot, 7일 tab.",
          },
        ],
      }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      console.error("proof-api reader: key rejected", e.status);
      return { status: "error", value: null, detail: { reason: "auth" } };
    }
    if (e instanceof Anthropic.RateLimitError) {
      console.error("proof-api reader: rate limited");
      return { status: "error", value: null, detail: { reason: "busy" } };
    }
    if (e instanceof Anthropic.APIError) {
      console.error("proof-api reader: api error", e.status, e.message);
      return { status: "error", value: null, detail: { reason: "api" } };
    }
    throw e;
  }

  if (response.stop_reason === "refusal") return { status: "error", value: null, detail: { reason: "refusal" } };
  const text = response.content.find((block) => block.type === "text");
  let seen: Seen;
  try {
    if (!text || text.type !== "text" || response.stop_reason === "max_tokens") throw new Error("no_answer");
    seen = JSON.parse(text.text) as Seen;
  } catch (_) {
    console.error("proof-api reader: answer not usable", response.stop_reason);
    return { status: "error", value: null, detail: { reason: "parse" } };
  }
  const reading = judge(kind, seen, weekStart);
  reading.detail.model = response.model;
  return reading;
}

/* ---------- 요청 처리 ---------- */
const pathOf = (memberId: string, weekStart: string, kind: Kind) => `${memberId}/${weekStart}-${kind}.jpg`;

type Target = { kind: Kind; weekStart: string; memberId: string };

// 어느 회원의 어느 주, 어떤 사진인지 읽고 다뤄도 되는지 본다. 안 되면 돌려줄 답을 준다.
async function targetOf(db: SupabaseClient, me: Member, form: FormData): Promise<Target | Response> {
  const kind = String(form.get("kind") ?? "") as Kind;
  const weekStart = String(form.get("week_start") ?? "");
  const memberId = String(form.get("member_id") ?? "") || me.id;
  if (kind !== "weight" && kind !== "steps") return json(400, { code: "bad_request" });
  if (!isMonday(weekStart) || !/^[0-9a-f-]{36}$/i.test(memberId)) return json(400, { code: "bad_request" });
  if (!(await allowed(db, me, memberId, weekStart))) return json(403, { code: "not_allowed" });
  return { kind, weekStart, memberId };
}

// 올라온 사진 파일을 꺼낸다. 사진이 아니거나 너무 크면 돌려줄 답을 준다.
async function photoOf(form: FormData): Promise<Uint8Array | Response> {
  const image = form.get("image");
  if (!(image instanceof File) || image.size === 0) return json(400, { code: "bad_image" });
  if (image.size > MAX_BYTES) return json(413, { code: "too_big" });
  const bytes = new Uint8Array(await image.arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return json(400, { code: "bad_image" });
  return bytes;
}

// 사진을 한 번 읽는다. 키가 없거나 하루 한도를 넘으면 모델을 부르지 않는다.
async function tryRead(db: SupabaseClient, me: Member, kind: Kind, bytes: Uint8Array, weekStart: string): Promise<Reading> {
  const apiKey = readerKey();
  if (!apiKey) return { status: "no_reader", value: null, detail: {} };
  if (!keyUsable(apiKey)) return { status: "error", value: null, detail: { reason: "key_format" } };
  const quota = await db.rpc("proof_read_check", { p_member: me.id });
  if (quota.error) throw quota.error;
  if (quota.data !== true) return { status: "error", value: null, detail: { reason: "limit" } };
  try {
    return await readPhoto(kind, bytes, weekStart, apiKey);
  } catch (e) {
    console.error("proof-api reader: failed", e instanceof Error ? e.message : e);
    return { status: "error", value: null, detail: { reason: "api" } };
  }
}

async function submit(db: SupabaseClient, me: Member, form: FormData): Promise<Response> {
  const target = await targetOf(db, me, form);
  if (target instanceof Response) return target;
  const { kind, weekStart, memberId } = target;
  const bytes = await photoOf(form);
  if (bytes instanceof Response) return bytes;

  const path = pathOf(memberId, weekStart, kind);
  const stored = await db.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: true });
  if (stored.error) throw stored.error;

  const reading = await tryRead(db, me, kind, bytes, weekStart);
  const saved = await db.from("proof_photos").upsert({
    member_id: memberId,
    week_start: weekStart,
    kind,
    path,
    bytes: bytes.length,
    read_status: reading.status,
    read_value: reading.value,
    read_detail: reading.detail,
    uploaded_by: me.id,
    uploaded_at: new Date().toISOString(),
  }, { onConflict: "member_id,week_start,kind" });
  if (saved.error) throw saved.error;

  return json(200, reading);
}

// 못 읽은 체중계 사진을, 화면이 90도 돌려 보낸 사본으로 한 번 더 읽는다.
// 숫자가 옆으로 누운 사진은 못 읽어도 돌리면 읽히기 때문이다. 보관한 사진은 그대로 두고 읽은 결과만 고친다.
async function reread(db: SupabaseClient, me: Member, form: FormData): Promise<Response> {
  const target = await targetOf(db, me, form);
  if (target instanceof Response) return target;
  const { kind, weekStart, memberId } = target;
  if (kind !== "weight") return json(400, { code: "bad_request" });

  const row = await db.from("proof_photos").select("read_status")
    .eq("member_id", memberId).eq("week_start", weekStart).eq("kind", kind).maybeSingle();
  if (row.error) throw row.error;
  if (!row.data) return json(404, { code: "no_photo" });
  if (row.data.read_status !== "unreadable") return json(409, { code: "not_needed" });
  const bytes = await photoOf(form);
  if (bytes instanceof Response) return bytes;

  const reading = await tryRead(db, me, kind, bytes, weekStart);
  if (reading.value != null) {
    reading.detail.turned = true;
    const saved = await db.from("proof_photos")
      .update({ read_status: reading.status, read_value: reading.value, read_detail: reading.detail })
      .eq("member_id", memberId).eq("week_start", weekStart).eq("kind", kind);
    if (saved.error) throw saved.error;
  }
  return json(200, reading);
}

async function remove(db: SupabaseClient, me: Member, form: FormData): Promise<Response> {
  const target = await targetOf(db, me, form);
  if (target instanceof Response) return target;
  const { kind, weekStart, memberId } = target;

  const gone = await db.storage.from(BUCKET).remove([pathOf(memberId, weekStart, kind)]);
  if (gone.error) throw gone.error;
  const row = await db.from("proof_photos").delete()
    .eq("member_id", memberId).eq("week_start", weekStart).eq("kind", kind);
  if (row.error) throw row.error;
  return json(200, { ok: true });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { code: "method_not_allowed" });

  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const me = await caller(db, req);
    if (me === "none") return json(401, { code: "not_signed_in" });
    if (me === "outsider") return json(403, { code: "not_allowed" });

    let form: FormData;
    try {
      form = await req.formData();
    } catch (_) {
      return json(400, { code: "bad_request" });
    }
    const action = form.get("action");
    if (action === "submit") return await submit(db, me, form);
    if (action === "reread") return await reread(db, me, form);
    if (action === "remove") return await remove(db, me, form);
    return json(400, { code: "unknown_action" });
  } catch (e) {
    console.error("proof-api error", e);
    return json(500, { code: "server_error" });
  }
});
