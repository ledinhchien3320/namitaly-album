// notify: tells the studio when a couple submits picks or leaves notes, by Telegram and by browser push.
// Actions:
//   { action: "drain" }                    -> sends what waits in notify_outbox (called by the database; anyone may call it, it only empties the queue)
//   { action: "connect", token? }  (admin) -> checks the bot, finds the chats that messaged it, saves them, sends a hello
//   { action: "test" }             (admin) -> sends a test message to every Telegram chat and every push device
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

type Chat = { id: number; title: string };
type Config = { telegram_token: string | null; telegram_chats: Chat[]; on_submit: boolean; on_comment: boolean };
type Note = { title: string; body: string; url: string };

const tg = async (token: string, method: string, body?: unknown) => {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(j.description ?? `Telegram ${r.status}`);
  return j.result;
};

async function send(db: SupabaseClient, cfg: Config, note: Note) {
  const errors: string[] = [];
  if (cfg.telegram_token) {
    for (const c of cfg.telegram_chats ?? []) {
      try { await tg(cfg.telegram_token, "sendMessage", { chat_id: c.id, text: `${note.title}\n${note.body}\n${note.url}`, disable_web_page_preview: true }); }
      catch (e) { errors.push(`Telegram ${c.title}: ${(e as Error).message}`); }
    }
  }
  if (await initPush(db)) {
    const { data: subs } = await db.from("push_subscriptions").select("endpoint,p256dh,auth");
    for (const s of subs ?? []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note), { TTL: 86400 });
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        // the device unsubscribed or the browser dropped it: forget it
        if (code === 404 || code === 410) await db.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
        else errors.push(`Push: ${(e as Error).message}`);
      }
    }
  }
  return errors;
}

async function drain(db: SupabaseClient) {
  const since = new Date(Date.now() - 86400_000).toISOString();
  const { data: waiting } = await db.from("notify_outbox").select("id").is("sent_at", null).gte("created_at", since).limit(200);
  if (!waiting?.length) return { sent: 0 };
  // claim first, so the database trigger and the two-minute timer never send the same row twice
  const { data: rows } = await db.from("notify_outbox").update({ sent_at: new Date().toISOString() })
    .in("id", waiting.map((w) => w.id)).is("sent_at", null).select("id,kind,album_id");
  if (!rows?.length) return { sent: 0 };

  const { data: cfg } = await db.from("notify_config").select("*").eq("id", 1).single();
  const config = (cfg ?? { telegram_chats: [], on_submit: true, on_comment: true, telegram_token: null }) as Config;
  const groups = new Map<string, { kind: string; album_id: string; ids: number[] }>();
  for (const r of rows) {
    const k = r.kind + ":" + r.album_id;
    if (!groups.has(k)) groups.set(k, { kind: r.kind, album_id: r.album_id, ids: [] });
    groups.get(k)!.ids.push(r.id);
  }

  let sent = 0;
  for (const g of groups.values()) {
    if ((g.kind === "submitted" && !config.on_submit) || (g.kind === "comment" && !config.on_comment)) continue;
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
    const errors = await send(db, config, note);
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

  // everything else is for the studio's admin only
  const auth = req.headers.get("Authorization") ?? "";
  const asUser = createClient(SB_URL, ANON, { global: { headers: { Authorization: auth } } });
  const { data: isAdmin } = await asUser.rpc("is_admin");
  if (isAdmin !== true) return json({ error: "Chỉ quản lý mới làm được việc này." }, 403);

  const { data: cfgRow } = await db.from("notify_config").select("*").eq("id", 1).single();
  const cfg = cfgRow as Config;

  if (action === "connect") {
    const token = (body.token ?? cfg.telegram_token ?? "").trim();
    if (!token) return json({ error: "Chưa có mã bot." }, 400);
    let bot: { username: string };
    try { bot = await tg(token, "getMe"); } catch { return json({ error: "Mã bot không đúng. Copy lại mã BotFather gửi." }, 400); }
    const updates = await tg(token, "getUpdates", { allowed_updates: ["message", "my_chat_member", "channel_post"] }).catch(() => []);
    const found = new Map<number, Chat>((cfg.telegram_chats ?? []).map((c) => [c.id, c]));
    for (const u of updates as Record<string, { chat?: { id: number; title?: string; first_name?: string; last_name?: string; username?: string } }>[]) {
      const chat = u.message?.chat ?? u.my_chat_member?.chat ?? u.channel_post?.chat;
      if (chat) found.set(chat.id, { id: chat.id, title: chat.title ?? ([chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || String(chat.id)) });
    }
    const chats = [...found.values()];
    await db.from("notify_config").update({ telegram_token: token, telegram_chats: chats, updated_at: new Date().toISOString() }).eq("id", 1);
    for (const c of chats) {
      await tg(token, "sendMessage", { chat_id: c.id, text: "Đã kết nối với web album Namitaly. Khi khách gửi lựa chọn hoặc để lại ghi chú, tin sẽ về đây." }).catch(() => {});
    }
    return json({ bot: bot.username, chats });
  }

  if (action === "test") {
    const errors = await send(db, cfg, { title: "Thử thông báo", body: "Web album Namitaly gửi tin này để kiểm tra. Bạn nhận được là đã chạy.", url: SITE });
    return json({ ok: errors.length === 0, errors });
  }

  return json({ error: "unknown action" }, 400);
});
