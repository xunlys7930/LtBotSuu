import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { startupConfig } from "../src/config.ts";

test("项目密钥优先，缺省回退环境变量，误填 Key ID 在调用前报错", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qq-env-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = pathToFileURL(join(dir, ".env"));
  const env = {
    BOT_QQ: "123",
    ONEBOT_TOKEN: "x".repeat(32),
    OPENAI_API_KEY: "fake-global",
    OPENAI_MODEL: "fake",
    DRY_RUN: "true",
  };
  assert.equal(startupConfig(env, path).key, "fake-global");
  writeFileSync(path, "OPENAI_API_KEY=\n");
  assert.equal(startupConfig(env, path).key, "fake-global");
  writeFileSync(path, "OPENAI_API_KEY=fake-project\nDRY_RUN=false\n");
  const loaded = startupConfig(env, path);
  assert.equal(loaded.key, "fake-project");
  assert.equal(loaded.dry, true);
  assert.equal(env.OPENAI_API_KEY, "fake-global");
  writeFileSync(path, "OPENAI_API_KEY=key_example\n");
  assert.throws(() => startupConfig(env, path), /当前填的是 ID/);
});

test("首次人设为空，允许保存空白配置、修改和清空本地人物卡", async t => {
  const { settings } = await import("../src/settings.ts");
  const root = mkdtempSync(join(tmpdir(), "ltbotsuu-persona-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { BOT_QQ: "123", ONEBOT_TOKEN: "a".repeat(32), OPENAI_API_KEY: "fake", OPENAI_MODEL: "fake" };
  const first = settings(root, env);
  assert.equal(first.snapshot.persona, "");
  first.prepare(first.snapshot).commit();
  assert.equal(first.build().persona, first.snapshot.persona);
  const edit = first.prepare({ ...first.snapshot, persona: "新的本地设定" });
  edit.commit();
  assert.equal(settings(root, env).build().persona, "新的本地设定");
  const local = settings(root, env);
  local.prepare({ ...local.snapshot, persona: "" }).commit();
  assert.equal(settings(root, env).build().persona, first.snapshot.persona);
});
