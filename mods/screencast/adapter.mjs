// Adapter for upstream mods/screencast. It only reads text; it never runs upstream code.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { normalizeText, sha1 } from "../../scripts/lib/common.mjs";
import { extractSourceStrings, stringKey } from "../../scripts/lib/source-text.mjs";

const MOD_PATH = "mods/screencast";

// Sentinels, log lines and internal assertions: translating them would either be useless or
// break state comparisons.
const EXCLUDE = new Set([
  "Switching USB",
  "startCast needs a link or a pipe",
  "bridge started (pid {pid})",
  "screencast: {l}",
]);

function jsonEntries(obj) {
  const entries = [];
  const add = (field, en, kind = "json") => {
    if (typeof en !== "string" || !en.trim()) return;
    entries.push({
      key: `${MOD_PATH}/mod.json:${field}`,
      en: normalizeText(en),
      source: `${MOD_PATH}/mod.json`,
      kind,
    });
  };
  for (const field of ["name", "summary", "description"]) add(field, obj[field]);
  for (const [i, menu] of (obj.menu ?? []).entries()) {
    add(`menu[${i}].label`, menu.label);
    add(`menu[${i}].subtitle`, menu.subtitle);
  }
  for (const [name, field] of Object.entries(obj.config ?? {})) {
    add(`config.${name}.label`, field.label);
    add(`config.${name}.help`, field.help);
  }
  if (obj.home) {
    for (const field of ["idle", "hint", "footer"]) add(`home.${field}`, obj.home[field]);
    for (const [i, log] of (obj.home.logs ?? []).entries()) add(`home.logs[${i}].label`, log.label);
  }
  return entries;
}

export default {
  id: "screencast",
  extract({ root }) {
    const modDir = path.join(root, MOD_PATH);
    const entries = [];

    const manifest = JSON.parse(readFileSync(path.join(modDir, "mod.json"), "utf8"));
    entries.push(...jsonEntries(manifest));

    // Script/template text inside the panels, and standalone web modules.
    const webDir = path.join(modDir, "web");
    const webFiles = readdirSync(webDir)
      .filter((f) => /\.(svelte|ts)$/.test(f))
      .sort();
    for (const file of webFiles) {
      const source = `${MOD_PATH}/web/${file}`;
      const text = readFileSync(path.join(webDir, file), "utf8");
      const isSvelte = file.endsWith(".svelte");
      for (const en of extractSourceStrings({
        source,
        text,
        isSvelte,
        allowSingle: ["stopped", "live", "waiting", "ended", "connecting", "stalled", "fps"],
      })) {
        entries.push({
          key: stringKey(source, isSvelte ? "svelte" : "ts", en, sha1),
          en,
          source,
          kind: isSvelte ? "svelte" : "ts",
        });
      }
    }

    const byKey = new Map();
    for (const entry of entries) {
      if (!entry.en || EXCLUDE.has(entry.en)) continue;
      byKey.set(entry.key, entry);
    }
    return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
  },
};
