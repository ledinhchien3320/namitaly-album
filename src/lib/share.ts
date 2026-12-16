import { img, qualityWidth } from "./drive";

type Q = "full" | "2048" | "1000";

/**
 * Phones that can hand image files to the system share sheet get "Lưu hình ảnh" / "Save image",
 * which puts the photo straight into the camera roll instead of the Files app.
 */
export const canSaveToPhotos: boolean = (() => {
  try {
    if (typeof navigator.canShare !== "function") return false;
    const probe = new File([new Blob([""], { type: "image/jpeg" })], "a.jpg", { type: "image/jpeg" });
    return navigator.canShare({ files: [probe] }) && matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
})();

/** How many photos go into one share sheet: big originals strain a phone's memory. */
export const batchSize = (q: Q) => (q === "full" ? 8 : q === "2048" ? 15 : 25);

export async function fetchPhoto(driveId: string, name: string, q: Q, signal?: AbortSignal): Promise<File> {
  const r = await fetch(img(driveId, qualityWidth(q)), { signal });
  if (!r.ok) throw new Error("Không tải được ảnh (" + r.status + ")");
  const blob = await r.blob();
  return new File([blob], name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
}

export async function fetchPhotos(
  items: { id: string; name: string }[], q: Q, onTick: () => void, signal?: AbortSignal,
): Promise<File[]> {
  const out: (File | null)[] = new Array(items.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fetchPhoto(items[i].id, items[i].name, q, signal); } catch (e) { if (signal?.aborted) throw e; }
      onTick();
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out.filter((f): f is File => f !== null);
}

/**
 * done: the sheet closed after sharing; cancel: the visitor closed it; blocked: the browser wants a fresh tap
 * (Safari only allows the sheet right after a touch, and a long download uses that window up).
 */
export async function sharePhotos(files: File[]): Promise<"done" | "cancel" | "blocked"> {
  try {
    await navigator.share({ files });
    return "done";
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === "AbortError") return "cancel";
    if (name === "NotAllowedError") return "blocked";
    throw e;
  }
}
