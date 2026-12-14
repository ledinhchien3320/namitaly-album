import type { AlbumOverview } from "./supabase";

export const customerLink = (slug: string) => `${location.origin}${location.pathname}#/a/${slug}`;

export const dateVN = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" }) : "";

export const nf = (n: number) => n.toLocaleString("vi-VN");

export type Status = { key: "empty" | "submitted" | "selecting" | "delivered" | "new"; label: string };
export function albumStatus(a: AlbumOverview): Status {
  if (a.original_count + a.edited_count === 0) return { key: "empty", label: "Chưa có ảnh" };
  if (a.submitted_at) return { key: "submitted", label: "Khách đã gửi chọn" };
  if (a.selected_count > 0) return { key: "selecting", label: "Khách đang chọn" };
  if (a.edited_count > 0) return { key: "delivered", label: "Đã có ảnh chỉnh" };
  return { key: "new", label: "Chờ khách chọn" };
}

/** What the Copy RAW app has done with this album's picks, for the staff screens. */
export function rawStatus(a: { submitted_at: string | null; nas_folder: string | null; raw_copied_at: string | null; raw_copy_note: string | null }) {
  if (!a.submitted_at) return null;
  if (!a.nas_folder) return { tone: "warn" as const, text: "Chưa có thư mục NAS nên chưa chép RAW" };
  if (!a.raw_copied_at || a.raw_copied_at < a.submitted_at) return { tone: "wait" as const, text: "Chờ app Copy RAW chép" };
  const short = (a.raw_copy_note ?? "").startsWith("Thiếu") || (a.raw_copy_note ?? "").startsWith("Lỗi");
  return { tone: short ? ("warn" as const) : ("ok" as const), text: `${a.raw_copy_note ?? "Đã chép RAW"}, lúc ${dateVN(a.raw_copied_at)}` };
}

export async function copyText(t: string) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch {
    const ta = document.createElement("textarea");
    ta.value = t; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy"); ta.remove(); return ok;
  }
}
