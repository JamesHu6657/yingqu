import { sanitizeFilename } from "./x-url.ts";
import type { VideoVariant } from "./x-video-types.ts";

export type DownloadProgress = {
  received: number;
  total: number | null;
  ratio: number | null;
};

export type DriveUploadResult = {
  filename: string;
  id: string | null;
  url: string | null;
  downloadUrl: string | null;
};

/** Above this, skip in-memory blobs and let the browser save the file directly. */
export const BLOB_LIMIT_BYTES = 12 * 1024 * 1024;

export class BlobLimitExceededError extends Error {
  received: number;
  constructor(received: number) {
    super("blob_limit_exceeded");
    this.name = "BlobLimitExceededError";
    this.received = received;
  }
}

function proxyUrl(src: string, filename: string): string {
  const params = new URLSearchParams({
    u: src,
    name: filename,
  });
  return `/x/api/download?${params.toString()}`;
}

export async function readWithProgress(
  res: Response,
  onProgress?: (p: DownloadProgress) => void,
  limitBytes = BLOB_LIMIT_BYTES,
): Promise<Blob> {
  const totalHeader = res.headers.get("content-length");
  const total = totalHeader ? Number(totalHeader) : null;
  const knownTotal = total && Number.isFinite(total) && total > 0 ? total : null;

  if (!res.body) {
    const buf = await res.arrayBuffer();
    if (buf.byteLength > limitBytes) throw new BlobLimitExceededError(buf.byteLength);
    return new Blob([buf], { type: res.headers.get("content-type") ?? "video/mp4" });
  }

  const reader = res.body.getReader();
  const chunks: BlobPart[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      received += value.byteLength;
      if (received > limitBytes) {
        chunks.length = 0;
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        throw new BlobLimitExceededError(received);
      }
      chunks.push(value);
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
  } catch (err) {
    if (err instanceof BlobLimitExceededError) {
      triggerNativeDownload(proxy, filename);
      return "native";
    }
    throw err;
  }
}

export async function uploadVariantToDrive(
  variant: VideoVariant,
  rawName: string,
): Promise<DriveUploadResult> {
  const filename = `${sanitizeFilename(rawName)}.mp4`;
  const res = await fetch("/x/api/drive-upload", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: variant.url,
      name: filename,
    }),
    signal: AbortSignal.timeout(900_000),
  });
  const data = (await res.json().catch(() => null)) as
    | (DriveUploadResult & { ok?: boolean; error?: string })
    | null;
  if (!res.ok || !data?.ok || !data.filename) {
    throw new Error(data?.error || `drive_upload_failed_${res.status}`);
  }
  const id = data.id ?? null;
  const downloadUrl =
    data.downloadUrl ??
    (id ? `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(id)}` : null);
  return {
    filename: data.filename,
    id,
    url: data.url ?? null,
    downloadUrl,
  };
}
