import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";

export default function Login() {
  const { session } = useAuth();
  const loc = useLocation() as { state?: { from?: string } };
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "ok"; text: string } | null>(null);

  if (session) return <Navigate to={loc.state?.from ?? "/"} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    if (mode === "in") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setMsg({ kind: "error", text: error.message === "Invalid login credentials" ? "Sai email hoặc mật khẩu." : error.message });
    } else {
      const { data, error } = await supabase.auth.signUp({
        email, password,
        options: { emailRedirectTo: location.origin + location.pathname },
      });
      if (error) setMsg({ kind: "error", text: /database error|not_invited/i.test(error.message) ? "Email này chưa được studio mời. Nhờ quản lý thêm email của bạn ở mục Cài đặt, rồi tạo tài khoản lại." : error.message });
      else if (!data.session) {
        // the database confirms staff emails itself; sign straight in
        const { error: e2 } = await supabase.auth.signInWithPassword({ email, password });
        if (e2) setMsg({ kind: "ok", text: "Đã tạo tài khoản. Nếu chưa vào được, mở email xác nhận rồi đăng nhập." });
      }
    }
    setBusy(false);
  };

  return (
    <main className="auth">
      <form className="auth-card" onSubmit={submit}>
        <p className="wordmark static">Namitaly <span>album</span></p>
        <h1>{mode === "in" ? "Đăng nhập quản lý" : "Tạo tài khoản nhân viên"}</h1>
        <label className="field">
          <span>Email</span>
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Mật khẩu</span>
          <input type="password" autoComplete={mode === "in" ? "current-password" : "new-password"} minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {msg && <p className={msg.kind === "error" ? "form-error" : "form-ok"} role="alert">{msg.text}</p>}
        <button className="btn btn-primary" disabled={busy}>{busy ? "Đang xử lý…" : mode === "in" ? "Đăng nhập" : "Tạo tài khoản"}</button>
        <p className="muted small">
          {mode === "in" ? "Nhân viên mới? " : "Đã có tài khoản? "}
          <button type="button" className="link-btn" onClick={() => { setMode(mode === "in" ? "up" : "in"); setMsg(null); }}>
            {mode === "in" ? "Tạo tài khoản" : "Đăng nhập"}
          </button>
        </p>
        {mode === "up" && <p className="muted small">Tài khoản đầu tiên là quản lý. Các tài khoản sau chờ quản lý duyệt.</p>}
      </form>
    </main>
  );
}
