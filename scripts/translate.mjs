#!/usr/bin/env node
// Fill missing catalog entries with an LLM draft. Drafts are never marked approved; a human (or
// the mod's own review) still has to check them. Without an API key this is a no-op.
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

const apiKey = process.env.TRANSLATE_API_KEY || process.env.OPENAI_API_KEY || "";
const apiUrl = process.env.TRANSLATE_API_URL || "https://api.deepseek.com/chat/completions";
const model = process.env.TRANSLATE_MODEL || "deepseek-chat";
const glossary = readJson(path.join(ROOT, "config", "glossary.zh-CN.json"), {});
const report = {};

function extractJson(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  return JSON.parse(cleaned);
}

async function ask(prompt) {
  const res = await fetch(apiUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You translate tinkerglass UI text into Simplified Chinese for FPV pilots, including " +
            "beginners who read little English. Write natural, plain Chinese that makes the " +
            "function and effect easy to understand; do not translate word-for-word. Where the " +
            "English is terse, you may use short causal phrasing to make the mechanism clear " +
            "(e.g. 若……就……, 针对……, 将其插值修正到中间值, 效果即时生效), but never add facts, " +
            "numbers, effects or promises that are not in the source. Video click/impulse noise " +
            "is 黑白噪点（雪花点）, not 点击; explain technical terms in everyday words where " +
            "possible and use the glossary. Return a JSON object whose keys are the input keys " +
            "and values are translations. Preserve every {placeholder} and printf token like " +
            "%s/%d exactly. Keep technical identifiers, CLI commands, filenames, protocol names " +
            "and USB terms unchanged where they are names. No explanations, no markdown.",
        },
        { role: "user", content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error(`translation API ${res.status}: ${(await res.text()).slice(0, 400)}`);
  const body = await res.json();
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new Error("translation API returned no message content");
  return extractJson(content);
}

for (const id of listAdapterMods()) {
  const catalogFile = path.join(ROOT, "mods", id, "zh-CN.json");
  const catalog = readJson(catalogFile, null);
  if (!catalog) continue;
  const missing = Object.entries(catalog.strings).filter(
    ([, v]) => v.status === "missing" || !v.zh,
  );
  const stats = { missingBefore: missing.length, translated: 0, invalid: 0, failed: 0 };
  if (!missing.length) {
    report[id] = stats;
    console.log(`[translate] ${id}: nothing missing`);
    continue;
  }
  if (!apiKey) {
    report[id] = { ...stats, skipped: "no TRANSLATE_API_KEY / OPENAI_API_KEY" };
    console.log(`[translate] ${id}: ${missing.length} missing, no API key configured; left for human`);
    continue;
  }

  for (let start = 0; start < missing.length; start += 30) {
    const batch = missing.slice(start, start + 30);
    const payload = Object.fromEntries(batch.map(([key, v]) => [key, v.en]));
    const prompt = `Glossary (English -> Chinese):\n${JSON.stringify(glossary)}\n\n` +
      `Translate these strings:\n${JSON.stringify(payload, null, 2)}`;
    try {
      const result = await ask(prompt);
      for (const [key, value] of batch) {
        const zh = typeof result[key] === "string" ? result[key].trim() : "";
        if (!zh || !samePlaceholders(value.en, zh)) {
          stats.invalid++;
          console.warn(`[translate] ${id}: invalid draft for ${key}`);
          continue;
        }
        value.zh = zh;
        value.status = "draft";
        stats.translated++;
      }
    } catch (e) {
      stats.failed++;
      console.warn(`[translate] ${id}: batch failed: ${e.message}`);
    }
  }
  writeJson(catalogFile, catalog);
  report[id] = stats;
  console.log(`[translate] ${id}: drafted ${stats.translated}/${stats.missingBefore}`);
}

writeJson(path.join(REPORTS_DIR, "translate.json"), report);
