import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";

type S = { studio_name: string; logo_url: string | null; hotline: string | null; address: string | null; website: string | null; facebook: string | null; zalo: string | null };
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

  const loadStaff = () => {
    void supabase.from("staff_invites").select("email, invited_at").order("invited_at").then(({ data }) => setInvites(data ?? []));
    return supabase.from("staff").select("*").order("created_at").then(({ data }) => setStaff((data as Staff[]) ?? []));
  };
  useEffect(() => {
    supabase.from("studio_settings").select("*").eq("id", 1).single().then(({ data }) => setS(data as S));
    if (isAdmin) void loadStaff();
  }, [isAdmin]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!s) return;
    const { error } = await supabase.from("studio_settings").update({ ...s, updated_at: new Date().toISOString() }).eq("id", 1);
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
  const field = (k: keyof S, label: string, type = "text", ph = "") => (
    <label className="field">
      <span>{label}</span>
      <input type={type} value={s[k] ?? ""} placeholder={ph} disabled={!isAdmin} onChange={(e) => setS({ ...s, [k]: e.target.value || null })} />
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
        {isAdmin && <div className="form-actions"><button className="btn btn-primary">Lưu</button>{msg && <span className="form-ok" role="status">{msg}</span>}</div>}
      </form>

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
