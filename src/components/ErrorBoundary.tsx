import { Component, type ReactNode } from "react";

/** A crash in one screen shows a way out instead of an empty page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    const chunk = /Loading chunk|dynamically imported module|Importing a module script failed/i.test(this.state.error.message);
    return (
      <main className="center-note" role="alert">
        <h1>Trang gặp lỗi</h1>
        <p>{chunk ? "Web vừa được cập nhật. Tải lại trang để dùng bản mới." : "Tải lại trang để thử lại. Nếu vẫn lỗi, chụp màn hình gửi studio."}</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>Tải lại</button>
        <p className="muted small">{this.state.error.message.slice(0, 200)}</p>
      </main>
    );
  }
}
