import { createFileRoute } from "@tanstack/react-router";
import { fetchAllowedMedia, isAllowedUpstreamUrl } from "@/lib/upstream-fetch";
import { isAllowedMediaUrl, sanitizeFilename } from "@/lib/x-url";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

function contentDisposition(name: string, inline = false): string {
  const base = sanitizeFilename(name.replace(/\.mp4$/i, "")) + ".mp4";
  const ascii = /^[\x20-\x7E]*[\x21-\x7E]/.test(base) ? base.replace(/[^\x20-\x7E]/g, "_") : "x-video.mp4";
  const encoded = encodeURIComponent(base);
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export const Route = createFileRoute("/api/download")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const src = url.searchParams.get("u") ?? "";
        const name = url.searchParams.get("name") ?? "x-video.mp4";
        const inline = url.searchParams.get("inline") === "1";
        if (!src || !isAllowedMediaUrl(src) || !isAllowedUpstreamUrl(src)) {
          return jsonError("不允许的下载地址", 400);
        }

        const rawRange = request.headers.get("range");
        const RANGE_RE = /^bytes=(?:\d+-\d*|-\d+)(?:\s*,\s*(?:\d+-\d*|-\d+))*$/;
        if (rawRange !== null && !RANGE_RE.test(rawRange.trim())) {
          return jsonError("无效的 Range 请求头", 400);
        }
        const range = rawRange?.trim() ?? null;
        let upstream: Response;
        try {
          upstream = await fetchAllowedMedia(src, range, { clientSignal: request.signal });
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
        headers.set("Content-Disposition", contentDisposition(name, inline));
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
