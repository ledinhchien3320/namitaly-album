// Pure helpers for the "Lọc ảnh" tool and Drive links. Kept free of the DOM so they are tested.

export const RAW_EXT = ["cr2", "cr3", "nef", "nrw", "arw", "raf", "orf", "rw2", "dng", "pef", "srw", "3fr", "iiq"];
export const JPG_EXT = ["jpg", "jpeg", "png", "heic", "heif", "tif", "tiff", "webp"];
const IMAGE_EXT = new Set([...RAW_EXT, ...JPG_EXT, "xmp"]);

export type ExtChoice = "all" | "raw" | "jpg" | string; // or one exact extension like "cr3"

export function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i + 1).toLowerCase();
}

export function stem(name: string): string {
  const i = name.lastIndexOf(".");
  return (i <= 0 ? name : name.slice(0, i)).trim().toLowerCase();
}

/** One code per token; a pasted ".JPG" is dropped so the RAW of the same name is still found. */
export function parseCodes(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\s,;]+/)) {
    const t = raw.trim();
    if (!t) continue;
    const code = IMAGE_EXT.has(extOf(t)) ? stem(t) : t.toLowerCase();
    if (!seen.has(code)) { seen.add(code); out.push(code); }
  }
  return out;
}

function extAllowed(ext: string, choice: ExtChoice): boolean {
  if (!IMAGE_EXT.has(ext)) return false;
  if (choice === "all") return true;
  if (choice === "raw") return RAW_EXT.includes(ext) || ext === "xmp";
  if (choice === "jpg") return JPG_EXT.includes(ext);
  return ext === choice.toLowerCase();
}

export function matchFiles(codes: string[], fileNames: string[], opt: { ext: ExtChoice; last4: boolean }) {
  const wanted = new Set(codes);
  const wantedTail = new Map(codes.map((c) => [c.slice(-4), c]));
  const hit = new Set<string>();
  const matched: string[] = [];
  for (const name of fileNames) {
    if (!extAllowed(extOf(name), opt.ext)) continue;
    const s = stem(name);
    let code: string | undefined = wanted.has(s) ? s : undefined;
    if (!code && opt.last4) code = wantedTail.get(s.slice(-4));
    if (code) { matched.push(name); hit.add(code); }
  }
  return { matched, missing: codes.filter((c) => !hit.has(c)) };
}

export function folderIdFrom(link: string): string | null {
  const s = link.trim();
  const m = s.match(/folders\/([A-Za-z0-9_-]{10,})/) || s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{25,}$/.test(s)) return s;
  return null;
}
