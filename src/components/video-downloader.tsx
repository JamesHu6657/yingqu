import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Check,
  ClipboardPaste,
  CloudUpload,
  Download,
  ExternalLink,
  History,
  Link2,
  Loader2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import {
  BLOB_LIMIT_BYTES,
  downloadVariant,
  uploadVariantToDrive,
  type DriveUploadResult,
} from "@/lib/download-client";
import { clearHistory, loadHistory, pushHistory, type HistoryItem } from "@/lib/history";
import { cn, formatBytes, formatCount, formatDuration } from "@/lib/utils";
import { looksLikeXLink } from "@/lib/x-url";
import { resolveXVideoFn } from "@/lib/x-video";
import type { ResolvedTweet, TweetVideo, VideoVariant } from "@/lib/x-video-types";

const EXAMPLE_URL = "https://x.com/EPLBible/status/2093694444188893558";

function pickPreviewVariant(video: TweetVideo): VideoVariant {
  const ranked = [...video.variants].sort((a, b) => {
    const ha = a.height ?? (parseInt(a.quality, 10) || 0);
    const hb = b.height ?? (parseInt(b.quality, 10) || 0);
    const score = (h: number) => (h ? Math.abs(h - 360) : Number.MAX_SAFE_INTEGER);
    return score(ha) - score(hb);
  });
  return ranked[0] ?? video.variants[0];
}

/** Must stay within sanitizeFilename's 80-char cap so the media token is not sliced off. */
const FILENAME_STEM_MAX = 80;

function shortMediaHash(url: string): string {
  let hash = 2166136261;
  for (let i = 0; i < url.length; i++) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function mediaDiscriminator(video: TweetVideo, variant: VideoVariant): string {
  const cleaned = (video.id || "").trim().replace(/[^\w-]/g, "").slice(0, 24);
  if (cleaned) return cleaned;
  return shortMediaHash(variant.url);
}

function filenameFor(tweet: ResolvedTweet, video: TweetVideo, variant: VideoVariant) {
  const handle = tweet.author.screenName || "x";
  const kind = video.kind === "gif" ? "gif" : "video";
  const quality = variant.quality || "mp4";
  const suffix = `_${mediaDiscriminator(video, variant)}_${kind}_${quality}`;
  return `${`${handle}_${tweet.id}`.slice(0, Math.max(1, FILENAME_STEM_MAX - suffix.length))}${suffix}`;
}

function BrandMark() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      className="size-8 shrink-0"
    >
      <rect width="32" height="32" rx="8" fill="#161614" />
      <rect
        x="7"
        y="7"
        width="13"
        height="13"
        rx="2.5"
        fill="none"
        stroke="#F4F2EC"
        strokeWidth="2"
      />
      <rect x="12" y="12" width="13" height="13" rx="2.5" fill="#F4F2EC" />
      <circle cx="21" cy="11" r="2.75" fill="#C93B22" />
    </svg>
  );
}

export function VideoDownloader() {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tweet, setTweet] = useState<ResolvedTweet | null>(null);
  const [videoIndex, setVideoIndex] = useState(0);
  const [qualityIndex, setQualityIndex] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [driveResult, setDriveResult] = useState<DriveUploadResult | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [copied, setCopied] = useState(false);

  const resultRef = useRef<HTMLDivElement | null>(null);
  const resolveGen = useRef(0);

  useEffect(() => {
    setHistory(loadHistory());
  }, []);

  useEffect(() => {
    if (!tweet) return;
    resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [tweet?.id]);

  const video = tweet?.videos[videoIndex] ?? null;
  const variant = video?.variants[qualityIndex] ?? video?.variants[0] ?? null;

  const canSubmit = url.trim().length > 0 && !loading;

  async function resolve(target = url) {
    const next = target.trim();
    if (!next) {
      setError("请先粘贴 X 视频帖子链接。");
      return;
    }
    const gen = ++resolveGen.current;
    setLoading(true);
    setError(null);
    setCopied(false);
    setProgress(null);
    setDriveResult(null);
    try {
      const result = await resolveXVideoFn({ data: { url: next } });
      if (gen !== resolveGen.current) return;
      if (!result.ok) {
        setTweet(null);
        setError(result.error);
        return;
      }
      setTweet(result.tweet);
      setVideoIndex(0);
      setQualityIndex(0);
      setUrl(result.tweet.url);
      setHistory(pushHistory(result.tweet));
    } catch {
      if (gen !== resolveGen.current) return;
      setTweet(null);
      setError("解析失败，请检查网络后重试。");
    } finally {
      if (gen === resolveGen.current) setLoading(false);
    }
  }

  async function onPaste() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        toast.error("剪贴板是空的");
        return;
      }
      setUrl(text.trim());
      if (looksLikeXLink(text)) {
        void resolve(text);
      }
    } catch {
      toast.error("无法读取剪贴板，请直接粘贴到输入框");
    }
  }

  async function onDownload() {
    if (!tweet || !video || !variant) return;
    setDownloading(true);
    setProgress(variant.sizeBytes && variant.sizeBytes <= BLOB_LIMIT_BYTES ? 0 : null);
    try {
      const mode = await downloadVariant(variant, filenameFor(tweet, video, variant), (p) => {
        setProgress(p.ratio != null ? Math.round(p.ratio * 100) : null);
      });
      toast.success(mode === "native" ? "已交给浏览器保存" : "已保存到本机");
      if (mode === "blob") setProgress(100);
    } catch {
      toast.error("下载失败，请换一个清晰度或稍后重试");
    } finally {
      setDownloading(false);
      window.setTimeout(() => setProgress(null), 1200);
    }
  }

  async function copyDirect() {
    if (!variant) return;
    try {
      await navigator.clipboard.writeText(variant.url);
      setCopied(true);
      toast.success("直链已复制");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("复制失败");
    }
  }

  async function onDriveUpload() {
    if (!tweet || !video || !variant) return;
    setUploading(true);
    try {
      const result = await uploadVariantToDrive(variant, filenameFor(tweet, video, variant));
      setDriveResult(result);
      toast.success(`${result.filename} 已传到云盘`, {
        description: "在线预览若一直显示处理中，请下载后观看",
        duration: 8000,
        action: result.downloadUrl
          ? {
              label: "下载",
              onClick: () => {
                window.open(result.downloadUrl!, "_blank", "noopener,noreferrer");
              },
            }
          : undefined,
      });
    } catch {
      toast.error("云盘上传失败，请稍后重试");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="w-full border-b border-border bg-card">
        <div className="mx-auto flex h-14 w-full max-w-[1120px] items-center justify-between gap-3 px-4 sm:h-[60px] sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <BrandMark />
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-lg font-bold tracking-tight text-foreground">影取</span>
              <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
              <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs font-semibold text-secondary-ink">
                X / Twitter
              </span>
            </div>
          </div>

          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-success-border bg-success-soft px-2.5 py-1 text-xs font-semibold text-success-foreground sm:px-3">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-success-foreground" />
            <span className="hidden sm:inline">公开帖子 · </span>
            MP4 / GIF
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1120px] flex-1 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-9">
        <section className="rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-8">
          <div className="flex flex-col gap-2">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              X / TWITTER VIDEO CAPTURE
            </p>
            <h1 className="text-2xl font-bold leading-tight tracking-[-0.025em] text-foreground sm:text-[32px]">
              粘贴链接，把 X 视频存到本地或云盘
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-secondary-ink sm:text-[15px]">
              支持 x.com / twitter.com 公开帖子中的视频与 GIF。解析后可预览内容、自由切换清晰度，一键下载到设备或传到云盘。
            </p>
          </div>

          <form
            className="mt-6 flex flex-col gap-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              void resolve();
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="x-url"
                className="text-xs font-semibold tracking-[0.04em] text-secondary-ink"
              >
                帖子链接
              </label>
              <span className="text-xs text-muted-foreground">支持完整帖子链接或纯数字 ID</span>
            </div>

            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
              <div className="relative min-w-0 flex-1">
                <Link2
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id="x-url"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setError(null);
                  }}
                  placeholder="https://x.com/用户名/status/…"
                  autoComplete="off"
                  inputMode="url"
                  spellCheck={false}
                  className="pl-10"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? "x-url-error" : undefined}
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:flex sm:shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="h-13 sm:px-5"
                  onClick={() => void onPaste()}
                >
                  <ClipboardPaste />
                  粘贴
                </Button>
                <Button
                  type="submit"
                  size="lg"
                  className="h-13 sm:min-w-[136px] sm:px-6"
                  disabled={!canSubmit}
                >
                  {loading ? <Loader2 className="animate-spin" /> : <Download />}
                  {loading ? "解析中…" : "解析"}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-muted-foreground">
              <button
                type="button"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-primary bg-primary-soft px-3.5 py-2 text-xs font-semibold text-primary-soft-foreground transition-colors duration-150 hover:bg-primary hover:text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:min-h-10 sm:px-3 sm:py-1.5"
                onClick={() => {
                  setUrl(EXAMPLE_URL);
                  void resolve(EXAMPLE_URL);
                }}
              >
                试试示例链接
              </button>
              <span>无需登录 · 原始清晰度直链解析</span>
            </div>

            {error ? (
              <div
                id="x-url-error"
                role="alert"
                className="rounded-lg border border-danger-border bg-danger-soft px-4 py-3 text-sm font-medium text-danger-foreground [overflow-wrap:anywhere]"
              >
                {error}
              </div>
            ) : null}
          </form>
        </section>

        {loading ? <ResultSkeleton /> : null}

        {tweet && video && variant && !loading ? (
          <div ref={resultRef}>
            <ResultCard
              tweet={tweet}
              video={video}
              videoIndex={videoIndex}
              qualityIndex={qualityIndex}
              variant={variant}
              downloading={downloading}
              uploading={uploading}
              driveResult={driveResult}
              progress={progress}
              copied={copied}
              onPickVideo={(i) => {
                setVideoIndex(i);
                setQualityIndex(0);
                setDriveResult(null);
              }}
              onPickQuality={(i) => {
                setQualityIndex(i);
                setDriveResult(null);
              }}
              onDownload={() => void onDownload()}
              onDriveUpload={() => void onDriveUpload()}
              onCopy={() => void copyDirect()}
            />
          </div>
        ) : null}

        {history.length > 0 ? (
          <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
              <div className="flex items-center gap-2.5">
                <History aria-hidden="true" className="size-4 text-primary" />
                <h2 className="text-base font-semibold text-foreground">最近解析</h2>
                <Badge variant="muted">{history.length} 条</Badge>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setHistory(clearHistory())}
              >
                <Trash2 />
                清空
              </Button>
            </div>
            <ul className="divide-y divide-border">
              {history.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="group flex w-full items-center gap-3.5 px-5 py-3.5 text-left transition-colors duration-150 hover:bg-secondary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-6"
                    onClick={() => {
                      setUrl(item.url);
                      void resolve(item.url);
                    }}
                  >
                    {item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="size-12 shrink-0 rounded-md border border-border object-cover"
                      />
                    ) : (
                      <span className="flex size-12 shrink-0 items-center justify-center rounded-md border border-border bg-secondary text-secondary-ink">
                        <Download aria-hidden="true" className="size-4" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {item.text || "无文字帖子"}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">
                        @{item.authorHandle}
                      </span>
                    </span>
                    <span className="hidden shrink-0 rounded-md border border-border bg-input-surface px-2.5 py-1 text-xs font-medium text-secondary-ink transition-colors duration-150 group-hover:border-input group-hover:bg-card group-hover:text-foreground sm:inline-flex">
                      重新解析
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <Steps />
      </main>

      <footer className="mx-auto w-full max-w-[1120px] px-4 pb-6 sm:px-6 sm:pb-9">
        <div className="border-t border-border pt-6 pb-4 text-xs leading-relaxed text-muted-foreground sm:flex sm:items-center sm:justify-between">
          <p className="font-medium text-secondary-ink">影取 X 视频下载 · Yingqu Project</p>
          <p className="mt-1 sm:mt-0">
            仅可获取公开帖子中的视频。请尊重创作者版权，下载内容仅供个人保存，勿用于未授权传播。
          </p>
        </div>
      </footer>
    </div>
  );
}

function ResultSkeleton() {
  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card shadow-xs lg:grid-cols-12">
      <div className="min-w-0 bg-secondary p-4 lg:col-span-7">
        <Skeleton className="aspect-video w-full rounded-xl bg-accent" />
      </div>
      <div className="flex min-w-0 flex-col justify-between gap-5 p-5 sm:p-6 lg:col-span-5">
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <Skeleton className="size-10 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-24" />
            </div>
          </div>
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </div>
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-14 rounded-lg" />
          </div>
          <Skeleton className="h-12 w-full rounded-md" />
        </div>
      </div>
    </div>
  );
}

function ResultCard({
  tweet,
  video,
  videoIndex,
  qualityIndex,
  variant,
  downloading,
  uploading,
  driveResult,
  progress,
  copied,
  onPickVideo,
  onPickQuality,
  onDownload,
  onDriveUpload,
  onCopy,
}: {
  tweet: ResolvedTweet;
  video: TweetVideo;
  videoIndex: number;
  qualityIndex: number;
  variant: VideoVariant;
  downloading: boolean;
  uploading: boolean;
  driveResult: DriveUploadResult | null;
  progress: number | null;
  copied: boolean;
  onPickVideo: (i: number) => void;
  onPickQuality: (i: number) => void;
  onDownload: () => void;
  onDriveUpload: () => void;
  onCopy: () => void;
}) {
  const previewSrc = useMemo(() => pickPreviewVariant(video).url, [video]);
  const [mediaMode, setMediaMode] = useState<"direct" | "proxy" | "poster">("direct");

  useEffect(() => {
    setMediaMode("direct");
  }, [previewSrc]);

  const playbackSrc =
    mediaMode === "proxy"
      ? `/x/api/download?${new URLSearchParams({ u: previewSrc, name: "preview.mp4", inline: "1" }).toString()}`
      : previewSrc;

  return (
    <article className="grid grid-cols-1 overflow-hidden rounded-2xl border border-border bg-card shadow-xs lg:grid-cols-12">
      <div className="flex min-w-0 items-center justify-center bg-media p-3 sm:p-4 lg:col-span-7">
        {mediaMode === "poster" ? (
          video.thumbnailUrl ? (
            <img
              src={video.thumbnailUrl}
              alt=""
              referrerPolicy="no-referrer"
              className="aspect-video w-full rounded-xl bg-media object-cover"
            />
          ) : (
            <div className="flex aspect-video w-full items-center justify-center rounded-xl bg-ink-action text-sm text-background">
              无法预览，仍可下载
            </div>
          )
        ) : (
          <video
            key={playbackSrc}
            className="aspect-video w-full rounded-xl bg-media object-contain focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            src={playbackSrc}
            poster={video.thumbnailUrl ?? undefined}
            controls
            playsInline
            preload="metadata"
            onError={() => {
              setMediaMode((mode) => (mode === "direct" ? "proxy" : "poster"));
            }}
          />
        )}
      </div>

      <div className="flex min-w-0 flex-col justify-between gap-5 p-5 sm:p-6 lg:col-span-5">
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            {tweet.author.avatarUrl ? (
              <img
                src={tweet.author.avatarUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="size-10 shrink-0 rounded-full border border-border object-cover"
              />
            ) : (
              <span className="size-10 shrink-0 rounded-full border border-border bg-secondary" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">{tweet.author.name}</p>
              <p className="truncate font-mono text-xs text-muted-foreground">
                @{tweet.author.screenName}
              </p>
            </div>
            <a
              href={tweet.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-input bg-card text-secondary-ink transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              aria-label="打开原帖"
              title="打开原帖"
            >
              <ExternalLink aria-hidden="true" className="size-4" />
            </a>
          </div>

          {tweet.text ? (
            <p className="text-pretty text-sm leading-relaxed text-foreground [overflow-wrap:anywhere]">
              {tweet.text}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 text-xs text-secondary-ink">
            <Badge variant="muted">{video.kind === "gif" ? "GIF" : "视频"}</Badge>
            {video.duration ? (
              <span className="rounded-md bg-secondary px-2 py-0.5 font-mono tabular-nums">
                {formatDuration(video.duration)}
              </span>
            ) : null}
            {tweet.likes != null ? (
              <span className="tabular-nums">{formatCount(tweet.likes)} 喜欢</span>
            ) : null}
            {tweet.views != null ? (
              <span className="tabular-nums">{formatCount(tweet.views)} 观看</span>
            ) : null}
          </div>

          {tweet.videos.length > 1 ? (
            <div className="space-y-2 border-t border-border pt-4">
              <p className="text-xs font-semibold text-secondary-ink">
                共 {tweet.videos.length} 段媒体
              </p>
              <div className="flex flex-wrap gap-2">
                {tweet.videos.map((item, i) => (
                  <Button
                    key={item.id}
                    type="button"
                    size="sm"
                    variant={i === videoIndex ? "default" : "outline"}
                    aria-pressed={i === videoIndex}
                    onClick={() => onPickVideo(i)}
                  >
                    {item.kind === "gif" ? "GIF" : "视频"} {i + 1}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-4 border-t border-border pt-4">
          <div className="space-y-2">
            <p className="text-xs font-semibold text-secondary-ink">选择清晰度</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
              {video.variants.map((item, i) => (
                <button
                  key={item.url}
                  type="button"
                  aria-pressed={i === qualityIndex}
                  onClick={() => onPickQuality(i)}
                  className={cn(
                    "min-h-11 rounded-lg border px-3 py-2 text-left text-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                    i === qualityIndex
                      ? "border-ink-action bg-ink-action text-primary-foreground"
                      : "border-input bg-input-surface text-foreground hover:border-secondary-ink hover:bg-secondary",
                  )}
                >
                  <span className="block font-semibold">{item.quality}</span>
                  <span
                    className={cn(
                      "mt-0.5 block font-mono text-xs tabular-nums",
                      i === qualityIndex ? "text-background" : "text-muted-foreground",
                    )}
                  >
                    {formatBytes(item.sizeBytes) ||
                      (item.width && item.height
                        ? `${item.width}×${item.height}`
                        : item.bitrate
                          ? `${Math.round(item.bitrate / 1000)} kbps`
                          : "MP4")}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            <Button
              type="button"
              size="lg"
              className="min-h-12 w-full"
              disabled={downloading || uploading}
              onClick={onDownload}
            >
              {downloading ? <Loader2 className="animate-spin" /> : <ArrowDownToLine />}
              {downloading ? "正在保存…" : `下载 ${variant.quality}`}
            </Button>
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                type="button"
                size="lg"
                variant="secondary"
                className="min-h-12 w-full px-3"
                disabled={downloading || uploading}
                onClick={onDriveUpload}
              >
                {uploading ? <Loader2 className="animate-spin" /> : <CloudUpload />}
                {uploading ? "正在上传…" : "传到云盘"}
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                className="min-h-12 w-full px-3"
                onClick={onCopy}
              >
                {copied ? <Check /> : <Link2 />}
                {copied ? "已复制" : "复制直链"}
              </Button>
            </div>
          </div>

          {driveResult ? (
            <div
              role="status"
              className="min-w-0 space-y-2.5 rounded-xl border border-success-border bg-success-soft p-3.5 sm:p-4"
            >
              <div className="flex min-w-0 items-start gap-2">
                <Check
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-success-foreground"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-semibold text-success-foreground [overflow-wrap:anywhere]">
                    {driveResult.filename} 已传到云盘
                  </p>
                  <p className="text-xs leading-relaxed text-secondary-ink">
                    Google Drive 在线预览常会停在「视频正在处理」。请用下载观看原文件。
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {driveResult.downloadUrl ? (
                  <Button size="sm" asChild>
                    <a href={driveResult.downloadUrl} target="_blank" rel="noreferrer">
                      <ArrowDownToLine aria-hidden="true" />
                      下载视频
                    </a>
                  </Button>
                ) : null}
                {driveResult.url ? (
                  <Button size="sm" variant="outline" asChild>
                    <a href={driveResult.url} target="_blank" rel="noreferrer">
                      <ExternalLink aria-hidden="true" />
                      打开云盘
                    </a>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          {progress != null ? (
            <div className="space-y-1.5">
              <Progress value={progress} aria-label="下载进度" />
              <div className="flex items-center justify-between text-xs text-secondary-ink">
                <span>正在下载到本地…</span>
                <span className="font-mono font-semibold tabular-nums">{progress}%</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function Steps() {
  const items = [
    { n: "01", text: "粘贴公开帖子链接或数字 ID" },
    { n: "02", text: "预览并选择 MP4 / GIF 清晰度" },
    { n: "03", text: "一键下载到本机、传到云盘或复制直链" },
  ];
  return (
    <section
      aria-label="使用说明"
      className="rounded-xl border border-border bg-card px-4 py-3 sm:px-5"
    >
      <ol className="flex flex-col gap-1.5 text-xs text-secondary-ink md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-x-6 md:gap-y-2 md:text-[13px]">
        {items.map((item) => (
          <li key={item.n} className="flex items-baseline gap-2">
            <span className="font-mono text-xs font-bold text-primary tabular-nums">
              {item.n}
            </span>
            <span>{item.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
