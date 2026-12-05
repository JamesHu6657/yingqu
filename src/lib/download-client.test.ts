import assert from "node:assert/strict";
import { test } from "node:test";
import { BlobLimitExceededError, BLOB_LIMIT_BYTES, readWithProgress } from "./download-client.ts";

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[index]);
      index += 1;
    },
  });
}

test("readWithProgress accumulates a small body", async () => {
  const body = streamOf([new Uint8Array([1, 2]), new Uint8Array([3, 4])]);
  const res = new Response(body, { headers: { "content-type": "video/mp4", "content-length": "4" } });
  const progress: number[] = [];
  const blob = await readWithProgress(res, (p) => progress.push(p.received), 1024);
  assert.equal(blob.size, 4);
  assert.deepEqual(progress, [2, 4]);
});

test("readWithProgress caps a body with no content-length", async () => {
  const limit = 8;
  const body = streamOf([new Uint8Array(6), new Uint8Array(6)]);
  const res = new Response(body, { headers: { "content-type": "video/mp4" } });
  await assert.rejects(
    () => readWithProgress(res, undefined, limit),
    (error: unknown) => {
      assert.ok(error instanceof BlobLimitExceededError);
      assert.equal(error.received, 12);
      return true;
    },
  );
});

test("readWithProgress throws once the in-memory limit is crossed", async () => {
  const limit = 8;
  const body = streamOf([new Uint8Array(6), new Uint8Array(6)]);
  const res = new Response(body);
  await assert.rejects(
    () => readWithProgress(res, undefined, limit),
    (error: unknown) => {
      assert.ok(error instanceof BlobLimitExceededError);
      assert.equal(error.received, 12);
      return true;
    },
  );
});

test("readWithProgress rejects a body without a stream that already exceeds the limit", async () => {
  const buf = new Uint8Array(BLOB_LIMIT_BYTES + 1);
  const res = new Response(buf.buffer);
  Object.defineProperty(res, "body", { value: null });
  await assert.rejects(() => readWithProgress(res), BlobLimitExceededError);
});
