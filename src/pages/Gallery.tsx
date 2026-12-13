import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { downloadOne, downloadZip, img } from "../lib/drive";
import { useToast } from "../components/Toast";

type Kind = "original" | "edited";
type P = { kind: Kind; id: string; name: string; base: string; w: number | null; h: number | null };
type C = { id: string; base: string; author: "customer" | "studio"; name: string | null; body: string; at: string };
type Studio = { name: string; logo: string | null; hotline: string | null; address?: string | null; website?: string | null; facebook?: string | null; zalo?: string | null };
type AlbumInfo = { title: string; slug: string; max_selections: number | null; allow_download: boolean; download_quality: "full" | "2048" | "1000"; notes: string | null; submitted_at: string | null; cover: string | null };
type Resp =
  | { status: "ok"; album: AlbumInfo; studio: Studio; photos: [Kind, string, string, string, number | null, number | null][]; marks: Record<string, [boolean, boolean]>; comments: C[] }
  | { status: "locked"; title: string | null; cover: string | null; studio: Studio }
  | { status: "not_found" | "expired"; studio: Studio };

type View = "edited" | "original" | "liked" | "selected" | "comments";
const PAGE = 120;

export default function Gallery() {
  const { slug = "" } = useParams();
  const pwKey = `nmt-pw-${slug}`;
  const [pw, setPw] = useState(() => sessionStorage.getItem(pwKey) ?? "");
  const [data, setData] = useState<Resp | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [marks, setMarks] = useState<Record<string, [boolean, boolean]>>({});
  const [comments, setComments] = useState<C[]>([]);
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);
  // the view and the open photo live in the URL, so the phone's back button closes a photo instead of leaving
  const [params, setParams] = useSearchParams();
  const view = (params.get("xem") as View) || "";
  const openKey = params.get("anh");
  const [shown, setShown] = useState(PAGE);
  const [zip, setZip] = useState<{ done: number; total: number } | null>(null);
  const [tried, setTried] = useState(false);
  const defaultView = useRef<View>("original");
  // sizes Drive did not give us are measured once each frame loads, so portraits are not cropped to landscape
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const toast = useToast();

  const load = useCallback(async (password: string) => {
    setLoadError(false);
    const { data, error } = await supabase.rpc("public_album", { p_slug: slug, p_password: password || null });
    if (error) { setLoadError(true); return; }
    const r = data as Resp;
    setData(r);
    if (r.status === "ok") {
      setMarks(r.marks); setComments(r.comments); setSubmittedAt(r.album.submitted_at);
      defaultView.current = r.photos.some((p) => p[0] === "edited") ? "edited" : "original";
      document.title = `${r.album.title} · ${r.studio.name}`;
      if (password) sessionStorage.setItem(pwKey, password);
    }
  }, [slug, pwKey]);
  useEffect(() => { void load(pw); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const photos: P[] = useMemo(() => (data?.status === "ok" ? data.photos.map(([kind, id, name, base, w, h]) => ({ kind, id, name, base, w, h })) : []), [data]);
  const byKind = useMemo(() => {
    const m = { original: new Map<string, P>(), edited: new Map<string, P>() };
    for (const p of photos) m[p.kind].set(p.base, p);
    return m;
  }, [photos]);
  const hasEdited = byKind.edited.size > 0;
  const preferred = (base: string) => byKind.edited.get(base) ?? byKind.original.get(base);

  const current: View = view || defaultView.current;
  const setView = (v: View) => setParams(v === defaultView.current ? {} : { xem: v });
  const list: P[] = useMemo(() => {
    const pick = (bases: string[]) => bases.map(preferred).filter((p): p is P => Boolean(p)).sort((a, b) => a.name.localeCompare(b.name));
    switch (current) {
      case "edited": return photos.filter((p) => p.kind === "edited");
      case "original": return photos.filter((p) => p.kind === "original");
      case "liked": return pick(Object.keys(marks).filter((b) => marks[b][0]));
      case "selected": return pick(Object.keys(marks).filter((b) => marks[b][1]));
      case "comments": return pick([...new Set(comments.map((c) => c.base))]);
    }
  }, [current, photos, marks, comments]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setShown(PAGE); window.scrollTo({ top: 0 }); }, [current]);

  const open = openKey === null ? null : list.findIndex((p) => p.kind + ":" + p.base === openKey);
  const setOpen = (i: number | null) => {
    const next = new URLSearchParams(params);
    if (i === null) {
      // opened from inside the album: step back so history stays clean; opened from a shared link: just drop it
      if ((history.state as { usr?: unknown; idx?: number } | null)?.idx) { history.back(); return; }
      next.delete("anh"); setParams(next, { replace: true }); return;
    }
    next.set("anh", list[i].kind + ":" + list[i].base);
    setParams(next, { replace: openKey !== null });
  };

  // render more tiles as the visitor nears the end: a 2,000-photo album stays light on a phone
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) setShown((s) => s + PAGE); }, { rootMargin: "1200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [list.length, data]);

  if (loadError) {
    return (
      <main className="center-note" role="alert">
        <h1>Không mở được album</h1>
        <p>Kiểm tra kết nối mạng rồi thử lại.</p>
        <button className="btn" onClick={() => load(pw)}>Thử lại</button>
      </main>
    );
  }
  if (!data) return <div className="page-loading" role="status" aria-label="Đang mở album" />;

  if (data.status === "locked") {
    const submit = (e: FormEvent) => { e.preventDefault(); setTried(true); void load(pw); };
    return (
      <main className="gate">
        {data.cover && <img className="gate-cover" src={img(data.cover, 1600)} alt="" />}
        <form className="gate-card" onSubmit={submit}>
          <p className="wordmark static">{data.studio.name}</p>
          <h1>{data.title ?? "Album riêng tư"}</h1>
          <label className="field">
            <span>Mật khẩu album</span>
            <input autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="off" />
          </label>
          {tried && <p className="form-error small" role="alert">Mật khẩu chưa đúng.</p>}
          <button className="btn btn-primary">Mở album</button>
          {data.studio.hotline && <p className="muted small">Quên mật khẩu? Gọi studio <a href={`tel:${data.studio.hotline.replace(/\s/g, "")}`}>{data.studio.hotline}</a></p>}
        </form>
      </main>
    );
  }
  if (data.status !== "ok") {
    return (
      <main className="center-note">
        <p className="wordmark static">{data.studio.name}</p>
        <h1>{data.status === "expired" ? "Album đã hết hạn" : "Không tìm thấy album"}</h1>
        <p>{data.status === "expired" ? "Album này đã đóng. Liên hệ studio nếu bạn cần xem lại ảnh." : "Link có thể đã sai hoặc album đã bị xoá."}</p>
        {data.studio.hotline && <a className="btn" href={`tel:${data.studio.hotline.replace(/\s/g, "")}`}>Gọi {data.studio.hotline}</a>}
      </main>
    );
  }

  const { album, studio } = data;
  const selectedCount = Object.values(marks).filter((m) => m[1]).length;
  const likedCount = Object.values(marks).filter((m) => m[0]).length;
  const commentBases = new Set(comments.map((c) => c.base));
  const locked = Boolean(submittedAt);

  const setMark = async (base: string, field: 0 | 1) => {
    if (field === 1 && locked) { toast.show("Bạn đã gửi lựa chọn. Liên hệ studio nếu muốn đổi."); return; }
    const prev = marks[base] ?? [false, false];
    const value = !prev[field];
    const next: [boolean, boolean] = field === 0 ? [value, prev[1]] : [prev[0], value];
    setMarks((m) => ({ ...m, [base]: next }));
    const { data: r, error } = await supabase.rpc("public_set_mark", { p_slug: slug, p_password: pw || null, p_base: base, p_field: field === 0 ? "liked" : "selected", p_value: value });
    const res = r as { ok: boolean; reason?: string; limit?: number } | null;
    if (error || !res?.ok) {
      setMarks((m) => ({ ...m, [base]: prev }));
      toast.show(res?.reason === "limit" ? `Bạn chỉ chọn được tối đa ${res.limit} ảnh. Bỏ chọn ảnh khác trước.` : "Chưa lưu được, thử lại nhé.");
    }
  };

  const submitPicks = async () => {
    if (!confirm(`Gửi ${selectedCount} ảnh đã chọn cho studio? Sau khi gửi, bạn không đổi lựa chọn được nữa.`)) return;
    const { error } = await supabase.rpc("public_submit", { p_slug: slug, p_password: pw || null });
    if (error) toast.show("Chưa gửi được, thử lại nhé.");
    else { setSubmittedAt(new Date().toISOString()); toast.show("Đã gửi lựa chọn cho studio"); }
  };

  const downloadAll = async () => {
    if (list.length === 0) return;
    const label = { edited: "anh chinh sua", original: "anh goc", liked: "anh da thich", selected: "anh da chon", comments: "anh co binh luan" }[current];
    setZip({ done: 0, total: list.length });
    try { await downloadZip(list.map((p) => ({ drive_id: p.id, name: p.name })), `${album.title} - ${label}`, album.download_quality, (done, total) => setZip({ done, total })); }
    catch { toast.show("Tải chưa xong, thử lại nhé."); }
    setZip(null);
  };

  const views: [View, string, number][] = [
    ...(hasEdited ? [["edited", "Ảnh đã chỉnh", byKind.edited.size] as [View, string, number]] : []),
    ["original", hasEdited ? "Ảnh gốc" : "Tất cả ảnh", byKind.original.size],
    ["liked", "Đã thích", likedCount],
    ["selected", "Đã chọn", selectedCount],
    ...(comments.length ? [["comments", "Có bình luận", commentBases.size] as [View, string, number]] : []),
  ];

  return (
    <div className="gallery">
      <header className="g-hero">
        {album.cover && <img src={img(album.cover, 2000)} srcSet={`${img(album.cover, 1000)} 1000w, ${img(album.cover, 2000)} 2000w`} sizes="100vw" alt="" />}
        <div className="g-hero-text">
          {studio.logo ? <img className="g-logo" src={studio.logo} alt={studio.name} /> : <p className="wordmark static on-photo">{studio.name}</p>}
          <h1>{album.title}</h1>
          <p>{album.notes || (hasEdited ? `${byKind.edited.size.toLocaleString("vi-VN")} ảnh đã chỉnh sửa, sẵn sàng để xem và tải về.` : `Bấm Chọn ở những tấm bạn ưng; studio sẽ thấy ngay danh sách.`)}</p>
        </div>
      </header>

      <nav className="g-views" aria-label="Xem ảnh">
        <div className="g-views-inner">
          {views.map(([k, l, n]) => (
            <button key={k} className="tab" aria-pressed={current === k} onClick={() => setView(k)}>{l} <span className="num">{n.toLocaleString("vi-VN")}</span></button>
          ))}
        </div>
      </nav>

      {locked && <p className="g-banner">Bạn đã gửi {selectedCount} ảnh đã chọn cho studio. Muốn đổi, nhắn studio mở lại giúp bạn.</p>}

      <main className="g-main">
        {list.length === 0 ? (
          <div className="state">
            <p>{current === "selected" ? "Bạn chưa chọn ảnh nào. Bấm Chọn trên ảnh bạn muốn lấy." : current === "liked" ? "Bạn chưa thích ảnh nào. Bấm tim để đánh dấu ảnh ưng ý." : "Chưa có ảnh ở đây."}</p>
          </div>
        ) : (
          <ul className="justified">
            {list.slice(0, shown).map((p, i) => {
              const ar = p.w && p.h ? p.w / p.h : ratios[p.id] ?? 1.5;
              const m = marks[p.base] ?? [false, false];
              return (
                <li key={p.kind + p.id} style={{ flexGrow: ar, flexBasis: `calc(var(--row-h) * ${ar})`, aspectRatio: String(ar) }} className={m[1] ? "is-picked" : ""}>
                  <button className="tile" onClick={() => setOpen(i)} aria-label={`Xem ảnh ${p.name}`}>
                    <img src={img(p.id, 600)} alt="" loading={i < 12 ? "eager" : "lazy"} decoding="async"
                      onLoad={p.w ? undefined : (e) => { const t = e.currentTarget; if (t.naturalHeight) { const r = t.naturalWidth / t.naturalHeight; setRatios((m) => (m[p.id] ? m : { ...m, [p.id]: r })); } }} />
                  </button>
                  <div className="tile-bar">
                    <span className="tile-name">{p.name.replace(/\.[^.]+$/, "")}{commentBases.has(p.base) ? ", có bình luận" : ""}</span>
                    <button className="icon-btn" aria-pressed={m[0]} aria-label={m[0] ? "Bỏ thích" : "Thích"} onClick={() => setMark(p.base, 0)}><Heart on={m[0]} /></button>
                    <button className="pick-btn" aria-pressed={m[1]} disabled={locked && !m[1]} onClick={() => setMark(p.base, 1)}>{m[1] ? "Đã chọn" : "Chọn"}</button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div ref={sentinel} aria-hidden />
      </main>

      <footer className="g-foot">
        <p className="wordmark static">{studio.name}</p>
        <ul>
          {studio.hotline && <li><a href={`tel:${studio.hotline.replace(/\s/g, "")}`}>{studio.hotline}</a></li>}
          {studio.zalo && <li><a href={`https://zalo.me/${studio.zalo.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">Zalo</a></li>}
          {studio.facebook && <li><a href={studio.facebook} target="_blank" rel="noreferrer">Facebook</a></li>}
          {studio.website && <li><a href={studio.website} target="_blank" rel="noreferrer">Website</a></li>}
          {studio.address && <li>{studio.address}</li>}
        </ul>
      </footer>

      <div className="g-dock" role="region" aria-label="Lựa chọn của bạn">
        <p><span className="num">{selectedCount}</span>{album.max_selections ? `/${album.max_selections}` : ""} ảnh đã chọn</p>
        {album.allow_download && list.length > 0 && (
          <button className="btn btn-sm on-dark" onClick={downloadAll} disabled={Boolean(zip)}>
            {zip ? `Đang tải ${zip.done}/${zip.total}` : `Tải ${list.length.toLocaleString("vi-VN")} ảnh`}
          </button>
        )}
        {!locked && selectedCount > 0 && <button className="btn btn-sm btn-light" onClick={submitPicks}>Gửi lựa chọn</button>}
      </div>

      {open !== null && open >= 0 && list[open] && (
        <Lightbox
          list={list} index={open} setIndex={setOpen} slug={slug} pw={pw} album={album}
          marks={marks} setMark={setMark} comments={comments} addComment={(c) => setComments((cs) => [...cs, c])}
          other={(p) => (p.kind === "edited" ? byKind.original.get(p.base) : byKind.edited.get(p.base))}
          toast={toast.show}
        />
      )}
      {toast.node}
    </div>
  );
}

function Heart({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 8 3.4 4.5 6.9 4.5c2 0 3.6 1.1 5.1 3 1.5-1.9 3.1-3 5.1-3 3.5 0 5.5 3.5 4.2 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"
        fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

function Lightbox({ list, index, setIndex, slug, pw, album, marks, setMark, comments, addComment, other, toast }: {
  list: P[]; index: number; setIndex: (i: number | null) => void; slug: string; pw: string; album: AlbumInfo;
  marks: Record<string, [boolean, boolean]>; setMark: (b: string, f: 0 | 1) => void; comments: C[]; addComment: (c: C) => void;
  other: (p: P) => P | undefined; toast: (t: string) => void;
}) {
  const p = list[index];
  const m = marks[p.base] ?? [false, false];
  const pair = other(p);
  const [compare, setCompare] = useState(false);
  const [split, setSplit] = useState(50);
  const [panel, setPanel] = useState(false);
  const [name, setName] = useState(() => localStorage.getItem("nmt-name") ?? "");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const startX = useRef<number | null>(null);
  const thread = comments.filter((c) => c.base === p.base);

  const go = useCallback((d: number) => { setCompare(false); setIndex(Math.min(list.length - 1, Math.max(0, index + d))); }, [index, list.length, setIndex]);

  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; prevFocus?.focus(); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "INPUT" || (e.target as HTMLElement).tagName === "TEXTAREA") return;
      if (e.key === "Escape") setIndex(null);
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, setIndex]);
  // warm the neighbours so swiping feels instant
  useEffect(() => { for (const d of [1, -1]) { const n = list[index + d]; if (n) new Image().src = img(n.id, 1600); } }, [index, list]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    localStorage.setItem("nmt-name", name);
    const { data, error } = await supabase.rpc("public_add_comment", { p_slug: slug, p_password: pw || null, p_base: p.base, p_body: body, p_name: name || null });
    setBusy(false);
    if (error) { toast("Chưa gửi được bình luận, thử lại nhé."); return; }
    addComment(data as C); setBody("");
  };

  const original = pair && p.kind === "edited" ? pair : p.kind === "original" ? p : undefined;
  const edited = pair && p.kind === "original" ? pair : p.kind === "edited" ? p : undefined;

  return (
    <div className="lb" role="dialog" aria-modal="true" aria-label={`Ảnh ${p.name}`} ref={dialog} tabIndex={-1}>
      <div className="lb-top">
        <span className="small">{p.name.replace(/\.[^.]+$/, "")}{p.kind === "edited" ? ", đã chỉnh" : ""} <span className="lb-count num">{index + 1}/{list.length}</span></span>
        <button className="icon-btn on-dark" onClick={() => setIndex(null)} aria-label="Đóng">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.6" /></svg>
        </button>
      </div>

      <div
        className="lb-stage"
        onPointerDown={(e) => { if (!compare) startX.current = e.clientX; }}
        onPointerUp={(e) => { if (startX.current !== null) { const dx = e.clientX - startX.current; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); } startX.current = null; }}
      >
        {compare && original && edited ? (
          <div className="compare">
            <img src={img(edited.id, 1600)} alt="Ảnh đã chỉnh" draggable={false} />
            <img src={img(original.id, 1600)} alt="Ảnh gốc" draggable={false} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
            <span className="compare-line" style={{ left: `${split}%` }} aria-hidden />
            <span className="compare-tag compare-tag-l small">Gốc</span>
            <span className="compare-tag compare-tag-r small">Đã chỉnh</span>
            <input className="compare-range" type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} aria-label="Kéo để so sánh ảnh gốc và ảnh đã chỉnh" />
          </div>
        ) : (
          <img key={p.id} src={img(p.id, 1600)} srcSet={`${img(p.id, 1000)} 1000w, ${img(p.id, 1600)} 1600w, ${img(p.id, 2400)} 2400w`} sizes="100vw" alt="" draggable={false} />
        )}
        {index > 0 && <button className="lb-nav lb-prev" onClick={() => go(-1)} aria-label="Ảnh trước"><svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg></button>}
        {index < list.length - 1 && <button className="lb-nav lb-next" onClick={() => go(1)} aria-label="Ảnh sau"><svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg></button>}
      </div>

      <div className="lb-bar">
        <button className="lb-act" aria-pressed={m[0]} onClick={() => setMark(p.base, 0)}><Heart on={m[0]} /> {m[0] ? "Đã thích" : "Thích"}</button>
        <button className="lb-act lb-pick" aria-pressed={m[1]} onClick={() => setMark(p.base, 1)}>{m[1] ? "Đã chọn" : "Chọn ảnh này"}</button>
        <button className="lb-act" aria-expanded={panel} onClick={() => setPanel(!panel)}>Bình luận{thread.length ? ` (${thread.length})` : ""}</button>
        {original && edited && <button className="lb-act" aria-pressed={compare} onClick={() => setCompare(!compare)}>So sánh</button>}
        {album.allow_download && (
          <button className="lb-act" onClick={() => downloadOne(p.id, p.name, album.download_quality).catch(() => toast("Tải chưa được, thử lại nhé."))}>Tải về</button>
        )}
      </div>

      {panel && (
        <aside className="lb-panel" aria-label="Bình luận về ảnh này">
          {thread.length === 0 ? <p className="muted small">Ghi chú cho studio về tấm này, ví dụ: làm mịn da, xoá người phía sau.</p> : (
            <ol className="msgs">
              {thread.map((c) => (
                <li key={c.id} className={c.author === "studio" ? "msg msg-studio" : "msg"}>
                  <p className="small muted">{c.author === "studio" ? "Studio" : c.name || "Bạn"}</p>
                  <p>{c.body}</p>
                </li>
              ))}
            </ol>
          )}
          <form onSubmit={send} className="comment-form">
            <label className="visually-hidden" htmlFor="cm-name">Tên của bạn</label>
            <input id="cm-name" placeholder="Tên của bạn" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            <label className="visually-hidden" htmlFor="cm-body">Bình luận</label>
            <textarea id="cm-body" rows={2} placeholder="Viết bình luận" value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} />
            <button className="btn btn-sm btn-light" disabled={busy || !body.trim()}>{busy ? "Đang gửi…" : "Gửi"}</button>
          </form>
        </aside>
      )}
    </div>
  );
}
