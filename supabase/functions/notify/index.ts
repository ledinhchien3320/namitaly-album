// notify: tells the studio by browser push when a couple submits picks or leaves notes.
// Actions:
//   { action: "drain" }          -> sends what waits in notify_outbox (called by the database; anyone may call it, it only empties the queue)
//   { action: "test" }   (staff) -> sends a test notification to the caller's own devices
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SITE = "https://ledinhchien3320.github.io/namitaly-album/";
const VAPID_PUBLIC = "BM6uGL46nZp7F5DXFjeBSh0FfXqydtOG_ozYjF1HATZ0W-d6uqKzWp1U4M332_yOaaIKx3ApIaKgKfic8JmUgrc";
// the private half lives in a table only the service role can read, so it never sits in the public repo
let pushReady: boolean | null = null;
async function initPush(db: SupabaseClient) {
  if (pushReady !== null) return pushReady;
  const { data } = await db.from("notify_secrets").select("value").eq("name", "vapid_private").maybeSingle();
  pushReady = Boolean(data?.value);
  if (pushReady) webpush.setVapidDetails("mailto:thelastone3320@gmail.com", VAPID_PUBLIC, data!.value);
  return pushReady;
}

type Note = { title: string; body: string; url: string };

async function send(db: SupabaseClient, note: Note, userId?: string) {
  const errors: string[] = [];
  if (!(await initPush(db))) return { devices: 0, errors: ["Máy chủ chưa có khoá gửi thông báo."] };
  let q = db.from("push_subscriptions").select("endpoint,p256dh,auth");
  if (userId) q = q.eq("user_id", userId);
  const { data: subs } = await q;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note), { TTL: 86400 });
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      // the device unsubscribed or the browser dropped it: forget it
      if (code === 404 || code === 410) await db.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
      else errors.push((e as Error).message);
    }
  }
  return { devices: subs?.length ?? 0, errors };
}

async function drain(db: SupabaseClient) {
  const since = new Date(Date.now() - 86400_000).toISOString();
  const { data: waiting } = await db.from("notify_outbox").select("id").is("sent_at", null).gte("created_at", since).limit(200);
  if (!waiting?.length) return { sent: 0 };
  // claim first, so the database trigger and the two-minute timer never send the same row twice
  const { data: rows } = await db.from("notify_outbox").update({ sent_at: new Date().toISOString() })
    .in("id", waiting.map((w) => w.id)).is("sent_at", null).select("id,kind,album_id");
  if (!rows?.length) return { sent: 0 };

  const groups = new Map<string, { kind: string; album_id: string; ids: number[] }>();
  for (const r of rows) {
    const k = r.kind + ":" + r.album_id;
    if (!groups.has(k)) groups.set(k, { kind: r.kind, album_id: r.album_id, ids: [] });
    groups.get(k)!.ids.push(r.id);
  }

  let sent = 0;
  for (const g of groups.values()) {
    const { data: a } = await db.from("albums").select("id,title,categories,package_name").eq("id", g.album_id).single();
    if (!a) continue;
    const url = `${SITE}#/album/${a.id}`;
    let note: Note;
    if (g.kind === "submitted") {
      const { data: marks } = await db.from("marks").select("category").eq("album_id", a.id).eq("selected", true);
      const cats = (a.categories ?? []) as { key: string; name: string; quota: number }[];
      const body = cats.length
        ? cats.map((c) => `${c.name}: ${(marks ?? []).filter((m) => m.category === c.key).length}/${c.quota}`).join(", ")
        : `${(marks ?? []).length} ảnh đã chọn`;
      note = { title: `Khách đã gửi lựa chọn: ${a.title}`, body, url };
    } else {
      note = { title: `Ghi chú mới: ${a.title}`, body: `Khách vừa để lại ${g.ids.length} ghi chú trên ảnh.`, url };
    }
    const { errors } = await send(db, note);
    if (errors.length) await db.from("notify_outbox").update({ error: errors.join("; ").slice(0, 500) }).in("id", g.ids);
    sent++;
  }
  return { sent };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(SB_URL, SERVICE);
  let body: { action?: string; token?: string } = {};
  try { body = await req.json(); } catch { /* empty body means drain */ }
  const action = body.action ?? "drain";

  if (action === "drain") return json(await drain(db));

  if (action === "test") {
    const auth = req.headers.get("Authorization") ?? "";
    const asUser = createClient(SB_URL, ANON, { global: { headers: { Authorization: auth } } });
    const [{ data: isStaff }, { data: who }] = await Promise.all([asUser.rpc("is_staff"), asUser.auth.getUser()]);
    if (isStaff !== true || !who.user) return json({ error: "Chỉ nhân viên của tiệm mới gửi thử được." }, 403);
    const r = await send(db, { title: "Thử thông báo", body: "Web album Namitaly gửi tin này để kiểm tra. Bạn nhận được là đã chạy.", url: SITE }, who.user.id);
    return json({ ok: r.errors.length === 0, ...r });
  }

  return json({ error: "unknown action" }, 400);
});
