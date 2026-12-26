import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  LLMS_FULL_TXT_SENTINEL,
  LLMS_TXT_SENTINEL,
  replaceSentinel,
} from "../src/sentinels.ts";

describe("sentinels", () => {
  test("are non-empty distinct strings", () => {
    assert.ok(LLMS_TXT_SENTINEL.length > 0);
    assert.ok(LLMS_FULL_TXT_SENTINEL.length > 0);
    assert.notEqual(LLMS_TXT_SENTINEL, LLMS_FULL_TXT_SENTINEL);
  });

  test("are the kind of marker that won't collide with normal markdown", () => {
    // Triple-underscore + ALL_CAPS namespace is exceedingly unlikely to
    // appear naturally in someone's markdown. If this ever changes, document
    // why in CHANGELOG since users may have written guards against it.
    assert.match(LLMS_TXT_SENTINEL, /^___[A-Z_]+___$/);
    assert.match(LLMS_FULL_TXT_SENTINEL, /^___[A-Z_]+___$/);
  });
});

describe("replaceSentinel", () => {
  test("replaces every occurrence and keeps the wrapping content", () => {
    assert.equal(
      replaceSentinel(
        `before ${LLMS_TXT_SENTINEL} middle ${LLMS_TXT_SENTINEL} after`,
        LLMS_TXT_SENTINEL,
        "body",
      ),
      "before body middle body after",
    );
  });

  test("inserts bodies containing $ replacement patterns verbatim", () => {
    const body = "`$$display$$` `$&` `:$` then $'\\e[1;31m' $1";
    assert.equal(
      replaceSentinel(`a ${LLMS_TXT_SENTINEL} b`, LLMS_TXT_SENTINEL, body),
      `a ${body} b`,
    );
  });
});
