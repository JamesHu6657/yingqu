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
    <div className="mx-auto flex w-full max-w-xl flex-col gap-8 px-4 pb-16 pt-10 sm:pt-16">
      <header className="flex flex-col items-start gap-5">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <ArrowDownToLine className="size-5" strokeWidth={2.25} />
          </span>
          <div className="leading-tight">
            <p className="font-display text-xl font-medium tracking-tight text-foreground">影取</p>
            <p className="text-xs text-muted-foreground">X Video Downloader</p>
          </div>
        </div>
        <div className="max-w-md space-y-2">
          <h1 className="font-display text-3xl font-medium leading-tight tracking-[-0.03em] text-balance text-foreground sm:text-4xl">
            粘贴链接，把 X 视频存到本地或云盘
          </h1>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            支持 x.com / twitter.com 公开帖子中的视频与 GIF。解析后可选清晰度，下载到设备或传到你的云盘。
          </p>
        </div>
      </header>

      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void resolve();
        }}
      >
        <label htmlFor="x-url" className="text-xs font-medium text-muted-foreground">
          帖子链接
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 flex-1">
            <Link2 className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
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
            />
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              className="flex-1 sm:flex-none"
              onClick={() => void onPaste()}
            >
              <ClipboardPaste />
              粘贴
            </Button>
            <Button type="submit" className="flex-1 sm:min-w-28 sm:flex-none" disabled={!canSubmit}>
              {loading ? <Loader2 className="animate-spin" /> : <Download />}
              {loading ? "解析中" : "解析"}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <button
            type="button"
            className="text-foreground/80 underline-offset-4 hover:text-foreground hover:underline"
            onClick={() => {
              setUrl(EXAMPLE_URL);
              void resolve(EXAMPLE_URL);
            }}
          >
            试试示例链接
          </button>
          <span>也可只粘贴帖子数字 ID</span>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </form>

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
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-sm font-medium text-foreground">
              <History className="size-4 text-muted-foreground" />
              最近解析
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setHistory(clearHistory())}
            >
              <Trash2 />
              清空
            </Button>
          </div>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {history.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 px-3 py-3 text-left transition-colors duration-150 hover:bg-accent"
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
                      className="size-12 shrink-0 rounded-sm object-cover outline outline-1 -outline-offset-1 outline-foreground/10"
                    />
                  ) : (
                    <span className="flex size-12 shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground">
                      <Download className="size-4" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-foreground">
                      {item.text || "无文字帖子"}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      @{item.authorHandle}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Steps />

      <p className="text-xs leading-relaxed text-muted-foreground">
        仅可获取公开帖子中的视频。请尊重创作者版权，下载内容仅供个人保存，勿用于未授权传播。
      </p>
    </div>
  );
}

function ResultSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card p-3">
      <Skeleton className="aspect-video w-full rounded-lg" />
      <div className="mt-4 space-y-2 px-1">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-3 w-1/3" />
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
    <article className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="p-2">
        {mediaMode === "poster" ? (
          video.thumbnailUrl ? (
            <img
              src={video.thumbnailUrl}
              alt=""
              referrerPolicy="no-referrer"
              className="aspect-video w-full rounded-lg bg-background object-cover outline outline-1 -outline-offset-1 outline-foreground/10"
            />
          ) : (
            <div className="flex aspect-video w-full items-center justify-center rounded-lg bg-background text-sm text-muted-foreground">
              无法预览，仍可下载
            </div>
          )
        ) : (
          <video
            key={playbackSrc}
            className="aspect-video w-full rounded-lg bg-background object-contain outline outline-1 -outline-offset-1 outline-foreground/10"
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

      <div className="flex flex-col gap-4 px-4 pb-4 pt-2">
        <div className="flex items-start gap-3">
          {tweet.author.avatarUrl ? (
            <img
              src={tweet.author.avatarUrl}
              alt=""
              referrerPolicy="no-referrer"
              className="size-10 rounded-full object-cover outline outline-1 -outline-offset-1 outline-foreground/10"
            />
          ) : (
            <span className="size-10 rounded-full bg-muted" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-foreground">{tweet.author.name}</p>
            <p className="truncate text-xs text-muted-foreground">@{tweet.author.screenName}</p>
          </div>
          <a
            href={tweet.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label="打开原帖"
          >
            <ExternalLink className="size-4" />
          </a>
        </div>

        {tweet.text ? (
          <p className="text-pretty text-sm leading-relaxed text-foreground/90">{tweet.text}</p>
        ) : null}

        <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
          {video.duration ? <span className="tabular-nums">{formatDuration(video.duration)}</span> : null}
          {tweet.likes != null ? <span className="tabular-nums">{formatCount(tweet.likes)} 喜欢</span> : null}
          {tweet.views != null ? <span className="tabular-nums">{formatCount(tweet.views)} 观看</span> : null}
          <Badge variant="muted">{video.kind === "gif" ? "GIF" : "视频"}</Badge>
        </div>

        {tweet.videos.length > 1 ? (
          <div className="flex flex-wrap gap-2">
            {tweet.videos.map((item, i) => (
              <Button
                key={item.id}
                type="button"
                size="sm"
                variant={i === videoIndex ? "default" : "outline"}
                onClick={() => onPickVideo(i)}
              >
                {item.kind === "gif" ? "GIF" : "视频"} {i + 1}
              </Button>
            ))}
          </div>
        ) : null}

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">清晰度</p>
          <div className="flex flex-wrap gap-2">
            {video.variants.map((item, i) => (
              <button
                key={item.url}
                type="button"
                onClick={() => onPickQuality(i)}
                className={cn(
                  "h-11 rounded-md border px-3 text-left text-sm transition-colors duration-150",
                  i === qualityIndex
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-foreground hover:bg-accent",
                )}
              >
                <span className="block font-medium">{item.quality}</span>
                <span
                  className={cn(
                    "block text-xs tabular-nums",
                    i === qualityIndex ? "text-primary-foreground/70" : "text-muted-foreground",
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

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            size="lg"
            className="flex-1"
            disabled={downloading || uploading}
            onClick={onDownload}
          >
            {downloading ? <Loader2 className="animate-spin" /> : <ArrowDownToLine />}
            {downloading ? "正在保存…" : `下载 ${variant.quality}`}
          </Button>
          <Button
            type="button"
            size="lg"
            variant="secondary"
            className="flex-1"
            disabled={downloading || uploading}
            onClick={onDriveUpload}
          >
            {uploading ? <Loader2 className="animate-spin" /> : <CloudUpload />}
            {uploading ? "正在上传…" : "传到云盘"}
          </Button>
          <Button type="button" size="lg" variant="outline" onClick={onCopy}>
            {copied ? <Check /> : <Link2 />}
            {copied ? "已复制" : "复制直链"}
          </Button>
        </div>

        {driveResult ? (
          <div className="space-y-2 rounded-lg border border-border bg-background px-3 py-3">
            <p className="truncate text-sm text-foreground">{driveResult.filename} 已传到云盘</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Google Drive 在线预览常会停在「视频正在处理」。请用下载观看原文件。
            </p>
            <div className="flex flex-wrap gap-2">
              {driveResult.downloadUrl ? (
                <Button type="button" size="sm" asChild>
                  <a href={driveResult.downloadUrl} target="_blank" rel="noreferrer">
                    <ArrowDownToLine />
                    下载视频
                  </a>
                </Button>
              ) : null}
              {driveResult.url ? (
                <Button type="button" size="sm" variant="outline" asChild>
                  <a href={driveResult.url} target="_blank" rel="noreferrer">
                    <ExternalLink />
                    打开云盘
                  </a>
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {progress != null ? (
          <div className="space-y-1.5">
            <Progress value={progress} />
            <p className="text-xs tabular-nums text-muted-foreground">{progress}%</p>
          </div>
        ) : null}
      </div>
    </article>
  );
}

function Steps() {
  const items = [
    { n: "01", t: "粘贴", d: "复制 X 上带视频的帖子链接" },
    { n: "02", t: "解析", d: "自动找出可下载的 MP4 清晰度" },
    { n: "03", t: "保存", d: "选清晰度，下载到设备或传到云盘" },
  ];
  return (
    <ol className="grid gap-3 sm:grid-cols-3">
      {items.map((item) => (
        <li
          key={item.n}
          className="rounded-lg border border-border bg-card px-4 py-3"
        >
          <p className="font-display text-xs tabular-nums text-muted-foreground">{item.n}</p>
          <p className="mt-1 text-sm font-medium text-foreground">{item.t}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{item.d}</p>
        </li>
      ))}
    </ol>
  );
}
