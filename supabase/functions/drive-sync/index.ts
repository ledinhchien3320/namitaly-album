// drive-sync: reads public Google Drive folders and keeps the photos table in step.
// Actions:
//   { action: "inspect", link }      -> { id, name, images }   (check a folder link before saving)
//   { action: "sync", album_id }     -> { original, edited, removed }
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const KEY = Deno.env.get("GOOGLE_API_KEY") ?? "";
const IMAGE_MIME = /^image\/(jpeg|png|webp|heic|heif)$/i;

export function folderIdFrom(link: string): string | null {
  const s = link.trim();
  const m = s.match(/folders\/([A-Za-z0-9_-]{10,})/) || s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{10,}$/.test(s)) return s;
  return null;
}

async function drive(path: string, params: Record<string, string>) {
  const u = new URL(`https://www.googleapis.com/drive/v3/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("key", KEY);
  u.searchParams.set("supportsAllDrives", "true");
  const r = await fetch(u);
  const body = await r.json();
  if (!r.ok) {
    const msg = body?.error?.message ?? r.statusText;
    if (r.status === 404) throw new Error("Không mở được thư mục Drive. Hãy bật chia sẻ 'Bất kỳ ai có đường liên kết'.");
    if (r.status === 403) throw new Error("Google từ chối: " + msg);
    throw new Error(msg);
  }
  return body;
}

type DriveFile = { id: string; name: string; mimeType: string; size?: string; imageMediaMetadata?: { width?: number; height?: number; time?: string } };

// Without an API key: Drive's public embed page lists a shared folder's files (no sizes or dimensions).
async function listImagesNoKey(folderId: string): Promise<DriveFile[]> {
  const r = await fetch(`https://drive.google.com/embeddedfolderview?id=${folderId}`, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error("Không mở được thư mục Drive. Hãy bật chia sẻ 'Bất kỳ ai có đường liên kết'.");
  const html = await r.text();
  const out: DriveFile[] = [];
  const re = /<div class="flip-entry" id="entry-([A-Za-z0-9_-]{20,})"[\s\S]*?<a href="([^"]+)"[\s\S]*?<div class="flip-entry-title">([^<]+)<\/div>/g;
  for (const m of html.matchAll(re)) {
    const [, id, href, rawName] = m;
    if (href.includes("/folders/")) continue;
    const name = rawName.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
    const ext = name.split(".").pop()?.toLowerCase() ?? "";
    if (!["jpg", "jpeg", "png", "webp", "heic", "heif"].includes(ext)) continue;
    out.push({ id, name, mimeType: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext.startsWith("hei") ? "image/heic" : "image/jpeg" });
  }
  return out;
}

async function folderNameNoKey(folderId: string): Promise<string> {
  const r = await fetch(`https://drive.google.com/embeddedfolderview?id=${folderId}`, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error("Không mở được thư mục Drive. Hãy bật chia sẻ 'Bất kỳ ai có đường liên kết'.");
  const t = (await r.text()).match(/<title>([^<]*)<\/title>/);
  return t ? t[1].trim() : folderId;
}

async function listImages(folderId: string): Promise<DriveFile[]> {
  if (!KEY) return listImagesNoKey(folderId);
  const out: DriveFile[] = [];
  let pageToken = "";
  do {
    const params: Record<string, string> = {
      q: `'${folderId}' in parents and trashed = false`,
      fields: "nextPageToken, files(id,name,mimeType,size,imageMediaMetadata(width,height,time))",
      pageSize: "1000",
      includeItemsFromAllDrives: "true",
    };
    if (pageToken) params.pageToken = pageToken;
    const page = await drive("files", params);
    for (const f of page.files ?? []) if (IMAGE_MIME.test(f.mimeType)) out.push(f);
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);
  return out;
}

const baseName = (n: string) => n.replace(/\.[^.]+$/, "").trim().toLowerCase();
const exifTime = (t?: string) => {
  if (!t) return null;
  const m = t.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+07:00` : null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: staff } = await sb.rpc("is_staff");
  if (!staff) return json({ error: "Bạn không có quyền." }, 403);

  let body: { action?: string; link?: string; album_id?: string };
  try { body = await req.json(); } catch { return json({ error: "Bad JSON" }, 400); }

  try {
    if (body.action === "inspect") {
      const id = folderIdFrom(body.link ?? "");
      if (!id) return json({ error: "Link Drive không hợp lệ." }, 400);
      let name: string;
      if (KEY) {
        const meta = await drive(`files/${id}`, { fields: "id,name,mimeType" });
        if (meta.mimeType !== "application/vnd.google-apps.folder") return json({ error: "Link này không phải thư mục." }, 400);
        name = meta.name;
      } else name = await folderNameNoKey(id);
      const files = await listImages(id);
      return json({ id, name, images: files.length, keyless: !KEY });
    }

    if (body.action === "sync") {
      const { data: album, error } = await sb.from("albums").select("*").eq("id", body.album_id).single();
      if (error || !album) return json({ error: "Không tìm thấy album." }, 404);

      const seen = new Set<string>();
      const rows: Record<string, unknown>[] = [];
      const counts = { original: 0, edited: 0, removed: 0 };
      for (const kind of ["original", "edited"] as const) {
        const ids: string[] = kind === "original" ? album.original_folder_ids : album.edited_folder_ids;
        for (const fid of ids ?? []) {
          if (!/^[A-Za-z0-9_-]{10,}$/.test(fid)) continue; // the id goes into a Drive query string
          const files = await listImages(fid);
          // an empty answer usually means the folder lost its sharing; never wipe an album on that
          if (files.length === 0) throw new Error(`Thư mục ${kind === "original" ? "ảnh gốc" : "ảnh chỉnh"} không có ảnh hoặc chưa bật chia sẻ "Bất kỳ ai có đường liên kết".`);
          for (const f of files) {
            if (seen.has(f.id)) continue;
            seen.add(f.id);
            counts[kind]++;
            rows.push({
              album_id: album.id, kind, drive_id: f.id, name: f.name, base_name: baseName(f.name), mime: f.mimeType,
              size: f.size ? Number(f.size) : null,
              width: f.imageMediaMetadata?.width ?? null, height: f.imageMediaMetadata?.height ?? null,
              taken_at: exifTime(f.imageMediaMetadata?.time),
            });
          }
        }
      }
      for (let i = 0; i < rows.length; i += 500) {
        const { error: e } = await sb.from("photos").upsert(rows.slice(i, i + 500), { onConflict: "album_id,drive_id" });
        if (e) throw new Error(e.message);
      }
      // PostgREST caps a response at 1000 rows, so page through
      const existing: { id: string; drive_id: string }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error: e } = await sb.from("photos").select("id,drive_id").eq("album_id", album.id)
          .order("id").range(from, from + 999);
        if (e) throw new Error(e.message);
        existing.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      const gone = existing.filter((p) => !seen.has(p.drive_id)).map((p) => p.id);
      for (let i = 0; i < gone.length; i += 200) { // ids travel in the URL; keep it short
        await sb.from("photos").delete().in("id", gone.slice(i, i + 200));
      }
      counts.removed = gone.length;

      const patch: Record<string, unknown> = { last_synced_at: new Date().toISOString(), sync_error: null };
      if (!album.cover_photo_id || gone.includes(album.cover_photo_id)) {
        const { data: first } = await sb.from("photos").select("id").eq("album_id", album.id)
          // "edited" sorts before "original": a retouched cover looks better
          .order("kind", { ascending: true }).order("name").limit(1).maybeSingle();
        patch.cover_photo_id = first?.id ?? null;
      }
      await sb.from("albums").update(patch).eq("id", album.id);
      return json(counts);
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (body.album_id) await sb.from("albums").update({ sync_error: msg }).eq("id", body.album_id);
    return json({ error: msg }, 502);
  }
});
