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

export async function copyText(t: string) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch {
    const ta = document.createElement("textarea");
    ta.value = t; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy"); ta.remove(); return ok;
  }
}
