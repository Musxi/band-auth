import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../sdks/react/dist/styles.css";
import { BandAuthProvider, SignInModal, type SignInModalMotion } from "../../sdks/react/dist/index.js";

const MOTIONS: SignInModalMotion[] = ["fade-scale", "slide-up", "spring-scale", "fade", "auto", "none"];
const params = new URLSearchParams(window.location.search);
const motionParam = params.get("motion");
const initialMotion: SignInModalMotion = MOTIONS.includes(motionParam as SignInModalMotion)
  ? (motionParam as SignInModalMotion)
  : "fade-scale";
const initialOpen = params.get("autoOpen") === "1";

declare global {
  interface Window {
    __reactUiFixture?: {
      open: () => void;
      close: () => void;
      setMotion: (motion: SignInModalMotion) => void;
      getEvents: () => string[];
    };
  }
}

function FixtureApp() {
  const [open, setOpen] = useState(initialOpen);
  const [motion, setMotion] = useState<SignInModalMotion>(initialMotion);
  const [openCalls, setOpenCalls] = useState(initialOpen ? 1 : 0);
  const [closeCalls, setCloseCalls] = useState(0);
  const [events, setEvents] = useState<string[]>([]);
  const logRef = useRef<HTMLPreElement | null>(null);
  const eventsRef = useRef<string[]>([]);
  const openRef = useRef(open);
  openRef.current = open;
  const motionRef = useRef(motion);
  motionRef.current = motion;

  useEffect(() => {
    const startedAt = performance.now();
    let prevSignature = "";
    const check = () => {
      const modal = document.querySelector("[data-band-auth-modal-portal]");
      const hiddenPlaceholder = Boolean(document.querySelector("[data-band-auth-loading-delay]"));
      const loadingPreset = Boolean(document.querySelector("[data-loading-preset]"));
      const timeoutCard = Boolean(document.querySelector("[data-loading-timeout]"));
      const signInForm = Boolean(document.querySelector("[data-idp-signin]"));
      const state = modal?.getAttribute("data-band-auth-modal-state") ?? (modal ? "unknown" : "absent");
      const signature = [
        `modal=${modal ? "yes" : "no"}`,
        `state=${state}`,
        `hidden=${hiddenPlaceholder ? 1 : 0}`,
        `preset=${loadingPreset ? 1 : 0}`,
        `timeout=${timeoutCard ? 1 : 0}`,
        `form=${signInForm ? 1 : 0}`,
      ].join(",");
      if (signature === prevSignature) return;
      prevSignature = signature;
      const line = `${Math.round(performance.now() - startedAt)}ms ${signature}`;
      eventsRef.current = [...eventsRef.current, line];
      if (logRef.current) logRef.current.textContent = eventsRef.current.join("\n");
      setEvents(eventsRef.current);
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        "data-band-auth-modal-state",
        "data-band-auth-motion",
        "data-state",
        "data-loading-phase",
        "data-loading-timeout",
        "data-loading-preset",
        "data-idp-signin",
      ],
    });
    check();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    window.__reactUiFixture = {
      open: () => {
        setOpenCalls((n) => n + 1);
        setOpen(true);
      },
      close: () => setOpen(false),
      setMotion: (next) => {
        if (MOTIONS.includes(next)) setMotion(next);
      },
      getEvents: () => eventsRef.current,
    };
    return () => {
      delete window.__reactUiFixture;
    };
  }, []);

  const changeOpen = (next: boolean) => {
    if (next) setOpenCalls((n) => n + 1);
    else setCloseCalls((n) => n + 1);
    setOpen(next);
  };

  return (
    <div
      id="fixture-app-shell"
      data-fixture-open={open ? "1" : "0"}
      data-fixture-motion={motion}
      data-fixture-open-calls={openCalls}
      data-fixture-close-calls={closeCalls}
      style={{ minHeight: "160vh", padding: "24px", fontFamily: "system-ui, sans-serif" }}
    >
      <main style={{ width: "100%", maxWidth: "860px", minWidth: 0, margin: "0 auto", display: "grid", gap: "16px" }}>
        <h1>React SDK 弹窗验收夹具</h1>
        <p id="fixture-config-summary">
          当前动效：<strong data-fixture-current-motion>{motion}</strong>；打开回调：{openCalls}；关闭回调：{closeCalls}
        </p>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" }}>
          <button
            id="open-modal"
            type="button"
            onClick={() => changeOpen(true)}
            style={{ padding: "10px 18px", borderRadius: "8px", border: "1px solid #2563eb", background: "#2563eb", color: "#fff" }}
          >
            打开登录弹窗
          </button>
          <label htmlFor="motion-select">
            动效预设
            <select
              id="motion-select"
              value={motion}
              onChange={(event) => setMotion(event.target.value as SignInModalMotion)}
              style={{ marginLeft: "8px", padding: "6px 10px" }}
            >
              {MOTIONS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <button id="background-action" type="button" style={{ padding: "10px 18px" }}>
            背景操作按钮
          </button>
        </div>

        <section style={{ display: "grid", gap: "8px", padding: "16px", border: "1px solid #cbd5e1", borderRadius: "8px" }}>
          <h2 style={{ margin: 0, fontSize: "16px" }}>背景内容区</h2>
          <p>
            这里用于验证页面滚动锁定、背景 inert/aria-hidden 隔离与焦点恢复。页面保留足够高度以便检查滚动位置。
          </p>
          <a id="background-link" href="#background-section">
            背景导航链接
          </a>
          <div style={{ height: "120vh", background: "linear-gradient(#f8fafc, #e2e8f0)", borderRadius: "8px" }} />
          <div id="background-section">背景底部锚点</div>
        </section>

        <pre
          id="fixture-event-log"
          ref={logRef}
          style={{ margin: 0, padding: "12px", background: "#0f172a", color: "#e2e8f0", borderRadius: "8px", minHeight: "120px", whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "break-word", minWidth: 0 }}
        >
          {events.join("\n")}
        </pre>
      </main>

      <BandAuthProvider baseUrl="/api" clientId="cs_fixture_react_ui" locale="zh-CN">
        <SignInModal
          open={open}
          motion={motion}
          bffBasePath=""
          onOpenChange={changeOpen}
          onSuccess={() => {
            document.documentElement.dataset.fixtureSignedIn = "1";
          }}
        />
      </BandAuthProvider>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<FixtureApp />);
