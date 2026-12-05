import type { CSSProperties } from "react";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { Toaster } from "sonner";
import { AuthProvider } from "@/lib/auth/provider";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import appCss from "../styles.css?url";

const APP_NAME = "影取 · X 视频下载";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: APP_NAME },
      {
        name: "description",
        content: "粘贴 X / Twitter 视频链接，解析清晰度并下载到本地。",
      },
      { name: "theme-color", content: "#f4f2ec" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/x/favicon.svg" },
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/x/__grok/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/x/__grok/icon-180.png" },
    ],
  }),
  component: RootDocument,
});

function RootDocument() {
  return (
    <html lang="zh-CN" className="antialiased">
      <head>
        <HeadContent />
      </head>
      <body className="min-h-dvh bg-background text-foreground">
        <PreviewHostBridge />
        <AuthProvider>
          <Outlet />
        </AuthProvider>
        <Toaster
          theme="light"
          position="top-center"
          richColors
          style={
            {
              "--normal-bg": "var(--color-card)",
              "--normal-border": "var(--color-input)",
              "--normal-text": "var(--color-foreground)",
              "--success-bg": "var(--color-success-soft)",
              "--success-border": "var(--color-success-border)",
              "--success-text": "var(--color-success-foreground)",
              "--error-bg": "var(--color-danger-soft)",
              "--error-border": "var(--color-danger-border)",
              "--error-text": "var(--color-danger-foreground)",
              "--info-bg": "var(--color-info-soft)",
              "--info-border": "var(--color-info-border)",
              "--info-text": "var(--color-info-foreground)",
              "--warning-bg": "var(--color-warning-soft)",
              "--warning-border": "var(--color-warning-border)",
              "--warning-text": "var(--color-warning-foreground)",
              "--border-radius": "var(--radius-lg)",
              fontFamily: "var(--font-sans)",
            } as CSSProperties
          }
          toastOptions={{
            classNames: {
              toast:
                "!shadow-md !font-sans focus-visible:!outline-2 focus-visible:!outline-offset-2 focus-visible:!outline-primary",
              title: "!font-semibold",
              description: "!text-secondary-ink",
              success: "!bg-success-soft !border-success-border !text-success-foreground",
              error: "!bg-danger-soft !border-danger-border !text-danger-foreground",
              actionButton:
                "!h-auto !min-h-11 sm:!min-h-9 !px-3 !rounded-md !bg-primary !text-primary-foreground !font-semibold hover:!bg-primary-hover focus-visible:!outline-2 focus-visible:!outline-offset-2 focus-visible:!outline-primary focus-visible:!shadow-none",
            },
          }}
        />
        <Scripts />
      </body>
    </html>
  );
}
