import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./lib/auth";
import { StaffOnly } from "./components/Shell";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./styles/app.css";

// Hash URLs (#/a/xxxx) keep every link working on GitHub Pages, which has no server-side routing.
const Gallery = lazy(() => import("./pages/Gallery"));
const Login = lazy(() => import("./pages/Login"));
const Albums = lazy(() => import("./pages/Albums"));
const AlbumEdit = lazy(() => import("./pages/AlbumEdit"));
const AlbumManage = lazy(() => import("./pages/AlbumManage"));
const PhotoFilter = lazy(() => import("./pages/PhotoFilter"));
const Settings = lazy(() => import("./pages/Settings"));

const Loading = () => <div className="page-loading" role="status" aria-label="Đang tải" />;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
    <AuthProvider>
      <HashRouter>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/a/:slug" element={<Gallery />} />
            <Route path="/dang-nhap" element={<Login />} />
            <Route element={<StaffOnly />}>
              <Route path="/" element={<Albums />} />
              <Route path="/album/moi" element={<AlbumEdit />} />
              <Route path="/album/:id" element={<AlbumManage />} />
              <Route path="/album/:id/sua" element={<AlbumEdit />} />
              <Route path="/loc-anh" element={<PhotoFilter />} />
              <Route path="/cai-dat" element={<Settings />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </HashRouter>
    </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
