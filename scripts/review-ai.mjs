#!/usr/bin/env node
// AI review pass over draft/needs-review catalogs. It corrects Chinese text in place but never
// approves anything: a human still checks every entry in the review UI. Without an API key it is
// a no-op. Uses config/review-guide.zh-CN.md (FPV-specific style) and the shared glossary.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  REPORTS_DIR,
  ROOT,
  listAdapterMods,
  readJson,
  writeJson,
} from "./lib/common.mjs";
import { applySuggestions, collectReviewEntries, extractJson } from "./lib/ai-review.mjs";

const args = process.argv.slice(2);
const help = args.includes("--help") || args.includes("-h");
if (help) {
  console.log(
    [
      "Usage: node scripts/review-ai.mjs [options]",
      "",
      "Options:",
      "  --mod=<id>       Only review one mod (repeatable or comma-separated)",
      "  --status=<list>  Only review these statuses (default draft,needs-review; use approved)",
      "  --include-approved  Also review approved entries (changed ones return to draft)",
      "  --batch=<n>      Entries per API request (default 20)",
      "  --dry-run        Print/report proposed fixes without writing catalogs",
      "  --help           Show this help",
      "",
      "Environment: AI_REVIEW_API_KEY | TRANSLATE_API_KEY | OPENAI_API_KEY,",
      "AI_REVIEW_API_URL | TRANSLATE_API_URL, AI_REVIEW_MODEL | TRANSLATE_MODEL",
    ].join("\n"),
  );
  process.exit(0);
}

const dryRun = args.includes("--dry-run");
const statusArg = args.find((a) => a.startsWith("--status="));
const includeApproved = args.includes("--include-approved");
const statuses = statusArg
  ? statusArg
      .slice("--status=".length)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : includeApproved
    ? ["draft", "needs-review", "approved"]
    : ["draft", "needs-review"];
for (const status of statuses) {
  if (!["draft", "needs-review", "approved", "missing"].includes(status)) {
    console.warn(`[review-ai] warning: unknown status ${status}`);
  }
}
const batchArg = args.find((a) => a.startsWith("--batch="));
const batchSize = Math.max(1, Math.min(40, Number.parseInt(batchArg?.split("=")[1] || "20", 10) || 20));
const requestedMods = new Set(
  args
    .filter((a) => a.startsWith("--mod="))
    .flatMap((a) => a.slice("--mod=".length).split(","))
    .map((s) => s.trim())
    .filter(Boolean),
);

const apiKey =
  process.env.AI_REVIEW_API_KEY || process.env.TRANSLATE_API_KEY || process.env.OPENAI_API_KEY || "";
const apiUrl =
  process.env.AI_REVIEW_API_URL ||
  process.env.TRANSLATE_API_URL ||
  "https://api.deepseek.com/chat/completions";
const model = process.env.AI_REVIEW_MODEL || process.env.TRANSLATE_MODEL || "deepseek-chat";
const glossary = readJson(path.join(ROOT, "config", "glossary.zh-CN.json"), {});
const guideFile = path.join(ROOT, "config", "review-guide.zh-CN.md");
const guide = readFileSync(guideFile, "utf8");

const SYSTEM_PROMPT =
  "You are a senior FPV pilot and Simplified Chinese localization reviewer for tinkerglass, a " +
  "community mod suite for DJI FPV goggles. Follow the review guide and glossary strictly. " +
  "Review each English UI string together with its current Simplified Chinese translation. " +
  "Write plain, natural Chinese that a new FPV pilot who reads little English can understand, " +
  "not stiff word-for-word translation: explain the mechanism with short causal phrasing where " +
  "the English is terse, translate click/impulse noise as 黑白噪点（雪花点） rather than 点击, " +
  "and prefer clear wording such as 噪点/采样点/插值修正/信噪比 over unexplained jargon. " +
  "You may add brief explanatory connectives but must never add facts, numbers, effects or promises " +
  "that are not in the English. " +
  "Return ONLY a JSON object (no markdown, no prose) whose keys are input keys and whose values are " +
  '{"zh":"corrected Simplified Chinese","reason":"brief reason in Chinese"}. Include only entries ' +
  "that genuinely need correction; omit entries that are already accurate, natural and easy to " +
  "understand. Rewrite entries that are technically correct but stiff or hard for an ordinary user " +
  "to follow. Be conservative: do not rewrite for personal style, and leave uncertain entries " +
  "unchanged. Preserve every {placeholder} and printf token (%s, %d, etc.), HTML tags, numbers, " +
  "units, identifiers, commands, filenames and product names exactly. Never add or remove facts.";

async function ask(items) {
  const userPrompt =
    `审稿指南:\n${guide}\n\n术语表 (English -> Chinese):\n${JSON.stringify(glossary)}\n\n` +
    `待审条目 (key -> {en, zh}):\n${JSON.stringify(Object.fromEntries(items), null, 2)}`;
  const res = await fetch(apiUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error(`review API ${res.status}: ${(await res.text()).slice(0, 400)}`);
  const body = await res.json();
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new Error("review API returned no message content");
  return extractJson(content);
}

const report = { model, guideFile: "config/review-guide.zh-CN.md", dryRun, mods: {} };
const ids = listAdapterMods().filter((id) => !requestedMods.size || requestedMods.has(id));
if (requestedMods.size) {
  for (const id of requestedMods) {
    if (!ids.includes(id)) console.warn(`[review-ai] warning: unknown mod ${id}`);
  }
}

let totalEligible = 0;
let totalFixed = 0;
let totalInvalid = 0;
let totalFailedBatches = 0;
const markdown = ["# AI 翻译审稿报告", "", `模型: ${model}${dryRun ? "（dry-run，未写入）" : ""}`, ""];

for (const id of ids) {
  const catalogFile = path.join(ROOT, "mods", id, "zh-CN.json");
  const catalog = readJson(catalogFile, null);
  if (!catalog) continue;
  const eligible = collectReviewEntries(catalog, statuses);
  const original = new Map(eligible.map(([key, v]) => [key, { zh: v.zh, status: v.status }]));
  const stats = {
    eligible: eligible.length,
    fixed: 0,
    unchanged: 0,
    invalid: 0,
    failedBatches: 0,
    errors: [],
    fixes: [],
  };
  totalEligible += eligible.length;
  if (!eligible.length) {
    report.mods[id] = stats;
    console.log(`[review-ai] ${id}: nothing to review`);
    continue;
  }
  if (!apiKey) {
    report.mods[id] = { ...stats, skipped: "no AI_REVIEW_API_KEY / TRANSLATE_API_KEY / OPENAI_API_KEY" };
    console.log(`[review-ai] ${id}: ${eligible.length} pending, no API key configured; skipped`);
    continue;
  }
  for (let start = 0; start < eligible.length; start += batchSize) {
    const batch = eligible.slice(start, start + batchSize);
    const payload = batch.map(([key, v]) => [key, { en: v.en, zh: v.zh }]);
    try {
      const result = await ask(payload);
      const applied = applySuggestions(catalog, batch, result);
      stats.fixed += applied.fixes.length;
      stats.unchanged += applied.unchanged;
      stats.invalid += applied.invalid.length;
      stats.fixes.push(...applied.fixes);
      for (const bad of applied.invalid) {
        console.warn(`[review-ai] ${id}: rejected suggestion for ${bad.key}: ${bad.error}`);
      }
    } catch (e) {
      stats.failedBatches++;
      stats.errors.push(e.message);
      console.warn(`[review-ai] ${id}: batch ${start / batchSize + 1} failed: ${e.message}`);
    }
  }
  if (stats.fixes.length && !dryRun) {
    // The review UI can save other entries while the API requests are in flight. Re-read the
    // catalog and only apply a fix when that entry is still exactly what we reviewed.
    const disk = readJson(catalogFile, null);
    if (disk && disk.strings) {
      let applied = 0;
      for (const fix of stats.fixes) {
        const before = original.get(fix.key);
        const current = disk.strings[fix.key];
        if (!before || !current || current.zh !== before.zh || current.status !== before.status) {
          fix.skipped = "changed on disk during review";
          continue;
        }
        current.zh = fix.after;
        if (current.status === "approved") {
          current.status = "draft";
          fix.reopened = true;
        }
        applied++;
      }
      stats.fixed = applied;
      writeJson(catalogFile, disk);
    } else {
      writeJson(catalogFile, catalog);
    }
  }
  report.mods[id] = stats;
  totalFixed += stats.fixed;
  totalInvalid += stats.invalid;
  totalFailedBatches += stats.failedBatches;
  console.log(
    `[review-ai] ${id}: ${stats.eligible} pending, ${stats.fixed} fixed, ` +
      `${stats.unchanged} unchanged, ${stats.invalid} invalid, ${stats.failedBatches} failed batches`,
  );
  if (stats.fixes.length) {
    markdown.push(`## ${id}`, "", "| Key | 原文 | 修改前 | 修改后 | 原因 |", "|---|---|---|---|---|");
    for (const f of stats.fixes) {
      const cell = (s) => String(s || "").replace(/\|/g, "\\|").replace(/\n/g, " ");
      markdown.push(`| \`${f.key}\` | ${cell(f.en)} | ${cell(f.before)} | ${cell(f.after)} | ${cell(f.reason)} |`);
    }
    markdown.push("");
  }
}

writeJson(path.join(REPORTS_DIR, "ai-review.json"), report);
writeFileSync(path.join(REPORTS_DIR, "ai-review.md"), `${markdown.join("\n")}\n`);
if (!apiKey) {
  console.log(`[review-ai] ${totalEligible} pending entries; no API key configured (no-op)`);
} else {
  console.log(
    `[review-ai] done: ${totalEligible} pending, ${totalFixed} fixed, ${totalInvalid} invalid, ` +
      `${totalFailedBatches} failed batches${dryRun ? " (dry-run)" : ""}`,
  );
}
if (totalFailedBatches) process.exitCode = 1;
