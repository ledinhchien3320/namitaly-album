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

  const loadStaff = () => supabase.from("staff").select("*").order("created_at").then(({ data }) => setStaff((data as Staff[]) ?? []));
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
          <p className="muted small">Nhân viên tự tạo tài khoản ở trang đăng nhập, rồi bạn duyệt ở đây.</p>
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
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}
