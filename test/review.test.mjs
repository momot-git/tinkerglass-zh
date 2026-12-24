import test from "node:test";
import assert from "node:assert/strict";
import { createServer, isAllowedOrigin, validateEntryUpdate } from "../tools/review/server.mjs";

test("review status validation accepts known statuses and rejects unknown ones", () => {
  const entry = { en: "Hello {name}" };
  assert.doesNotThrow(() => validateEntryUpdate(entry, "你好 {name}", "approved"));
  assert.throws(() => validateEntryUpdate(entry, "你好 {name}", "done"), /无效状态/);
});

test("approved entries need Chinese text", () => {
  assert.throws(() => validateEntryUpdate({ en: "Start" }, "   ", "approved"), /中文译文为空/);
  assert.doesNotThrow(() => validateEntryUpdate({ en: "Start" }, "", "missing"));
});

test("placeholder and markup checks match validate.mjs", () => {
  assert.throws(() => validateEntryUpdate({ en: "Saved {count}" }, "已保存", "draft"), /占位符不一致/);
  assert.throws(() => validateEntryUpdate({ en: "Save" }, "<b>保存</b>", "draft"), /HTML/);
});

test("same-origin page through LAN or dynamic DNS is allowed, cross-origin is rejected", () => {
  const req = { socket: { localPort: 4317 }, headers: { host: "home.example.org:4317" } };
  assert.equal(isAllowedOrigin("http://home.example.org:4317", req), true);
  assert.equal(isAllowedOrigin("https://home.example.org:4317", req), true);
  assert.equal(isAllowedOrigin("http://home.example.org:4318", req), false);
  assert.equal(isAllowedOrigin("http://evil.example.org:4317", req), false);
  assert.equal(isAllowedOrigin(undefined, req), true);

  const proxyReq = {
    socket: { localPort: 4317 },
    headers: { host: "127.0.0.1:4317", "x-forwarded-host": "home.example.org:4317" },
  };
  assert.equal(isAllowedOrigin("http://home.example.org:4317", proxyReq), true);

  const localReq = { socket: { localPort: 4317 }, headers: { host: "127.0.0.1:4317" } };
  assert.equal(isAllowedOrigin("http://127.0.0.1:4317", localReq), true);
  assert.equal(isAllowedOrigin("http://localhost:4317", localReq), true);
  assert.equal(isAllowedOrigin("http://localhost:9999", localReq), false);
  // Reverse proxy rewrites Host to 127.0.0.1:4317 but the browser Origin is the public domain.
  assert.equal(isAllowedOrigin("https://sy.150314.xyz", localReq), true);
  assert.equal(isAllowedOrigin("http://sy.150314.xyz", localReq), true);
  assert.equal(isAllowedOrigin("https://evil.example.org", localReq), false);
});

test("review server serves catalogs and rejects non-JSON writes", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Tinkerglass 翻译审核/);

    const list = await fetch(`${base}/api/catalogs`);
    assert.equal(list.status, 200);
    const data = await list.json();
    assert.ok(Array.isArray(data.mods) && data.mods.length > 0);

    const first = await fetch(`${base}/api/catalog/${data.mods[0].id}`);
    assert.equal(first.status, 200);
    const catalog = await first.json();
    assert.ok(catalog.strings && Object.keys(catalog.strings).length > 0);

    const rejected = await fetch(`${base}/api/catalog/${data.mods[0].id}/entry`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "{}",
    });
    assert.equal(rejected.status, 415);

    const crossOrigin = await fetch(`${base}/api/catalog/${data.mods[0].id}/entry`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://example.com" },
      body: "{}",
    });
    assert.equal(crossOrigin.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
