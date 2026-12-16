import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { driveSync, fetchAll, supabase, type Album, type Comment, type Photo } from "../lib/supabase";
import { driveFolderUrl, fadeIn, img } from "../lib/drive";
import { copyText, customerLink, dateVN, nf, rawStatus } from "../lib/format";
import { useToast } from "../components/Toast";

type Mark = { base_name: string; liked: boolean; selected: boolean; category: string | null };
type Tab = "chon" | "thich" | "binh-luan" | "anh";

export default function AlbumManage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) ?? "chon";
  const [album, setAlbum] = useState<Album | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [allShown, setAllShown] = useState(240);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const { data, error } = await supabase.from("albums").select("*").eq("id", id!).single();
      if (error) throw error;
      setAlbum(data as Album);
      const [p, m, c] = await Promise.all([
        fetchAll<Photo>((f, t) => supabase.from("photos").select("*").eq("album_id", id!).order("kind").order("name").range(f, t)),
        fetchAll<Mark>((f, t) => supabase.from("marks").select("base_name,liked,selected,category").eq("album_id", id!).range(f, t)),
        fetchAll<Comment>((f, t) => supabase.from("comments").select("*").eq("album_id", id!).order("created_at").range(f, t)),
      ]);
      setPhotos(p); setMarks(m); setComments(c);
    } catch (e) { setError((e as Error).message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  // the photo shown for a name: the retouched version when it exists
  const byBase = useMemo(() => {
    const m = new Map<string, Photo>();
    for (const p of photos) if (!m.has(p.base_name) || p.kind === "edited") m.set(p.base_name, p);
    return m;
  }, [photos]);
  const originalName = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of photos) if (p.kind === "original") m.set(p.base_name, p.name);
    return m;
  }, [photos]);
  const selected = marks.filter((m) => m.selected).map((m) => m.base_name).sort();
  const liked = marks.filter((m) => m.liked).map((m) => m.base_name).sort();
  const codes = (bases: string[]) => bases.map((b) => (originalName.get(b) ?? byBase.get(b)?.name ?? b).replace(/\.[^.]+$/, ""));

  const setTab = (t: Tab) => setParams(t === "chon" ? {} : { tab: t }, { replace: true });

  const sync = async () => {
    setSyncing(true);
    try {
      const r = await driveSync<{ original: number; edited: number; removed: number }>({ action: "sync", album_id: id });
      toast.show(`Đã đồng bộ: ${nf(r.original)} ảnh gốc, ${nf(r.edited)} ảnh chỉnh${r.removed ? `, bỏ ${nf(r.removed)} ảnh đã xoá` : ""}`);
      await load();
    } catch (e) { toast.show("Đồng bộ lỗi: " + (e as Error).message); }
    setSyncing(false);
  };

  const resetMarks = async () => {
    if (!confirm("Xoá hết ảnh khách đã thích và đã chọn để khách chọn lại từ đầu? Bình luận vẫn giữ.")) return;
    await supabase.from("marks").delete().eq("album_id", id!);
    await supabase.from("albums").update({ submitted_at: null }).eq("id", id!);
    toast.show("Đã xoá lựa chọn"); void load();
  };
  const reopen = async () => {
    await supabase.from("albums").update({ submitted_at: null }).eq("id", id!);
    toast.show("Khách có thể chọn tiếp"); void load();
  };
  const setCover = async (p: Photo) => {
    await supabase.from("albums").update({ cover_photo_id: p.id }).eq("id", id!);
    setAlbum((a) => (a ? { ...a, cover_photo_id: p.id } : a)); toast.show("Đã đặt làm ảnh bìa");
  };
  const toggleHidden = async (p: Photo) => {
    await supabase.from("photos").update({ hidden: !p.hidden }).eq("id", p.id);
    setPhotos((ps) => ps.map((x) => (x.id === p.id ? { ...x, hidden: !p.hidden } : x)));
  };

  if (error) return <main className="container page"><div className="state state-error" role="alert"><p>{error}</p><Link className="btn" to="/">Về danh sách</Link></div></main>;
  if (!album) return <div className="page-loading" role="status" aria-label="Đang tải" />;

  const link = customerLink(album.slug);
  const origCount = photos.filter((p) => p.kind === "original").length;
  const editCount = photos.length - origCount;
  const customerComments = comments.filter((c) => c.author === "customer").length;

  const raw = rawStatus(album);
  // codes the Copy RAW app reported missing (its note lists up to ten)
  const missing = new Set((album.raw_copy_note ?? "").startsWith("Thiếu") ? (album.raw_copy_note ?? "").split(":").slice(1).join(":").split(",").map((x) => x.replace("…", "").trim().toLowerCase()).filter(Boolean) : []);
  const steps = [
    { done: true, title: "Gửi link cho khách", sub: dateVN(album.created_at).split(" ").pop() },
    { done: Boolean(album.submitted_at), title: album.submitted_at ? `Khách đã gửi ${selected.length} ảnh` : selected.length ? `Khách đang chọn (${selected.length})` : "Khách chọn ảnh", sub: album.submitted_at ? dateVN(album.submitted_at) : "Chưa gửi" },
    { done: raw?.tone === "ok", warn: raw?.tone === "warn", title: "Chép RAW cho hậu kỳ", sub: raw ? (raw.tone === "ok" ? "Đã chép đủ" : raw.text.split(":")[0].split(",")[0]) : "Chờ khách gửi" },
    { done: editCount > 0, title: "Giao ảnh đã chỉnh", sub: editCount > 0 ? `${nf(editCount)} ảnh` : "Chưa" },
  ];

  return (
    <main className="container page">
      <p className="rise"><Link to="/" className="back">← Tất cả album</Link></p>
      <div className="page-head rise">
        <div>
          <h1>{album.title}</h1>
          <p className="muted small">
            {nf(origCount)} ảnh gốc, {nf(editCount)} ảnh chỉnh. Đồng bộ Drive {album.last_synced_at ? `lúc ${dateVN(album.last_synced_at)}` : "chưa có"}.
          </p>
        </div>
        <div className="head-actions">
          <a className="btn" href={link} target="_blank" rel="noreferrer">Xem như khách</a>
          <button className="btn" onClick={sync} disabled={syncing}>{syncing ? "Đang đồng bộ…" : "Đồng bộ Drive"}</button>
          <button className="btn btn-primary" onClick={async () => { await copyText(album.password ? `${link}\nMật khẩu: ${album.password}` : link); toast.show("Đã copy link gửi khách"); }}>Copy link gửi khách</button>
        </div>
      </div>

      {album.sync_error && <p className="form-error" role="alert">Lần đồng bộ trước lỗi: {album.sync_error}</p>}

      <ol className="steps panel rise" aria-label="Tiến độ album">
        {steps.map((st, i) => (
          <li key={i} className={st.warn ? "is-warn" : st.done ? "is-done" : ""}>
            <span className="step-dot" aria-hidden="true">{st.warn ? "!" : st.done ? "✓" : ""}</span>
            <div><p className="step-title">{st.title}</p><p className="small step-sub">{st.sub}</p></div>
          </li>
        ))}
      </ol>

      <div className="detail rise">
        <section className="panel detail-main">
          <div className="seg" role="tablist" aria-label="Nội dung album">
            {([["chon", `Đã chọn`, selected.length], ["thich", "Đã thích", liked.length], ["binh-luan", "Bình luận", customerComments], ["anh", "Tất cả ảnh", photos.length]] as const).map(([k, l, n]) => (
              <button key={k} role="tab" className="seg-item" aria-selected={tab === k} onClick={() => setTab(k)}>{l} <span className="num">{nf(n)}</span></button>
            ))}
          </div>

          {(tab === "chon" || tab === "thich") && (
            <PickList
              bases={tab === "chon" ? selected : liked} kind={tab === "chon" ? "chọn" : "thích"} max={tab === "chon" ? album.max_selections : null}
              photoFor={(b) => byBase.get(b)} codes={codes}
              onCopy={async (t) => { await copyText(t); toast.show("Đã copy danh sách mã ảnh"); }}
              filterHref={`/loc-anh?album=${id}&loai=${tab === "chon" ? "chon" : "thich"}`}
              commentCount={(b) => comments.filter((c) => c.base_name === b).length}
              onReset={resetMarks}
              onReopen={album.submitted_at && tab === "chon" ? reopen : undefined}
              missing={tab === "chon" ? missing : new Set()}
              groups={tab === "chon" && album.categories?.length
                ? album.categories.map((c) => ({ name: c.name, quota: c.quota, bases: marks.filter((m) => m.selected && m.category === c.key).map((m) => m.base_name).sort() }))
                : undefined}
            />
          )}

          {tab === "binh-luan" && (
            <Threads albumId={album.id} comments={comments} photoFor={(b) => byBase.get(b)} nameFor={(b) => codes([b])[0]}
              onAdded={(c) => setComments((cs) => [...cs, c])} />
          )}

          {tab === "anh" && (
            <section aria-label="Tất cả ảnh">
              <p className="muted small toolbar-note">
                Thêm hoặc xoá ảnh ngay trên Drive rồi bấm Đồng bộ Drive.{" "}
                {album.original_folder_ids.map((f, i) => <a key={f} href={driveFolderUrl(f)} target="_blank" rel="noreferrer">Thư mục gốc{album.original_folder_ids.length > 1 ? ` ${i + 1}` : ""}</a>)}
                {album.edited_folder_ids.map((f, i) => <span key={f}> <a href={driveFolderUrl(f)} target="_blank" rel="noreferrer">Thư mục chỉnh{album.edited_folder_ids.length > 1 ? ` ${i + 1}` : ""}</a></span>)}
              </p>
              {photos.length === 0 ? (
                <div className="state"><p>Album chưa có ảnh. Kiểm tra link Drive đã bật chia sẻ, rồi bấm Đồng bộ Drive.</p></div>
              ) : (
                <>
                  <ul className="admin-grid">
                    {photos.slice(0, allShown).map((p) => (
                      <li key={p.id} className={p.hidden ? "is-hidden" : ""}>
                        <img src={img(p.drive_id, 300)} alt={p.name} loading="lazy" {...fadeIn} />
                        <div className="admin-grid-meta">
                          <span className="small">{p.name}{p.kind === "edited" ? " (chỉnh)" : ""}</span>
                          <span className="admin-grid-actions">
                            <button className="link-btn small" onClick={() => setCover(p)} aria-pressed={album.cover_photo_id === p.id}>{album.cover_photo_id === p.id ? "Ảnh bìa" : "Làm bìa"}</button>
                            <button className="link-btn small" onClick={() => toggleHidden(p)}>{p.hidden ? "Hiện lại" : "Ẩn"}</button>
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {photos.length > allShown && <button className="btn btn-sm more-btn" onClick={() => setAllShown((n) => n + 240)}>Xem thêm ({nf(photos.length - allShown)} ảnh)</button>}
                </>
              )}
            </section>
          )}
        </section>

        <aside className="detail-side">
          <div className="panel side-card">
            <h2>Gửi cho khách</h2>
            <div className="linkbox"><span>{link.replace(/^https?:\/\//, "")}</span><button className="btn btn-sm btn-primary" onClick={async () => { await copyText(album.password ? `${link}\nMật khẩu: ${album.password}` : link); toast.show("Đã copy link gửi khách"); }}>Copy</button></div>
            <dl className="facts">
              <dt>Mật khẩu</dt><dd>{album.password || "Không"}</dd>
              {album.categories?.length ? (
                <>
                  <dt>Gói</dt><dd>{album.package_name || "Tự nhập"}</dd>
                  {album.categories.map((c) => <span key={c.key} style={{ display: "contents" }}><dt>{c.name}</dt><dd>{c.quota} ảnh</dd></span>)}
                </>
              ) : <><dt>Giới hạn chọn</dt><dd>{album.max_selections ? `${album.max_selections} ảnh` : "Không giới hạn"}</dd></>}
              <dt>Tải về</dt><dd>{album.allow_download ? (album.download_quality === "full" ? "Cho phép, bản gốc" : `Cho phép, ${album.download_quality}px`) : "Không cho tải"}</dd>
              {album.expires_at && <><dt>Tự ẩn</dt><dd>{dateVN(album.expires_at)}</dd></>}
            </dl>
            <Link className="btn" to={`/album/${id}/sua`}>Sửa cài đặt album</Link>
          </div>
          <div className="panel side-card">
            <h2>RAW cho hậu kỳ</h2>
            {album.nas_folder ? (
              <>
                <p className="small muted">Thư mục trên NAS</p>
                <p className="codebox">{album.nas_folder}</p>
              </>
            ) : <p className="small muted">Chưa có thư mục NAS. Bấm Sửa cài đặt album để thêm, app Copy RAW sẽ tự chép khi khách gửi.</p>}
            {raw && <p className={`small raw-${raw.tone}`} role="status">{raw.text}</p>}
          </div>
        </aside>
      </div>
      {toast.node}
    </main>
  );
}

function PickList({ bases, kind, max, photoFor, codes, onCopy, filterHref, commentCount, onReset, onReopen, missing, groups }: {
  bases: string[]; kind: string; max: number | null; photoFor: (b: string) => Photo | undefined; codes: (b: string[]) => string[];
  onCopy: (t: string) => void; filterHref: string; commentCount: (b: string) => number; onReset: () => void;
  onReopen?: () => void; missing: Set<string>;
  groups?: { name: string; quota: number; bases: string[] }[];
}) {
  if (bases.length === 0) {
    return <div className="state"><p>Khách chưa {kind} ảnh nào. Gửi link album cho khách, ảnh khách {kind} sẽ hiện ở đây.</p></div>;
  }
  const list = codes(bases);
  const total = groups ? groups.reduce((n, g) => n + g.quota, 0) : max;
  const allText = groups ? groups.map((g) => `${g.name} (${g.bases.length}):\n${codes(g.bases).join("\n")}`).join("\n\n") : list.join("\n");
  const grid = (bs: string[]) => {
    const cs = codes(bs);
    return (
      <ul className="pick-grid">
        {bs.map((b, i) => {
          const p = photoFor(b);
          const n = commentCount(b);
          return (
            <li key={b}>
              <div className="pick-frame">
                {p ? <img src={img(p.drive_id, 300)} alt="" loading="lazy" {...fadeIn} /> : <span className="missing">Ảnh đã bị xoá khỏi Drive</span>}
                {missing.has(cs[i].toLowerCase()) && <span className="badge-warn">Thiếu RAW</span>}
              </div>
              <span className="small">{cs[i]}{n ? `, ${n} bình luận` : ""}</span>
            </li>
          );
        })}
      </ul>
    );
  };
  return (
    <section>
      <div className="toolbar">
        <p className="small"><span className="num">{nf(bases.length)}</span>{total ? `/${total}` : ""} ảnh khách đã {kind}</p>
        <div className="head-actions">
          <button className="btn btn-sm" onClick={() => onCopy(allText)}>{groups ? "Copy tất cả mã ảnh" : "Copy mã ảnh"}</button>
          {onReopen && <button className="btn btn-sm" onClick={onReopen}>Cho khách chọn tiếp</button>}
          <Link className="btn btn-sm" to={filterHref}>Lọc file RAW trên máy</Link>
          <button className="btn btn-sm btn-quiet" onClick={onReset}>Xoá lựa chọn của khách</button>
        </div>
      </div>
      {groups ? groups.map((g) => (
        <div key={g.name} className="pick-group">
          <div className="pick-group-head">
            <h3>{g.name} <span className={"num" + (g.bases.length < g.quota ? " raw-warn" : " muted")}>{g.bases.length}/{g.quota}</span></h3>
            {g.bases.length > 0 && <button className="btn btn-sm btn-quiet" onClick={() => onCopy(codes(g.bases).join("\n"))}>Copy mã {g.name.toLowerCase()}</button>}
          </div>
          {g.bases.length ? grid(g.bases) : <p className="muted small">Khách chưa chọn ảnh nào cho mục này.</p>}
        </div>
      )) : grid(bases)}
    </section>
  );
}

function Threads({ albumId, comments, photoFor, nameFor, onAdded }: {
  albumId: string; comments: Comment[]; photoFor: (b: string) => Photo | undefined; nameFor: (b: string) => string; onAdded: (c: Comment) => void;
}) {
  const groups = useMemo(() => {
    const m = new Map<string, Comment[]>();
    for (const c of comments) m.set(c.base_name, [...(m.get(c.base_name) ?? []), c]);
    return [...m.entries()].sort((a, b) => b[1][b[1].length - 1].created_at.localeCompare(a[1][a[1].length - 1].created_at));
  }, [comments]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  if (groups.length === 0) return <div className="state"><p>Chưa có bình luận. Khách bình luận trên từng ảnh, mọi bình luận gom về đây.</p></div>;

  const reply = async (base: string) => {
    const body = (draft[base] ?? "").trim();
    if (!body) return;
    const { data, error } = await supabase.from("comments").insert({ album_id: albumId, base_name: base, author: "studio", author_name: "Studio", body }).select("*").single();
    if (!error && data) { onAdded(data as Comment); setDraft((d) => ({ ...d, [base]: "" })); }
  };

  return (
    <ul className="threads">
      {groups.map(([base, cs]) => {
        const p = photoFor(base);
        return (
          <li key={base} className="thread">
            {p ? <img src={img(p.drive_id, 400)} alt="" loading="lazy" /> : <span className="missing" />}
            <div>
              <h3>{nameFor(base)}</h3>
              <ol className="msgs">
                {cs.map((c) => (
                  <li key={c.id} className={c.author === "studio" ? "msg msg-studio" : "msg"}>
                    <p className="small muted">{c.author === "studio" ? "Studio" : c.author_name || "Khách"}, {dateVN(c.created_at)}</p>
                    <p>{c.body}</p>
                  </li>
                ))}
              </ol>
              <form className="reply" onSubmit={(e) => { e.preventDefault(); void reply(base); }}>
                <label className="visually-hidden" htmlFor={`r-${base}`}>Trả lời khách</label>
                <input id={`r-${base}`} placeholder="Trả lời khách" value={draft[base] ?? ""} onChange={(e) => setDraft((d) => ({ ...d, [base]: e.target.value }))} />
                <button className="btn btn-sm">Gửi</button>
              </form>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
