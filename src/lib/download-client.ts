import { sanitizeFilename } from "./x-url";
import type { VideoVariant } from "./x-video-types";

export type DownloadProgress = {
  received: number;
  total: number | null;
  ratio: number | null;
};

/** Above this, skip in-memory blobs and let the browser save the file directly. */
export const BLOB_LIMIT_BYTES = 12 * 1024 * 1024;

function proxyUrl(src: string, filename: string): string {
  const params = new URLSearchParams({
    u: src,
    name: filename,
  });
  return `/api/download?${params.toString()}`;
}

async function readWithProgress(
  res: Response,
  onProgress?: (p: DownloadProgress) => void,
): Promise<Blob> {
  const totalHeader = res.headers.get("content-length");
  const total = totalHeader ? Number(totalHeader) : null;
  const knownTotal = total && Number.isFinite(total) && total > 0 ? total : null;

  if (!res.body) {
    const buf = await res.arrayBuffer();
    return new Blob([buf], { type: res.headers.get("content-type") ?? "video/mp4" });
  }

  const reader = res.body.getReader();
  const chunks: BlobPart[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      onProgress?.({
        received,
        total: knownTotal,
        ratio: knownTotal ? Math.min(1, received / knownTotal) : null,
      });
    }
  }

  return new Blob(chunks, { type: res.headers.get("content-type") ?? "video/mp4" });
}

function saveBlob(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 4000);
}

function triggerNativeDownload(href: string, filename: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function downloadVariant(
  variant: VideoVariant,
  rawName: string,
  onProgress?: (p: DownloadProgress) => void,
): Promise<"blob" | "native"> {
  const filename = `${sanitizeFilename(rawName)}.mp4`;
  const proxy = proxyUrl(variant.url, filename);
  const tooBig = variant.sizeBytes != null && variant.sizeBytes > BLOB_LIMIT_BYTES;

  if (tooBig) {
    triggerNativeDownload(proxy, filename);
    return "native";
  }

  try {
    const res = await fetch(proxy, {
      credentials: "same-origin",
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`download_failed_${res.status}`);
    const len = Number(res.headers.get("content-length"));
    if (Number.isFinite(len) && len > BLOB_LIMIT_BYTES) {
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      triggerNativeDownload(proxy, filename);
      return "native";
    }
    const blob = await readWithProgress(res, onProgress);
    if (blob.size > BLOB_LIMIT_BYTES) {
      triggerNativeDownload(proxy, filename);
      return "native";
    }
    saveBlob(blob, filename);
    return "blob";
  } catch {
    triggerNativeDownload(proxy, filename);
    return "native";
  }
}
