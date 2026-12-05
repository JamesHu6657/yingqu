import assert from "node:assert/strict";
import { test } from "node:test";
import { abortError, wrapIdleBody } from "./upstream-fetch.ts";

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function fakeTimers() {
  const pending = new Map<number, { fn: () => void; at: number }>();
  let now = 0;
  let nextId = 1;
  const setTimeoutFn = ((fn: () => void, ms?: number) => {
    const id = nextId++;
    pending.set(id, { fn, at: now + (ms ?? 0) });
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  const clearTimeoutFn = ((id: ReturnType<typeof setTimeout>) => {
    pending.delete(id as unknown as number);
  }) as typeof clearTimeout;
  const advance = (ms: number) => {
    now += ms;
    for (const [id, item] of [...pending]) {
      if (item.at <= now) {
        pending.delete(id);
        item.fn();
      }
    }
  };
  return { setTimeoutFn, clearTimeoutFn, advance, pendingCount: () => pending.size };
}

test("wrapIdleBody forwards chunks and closes", async () => {
  const timers = fakeTimers();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes("ab"));
      controller.enqueue(bytes("cd"));
      controller.close();
    },
  });
  const wrapped = wrapIdleBody(body, {
    idleMs: 50,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  const chunks: string[] = [];
  const reader = wrapped.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(new TextDecoder().decode(value));
  }
  assert.deepEqual(chunks, ["ab", "cd"]);
});

test("wrapIdleBody aborts when the source stalls past the idle window", async () => {
  const timers = fakeTimers();
  let pullCount = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pullCount += 1;
      if (pullCount === 1) {
        controller.enqueue(bytes("one"));
        return;
      }
      return new Promise(() => {});
    },
  });
  const wrapped = wrapIdleBody(body, {
    idleMs: 20,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  const reader = wrapped.getReader();
  const first = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), "one");
  const pending = reader.read();
  for (let i = 0; i < 20 && timers.pendingCount() === 0; i++) {
    await Promise.resolve();
  }
  assert.ok(timers.pendingCount() > 0, "idle timer should arm before the source stalls");
  timers.advance(25);
  await assert.rejects(pending, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.name, "AbortError");
    assert.equal(error.message, "idle_timeout");
    return true;
  });
});

test("wrapIdleBody does not treat a paused consumer as idle", async () => {
  const timers = fakeTimers();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes("keep"));
      controller.close();
    },
  });
  const wrapped = wrapIdleBody(body, {
    idleMs: 20,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  const reader = wrapped.getReader();
  const first = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), "keep");
  timers.advance(50);
  const second = await reader.read();
  assert.equal(second.done, true);
});

test("wrapIdleBody reports an already-aborted client signal, not idle_timeout", async () => {
  const client = new AbortController();
  client.abort(abortError("client_abort"));
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(bytes("late"));
      controller.close();
    },
  });
  const wrapped = wrapIdleBody(body, { clientSignal: client.signal, idleMs: 60_000 });
  await assert.rejects(wrapped.getReader().read(), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, "client_abort");
    return true;
  });
});

test("wrapIdleBody stops when the client signal aborts", async () => {
  const client = new AbortController();
  const body = new ReadableStream<Uint8Array>({
    pull() {
      return new Promise(() => {});
    },
  });
  const wrapped = wrapIdleBody(body, { clientSignal: client.signal, idleMs: 60_000 });
  const reader = wrapped.getReader();
  const pending = reader.read();
  client.abort(abortError("client_abort"));
  await assert.rejects(pending, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, "client_abort");
    return true;
  });
});
