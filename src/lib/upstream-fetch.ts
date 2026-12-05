import { ALLOWED_MEDIA_HOSTS, isAllowedMediaUrl } from "./x-url.ts";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

export const CONNECT_TIMEOUT_MS = 60_000;
export const IDLE_TIMEOUT_MS = 60_000;

export type WrapIdleBodyOptions = {
  idleMs?: number;
  clientSignal?: AbortSignal;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
};

export function abortError(message: string): Error {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

export function isAllowedUpstreamUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    if (!ALLOWED_MEDIA_HOSTS.has(url.hostname)) return false;
    if (url.username || url.password) return false;
    return isAllowedMediaUrl(value);
  } catch {
    return false;
  }
}

/** Connect timeout covers headers only; this abort is for a stalled body. */
export function wrapIdleBody(
  body: ReadableStream<Uint8Array>,
  options: WrapIdleBodyOptions = {},
): ReadableStream<Uint8Array> {
  const idleMs = options.idleMs ?? IDLE_TIMEOUT_MS;
  const setTimeoutFn = options.setTimeoutFn ?? setTimeout;
  const clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
  const reader = body.getReader();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let stopErr: Error | undefined;
  let destController: ReadableStreamDefaultController<Uint8Array> | undefined;
  const failReason = () => abortError("idle_timeout");
  const disarm = () => {
    if (idleTimer !== undefined) {
      clearTimeoutFn(idleTimer);
      idleTimer = undefined;
    }
  };
  const stop = (reason?: unknown) => {
    if (stopped) return;
    stopped = true;
    disarm();
    const err = reason instanceof Error ? reason : failReason();
    stopErr = err;
    void reader.cancel(err).catch(() => {});
    try {
      destController?.error(err);
    } catch {
      /* already closed */
    }
  };
  const armIdle = () => {
    disarm();
    idleTimer = setTimeoutFn(() => {
      stop(abortError("idle_timeout"));
    }, idleMs);
    if (idleTimer && typeof idleTimer === "object" && typeof idleTimer.unref === "function") {
      idleTimer.unref();
    }
  };
  if (options.clientSignal) {
    if (options.clientSignal.aborted) stop(options.clientSignal.reason);
    else {
      options.clientSignal.addEventListener(
        "abort",
        () => stop(options.clientSignal?.reason),
        { once: true },
      );
    }
  }
  const failClosed = (controller: ReadableStreamDefaultController<Uint8Array>, err: unknown) => {
    try {
      controller.error(err instanceof Error ? err : failReason());
    } catch {
      /* already closed */
    }
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      destController = controller;
      if (stopped) failClosed(controller, stopErr ?? failReason());
    },
    async pull(controller) {
      if (stopped) {
        failClosed(controller, stopErr ?? failReason());
        return;
      }
      try {
        armIdle();
        const { done, value } = await reader.read();
        disarm();
        if (stopped) {
          failClosed(controller, stopErr ?? failReason());
          return;
        }
        if (done) {
          stopped = true;
          controller.close();
          return;
        }
        if (value) controller.enqueue(value);
      } catch (error) {
        disarm();
        failClosed(controller, stopped ? (stopErr ?? failReason()) : error);
      }
    },
    cancel(reason) {
      stop(reason);
    },
  });
}

export type FetchAllowedMediaOptions = {
  clientSignal?: AbortSignal;
  connectTimeoutMs?: number;
  idleMs?: number;
};

export async function fetchAllowedMedia(
  src: string,
  range: string | null = null,
  options: FetchAllowedMediaOptions = {},
): Promise<Response> {
  const connectTimeoutMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
  let current = src;
  for (let i = 0; i < 4; i++) {
    if (!isAllowedUpstreamUrl(current)) {
      throw new Error("blocked_host");
    }
    const headers = new Headers({
      "User-Agent": UA,
      Referer: "https://x.com/",
      Accept: "video/mp4,video/*,*/*",
    });
    if (range) headers.set("Range", range);

    const connectAbort = new AbortController();
    const connectTimer = setTimeout(
      () => connectAbort.abort(abortError("connect_timeout")),
      connectTimeoutMs,
    );
    if (typeof connectTimer === "object" && typeof connectTimer.unref === "function") {
      connectTimer.unref();
    }
    const onClientAbort = () => connectAbort.abort(options.clientSignal?.reason);
    if (options.clientSignal) {
      if (options.clientSignal.aborted) {
        clearTimeout(connectTimer);
        throw abortError("client_abort");
      }
      options.clientSignal.addEventListener("abort", onClientAbort, { once: true });
    }
    let res: Response;
    try {
      res = await fetch(current, {
        method: "GET",
        redirect: "manual",
        headers,
        signal: connectAbort.signal,
      });
    } finally {
      clearTimeout(connectTimer);
      options.clientSignal?.removeEventListener("abort", onClientAbort);
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error("bad_redirect");
      try {
        await res.body?.cancel();
      } catch {
        /* unused redirect body */
      }
      current = new URL(loc, current).toString();
      continue;
    }
    if (!res.body) return res;
    return new Response(wrapIdleBody(res.body, { clientSignal: options.clientSignal, idleMs: options.idleMs }), {
      status: res.status,
      headers: res.headers,
    });
  }
  throw new Error("too_many_redirects");
}
