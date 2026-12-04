import React from "react";
import ReactDOM from "react-dom/client";
import { BandAuthProvider } from "@band-auth/react";
import "@band-auth/react/styles.css";
import "./styles/index.css";
import { ThemeProvider } from "./components/theme-provider";
import { API_BASE } from "./lib/http-client";
import App from "./app";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider>
      <BandAuthProvider transport={{ kind: "console", baseUrl: API_BASE }} autoLoad={false}>
        <App />
      </BandAuthProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
