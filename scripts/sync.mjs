#!/usr/bin/env node
// Download each tracked mod repository into .cache/upstream/mods/<id> and record which ones
// changed since the last run. Upstream removed its in-tree mods/ directory, so each mod is now
// fetched from its own repository listed in config/upstreams.json.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  REPORTS_DIR,
  ROOT,
  STATE_DIR,
  UPSTREAM_DIR,
  readJson,
  upstreamConfig,
  writeJson,
} from "./lib/common.mjs";

const cfg = upstreamConfig();
const { repo, branch } = cfg.upstream;
const modConfig = cfg.mods ?? {};
const mods = Object.keys(modConfig).sort();

if (!mods.length) {
  throw new Error("config/upstreams.json has no mods configured");
}

function parseRepo(url) {
  const m = String(url).match(/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/);
  if (!m) throw new Error(`unsupported mod repository URL: ${url}`);
  return { owner: m[1], name: m[2] };
}

async function githubJson(url) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "tinkerglass-zh-sync",
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`GitHub API ${res.status} for ${url}: ${detail.slice(0, 200)}`);
  }
  return res.json();
}

function run(command, args) {
  const res = spawnSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (res.error || res.status !== 0) {
    const detail = res.error?.message || res.stderr?.trim() || res.stdout?.trim() || "unknown error";
    throw new Error(`${command} ${args.join(" ")} failed: ${detail}`);
  }
}

async function fetchMod(id, entry) {
  const modRepo = typeof entry === "string" ? entry : entry.repo;
  const modBranch = (typeof entry === "object" && entry.branch) || "main";
  const { owner, name } = parseRepo(modRepo);
  const commit = await githubJson(
    `https://api.github.com/repos/${owner}/${name}/commits/${encodeURIComponent(modBranch)}`,
  );
  const sha = commit.sha;
  const dir = path.join(UPSTREAM_DIR, "mods", id);
  const tmpFile = path.join(os.tmpdir(), `tinkerglass-mod-${id}-${process.pid}.tar.gz`);
  const res = await fetch(`https://codeload.github.com/${owner}/${name}/tar.gz/${sha}`);
  if (!res.ok) throw new Error(`download ${name}@${sha} failed: ${res.status}`);
  writeFileSync(tmpFile, Buffer.from(await res.arrayBuffer()));
  try {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    run("tar", ["--strip-components=1", "-C", dir, "-xzf", tmpFile]);
  } finally {
    rmSync(tmpFile, { force: true });
  }
  return sha;
}

// The old cache held a sparse checkout of the monorepo; remove it before storing mod checkouts.
if (existsSync(path.join(UPSTREAM_DIR, ".git"))) {
  rmSync(UPSTREAM_DIR, { recursive: true, force: true });
}
mkdirSync(path.join(UPSTREAM_DIR, "mods"), { recursive: true });

const trees = {};
for (const id of mods) {
  try {
    trees[id] = await fetchMod(id, modConfig[id]);
    console.log(`[sync] ${id}: ${trees[id].slice(0, 8)}`);
  } catch (error) {
    throw new Error(`sync ${id} failed: ${error.message}`);
  }
}

const commit = createHash("sha1")
  .update(mods.map((id) => `${id}:${trees[id]}`).join("\n"))
  .digest("hex");

const stateFile = path.join(STATE_DIR, "upstream.json");
const previous = readJson(stateFile, null);
const changedMods = !previous
  ? mods
  : mods.filter((id) => previous.mods?.[id] !== trees[id]);
const removedMods = previous ? Object.keys(previous.mods ?? {}).filter((id) => !(id in trees)) : [];
const changed = !previous || previous.commit !== commit || changedMods.length > 0 || removedMods.length > 0;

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
  `[sync] mods ${commit.slice(0, 8)}: ` +
    (changedMods.length || removedMods.length
      ? `changed mods: ${[...changedMods, ...removedMods].join(", ")}`
      : "no mod changes"),
);
