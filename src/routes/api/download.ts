import { createFileRoute } from "@tanstack/react-router";
import { ALLOWED_MEDIA_HOSTS, isAllowedMediaUrl, sanitizeFilename } from "@/lib/x-url";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

function isAllowedUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (!ALLOWED_MEDIA_HOSTS.has(url.hostname)) return false;
    if (url.username || url.password) return false;
    return true;
  } catch {
    return false;
  }
}

async function fetchMedia(src: string, range: string | null): Promise<Response> {
  let current = src;
  for (let i = 0; i < 4; i++) {
    if (!isAllowedUrl(current)) {
      throw new Error("blocked_host");
    }
    const headers = new Headers({
      "User-Agent": UA,
      Referer: "https://x.com/",
      Accept: "video/mp4,video/*,*/*",
    });
    if (range) headers.set("Range", range);

    const res = await fetch(current, {
      method: "GET",
      redirect: "manual",
      headers,
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error("bad_redirect");
      current = new URL(loc, current).toString();
      continue;
    }
    return res;
  }
  throw new Error("too_many_redirects");
}

function contentDisposition(name: string): string {
  const base = sanitizeFilename(name.replace(/\.mp4$/i, "")) + ".mp4";
  const ascii = base.replace(/[^\x20-\x7E]/g, "_") || "x-video.mp4";
  const encoded = encodeURIComponent(base);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export const Route = createFileRoute("/api/download")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const src = url.searchParams.get("u") ?? "";
        const name = url.searchParams.get("name") ?? "x-video.mp4";
        const inline = url.searchParams.get("inline") === "1";
        if (!src || !isAllowedMediaUrl(src) || !isAllowedUrl(src)) {
          return jsonError("不允许的下载地址", 400);
        }

        const range = request.headers.get("range");
        let upstream: Response;
        try {
          upstream = await fetchMedia(src, range);
        } catch {
          return jsonError("视频源无法访问", 502);
        }

        const ok = upstream.status === 200 || upstream.status === 206;
        if (!ok || !upstream.body) {
          return jsonError("视频源返回异常", 502);
        }

        const contentType = upstream.headers.get("content-type") ?? "video/mp4";
        if (contentType.includes("text/html")) {
          return jsonError("视频源返回异常", 502);
        }

        const headers = new Headers();
        headers.set("Content-Type", contentType.includes("video") ? contentType : "video/mp4");
        headers.set(
          "Content-Disposition",
          inline
            ? `inline; filename="${sanitizeFilename(name.replace(/\.mp4$/i, ""))}.mp4"`
            : contentDisposition(name),
        );
        headers.set("Cache-Control", "private, max-age=3600");
        headers.set("Accept-Ranges", "bytes");
        const length = upstream.headers.get("content-length");
        if (length) headers.set("Content-Length", length);
        const contentRange = upstream.headers.get("content-range");
        if (contentRange) headers.set("Content-Range", contentRange);

        return new Response(upstream.body, { status: upstream.status, headers });
      },
    },
  },
});
