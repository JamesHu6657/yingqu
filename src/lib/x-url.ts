const STATUS_ID_RE = /(?:^|\/)status(?:es)?\/(\d{1,20})(?:\D|$)/i;
const BARE_ID_RE = /^\d{5,20}$/;
const TCO_HOSTS = new Set(["t.co", "www.t.co"]);
const X_HOSTS = new Set([
  "x.com",
  "www.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
  "mobile.x.com",
  "fxtwitter.com",
  "www.fxtwitter.com",
  "vxtwitter.com",
  "www.vxtwitter.com",
  "fixupx.com",
  "www.fixupx.com",
  "fixvx.com",
  "www.fixvx.com",
  "twittpr.com",
]);

export function extractTweetId(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  if (BARE_ID_RE.test(raw)) return raw;

  let url: URL;
  try {
    url = new URL(raw.includes("://") ? raw : `https://${raw}`);
  } catch {
    const fallback = raw.match(/status(?:es)?\/(\d{1,20})/i);
    return fallback?.[1] ?? null;
  }

  const match = url.pathname.match(STATUS_ID_RE) ?? raw.match(STATUS_ID_RE);
  return match?.[1] ?? null;
}

export function isShortLink(input: string): boolean {
  try {
    const url = new URL(input.trim().includes("://") ? input.trim() : `https://${input.trim()}`);
    return TCO_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** https URL whose host is a known tweet page host (x.com/twitter.com/mirrors). */
export function isTweetPageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && X_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Redirect target a t.co expansion may follow — tweet hosts and t.co itself. */
export function isAllowedShortLinkTarget(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && (X_HOSTS.has(host) || TCO_HOSTS.has(host));
  } catch {
    return false;
  }
}

export function looksLikeXLink(input: string): boolean {
  const raw = input.trim();
  if (BARE_ID_RE.test(raw)) return true;
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    const host = url.hostname.toLowerCase();
    return X_HOSTS.has(host) || TCO_HOSTS.has(host);
  } catch {
    return Boolean(raw.match(/status(?:es)?\/(\d{1,20})/i));
  }
}

export const ALLOWED_MEDIA_HOSTS = new Set([
  "video.twimg.com",
  "video.pscp.tv",
  "amp.twimg.com",
  "pbs.twimg.com",
]);

export function isAllowedMediaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ALLOWED_MEDIA_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

export function qualityFromDims(width?: number, height?: number): string | null {
  const h = height ?? 0;
  const w = width ?? 0;
  const p = Math.min(w || h, h || w);
  if (!p) return null;
  if (p >= 2100) return "2160p";
  if (p >= 1400) return "1440p";
  if (p >= 1000) return "1080p";
  if (p >= 700) return "720p";
  if (p >= 500) return "540p";
  if (p >= 450) return "480p";
  if (p >= 340) return "360p";
  if (p >= 230) return "240p";
  return `${p}p`;
}

export function parseDimsFromUrl(url: string): { width: number; height: number } | null {
  const match = url.match(/\/(\d{2,4})x(\d{2,4})\//);
  if (!match) return null;
  return { width: Number(match[1]), height: Number(match[2]) };
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*]/g, "")
    .split("")
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || "x-video";
}
