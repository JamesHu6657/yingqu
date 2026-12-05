import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createFileRoute } from "@tanstack/react-router";
import { fetchAllowedMedia, isAllowedUpstreamUrl } from "@/lib/upstream-fetch";
import { isAllowedMediaUrl, sanitizeFilename } from "@/lib/x-url";

const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
const RCLONE = "/usr/bin/rclone";
const FFMPEG = "/usr/bin/ffmpeg";
const DRIVE_IDLE_TIMEOUT_MS = 120_000;
const DRIVE_OVERALL_TIMEOUT_MS = 600_000;

function mergeAbortSignals(signals: AbortSignal[]): AbortSignal {
  const live = signals.filter(Boolean);
  if (live.length === 1) return live[0];
  if (typeof AbortSignal.any === "function") return AbortSignal.any(live);
  const merged = new AbortController();
  for (const signal of live) {
    if (signal.aborted) {
      merged.abort(signal.reason);
      break;
    }
    signal.addEventListener("abort", () => merged.abort(signal.reason), { once: true });
  }
  return merged.signal;
}

function jsonError(message: string, status: number) {
  return Response.json({ ok: false, error: message }, { status });
}

async function runProcess(
  bin: string,
  args: string[],
  timeoutMs = 600_000,
  signal?: AbortSignal,
): Promise<string> {
  return await new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(`${bin} aborted`));
      return;
    }
    const child = spawn(bin, args, {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stdout.length < 128_000) stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < 32_000) stderr += chunk;
    });
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill("SIGKILL");
      finish(() => reject(new Error(`${bin} aborted`)));
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new Error(`${bin} timed out`)));
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (error) => {
      finish(() => reject(error));
    });
    child.on("close", (code) => {
      if (code === 0) finish(() => resolve(stdout));
      else finish(() => reject(new Error(`${bin} exited ${code}: ${stderr.slice(-4000)}`)));
    });
  });
}

function runRclone(args: string[], timeoutMs = 600_000, signal?: AbortSignal) {
  return runProcess(RCLONE, args, timeoutMs, signal);
}

function rcloneLsjsonArgs(filename: string, configPath: string, folderId: string) {
  return [
    "lsjson",
    `gdrive:${filename}`,
    "--config",
    configPath,
    "--drive-root-folder-id",
    folderId,
    "--files-only",
  ];
}

const claimedDriveNames = new Set<string>();
let driveClaimChain: Promise<unknown> = Promise.resolve();

function withDriveClaimLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = driveClaimChain;
  let release: () => void = () => {};
  driveClaimChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  return previous.then(fn, fn).finally(() => {
    release();
  });
}

function isRcloneAbsentTarget(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const match = /exited (\d+):/.exec(error.message);
  if (!match) return false;
  const code = Number(match[1]);
  return code === 3 || code === 4;
}

async function driveNameTaken(
  filename: string,
  configPath: string,
  folderId: string,
  signal?: AbortSignal,
) {
  try {
    const listing = await runRclone(rcloneLsjsonArgs(filename, configPath, folderId), 30_000, signal);
    const entries = JSON.parse(listing);
    if (!Array.isArray(entries)) throw new Error("listing_invalid");
    return entries.length > 0;
  } catch (error) {
    if (isRcloneAbsentTarget(error)) return false;
    throw error;
  }
}

async function uniqueDriveFilename(
  filename: string,
  configPath: string,
  folderId: string,
  signal?: AbortSignal,
) {
  return withDriveClaimLock(async () => {
    const taken = async (name: string) =>
      claimedDriveNames.has(name) || (await driveNameTaken(name, configPath, folderId, signal));
    if (!(await taken(filename))) {
      claimedDriveNames.add(filename);
      return filename;
    }
    const stem = filename.replace(/\.mp4$/i, "");
    for (let n = 2; n <= 99; n++) {
      const candidate = `${stem}-${n}.mp4`;
      if (!(await taken(candidate))) {
        claimedDriveNames.add(candidate);
        return candidate;
      }
    }
    throw new Error("name_conflict");
  });
}

function releaseClaimedDriveName(name: string) {
  claimedDriveNames.delete(name);
}

/** Twitter MP4s often fail Drive's in-browser player; remux to a progressive mp42. */
async function remuxForDrive(src: string, dest: string, signal?: AbortSignal) {
  await runProcess(FFMPEG, [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    src,
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    "-brand",
    "mp42",
    dest,
  ], 600_000, signal);
}

function driveViewUrl(id: string) {
  return `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
}

function driveDownloadUrl(id: string) {
  return `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(id)}`;
}

async function stageVideo(upstream: Response, target: string) {
  if (!upstream.body) throw new Error("missing_body");
  const declared = Number(upstream.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_VIDEO_BYTES) throw new Error("too_large");
  let received = 0;
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length;
      if (received > MAX_VIDEO_BYTES) callback(new Error("too_large"));
      else callback(null, chunk);
    },
  });
  await pipeline(
    Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]),
    limiter,
    createWriteStream(target, {
      flags: "wx",
      mode: 0o600,
    }),
  );
  return received;
}

export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const configured = process.env.PUBLIC_ORIGIN?.trim();
  if (configured) return origin === configured;
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") || new URL(request.url).protocol.replace(":", "");
  return Boolean(host && origin === `${proto}://${host}`);
}

export const Route = createFileRoute("/api/drive-upload")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!isSameOrigin(request)) return jsonError("拒绝跨站请求", 403);
        const folderId = process.env.DRIVE_FOLDER_ID?.trim();
        const configPath = process.env.RCLONE_CONFIG?.trim();
        if (!folderId || !configPath) return jsonError("云盘上传未配置", 503);
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return jsonError("请求格式错误", 400);
        }
        const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
        const src = typeof record.url === "string" ? record.url : "";
        if (!src || !isAllowedMediaUrl(src) || !isAllowedUpstreamUrl(src)) {
          return jsonError("不允许的视频地址", 400);
        }
        const rawName = typeof record.name === "string" ? record.name.replace(/\.mp4$/i, "") : "x-video";
        const filename = `${sanitizeFilename(rawName)}.mp4`;
        const deadline = mergeAbortSignals([
          request.signal,
          AbortSignal.timeout(DRIVE_OVERALL_TIMEOUT_MS),
        ]);
        let upstream: Response;
        try {
          upstream = await fetchAllowedMedia(src, null, {
            clientSignal: deadline,
            idleMs: DRIVE_IDLE_TIMEOUT_MS,
          });
        } catch {
          return jsonError("视频源无法访问", 502);
        }
        if (upstream.status !== 200 || !upstream.body) return jsonError("视频源返回异常", 502);
        if ((upstream.headers.get("content-type")?.toLowerCase() ?? "video/mp4").includes("text/html")) {
          return jsonError("视频源返回异常", 502);
        }
        const tempDir = await mkdtemp(join(tmpdir(), "yingqu-drive-"));
        const tempFile = join(tempDir, "upload.mp4");
        const remuxedFile = join(tempDir, "drive.mp4");
        try {
          const size = await stageVideo(upstream, tempFile);
          let uploadFile = tempFile;
          try {
            await remuxForDrive(tempFile, remuxedFile, deadline);
            uploadFile = remuxedFile;
          } catch (error) {
            if (deadline.aborted) throw error;
            console.error("[drive-upload] remux skipped", error);
          }
          const uploadedName = await uniqueDriveFilename(filename, configPath, folderId, deadline);
          try {
            await runRclone(
              [
                "copyto",
                uploadFile,
                `gdrive:${uploadedName}`,
                "--config",
                configPath,
                "--drive-root-folder-id",
                folderId,
                "--drive-chunk-size",
                "32M",
                "--header-upload",
                "Content-Type: video/mp4",
                "--no-update-modtime",
                "--log-level",
                "ERROR",
              ],
              600_000,
              deadline,
            );
            const listing = await runRclone(
              rcloneLsjsonArgs(uploadedName, configPath, folderId),
              600_000,
              deadline,
            );
            const entries = JSON.parse(listing);
            const id = entries[0]?.ID ?? null;
            return Response.json({
              ok: true,
              filename: uploadedName,
              id,
              mimeType: entries[0]?.MimeType ?? "video/mp4",
              size,
              url: id ? driveViewUrl(id) : null,
              downloadUrl: id ? driveDownloadUrl(id) : null,
            });
          } finally {
            releaseClaimedDriveName(uploadedName);
          }
        } catch (error) {
          console.error("[drive-upload]", error);
          return jsonError("上传到云盘失败", 502);
        } finally {
          await rm(tempDir, { recursive: true, force: true });
        }
      },
    },
  },
});
