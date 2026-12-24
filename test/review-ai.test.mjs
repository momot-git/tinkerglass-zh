import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applySuggestions, collectReviewEntries, extractJson } from "../scripts/lib/ai-review.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("collectReviewEntries only selects non-approved entries with Chinese text", () => {
  const catalog = {
    strings: {
      approved: { en: "A", zh: "甲", status: "approved" },
      draft: { en: "B", zh: "乙", status: "draft" },
      stale: { en: "C", zh: "丙", status: "needs-review" },
      missing: { en: "D", zh: "", status: "missing" },
      empty: { en: "E", zh: " ", status: "draft" },
    },
  };
  assert.deepEqual(
    collectReviewEntries(catalog).map(([key]) => key),
    ["draft", "stale"],
  );
});

test("applySuggestions fixes drafts but never changes status or approved entries", () => {
  const catalog = {
    strings: {
      dirty: { en: "Arm the drone", zh: "武装无人机", status: "draft" },
      clean: { en: "Link quality", zh: "链路质量", status: "draft" },
      approved: { en: "Arm", zh: "装弹", status: "approved" },
    },
  };
  const batch = collectReviewEntries(catalog);
  const result = {
    dirty: { zh: "解锁无人机", reason: "FPV 习惯说法" },
    clean: { zh: "链路质量", reason: "无变化" },
    approved: { zh: "解锁", reason: "不应触碰" },
  };
  const applied = applySuggestions(catalog, batch, result);
  assert.equal(applied.fixes.length, 1);
  assert.equal(applied.fixes[0].before, "武装无人机");
  assert.equal(applied.fixes[0].after, "解锁无人机");
  assert.equal(applied.unchanged, 1);
  assert.equal(catalog.strings.dirty.zh, "解锁无人机");
  assert.equal(catalog.strings.dirty.status, "draft");
  assert.equal(catalog.strings.approved.zh, "装弹");
});

test("collectReviewEntries can include approved entries and a changed approval reopens as draft", () => {
  const catalog = {
    strings: {
      approved: { en: "White and black dots", zh: "白黑点", status: "approved" },
      draft: { en: "Link quality", zh: "链路质量", status: "draft" },
    },
  };
  const batch = collectReviewEntries(catalog, ["approved"]);
  assert.deepEqual(batch.map(([key]) => key), ["approved"]);
  const applied = applySuggestions(catalog, batch, {
    approved: { zh: "弱信号里的黑白噪点（雪花点）", reason: "更易懂" },
  });
  assert.equal(applied.fixes.length, 1);
  assert.equal(applied.fixes[0].reopened, true);
  assert.equal(catalog.strings.approved.zh, "弱信号里的黑白噪点（雪花点）");
  assert.equal(catalog.strings.approved.status, "draft");
  assert.equal(catalog.strings.draft.status, "draft");
});

test("applySuggestions rejects placeholder changes, added HTML and empty suggestions", () => {
  const catalog = {
    strings: {
      ph: { en: "Failed: {error}", zh: "失败：{error}", status: "draft" },
      html: { en: "Save", zh: "保存", status: "draft" },
      empty: { en: "Close", zh: "关闭", status: "draft" },
    },
  };
  const batch = collectReviewEntries(catalog);
  const applied = applySuggestions(catalog, batch, {
    ph: { zh: "失败", reason: "丢占位符" },
    html: { zh: "<b>保存</b>", reason: "加标签" },
    empty: { zh: "  ", reason: "空" },
  });
  assert.equal(applied.fixes.length, 0);
  assert.equal(applied.invalid.length, 3);
  assert.match(applied.invalid[0].error, /placeholder/);
  assert.match(applied.invalid[1].error, /HTML/);
  assert.match(applied.invalid[2].error, /empty/);
  assert.equal(catalog.strings.ph.zh, "失败：{error}");
});

test("extractJson accepts fenced model output", () => {
  assert.deepEqual(extractJson('```json\n{"a":{"zh":"甲"}}\n```'), { a: { zh: "甲" } });
});

test("FPV glossary includes core pilot terminology", () => {
  const glossary = JSON.parse(readFileSync(path.join(ROOT, "config", "glossary.zh-CN.json"), "utf8"));
  for (const term of ["FPV", "Acro", "Arm", "Disarm", "Failsafe", "OSD", "Air Unit", "RSSI", "Betaflight"]) {
    assert.ok(Object.hasOwn(glossary, term), `missing glossary term ${term}`);
  }
});
