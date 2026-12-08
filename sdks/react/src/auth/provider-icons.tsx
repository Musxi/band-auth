import type { JSX } from "react";

function normalizeProviderIconKey(providerId: string): string {
  const clean = providerId.trim().toLowerCase().replace(/^social_/, "");
  if (clean === "x") return "twitter";
  return clean;
}

/**
 * 渲染第三方身份提供方轻量 16×16 内联 SVG 图标（零外部依赖，未知 provider 回退通用地球图标）。
 */
export function renderProviderIcon(providerId: string): JSX.Element {
  const key = normalizeProviderIconKey(providerId);
  const baseProps = {
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    "aria-hidden": true as const,
    focusable: "false" as const,
    className: "ba-provider-icon",
  };

  switch (key) {
    case "google":
      return (
        <svg {...baseProps} data-provider-icon="google">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
        </svg>
      );
    case "github":
      return (
        <svg {...baseProps} fill="currentColor" data-provider-icon="github">
          <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
        </svg>
      );
    case "microsoft":
      return (
        <svg {...baseProps} data-provider-icon="microsoft">
          <path fill="#F25022" d="M2 2h9.5v9.5H2z" />
          <path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
          <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" />
          <path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
        </svg>
      );
    case "discord":
      return (
        <svg {...baseProps} data-provider-icon="discord">
          <path fill="#5865F2" d="M19.27 5.33A16.5 16.5 0 0 0 15.18 4c-.18.33-.38.76-.53 1.09a15.3 15.3 0 0 0-5.3 0A11.5 11.5 0 0 0 8.82 4a16.5 16.5 0 0 0-4.1 1.33C2.13 9.2 1.43 12.98 1.78 16.7a16.7 16.7 0 0 0 5.04 2.55c.4-.55.77-1.14 1.08-1.76-.6-.22-1.17-.5-1.7-.82.14-.1.28-.21.41-.32a11.9 11.9 0 0 0 10.78 0c.14.11.27.22.41.32-.53.32-1.1.6-1.7.82.31.62.68 1.21 1.08 1.76a16.6 16.6 0 0 0 5.04-2.55c.41-4.31-.7-8.05-2.95-11.37zM8.68 14.4c-.99 0-1.8-.91-1.8-2.03s.8-2.03 1.8-2.03c1.01 0 1.82.92 1.8 2.03 0 1.12-.8 2.03-1.8 2.03zm6.64 0c-.99 0-1.8-.91-1.8-2.03s.8-2.03 1.8-2.03c1.01 0 1.82.92 1.8 2.03 0 1.12-.79 2.03-1.8 2.03z" />
        </svg>
      );
    case "twitter":
      return (
        <svg {...baseProps} fill="currentColor" data-provider-icon="twitter">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
      );
    case "facebook":
      return (
        <svg {...baseProps} data-provider-icon="facebook">
          <path fill="#1877F2" d="M22 12a10 10 0 1 0-11.56 9.88v-6.99H7.9V12h2.54V9.8c0-2.5 1.49-3.89 3.78-3.89 1.09 0 2.23.2 2.23.2v2.46h-1.26c-1.24 0-1.63.77-1.63 1.56V12h2.78l-.44 2.89h-2.34v6.99A10 10 0 0 0 22 12z" />
        </svg>
      );
    case "twitch":
      return (
        <svg {...baseProps} data-provider-icon="twitch">
          <path fill="#9146FF" d="M4.3 2 2.5 5.6V19h4.6v3l3-3h3.7l5.7-5.7V2H4.3zm13.4 10.6-3.1 3.1h-4l-2.7 2.7v-2.7H4.9V3.8h12.8v8.8zm-2.8-5.3v5.2h-1.8V7.3h1.8zm-4.8 0v5.2H8.3V7.3h1.8z" />
        </svg>
      );
    case "paypal":
      return (
        <svg {...baseProps} data-provider-icon="paypal">
          <path fill="#0070BA" d="M18.9 6.6c.3-2-1.2-3.6-4.1-3.6H7.6c-.6 0-1.1.4-1.2 1L4 19.3c-.1.4.2.8.7.8h3.5l.9-5.6c.1-.6.6-1 1.2-1h2.4c4 0 6.7-1.9 7.3-5.6.1-.4.1-.9-.1-1.3z" />
          <path fill="#009CDE" d="M19.8 8.3c-.7 3.8-3.4 5.7-7.4 5.7h-1.9l-1 6.3c-.1.4.2.7.6.7h3c.5 0 .9-.4 1-.9l.7-4.3c.1-.5.5-.9 1-.9h.6c3.4 0 6-1.4 6.7-5.3.3-1.4 0-2.6-.7-3.3-.2.7-.4 1.3-.6 2z" />
        </svg>
      );
    case "vercel":
      return (
        <svg {...baseProps} fill="currentColor" data-provider-icon="vercel">
          <path d="M12 3 2 20.5h20L12 3z" />
        </svg>
      );
    case "wechat":
      return (
        <svg {...baseProps} data-provider-icon="wechat">
          <path fill="#07C160" fillRule="evenodd" clipRule="evenodd" d="M9.2 4C5.22 4 2 6.7 2 10.02c0 1.9.98 3.58 2.52 4.68l-.64 2.18 2.34-1.2c.94.26 1.95.36 2.98.36.3 0 .6-.01.9-.04A5.2 5.2 0 0 1 9.8 14.3c0-3.04 2.96-5.5 6.6-5.5.24 0 .48.01.72.04C16.46 5.95 13.14 4 9.2 4zm-2.4 4.1a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8zm4.8 0a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8zm4.8 1.7c-3.1 0-5.6 2.08-5.6 4.65 0 2.57 2.5 4.65 5.6 4.65.82 0 1.62-.15 2.34-.42l1.98 1.02-.54-1.84c1.14-.92 1.82-2.2 1.82-3.41 0-2.57-2.5-4.65-5.6-4.65zm-1.9 3.1a.75.75 0 1 1 0 1.5.75.75 0 0 1 0-1.5zm3.8 0a.75.75 0 1 1 0 1.5.75.75 0 0 1 0-1.5z" />
        </svg>
      );
    default:
      return (
        <svg {...baseProps} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" data-provider-icon="generic">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a14.5 14.5 0 0 1 0 18 14.5 14.5 0 0 1 0-18" />
        </svg>
      );
  }
}
