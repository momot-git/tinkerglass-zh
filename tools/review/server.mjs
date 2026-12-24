#!/usr/bin/env node
// Local review UI for mod translation catalogs. Binds to 127.0.0.1 by default and
// writes directly into mods/<id>/zh-CN.json so changes can be reviewed with git diff.
// Set REVIEW_HOST=0.0.0.0 (or pass --host) to allow access from a phone/LAN.
import http from "node:http";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ROOT,
  listAdapterMods,
  placeholders,
  readJson,
  samePlaceholders,
} from "../../scripts/lib/common.mjs";

const REVIEW_STATUSES = new Set(["approved", "draft", "needs-review", "missing"]);
const DEFAULT_PORT = 4317;
// The review page is also served through a reverse proxy at this public host.
const DEFAULT_ALLOWED_ORIGIN_HOSTS = ["sy.150314.xyz"];
const MAX_BODY = 1024 * 1024;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const INDEX_FILE = path.join(HERE, "index.html");

class ReviewError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function catalogFile(id) {
  return path.join(ROOT, "mods", id, "zh-CN.json");
}

function knownMods() {
  return new Set(listAdapterMods());
}

function assertMod(id) {
  if (!knownMods().has(id)) throw new ReviewError(`未知模组：${id}`, 404);
}

export function validateEntryUpdate(entry, zh, status) {
  if (!REVIEW_STATUSES.has(status)) {
    throw new ReviewError(`无效状态：${JSON.stringify(status)}`);
  }
  if (typeof zh !== "string") throw new ReviewError("中文译文必须是字符串");
  if (status === "approved" && !zh.trim()) {
    throw new ReviewError("中文译文为空，不能标记为已通过");
  }
  if (!samePlaceholders(entry.en, zh)) {
    const en = placeholders(entry.en).join(" ") || "（无）";
    const translated = placeholders(zh).join(" ") || "（无）";
    throw new ReviewError(`占位符不一致（英文：${en}；中文：${translated}）`);
  }
  if (/<\/?[a-z][^>]*>/i.test(zh) && !/<\/?[a-z][^>]*>/i.test(entry.en)) {
    throw new ReviewError("中文译文不能新增 HTML 标签");
  }
}

function readCatalog(id) {
  assertMod(id);
  const catalog = readJson(catalogFile(id), null);
  if (!catalog || typeof catalog !== "object" || !catalog.strings) {
    throw new ReviewError(`模组 ${id} 的翻译目录无效`, 500);
  }
  return catalog;
}

function saveCatalog(id, catalog) {
  const file = catalogFile(id);
  const text = `${JSON.stringify(catalog, null, 2)}\n`;
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  } catch {
    // Windows can refuse to rename over an open file; a direct write still succeeds.
    writeFileSync(file, text);
  }
}

function statsOf(strings) {
  const stats = { total: 0, approved: 0, draft: 0, needsReview: 0, missing: 0 };
  for (const value of Object.values(strings)) {
    stats.total++;
    if (value.status === "approved") stats.approved++;
    else if (value.status === "draft") stats.draft++;
    else if (value.status === "needs-review") stats.needsReview++;
    else stats.missing++;
  }
  return stats;
}

function addStats(target, stats) {
  for (const key of Object.keys(target)) target[key] += stats[key];
  return target;
}

function listCatalogs() {
  const totals = { total: 0, approved: 0, draft: 0, needsReview: 0, missing: 0 };
  const mods = listAdapterMods().map((id) => {
    const catalog = readCatalog(id);
    const stats = statsOf(catalog.strings);
    addStats(totals, stats);
    return { id, stats };
  });
  return { mods, totals };
}

export function updateEntry(id, key, zh, status) {
  assertMod(id);
  if (typeof key !== "string" || !key) throw new ReviewError("缺少条目的 key");
  const catalog = readCatalog(id);
  const entry = catalog.strings[key];
  if (!entry) throw new ReviewError(`找不到条目：${key}`, 404);
  validateEntryUpdate(entry, zh, status);
  entry.zh = zh;
  entry.status = status;
  saveCatalog(id, catalog);
  return { id, key, entry, stats: statsOf(catalog.strings) };
}

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new ReviewError("请求体过大", 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function isLoopbackHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]" || hostname === "::1";
}

// Same-origin requests from the review page are allowed even when the page is
// opened through a LAN address or dynamic DNS; the Origin must match the Host
// the browser used (or be explicitly listed in REVIEW_ALLOWED_ORIGINS).
export function isAllowedOrigin(origin, req) {
  if (!origin) return true;
  const allowed = (process.env.REVIEW_ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (allowed.includes(origin)) return true;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (DEFAULT_ALLOWED_ORIGIN_HOSTS.includes(parsed.hostname.toLowerCase())) return true;
  const localPort = req.socket.localPort;
  const originPort = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  if (isLoopbackHost(parsed.hostname) && originPort === String(localPort)) return true;
  const hosts = [req.headers.host, ...(req.headers["x-forwarded-host"] || "").split(",")]
    .map((value) => String(value || "").trim().toLowerCase())
    .filter(Boolean);
  return hosts.includes(parsed.host.toLowerCase());
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = url.pathname;

      if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        const html = readFileSync(INDEX_FILE);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Length": html.length,
        });
        res.end(html);
        return;
      }

      if (req.method === "GET" && pathname === "/api/catalogs") {
        json(res, 200, listCatalogs());
        return;
      }

      const catalogMatch = pathname.match(/^\/api\/catalog\/([^/]+)$/);
      if (req.method === "GET" && catalogMatch) {
        const id = decodeURIComponent(catalogMatch[1]);
        json(res, 200, readCatalog(id));
        return;
      }

      const entryMatch = pathname.match(/^\/api\/catalog\/([^/]+)\/entry$/);
      if (req.method === "POST" && entryMatch) {
        const contentType = (req.headers["content-type"] || "").split(";")[0].trim();
        if (contentType !== "application/json") {
          throw new ReviewError("Content-Type 必须是 application/json", 415);
        }
        if (!isAllowedOrigin(req.headers.origin, req)) {
          throw new ReviewError("只接受来自本审核页面的请求", 403);
        }
        const id = decodeURIComponent(entryMatch[1]);
        const body = JSON.parse(await readBody(req) || "{}");
        const result = updateEntry(id, body.key, body.zh, body.status);
        json(res, 200, result);
        return;
      }

      throw new ReviewError("未找到", 404);
    } catch (error) {
      const status = error instanceof ReviewError ? error.status : 400;
      const message = error instanceof SyntaxError ? "请求 JSON 格式错误" : error.message;
      if ((req.url || "").startsWith("/api/")) json(res, status, { error: message });
      else {
        res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(message);
      }
    }
  });
}

function parsePort(argv) {
  const index = argv.indexOf("--port");
  const raw = index >= 0 ? argv[index + 1] : process.env.REVIEW_PORT || String(DEFAULT_PORT);
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`无效端口：${raw}`);
    process.exit(2);
  }
  return port;
}

function parseHost(argv) {
  const index = argv.indexOf("--host");
  return (index >= 0 ? argv[index + 1] : process.env.REVIEW_HOST) || "127.0.0.1";
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = parsePort(process.argv);
  const host = parseHost(process.argv);
  const server = createServer();
  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(`端口 ${port} 已被占用，可以用 REVIEW_PORT=其他端口 或 --port 其他端口 重试`);
    } else {
      console.error(error.message);
    }
    process.exit(1);
  });
  server.listen(port, host, () => {
    const localHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
    console.log(`翻译审核工具已启动：http://${localHost}:${port}`);
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
      console.log(`监听地址：${host}:${port}（局域网/公网设备可用本机 IP 或动态域名访问）`);
      console.log("注意：任何能访问该地址的人都能修改译文，公网使用建议加防火墙限制。");
    }
    console.log("浏览器打开上面的地址即可审核；按 Ctrl+C 停止。");
  });
}
