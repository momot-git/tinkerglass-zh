#!/usr/bin/env node
// Structural and placeholder validation for every mod catalog. Default mode allows draft/missing
// entries (the sync PR is a review draft); --strict requires every entry to be approved.
import path from "node:path";
import {
  REPORTS_DIR,
  ROOT,
  listAdapterMods,
  placeholders,
  readJson,
  samePlaceholders,
  writeJson,
} from "./lib/common.mjs";

const strict = process.argv.includes("--strict");
const errors = [];
const warnings = [];
const report = {};

for (const id of listAdapterMods()) {
  const file = path.join(ROOT, "mods", id, "zh-CN.json");
  const catalog = readJson(file, null);
  const stats = { total: 0, approved: 0, draft: 0, needsReview: 0, missing: 0 };
  if (!catalog) {
    errors.push(`${id}: missing mods/${id}/zh-CN.json`);
    report[id] = stats;
    continue;
  }
  if (catalog.mod !== id) errors.push(`${id}: catalog.mod is ${catalog.mod}`);
  if (!catalog.strings || typeof catalog.strings !== "object") {
    errors.push(`${id}: strings is not an object`);
    report[id] = stats;
    continue;
  }
  for (const [key, value] of Object.entries(catalog.strings)) {
    stats.total++;
    if (!value || typeof value.en !== "string" || !value.en.trim()) {
      errors.push(`${id}: ${key}: missing English text`);
      continue;
    }
    const status = value.status;
    if (!["approved", "draft", "needs-review", "missing"].includes(status)) {
      errors.push(`${id}: ${key}: unknown status ${JSON.stringify(status)}`);
    }
    if (status === "approved") stats.approved++;
    else if (status === "draft") stats.draft++;
    else if (status === "needs-review") stats.needsReview++;
    else stats.missing++;

    if (!value.zh) {
      if (status === "approved") errors.push(`${id}: ${key}: approved without Chinese text`);
      continue;
    }
    if (typeof value.zh !== "string") {
      errors.push(`${id}: ${key}: zh is not a string`);
      continue;
    }
    if (!samePlaceholders(value.en, value.zh)) {
      errors.push(
        `${id}: ${key}: placeholders differ (en: ${placeholders(value.en).join(" ")}; ` +
          `zh: ${placeholders(value.zh).join(" ")})`,
      );
    }
    if (/<\/?[a-z][^>]*>/i.test(value.zh) && !/<\/?[a-z][^>]*>/i.test(value.en)) {
      errors.push(`${id}: ${key}: Chinese translation adds HTML markup`);
    }
  }
  if (stats.missing) warnings.push(`${id}: ${stats.missing} strings missing`);
  if (stats.draft) warnings.push(`${id}: ${stats.draft} drafts need review`);
  if (stats.needsReview) warnings.push(`${id}: ${stats.needsReview} entries need review after English changed`);
  if (strict && (stats.missing || stats.draft || stats.needsReview)) {
    errors.push(
      `${id}: strict mode requires all entries approved (draft ${stats.draft}, ` +
        `needs-review ${stats.needsReview}, missing ${stats.missing})`,
    );
  }
  report[id] = stats;
  console.log(
    `[validate] ${id}: ${stats.total} strings (${stats.approved} approved, ${stats.draft} draft, ` +
      `${stats.needsReview} needs-review, ${stats.missing} missing)`,
  );
}

writeJson(path.join(REPORTS_DIR, "validation.json"), { strict, ok: errors.length === 0, errors, warnings, mods: report });
for (const w of warnings) console.warn(`[validate] warning: ${w}`);
for (const e of errors) console.error(`[validate] error: ${e}`);
if (errors.length) process.exitCode = 1;
