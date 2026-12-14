import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase, type AlbumOverview } from "../lib/supabase";
import { img } from "../lib/drive";
import { albumStatus, copyText, customerLink, dateVN, nf, rawStatus } from "../lib/format";
import { useToast } from "../components/Toast";

const FILTERS = [
  { key: "all", label: "Tất cả" },
  { key: "new", label: "Chờ khách chọn" },
  { key: "selecting", label: "Khách đang chọn" },
  { key: "submitted", label: "Khách đã gửi" },
  { key: "comments", label: "Có bình luận" },
] as const;

export default function Albums() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const filter = params.get("loc") ?? "all";
  const [rows, setRows] = useState<AlbumOverview[] | null>(null);
  const [error, setError] = useState("");
  const toast = useToast();

  const load = () => {
    setError("");
    supabase.from("album_overview").select("*").order("created_at", { ascending: false }).limit(1000)
      .then(({ data, error }) => { if (error) setError(error.message); else setRows(data as AlbumOverview[]); });
  };
  useEffect(load, []);

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v && v !== "all") next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };

  const shown = useMemo(() => {
    if (!rows) return [];
    const needle = q.trim().toLowerCase();
    return rows.filter((a) => {
      if (needle && !a.title.toLowerCase().includes(needle)) return false;
      if (filter === "comments") return a.comment_count > 0;
      if (filter !== "all") return albumStatus(a).key === filter;
      return true;
    });
  }, [rows, q, filter]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows?.length ?? 0, comments: 0 };
    for (const a of rows ?? []) {
      const k = albumStatus(a).key; c[k] = (c[k] ?? 0) + 1;
      if (a.comment_count > 0) c.comments++;
    }
    return c;
  }, [rows]);

  return (
    <main className="container page">
      <div className="page-head">
        <h1>Album</h1>
        <Link to="/album/moi" className="btn btn-primary">Tạo album</Link>
      </div>

      <div className="toolbar">
        <div className="tabs" role="tablist" aria-label="Lọc theo trạng thái">
          {FILTERS.map((f) => (
            <button key={f.key} role="tab" aria-selected={filter === f.key} className="tab" onClick={() => setParam("loc", f.key)}>
              {f.label} <span className="num">{nf(counts[f.key] ?? 0)}</span>
            </button>
          ))}
        </div>
        <label className="search">
          <span className="visually-hidden">Tìm album</span>
          <input type="search" placeholder="Tìm theo tên cặp đôi" value={q} onChange={(e) => setParam("q", e.target.value)} />
        </label>
      </div>

      {error && (
        <div className="state state-error" role="alert">
          <p>Không tải được danh sách album: {error}</p>
          <button className="btn" onClick={load}>Thử lại</button>
        </div>
      )}

      {!rows && !error && (
        <ul className="ledger" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => <li key={i} className="ledger-row skeleton"><span className="sk-thumb" /><span className="sk-line" /></li>)}
        </ul>
      )}

      {rows && rows.length === 0 && (
        <div className="state">
          <h2>Chưa có album nào</h2>
          <p>Dán link thư mục Drive chứa ảnh của một cặp đôi để tạo album đầu tiên, rồi gửi link cho khách.</p>
          <Link to="/album/moi" className="btn btn-primary">Tạo album</Link>
        </div>
      )}

      {rows && rows.length > 0 && shown.length === 0 && (
        <div className="state"><p>Không có album nào khớp bộ lọc.</p><button className="btn" onClick={() => setParams({}, { replace: true })}>Xoá bộ lọc</button></div>
      )}

      {shown.length > 0 && (
        <ul className="ledger">
          {shown.map((a) => {
            const st = albumStatus(a);
            return (
              <li key={a.id} className="ledger-row">
                <Link to={`/album/${a.id}`} className="ledger-thumb" aria-hidden tabIndex={-1}>
                  {a.cover_drive_id ? <img src={img(a.cover_drive_id, 240)} alt="" loading="lazy" /> : <span />}
                </Link>
                <div className="ledger-main">
                  <Link to={`/album/${a.id}`} className="ledger-title">{a.title}</Link>
                  <p className="muted small">
                    Tạo {dateVN(a.created_at)}
                    {a.password ? <>, có mật khẩu</> : null}
                    {a.expires_at ? <>, hết hạn {dateVN(a.expires_at)}</> : null}
                  </p>
                  {a.sync_error && <p className="form-error small">Lỗi đồng bộ: {a.sync_error}</p>}
                  {(() => { const r = rawStatus(a); return r ? <p className={`small raw-${r.tone}`}>{r.text}</p> : null; })()}
                </div>
                <dl className="ledger-figures">
                  <div><dt>Ảnh gốc</dt><dd className="num">{nf(a.original_count)}</dd></div>
                  <div><dt>Ảnh chỉnh</dt><dd className="num">{nf(a.edited_count)}</dd></div>
                  <div><dt>Đã chọn</dt><dd className="num">{nf(a.selected_count)}{a.max_selections ? `/${a.max_selections}` : ""}</dd></div>
                  <div><dt>Bình luận</dt><dd className="num">{nf(a.comment_count)}</dd></div>
                </dl>
                <span className={`status status-${st.key}`}>{st.label}</span>
                <div className="ledger-actions">
                  <button className="btn btn-sm" onClick={async () => { await copyText(customerLink(a.slug)); toast.show("Đã copy link gửi khách"); }}>Copy link</button>
                  <a className="btn btn-sm btn-quiet" href={customerLink(a.slug)} target="_blank" rel="noreferrer">Xem như khách</a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {toast.node}
    </main>
  );
}
