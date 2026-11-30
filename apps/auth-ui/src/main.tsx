import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import LoginPage from "./LoginPage";
import ConsentPage from "./ConsentPage";

// 静态站点需把 /login 与 /consent 都回退到 index.html（Vite dev 已内置 history fallback）
const isConsent = window.location.pathname.replace(/\/$/, "").endsWith("/consent");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isConsent ? <ConsentPage /> : <LoginPage />}</React.StrictMode>,
);
