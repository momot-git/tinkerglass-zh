// Shared extractor for upstream mods. It only reads mod.json and web/*.svelte|ts; it never runs
// upstream code. Mods with unusual layouts can still wrap or replace this helper.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { normalizeText, sha1 } from "./common.mjs";
import { extractSourceStrings, stringKey } from "./source-text.mjs";

export const DEFAULT_ALLOW_SINGLE = [
  "stopped",
  "live",
  "waiting",
  "ended",
  "connecting",
  "stalled",
  "fps",
  "idle",
  "ready",
  "on",
  "off",
  "none",
  "auto",
];

function jsonEntries(modPath, manifest) {
  const source = `${modPath}/mod.json`;
  const entries = [];
  const add = (field, en) => {
    if (typeof en !== "string" || !en.trim() || !/\p{L}/u.test(en)) return;
    entries.push({ key: `${source}:${field}`, en: normalizeText(en), source, kind: "json" });
  };

  for (const field of ["name", "summary", "description"]) add(field, manifest[field]);
  for (const [i, menu] of (manifest.menu ?? []).entries()) {
    add(`menu[${i}].label`, menu.label);
    add(`menu[${i}].subtitle`, menu.subtitle);
    add(`menu[${i}].page_label`, menu.page_label);
  }
  for (const [name, field] of Object.entries(manifest.config ?? {})) {
    add(`config.${name}.label`, field.label);
    add(`config.${name}.help`, field.help);
    add(`config.${name}.unit`, field.unit);
    for (const [i, option] of (field.options ?? []).entries()) {
      // Enum values like "hotspot", "join" or "dji" are identifiers the C code compares against;
      // only visibly prose-like options belong in the translation catalog.
      if (typeof option === "string" && (/\s/.test(option) || /^[A-Z]/.test(option))) {
        add(`config.${name}.options[${i}]`, option);
      }
    }
  }
  for (const [name, field] of Object.entries(manifest.data ?? {})) {
    add(`data.${name}.label`, field.label);
    add(`data.${name}.help`, field.help);
  }
  if (manifest.home) {
    for (const field of ["idle", "hint", "footer"]) add(`home.${field}`, manifest.home[field]);
    for (const [i, log] of (manifest.home.logs ?? []).entries()) {
      add(`home.logs[${i}].label`, log.label);
    }
  }
  for (const [i, companion] of (manifest.links?.companions ?? []).entries()) {
    add(`links.companions[${i}].label`, companion.label);
  }
  return entries;
}

/**
 * Build a mod adapter. `exclude` removes sentinels or technical strings that happen to look like
 * prose; `allowSingle` adds short UI words that the human-text heuristic would otherwise skip.
 */
export function createModAdapter({
  id,
  exclude = [],
  allowSingle = DEFAULT_ALLOW_SINGLE,
  includeJs = true,
  includeMarkup = true,
}) {
  const modPath = `mods/${id}`;
  const excluded = new Set(exclude);
  return {
    id,
    extract({ root }) {
      const modDir = path.join(root, modPath);
      const manifest = JSON.parse(readFileSync(path.join(modDir, "mod.json"), "utf8"));
      const entries = jsonEntries(modPath, manifest);

      const webDir = path.join(modDir, "web");
      if (existsSync(webDir)) {
        const webFiles = readdirSync(webDir)
          .filter((f) => /\.(svelte|ts)$/.test(f))
          .sort();
        for (const file of webFiles) {
          const source = `${modPath}/web/${file}`;
          const text = readFileSync(path.join(webDir, file), "utf8");
          const isSvelte = file.endsWith(".svelte");
          for (const en of extractSourceStrings({
            source,
            text,
            isSvelte,
            allowSingle,
            includeJs,
            includeMarkup,
          })) {
            entries.push({
              key: stringKey(source, isSvelte ? "svelte" : "ts", en, sha1),
              en,
              source,
              kind: isSvelte ? "svelte" : "ts",
            });
          }
        }
      }

      const byKey = new Map();
      for (const entry of entries) {
        if (!entry.en || excluded.has(entry.en)) continue;
        byKey.set(entry.key, entry);
      }
      return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
    },
  };
}
