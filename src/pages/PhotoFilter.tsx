import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { fetchAll, supabase } from "../lib/supabase";
import { matchFiles, parseCodes, RAW_EXT, type ExtChoice } from "../lib/match";

// File System Access API: Chrome and Edge on Windows/Mac. Typed loosely; TS's DOM lib lacks the picker.
type DirHandle = FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle>; queryPermission?: (o: object) => Promise<string>; requestPermission?: (o: object) => Promise<string> };
type Picker = (o?: { mode?: "read" | "readwrite"; id?: string }) => Promise<DirHandle>;
const picker = (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;

const DEST_DEFAULT = "ANH_LOC";

async function scan(dir: DirHandle, depth: number, out: { name: string; handle: FileSystemFileHandle; dir: DirHandle }[]) {
  for await (const h of dir.values()) {
    if (h.kind === "file") out.push({ name: h.name, handle: h as FileSystemFileHandle, dir });
    else if (depth > 0 && h.name !== DEST_DEFAULT && !h.name.startsWith(".")) await scan(h as DirHandle, depth - 1, out);
  }
  return out;
}

type AlbumOpt = { id: string; title: string };

export default function PhotoFilter() {
  const [params] = useSearchParams();
  const [albums, setAlbums] = useState<AlbumOpt[]>([]);
  const [albumId, setAlbumId] = useState(params.get("album") ?? "");
  const [source, setSource] = useState<"chon" | "thich">(params.get("loai") === "thich" ? "thich" : "chon");
  const [text, setText] = useState("");
  const [notes, setNotes] = useState<Map<string, string[]>>(new Map());
  const [ext, setExt] = useState<ExtChoice>("raw");
  const [last4, setLast4] = useState(false);
  const [writeNotes, setWriteNotes] = useState(true);
  const [srcDir, setSrcDir] = useState<DirHandle | null>(null);
  const [destDir, setDestDir] = useState<DirHandle | null>(null);
  const [folderOf, setFolderOf] = useState<Map<string, string>>(new Map());
  const [files, setFiles] = useState<{ name: string; handle: FileSystemFileHandle; dir: DirHandle }[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [run, setRun] = useState<{ done: number; total: number; skipped: number; failed: string[]; finished: boolean } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    supabase.from("albums").select("id,title").order("created_at", { ascending: false }).limit(500)
      .then(({ data }) => setAlbums((data as AlbumOpt[]) ?? []));
  }, []);

  // pull the customer's picks from the album; codes are the original file names without extension
  useEffect(() => {
    if (!albumId) return;
    (async () => {
      const [marks, photos, comments, alb] = await Promise.all([
        fetchAll<{ base_name: string; liked: boolean; selected: boolean; category: string | null }>((f, t) => supabase.from("marks").select("base_name,liked,selected,category").eq("album_id", albumId).range(f, t)),
        fetchAll<{ base_name: string; name: string; kind: string }>((f, t) => supabase.from("photos").select("base_name,name,kind").eq("album_id", albumId).range(f, t)),
        fetchAll<{ base_name: string; body: string; author: string }>((f, t) => supabase.from("comments").select("base_name,body,author").eq("album_id", albumId).eq("author", "customer").order("created_at").range(f, t)),
        supabase.from("albums").select("categories").eq("id", albumId).single(),
      ]);
      const nameOf = new Map<string, string>();
      for (const p of photos) if (p.kind === "original" || !nameOf.has(p.base_name)) nameOf.set(p.base_name, p.name.replace(/\.[^.]+$/, ""));
      const bases = marks.filter((m) => (source === "chon" ? m.selected : m.liked)).map((m) => m.base_name).sort();
      setText(bases.map((b) => nameOf.get(b) ?? b).join("\n"));
      // picks in a category album go into one sub-folder per category (Ảnh album, Ảnh phóng, …)
      const cats = (alb.data?.categories as { key: string; name: string }[] | null) ?? [];
      const fo = new Map<string, string>();
      if (source === "chon" && cats.length) {
        for (const m of marks) {
          const c = cats.find((x) => x.key === m.category);
          if (m.selected && c) fo.set((nameOf.get(m.base_name) ?? m.base_name).toLowerCase(), c.name.replace(/[\\/:*?"<>|]/g, " ").trim());
        }
      }
      setFolderOf(fo);
      const n = new Map<string, string[]>();
      for (const c of comments) n.set(c.base_name, [...(n.get(c.base_name) ?? []), c.body]);
      setNotes(n);
    })();
  }, [albumId, source]);

  const codes = useMemo(() => parseCodes(text), [text]);
  const result = useMemo(() => (files ? matchFiles(codes, files.map((f) => f.name), { ext, last4 }) : null), [files, codes, ext, last4]);

  const pickSource = async () => {
    setError("");
    try {
      const d = await picker!({ mode: "readwrite", id: "nmt-src" });
      setSrcDir(d); setFiles(null); setRun(null); setScanning(true);
      setFiles(await scan(d, 2, []));
    } catch (e) { if ((e as Error).name !== "AbortError") setError((e as Error).message); }
    setScanning(false);
  };
  const pickDest = async () => {
    try { setDestDir(await picker!({ mode: "readwrite", id: "nmt-dest" })); } catch { /* cancelled */ }
  };

  const go = async () => {
    if (!srcDir || !files || !result) return;
    setError("");
    try {
      const dest = destDir ?? (await srcDir.getDirectoryHandle(DEST_DEFAULT, { create: true }) as DirHandle);
      const existing = new Set<string>();
      for await (const h of dest.values()) existing.add(h.name);
      const subdirs = new Map<string, DirHandle>();
      const dirFor = async (name: string): Promise<[DirHandle, string]> => {
        const folder = folderOf.get(name.replace(/\.[^.]+$/, "").toLowerCase());
        if (!folder) return [dest, ""];
        if (!subdirs.has(folder)) {
          const d = await dest.getDirectoryHandle(folder, { create: true }) as DirHandle;
          for await (const h of d.values()) existing.add(folder + "/" + h.name);
          subdirs.set(folder, d);
        }
        return [subdirs.get(folder)!, folder + "/"];
      };
      const todo = files.filter((f) => result.matched.includes(f.name));
      const state = { done: 0, total: todo.length, skipped: 0, failed: [] as string[], finished: false };
      setRun({ ...state });
      for (const f of todo) {
        const [dir, prefix] = await dirFor(f.name);
        if (existing.has(prefix + f.name)) state.skipped++;
        else {
          try {
            const file = await f.handle.getFile();
            const out = await dir.getFileHandle(f.name, { create: true });
            const w = await (out as FileSystemFileHandle & { createWritable(): Promise<WritableStream> }).createWritable();
            await file.stream().pipeTo(w);
            existing.add(prefix + f.name);
          } catch { state.failed.push(f.name); }
        }
        state.done++;
        setRun({ ...state });
      }
      if (writeNotes && notes.size) {
        for (const [base, bodies] of notes) {
          const hit = todo.find((f) => f.name.replace(/\.[^.]+$/, "").toLowerCase() === base);
          if (!hit) continue;
          const [dir] = await dirFor(hit.name);
          const out = await dir.getFileHandle(hit.name.replace(/\.[^.]+$/, "") + "_ghichu.txt", { create: true });
          const w = await (out as FileSystemFileHandle & { createWritable(): Promise<FileSystemWritableFileStream> }).createWritable();
          await w.write(bodies.join("\n---\n")); await w.close();
        }
      }
      state.finished = true;
      setRun({ ...state });
    } catch (e) { setError((e as Error).message); }
  };

  if (!picker) {
    return (
      <main className="container page narrow">
        <h1>Lọc ảnh</h1>
        <div className="state"><p>Công cụ này cần Chrome hoặc Edge trên máy tính để đọc và chép file trong thư mục (kể cả ổ NAS đã gắn vào máy). Mở trang này bằng Chrome hoặc Edge nhé.</p></div>
      </main>
    );
  }

  return (
    <main className="container page narrow">
      <h1>Lọc ảnh</h1>
      <p className="muted">Chép đúng file RAW hoặc JPG khách đã chọn sang thư mục riêng cho hậu kỳ. Chỉ chép, không xoá hay di chuyển file gốc.</p>

      <section className="step">
        <h2>1. Danh sách ảnh</h2>
        <div className="row">
          <label className="field grow">
            <span>Lấy từ album</span>
            <select value={albumId} onChange={(e) => setAlbumId(e.target.value)}>
              <option value="">Tự dán danh sách</option>
              {albums.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
            </select>
          </label>
          {albumId && (
            <div className="segmented" role="radiogroup" aria-label="Loại ảnh">
              <label><input type="radio" checked={source === "chon"} onChange={() => setSource("chon")} /><span>Đã chọn</span></label>
              <label><input type="radio" checked={source === "thich"} onChange={() => setSource("thich")} /><span>Đã thích</span></label>
            </div>
          )}
        </div>
        <label className="field">
          <span>Mã ảnh, mỗi dòng một mã <span className="muted">({codes.length} mã)</span></span>
          <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={"KIM00003\nKIM00004"} spellCheck={false} />
        </label>
      </section>

      <section className="step">
        <h2>2. Thư mục</h2>
        <div className="row">
          <button className="btn" onClick={pickSource}>{srcDir ? `Nguồn: ${srcDir.name}` : "Chọn thư mục ảnh gốc"}</button>
          {scanning && <span className="muted small" role="status">Đang đọc thư mục…</span>}
          {files && !scanning && <span className="muted small">{files.length.toLocaleString("vi-VN")} file (đọc cả 2 cấp thư mục con)</span>}
        </div>
        <div className="row">
          <button className="btn btn-quiet" onClick={pickDest}>{destDir ? `Đích: ${destDir.name}` : `Đích: thư mục ${DEST_DEFAULT} trong thư mục nguồn`}</button>
          {destDir && <button className="link-btn small" onClick={() => setDestDir(null)}>Dùng {DEST_DEFAULT}</button>}
        </div>
      </section>

      <section className="step">
        <h2>3. Loại file</h2>
        <div className="segmented" role="radiogroup" aria-label="Loại file">
          {([["raw", "RAW"], ["jpg", "JPG"], ["all", "Tất cả"]] as const).map(([v, l]) => (
            <label key={v}><input type="radio" checked={ext === v} onChange={() => setExt(v)} /><span>{l}</span></label>
          ))}
          <select aria-label="Một đuôi cụ thể" value={["raw", "jpg", "all"].includes(ext) ? "" : ext} onChange={(e) => setExt(e.target.value || "raw")}>
            <option value="">Đuôi cụ thể</option>
            {RAW_EXT.map((x) => <option key={x} value={x}>.{x.toUpperCase()}</option>)}
          </select>
        </div>
        <label className="check"><input type="checkbox" checked={last4} onChange={(e) => setLast4(e.target.checked)} /><span>Khớp 4 ký tự cuối (khi khách gửi mã bị cắt ngắn)</span></label>
        {notes.size > 0 && <label className="check"><input type="checkbox" checked={writeNotes} onChange={(e) => setWriteNotes(e.target.checked)} /><span>Tạo file ghi chú .txt cạnh ảnh có bình luận của khách ({notes.size} ảnh)</span></label>}
      </section>

      {result && (
        <section className="step result" aria-live="polite">
          <p><strong className="num">{result.matched.length.toLocaleString("vi-VN")}</strong> file khớp với {codes.length - result.missing.length}/{codes.length} mã.</p>
          {result.missing.length > 0 && (
            <details>
              <summary>{result.missing.length} mã không tìm thấy file</summary>
              <p className="small mono-list">{result.missing.join(", ")}</p>
            </details>
          )}
        </section>
      )}

      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button className="btn btn-primary" onClick={go} disabled={!result || result.matched.length === 0 || (run !== null && !run.finished)}>
          {run && !run.finished ? `Đang chép ${run.done}/${run.total}` : "Chép file"}
        </button>
      </div>
      {run?.finished && (
        <p className="form-ok" role="status">
          Xong: chép {run.total - run.skipped - run.failed.length} file vào {destDir?.name ?? `${srcDir?.name}/${DEST_DEFAULT}`}
          {run.skipped ? `, bỏ qua ${run.skipped} file đã có` : ""}{run.failed.length ? `, lỗi ${run.failed.length} file: ${run.failed.join(", ")}` : ""}.
        </p>
      )}
    </main>
  );
}
