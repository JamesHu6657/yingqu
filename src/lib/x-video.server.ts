import {
  extractTweetId,
  isAllowedMediaUrl,
  isAllowedShortLinkTarget,
  isShortLink,
  isTweetPageUrl,
  parseDimsFromUrl,
  qualityFromDims,
} from "./x-url";
import type {
  ResolveResult,
  ResolvedTweet,
  TweetAuthor,
  TweetVideo,
  VideoKind,
  VideoVariant,
} from "./x-video-types";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

function jsonHeaders(): HeadersInit {
  return {
    Accept: "application/json",
    "User-Agent": UA,
  };
}

const SHORTLINK_MAX_HOPS = 5;

async function fetchRedirectLocation(
  url: string,
): Promise<{ finalUrl: string; location: string | null } | null> {
  for (const method of ["HEAD", "GET"] as const) {
    try {
      const res = await fetch(url, {
        method,
        redirect: "manual",
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(8000),
      });
      void res.body?.cancel();
      return { finalUrl: res.url, location: res.headers.get("location") };
    } catch {
      /* try the next method */
    }
  }
  return null;
}

async function followToTweetId(input: string): Promise<string | null> {
  const direct = extractTweetId(input);
  if (direct) return direct;
  if (!isShortLink(input)) return null;

  let current = input.includes("://") ? input.trim() : `https://${input.trim()}`;
  for (let hop = 0; hop < SHORTLINK_MAX_HOPS; hop++) {
    const res = await fetchRedirectLocation(current);
    if (!res) return null;
    const fromPage = extractTweetId(res.finalUrl);
    if (fromPage) return fromPage;
    if (!res.location) return null;
    let next: URL;
    try {
      next = new URL(res.location, res.finalUrl);
    } catch {
      return null;
    }
    // t.co links can point anywhere on the web. Never issue a request to an
    // arbitrary redirect target — only follow hops that stay on tweet hosts.
    if (!isAllowedShortLinkTarget(next.toString())) return null;
    current = next.toString();
    const id = extractTweetId(current);
    if (id) return id;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function qualityLabel(url: string, width?: number | null, height?: number | null): string {
  const fromUrl = parseDimsFromUrl(url);
  const w = width ?? fromUrl?.width ?? null;
  const h = height ?? fromUrl?.height ?? null;
  return qualityFromDims(w ?? undefined, h ?? undefined) ?? "原画";
}

function sortVariants(a: VideoVariant, b: VideoVariant): number {
  const ah = a.height ?? 0;
  const bh = b.height ?? 0;
  if (ah !== bh) return bh - ah;
  return (b.bitrate ?? 0) - (a.bitrate ?? 0);
}

function toMp4Variant(raw: Record<string, unknown>): VideoVariant | null {
  const url = asString(raw.url) ?? asString(raw.src);
  if (!url || !isAllowedMediaUrl(url)) return null;
  const contentType =
    asString(raw.content_type) ?? asString(raw.contentType) ?? asString(raw.type) ?? "";
  const container = asString(raw.container) ?? "";
  const isMp4 =
    url.includes(".mp4") ||
    contentType.includes("mp4") ||
    container === "mp4";
  const isHls =
    url.includes(".m3u8") ||
    contentType.includes("mpegURL") ||
    container === "m3u8";
  if (!isMp4 || isHls) return null;

  const dims = parseDimsFromUrl(url);
  const width = asNumber(raw.width) ?? dims?.width ?? null;
  const height = asNumber(raw.height) ?? dims?.height ?? null;
  const bitrate = asNumber(raw.bitrate);
  return {
    url,
    quality: qualityLabel(url, width, height),
    width,
    height,
    bitrate,
    contentType: "video/mp4",
    sizeBytes: null,
  };
}

function collectFromMediaItem(item: Record<string, unknown>, fallbackId: string): TweetVideo | null {
  const type = (asString(item.type) ?? "").toLowerCase();
  const kind: VideoKind = type.includes("gif") ? "gif" : "video";
  if (type && type !== "video" && type !== "gif" && type !== "animated_gif" && type !== "animatedgif") {
    return null;
  }

  const variantsRaw = [
    ...asArray(item.formats),
    ...asArray(item.variants),
    item.url ? item : null,
  ].filter(Boolean) as unknown[];

  const variants = variantsRaw
    .map((v) => asRecord(v))
    .filter((v): v is Record<string, unknown> => Boolean(v))
    .map(toMp4Variant)
    .filter((v): v is VideoVariant => Boolean(v));

  const seen = new Set<string>();
  const unique = variants.filter((v) => {
    if (seen.has(v.url)) return false;
    seen.add(v.url);
    return true;
  });
  unique.sort(sortVariants);
  if (unique.length === 0) return null;

  const dims = parseDimsFromUrl(unique[0].url);
  return {
    id: asString(item.id) ?? asString(item.media_id) ?? fallbackId,
    kind,
    thumbnailUrl:
      asString(item.thumbnail_url) ??
      asString(item.thumbnail_image_url) ??
      asString(item.preview_image_url) ??
      asString(item.poster) ??
      null,
    duration: asNumber(item.duration) ?? (asNumber(item.duration_millis) != null ? (asNumber(item.duration_millis) as number) / 1000 : null),
    width: asNumber(item.width) ?? unique[0].width ?? dims?.width ?? null,
    height: asNumber(item.height) ?? unique[0].height ?? dims?.height ?? null,
    variants: unique,
  };
}

function collectVideos(tweet: Record<string, unknown>, tweetId: string): TweetVideo[] {
  const media = asRecord(tweet.media);
  const buckets: unknown[] = [];
  if (media) {
    buckets.push(...asArray(media.videos), ...asArray(media.gifs), ...asArray(media.all));
  }
  buckets.push(...asArray(tweet.mediaDetails));

  const videos: TweetVideo[] = [];
  const seen = new Set<string>();
  let i = 0;
  for (const raw of buckets) {
    const item = asRecord(raw);
    if (!item) continue;
    const video = collectFromMediaItem(item, `${tweetId}-${i++}`);
    if (!video) continue;
    if (seen.has(video.id) || seen.has(video.variants[0].url)) continue;
    seen.add(video.id);
    seen.add(video.variants[0].url);
    videos.push(video);
  }
  return videos;
}

function authorFrom(tweet: Record<string, unknown>): TweetAuthor {
  const author = asRecord(tweet.author) ?? asRecord(tweet.user) ?? {};
  return {
    name: asString(author.name) ?? "未知用户",
    screenName: asString(author.screen_name) ?? asString(author.screenName) ?? "unknown",
    avatarUrl:
      asString(author.avatar_url) ??
      asString(author.profile_image_url_https) ??
      asString(author.profile_image_url) ??
      null,
  };
}

function tweetUrl(tweet: Record<string, unknown>, id: string, author: TweetAuthor): string {
  const raw = asString(tweet.url);
  if (raw && isTweetPageUrl(raw)) return raw;
  return `https://x.com/${encodeURIComponent(author.screenName)}/status/${id}`;
}

async function probeSizes(videos: TweetVideo[]): Promise<void> {
  const targets = videos.flatMap((video) => video.variants);
  await Promise.allSettled(
    targets.map(async (variant) => {
      try {
        const res = await fetch(variant.url, {
          method: "HEAD",
          headers: { "User-Agent": UA, Referer: "https://x.com/" },
          signal: AbortSignal.timeout(2000),
        });
        const len = res.headers.get("content-length");
        if (len) {
          const n = Number(len);
          if (Number.isFinite(n) && n > 0) variant.sizeBytes = n;
        }
      } catch {
        /* best-effort */
      }
    }),
  );
}

function fromFxTweet(raw: Record<string, unknown>, tweetId: string): ResolvedTweet {
  const author = authorFrom(raw);
  const nested = [raw.quote, raw.quoted, raw.quoted_tweet, raw.retweet, raw.reposted_tweet]
    .map(asRecord)
    .filter((v): v is Record<string, unknown> => Boolean(v));

  const videos = collectVideos(raw, tweetId);
  for (const extra of nested) {
    for (const v of collectVideos(extra, `${tweetId}-q`)) {
      if (!videos.some((x) => x.id === v.id)) videos.push(v);
    }
  }

  return {
    id: asString(raw.id) ?? tweetId,
    url: tweetUrl(raw, tweetId, author),
    text: asString(raw.text) ?? asString(raw.raw_text) ?? "",
    createdAt: asString(raw.created_at) ?? null,
    likes: asNumber(raw.likes) ?? asNumber(raw.favorite_count),
    views: asNumber(raw.views) ?? asNumber(raw.view_count),
    author,
    videos,
  };
}

async function fetchFxTwitter(tweetId: string): Promise<ResolveResult | null> {
  try {
    const res = await fetch(`https://api.fxtwitter.com/status/${tweetId}`, {
      headers: jsonHeaders(),
      signal: AbortSignal.timeout(12000),
    });
    const data = asRecord(await res.json().catch(() => null));
    if (!data) return null;
    const code = asNumber(data.code) ?? res.status;
    const message = (asString(data.message) ?? "").toUpperCase();

    if (code === 404 || message.includes("NOT_FOUND")) {
      return { ok: false, code: "not_found", error: "找不到这条帖子，可能已删除或链接有误。" };
    }
    if (message.includes("PRIVATE") || message.includes("PROTECTED")) {
      return { ok: false, code: "private", error: "这条帖子是私密的，无法读取视频。" };
    }
    if (!res.ok) return null;

    const tweet = asRecord(data.tweet);
    if (!tweet) return null;
    return { ok: true, tweet: fromFxTweet(tweet, tweetId) };
  } catch {
    return null;
  }
}

function syndicationToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
}

function fromSyndication(raw: Record<string, unknown>, tweetId: string): ResolvedTweet {
  const author = authorFrom(raw);
  const videos: TweetVideo[] = [];

  const video = asRecord(raw.video);
  if (video) {
    const variants = asArray(video.variants)
      .map(asRecord)
      .filter((v): v is Record<string, unknown> => Boolean(v))
      .map((v) =>
        toMp4Variant({
          url: asString(v.src) ?? asString(v.url),
          type: asString(v.type),
          bitrate: v.bitrate,
        }),
      )
      .filter((v): v is VideoVariant => Boolean(v));
    variants.sort(sortVariants);
    if (variants.length) {
      videos.push({
        id: tweetId,
        kind: "video",
        thumbnailUrl: asString(video.poster),
        duration: asNumber(video.durationMs) != null ? (asNumber(video.durationMs) as number) / 1000 : null,
        width: null,
        height: null,
        variants,
      });
    }
  }

  for (const extra of collectVideos(raw, tweetId)) {
    if (!videos.some((v) => v.variants[0]?.url === extra.variants[0]?.url)) {
      videos.push(extra);
    }
  }

  return {
    id: asString(raw.id_str) ?? tweetId,
    url: tweetUrl(raw, tweetId, author),
    text: asString(raw.text) ?? "",
    createdAt: asString(raw.created_at) ?? null,
    likes: asNumber(raw.favorite_count),
    views: null,
    author,
    videos,
  };
}

async function fetchSyndication(tweetId: string): Promise<ResolveResult | null> {
  try {
    const url = new URL("https://cdn.syndication.twimg.com/tweet-result");
    url.searchParams.set("id", tweetId);
    url.searchParams.set("lang", "zh-cn");
    url.searchParams.set("token", syndicationToken(tweetId));
    const res = await fetch(url, {
      headers: jsonHeaders(),
      signal: AbortSignal.timeout(12000),
    });
    if (res.status === 404) {
      return { ok: false, code: "not_found", error: "找不到这条帖子，可能已删除或链接有误。" };
    }
    const isJson = res.headers.get("content-type")?.includes("application/json");
    if (!res.ok || !isJson) return null;
    const data = asRecord(await res.json());
    if (!data) return null;
    if (asString(data.__typename) === "TweetTombstone") {
      return { ok: false, code: "deleted", error: "这条帖子已被作者删除。" };
    }
    return { ok: true, tweet: fromSyndication(data, tweetId) };
  } catch {
    return null;
  }
}

export async function resolveXVideo(input: string): Promise<ResolveResult> {
  const tweetId = await followToTweetId(input);
  if (!tweetId) {
    return {
      ok: false,
      code: "invalid_url",
      error: "请粘贴完整的 X / Twitter 帖子链接，例如 https://x.com/用户名/status/数字ID",
    };
  }

  const fx = await fetchFxTwitter(tweetId);
  let picked = fx;
  const fxHasVideo = Boolean(fx?.ok && fx.tweet.videos.length > 0);
  if (!fxHasVideo) {
    const syn = await fetchSyndication(tweetId);
    if (syn?.ok && syn.tweet.videos.length > 0) {
      picked = syn;
    } else if (!picked) {
      picked = syn;
    }
  }

  if (!picked) {
    return { ok: false, code: "network", error: "解析服务暂时不可用，请稍后再试。" };
  }
  if (!picked.ok) return picked;
  if (picked.tweet.videos.length === 0) {
    return { ok: false, code: "no_video", error: "这条帖子里没有可下载的视频或 GIF。" };
  }

  await probeSizes(picked.tweet.videos);
  return picked;
}
