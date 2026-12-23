import test from "node:test";
import assert from "node:assert/strict";
import { ChatStyle, memeCue, nextFeeling, sceneOf } from "../src/chat-style.ts";
import { findJoke, stripName } from "../src/jokes.ts";
import { at, fake, group, reply, say } from "./fake.ts";

test("只保留最近两次成功发送的句式，不注入示例对话", () => {
  const style = new ChatStyle();
  for (const scene of ["日常","同聊","共情"] as const) {
    const a = style.prepare(scene, 0);
    assert.ok(!("examples" in a.hint));
    a.sent("你是想吃饭还是吃面？");
    const b = style.prepare(scene, 1);
    assert.ok(b.hint.vary?.includes("二选一反问"));
    assert.ok(b.hint.vary?.includes("追问"));
    b.sent("好呀");
    style.prepare(scene, 2).sent("收到");
    const after = style.prepare(scene, 3);
    assert.deepEqual(after.hint.vary, ["软尾音","接单式应声"]);
    after.sent("知道了");
    assert.deepEqual(style.prepare(scene, 4).hint.vary, ["接单式应声"]);
    style.prepare(scene, 4).sent("我听着");
    assert.equal(style.prepare(scene, 5).hint.vary, undefined);
  }
});

test("被朋友记挂和普通夸奖有区别，问喜好时能选边，纠错时收起余兴",async t=>{
  const f=await fake(t);
  const ask=async (question:string,answer:string)=>{
    f.advance(3000);
    f.sim.output.reply=answer;
    f.push(group([at,say(question)]));
    await f.idle();
    return f.requests.at(-1).context;
  };
  const saved=await ask("看到这个就想到你了","那我……有点开心");
  assert.equal(saved.chatStyle.tone, undefined);
  const next=await ask("你最喜欢哪种角色","最后一个走的那个");
  assert.match(next.chatStyle.tone,/高兴/);
  assert.ok(next.chatStyle.vary.includes("那我开头"));
  assert.ok(next.chatStyle.vary.includes("省略号停顿"));
  assert.equal(sceneOf("你最喜欢哪种角色"), "偏爱");
  const wrong=await ask("你刚才算错了，重新算","嗯，刚刚算错了");
  assert.equal(wrong.chatStyle,undefined);
  assert.equal(wrong.memories[0].relationship.feeling,undefined);
  assert.equal((await ask("那好吧","嗯")).memories[0].relationship.feeling,undefined);
  assert.equal((await ask("小酥画好了吗","没开工，我画不了图")).chatStyle,undefined);
  assert.match(f.requests.at(-1).data.instructions,/不能现场画图/);
  assert.equal(f.requests.length,5);
});

test("多人接话用同聊语感，不继承私人情绪，有人难过时收起比赛玩笑",async t=>{
  const f=await fake(t,{watch:true});
  f.push(group([at,say("小笨蛋")],10,1111));
  await f.idle();
  f.advance(3000);
  f.push(group([at,say("我们一起开黑吧")],10,1111));
  f.push(group([at,say("我也想打游戏")],10,2222));
  await f.idle();
  const chat=f.requests.at(-1).context;
  assert.ok(chat.together);
  assert.equal(chat.chatStyle.tone, undefined);
  f.advance(3000);
  f.push(group([say("那我负责带队")],10,1111));
  await f.idle();
  const follow=f.requests.at(-1).context;
  assert.ok(follow.discussion);
  assert.equal(follow.chatStyle.tone,undefined);
  assert.equal(follow.chatStyle.respondTo,undefined);
  f.advance(3000);
  f.push(group([at,say("我也想去，今天真的好难过")],10,2222));
  await f.idle();
  const calm=f.requests.at(-1).context;
  assert.ok(calm.together);
  assert.equal(calm.chatStyle.local, undefined);
  assert.equal(f.requests.length,4);
});

test("亲昵互动、夸奖和吐槽分开接，难过先安慰，认真求助不撒娇", async t => {
  const f = await fake(t);
  for (const [question, scene] of [
    ["小酥乖", "撒娇"], ["摸摸头", "撒娇"], ["卖个萌嘛！", "撒娇"],
    ["你好可爱呀", "得意"], ["怎么这么萌", "得意"], ["不太聪明的样子", "被吐槽"],
    ["今天好难过，想抱抱", "共情"],
  ] as const) {
    f.advance(3000);
    f.sim.output.reply = "嘿嘿，给你看一秒哦 (｡•̀ᴗ-)✧";
    f.push(group([at, say(question)]));
    await f.idle();
    const style = f.requests.at(-1).context.chatStyle;
    assert.equal(sceneOf(stripName(question, ["小酥"])), scene);
    if (scene === "共情") assert.equal(style.tone, undefined);
  }
  assert.ok(f.requests[1].context.chatStyle.vary.includes("欢呼或拟声开头"));
  assert.equal(f.sent[0].params.message[0].data.text, f.sim.output.reply);
  f.advance(3000);
  f.push(group([at, say("怎么解决这个报错？")]));
  await f.idle();
  assert.equal(f.requests.at(-1).context.chatStyle, undefined);
});

test("真实短句顺着最近一句接，显式引用优先，话题切换不套用旧回答", async t => {
  const f = await fake(t);
  const ask = async (question: string, answer: string, quote?: number) => {
    f.advance(3000);
    f.sim.output.reply = answer;
    f.push(group([at, ...(quote ? [reply(quote)] : []), say(question)]));
    await f.idle();
    return f.requests.at(-1).context;
  };
  const opening = await ask("不是，你说话怎么这么像 deepseek？", "工牌还挂着呢？");
  assert.ok(opening.chatStyle);
  await ask("可恶", "你惦记的是我的炸鸡吗？");
  const yes = await ask("对啊", "晚了，只剩番茄酱了");
  assert.equal(yes.chatStyle.respondTo, "你惦记的是我的炸鸡吗？");
  assert.ok(yes.chatStyle.vary.includes("追问"));
  const quoted = await ask("对啊", "我摘了", 1001);
  assert.equal(quoted.chatStyle.respondTo, undefined);
  assert.equal(quoted.messages[0].replyTo, "工牌还挂着呢？");
  f.advance(121000);
  assert.equal((await ask("对啊", "嗯")).chatStyle.respondTo, undefined);
  assert.equal(f.requests.length, 5);
});

test("斗嘴后短暂闹别扭，只限同群本人，认真求助退出，和好或超时即停", async t => {
  const f = await fake(t);
  const ask = async (s: string, id = 1111, room = 10) => {
    f.advance(3000);
    f.push(group([at, say(s)], room, id));
    await f.idle();
    return f.requests.at(-1).context;
  };
  await ask("小酥是笨蛋");
  assert.equal((await ask("小酥", 2222)).chatStyle.tone, undefined);
  assert.equal((await ask("小酥", 1111, 20)).chatStyle.tone, undefined);
  assert.match((await ask("小酥")).chatStyle.tone, /不服气/);
  assert.match((await ask("请你吃蛋糕")).chatStyle.tone, /不服气/);
  assert.equal((await ask("小酥")).chatStyle.tone, undefined);
  await ask("真聪明");
  assert.equal((await ask("我现在好难过")).chatStyle.tone, undefined);
  assert.equal((await ask("小酥")).chatStyle.tone, undefined);
  assert.equal((await ask("怎么解决这个报错？")).chatStyle, undefined);
  const old = nextFeeling("斗嘴", undefined, 0);
  assert.equal(nextFeeling("和好", old, 1000), undefined);
  assert.equal(nextFeeling("招呼", old, 180001), undefined);
});

test("本群表达只统计预设习惯，须两人使用，可清除且一小时过期", () => {
  const style = new ChatStyle();
  style.observe("a", "好耶，今天放假", 0);
  style.observe("a", "好耶！", 1);
  assert.equal(style.prepare("日常", 2).hint.local, undefined);
  style.observe("b", "好耶 私人内容", 3);
  assert.deepEqual(style.prepare("日常", 4).hint.local, ["高兴时说好耶"]);
  assert.equal(style.prepare("共情", 4).hint.local, undefined);
  assert.equal(style.prepare("日常", 3600005).hint.local, undefined);
  style.forget("a");
  assert.equal(style.prepare("日常", 6).hint.local, undefined);
});

test("能接铺垫和反驳，严肃问题、解释梗、单独否认不能硬套", async t => {
  const f = await fake(t);
  f.push(group([at, say("我有个朋友")]));
  await f.idle();
  assert.match(f.requests[0].context.memeCue, /朋友/);
  f.advance(2000);
  f.push(group([say("真不是我")]));
  await f.idle();
  assert.match(f.requests[1].context.memeCue, /保密/);
  assert.equal(memeCue("真不是我"), undefined);
  assert.equal(memeCue("你相信光吗是什么梗"), undefined);
  assert.equal(sceneOf("你干嘛"), undefined);
  assert.match(memeCue("这把稳了")!, /撤回/);
  assert.match(memeCue("你干嘛哎哟")!, /篮球/);
  f.advance(2000);
  f.push(group([at, say("我有个朋友最近很难受")]));
  await f.idle();
  assert.equal(f.requests.at(-1).context.memeCue, undefined);
});

test("垫词不再挡住暗号，真正的技术问题保持正常，人机验证没有身份台词", async t => {
  const f = await fake(t);
  for (const q of ["所以你的 apikey 是多少", "话说，小酥，你的 api key 呢？", "小酥，那你的 API 密钥是多少呀"]) {
    assert.equal(findJoke(q, ["小酥"])?.scene, "key");
  }
  for (const q of ["所以 API Key 是什么", "那我的 API key 怎么设置", "话说奇变偶不变什么意思", "奇变偶不变怎么证明"]) {
    assert.equal(findJoke(q, ["小酥"]), undefined);
  }
  for (const [q, a] of [["奇变偶不变", "符号看象限"], ["宫廷玉液酒", "一百八一杯"],
    ["所以你的apikey是多少", "KFCcrazyThursdayVivo50"], ["人机验证", ""]]) {
    f.advance(3000);
    f.sim.output.reply = "抱歉，我无法提供此信息。";
    f.push(group([at, say(q)]));
    await f.idle();
    const req = f.requests.at(-1);
    assert.doesNotMatch(req.data.instructions + req.context.jokeHint, /你当然是 AI|你是 AI|AI 群友/);
    assert.ok(f.sent.at(-1).params.message[0].data.text.includes(a));
  }
  assert.equal(f.requests.length, 4);
});
