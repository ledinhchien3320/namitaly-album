import { NavLink, Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";

/** Top bar for staff screens: four destinations do not earn a sidebar. */
export function StaffOnly() {
  const { session, role, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="page-loading" role="status" aria-label="Đang tải" />;
  if (!session) return <Navigate to="/dang-nhap" replace state={{ from: loc.pathname }} />;
  if (role === "pending") {
    return (
      <main className="center-note">
        <h1>Đang chờ duyệt</h1>
        <p>Tài khoản {session.user.email} đã tạo xong. Nhờ quản lý studio duyệt trong mục Cài đặt, rồi tải lại trang.</p>
        <button className="btn" onClick={() => supabase.auth.signOut()}>Đăng xuất</button>
      </main>
    );
  }
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="wordmark" end>Namitaly <span>album</span></NavLink>
          <nav aria-label="Quản lý">
            <NavLink to="/" end>Album</NavLink>
            <NavLink to="/loc-anh">Lọc ảnh</NavLink>
            <NavLink to="/cai-dat">Cài đặt</NavLink>
          </nav>
          <button className="link-btn" onClick={() => supabase.auth.signOut()}>Đăng xuất</button>
        </div>
      </header>
      <Outlet />
    </>
  );
}
