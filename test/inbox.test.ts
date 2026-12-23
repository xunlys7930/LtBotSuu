import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { fake, group, say, at, dm, until, temp } from "./fake.ts";
import { stickers, editSticker } from "../src/media.ts";

test("按昵称、字面关键词及本地日期查找，翻页保持同一批结果，上下文不跨群", async (t) => {
  const f = await fake(t);
  const { inbox } = f.bot;
  const day = new Date(2026, 11, 18).getTime();
  const row = (id: number, time: number, body: string) => ({
    ...group([say(body)]),
    sender: { nickname: "团子" },
    self_id: 9000,
    message_id: id,
    time,
  });
  inbox.importMessages("g:10", [
    row(1, day - 1, "前一天"),
    ...Array.from({ length: 82 }, (_, i) => row(i + 2, day + i, "OP 第" + i + "条")),
    row(84, day + 86400000 - 1, "100%_ [a+b]"),
    row(85, day + 86400000, "次日"),
  ]);
  inbox.importMessages("g:20", [{ ...row(1, day + 21, "OP 别群"), group_id: 20 }]);
  const filter = { term: "op", start: "2026-12-18", end: "2026-12-18" };
  const page = inbox.page("g:10", undefined, filter);
  assert.equal(page.total, 82);
  assert.equal(page.lines.length, 80);
  assert.equal(page.more, true);
  inbox.importMessages("g:10", [row(86, day, "OP 新补入")]);
  const stable = { ...filter, snapshot: page.snapshot };
  const next = inbox.page("g:10", page.lines[0].id, stable);
  assert.equal(next.lines.length, 2);
  assert.equal(next.total, 82);
  assert.equal(inbox.page("g:10", undefined, filter).total, 83);
  assert.equal(inbox.page("g:10", undefined, { ...filter, term: "团子" }).total, 84);
  assert.equal(inbox.page("g:10", undefined, { term: "%_ [a+b]" }).total, 1);
  assert.equal(inbox.page("g:10", undefined, { term: "' OR 1=1 --" }).total, 0);
  assert.throws(() => inbox.page("g:10", undefined, { start: "2026-02-30" }));
  assert.throws(() => inbox.page("g:10", undefined, { ...filter, end: "2026-12-17" }));
  const id = page.lines[20].id;
  const ctx = inbox.context("g:10", id);
  assert.equal(ctx.lines.length, 11);
  assert.equal(ctx.lines[5].id, id);
  assert.ok(ctx.lines.every((x) => x.scope === "g:10"));
  assert.throws(() => inbox.context("g:20", id));
  assert.equal(f.requests.length, 0);
  assert.equal(f.sent.length, 0);
});

test("QQ 补取进度使用本批最早消息，忽略孤立旧记录，同秒重叠页不会往回跳", async (t) => {
  const f = await fake(t);
  const { inbox } = f.bot;
  const row = (id: number) => ({
    ...group([say("历史")]),
    message_id: id,
    real_seq: id,
    self_id: 9000,
    time: f.bot.now() - 1000,
  });
  inbox.importMessages("g:10", [{ ...row(1), time: f.bot.now() - 86400000 }]);
  inbox.importMessages("g:10", [row(90), row(88), row(89)]);
  const first = inbox.syncCursor("g:10");
  assert.equal(first?.remote, "88");
  const again = inbox.importMessages("g:10", [row(90), row(89), row(88)], first);
  assert.equal(again.advanced, false);
  const older = inbox.importMessages("g:10", [row(88), row(87), { ...row(5), group_id: 20 }], first);
  assert.equal(older.added, 1);
  assert.equal(inbox.syncCursor("g:10")?.remote, "87");
  assert.equal(inbox.syncCursor("g:20"), undefined);
  inbox.clear("g:10");
  assert.equal(inbox.syncCursor("g:10"), undefined);
});

test("接管取消在途回复，群聊私聊分别收发，结束接管只回应新消息", async (t) => {
  const f = await fake(t);
  const { inbox } = f.bot;
  f.sim.wait = 180;
  f.push(group([at, say("稍等")]));
  await until(() => f.requests.length === 1);
  f.bot.takeover("g:10", true);
  f.bot.takeover("p:3333", true);
  f.push(group([at, say("手动处理")]));
  f.push({ ...dm("私聊内容", 3333), sender: { nickname: "小熊" } });
  f.push(group([at, say("另一个群")], 20));
  await f.idle();
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].params.group_id, 20);
  assert.equal(f.requests.length, 2);
  assert.equal(inbox.read("g:20").lines.at(-1)?.from, "bot");
  assert.deepEqual(
    inbox.read("g:10").lines.map((x) => x.from),
    ["member", "member"],
  );
  assert.equal(inbox.read("p:3333").lines[0].name, "小熊");
  assert.equal(inbox.read("p:3333").lines[0].text, "私聊内容");
  await inbox.post("g:10", { text: "手动群聊" });
  await inbox.post("p:3333", { text: "手动私聊" });
  assert.equal(f.sent[1].params.group_id, 10);
  assert.equal(f.sent[2].action, "send_private_msg");
  assert.equal(f.sent[2].params.user_id, 3333);
  assert.equal(f.requests.length, 2);
  assert.equal(inbox.read("g:10").lines.at(-1)?.from, "me");
  f.bot.takeover("g:10", false);
  f.advance(1000);
  f.push(group([at, say("新消息")]));
  await until(() => f.sent.length === 4);
  assert.doesNotMatch(JSON.stringify(f.requests[2].context), /手动|私聊内容|稍等/);
  assert.equal(inbox.read("p:3333").lines.length, 2);
});

test("会话按权限过滤，超时仅清空图片缓存，保留文字和图片占位", async (t) => {
  const f = await fake(t);
  const { inbox } = f.bot;
  f.bot.takeover("g:10", true);
  f.push(group([say("越界")], 789));
  f.push(dm("不在白名单内", 999));
  f.push(group([say("自己")], 10, 9000));
  f.push({ ...group([say("唯一")]), message_id: 887 });
  f.push({ ...group([say("唯一")]), message_id: 887 });
  await f.idle();
  assert.equal(inbox.read("g:10").lines.length, 1);
  const dir = temp(t);
  const bytes = await sharp({ create: { width: 32, height: 32, channels: 3, background: "pink" } })
    .png()
    .toBuffer();
  await editSticker(dir, "挥手", bytes.toString("base64"));
  f.bot.art = stickers(dir);
  await inbox.post("g:10", { sticker: "挥手" });
  await inbox.post("g:10", { text: "配图", image: bytes.toString("base64") });
  const { lines } = inbox.read("g:10");
  assert.equal(lines.length, 3);
  assert.ok((await inbox.picture("g:10", lines[1].id))?.startsWith("data:image/png"));
  assert.ok((await inbox.picture("g:10", lines[2].id))?.startsWith("data:image/jpeg"));
  assert.equal(await inbox.picture("g:20", lines[1].id), undefined);
  assert.equal(f.sent[1].params.message[1].type, "image");
  assert.equal(f.requests.length, 0);
  f.advance(1800001);
  assert.equal(inbox.read("g:10").lines.length, 3);
  assert.equal(inbox.read("g:10").lines[2].text, "配图 [图片]");
  assert.equal(await inbox.picture("g:10", lines[1].id), undefined);
  f.push(group([say("变更前")]));
  await f.idle();
  assert.equal(inbox.read("g:10").lines.length, 4);
  f.bot.update({ ...f.c, groups: new Set(["20"]) });
  assert.equal(inbox.read("g:10").lines.length, 0);
  assert.equal(inbox.manual("g:10"), false);
  assert.throws(() => f.bot.takeover("g:10", true));
});
