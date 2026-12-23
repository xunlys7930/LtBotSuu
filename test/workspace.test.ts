import { test } from "node:test";
import assert from "node:assert/strict";

// 浏览器模块的会话选择逻辑不依赖 DOM。使用独立的内存存储，避免访问真实浏览器数据。
const { openSession, memberMatches, mergeNames } = await import(new URL("../web/workspace.js", import.meta.url).href);
function settings(latestGroup = "102") {
  return {
    groups: [{ id: "101", enabled: true }, { id: "102", enabled: true }, { id: "103", enabled: false }],
    fields: { BOT_QQ: "6001", PRIVATE_QQS: "801,802" },
    status: { dry: false },
    latestGroup,
  };
}

test("群选择随浏览器恢复，分开账号和模式，私聊或无效群不覆盖上一个群", async t => {
  const values = new Map<string,string>();
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const s = await openSession(settings());
  assert.equal(s.scope, "g:102");
  assert.ok(s.select("g:101"));
  assert.ok(s.select("p:801"));
  assert.equal(s.id, "101");
  for (const invalid of ["p:900", "g:103", "g:801", "unknown:101", ""])
    assert.equal(s.select(invalid), false);
  assert.equal(s.scope, "p:801");
  s.drafts.set("p:801", { text: "私聊草稿" });
  s.drafts.set("g:101", { text: "群草稿" });
  const restored = await openSession(settings());
  assert.equal(restored.scope, "g:101");
  assert.equal(restored.drafts.size, 0);
  assert.equal(values.size, 1);
  assert.match([...values.values()][0], /^[a-f0-9]{24}$/);
  const other = settings();
  other.fields.BOT_QQ = "7002";
  const swapped = await openSession(other, s, "101");
  assert.equal(swapped.scope, "g:102");
  assert.equal(swapped.drafts.size, 0);
  const preview = settings();
  preview.status.dry = true;
  assert.equal((await openSession(preview, s, "101")).scope, "g:102");
  const disabled = settings("101");
  disabled.groups[0].enabled = false;
  const next = await openSession(disabled, s, "101");
  assert.equal(next.scope, "g:102");
  assert.deepEqual([...next.drafts.keys()], ["p:801"]);
  disabled.groups[1].enabled = false;
  assert.equal((await openSession(disabled)).scope, "p:801");
  disabled.fields.PRIVATE_QQS = "";
  assert.equal((await openSession(disabled)).scope, "");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, get() { throw Error("浏览器已禁用存储"); },
  });
  const memory = await openSession(settings());
  assert.ok(memory.select("g:101"));
  assert.equal((await openSession(settings(), memory)).id, "101");
});

test("群名片、原昵称、本人指定的称呼都可搜索，同名账号不合并，名单不生成关系", () => {
  const local = [{ id: "71", name: "阿桃", display: "小桃子", card: "昨天的名片", known: true }];
  const [a,b] = mergeNames(local, [
    { id: "71", nickname: "Mint", card: "今天的名片" },
    { id: "72", nickname: "Mint", card: "今天的名片" },
  ]);
  for (const term of ["小桃", "阿 桃", "昨天", "今天", "MINT", "７１"])
    assert.ok(memberMatches(a, term), term);
  assert.equal(memberMatches(b, "阿桃"), false);
  assert.equal(a.known, true);
  assert.equal(b.known, undefined);
  assert.equal(local[0].card, "昨天的名片");
});
