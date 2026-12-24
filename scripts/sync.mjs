#!/usr/bin/env node
// Pull the upstream main branch's mods/ tree and record which mods changed since the last run.
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  REPORTS_DIR,
  ROOT,
  STATE_DIR,
  UPSTREAM_DIR,
  git,
  readJson,
  upstreamConfig,
  writeJson,
} from "./lib/common.mjs";

const cfg = upstreamConfig();
const { repo, branch } = cfg.upstream;

if (!existsSync(path.join(UPSTREAM_DIR, ".git"))) {
  mkdirSync(path.dirname(UPSTREAM_DIR), { recursive: true });
  git(["clone", "--depth=1", "--branch", branch, "--filter=blob:none", "--sparse", repo, UPSTREAM_DIR], { cwd: ROOT });
  git(["sparse-checkout", "set", "mods"], { cwd: UPSTREAM_DIR });
} else {
  git(["fetch", "--depth=1", "origin", branch], { cwd: UPSTREAM_DIR });
  git(["checkout", "--force", "FETCH_HEAD"], { cwd: UPSTREAM_DIR });
  git(["sparse-checkout", "set", "mods"], { cwd: UPSTREAM_DIR });
  git(["clean", "-fdx"], { cwd: UPSTREAM_DIR });
}

const commit = git(["rev-parse", "HEAD"], { cwd: UPSTREAM_DIR });
const modsRoot = path.join(UPSTREAM_DIR, "mods");
const mods = readdirSync(modsRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

const trees = {};
for (const id of mods) {
  trees[id] = git(["rev-parse", `HEAD:mods/${id}`], { cwd: UPSTREAM_DIR });
}

const stateFile = path.join(STATE_DIR, "upstream.json");
const previous = readJson(stateFile, null);
const changedMods = !previous
  ? mods
  : mods.filter((id) => previous.mods?.[id] !== trees[id]);
const removedMods = previous ? Object.keys(previous.mods ?? {}).filter((id) => !(id in trees)) : [];
const changed = !previous || previous.commit !== commit;

if (changed) {
  writeJson(stateFile, { repo, branch, commit, mods: trees });
}

writeJson(path.join(REPORTS_DIR, "sync.json"), {
  repo,
  branch,
  commit,
  previousCommit: previous?.commit ?? null,
  changed,
  changedMods,
  removedMods,
  mods,
  trees,
});

console.log(
  `[sync] upstream ${commit.slice(0, 8)}: ` +
    (changedMods.length || removedMods.length
      ? `changed mods: ${[...changedMods, ...removedMods].join(", ")}`
      : "no mod changes"),
);
