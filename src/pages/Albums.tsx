import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase, type AlbumOverview } from "../lib/supabase";
import { img } from "../lib/drive";
import { albumStatus, copyText, customerLink, dateVN, nf, rawStatus } from "../lib/format";
import { useToast } from "../components/Toast";

const FILTERS = [
  { key: "all", label: "Tất cả album" },
  { key: "new", label: "Chờ khách chọn" },
  { key: "submitted", label: "Khách đã gửi" },
  { key: "raw", label: "RAW cần xem lại" },
] as const;
const rawNeedsLook = (a: AlbumOverview) => { const r = rawStatus(a); return r?.tone === "warn"; };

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
      if (filter === "raw") return rawNeedsLook(a);
      if (filter === "new") return ["new", "selecting", "delivered"].includes(albumStatus(a).key);
      if (filter !== "all") return albumStatus(a).key === filter;
      return true;
    });
  }, [rows, q, filter]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows?.length ?? 0, new: 0, submitted: 0, raw: 0 };
    for (const a of rows ?? []) {
      const k = albumStatus(a).key;
      if (k === "submitted") c.submitted++; else if (k !== "empty") c.new++;
      if (rawNeedsLook(a)) c.raw++;
    }
    return c;
  }, [rows]);

  return (
    <main className="container page">
      <div className="page-head rise">
        <div>
          <h1>Album</h1>
          <p className="muted small">Ảnh nằm trên Google Drive của tiệm. Khách chọn xong, RAW tự về phòng hậu kỳ.</p>
        </div>
        <Link to="/album/moi" className="btn btn-primary"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>Tạo album</Link>
      </div>

      <div className="stat-cards rise" role="tablist" aria-label="Lọc theo trạng thái">
        {FILTERS.map((f) => (
          <button key={f.key} role="tab" aria-selected={filter === f.key} className={"stat-card" + (f.key === "raw" && counts.raw ? " is-warn" : "")} onClick={() => setParam("loc", f.key)}>
            <span className="small muted">{f.label}</span>
            <span className="stat-num num">{nf(counts[f.key] ?? 0)}</span>
          </button>
        ))}
      </div>

      <div className="panel rise">
      <div className="panel-head">
        <label className="search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <span className="visually-hidden">Tìm album</span>
          <input type="search" placeholder="Tìm tên cặp đôi" value={q} onChange={(e) => setParam("q", e.target.value)} />
        </label>
        <span className="small muted">Mới nhất trước</span>
      </div>

      {error && (
        <div className="state state-error" role="alert">
          <p>Không tải được danh sách album: {error}</p>
          <button className="btn" onClick={load}>Thử lại</button>
        </div>
      )}

      {!rows && !error && (
        <ul className="ledger" aria-busy="true">
          {Array.from({ length: 5 }, (_, i) => <li key={i} className="ledger-row skeleton"><span className="sk-thumb" /><span className="sk-line" /></li>)}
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
        <div className="ledger-scroll">
        <ul className="ledger">
          <li className="ledger-head" aria-hidden="true"><span /><span>Album</span><span>Ảnh gốc</span><span>Ảnh chỉnh</span><span>Đã chọn</span><span>Trạng thái</span><span /></li>
          {shown.map((a) => {
            const st = albumStatus(a);
            const raw = rawStatus(a);
            return (
              <li key={a.id} className="ledger-row">
                <Link to={`/album/${a.id}`} className="ledger-thumb" aria-hidden tabIndex={-1}>
                  {a.cover_drive_id ? <img src={img(a.cover_drive_id, 240)} alt="" loading="lazy" /> : <span />}
                </Link>
                <div className="ledger-main">
                  <Link to={`/album/${a.id}`} className="ledger-title">{a.title}</Link>
                  <p className="muted small">{dateVN(a.created_at)}{a.password ? ", có mật khẩu" : ""}</p>
                  {a.sync_error && <p className="form-error small">Lỗi đồng bộ: {a.sync_error}</p>}
                </div>
                <span className="num">{nf(a.original_count)}</span>
                <span className="num">{nf(a.edited_count)}</span>
                <span className="num">{nf(a.selected_count)}{a.max_selections ? `/${a.max_selections}` : ""}</span>
                <div>
                  <span className={`pill pill-${st.key}`}>{st.label}</span>
                  {raw && <p className={`small raw-${raw.tone}`}>{raw.tone === "ok" ? "Đã chép RAW" : raw.text.startsWith("Lỗi") ? "Lỗi chép RAW" : raw.text.split(":")[0].split(",")[0]}</p>}
                </div>
                <div className="ledger-actions">
                  <button className="btn btn-sm" onClick={async () => { await copyText(customerLink(a.slug)); toast.show("Đã copy link gửi khách"); }}>Copy link</button>
                </div>
              </li>
            );
          })}
        </ul>
        </div>
      )}
      </div>
      {toast.node}
    </main>
  );
}
