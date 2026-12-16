import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

/** One selection category of an album, with how many photos the package includes. */
export type AlbumCategory = { key: string; name: string; quota: number };
export type StudioCategory = { key: string; name: string };
export type Package = { id: string; name: string; quotas: Record<string, number>; sort: number };

export type Album = {
  id: string; slug: string; title: string;
  original_folder_ids: string[]; edited_folder_ids: string[];
  password: string | null; max_selections: number | null; allow_download: boolean;
  download_quality: "full" | "2048" | "1000"; notes: string | null; cover_photo_id: string | null;
  expires_at: string | null; submitted_at: string | null; last_synced_at: string | null; sync_error: string | null;
  nas_folder: string | null; raw_copied_at: string | null; raw_copy_note: string | null;
  categories: AlbumCategory[] | null; package_name: string | null;
  created_at: string; updated_at: string;
};
export type AlbumOverview = Album & {
  original_count: number; edited_count: number; selected_count: number; liked_count: number;
  comment_count: number; cover_drive_id: string | null;
};
export type Photo = { id: string; album_id: string; kind: "original" | "edited"; drive_id: string; name: string; base_name: string; width: number | null; height: number | null; hidden: boolean };
export type Comment = { id: string; album_id: string; base_name: string; author: "customer" | "studio"; author_name: string | null; body: string; created_at: string };

/** Calls the drive-sync edge function and turns its error body into a readable message. */
export async function driveSync<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("drive-sync", { body });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep msg */ }
    throw new Error(msg);
  }
  return data as T;
}

/** PostgREST returns at most 1000 rows; this pages until done. */
export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

export async function notifyCall<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("notify", { body });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep msg */ }
    throw new Error(msg);
  }
  return data as T;
}
