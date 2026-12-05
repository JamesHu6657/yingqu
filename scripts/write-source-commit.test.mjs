import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSourceCommit } from "./write-source-commit.mjs";

test("parseSourceCommit accepts a 40-char git hash", () => {
  assert.equal(
    parseSourceCommit("9f84f509967b439e62b67cf9ecf1bdb61abaef53\n"),
    "9f84f509967b439e62b67cf9ecf1bdb61abaef53",
  );
});

test("parseSourceCommit rejects a human label", () => {
  assert.equal(parseSourceCommit("yingqu drive remux + download-if-preview-stuck"), null);
  assert.equal(parseSourceCommit(""), null);
});
