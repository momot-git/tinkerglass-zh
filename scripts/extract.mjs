#!/usr/bin/env node
// Extract user-visible strings from the cached upstream mods and merge them into each mod's
// zh-CN catalog. Existing reviewed translations are kept; new or changed English is marked.
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  REPORTS_DIR,
  ROOT,
  UPSTREAM_DIR,
  listAdapterMods,
  readJson,
  writeJson,
} from "./lib/common.mjs";

const sync = readJson(path.join(REPORTS_DIR, "sync.json"), null);
if (!sync || !existsSync(UPSTREAM_DIR)) {
  throw new Error("upstream is not synced yet: run `node scripts/sync.mjs` first");
}

const memory = readJson(path.join(ROOT, "memory", "zh-CN.json"), {});
const report = {};

for (const id of listAdapterMods()) {
  if (!existsSync(path.join(UPSTREAM_DIR, "mods", id))) {
    console.warn(`[extract] ${id}: not present in upstream mods/, skipped`);
    continue;
  }
  const adapterUrl = pathToFileURL(path.join(ROOT, "mods", id, "adapter.mjs")).href;
  const adapter = (await import(adapterUrl)).default;
  const entries = adapter.extract({ root: UPSTREAM_DIR });
  const catalogFile = path.join(ROOT, "mods", id, "zh-CN.json");
  const old = readJson(catalogFile, { strings: {} });
  const strings = {};
  const stats = {
    total: 0,
    approved: 0,
    draft: 0,
    needsReview: 0,
    missing: 0,
    added: 0,
    englishChanged: 0,
    removed: [],
  };

  for (const entry of entries) {
    const oldEntry = old.strings?.[entry.key];
    let zh = null;
    let status = "missing";
    if (oldEntry && oldEntry.en === entry.en) {
      zh = oldEntry.zh ?? null;
      status = oldEntry.status ?? (zh ? "approved" : "missing");
      if (!zh && memory[entry.en]) {
        zh = memory[entry.en];
        status = "approved";
      }
      if (!zh) status = "missing";
    } else if (oldEntry) {
      zh = oldEntry.zh ?? null;
      status = "needs-review";
      stats.englishChanged++;
    } else {
      zh = memory[entry.en] ?? null;
      status = zh ? "approved" : "missing";
      stats.added++;
    }
    if (!zh) status = "missing";
    strings[entry.key] = {
      en: entry.en,
      zh,
      status,
      source: entry.source,
      kind: entry.kind,
    };
  }

  for (const key of Object.keys(old.strings ?? {})) {
    if (!(key in strings)) stats.removed.push(key);
  }

  const ordered = Object.fromEntries(
    Object.entries(strings).sort(([a], [b]) => a.localeCompare(b)),
  );
  stats.total = Object.keys(ordered).length;
  for (const value of Object.values(ordered)) {
    if (value.status === "approved") stats.approved++;
    else if (value.status === "draft") stats.draft++;
    else if (value.status === "needs-review") stats.needsReview++;
    else stats.missing++;
  }

  writeJson(catalogFile, {
    schema: 1,
    mod: id,
    locale: "zh-CN",
    source: {
      path: `mods/${id}`,
      tree: sync.trees?.[id] ?? null,
    },
    strings: ordered,
  });
  report[id] = stats;
  console.log(
    `[extract] ${id}: ${stats.total} strings (${stats.approved} approved, ${stats.draft} draft, ` +
      `${stats.needsReview} needs-review, ${stats.missing} missing; +${stats.added} new, ` +
      `${stats.englishChanged} changed, ${stats.removed.length} removed)`,
  );
}

writeJson(path.join(REPORTS_DIR, "extract.json"), report);
