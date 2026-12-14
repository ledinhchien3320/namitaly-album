import JSZip from "jszip";

/** Google serves any publicly shared Drive image at a chosen width; =s0 is the untouched original. */
export const img = (driveId: string, w: number | "full") =>
  `https://lh3.googleusercontent.com/d/${driveId}=${w === "full" ? "s0" : `w${w}`}`;

export const qualityWidth = (q: "full" | "2048" | "1000"): number | "full" => (q === "full" ? "full" : Number(q));

export const driveFolderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;

function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

export async function downloadOne(driveId: string, name: string, q: "full" | "2048" | "1000") {
  const r = await fetch(img(driveId, qualityWidth(q)));
  if (!r.ok) throw new Error("Không tải được ảnh (" + r.status + ")");
  save(await r.blob(), name.replace(/\.[^.]+$/, "") + ".jpg");
}

/**
 * Fetches a few at a time into ZIP files. Full-size wedding JPEGs run 10–30 MB, so large sets are split
 * into parts that a phone's memory can hold. onProgress(done, total).
 */
export async function downloadZip(
  items: { drive_id: string; name: string }[], zipName: string, q: "full" | "2048" | "1000",
  onProgress: (done: number, total: number) => void, signal?: AbortSignal,
) {
  const per = q === "full" ? 40 : q === "2048" ? 150 : 400;
  const parts = Math.ceil(items.length / per);
  let done = 0;
  for (let p = 0; p < parts; p++) {
    const name = parts > 1 ? `${zipName} (phần ${p + 1} của ${parts})` : zipName;
    await zipPart(items.slice(p * per, (p + 1) * per), name, q, () => onProgress(++done, items.length), signal);
  }
}

async function zipPart(
  items: { drive_id: string; name: string }[], zipName: string, q: "full" | "2048" | "1000",
  tick: () => void, signal?: AbortSignal,
) {
  const zip = new JSZip();
  const queue = [...items];
  const worker = async () => {
    while (queue.length) {
      if (signal?.aborted) throw new DOMException("aborted", "AbortError");
      const it = queue.shift()!;
      const r = await fetch(img(it.drive_id, qualityWidth(q)), { signal });
      if (r.ok) zip.file(it.name.replace(/\.[^.]+$/, "") + ".jpg", await r.blob(), { binary: true });
      tick();
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
  save(blob, zipName.replace(/[\\/:*?"<>|]+/g, " ").trim() + ".zip");
}

/** Fades a thumbnail in once its bytes arrive; also catches images the browser had cached before React attached onLoad. */
export const fadeIn = {
  onLoad: (e: { currentTarget: HTMLImageElement }) => e.currentTarget.classList.add("is-loaded"),
  ref: (el: HTMLImageElement | null) => { if (el?.complete && el.naturalWidth) el.classList.add("is-loaded"); },
};
