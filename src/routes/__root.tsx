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
          toastOptions={{
            className: "bg-card text-foreground border border-border shadow-md",
          }}
        />
        <Scripts />
      </body>
    </html>
  );
}
