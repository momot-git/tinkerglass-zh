import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const UPSTREAM_DIR = path.join(ROOT, ".cache", "upstream");
export const STATE_DIR = path.join(ROOT, "state");
export const REPORTS_DIR = path.join(ROOT, "reports");

export function readJson(file, fallback = undefined) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT" && fallback !== undefined) return fallback;
    throw e;
  }
}

export function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

export const sha1 = (text) => createHash("sha1").update(text).digest("hex");

export const normalizeText = (text) =>
  String(text)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, " ")
    .trim();

/** Format placeholders that must survive translation unchanged. */
export function placeholders(text) {
  const found = new Set();
  for (const m of String(text).matchAll(/\{([A-Za-z0-9_]+)\}/g)) found.add(`{${m[1]}}`);
  // No space flag: in prose "100 % is" is not a printf conversion, and UI catalogs have no % d.
  for (const m of String(text).matchAll(/%(?:\d+\$)?[-+#0]*\d*(?:\.\d+)?[sdifuxX]/g)) found.add(m[0]);
  return [...found].sort();
}

export function samePlaceholders(en, zh) {
  const a = placeholders(en);
  const b = placeholders(zh);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function git(args, opts = {}) {
  const res = spawnSync("git", args, {
    cwd: opts.cwd ?? ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error || res.status !== 0) {
    const detail = res.error?.message || res.stderr?.trim() || res.stdout?.trim() || "unknown error";
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
  return res.stdout.trim();
}

export function resetDir(dir) {
  mkdirSync(dir, { recursive: true });
}

export function looksLikeHumanText(text) {
  const s = text.trim();
  if (!s || s.length > 1200) return false;
  if (!/[\p{L}]/u.test(s)) return false;
  if (/^(?:https?:\/\/|#|\.|\/|data:|image\/|text\/|application\/)/i.test(s)) return false;
  if (s.includes("://")) return false;
  if (/^[a-z0-9_.:-]+$/.test(s)) return false;
  if (/^[A-Z0-9_.:-]+$/.test(s) && !/\s/.test(s)) return false;
  if (/\s/.test(s)) return true;
  if (/[.!?…]$/.test(s)) return true;
  return /^[A-Z][a-z]+$/.test(s);
}

export function upstreamConfig() {
  return readJson(path.join(ROOT, "config", "upstreams.json"));
}

export function listAdapterMods() {
  const modsDir = path.join(ROOT, "mods");
  if (!existsSync(modsDir)) return [];
  return readdirSync(modsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(modsDir, d.name, "adapter.mjs")))
    .map((d) => d.name)
    .sort();
}
