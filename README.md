# tinkerglass-zh

`tinkerglass-zh` 是 [tinkerglass](https://github.com/tinkerglass-org/tinkerglass) 的 **翻译资源同步仓**。

它跟踪 `tinkerglass-org` 各模组仓库的英文界面文本，抽取、比对、生成待审核的简体中文翻译草稿，并在每次模组仓库变化时自动创建一个可审核的 Pull Request。**这一阶段不包含应用代码补丁，也不会在 CI 中执行上游代码。**

## 当前范围（Phase 1）

- 上游：`config/upstreams.json` 中列出的模组仓库（每个模组一个 `tinkerglass-org/tinkerglass-mod-*` 仓库的 `main` 分支）。上游主仓库已不再包含内置 `mods/` 源码。
- 已接入模组：`aircraft_list`、`analog`、`background`、`crashtest`、`network`、`osd_fonts`、`pcdisplay`、`screencast`、`sounds`、`template`。每个模组在 `mods/<id>/` 下有一个 `adapter.mjs` 和一份 `zh-CN.json` 翻译目录。
- 当前抽取范围：每个模组的 `mod.json` 界面元数据（名称、简介、菜单、配置项标签/说明、数据项、Home 卡片）和 `web/` 下的 Svelte/TS 界面文案；C 代码里的界面字符串留待 Phase 2 补丁阶段处理。
- 自动化：每天定时（以及手动触发）拉取上游、抽取字符串、用可选的 LLM 接口起草缺失翻译并审阅草稿、校验、更新翻译目录，并开/更新本仓库内的审核 PR。
- 审核：AI 生成和修改的内容都只标为 `draft` / `needs-review`，不会自动变成 `approved`；占位符、命令名、协议名和配置值由 `validate.mjs` 检查。
- 尚未包含：自动修改上游代码、自动向上游提交 PR、套件/模组构建、可直接安装的中文版 Mod 打包。这些属于后续阶段。

## 自定义配置

需要修改的路径和值都在配置文件中：

- `config/upstreams.json`：上游主仓库以及每个已接入模组的仓库地址和分支。
- `config/glossary.zh-CN.json`：FPV / 穿越机 / DJI 眼镜术语表，提供给 AI 翻译、AI 审稿和人工审核参考。
- `config/review-guide.zh-CN.md`：AI 审稿指南，说明目标读者（FPV 飞手）、社区常用说法、不能翻译的技术标识和保守审稿原则。
- `memory/zh-CN.json`：已有译文的翻译记忆；新抽取的字符串如果在这里有完全一致的英文，会自动填为 `approved`。
- `mods/<id>/adapter.mjs`：该模组的字符串抽取规则（只读取文件，不执行上游代码）。
- `mods/<id>/zh-CN.json`：该模组的翻译目录，是审核和后续 PR 的核心文件。

## 翻译目录格式

```jsonc
{
  "schema": 1,
  "mod": "screencast",
  "locale": "zh-CN",
  "source": { "path": "mods/screencast", "tree": "<模组仓库的提交哈希>" },
  "strings": {
    "mod.json:name": {
      "en": "Screen Cast",
      "zh": "屏幕投屏",
      "status": "approved",
      "source": "mods/screencast/mod.json",
      "kind": "json"
    }
  }
}
```

`status` 取值：

- `approved`：人工已审核，可用于后续生成。
- `draft`：AI 草稿，需要人工审核。
- `needs-review`：上游英文文本变了，旧译文需要复核或重译。
- `missing`：还没有译文。

审核时可以直接编辑 `zh-CN.json`：把译文改好，把 `status` 改成 `approved`，然后运行 `node scripts/validate.mjs`。也可以使用下面的本地审核工具，边看英文边点“通过”。

## 本地审核工具

仓库自带一个本地运行的网页版审核工具，不需要额外依赖或 API key。默认只监听 `127.0.0.1`，点“通过并下一条”会直接把 `mods/<id>/zh-CN.json` 里的 `zh` 和 `status` 写回磁盘。

```sh
cd ~/tinkerglass-zh
node tools/review/server.mjs      # 或 npm run review-ui
# 浏览器打开 http://127.0.0.1:4317
```

功能：

- 按模组、状态（待审核/草稿/需复查/缺失/已通过）和关键词筛选；
- 显示英文原文和中文译文，可直接修改中文；
- 自动检查占位符、空译文和新增 HTML 标签，不合法时禁止通过；
- “通过并下一条”把状态改为 `approved` 并保存，“保存修改”保留当前状态（`missing` 填了译文会转为 `draft`），“改回待审核”把已通过条目改回 `draft`；
- 快捷键：`Ctrl+Enter` 通过，`Ctrl+S` 保存。

如果浏览器在 Windows 上、工具跑在 Ubuntu 虚拟机里，可以用 SSH 端口转发：

```sh
# Windows PowerShell / 终端，登录后不要关闭
ssh -L 4317:127.0.0.1:4317 momot@192.168.31.6
# 在登录后的虚拟机终端里
cd ~/tinkerglass-zh && node tools/review/server.mjs
```

然后在本机浏览器打开 `http://127.0.0.1:4317`。改完所有条目后，在终端执行 `git diff` 检查改动，再 `git add -A && git commit && git push`；`node scripts/validate.mjs` 应只剩 `draft` 警告（如果还有未审核条目）。端口被占用时可以 `REVIEW_PORT=4318 node tools/review/server.mjs`。

### 手机 / 局域网访问

手机通过局域网 IP 或动态域名访问时，让工具监听所有网卡：

```sh
REVIEW_HOST=0.0.0.0 node tools/review/server.mjs
# 或 node tools/review/server.mjs --host 0.0.0.0
```

然后用 `http://<虚拟机IP或动态域名>:4317` 打开。服务只接受页面自身来源（`Origin` 与请求 `Host` 一致）的写入请求；反向代理改写了 Host 时，默认额外允许 `https://sy.150314.xyz`，其他域名可以用 `REVIEW_ALLOWED_ORIGINS=http://your.domain:port`（多个用逗号分隔）显式允许。注意：任何能访问该端口的人都能改译文，公网使用请用防火墙限制来源。

## 本地运行

环境要求：Node.js 24+ 和 git。

```sh
node scripts/sync.mjs        # 拉取各模组仓库并记录变化
node scripts/extract.mjs     # 抽取字符串，合并到 mods/*/zh-CN.json
node scripts/translate.mjs   # 可选：为 missing 生成 AI 草稿
node scripts/review-ai.mjs   # 可选：按 FPV 术语表审阅 draft，修正中文但不改状态
node scripts/validate.mjs    # 默认允许 draft/missing；--strict 要求全部 approved
node scripts/prepare-pr.mjs  # 生成 reports/review.md；带 --create-pr 供 CI 使用
npm test
```

`translate.mjs` 和 `review-ai.mjs` 在未配置 API key 时都是安全的 no-op，不会报错。支持的环境变量：

- `TRANSLATE_API_KEY`（或 `OPENAI_API_KEY`）：OpenAI 兼容接口密钥；当前默认使用 DeepSeek。
- `TRANSLATE_API_URL`：默认 `https://api.deepseek.com/chat/completions`（可用 Repository variable 覆盖）。
- `TRANSLATE_MODEL`：默认 `deepseek-chat`（可用 Repository variable 覆盖）。
- `AI_REVIEW_API_KEY` / `AI_REVIEW_API_URL` / `AI_REVIEW_MODEL`：AI 审稿可单独配置；未设置时沿用上面的 `TRANSLATE_*` 变量。

`review-ai.mjs` 会读取 `config/review-guide.zh-CN.md` 和 `config/glossary.zh-CN.json`，只处理 `draft` 和 `needs-review` 条目：只修改有明显问题的中文译文，保留原有状态（不会自动 `approved`），并把每处修改及原因写入 `reports/ai-review.json` 和 `reports/ai-review.md`。可用 `--mod=<id>` 只审一个模组，`--batch=<n>` 调整批量，`--dry-run` 只生成报告不写回文件。

## GitHub Actions 设置

`.github/workflows/sync.yml` 会在 `schedule` 和 `workflow_dispatch` 时运行。首次使用前：

1. 在仓库的 **Settings → Actions → General → Workflow permissions** 中选择 **Read and write permissions**，并勾选 **Allow GitHub Actions to create and approve pull requests**（创建工作流 PR 需要）。
2. 如要启用 AI 草稿，在 **Settings → Secrets and variables → Actions** 添加 Repository secret `TRANSLATE_API_KEY`（当前默认走 DeepSeek）；需要自定义接口时再添加 Repository variables `TRANSLATE_API_URL` 和 `TRANSLATE_MODEL`。
3. 在 Actions 页面手动运行一次 **Sync upstream translation catalogs** 验证。

工作流行为：

- 模组仓库没有变化：什么都不提交，直接成功结束。
- 有新字符串或变化：更新 `state/upstream.json` 和 `mods/*/zh-CN.json`，用术语表起草缺失翻译并让 AI 按 FPV 指南审阅草稿（修改仍保持 `draft`），生成 `reports/review.md`，在 `sync/upstream-<sha>` 分支提交并创建/更新 PR。
- `reports/` 和 `.cache/` 已被 git 忽略，不会进入提交。

## 安全边界

- 当前阶段只读取各模组仓库内的文本和 JSON 文件，不运行上游脚本、测试或构建。
- 上游代码构建验证、向上游提 PR 等后续功能应拆到单独 job，且不在持有 `TRANSLATE_API_KEY` 的 job 中执行不受信任代码。
- 上游仓库是公开的；本仓库只包含翻译资源和抽取脚本，不包含上游源码副本。

## Phase 2 计划

1. 生成可审核的补丁：`mod.json`、Svelte 模板文本、`aria-label`、动态错误消息等。
2. 在隔离的构建 job 中运行上游格式检查、构建和测试（不接触翻译密钥）。
3. 人工触发后向上游创建单个模组的 i18n PR。
4. 维护自家可直接安装的中文版 Mod（与翻译资源共用同一份 catalog）。

## 许可

AGPL-3.0-or-later，与 tinkerglass 保持一致。
