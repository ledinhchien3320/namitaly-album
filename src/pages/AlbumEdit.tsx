import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { driveSync, supabase, type Album, type Package, type StudioCategory } from "../lib/supabase";
import { folderIdFrom } from "../lib/match";
import { driveFolderUrl } from "../lib/drive";

type FolderRow = { link: string; check?: { name: string; images: number } | { error: string } | "checking" };

function FolderList({ label, hint, rows, setRows }: { label: string; hint: string; rows: FolderRow[]; setRows: (r: FolderRow[]) => void }) {
  const update = (i: number, patch: Partial<FolderRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const check = async (i: number) => {
    const link = rows[i].link.trim();
    if (!link) return update(i, { check: undefined });
    if (!folderIdFrom(link)) return update(i, { check: { error: "Không đọc được link. Dán link thư mục Drive." } });
    update(i, { check: "checking" });
    try {
      const r = await driveSync<{ name: string; images: number }>({ action: "inspect", link });
      update(i, { check: r });
    } catch (e) {
      update(i, { check: { error: (e as Error).message } });
    }
  };
  return (
    <fieldset className="fieldset">
      <legend>{label}</legend>
      <p className="muted small">{hint}</p>
      {rows.map((r, i) => (
        <div key={i} className="folder-row">
          <input
            type="url" inputMode="url" placeholder="https://drive.google.com/drive/folders/…"
            value={r.link} aria-label={`${label}, link ${i + 1}`}
            onChange={(e) => update(i, { link: e.target.value, check: undefined })}
            onBlur={() => check(i)}
          />
          {rows.length > 1 && (
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Bỏ</button>
          )}
          <p className="folder-check small" aria-live="polite">
            {r.check === "checking" && <span className="muted">Đang kiểm tra thư mục…</span>}
            {r.check && r.check !== "checking" && "error" in r.check && <span className="form-error">{r.check.error}</span>}
            {r.check && r.check !== "checking" && "name" in r.check && (
              <span className="form-ok">Thư mục “{r.check.name}”: {r.check.images.toLocaleString("vi-VN")} ảnh</span>
            )}
          </p>
        </div>
      ))}
      <button type="button" className="link-btn" onClick={() => setRows([...rows, { link: "" }])}>Thêm thư mục</button>
    </fieldset>
  );
}

const toRows = (ids: string[]) => (ids.length ? ids.map((id) => ({ link: driveFolderUrl(id) })) : [{ link: "" }]);

export default function AlbumEdit() {
  const { id } = useParams();
  const nav = useNavigate();
  const editing = Boolean(id);
  const [loaded, setLoaded] = useState(!editing);
  const [title, setTitle] = useState("");
  const [orig, setOrig] = useState<FolderRow[]>([{ link: "" }]);
  const [edited, setEdited] = useState<FolderRow[]>([{ link: "" }]);
  const [password, setPassword] = useState("");
  const [maxSel, setMaxSel] = useState("");
  const [allowDownload, setAllowDownload] = useState(true);
  const [quality, setQuality] = useState<Album["download_quality"]>("full");
  const [notes, setNotes] = useState("");
  const [expires, setExpires] = useState("");
  const [nas, setNas] = useState("");
  const [studioCats, setStudioCats] = useState<StudioCategory[]>([]);
  const [packages, setPackages] = useState<Package[]>([]);
  const [useCats, setUseCats] = useState(true);
  const [pkgName, setPkgName] = useState("");
  const [quotas, setQuotas] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"" | "saving" | "syncing">("");
  const [error, setError] = useState("");

  useEffect(() => {
    supabase.from("studio_settings").select("categories").eq("id", 1).single().then(({ data }) => setStudioCats((data?.categories as StudioCategory[]) ?? []));
    supabase.from("packages").select("*").order("sort").order("name").then(({ data }) => setPackages((data as Package[]) ?? []));
  }, []);
  // a new album starts from the first package, so the common case is one less step
  useEffect(() => {
    if (editing || pkgName || !packages.length || Object.keys(quotas).length) return;
    const g = packages[0];
    setPkgName(g.name);
    setQuotas(Object.fromEntries(Object.entries(g.quotas).map(([k, v]) => [k, v ? String(v) : ""])));
  }, [packages]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!id) return;
    supabase.from("albums").select("*").eq("id", id).single().then(({ data, error }) => {
      if (error || !data) { setError(error?.message ?? "Không tìm thấy album"); setLoaded(true); return; }
      const a = data as Album;
      setTitle(a.title); setOrig(toRows(a.original_folder_ids)); setEdited(toRows(a.edited_folder_ids));
      setPassword(a.password ?? ""); setMaxSel(a.max_selections ? String(a.max_selections) : "");
      setAllowDownload(a.allow_download); setQuality(a.download_quality); setNotes(a.notes ?? "");
      setExpires(a.expires_at ? a.expires_at.slice(0, 10) : "");
      setNas(a.nas_folder ?? "");
      setUseCats(Boolean(a.categories?.length));
      setPkgName(a.package_name ?? "");
      setQuotas(Object.fromEntries((a.categories ?? []).map((c) => [c.key, String(c.quota)])));
      setLoaded(true);
    });
  }, [id]);

  const ids = (rows: FolderRow[]) => [...new Set(rows.map((r) => folderIdFrom(r.link)).filter((x): x is string => Boolean(x)))];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const o = ids(orig), ed = ids(edited);
    const bad = [...orig, ...edited].find((r) => r.link.trim() && !folderIdFrom(r.link));
    if (bad) return setError("Có link Drive không đọc được. Kiểm tra lại các ô link.");
    if (o.length + ed.length === 0) return setError("Cần ít nhất một link thư mục Drive.");
    // the album keeps its own copy of names and numbers, so renaming a category later never rewrites an old album
    const known = new Map(studioCats.map((c) => [c.key, c.name]));
    const cats = useCats
      ? Object.entries(quotas).map(([key, q]) => ({ key, name: known.get(key) ?? key, quota: Number(q) || 0 })).filter((c) => c.quota > 0 && known.has(c.key))
          .sort((a, b) => studioCats.findIndex((c) => c.key === a.key) - studioCats.findIndex((c) => c.key === b.key))
      : null;
    if (useCats && cats!.length === 0) return setError("Nhập số ảnh cho ít nhất một mục, hoặc chọn Không chia mục.");
    const row = {
      title: title.trim(), original_folder_ids: o, edited_folder_ids: ed,
      password: password.trim() || null, max_selections: useCats ? null : maxSel ? Number(maxSel) : null,
      categories: cats, package_name: useCats ? pkgName || null : null,
      allow_download: allowDownload, download_quality: quality, notes: notes.trim() || null,
      expires_at: expires ? new Date(expires + "T23:59:59+07:00").toISOString() : null,
      nas_folder: nas.trim().replace(/^"|"$/g, "") || null,
    };
    setBusy("saving");
    const res = editing
      ? await supabase.from("albums").update(row).eq("id", id!).select("id").single()
      : await supabase.from("albums").insert(row).select("id").single();
    if (res.error || !res.data) { setBusy(""); return setError(res.error?.message ?? "Không lưu được"); }
    setBusy("syncing");
    try { await driveSync({ action: "sync", album_id: res.data.id }); }
    catch (err) { setBusy(""); setError("Đã lưu album nhưng chưa đồng bộ được ảnh: " + (err as Error).message); return; }
    nav(`/album/${res.data.id}`);
  };

  const remove = async () => {
    if (!id || !confirm(`Xoá album “${title}”? Lựa chọn và bình luận của khách sẽ mất. Ảnh trên Drive không bị xoá.`)) return;
    const { error } = await supabase.from("albums").delete().eq("id", id);
    if (error) setError(error.message); else nav("/");
  };

  if (!loaded) return <div className="page-loading" role="status" aria-label="Đang tải" />;

  return (
    <main className="container page narrow">
      <p><Link to={editing ? `/album/${id}` : "/"} className="back">Quay lại</Link></p>
      <h1>{editing ? "Sửa album" : "Tạo album"}</h1>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>Tên album</span>
          <input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Phóng sự cưới Thi & Trang" />
        </label>

        <FolderList label="Ảnh gốc" hint="Thư mục JPG khách xem để chọn. Bật chia sẻ “Bất kỳ ai có đường liên kết” trên Drive." rows={orig} setRows={setOrig} />
        <FolderList label="Ảnh đã chỉnh" hint="Có thể để trống và thêm sau khi chỉnh xong. Giữ nguyên tên file như ảnh gốc để khách so sánh được." rows={edited} setRows={setEdited} />

        <fieldset className="fieldset">
          <legend>RAW cho hậu kỳ</legend>
          <label className="field">
            <span>Thư mục ảnh trên NAS</span>
            <input value={nas} onChange={(e) => setNas(e.target.value)} placeholder={"\\\\NAS2\\2026-12\\SUOT_PHUONG"} spellCheck={false} autoComplete="off" />
          </label>
          <p className="muted small">Thư mục của cặp đôi, chứa các thư mục thẻ nhớ. Khi khách bấm Gửi lựa chọn, app Copy RAW ở phòng hậu kỳ tự tìm RAW trong đây và chép sang thư mục hậu kỳ.</p>
        </fieldset>

        <fieldset className="fieldset">
          <legend>Số ảnh khách được chọn</legend>
          <label className="field">
            <span>Gói chụp</span>
            <select value={useCats ? (packages.some((g) => g.name === pkgName) ? pkgName : "__custom") : "__none"} onChange={(e) => {
              const v = e.target.value;
              if (v === "__none") { setUseCats(false); return; }
              setUseCats(true);
              if (v === "__custom") { setPkgName(""); return; }
              const g = packages.find((x) => x.name === v)!;
              setPkgName(g.name);
              setQuotas(Object.fromEntries(studioCats.map((c) => [c.key, g.quotas[c.key] ? String(g.quotas[c.key]) : ""])));
            }}>
              {packages.map((g) => <option key={g.id} value={g.name}>{g.name}</option>)}
              <option value="__custom">Tự nhập số lượng</option>
              <option value="__none">Không chia mục, khách chọn một danh sách chung</option>
            </select>
          </label>
          {useCats ? (
            <>
              <div className="quota-grid">
                {studioCats.map((c) => (
                  <label key={c.key} className="field">
                    <span>{c.name}</span>
                    <input type="number" min={0} inputMode="numeric" value={quotas[c.key] ?? ""} placeholder="0"
                      onChange={(e) => setQuotas((q) => ({ ...q, [c.key]: e.target.value }))} />
                  </label>
                ))}
              </div>
              <p className="muted small">Khách phải chọn đúng số này cho từng mục mới gửi được. Mỗi ảnh chỉ nằm ở một mục. Khách muốn thêm ảnh thì liên hệ studio, bạn tăng số ở đây rồi bấm Cho khách chọn tiếp. {packages.length === 0 && "Tạo sẵn các gói ở mục Cài đặt để lần sau chỉ cần chọn."}</p>
            </>
          ) : (
            <label className="field">
              <span>Số ảnh tối đa được chọn</span>
              <input type="number" min={1} inputMode="numeric" value={maxSel} onChange={(e) => setMaxSel(e.target.value)} placeholder="Không giới hạn" />
            </label>
          )}
        </fieldset>

        <fieldset className="fieldset">
          <legend>Quyền của khách</legend>
          <label className="field">
            <span>Mật khẩu xem album</span>
            <input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Để trống nếu không cần" autoComplete="off" />
          </label>
          <label className="check">
            <input type="checkbox" checked={allowDownload} onChange={(e) => setAllowDownload(e.target.checked)} />
            <span>Cho khách tải ảnh về</span>
          </label>
          {allowDownload && (
            <div className="field" role="radiogroup" aria-label="Chất lượng tải về">
              <span>Chất lượng tải về</span>
              <div className="segmented">
                {([["full", "Gốc"], ["2048", "2048px"], ["1000", "1000px"]] as const).map(([v, l]) => (
                  <label key={v}><input type="radio" name="q" checked={quality === v} onChange={() => setQuality(v)} /><span>{l}</span></label>
                ))}
              </div>
            </div>
          )}
          <label className="field">
            <span>Tự ẩn album sau ngày</span>
            <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </label>
          <label className="field">
            <span>Lời nhắn cho khách</span>
            <textarea rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ví dụ: Anh chị chọn 30 ảnh để in album, bấm Gửi lựa chọn khi xong nhé." />
          </label>
        </fieldset>

        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={Boolean(busy)}>
            {busy === "saving" ? "Đang lưu…" : busy === "syncing" ? "Đang lấy ảnh từ Drive…" : editing ? "Lưu thay đổi" : "Tạo album"}
          </button>
          {editing && <button type="button" className="btn btn-danger" onClick={remove}>Xoá album</button>}
        </div>
      </form>
    </main>
  );
}
