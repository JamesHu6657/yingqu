import type { ResolvedTweet } from "./x-video-types";

export type HistoryItem = {
  id: string;
  url: string;
  text: string;
  authorName: string;
  authorHandle: string;
  thumbnailUrl: string | null;
  savedAt: number;
};

const KEY = "yingqu-history-v1";
const LIMIT = 8;

export function loadHistory(): HistoryItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is HistoryItem => {
      return Boolean(item && typeof item === "object" && typeof item.id === "string");
    });
  } catch {
    return [];
  }
}

export function pushHistory(tweet: ResolvedTweet): HistoryItem[] {
  const next: HistoryItem = {
    id: tweet.id,
    url: tweet.url,
    text: tweet.text,
    authorName: tweet.author.name,
    authorHandle: tweet.author.screenName,
    thumbnailUrl: tweet.videos[0]?.thumbnailUrl ?? null,
    savedAt: Date.now(),
  };
  const rest = loadHistory().filter((item) => item.id !== tweet.id);
  const list = [next, ...rest].slice(0, LIMIT);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* quota */
  }
  return list;
}

export function clearHistory() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  return [] as HistoryItem[];
}
