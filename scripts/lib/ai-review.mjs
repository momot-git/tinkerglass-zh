import { samePlaceholders } from "./common.mjs";

/** Entries the AI reviewer may touch: drafts and stale translations, never human-approved text. */
export function collectReviewEntries(catalog, statuses = ["draft", "needs-review"]) {
  return Object.entries(catalog.strings || {}).filter(
    ([, v]) => statuses.includes(v.status) && typeof v.zh === "string" && v.zh.trim(),
  );
}

export function extractJson(text) {
  const cleaned = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  return JSON.parse(cleaned);
}

/**
 * Apply one model result map to a batch. A suggestion is accepted only when it is a non-empty
 * string with the same placeholders and does not add HTML markup. Status is intentionally left
 * unchanged: an AI fix is still a draft until a human approves it.
 */
export function applySuggestions(catalog, batch, result) {
  const fixes = [];
  const invalid = [];
  let unchanged = 0;
  for (const [key, entry] of batch) {
    const raw = result?.[key];
    if (raw === undefined || raw === null) {
      unchanged++;
      continue;
    }
    const zh = typeof raw === "object" && typeof raw.zh === "string" ? raw.zh.trim() : "";
    const reason = typeof raw === "object" && typeof raw.reason === "string" ? raw.reason.trim() : "";
    let error = "";
    if (!zh) error = "empty or non-string zh";
    else if (!samePlaceholders(entry.en, zh)) error = "placeholders differ";
    else if (/<\/?[a-z][^>]*>/i.test(zh) && !/<\/?[a-z][^>]*>/i.test(entry.en)) {
      error = "added HTML markup";
    }
    if (error) {
      invalid.push({ key, error, suggestion: zh });
      continue;
    }
    if (zh === entry.zh) {
      unchanged++;
      continue;
    }
    const before = entry.zh;
    entry.zh = zh;
    fixes.push({ key, en: entry.en, before, after: zh, reason });
  }
  return { fixes, invalid, unchanged };
}
