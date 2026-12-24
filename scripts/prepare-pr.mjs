#!/usr/bin/env node
// Build a reviewable summary from the reports. With --create-pr (used by GitHub Actions) commit
// the changed state/catalogs on a sync branch and open or update a pull request in this repo.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { REPORTS_DIR, ROOT, readJson, writeJson } from "./lib/common.mjs";

const createPr = process.argv.includes("--create-pr");
const sync = readJson(path.join(REPORTS_DIR, "sync.json"), {});
const extract = readJson(path.join(REPORTS_DIR, "extract.json"), {});
const validation = readJson(path.join(REPORTS_DIR, "validation.json"), { mods: {} });
const translate = readJson(path.join(REPORTS_DIR, "translate.json"), {});

function sh(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd ?? ROOT,
    encoding: "utf8",
    env: { ...process.env, ...(opts.env ?? {}) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed: ${(res.stderr || res.stdout).trim()}`);
  }
  return (res.stdout || "").trim();
}

const lines = [];
lines.push(`## 上游同步 ${sync.commit ? sync.commit.slice(0, 8) : ""}`);
lines.push("");
lines.push(`- 上游仓库：\`${sync.repo ?? ""}\` (${sync.branch ?? "main"})`);
lines.push(`- 本次提交：\`${sync.commit ?? "?"}\``);
if (sync.previousCommit) lines.push(`- 上次提交：\`${sync.previousCommit}\``);
lines.push(`- 变化 Mod：${(sync.changedMods ?? []).join(", ") || "无"}`);
if ((sync.removedMods ?? []).length) lines.push(`- 上游移除：${sync.removedMods.join(", ")}`);
lines.push("");
lines.push("### 字符串与翻译状态");
lines.push("");
lines.push("| Mod | 总数 | 已批准 | 草稿 | 需复核 | 缺失 | 新增 | 英文变更 | 移除 |");
lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|");
for (const [id, s] of Object.entries(extract)) {
  lines.push(
    `| ${id} | ${s.total} | ${s.approved} | ${s.draft} | ${s.needsReview} | ${s.missing} | ` +
      `${s.added} | ${s.englishChanged} | ${s.removed.length} |`,
  );
}
lines.push("");
if ((validation.warnings ?? []).length) {
  lines.push("### 待处理");
  lines.push("");
  for (const w of validation.warnings) lines.push(`- ${w}`);
  lines.push("");
}
if ((validation.errors ?? []).length) {
  lines.push("### 校验错误");
  lines.push("");
  for (const e of validation.errors) lines.push(`- ${e}`);
  lines.push("");
}
if (Object.values(translate).some((v) => v.translated || v.invalid || v.failed)) {
  lines.push("### AI 草稿");
  lines.push("");
  for (const [id, t] of Object.entries(translate)) {
    if (!t.missingBefore) continue;
    lines.push(
      `- ${id}: drafted ${t.translated}/${t.missingBefore}` +
        (t.invalid ? `，无效 ${t.invalid}` : "") +
        (t.failed ? `，失败批次 ${t.failed}` : ""),
    );
  }
  lines.push("");
}
lines.push("### 审核提示");
lines.push("");
lines.push("- 草稿（`draft`）和英文变更后的复核项（`needs-review`）不要直接当作已批准。");
lines.push("- 检查 `{placeholder}`、printf 占位符、命令名、协议名和配置取值是否原样保留。");
lines.push("- 批准一项时把 `zh-CN.json` 里的 `status` 改为 `approved` 并运行 `node scripts/validate.mjs`。");
lines.push("");
lines.push("> 这是翻译资源同步 PR，不包含应用代码修改；CI 不会执行上游代码。");
lines.push("");

const review = lines.join("\n");
const reviewFile = path.join(REPORTS_DIR, "review.md");
writeFileSync(reviewFile, `${review}\n`);

function changedFiles() {
  const out = spawnSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
  if (out.status !== 0) throw new Error("git status failed");
  return out.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
}

const changes = changedFiles();
writeJson(path.join(REPORTS_DIR, "prepare-pr.json"), { createPr, changes });
if (!changes.length) {
  console.log("[prepare-pr] no changes");
  process.exit(0);
}

if (!createPr) {
  console.log(`[prepare-pr] ${changes.length} changed path(s); review written to reports/review.md`);
  process.exit(0);
}

if (!process.env.GITHUB_ACTIONS) {
  console.log("[prepare-pr] --create-pr is intended for GitHub Actions; written review only");
  process.exit(0);
}

const base = process.env.PR_BASE || "main";
const shortSha = (sync.commit ?? "unknown").slice(0, 8);
const branch = `sync/upstream-${shortSha}`;
const title = `sync: upstream ${shortSha} (translation catalogs)`;

const identityName = process.env.GIT_AUTHOR_NAME || "github-actions[bot]";
const identityEmail = process.env.GIT_AUTHOR_EMAIL || "41898282+github-actions[bot]@users.noreply.github.com";
sh("git", ["config", "user.name", identityName]);
sh("git", ["config", "user.email", identityEmail]);
sh("git", ["checkout", "-B", branch]);
sh("git", ["add", "state", "mods"]);
sh("git", ["commit", "-m", `sync: upstream ${shortSha} translation catalogs`]);
sh("git", ["push", "--force-with-lease", "origin", branch]);

const existing = sh("gh", ["pr", "list", "--head", branch, "--state", "open", "--json", "number", "--jq", ".[0].number"]);
if (existing) {
  sh("gh", ["pr", "edit", existing, "--title", title, "--body-file", reviewFile]);
  sh("gh", ["pr", "comment", existing, "--body", `上游已更新到 \`${shortSha}\`，本 PR 已刷新。`]);
  console.log(`[prepare-pr] updated PR #${existing}`);
} else {
  const url = sh("gh", [
    "pr",
    "create",
    "--base",
    base,
    "--head",
    branch,
    "--title",
    title,
    "--body-file",
    reviewFile,
  ]);
  console.log(`[prepare-pr] opened ${url}`);
}
