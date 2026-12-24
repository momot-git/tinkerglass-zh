import test from "node:test";
import assert from "node:assert/strict";
import {
  looksLikeHumanText,
  normalizeText,
  placeholders,
  samePlaceholders,
} from "../scripts/lib/common.mjs";
import {
  extractSourceStrings,
  normalizeTemplate,
  scanJsStrings,
  stringKey,
} from "../scripts/lib/source-text.mjs";

const hash = (s) => `hash:${s}`;

test("normalizes whitespace and HTML entities", () => {
  assert.equal(normalizeText("  hello\r\n\tworld  "), "hello world");
});

test("collects and compares placeholders", () => {
  assert.deepEqual(placeholders("{seconds} s ago, {count} of %s"), [
    "%s",
    "{count}",
    "{seconds}",
  ]);
  assert.equal(samePlaceholders("Not saved: {reason}.", "未保存：{reason}。"), true);
  assert.equal(samePlaceholders("Not saved: {reason}.", "未保存：{error}。"), false);
});

test("template expressions get stable placeholder names", () => {
  assert.equal(normalizeTemplate("no frame within ${FIRST_FRAME_MS / 1000} s"), "no frame within {seconds} s");
  assert.equal(normalizeTemplate("${SILENT_MS / 1000} s"), "{seconds} s");
  assert.equal(normalizeTemplate("not saved: ${error.message}"), "not saved: {error}");
  assert.equal(normalizeTemplate("{skipped} bytes, {keyEvery} frames"), "{skipped} bytes, {keyEvery} frames");
});

test("string keys are stable and content-addressed", () => {
  const a = stringKey("mods/x/web/a.svelte", "svelte", "Start", hash);
  const b = stringKey("mods/x/web/a.svelte", "svelte", "Start", hash);
  const c = stringKey("mods/x/web/a.svelte", "svelte", "Stop", hash);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("scans JS strings and skips comments", () => {
  const out = scanJsStrings('// "hidden"\nconst a = "Start"; /* \'nope\' */ const b = `Stop ${x}`;');
  assert.deepEqual(
    out.map((s) => s.raw),
    ["Start", "Stop ${x}"],
  );
});

test("extracts Svelte text, attributes and script strings", () => {
  const text = `<script lang="ts">
    const label = "Start";
    const unused = "screen-cast-token";
    function f(error: Error) { return \`Not saved: \${error.message}.\`; }
  </script>
  <button aria-label="Stream health">{label}</button>
  <p>Watch the drone's video on a PC over USB or the network.</p>
  <style>.x { content: "no"; }</style>`;
  const values = extractSourceStrings({
    source: "mods/x/web/x.svelte",
    text,
    isSvelte: true,
    allowSingle: ["Start"],
  });
  assert.ok(values.includes("Start"));
  assert.ok(values.includes("Not saved: {error}."));
  assert.ok(values.includes("Stream health"));
  assert.ok(values.includes("Watch the drone's video on a PC over USB or the network."));
  assert.ok(!values.includes("no"));
  assert.ok(!values.includes("screen-cast-token"));
});

test("human text heuristic avoids identifiers and URLs", () => {
  assert.equal(looksLikeHumanText("Cast"), true);
  assert.equal(looksLikeHumanText("screen-cast-token"), false);
  assert.equal(looksLikeHumanText("https://example.com/a b"), false);
  assert.equal(looksLikeHumanText("{value} KB"), true);
});
