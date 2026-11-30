import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import LoginPage from "./LoginPage";
import ConsentPage from "./ConsentPage";
import SelectAccountPage from "./SelectAccountPage";

// 静态站点需把 /login、/consent、/select-account 都回退到 index.html
// （Vite dev 已内置 history fallback）
const path = window.location.pathname.replace(/\/$/, "");
const page = path.endsWith("/consent")
  ? <ConsentPage />
  : path.endsWith("/select-account")
    ? <SelectAccountPage />
    : <LoginPage />;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{page}</React.StrictMode>,
);
