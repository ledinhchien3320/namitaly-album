import { useCallback, useLayoutEffect, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { downloadOne, downloadZip, fadeIn, img } from "../lib/drive";
import { batchSize, canSaveToPhotos, fetchPhoto, fetchPhotos, sharePhotos } from "../lib/share";
import { useToast } from "../components/Toast";

type Kind = "original" | "edited";
type P = { kind: Kind; id: string; name: string; base: string; w: number | null; h: number | null };
type C = { id: string; base: string; author: "customer" | "studio"; name: string | null; body: string; at: string };
type Studio = { name: string; logo: string | null; hotline: string | null; address?: string | null; website?: string | null; facebook?: string | null; zalo?: string | null };
type Cat = { key: string; name: string; quota: number };
/** [liked, selected, category key] */
type Mark = [boolean, boolean, (string | null)?];
type AlbumInfo = { title: string; slug: string; max_selections: number | null; categories: Cat[] | null; allow_download: boolean; download_quality: "full" | "2048" | "1000"; notes: string | null; submitted_at: string | null; cover: string | null };
type Resp =
  | { status: "ok"; album: AlbumInfo; studio: Studio; photos: [Kind, string, string, string, number | null, number | null][]; marks: Record<string, Mark>; comments: C[] }
  | { status: "locked"; too_many?: boolean; title: string | null; cover: string | null; studio: Studio }
  | { status: "not_found" | "expired"; studio: Studio };

type View = "edited" | "original" | "liked" | "selected" | "comments" | `cat:${string}`;
/** "Ảnh phóng" reads as "Phóng" on a 120px tile */
const shortName = (n: string) => { const t = n.replace(/^ảnh\s+/i, ""); return t.charAt(0).toUpperCase() + t.slice(1); };
const PAGE = 120;

export default function Gallery() {
  const { slug = "" } = useParams();
  const pwKey = `nmt-pw-${slug}`;
  const [pw, setPw] = useState(() => sessionStorage.getItem(pwKey) ?? "");
  const [data, setData] = useState<Resp | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [activeCat, setActiveCat] = useState<string>("");
  const [comments, setComments] = useState<C[]>([]);
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);
  // the view and the open photo live in the URL, so the phone's back button closes a photo instead of leaving
  const [params, setParams] = useSearchParams();
  const view = (params.get("xem") as View) || "";
  const openKey = params.get("anh");
  const [shown, setShown] = useState(PAGE);
  const [zip, setZip] = useState<{ done: number; total: number } | null>(null);
  const [saving, setSaving] = useState<{ items: P[]; label: string } | null>(null);
  const [tried, setTried] = useState(false);
  const defaultView = useRef<View>("original");
  const [q, setQ] = useState("");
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
      default: { const k = current.slice(4); return pick(Object.keys(marks).filter((b) => marks[b][2] === k)); }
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
          {data.too_many
            ? <p className="form-error small" role="alert">Album tạm khoá vì nhập sai mật khẩu nhiều lần. Thử lại sau 15 phút.</p>
            : tried && <p className="form-error small" role="alert">Mật khẩu chưa đúng.</p>}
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
  const cats = (album.categories ?? []).filter((c) => c.quota > 0);
  const hasCats = cats.length > 0;
  const catCount: Record<string, number> = {};
  for (const m of Object.values(marks)) if (m[2]) catCount[m[2]] = (catCount[m[2]] ?? 0) + 1;
  const quotaTotal = cats.reduce((n, c) => n + c.quota, 0);
  const active = cats.find((c) => c.key === activeCat) ?? cats.find((c) => (catCount[c.key] ?? 0) < c.quota) ?? cats[0];
  const missingText = cats.filter((c) => (catCount[c.key] ?? 0) < c.quota).map((c) => `${c.quota - (catCount[c.key] ?? 0)} ${c.name.toLowerCase()}`).join(", ");

  const setCategory = async (base: string, key: string | null) => {
    if (locked) { toast.show("Bạn đã gửi lựa chọn. Liên hệ studio nếu muốn đổi."); return; }
    const prev: Mark = marks[base] ?? [false, false, null];
    const from = prev[2] ? cats.find((c) => c.key === prev[2]) : undefined;
    const to = key ? cats.find((c) => c.key === key) : undefined;
    if (to && (catCount[to.key] ?? 0) >= to.quota && prev[2] !== to.key) {
      toast.show(`${to.name} đã đủ ${to.quota} ảnh. Muốn chọn thêm, bạn liên hệ studio nhé (có phụ phí).`); return;
    }
    setMarks((m) => ({ ...m, [base]: [prev[0], key !== null, key] }));
    const { data: r, error } = await supabase.rpc("public_set_category", { p_slug: slug, p_password: pw || null, p_base: base, p_category: key });
    const res = r as { ok: boolean; reason?: string; name?: string; limit?: number } | null;
    if (error || !res?.ok) {
      setMarks((m) => ({ ...m, [base]: prev }));
      if (res?.reason === "submitted") { setSubmittedAt(new Date().toISOString()); toast.show("Bạn đã gửi lựa chọn. Liên hệ studio nếu muốn đổi."); return; }
      if (res?.reason === "locked" || res?.reason === "too_many" || res?.reason === "expired") { void load(""); return; }
      toast.show(res?.reason === "limit" ? `${res.name} đã đủ ${res.limit} ảnh. Muốn chọn thêm, bạn liên hệ studio nhé (có phụ phí).` : "Chưa lưu được, thử lại nhé.");
      return;
    }
    if (from && to && from.key !== to.key) { toast.show(`Đã chuyển ảnh từ ${from.name.toLowerCase()} sang ${to.name.toLowerCase()}`); return; }
    // the category just filled up: move on to the next one that still needs photos, and say so
    if (to && (catCount[to.key] ?? 0) + (prev[2] === to.key ? 0 : 1) >= to.quota) {
      const next = cats.find((c) => c.key !== to.key && (catCount[c.key] ?? 0) - (prev[2] === c.key ? 1 : 0) < c.quota);
      if (next) { setActiveCat(next.key); toast.show(`Đã đủ ${to.quota} ${to.name.toLowerCase()}. Giờ chọn ${next.name.toLowerCase()} nhé.`); }
      else toast.show("Đã chọn đủ tất cả các mục. Bấm Gửi lựa chọn để gửi cho studio.");
    }
  };
  /** the round button on a tile: plain albums toggle "chọn"; category albums put the photo in the active category or take it out */
  const pickTile = (base: string) => {
    if (!hasCats) { void setMark(base, 1); return; }
    const cur = marks[base]?.[2] ?? null;
    void setCategory(base, cur ? null : active.key);
  };

  const setMark = async (base: string, field: 0 | 1) => {
    if (field === 1 && locked) { toast.show("Bạn đã gửi lựa chọn. Liên hệ studio nếu muốn đổi."); return; }
    const prev: Mark = marks[base] ?? [false, false, null];
    const value = !prev[field];
    const next: Mark = field === 0 ? [value, prev[1], prev[2]] : [prev[0], value, prev[2]];
    setMarks((m) => ({ ...m, [base]: next }));
    const { data: r, error } = await supabase.rpc("public_set_mark", { p_slug: slug, p_password: pw || null, p_base: base, p_field: field === 0 ? "liked" : "selected", p_value: value });
    const res = r as { ok: boolean; reason?: string; limit?: number } | null;
    if (error || !res?.ok) {
      setMarks((m) => ({ ...m, [base]: prev }));
      if (res?.reason === "submitted") { setSubmittedAt(new Date().toISOString()); toast.show("Bạn đã gửi lựa chọn. Liên hệ studio nếu muốn đổi."); return; }
      if (res?.reason === "locked" || res?.reason === "too_many" || res?.reason === "expired") { void load(""); return; }
      toast.show(res?.reason === "limit" ? `Bạn chỉ chọn được tối đa ${res.limit} ảnh. Bỏ chọn ảnh khác trước.` : "Chưa lưu được, thử lại nhé.");
    }
  };

  const submitPicks = async () => {
    if (hasCats && missingText) { toast.show(`Bạn còn thiếu ${missingText}. Chọn đủ rồi gửi nhé.`); return; }
    const detail = hasCats ? cats.map((c) => `${c.name}: ${catCount[c.key] ?? 0}`).join(", ") : `${selectedCount} ảnh`;
    if (!confirm(`Gửi lựa chọn cho studio (${detail})? Sau khi gửi, bạn không đổi được nữa.`)) return;
    const { data: r, error } = await supabase.rpc("public_submit", { p_slug: slug, p_password: pw || null });
    const sr = r as { ok?: boolean; reason?: string; missing?: { name: string; need: number }[] } | null;
    if (sr?.reason === "incomplete") toast.show(`Bạn còn thiếu ${(sr.missing ?? []).map((x) => `${x.need} ${x.name.toLowerCase()}`).join(", ")}.`);
    else if (error || sr?.ok === false) toast.show("Chưa gửi được, thử lại nhé.");
    else { setSubmittedAt(new Date().toISOString()); toast.show("Đã gửi lựa chọn cho studio"); }
  };

  const downloadSet = async (items: P[], label: string) => {
    if (items.length === 0) return;
    if (canSaveToPhotos) { setSaving({ items, label }); return; }
    setZip({ done: 0, total: items.length });
    try { await downloadZip(items.map((p) => ({ drive_id: p.id, name: p.name })), `${album.title} - ${label}`, album.download_quality, (done, total) => setZip({ done, total })); }
    catch { toast.show("Tải chưa xong, thử lại nhé."); }
    setZip(null);
  };
  const downloadAll = () => downloadSet(list, (current.startsWith("cat:") ? "anh da chon" : ({ edited: "anh chinh sua", original: "anh goc", liked: "anh da thich", selected: "anh da chon", comments: "anh co binh luan" } as Record<string, string>)[current]));

  const views: [View, string, number][] = [
    ...(hasEdited ? [["edited", "Ảnh đã chỉnh", byKind.edited.size] as [View, string, number]] : []),
    ["original", hasEdited ? "Ảnh gốc" : "Tất cả ảnh", byKind.original.size],
    ["liked", "Đã thích", likedCount],
    ...(hasCats
      ? cats.map((c) => [`cat:${c.key}`, c.name, catCount[c.key] ?? 0] as [View, string, number])
      : [["selected", "Đã chọn", selectedCount] as [View, string, number]]),
    ...(comments.length ? [["comments", "Có bình luận", commentBases.size] as [View, string, number]] : []),
  ];
  const needle = q.trim().toLowerCase();
  const visible = needle ? list.filter((p) => p.name.toLowerCase().includes(needle)) : list;
  const tel = studio.hotline ? `tel:${studio.hotline.replace(/\s/g, "")}` : null;
  const pct = hasCats ? Math.min(100, Math.round((selectedCount / quotaTotal) * 100)) : album.max_selections ? Math.min(100, Math.round((selectedCount / album.max_selections) * 100)) : null;
  const toGrid = () => document.getElementById("anh")?.scrollIntoView({ behavior: "smooth" });

  return (
    <div className="gallery">
      <header className="g-top">
        <div className="g-wrap g-top-inner">
          {studio.logo ? <img className="g-logo" src={studio.logo} alt={studio.name} /> : <span className="wordmark">{studio.name}</span>}
          {tel && <a className="btn btn-sm" href={tel}>Gọi studio</a>}
        </div>
      </header>

      <section className="g-wrap g-hero">
        <div className="g-hero-text">
          <p className="g-kicker" style={{ ["--i" as string]: 0 }}>{hasEdited ? "Album ảnh cưới, đã có ảnh chỉnh" : "Album ảnh cưới"}</p>
          <h1 style={{ ["--i" as string]: 1 }}>{album.title}</h1>
          <p className="g-note" style={{ ["--i" as string]: 2 }}>{album.notes || (hasEdited ? "Ảnh đã chỉnh sửa sẵn sàng để xem và tải về. Bấm vào ảnh để xem lớn." : "Bấm vào ảnh để xem lớn, bấm Chọn ở những tấm ưng ý, xong thì bấm Gửi lựa chọn.")}</p>
          <dl className="g-stats" style={{ ["--i" as string]: 3 }}>
            <div><dt>ảnh gốc</dt><dd className="num">{byKind.original.size.toLocaleString("vi-VN")}</dd></div>
            {hasEdited && <div><dt>ảnh đã chỉnh</dt><dd className="num">{byKind.edited.size.toLocaleString("vi-VN")}</dd></div>}
            <div><dt>đã chọn</dt><dd className="num">{selectedCount}{hasCats ? <span className="g-of">/{quotaTotal}</span> : album.max_selections ? <span className="g-of">/{album.max_selections}</span> : null}</dd></div>
          </dl>
          <div className="g-cta" style={{ ["--i" as string]: 4 }}>
            <button className="btn btn-primary btn-lg" onClick={toGrid}>{locked ? "Xem ảnh" : "Bắt đầu chọn ảnh"}</button>
            {hasEdited && album.allow_download && (
              <button className="btn btn-lg" onClick={() => downloadSet([...byKind.edited.values()].sort((a, b) => a.name.localeCompare(b.name)), "anh chinh sua")} disabled={Boolean(zip)}>Tải ảnh đã chỉnh</button>
            )}
          </div>
        </div>
        <div className="g-cover">
          {album.cover ? <img src={img(album.cover, 1600)} srcSet={`${img(album.cover, 1000)} 1000w, ${img(album.cover, 1600)} 1600w, ${img(album.cover, 2400)} 2400w`} sizes="(max-width: 60rem) 100vw, 50vw" alt="" fetchPriority="high" /> : <span />}
        </div>
      </section>

      <nav className="g-bar" aria-label="Xem ảnh" id="anh">
        <div className="g-wrap g-bar-inner">
          <div className="seg" role="tablist">
            {views.map(([k, l, n]) => (
              <button key={k} role="tab" aria-selected={current === k} className="seg-item" onClick={() => { setView(k); if (k.startsWith("cat:")) setActiveCat(k.slice(4)); }}>{l} <span className="num">{n.toLocaleString("vi-VN")}{k.startsWith("cat:") ? `/${cats.find((c) => "cat:" + c.key === k)?.quota}` : ""}</span></button>
            ))}
          </div>
          <label className="search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <span className="visually-hidden">Tìm mã ảnh</span>
            <input type="search" placeholder="Tìm mã ảnh" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
      </nav>

      {locked && <p className="g-wrap g-banner">Bạn đã gửi {selectedCount} ảnh đã chọn cho studio. Muốn đổi, nhắn studio mở lại giúp bạn.</p>}

      <main className="g-wrap g-main">
        {visible.length === 0 ? (
          <div className="state">
            <p>{needle ? `Không có ảnh nào có mã "${q.trim()}".` : current === "selected" || current.startsWith("cat:") ? "Bạn chưa chọn ảnh nào ở đây. Bấm Chọn trên ảnh bạn muốn lấy." : current === "liked" ? "Bạn chưa thích ảnh nào. Bấm tim để đánh dấu ảnh ưng ý." : "Chưa có ảnh ở đây."}</p>
          </div>
        ) : (
          <ul className={"grid" + (hasCats ? " has-cats" : "")}>
            {visible.slice(0, shown).map((p, i) => {
              const m: Mark = marks[p.base] ?? [false, false, null];
              const code = p.name.replace(/\.[^.]+$/, "");
              const inCat = hasCats && m[2] ? cats.find((c) => c.key === m[2]) : undefined;
              const pickLabel = hasCats ? (inCat ? shortName(inCat.name) : `Chọn ${shortName(active.name).toLowerCase()}`) : m[1] ? "Đã chọn" : "Chọn";
              return (
                <li key={p.kind + p.id} className={"tile" + (m[1] ? " is-picked" : "")}>
                  <button className="tile-open" onClick={() => setOpen(list.indexOf(p))} aria-label={`Xem ảnh ${code}`}>
                    <img src={img(p.id, 600)} alt="" loading={i < 12 ? "eager" : "lazy"} decoding="async"
                      {...fadeIn} />
                  </button>
                  {inCat && <span className="tile-cat">{shortName(inCat.name)}</span>}
                  <div className="tile-bar">
                    <span className="tile-name">{code}{commentBases.has(p.base) ? ", có ghi chú" : ""}</span>
                    <button className="tile-like" aria-pressed={m[0]} aria-label={m[0] ? "Bỏ thích" : "Thích"} onClick={() => setMark(p.base, 0)}><Heart on={m[0]} /></button>
                    <button className="tile-pick" aria-pressed={m[1]} aria-label={hasCats ? (inCat ? `Đang ở ${inCat.name.toLowerCase()}, bấm để bỏ chọn` : `Chọn vào ${active.name.toLowerCase()}`) : m[1] ? "Bỏ chọn" : "Chọn"} disabled={locked && !m[1]} onClick={() => pickTile(p.base)}>
                      <span className="tile-pick-dot" aria-hidden="true">{m[1] ? "✓" : ""}</span><span className="tile-pick-text">{pickLabel}</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {visible.length > shown && <p className="g-more muted small">Đang hiện {shown.toLocaleString("vi-VN")} / {visible.length.toLocaleString("vi-VN")} ảnh. Kéo xuống để xem tiếp.</p>}
        <div ref={sentinel} aria-hidden />
      </main>

      <div className="g-dock-wrap">
        <div className="g-dock" role="region" aria-label="Lựa chọn của bạn">
          {hasCats ? (
            <div className="g-cats" role="group" aria-label="Đang chọn cho mục">
              {cats.map((c) => {
                const n = catCount[c.key] ?? 0;
                return (
                  <button key={c.key} className="cat-chip" aria-pressed={c.key === active.key} onClick={() => setActiveCat(c.key)} disabled={locked}>
                    {n >= c.quota && <span aria-hidden="true">✓ </span>}{shortName(c.name)} <span className="num">{n}/{c.quota}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="g-dock-count">
              <p><b className="num">{selectedCount}</b>{album.max_selections ? ` / ${album.max_selections}` : ""} ảnh đã chọn</p>
              {pct !== null && <div className="g-meter" aria-hidden="true"><span style={{ transform: `scaleX(${pct / 100})` }} /></div>}
            </div>
          )}
          {!hasCats && selectedCount > 0 && current !== "selected" && <button className="btn btn-sm on-dark hide-sm" onClick={() => setView("selected")}>Xem ảnh đã chọn</button>}
          {album.allow_download && visible.length > 0 && (locked || selectedCount === 0) && (
            <button className="btn btn-sm on-dark" onClick={downloadAll} disabled={Boolean(zip)}>
              {zip ? `Đang tải ${zip.done}/${zip.total}` : `Tải ${visible.length.toLocaleString("vi-VN")} ảnh`}
            </button>
          )}
          {!locked && selectedCount > 0 && <button className="btn btn-sm btn-light" onClick={submitPicks} aria-disabled={hasCats && Boolean(missingText)}>Gửi lựa chọn</button>}
        </div>
      </div>

      <footer className="g-foot">
        <div className="g-wrap g-foot-inner">
          <span className="wordmark">{studio.name}</span>
          <ul>
            {studio.address && <li>{studio.address}</li>}
            {studio.hotline && tel && <li><a href={tel}>{studio.hotline}</a></li>}
            {studio.zalo && <li><a href={`https://zalo.me/${studio.zalo.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">Zalo</a></li>}
            {studio.facebook && <li><a href={studio.facebook} target="_blank" rel="noreferrer">Facebook</a></li>}
            {studio.website && <li><a href={studio.website} target="_blank" rel="noreferrer">Website</a></li>}
          </ul>
        </div>
      </footer>

      {open !== null && open >= 0 && list[open] && (
        <Lightbox
          list={list} index={open} setIndex={setOpen} slug={slug} pw={pw} album={album}
          marks={marks} setMark={setMark} cats={cats} setCategory={(b, k) => void setCategory(b, k)} comments={comments} addComment={(c) => setComments((cs) => [...cs, c])}
          other={(p) => (p.kind === "edited" ? byKind.original.get(p.base) : byKind.edited.get(p.base))}
          toast={toast.show}
        />
      )}
      {saving && (
        <SaveSheet items={saving.items} quality={album.download_quality}
          onZip={() => { const it = saving.items; const l = saving.label; setSaving(null); void (async () => {
            setZip({ done: 0, total: it.length });
            try { await downloadZip(it.map((p) => ({ drive_id: p.id, name: p.name })), `${album.title} - ${l}`, album.download_quality, (done, total) => setZip({ done, total })); }
            catch { toast.show("Tải chưa xong, thử lại nhé."); }
            setZip(null);
          })(); }}
          onClose={() => setSaving(null)} />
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

function Lightbox({ list, index, setIndex, slug, pw, album, marks, setMark, cats, setCategory, comments, addComment, other, toast }: {
  list: P[]; index: number; setIndex: (i: number | null) => void; slug: string; pw: string; album: AlbumInfo;
  marks: Record<string, Mark>; setMark: (b: string, f: 0 | 1) => void; cats: Cat[]; setCategory: (b: string, k: string | null) => void; comments: C[]; addComment: (c: C) => void;
  other: (p: P) => P | undefined; toast: (t: string) => void;
}) {
  const p = list[index];
  const m: Mark = marks[p.base] ?? [false, false, null];
  const pair = other(p);
  const [compare, setCompare] = useState(false);
  const [split, setSplit] = useState(50);
  const [panel, setPanel] = useState(() => window.matchMedia("(min-width: 1100px)").matches);
  const [name, setName] = useState(() => localStorage.getItem("nmt-name") ?? "");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; t: number; dx: number; axis: "x" | "y" | null } | null>(null);
  const animating = useRef(false);
  const reduceMotion = useRef(matchMedia("(prefers-reduced-motion: reduce)").matches);
  const thread = comments.filter((c) => c.base === p.base);

  /** moves the strip of three photos: 0 is centred, -width shows the next one */
  const setX = (px: number, ease: boolean) => {
    const el = track.current;
    if (!el) return;
    el.style.transition = ease ? "transform 340ms cubic-bezier(0.16, 1, 0.3, 1)" : "none";
    el.style.transform = `translate3d(calc(-100% / 3 + ${px}px), 0, 0)`;
  };
  const stageWidth = () => track.current?.parentElement?.clientWidth ?? window.innerWidth;
  // slide to the neighbour, then swap the index; the layout effect below re-centres the strip before the next paint
  const go = useCallback((dir: number) => {
    if (animating.current) return;
    const target = index + dir;
    const d = target < 0 || target >= list.length ? 0 : dir;
    if (compare || reduceMotion.current || !track.current) {
      if (d) { setCompare(false); setIndex(target); }
      return;
    }
    animating.current = true;
    setX(-d * stageWidth(), true);
    let finished = false;
    const el = track.current;
    const done = () => {
      if (finished) return;
      finished = true;
      el.removeEventListener("transitionend", done);
      animating.current = false;
      if (d) setIndex(target);
    };
    el.addEventListener("transitionend", done);
    setTimeout(done, 420);
  }, [index, list.length, setIndex, compare]);
  useLayoutEffect(() => { setX(0, false); }, [index, compare]);

  const onDown = (e: React.PointerEvent) => {
    if (compare || animating.current || (e.target as HTMLElement).closest("button, input, a")) return;
    drag.current = { x: e.clientX, y: e.clientY, t: performance.now(), dx: 0, axis: null };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.axis) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      d.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      if (d.axis === "x") (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (d.axis !== "x") return;
    // at the first or last photo the strip resists instead of sliding into nothing
    const edge = (dx > 0 && index === 0) || (dx < 0 && index === list.length - 1);
    d.dx = edge ? dx * 0.3 : dx;
    setX(d.dx, false);
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.axis !== "x") return;
    const speed = Math.abs(d.dx) / Math.max(1, performance.now() - d.t);
    if (Math.abs(d.dx) > stageWidth() * 0.18 || (speed > 0.5 && Math.abs(d.dx) > 30)) go(d.dx < 0 ? 1 : -1);
    else setX(0, true);
  };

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
  useEffect(() => { for (const d of [2, -2]) { const n = list[index + d]; if (n) new Image().src = img(n.id, 1600); } }, [index, list]);

  // Safari opens the share sheet only right after a tap; if the download outlasts that, the button asks for one more tap
  const [saveOne, setSaveOne] = useState<null | "busy" | File>(null);
  useEffect(() => { setSaveOne(null); }, [p.id]);
  const saveToPhone = async () => {
    try {
      const file = saveOne instanceof File ? saveOne : await (setSaveOne("busy"), fetchPhoto(p.id, p.name, album.download_quality));
      const res = await sharePhotos([file]);
      setSaveOne(res === "blocked" ? file : null);
    } catch { setSaveOne(null); toast("Lưu chưa được, thử lại nhé."); }
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    localStorage.setItem("nmt-name", name);
    const { data, error } = await supabase.rpc("public_add_comment", { p_slug: slug, p_password: pw || null, p_base: p.base, p_body: body, p_name: name || null });
    setBusy(false);
    const res = data as (C & { ok?: boolean; reason?: string }) | null;
    if (error || !res || res.ok === false) { toast(res?.reason === "slow_down" ? "Album đang nhận nhiều bình luận, đợi một phút rồi gửi nhé." : "Chưa gửi được bình luận, thử lại nhé."); return; }
    addComment(res); setBody("");
  };

  const original = pair && p.kind === "edited" ? pair : p.kind === "original" ? p : undefined;
  const edited = pair && p.kind === "original" ? pair : p.kind === "edited" ? p : undefined;

  return (
    <div className={"lb" + (panel ? " has-panel" : "")} role="dialog" aria-modal="true" aria-label={`Ảnh ${p.name}`} ref={dialog} tabIndex={-1}>
      <div className="lb-main">
        <div className="lb-top">
          <p><b>{p.name.replace(/\.[^.]+$/, "")}</b> <span className="lb-count">{p.kind === "edited" ? "Ảnh đã chỉnh" : "Ảnh gốc"}, <span className="num">{index + 1} / {list.length}</span></span></p>
          <button className="icon-btn" onClick={() => setIndex(null)} aria-label="Đóng">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" /></svg>
          </button>
        </div>

        <div
          className="lb-stage"
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        >
          {compare && original && edited ? (
            <div className="compare">
              <img src={img(edited.id, 1600)} alt="Ảnh đã chỉnh" draggable={false} />
              <img src={img(original.id, 1600)} alt="Ảnh gốc" draggable={false} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
              <span className="compare-line" style={{ left: `${split}%` }} aria-hidden />
              <span className="compare-tag compare-tag-l">Gốc</span>
              <span className="compare-tag compare-tag-r">Đã chỉnh</span>
              <input className="compare-range" type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} aria-label="Kéo để so sánh ảnh gốc và ảnh đã chỉnh" />
            </div>
          ) : (
            <div className="lb-track" ref={track}>
              {[index - 1, index, index + 1].map((i, k) => {
                const q = list[i];
                return (
                  <div className="lb-slide" key={q ? q.id : `trong-${k}`} aria-hidden={k !== 1}>
                    {q && <img className="lb-photo" src={img(q.id, 1600)} srcSet={`${img(q.id, 1000)} 1000w, ${img(q.id, 1600)} 1600w, ${img(q.id, 2400)} 2400w`} sizes="100vw" alt="" draggable={false} />}
                  </div>
                );
              })}
            </div>
          )}
          {index > 0 && <button className="lb-nav lb-prev" onClick={() => go(-1)} aria-label="Ảnh trước"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2" /></svg></button>}
          {index < list.length - 1 && <button className="lb-nav lb-next" onClick={() => go(1)} aria-label="Ảnh sau"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" /></svg></button>}
        </div>

        <div className="lb-bar">
          <button className="lb-act" aria-pressed={m[0]} onClick={() => setMark(p.base, 0)}><Heart on={m[0]} /> {m[0] ? "Đã thích" : "Thích"}</button>
          {cats.length > 0
            ? cats.map((c) => (
                <button key={c.key} className="lb-act lb-pick" aria-pressed={m[2] === c.key} onClick={() => setCategory(p.base, m[2] === c.key ? null : c.key)}>
                  {m[2] === c.key ? "✓ " : ""}{shortName(c.name)}
                </button>
              ))
            : <button className="lb-act lb-pick" aria-pressed={m[1]} onClick={() => setMark(p.base, 1)}>{m[1] ? "✓ Đã chọn ảnh này" : "Chọn ảnh này"}</button>}
          {original && edited && <button className="lb-act" aria-pressed={compare} onClick={() => setCompare(!compare)}>So sánh trước / sau</button>}
          <button className="lb-act" aria-expanded={panel} onClick={() => setPanel(!panel)}>Ghi chú{thread.length ? ` (${thread.length})` : ""}</button>
          {album.allow_download && (canSaveToPhotos
            ? <button className="lb-act" disabled={saveOne === "busy"} onClick={saveToPhone}>{saveOne === "busy" ? "Đang chuẩn bị…" : saveOne instanceof File ? "Bấm để lưu ảnh" : "Lưu vào máy"}</button>
            : <button className="lb-act" onClick={() => downloadOne(p.id, p.name, album.download_quality).catch(() => toast("Tải chưa được, thử lại nhé."))}>Tải về</button>
          )}
        </div>
      </div>

      {panel && (
        <aside className="lb-panel" aria-label="Ghi chú cho studio">
          <div className="lb-panel-head">
            <h2>Ghi chú cho studio</h2>
            <p>Nhắn riêng cho tấm này, ví dụ chỉnh da, xoá người phía sau.</p>
            <button className="icon-btn lb-panel-close" onClick={() => setPanel(false)} aria-label="Đóng ghi chú">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" /></svg>
            </button>
          </div>
          <ol className="lb-thread">
            {thread.length === 0 && <li className="lb-empty">Chưa có ghi chú nào cho tấm này.</li>}
            {thread.map((c) => (
              <li key={c.id} className={c.author === "studio" ? "bubble bubble-studio" : "bubble"}>
                <p className="bubble-who">{c.author === "studio" ? "Studio" : c.name || "Bạn"}</p>
                <p>{c.body}</p>
              </li>
            ))}
          </ol>
          <form onSubmit={send} className="lb-form">
            <label className="visually-hidden" htmlFor="cm-name">Tên của bạn</label>
            <input id="cm-name" placeholder="Tên của bạn" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            <label className="visually-hidden" htmlFor="cm-body">Ghi chú</label>
            <textarea id="cm-body" rows={3} placeholder="Viết ghi chú" value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} />
            <button className="btn btn-light" disabled={busy || !body.trim()}>{busy ? "Đang gửi…" : "Gửi ghi chú"}</button>
          </form>
        </aside>
      )}
    </div>
  );
}

/** Saves a set of photos to the phone's photo library a batch at a time; each batch needs one tap on the share sheet. */
function SaveSheet({ items, quality, onZip, onClose }: { items: P[]; quality: "full" | "2048" | "1000"; onZip: () => void; onClose: () => void }) {
  const per = batchSize(quality);
  const batches = Math.ceil(items.length / per);
  const [batch, setBatch] = useState(0);
  const [files, setFiles] = useState<File[] | null>(null);
  const [got, setGot] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const finished = batch >= batches;

  useEffect(() => {
    if (finished) return;
    const ctl = new AbortController();
    setFiles(null); setGot(0); setFailed(false);
    const slice = items.slice(batch * per, (batch + 1) * per);
    fetchPhotos(slice, quality, () => setGot((n) => n + 1), ctl.signal)
      .then((f) => { if (f.length) setFiles(f); else setFailed(true); })
      .catch(() => { if (!ctl.signal.aborted) setFailed(true); });
    return () => ctl.abort();
  }, [batch, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const share = async () => {
    if (!files) return;
    try {
      const r = await sharePhotos(files);
      if (r === "done") setBatch((b) => b + 1);
    } catch { setFailed(true); }
  };
  const size = Math.min(per, items.length - batch * per);
  // the dimmed backdrop closes on tap; Escape and the Đóng button do the same for keyboards and screen readers
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="sheet-scrim" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="save-title">
        <h2 id="save-title">{finished ? "Đã lưu xong" : "Lưu vào Thư viện ảnh"}</h2>
        {finished ? (
          <p>{items.length} ảnh đã vào Thư viện ảnh trên điện thoại của bạn.</p>
        ) : (
          <>
            <p className="muted small">
              {batches > 1 ? `Đợt ${batch + 1} trên ${batches}. ` : ""}Bấm nút bên dưới, rồi chọn <b>Lưu hình ảnh</b> trong bảng hiện ra.
            </p>
            <div className="g-meter sheet-meter" aria-hidden="true"><span style={{ transform: `scaleX(${size ? got / size : 0})` }} /></div>
            {failed && <p className="form-error small" role="alert">Có ảnh chưa tải được. Kiểm tra mạng rồi thử lại.</p>}
          </>
        )}
        <div className="sheet-actions">
          {finished
            ? <button className="btn btn-primary" onClick={onClose}>Xong</button>
            : failed && !files
              ? <button className="btn btn-primary" onClick={() => setAttempt((n) => n + 1)}>Thử lại</button>
              : <button className="btn btn-primary" onClick={share} disabled={!files}>{files ? `Lưu ${files.length} ảnh` : `Đang chuẩn bị ${got}/${size}…`}</button>}
          {!finished && <button className="btn btn-quiet" onClick={onZip}>Tải file nén thay thế</button>}
          {!finished && <button className="link-btn small" onClick={onClose}>Đóng</button>}
        </div>
      </div>
    </div>
  );
}
