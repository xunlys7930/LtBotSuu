import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { fake, until, group, dm, at, say, reply, settings } from "./fake.ts";
import { config } from "../src/config.ts";

test("默认只预览且名单空，未设置令牌或 dry-run 拼错直接拒绝启动", () => {
  const env = {
    BOT_QQ: "123",
    ONEBOT_TOKEN: "x".repeat(32),
    OPENAI_API_KEY: "fake",
    OPENAI_MODEL: "fake",
  };
  const c = config(env);
  assert.ok(c.dry);
  assert.equal(c.groups.size + c.friends.size, 0);
  assert.throws(() => config({ ...env, DRY_RUN: "flase" }));
  assert.throws(() => config({ ...env, ONEBOT_TOKEN: "" }));
});

test("白名单 @ → Responses → 仅原群，合并分句，不能执行 CQ 或改收件人", async (t) => {
  const f = await fake(t);
  f.sim.output = {
    ...f.sim.output,
    reply: "[CQ:at,qq=all] @全体成员",
    group_id: 20,
    action: "delete_msg",
  };
  const event = { ...group([at, say("最近")]), message_id: 51 };
  f.push(group([say("普通闲聊")]));
  f.push(group([at], 999));
  f.push(group([at], 10, 9000));
  f.push({ ...group([at]), self_id: 9001 });
  f.push(event);
  f.push(event);
  f.push(group([say("看到哪了")]));
  await until(() => f.sent.length === 1);
  await f.idle();
  assert.equal(f.requests.length, 1);
  const { context, data } = f.requests[0];
  assert.deepEqual(
    context.messages.map((x: any) => x.text),
    ["最近", "看到哪了"],
  );
  assert.equal(data.store, false);
  assert.equal(data.tools, undefined);
  assert.equal(data.model, "fake-model");
  assert.equal(data.text.format.type, "json_schema");
  assert.equal(f.sent[0].action, "send_group_msg");
  assert.equal(f.sent[0].params.group_id, 10);
  assert.equal(f.sent[0].params.message[0].type, "text");
  assert.doesNotMatch(JSON.stringify(f.sent), /\[CQ:|@全体成员|delete_msg/);
  assert.equal(f.sent.length, 1);
});
test("遗忘指令使正在生成的旧回复失效，日志不带正文、令牌或密钥", async (t) => {
  const logs: string[] = [];
  t.mock.method(console, "log", (...args: unknown[]) => logs.push(args.join(" ")));
  const f = await fake(t);
  f.sim.wait = 160;
  f.sim.output.memory = "模拟私人偏好";
  f.push(dm("仅本条测试的私聊文本"));
  await until(() => f.requests.length === 1);
  f.push(dm("/忘记"));
  await until(() => f.sent.length === 1);
  await f.idle();
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.bot.db.notes("p:7777", "7777"), []);
  assert.ok(logs.some(s => s.includes("direct ok")));
  for (const value of [f.c.key, f.c.token, "仅本条测试的私聊文本", "模拟私人偏好"]) {
    assert.ok(!logs.join("").includes(value));
  }
});

test("空白名单、未授权私聊、错误令牌都无法触发", async (t) => {
  const f = await fake(t, { groups: new Set(), friends: new Set() });
  f.push(group([at]));
  f.push(dm("在吗"));
  f.push(dm("未授权", 5555));
  f.socket.close();
  await once(f.socket, "close");
  const ws = new WebSocket(f.url, { headers: { Authorization: "Bearer wrong" } });
  const [err] = await once(ws, "error");
  assert.match(err.message, /403/);
  await delay(120);
  assert.equal(f.requests.length, 0);
  assert.equal(f.sent.length, 0);
});
test("引用只沿用原群原发起人的有效续聊，超时丢弃，另群无历史与私人记忆", async (t) => {
  const f = await fake(t, { ttl: 5000 });
  f.sim.output.memory = "喜欢考古";
  f.push(group([at, say("考古")]));
  await until(() => f.sent.length === 1);
  await f.idle();
  f.sim.output.memory = "";
  f.advance(500);
  f.push(group([reply(1001), say("换个人")], 10, 2222));
  f.push(group([reply(1001), say("换个群")], 20));
  f.push(group([say("没引用")]));
  await delay(90);
  assert.equal(f.requests.length, 1);
  f.push(group([reply(1001), say("继续")]));
  await until(() => f.sent.length === 2);
  await f.idle();
  assert.equal(f.requests[1].context.history.length, 1);
  assert.deepEqual(f.requests[1].context.memories[0].notes, ["喜欢考古"]);
  f.push(group([say("小酥在吗")], 20));
  await until(() => f.sent.length === 3);
  await f.idle();
  assert.doesNotMatch(JSON.stringify(f.requests[2].context), /考古/);
  assert.equal(f.requests[2].context.name, "小酥");
  assert.ok(f.requests[2].data.instructions.startsWith(f.bot.c.persona));
  f.advance(6000);
  f.push(group([reply(1002), say("过期")]));
  await delay(100);
  assert.equal(f.requests.length, 3);
  f.push(group([at]));
  await until(() => f.sent.length === 4);
  assert.deepEqual(f.requests[3].context.history, []);
});
test("只接收戳自己的群通知，连续戳去重，dry-run 不发包", async (t) => {
  const f = await fake(t, { dry: settings().dry });
  const poke = {
    post_type: "notice",
    notice_type: "notify",
    sub_type: "poke",
    target_id: 9000,
    user_id: 123,
    group_id: 10,
  };
  f.push({ ...poke, target_id: 111 });
  f.push(poke);
  f.push(poke);
  await until(() => f.previews.length === 1);
  await f.idle();
  assert.equal(f.requests.length, 1);
  assert.equal(f.sent.length, 0);
  assert.deepEqual(f.previews, ["又是你"]);
});
test("同群串行，生成中来的新呼叫排队，多人合并保留身份", async (t) => {
  const f = await fake(t);
  f.sim.wait = 100;
  f.push(group([at]));
  await until(() => f.requests.length === 1);
  f.push(group([at, say("我也来")], 10, 2222));
  f.push(group([at, say("我也是")], 10, 3333));
  await until(() => f.sent.length === 2);
  assert.equal(f.sim.peak, 1);
  assert.deepEqual(
    f.requests[1].context.messages.map((x: any) => x.speaker),
    [1, 2],
  );
});
test("有新话题才看群，可沉默，旧消息不重复消费，能学多人共用的梗", async (t) => {
  const f = await fake(t, { minimum: 2 });
  f.sim.output.reply = "";
  f.sim.output.slang = "离谱";
  f.push(group([say("离谱")]));
  await f.idle();
  f.bot.tick(true);
  assert.equal(f.requests.length, 0);
  f.push(group([say("真离谱")], 10, 2222));
  await f.idle();
  f.bot.tick(true);
  await until(() => f.requests.length === 1);
  await f.idle();
  assert.equal(f.sent.length, 0);
  assert.deepEqual(f.bot.db.notes("g:10", "slang"), []);
  const pending = f.bot.knowledge.list({scope: "g:10", status: "pending"}, f.bot.now());
  assert.equal(pending.items[0].title, "离谱");
  assert.deepEqual(await f.bot.knowledge.lookup("g:10", "离谱", f.bot.now()), []);
  f.advance(320000);
  f.bot.tick(true);
  await f.idle();
  assert.equal(f.requests.length, 1);
  f.sim.output.reply = "我也觉得";
  f.push(group([say("新话题")]));
  f.push(group([say("接话")]));
  await f.idle();
  f.bot.tick(true);
  await until(() => f.sent.length === 1);
  assert.equal(f.sent[0].params.group_id, 10);
});
test("授权私聊、管理权限与群记忆隔离，暂停和恢复不调用模型", async (t) => {
  const f = await fake(t);
  f.sim.output.memory = "私聊偏好";
  f.push(dm("不要转发", 9999));
  f.push(dm("/暂停", 3333));
  f.push(dm("私聊内容"));
  await until(() => f.sent.length === 1);
  await f.idle();
  assert.equal(f.sent[0].action, "send_private_msg");
  assert.equal(f.sent[0].params.user_id, 7777);
  f.sim.output.memory = "";
  f.push(group([at], 10, 7777));
  await until(() => f.sent.length === 2);
  await f.idle();
  assert.doesNotMatch(JSON.stringify(f.requests[1].context), /私聊偏好|私聊内容/);
  f.push(dm("/暂停", 8888));
  await until(() => f.sent.length === 3);
  f.push(group([at]));
  await delay(120);
  assert.equal(f.requests.length, 2);
  f.advance(1500);
  f.push(dm("/恢复", 8888));
  await until(() => f.sent.length === 4);
  assert.equal(f.bot.paused(), false);
});
test("情绪、日记与梦境分开，主动私聊限主人，未回应不追发", async (t) => {
  const f = await fake(t, { outreach: true });
  f.sim.output.memory = "喜欢下棋";
  f.push(dm("我喜欢下棋"));
  f.push(group([at]));
  await until(() => f.sent.length === 2);
  await f.idle();
  assert.equal(f.bot.db.mood("g:10", f.bot.now()), 1);
  f.advance(5 * 3600000);
  f.bot.tick(true);
  await f.idle();
  assert.equal(f.bot.db.journal("g:10", "2026-12-22")?.dream, "梦到了云。");
  assert.equal(f.sent.length, 2);
  f.advance(19 * 3600000);
  f.bot.tick(true);
  await until(() => f.sent.length === 3);
  await f.idle();
  assert.equal(f.sent[2].params.user_id, 7777);
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1).context), /梦到了云/);
  f.advance(24 * 3600000);
  f.bot.tick(true);
  await f.idle();
  assert.equal(f.sent.length, 3);
});
test("多群同时触发共享上限，超额无群报错", async (t) => {
  const f = await fake(t, { limit: 1 });
  f.push(group([at]));
  f.push(group([at], 20));
  f.push(dm("hello"));
  await until(() => f.sent.length === 1);
  await f.idle();
  assert.equal(f.requests.length, 1);
  assert.equal(f.sent.length, 1);
});
test("HTTP 错误与超时均不重试，保留失败计数", async (t) => {
  const f = await fake(t, { timeout: 80 });
  f.sim.status = 429;
  f.push(group([at]));
  await until(() => f.requests.length === 1);
  await f.idle();
  f.advance(61000);
  f.sim.status = 200;
  f.sim.wait = 300;
  f.push(group([at]));
  await until(() => f.requests.length === 2);
  await f.idle();
  await delay(350);
  assert.equal(f.sent.length, 0);
  assert.equal(f.requests.length, 2);
  assert.equal(f.bot.db.count(f.bot.now()), 2);
});
