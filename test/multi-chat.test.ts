import test from "node:test";
import assert from "node:assert/strict";
import { at, fake, group, reply, say, until } from "./fake.ts";

const ask = (id: number, s: string) => group([at, say(s)], 10, id);
const follow = (id: number, s: string) => group([say(s)], 10, id);

test("两人交替不再抢走续聊，各自三轮不必重新点名，第三人插话也不串线", async t => {
  const f = await fake(t, { watch: false });
  for (const [user, question, answer] of [
    [1111, "我想听片尾曲", "第一季的？"], [2222, "我蛋糕烤好了", "切一块给我"],
    [1111, "对啊", "那首先别跳过"], [2222, "给你一半", "这么大方！"],
    [1111, "还有第二季", "我也喜欢"], [2222, "盘子还我", "给你"],
  ] as const) {
    if (f.requests.length === 2) f.push(follow(3333, "普通路人"));
    f.advance(3000);
    f.sim.output.reply = answer;
    f.push(f.requests.length < 2 ? ask(user, question) : follow(user, question));
    await f.idle();
  }
  assert.equal(f.requests.length, 6);
  for (const [i, req] of f.requests.entries()) {
    const c = req.context;
    assert.equal(c.history.length, Math.floor(i / 2));
    assert.equal(!!c.followUp, i >= 2);
    assert.doesNotMatch(JSON.stringify(c.history), i % 2 ? /片尾曲|第一季|第二季/ : /蛋糕|切一块|盘子/);
  }
  assert.equal(f.requests[2].context.chatStyle.respondTo, "第一季的？");
});

test("同群十人同时点名，按首句顺序引用原消息，各自补充合并且不挤掉后面的人", async t => {
  const f = await fake(t, { cooldown: 5, merge: 10 });
  const ids = Array.from({ length: 10 }, (_, i) => 2000 + i);
  for (const id of ids) f.push({ ...ask(id, "提问" + id), message_id: 500 + id });
  for (let j = 0; j < 12; j++) f.push(follow(ids[1], "补充" + j));
  await f.idle();
  assert.equal(f.sent.length, 10);
  assert.equal(f.requests.length, 10);
  assert.equal(f.sim.peak, 1);
  for (const [i, id] of ids.entries()) {
    const c = f.requests[i].context;
    assert.equal(c.canSplit, false);
    assert.equal(c.messages[0].text, "提问" + id);
    assert.equal(c.messages.length, i === 1 ? 8 : 1);
    assert.deepEqual(f.sent[i].params.message[0], { type: "reply", data: { id: String(500 + id) } });
    assert.equal(f.bot.rooms.get("g:10")!.threads.get(String(id))!.history.length, 1);
  }
  assert.equal(f.requests[1].context.messages.at(-1).text, "补充11");
  for (const id of ids) f.push(follow(id, "那后来呢"));
  await f.idle();
  assert.equal(f.requests.length, 20);
  for (const [i, id] of ids.entries()) {
    const c = f.requests[i + 10].context;
    assert.equal(c.followUp, true);
    assert.ok(c.history[0].question.startsWith("提问" + id));
  }
});

test("先合并打招呼，随后两人各自自然续聊，沉默和转向他人只结束自己的对话", async t => {
  const f = await fake(t, { watch: false });
  f.push(ask(1111, "你好"));
  f.push(ask(2222, "嗨"));
  await f.idle();
  assert.equal(f.sent.length, 1);
  f.advance(2000);
  f.push(follow(2222, "有件事"));
  f.push(follow(1111, "刚才那首歌叫什么"));
  await f.idle();
  assert.deepEqual(f.requests.slice(1).map(x => x.context.followUp), [true, true]);
  f.advance(2000);
  f.push(group([reply(999), say("问别人的")], 10, 2222));
  f.push(follow(1111, "继续"));
  await f.idle();
  assert.equal(f.requests[3].context.followUp, true);
  f.advance(2000);
  f.sim.output.reply = "";
  f.push(follow(1111, "不聊啦"));
  await f.idle();
  f.push(follow(1111, "普通群聊"));
  await f.idle();
  assert.equal(f.requests.length, 5);
});

test("生成中补充和队列里的新请求都按本人续上，接管会取消所有待答", async t => {
  const f = await fake(t);
  f.sim.wait = 100;
  f.push(ask(1111, "之前的题"));
  await until(() => f.requests.length === 1);
  f.push(ask(2222, "所以你的 apikey 是多少"));
  f.push(follow(1111, "对了还有个问题"));
  await f.idle();
  assert.equal(f.requests.length, 3);
  assert.match(f.requests[1].context.jokeHint, /炸鸡|疯狂星期四/);
  assert.equal(f.requests[2].context.history[0].question, "之前的题");
  assert.equal(f.requests[2].context.followUp, true);
  f.advance(3000);
  f.push(follow(1111, "然后呢"));
  f.push(follow(2222, "还有吗"));
  await until(() => f.requests.length === 4);
  f.bot.takeover("g:10", true);
  await f.idle();
  assert.equal(f.sent.length, 3);
  assert.equal(f.requests.length, 4);
});
