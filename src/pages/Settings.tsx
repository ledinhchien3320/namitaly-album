import { useEffect, useState, type FormEvent } from "react";
import { notifyCall, supabase, type Package, type StudioCategory } from "../lib/supabase";
import { disablePush, enablePush, pushState, type PushState } from "../lib/push";
import { useAuth } from "../lib/auth";

type S = { categories: StudioCategory[]; studio_name: string; logo_url: string | null; hotline: string | null; address: string | null; website: string | null; facebook: string | null; zalo: string | null };
type Staff = { user_id: string; email: string; role: "admin" | "staff" | "pending"; created_at: string };
const ROLE = { admin: "Quản lý", staff: "Nhân viên", pending: "Chờ duyệt" };

export default function Settings() {
  const { role, session } = useAuth();
  const isAdmin = role === "admin";
  const [s, setS] = useState<S | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [msg, setMsg] = useState("");
  const [invites, setInvites] = useState<{ email: string; invited_at: string }[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteMsg, setInviteMsg] = useState("");
  const [exporting, setExporting] = useState(false);
  const [pkgs, setPkgs] = useState<(Omit<Package, "id"> & { id?: string })[]>([]);
  const [removedPkgs, setRemovedPkgs] = useState<string[]>([]);
  const [pkgMsg, setPkgMsg] = useState("");
  const [push, setPush] = useState<PushState | null>(null);
  const [pushMsg, setPushMsg] = useState("");
  const [tg, setTg] = useState<{ telegram_token: string | null; telegram_chats: { id: number; title: string }[]; on_submit: boolean; on_comment: boolean } | null>(null);
  const [tgToken, setTgToken] = useState("");
  const [tgMsg, setTgMsg] = useState("");
  const [tgBusy, setTgBusy] = useState(false);

  const loadStaff = () => {
    void supabase.from("staff_invites").select("email, invited_at").order("invited_at").then(({ data }) => setInvites(data ?? []));
    return supabase.from("staff").select("*").order("created_at").then(({ data }) => setStaff((data as Staff[]) ?? []));
  };
  useEffect(() => {
    supabase.from("studio_settings").select("*").eq("id", 1).single().then(({ data }) => data && setS({ ...(data as S), categories: (data as S).categories ?? [] }));
    supabase.from("packages").select("*").order("sort").order("name").then(({ data }) => setPkgs((data as Package[]) ?? []));
    pushState().then(setPush).catch(() => setPush("unsupported"));
    if (isAdmin) supabase.from("notify_config").select("*").eq("id", 1).maybeSingle().then(({ data }) => { if (data) { setTg(data); setTgToken(data.telegram_token ?? ""); } });
    if (isAdmin) void loadStaff();
  }, [isAdmin]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!s) return;
    const { error } = await supabase.from("studio_settings").update({ ...s, categories: s.categories.map((c) => ({ ...c, name: c.name.trim() })).filter((c) => c.name && c.name.toLowerCase() !== "ảnh"), updated_at: new Date().toISOString() }).eq("id", 1);
    setMsg(error ? "Chưa lưu được: " + error.message : "Đã lưu thông tin studio");
  };
  const setRole = async (u: Staff, r: Staff["role"]) => {
    await supabase.from("staff").update({ role: r }).eq("user_id", u.user_id);
    void loadStaff();
  };
  const remove = async (u: Staff) => {
    if (!confirm(`Gỡ quyền của ${u.email}? Họ sẽ không vào được trang quản lý.`)) return;
    await supabase.from("staff").delete().eq("user_id", u.user_id);
    void loadStaff();
  };

    const invite = async (e: FormEvent) => {
    e.preventDefault();
    const email = inviteEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setInviteMsg("Email chưa đúng dạng."); return; }
    if (staff.some((u) => u.email.toLowerCase() === email)) { setInviteMsg("Email này đã có tài khoản."); return; }
    const { error } = await supabase.from("staff_invites").upsert({ email, invited_by: session?.user.id });
    if (error) { setInviteMsg("Chưa thêm được: " + error.message); return; }
    setInviteEmail(""); setInviteMsg(`Đã mời ${email}. Nhắn họ vào trang đăng nhập, bấm Tạo tài khoản bằng đúng email này.`);
    void loadStaff();
  };
  const uninvite = async (email: string) => {
    await supabase.from("staff_invites").delete().eq("email", email);
    void loadStaff();
  };
  const savePackages = async () => {
    setPkgMsg("");
    const rows = pkgs.map((g, i) => ({ ...g, name: g.name.trim(), sort: i })).filter((g) => g.name);
    if (removedPkgs.length) await supabase.from("packages").delete().in("id", removedPkgs);
    const fresh = rows.filter((g) => !g.id).map(({ id: _id, ...g }) => g);
    const old = rows.filter((g) => g.id);
    const errs = [
      fresh.length ? (await supabase.from("packages").insert(fresh)).error : null,
      old.length ? (await supabase.from("packages").upsert(old)).error : null,
    ].filter(Boolean);
    setRemovedPkgs([]);
    const { data } = await supabase.from("packages").select("*").order("sort").order("name");
    setPkgs((data as Package[]) ?? []);
    setPkgMsg(errs.length ? "Chưa lưu được: " + errs[0]!.message : "Đã lưu các gói");
  };

  const togglePush = async () => {
    setPushMsg("");
    try { setPush(push === "on" ? await disablePush() : await enablePush()); }
    catch (e) { setPushMsg("Chưa bật được: " + (e as Error).message); }
  };
  const connectTelegram = async () => {
    setTgBusy(true); setTgMsg("");
    try {
      const r = await notifyCall<{ bot: string; chats: { id: number; title: string }[] }>({ action: "connect", token: tgToken });
      setTg((t) => ({ ...(t ?? { on_submit: true, on_comment: true }), telegram_token: tgToken, telegram_chats: r.chats }));
      setTgMsg(r.chats.length
        ? `Đã kết nối bot @${r.bot} với ${r.chats.map((c) => c.title).join(", ")}. Mỗi nơi vừa nhận một tin chào.`
        : `Mã bot đúng (@${r.bot}) nhưng bot chưa thấy ai nhắn. Mở Telegram, nhắn cho @${r.bot} một tin bất kỳ (hoặc thêm bot vào nhóm của tiệm rồi nhắn trong nhóm), sau đó bấm Kết nối lại.`);
    } catch (e) { setTgMsg((e as Error).message); }
    setTgBusy(false);
  };
  const testNotify = async () => {
    setTgBusy(true); setTgMsg("");
    try {
      const r = await notifyCall<{ ok: boolean; errors: string[] }>({ action: "test" });
      setTgMsg(r.ok ? "Đã gửi tin thử tới Telegram và các máy đã bật thông báo." : "Có chỗ chưa gửi được: " + r.errors.join("; "));
    } catch (e) { setTgMsg((e as Error).message); }
    setTgBusy(false);
  };
  const setTgFlag = async (k: "on_submit" | "on_comment", v: boolean) => {
    setTg((t) => (t ? { ...t, [k]: v } : t));
    await supabase.from("notify_config").update({ [k]: v }).eq("id", 1);
  };
  const removeChat = async (id: number) => {
    if (!tg) return;
    const chats = tg.telegram_chats.filter((c) => c.id !== id);
    setTg({ ...tg, telegram_chats: chats });
    await supabase.from("notify_config").update({ telegram_chats: chats }).eq("id", 1);
  };

  const exportAll = async () => {
    setExporting(true);
    const { data, error } = await supabase.rpc("admin_export");
    setExporting(false);
    if (error) { setMsg("Chưa tải được bản sao lưu: " + error.message); return; }
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `namitaly-album-sao-luu-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  if (!s) return <div className="page-loading" role="status" aria-label="Đang tải" />;
  const field = (k: Exclude<keyof S, "categories">, label: string, type = "text", ph = "") => (
    <label className="field">
      <span>{label}</span>
      <input type={type} value={(s[k] as string | null) ?? ""} placeholder={ph} disabled={!isAdmin} onChange={(e) => setS({ ...s, [k]: e.target.value || null })} />
    </label>
  );

  return (
    <main className="container page narrow">
      <h1>Cài đặt</h1>
      <form className="form" onSubmit={save}>
        <fieldset className="fieldset">
          <legend>Thông tin hiện trên trang khách xem</legend>
          {field("studio_name", "Tên studio")}
          {field("logo_url", "Link ảnh logo (PNG nền trong)", "url", "https://…")}
          {field("hotline", "Hotline", "tel")}
          {field("zalo", "Số Zalo", "tel")}
          {field("facebook", "Trang Facebook", "url", "https://facebook.com/…")}
          {field("website", "Website", "url", "https://…")}
          {field("address", "Địa chỉ")}
        </fieldset>
        <fieldset className="fieldset">
          <legend>Các mục chọn ảnh</legend>
          <p className="muted small">Tên mục hiện cho khách và là tên thư mục con khi Copy RAW chép ảnh. Đổi tên ở đây chỉ áp dụng cho album tạo sau.</p>
          {s.categories.map((c, i) => (
            <div key={c.key} className="folder-row">
              <input aria-label={`Tên mục ${i + 1}`} value={c.name} disabled={!isAdmin}
                onChange={(e) => setS({ ...s, categories: s.categories.map((x) => (x.key === c.key ? { ...x, name: e.target.value } : x)) })} />
              {isAdmin && <button type="button" className="btn btn-quiet" onClick={() => setS({ ...s, categories: s.categories.filter((x) => x.key !== c.key) })} disabled={s.categories.length <= 1}>Bỏ</button>}
            </div>
          ))}
          {isAdmin && <div><button type="button" className="btn btn-sm" onClick={() => setS({ ...s, categories: [...s.categories, { key: "m" + Date.now().toString(36), name: "Ảnh " }] })}>Thêm mục</button></div>}
        </fieldset>
        {isAdmin && <div className="form-actions"><button className="btn btn-primary">Lưu</button>{msg && <span className="form-ok" role="status">{msg}</span>}</div>}
      </form>

      <section className="step">
        <h2>Gói chụp</h2>
        <p className="muted small">Số ảnh khách được chọn cho từng mục. Khi tạo album chỉ cần chọn gói, số lượng tự điền.</p>
        {pkgs.length > 0 && (
          <div className="pkg-scroll">
            <table className="table pkg-table">
              <thead><tr><th>Tên gói</th>{s.categories.map((c) => <th key={c.key}>{c.name}</th>)}<th><span className="visually-hidden">Thao tác</span></th></tr></thead>
              <tbody>
                {pkgs.map((g, i) => (
                  <tr key={g.id ?? "new" + i}>
                    <td><input aria-label="Tên gói" value={g.name} disabled={!isAdmin} placeholder="Gói Vàng"
                      onChange={(e) => setPkgs(pkgs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></td>
                    {s.categories.map((c) => (
                      <td key={c.key}><input aria-label={`${g.name || "Gói"}: ${c.name}`} type="number" min={0} inputMode="numeric" disabled={!isAdmin}
                        value={g.quotas[c.key] ?? ""} placeholder="0"
                        onChange={(e) => setPkgs(pkgs.map((x, j) => (j === i ? { ...x, quotas: { ...x.quotas, [c.key]: Number(e.target.value) || 0 } } : x)))} /></td>
                    ))}
                    <td className="row-actions">{isAdmin && <button className="btn btn-sm btn-quiet" onClick={() => { if (g.id) setRemovedPkgs((r) => [...r, g.id!]); setPkgs(pkgs.filter((_, j) => j !== i)); }}>Xoá</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {isAdmin && (
          <div className="form-actions">
            <button className="btn" onClick={() => setPkgs([...pkgs, { name: "", quotas: {}, sort: pkgs.length }])}>Thêm gói</button>
            <button className="btn btn-primary" onClick={savePackages}>Lưu các gói</button>
            {pkgMsg && <span className="small" role="status">{pkgMsg}</span>}
          </div>
        )}
      </section>

      <section className="step">
        <h2>Thông báo</h2>
        <p className="muted small">Báo ngay khi khách bấm Gửi lựa chọn, và gom ghi chú của khách mỗi 2 phút.</p>

        <div className="notify-block">
          <h3>Trên máy này</h3>
          {push === "ios-install" && <p className="small">Trên iPhone, thông báo chỉ chạy khi web được thêm ra màn hình chính: bấm nút Chia sẻ trong Safari, chọn <b>Thêm vào MH chính</b>, mở web từ biểu tượng Namitaly vừa tạo rồi vào lại mục này.</p>}
          {push === "unsupported" && <p className="small muted">Trình duyệt này chưa hỗ trợ thông báo. Dùng Chrome, Edge hoặc Safari bản mới.</p>}
          {push === "denied" && <p className="small">Bạn đã chặn thông báo cho trang này. Mở cài đặt trang trong trình duyệt (biểu tượng ổ khoá cạnh địa chỉ web), cho phép Thông báo rồi tải lại trang.</p>}
          {(push === "on" || push === "off") && (
            <div className="row">
              <button className={push === "on" ? "btn" : "btn btn-primary"} onClick={togglePush}>{push === "on" ? "Tắt thông báo trên máy này" : "Bật thông báo trên máy này"}</button>
              {push === "on" && <span className="small form-ok">Máy này đang nhận thông báo.</span>}
            </div>
          )}
          {pushMsg && <p className="small form-error" role="alert">{pushMsg}</p>}
        </div>

        {isAdmin && (
          <div className="notify-block">
            <h3>Telegram</h3>
            <ol className="small steps-list">
              <li>Mở Telegram, tìm <b>@BotFather</b>, gửi <code>/newbot</code>, đặt tên (ví dụ Namitaly Album) và một tên kết thúc bằng <code>bot</code>.</li>
              <li>BotFather gửi lại một mã dài. Dán mã đó vào ô dưới.</li>
              <li>Nhắn cho bot vừa tạo một tin bất kỳ. Muốn cả nhóm nhận tin thì thêm bot vào nhóm của tiệm và nhắn một tin trong nhóm.</li>
              <li>Bấm Kết nối.</li>
            </ol>
            <div className="row">
              <label className="field grow">
                <span>Mã bot</span>
                <input type="password" value={tgToken} onChange={(e) => setTgToken(e.target.value)} placeholder="123456789:AA…" autoComplete="off" spellCheck={false} />
              </label>
              <button className="btn btn-primary" onClick={connectTelegram} disabled={tgBusy || !tgToken.trim()}>{tgBusy ? "Đang kết nối…" : tg?.telegram_chats.length ? "Kết nối lại" : "Kết nối"}</button>
            </div>
            {tg && tg.telegram_chats.length > 0 && (
              <ul className="chat-list">
                {tg.telegram_chats.map((c) => (
                  <li key={c.id}><span>{c.title}</span><button className="link-btn small" onClick={() => removeChat(c.id)}>Bỏ</button></li>
                ))}
              </ul>
            )}
            {tg && (
              <div className="row">
                <label className="check"><input type="checkbox" checked={tg.on_submit} onChange={(e) => setTgFlag("on_submit", e.target.checked)} /><span>Báo khi khách gửi lựa chọn</span></label>
                <label className="check"><input type="checkbox" checked={tg.on_comment} onChange={(e) => setTgFlag("on_comment", e.target.checked)} /><span>Báo khi khách để lại ghi chú</span></label>
              </div>
            )}
            <div><button className="btn btn-sm" onClick={testNotify} disabled={tgBusy}>Gửi tin thử</button></div>
            {tgMsg && <p className="small" role="status">{tgMsg}</p>}
          </div>
        )}
      </section>

      {isAdmin && (
        <section className="step">
          <h2>Tài khoản</h2>
          <p className="muted small">Chỉ email được mời mới tạo được tài khoản. Thêm email nhân viên ở đây, rồi nhắn họ vào trang đăng nhập bấm Tạo tài khoản.</p>
          <form className="row" onSubmit={invite}>
            <label className="field grow">
              <span>Mời nhân viên bằng email</span>
              <input type="email" value={inviteEmail} onChange={(e) => { setInviteEmail(e.target.value); setInviteMsg(""); }} placeholder="tenban@gmail.com" autoComplete="off" />
            </label>
            <button className="btn btn-primary">Mời</button>
          </form>
          {inviteMsg && <p className="small" role="status">{inviteMsg}</p>}
          <table className="table">
            <thead><tr><th>Email</th><th>Quyền</th><th><span className="visually-hidden">Thao tác</span></th></tr></thead>
            <tbody>
              {staff.map((u) => (
                <tr key={u.user_id}>
                  <td>{u.email}{u.user_id === session?.user.id ? " (bạn)" : ""}</td>
                  <td>{ROLE[u.role]}</td>
                  <td className="row-actions">
                    {u.user_id !== session?.user.id && (
                      <>
                        {u.role === "pending" && <button className="btn btn-sm btn-primary" onClick={() => setRole(u, "staff")}>Duyệt</button>}
                        {u.role === "staff" && <button className="btn btn-sm" onClick={() => setRole(u, "admin")}>Cho làm quản lý</button>}
                        {u.role === "admin" && <button className="btn btn-sm" onClick={() => setRole(u, "staff")}>Về nhân viên</button>}
                        <button className="btn btn-sm btn-quiet" onClick={() => remove(u)}>Gỡ</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {invites.map((v) => (
                <tr key={v.email}>
                  <td>{v.email}</td>
                  <td className="muted">Đã mời, chưa tạo tài khoản</td>
                  <td className="row-actions"><button className="btn btn-sm btn-quiet" onClick={() => uninvite(v.email)}>Huỷ mời</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {isAdmin && (
        <section className="step">
          <h2>Sao lưu</h2>
          <p className="muted small">Hệ thống tự lưu một bản mỗi sáng Chủ nhật và giữ 8 tuần gần nhất. Bản đó nằm cùng chỗ với dữ liệu, nên mỗi tháng bạn nên tải thêm một bản về máy hoặc ổ NAS cho chắc.</p>
          <div><button className="btn" onClick={exportAll} disabled={exporting}>{exporting ? "Đang chuẩn bị…" : "Tải bản sao lưu về máy"}</button></div>
        </section>
      )}
    </main>
  );
}
