export type VideoKind = "video" | "gif";

export type VideoVariant = {
  url: string;
  quality: string;
  width: number | null;
  height: number | null;
  bitrate: number | null;
  contentType: string;
  sizeBytes: number | null;
};

export type TweetVideo = {
  id: string;
  kind: VideoKind;
  thumbnailUrl: string | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  variants: VideoVariant[];
};

export type TweetAuthor = {
  name: string;
  screenName: string;
  avatarUrl: string | null;
};

export type ResolvedTweet = {
  id: string;
  url: string;
  text: string;
  createdAt: string | null;
  likes: number | null;
  views: number | null;
  author: TweetAuthor;
  videos: TweetVideo[];
};

export type ResolveErrorCode =
  | "invalid_url"
  | "not_found"
  | "deleted"
  | "no_video"
  | "private"
  | "network";

export type ResolveResult =
  | { ok: true; tweet: ResolvedTweet }
  | { ok: false; code: ResolveErrorCode; error: string };
