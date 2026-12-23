import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { openNapCat } from "../src/napcat-web.ts";

const settings = { host: "127.0.0.1", port: 6099, token: "fake+ /?=&#测试" };
function config(t: TestContext, data = {}) {
  const root = mkdtempSync(join(tmpdir(), "napcat-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "webui.json");
  writeFileSync(file, JSON.stringify({ ...settings, ...data }));
  return async () => file;
}

test("浏览器启动参数没有 Token，只允许一次本机导航到 NapCat 登录页", async (t) => {
  let entry = "";
  await openNapCat(config(t), async (url) => { entry = url; });
  assert.match(entry, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]{36}$/);
  const request = (url: string, headers = {}) => fetch(url, { redirect: "manual", headers });
  assert.equal((await request(entry + "-bad")).status, 403);
  assert.equal((await request(entry, { Origin: "https://example.org" })).status, 403);
  const res = await request(entry);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  const login = new URL(res.headers.get("location")!);
  assert.equal(login.origin + login.pathname, "http://127.0.0.1:6099/webui/web_login");
  assert.equal(login.searchParams.get("token"), settings.token);
  await assert.rejects(request(entry));
});

test("过期的一次性入口关闭监听", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let entry = "";
  await openNapCat(config(t), async (url) => { entry = url; });
  t.mock.timers.tick(15001);
  t.mock.timers.reset();
  await assert.rejects(fetch(entry, { redirect: "manual" }));
});

test("端口归属检查失败、非本地配置、空令牌或禁用 WebUI 均不打开浏览器", async (t) => {
  let launched = false;
  for (const check of [
    async () => { throw Error("fake-sensitive-detail"); },
    config(t, { host: "0.0.0.0" }), config(t, { port: 9000 }),
    config(t, { token: "" }), config(t, { disableWebUI: true }),
  ]) {
    await assert.rejects(openNapCat(check, async () => { launched = true; }), /^Error: 请检查 NapCat .*正确。$/);
  }
  assert.equal(launched, false);
});
