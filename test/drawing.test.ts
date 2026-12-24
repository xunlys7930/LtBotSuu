import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { artLine, artworkQuestion, drawingPlan, drawingPrivacy, drawingSubject, imagePrompt, stickerRequest, wantsDrawing } from "../src/drawing.ts";
import { stickers } from "../src/media.ts";
import { groupRule, parseRules } from "../src/groups.ts";
import { Store } from "../src/store.ts";
import { at, dm, fake, group, reply, say, settings, temp, until } from "./fake.ts";

const plan = { draw: true, stickerCandidate: false, scene: "水彩，一只橘猫抱着冻梨，尾巴悄悄勾住第二个梨。", format: "sticker", opening: "想好尾巴要怎么画了",
  label: "猫猫护食", reply: "看尾巴，第二颗它也想要" };
const ask = (q: string, user = 1111, room = 10) => group([at, say(q)], room, user);
const save = (id: number, user = 7777, room = 10, label = "") =>
  group([reply(id), say("存成表情包" + (label ? " " + label : ""))], room, user);
const text = (f: Awaited<ReturnType<typeof fake>>) =>
  f.sent.at(-1)?.params.message.find((x: any) => x.type === "text")?.data.text ?? "";
const jpeg = async () => (await sharp({ create: { width: 90, height: 70, channels: 3, background: "#caf" } })
  .png().toBuffer()).toString("base64");
async function painter(t: TestContext, diary = false) {
  const f = await fake(t, { imageLimit: 10, diary });
  f.image.plan = plan;
  f.image.response = { data: [{ b64_json: await jpeg() }], usage: { input_tokens: 21, output_tokens: 200 } };
  return f;
}

test("明确约画、开放题材、媒材和排除项能识别，能力、进度、教程和否定不出图", () => {
  for (const q of ["帮我画一只猫", "给我画画吧", "你能帮我画个表情包吗", "画风景", "画个你自己",
    "用水彩画一张夕阳", "请用铅笔画一个女孩", "画画", "随手画点什么吧", "生图：桃花", "给我生成一张帆船图",
    "做一张表情包", "画只橘猫，不要画背景", "照着这张图画一下", "画一幅画，写上 Hello Meow!"])
    assert.ok(wantsDrawing(q), q);
  for (const q of ["你会画画吗", "你能不能画图", "你能画画吗", "会不会画猫", "画好了吗", "你画完了没",
    "你画的真好", "画画教程", "我也喜欢画画", "教我画张猫", "别画了", "给我画个猫，算了", "画只猫，别画了",
    "画风怎么样", "帮我生成一段话", "如果有人说画只猫呢", "她说让你画猫", "帮我写一段生图提示词"])
    assert.equal(wantsDrawing(q), false, q);
  assert.equal(artLine("@小酥，画个牌子写 Hello QQ!", ["小酥"]), "画个牌子写 Hello QQ!");
  assert.equal(stickerRequest("把刚才那张存为表情包"), "");
  assert.equal(stickerRequest("保存为表情包，叫 猫猫护食"), "猫猫护食");
  for (const q of ["你能保存为表情包吗", "不要存成表情包", "画个表情包", "做个表情包", "她说存成表情包"])
    assert.equal(stickerRequest(q), undefined);
  for (const bad of [{ draw: false }, { scene: "账号 1234567" }, { scene: "" }, { format: "giant" }])
    assert.equal(drawingPlan({ ...plan, ...bad }), undefined);
  assert.doesNotMatch(imagePrompt({ ...plan, format: "landscape" }), /方形近景/);
});

test("约画能区分指代旧画面、角色梦境和另起题材", () => {
  for (const q of ["尝试用水彩画出来", "试着把它画出来", "把刚才那个画出来", "那请画一下你刚才说的场景", "你能画出来吗？",
    "试试看画出来，做成表情包", "画出来给我看看"]) {
    assert.ok(wantsDrawing(q), q);
    assert.equal(drawingSubject(q), "recent", q);
  }
  for (const q of ["画一只新年小狗", "把草地上的帐篷画出来", "画一幅你的梦想", "画我的梦，书桌长出蘑菇", "把我昨晚做的梦画出来"])
    assert.equal(drawingSubject(q), undefined, q);
  for (const q of ["给大家描绘一下你做的梦", "尝试教我怎么画出来", "别把它画出来", "你刚才画完了吗"])
    assert.equal(wantsDrawing(q), false, q);
  assert.equal(drawingSubject("帮我把你昨夜的梦画出来"), "昨晚");
  assert.equal(drawingSubject("用彩铅画你前天晚上做的梦"), "前晚");
});

test("讲梦先回本群梦境，本人接着约画才出图，画稿不用聊天润色或日记正文", async t => {
  const f = await painter(t, true);
  const scene = "一只河狸在云朵上放风筝";
  f.bot.db.writeDiary("g:10", "2026-12-21", "日记里的纪念品", scene, f.c.bot);
  f.bot.db.writeDiary("g:20", "2026-12-21", "另一份记录", "山坡上的木屋", f.c.bot);
  f.sim.output.reply = "我梦见河狸跑到云彩上放风筝，尾巴都打结啦";
  f.push(ask("描绘一下你昨夜的梦吧")); await f.idle();
  assert.deepEqual(f.requests[0].context.dream, { night: "昨晚", content: scene });
  assert.equal(f.imageRequests.length, 0);
  f.advance(23000);
  f.push(group([say("尝试把它画出来吧")])); await f.idle();
  assert.deepEqual(f.requests.at(-1).context, { drawingRequest: "尝试把它画出来吧", drawingReference: scene });
  assert.equal(f.imageRequests.length, 1);
  assert.ok(f.sent.at(-1).params.message.some((p: any) => p.type === "image"));
  f.advance(5000);
  f.push(ask("把你昨晚的梦画出来", 2222)); await f.idle();
  assert.equal(f.requests.at(-1).context.drawingReference, scene);
  assert.equal(f.imageRequests.length, 2);
  assert.doesNotMatch(JSON.stringify(f.imageRequests), /日记里的纪念品|山坡上的木屋|尾巴都打结/);
  f.advance(5000);
  f.push(ask("用铅笔画一下你前晚的梦")); await f.idle();
  assert.match(text(f), /记不清/);
  assert.equal(f.imageRequests.length, 2);
});

test("只取同一人同一会话的上一幕，引用须匹配，跨人、跨群和过期不猜图", async t => {
  const f = await painter(t);
  f.sim.output.reply = "一条红围巾挂在路灯上";
  f.push(ask("讲一个冬天的小场景")); await f.idle();
  f.advance(5000);
  f.push(ask("把它画出来", 2222)); await f.idle();
  f.push(ask("把它画出来", 1111, 20)); await f.idle();
  assert.equal(f.imageRequests.length, 0);
  f.advance(5000);
  f.push(group([say("用水彩画出来")])); await f.idle();
  assert.deepEqual(f.requests.at(-1).context, { drawingRequest: "用水彩画出来", drawingReference: "一条红围巾挂在路灯上" });
  f.advance(5000);
  f.sim.output.reply = "海边堆了一座沙堡";
  f.push(ask("再讲一个夏天的场景")); await f.idle();
  f.advance(5000);
  f.push(group([at, reply(9999), say("把它画出来")])); await f.idle();
  assert.equal(f.imageRequests.length, 1);
  f.advance(5000);
  f.push(group([reply(1001), say("把它画出来")])); await f.idle();
  assert.equal(f.requests.at(-1).context.drawingReference, "一条红围巾挂在路灯上");
  assert.equal(f.imageRequests.length, 2);
  f.advance(5000);
  f.push(ask("换个场景")); await f.idle();
  f.advance(121000);
  f.push(ask("试着画出来")); await f.idle();
  assert.equal(f.imageRequests.length, 2);
  assert.match(text(f), /哪一幕/);
});

test("关闭日记时不能用群里的梦作画，敏感回复也不进绘图提示", async t => {
  const f = await painter(t);
  f.bot.db.writeDiary("g:10", "2026-12-21", "普通日记", "雨伞在天上飞", f.c.bot);
  f.push(ask("画一张你昨晚的梦")); await f.idle();
  assert.match(text(f), /记不清/);
  f.advance(5000);
  f.sim.output.reply = "画面里挂着门牌 123456";
  f.push(ask("说说那条街长什么样子")); await f.idle();
  f.advance(5000);
  f.push(ask("把它画出来")); await f.idle();
  assert.equal(f.requests.length, 1);
  assert.equal(f.imageRequests.length, 0);
});

test("同一密钥先优化再出图，隔离个人资料，按确认的 QQ 消息号收藏并立即复用", async t => {
  const f = await painter(t);
  f.bot.db.note("g:10", "1111", "我喜欢下棋", f.bot.now());
  f.push({ ...group([say("小酥，帮我画只抱冻梨的橘猫做表情包")]), sender: { card: "某人" }, message_id: 51 });
  await f.idle();
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.requests[0].context, { drawingRequest: "帮我画只抱冻梨的橘猫做表情包" });
  assert.equal(f.requests[0].data.store, false);
  assert.equal(f.requests[0].data.model, f.c.model);
  assert.ok(f.requests[0].data.text.format.schema.properties.draw);
  assert.equal(f.imageRequests.length, 1);
  const spec = f.imageRequests[0];
  assert.equal(spec.model, "gpt-image-2.6-sunburst");
  assert.equal(spec.n, 1);
  assert.equal(spec.size, "1024x1024");
  assert.match(spec.prompt, /手绘/);
  assert.match(spec.prompt, /短弧线/);
  assert.match(spec.prompt, /方形近景/);
  assert.ok(spec.prompt.includes(plan.scene));
  assert.doesNotMatch(JSON.stringify(spec), /某人|喜欢下棋|1111|fake-test|帮我|drawingRequest|group_id/);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].params.group_id, 10);
  const msg = f.sent[0].params.message;
  assert.deepEqual(msg[0], { type: "reply", data: { id: "51" } });
  assert.equal(msg[1].data.text, plan.reply);
  assert.match(msg[2].data.file, /^base64:\/\//);
  const bytes = Buffer.from(msg[2].data.file.slice(9), "base64");
  assert.equal((await sharp(bytes).metadata()).format, "jpeg");
  assert.ok(bytes.length <= 2097152);
  assert.equal(f.bot.db.count(f.bot.now()), 2);
  assert.equal(f.bot.db.imageCount(f.bot.now()), 1);
  assert.equal(f.bot.db.tokenUsage(f.c.bot, f.bot.now()).total, 331);
  const record = f.bot.db.usage.prepare("SELECT model,effort FROM token_usage WHERE kind='image'").get()!;
  assert.equal(record.model, f.c.imageModel);
  assert.equal(record.effort, "");
  assert.equal(f.bot.art.length, 0);
  const line = f.bot.inbox.read("g:10").lines.at(-1)!;
  assert.equal(line.image, true);
  assert.equal(f.bot.inbox.drawing("g:10", line.id)?.label, plan.label);
  assert.equal(f.bot.inbox.drawing("g:20", line.id), undefined);
  f.advance(1000); f.push(save(1001, 1111)); await f.idle();
  assert.match(text(f), /管理员/);
  assert.equal(f.bot.art.length, 0);
  f.advance(1000); f.push(save(1001, 8888, 10, "护食猫")); await f.idle();
  assert.match(text(f), /护食猫/);
  assert.deepEqual(readdirSync(f.bot.artDir), ["护食猫.jpeg"]);
  assert.equal(f.bot.art[0].label, "护食猫");
  assert.equal(f.bot.art[0].seg.data.file, msg[2].data.file);
  f.advance(1000); f.push(save(1001, 7777, 10, "重复")); await f.idle();
  assert.match(text(f), /已经存过/);
  assert.equal(f.bot.art.length, 1);
  assert.equal(f.requests.length, 1);
  f.advance(3000); f.sim.output.sticker = 1;
  f.push(ask("我的梨！", 2222)); await f.idle();
  assert.deepEqual(f.requests.at(-1).context.stickers, [[1, "护食猫"]]);
  assert.equal(f.sent.at(-1).params.message.at(-1).data.file, msg[2].data.file);
});

test("只把合适的成图加入共用表情库，自动收藏与原图、手动移出和重新收藏各自独立", async t => {
  const f = await painter(t);
  f.image.plan = { ...plan, stickerCandidate: true, format: "square" };
  f.image.review = { collect: true, label: "护食猫" };
  f.push(ask("画一只生怕冻梨被抢的橘猫")); await f.idle();
  const a = f.bot.inbox.drawing("g:10", "1001")!;
  assert.ok(a.file);
  assert.match(a.file, /^2026-12-22\/120000-猫猫护食-.*\.png$/);
  const original = readFileSync(join(f.dir, "drawings", a.file));
  assert.equal(original.toString("base64"), (f.image.response as any).data[0].b64_json);
  assert.equal(f.requests.length, 2);
  const review = f.requests[1];
  assert.deepEqual(review.context, { labels: [] });
  assert.equal(review.data.store, false);
  assert.equal(review.data.text.format.schema.properties.collect.type, "boolean");
  assert.doesNotMatch(JSON.stringify(review.context), /冻梨|1111|drawingRequest|history/);
  const thumb = review.data.input[0].content[1];
  assert.equal(thumb.detail, "low");
  assert.match(thumb.image_url, /^data:image\/jpeg;base64,/);
  assert.equal(f.imageRequests.length, 1);
  assert.equal(f.bot.db.count(f.bot.now()), 3);
  assert.equal(f.bot.db.imageCount(f.bot.now()), 1);
  assert.equal(f.sent.length, 1);
  assert.equal(a.saved, "护食猫");
  assert.equal(a.automatic, true);
  assert.equal(f.bot.art[0].label, "护食猫");
  assert.equal(f.bot.art[0].seg.data.file, f.sent[0].params.message.at(-1).data.file);
  f.advance(1000);
  f.push(ask("画个护梨的猫咪")); await f.idle();
  assert.equal(f.bot.art.length, 1);
  assert.equal(f.requests.length, 3);
  assert.equal(f.bot.inbox.album("g:10").items.length, 2);
  assert.equal(f.bot.inbox.album("g:20").items.length, 0);
  f.advance(1800001);
  assert.deepEqual(await f.bot.inbox.original("g:10", a.id), original);
  assert.equal(await f.bot.inbox.original("g:20", a.id), undefined);
  assert.ok((await f.bot.inbox.picture("g:10", a.id))?.startsWith("data:image/jpeg;base64,"));
  assert.equal(f.bot.inbox.drawing("g:10", "", "1111"), undefined);
  f.push(save(1001)); await f.idle();
  assert.match(text(f), /已经存过/);
  assert.equal(f.bot.art.length, 1);
  f.bot.forget("g:10", "1111");
  assert.equal(f.bot.inbox.drawing("g:10", a.id), undefined);
  assert.equal(f.bot.inbox.album("g:10").items.length, 0);
});

test("不合适的候选、无效标签和无意收藏的普通插画只进画册，不重复生图", async t => {
  const f = await painter(t);
  f.image.plan = { ...plan, stickerCandidate: true };
  f.push(ask("画一张猫猫表情包")); await f.idle();
  f.advance(1000);
  f.image.review = { collect: true, label: "../x" };
  f.push(ask("画只不高兴的猫")); await f.idle();
  f.advance(1000);
  f.image.plan = { ...plan, format: "landscape" };
  f.image.review = { collect: true, label: "好想吃" };
  f.push(ask("画一个果园全景")); await f.idle();
  assert.equal(f.bot.art.length, 0);
  assert.equal(f.requests.length, 5);
  assert.equal(f.imageRequests.length, 3);
  assert.equal(f.sent.length, 3);
  assert.equal(f.bot.inbox.album("g:10").items.length, 3);
  assert.equal(readdirSync(join(f.dir,"drawings","2026-12-22")).length, 3);
  f.bot.inbox.clear("g:10");
  assert.equal(f.bot.inbox.album("g:10").items.length, 0);
  assert.equal(f.bot.db.db.prepare("SELECT count(*) AS n FROM drawings").get()!.n, 0);
  assert.equal(readdirSync(join(f.dir,"drawings","2026-12-22")).length, 3);
});

test("私聊、拒绝收藏、关掉挑选或看图都不自动入库，拒绝留存不写原图", async t => {
  const f = await painter(t);
  f.image.plan = { ...plan, stickerCandidate: true };
  f.image.review = { collect: true, label: "委屈猫" };
  f.push(dm("画一只小橘猫")); await f.idle();
  f.advance(1000); f.push(ask("画只橘猫，别存成表情包")); await f.idle();
  for (const message of ["画只橘猫，不要保存", "画只橘猫，别记住"]) {
    f.advance(1000); f.push(ask(message)); await f.idle();
  }
  assert.equal(f.bot.inbox.album("p:7777").items.length, 1);
  assert.equal(f.bot.inbox.album("g:10").items.length, 1);
  assert.equal(readdirSync(join(f.dir,"drawings","2026-12-22")).length, 2);
  for (const patch of [{ autoStickers: false }, { autoStickers: true, vision: false }]) {
    f.bot.update({ ...f.c, ...patch });
    f.advance(1000); f.push(ask("画只委屈的猫")); await f.idle();
  }
  assert.equal(f.requests.length, 6);
  assert.equal(f.bot.inbox.album("g:10").items.length, 3);
  assert.equal(f.bot.art.length, 0);
});

test("不要留原图和不要加表情是不同要求，普通的构图排除项不影响归档", () => {
  for (const q of ["画个猫猫，别保存", "画个小狗，不存图", "不要把这张画存下来", "不要自动保存原图"])
    assert.deepEqual(drawingPrivacy(q), { archive: false, share: false }, q);
  for (const q of ["画个猫猫，别存成表情包", "不要收进表情库", "不要保存为表情", "只供私用", "不收藏"])
    assert.deepEqual(drawingPrivacy(q), { archive: true, share: false }, q);
  assert.deepEqual(drawingPrivacy("画一只招手的猫，别加入多余文字"), { archive:true, share:true });
});

test("图库已满和额度仅够出图时跳过复核，不丢原图、不挤走原表情", async t => {
  const f = await painter(t);
  f.image.plan = { ...plan, stickerCandidate: true };
  f.image.review = { collect: true, label: "橘猫假笑" };
  f.bot.update({ ...f.c, limit: 2 });
  f.push(ask("画只橘猫假笑")); await f.idle();
  assert.equal(f.bot.db.count(f.bot.now()), 2);
  assert.equal(f.bot.art.length, 0);
  assert.equal(f.bot.inbox.album("g:10").items.length, 1);
  f.bot.update({ ...f.c, limit: 100 });
  const png = Buffer.from(await jpeg(), "base64");
  for (let i = 0; i < 32; i++) writeFileSync(join(f.bot.artDir,"原有" + i + ".png"), png);
  f.bot.art = stickers(f.bot.artDir);
  f.advance(2000);
  f.push(ask("画只微笑的猫")); await f.idle();
  assert.equal(f.requests.length, 2);
  assert.equal(f.bot.art.length, 32);
  assert.ok(f.bot.art.every(item => item.label.startsWith("原有")));
  assert.equal(f.bot.inbox.album("g:10").items.length, 2);
  assert.equal(f.sent.length, 2);
});

test("筛选途中暂停或关闭挑选，旧的判断不再写入表情库", async t => {
  const f = await painter(t);
  f.image.plan = { ...plan, stickerCandidate: true };
  f.image.review = { collect: true, label: "猫猫拒绝" };
  f.image.reviewWait = 300;
  f.push(ask("画一只拼命摇头的猫"));
  await until(() => f.requests.length === 2);
  f.bot.setPaused(true); f.bot.setPaused(false);
  await f.idle();
  f.advance(2000);
  f.push(ask("画一只捂眼的猫"));
  await until(() => f.requests.length === 4);
  f.bot.update({ ...f.c, autoStickers: false });
  await f.idle();
  assert.equal(f.bot.art.length, 0);
  assert.equal(f.bot.inbox.album("g:10").items.length, 2);
  assert.equal(f.sent.length, 2);
});

test("存档目录不可写仍发画，短期缓存仍能手动收藏", async t => {
  const f = await painter(t);
  writeFileSync(join(f.dir, "drawings"), "占用路径");
  f.push(ask("画颗梨")); await f.idle();
  assert.equal(f.sent.at(-1).params.message.at(-1).type, "image");
  assert.equal(f.bot.inbox.album("g:10").items.length, 0);
  const art = f.bot.inbox.drawing("g:10","1001")!;
  assert.equal(art.file, undefined);
  f.advance(1000); f.push(save(1001)); await f.idle();
  assert.equal(f.bot.art.length, 1);
});

test("候选复核慢时先发图，手动收藏优先，后台不会覆盖或再发消息", async t => {
  const f = await painter(t);
  f.image.plan = { ...plan, stickerCandidate: true };
  f.image.review = { collect: true, label: "嘟嘴猫" };
  f.image.reviewWait = 250;
  f.push(ask("画一只嘟嘴的小猫"));
  await until(() => f.requests.length === 2);
  assert.equal(f.sent.length, 1);
  assert.equal(f.bot.getRoom("g:10").painting, undefined);
  const id = f.bot.inbox.drawing("g:10", "1001")!.id;
  await f.bot.inbox.saveDrawing("g:10", id, "自己命名", () => true);
  await f.idle();
  assert.deepEqual(f.bot.art.map(x => x.label), ["自己命名"]);
  assert.equal(f.sent.length, 1);
  assert.equal(f.bot.inbox.drawing("g:10", id)?.automatic, false);
});

test("同轮参考图仅给提示词优化，引用的非手绘和未送达的结果都不能收藏", async t => {
  const f = await painter(t), real = fetch, src = "https://gchat.qpic.cn/fictional";
  f.image.plan = { ...plan, stickerCandidate: true };
  f.image.review = { collect: true, label: "橘猫撒娇" };
  const ref = await jpeg();
  t.mock.method(globalThis, "fetch", (url: URL | string, init: RequestInit) =>
    String(url) === src ? new Response(new Uint8Array(Buffer.from(ref, "base64"))) : real(url, init));
  f.push(group([at, say("照着这张图画一只猫"), { type: "image", data: { url: src } }], 10, 7777));
  await f.idle();
  assert.equal(f.requests[0].data.input[0].content[1].type, "input_image");
  assert.doesNotMatch(JSON.stringify(f.imageRequests[0]), /base64|qpic|fictional/);
  assert.equal(f.bot.inbox.drawing("g:10", "1"), undefined);
  f.advance(1000);
  f.push(group([say("存成表情包")], 10, 7777)); await f.idle();
  assert.equal(f.bot.art[0].label, plan.label);
  f.socket.removeAllListeners("message");
  f.socket.on("message", raw => f.socket.send(JSON.stringify({ status: "failed", retcode: 1,
    echo: JSON.parse(raw.toString()).echo, data: { message_id: 1003 } })));
  f.advance(1000); f.push(ask("画一只大熊", 2222)); await f.idle();
  assert.equal(f.imageRequests.length, 2);
  assert.equal(f.bot.inbox.drawing("g:10", "1003"), undefined);
  assert.equal(f.bot.inbox.drawing("g:10", "", "2222"), undefined);
  assert.equal(f.requests.length, 2);
  assert.equal(f.bot.inbox.album("g:10").items.length, 1);
  assert.equal(readdirSync(join(f.dir, "drawings", "2026-12-22")).length, 2);
});

test("能力追问后本人能直接约画，改口只取本人的内容，普通群聊不因同话题而合并出图", async t => {
  const f = await painter(t);
  f.push(ask("你会画画吗")); await f.idle();
  f.advance(2000); f.push(group([say("那画一个雪人")]));
  f.push(group([say("改成画两个吧")]));
  f.push(ask("雪人你喜欢吗", 2222));
  await f.idle();
  assert.equal(f.imageRequests.length, 1);
  const input = f.requests.find(x => x.context.drawingRequest)?.context;
  assert.deepEqual(input, { drawingRequest: "那画一个雪人，改成画两个吧" });
  assert.ok(f.requests.some(x => x.context.messages?.[0].text === "雪人你喜欢吗"));
});

test("禁用、预览、额度不足、群开关、暂停和未被叫到都不会触发生图", async t => {
  const f = await painter(t);
  f.push(group([say("帮我画只猫")]));
  await f.idle();
  assert.equal(f.requests.length, 0);
  const off = { ...groupRule("10"), drawing: false };
  for (const patch of [{ imageLimit: 0 }, { limit: 1 }, { rules: new Map([["10", off]]) }, { dry: true },
    { stop: f.bot.now() }]) {
    const original = { ...f.c };
    f.bot.update({ ...original, ...patch });
    f.advance(1000); f.push(ask("给我画个猫咪")); await f.idle();
    f.bot.update(original);
  }
  f.bot.setPaused(true);
  f.push(ask("帮我画只猫")); await f.idle();
  f.bot.setPaused(false);
  assert.equal(f.requests.length, 0);
  for (const q of ["你会画画吗", "你能不能画图", "你画完了吗", "帮我写生图提示词"]) {
    f.advance(1000); f.push(ask(q)); await f.idle();
    assert.equal(f.requests.at(-1).context.drawing.enabled, true);
    assert.equal(f.requests.at(-1).context.drawingRequest, undefined);
  }
  assert.equal(f.imageRequests.length, 0);
  assert.equal(f.bot.db.imageCount(f.bot.now()), 0);
  const legacy: any = { ...off }; delete legacy.drawing;
  assert.equal(parseRules(JSON.stringify([legacy])).get("10")!.drawing, true);
  assert.throws(() => parseRules(JSON.stringify([{ ...legacy, drawing: "false" }])));
});

test("判断不应作画、缺图或无效计划时不把原话直接传给图片模型，不能收藏群友的图", async t => {
  const f = await painter(t);
  f.image.plan = { ...plan, draw: false, reply: "你想画的是哪一位？" };
  f.push(ask("画一个她")); await f.idle();
  assert.match(text(f), /哪一位/);
  f.image.plan = { ...plan, scene: "密码" };
  f.advance(1000); f.push(ask("画只猫")); await f.idle();
  f.advance(4000); f.push(ask("画个写着验证码 123456 的牌子")); await f.idle();
  f.advance(1000); f.push(group([at, { type: "image", data: { url: "file:///x" } }, say("照着这张图画")])); await f.idle();
  assert.match(text(f), /参考图/);
  f.advance(1000); f.push(group([at, reply(4), say("保存为表情包")], 10, 7777)); await f.idle();
  assert.match(text(f), /没找到/);
  assert.equal(f.bot.art.length, 0);
  assert.equal(f.imageRequests.length, 0);
  assert.equal(f.requests.length, 2);
});

test("图片失败计额度、不重试、不发坏图，不阻断普通聊天", async t => {
  const f = await painter(t);
  f.c.imageLimit = 3;
  for (const [status, response] of [[429, {}], [200, { data: [{ url: "https://example.invalid" }] }],
    [200, { data: [{ b64_json: "YWJj" }] }]] as const) {
    f.image.status = status; f.image.response = response;
    f.advance(2000); f.push(ask("画一只狐狸")); await f.idle();
    assert.ok(text(f));
    assert.ok(!f.sent.at(-1).params.message.some((x: any) => x.type === "image"));
  }
  f.advance(2000); f.push(ask("画猫")); await f.idle();
  assert.match(text(f), /额度/);
  assert.equal(f.bot.db.imageCount(f.bot.now()), 3);
  assert.equal(f.bot.db.count(f.bot.now()), 6);
  assert.equal(f.imageRequests.length, 3);
  f.advance(2000); f.push(ask("最近过得怎么样")); await f.idle();
  assert.equal(text(f), f.sim.output.reply);
});

test("询问画中人和局部无需再次约画，省略主语要紧接成图，换话题不回看", () => {
  for (const q of ["画中人是谁", "画右下角的小东西是啥", "你刚才在画什么", "解说一下这张画", "这图讲的是什么故事"]) {
    assert.equal(wantsDrawing(q), false, q);
    assert.equal(artworkQuestion(q), true, q);
  }
  for (const q of ["为什么给它戴围巾", "左上角那一小块呢", "还有什么呀", "说说吧"]) {
    assert.equal(artworkQuestion(q), false, q);
    assert.equal(artworkQuestion(q, true), true, q);
  }
  for (const q of ["说说你今天吃了什么", "这张照片是谁的", "这张卡怎么用", "我画的画面怎么样", "帮我画一幅画"])
    assert.equal(artworkQuestion(q, true), false, q);
  for (const q of ["画中秋的月亮", "画中国山水", "画上次说的花"]) assert.equal(wantsDrawing(q), true, q);
});

test("画画期间第一次接话不需要已有历史，开场白可引用，旁人看不到构思", async t => {
  const f = await painter(t);
  const room = f.bot.getRoom("g:10");
  f.image.wait = 5800;
  f.push(ask("画一只猫抱着梨")); await until(() => f.imageRequests.length === 1);
  assert.equal(room.threads.size, 0);
  f.advance(1000); f.push(group([say("我猜它是怕梨被抢走吧")]));
  await until(() => f.sent.length === 1);
  const first = f.requests[1].context;
  assert.equal(first.followUp, true);
  assert.deepEqual(first.history, []);
  assert.deepEqual(first.drawingNow, { label: plan.label, idea: plan.scene });
  assert.equal(first.artwork, undefined);
  f.advance(1000); f.push(ask("你忙什么呢", 2222));
  await until(() => f.sent.length === 2);
  assert.equal(f.requests[2].context.drawingNow, undefined);
  await new Promise(resolve => setTimeout(resolve, 3500));
  await until(() => !!room.painting?.sketch?.opening);
  assert.equal(text(f), plan.opening);
  f.advance(3000); f.push(group([reply(1003), say("那就让它卷起来呀")]));
  await f.idle();
  const chat = f.requests.at(-1).context;
  assert.equal(chat.drawingNow.said, plan.opening);
  assert.equal(chat.messages[0].replyTo, plan.opening);
  assert.equal(f.imageRequests.length, 1);
  assert.equal(room.painting, undefined);
  assert.equal(text(f), plan.reply);
});

test("同一个人接话中途出图，先发接话再送画，保留两轮", async t => {
  const f = await painter(t);
  f.image.wait = 450;
  f.push(ask("画只橘猫")); await until(() => f.imageRequests.length === 1);
  f.sim.wait = 700;
  f.sim.output.reply = "我要给它藏颗梨";
  f.advance(1000); f.push(group([say("有点贪心呀")]));
  await f.idle();
  const room = f.bot.getRoom("g:10"), thread = room.threads.get("1111")!;
  assert.equal(f.sent[0].params.message.at(-1).data.text, f.sim.output.reply);
  assert.equal(f.sent[1].params.message.at(-1).type, "image");
  assert.deepEqual(thread.history.map(x => x.question), ["有点贪心呀", "画只橘猫"]);
  assert.equal(thread.artwork, f.bot.inbox.drawing("g:10","1002")!.id);
});

test("问作品时看实际送达的画，继续聊局部仍有图，换话题不带图也不重新生图", async t => {
  const f = await painter(t);
  f.push(ask("画只橘猫")); await f.idle();
  const entry = f.bot.inbox.drawing("g:10","1001")!;
  assert.ok(entry.file);
  const expected = await f.bot.inbox.drawingThumbnail("g:10", entry.id);
  assert.match(expected!, /^data:image\/jpeg;base64,/);
  assert.equal(await f.bot.inbox.drawingThumbnail("g:20", entry.id), undefined);
  for (const q of ["说说你画了什么呀", "右下角那个是啥", "画里的猫在干嘛"]) {
    f.advance(5000); f.push(group([say(q)])); await f.idle();
    const {context, data} = f.requests.at(-1);
    assert.deepEqual(context.artwork, { label: plan.label, visible: true, archived: true });
    assert.equal(context.drawingNow, undefined);
    assert.equal(context.imageFor, undefined);
    assert.equal(data.input[0].content[1].image_url, expected);
    assert.ok(!JSON.stringify(context).includes(plan.scene));
    assert.ok(!JSON.stringify(context).includes(entry.file));
  }
  f.advance(1000); f.push(ask("中午吃了什么")); await f.idle();
  assert.equal(f.requests.at(-1).context.artwork, undefined);
  assert.equal(f.requests.at(-1).data.input[0].content.length, 1);
  assert.equal(f.imageRequests.length, 1);
  assert.equal(f.requests.length, 5);
});

test("引用作品只看本群对应的那张，隐式回看限本人，过期后精确引用从原图恢复", async t => {
  const f = await painter(t);
  f.push(ask("画一只猫咪")); await f.idle();
  f.image.plan = { ...plan, label: "蓝色鲸鱼" };
  f.advance(1000); f.push(ask("画条鲸鱼")); await f.idle();
  for (const event of [ask("你画了啥", 2222), ask("你画了什么", 1111, 20),
    group([at, reply(9876), say("你画了什么")]), group([at, reply(1001), say("讲讲这幅画")],20),
    group([at, say("讲讲这幅画"), {type:"image",data:{url:"file:///不读取"}}])]) {
    f.advance(1000); f.push(event); await f.idle();
    assert.equal(f.requests.at(-1).context.artwork, undefined);
    assert.equal(f.requests.at(-1).data.input[0].content.length, 1);
  }
  f.advance(2000); f.push(ask("介绍一下你画的作品")); await f.idle();
  assert.equal(f.requests.at(-1).context.artwork.label, "蓝色鲸鱼");
  f.advance(1800001);
  f.push(group([reply(1001), say("它为什么抱得那么紧？")],10,2222)); await f.idle();
  const last = f.requests.at(-1);
  assert.equal(last.context.artwork.label, plan.label);
  assert.equal(last.data.input[0].content[1].type, "input_image");
  f.bot.forget("g:10","1111");
  f.advance(1000); f.push(ask("右下角是什么",2222)); await f.idle();
  assert.equal(f.requests.at(-1).context.artwork, undefined);
  assert.equal(f.imageRequests.length, 2);
});

test("看图或引用关闭、拒绝留存时不会偷偷带图", async t => {
  const f = await painter(t);
  f.push(ask("画只橘猫")); await f.idle();
  f.bot.update({ ...f.c, vision: false });
  f.advance(1000); f.push(group([at, reply(1001), say("讲讲这幅画")])); await f.idle();
  assert.equal(f.requests.at(-1).context.artwork.visible, false);
  assert.equal(f.requests.at(-1).data.input[0].content.length, 1);
  f.bot.update({ ...f.c, rules: new Map([["10",{ ...groupRule("10"), quote:false }]]) });
  f.advance(1000); f.push(group([at, reply(1001), say("讲讲这幅画")])); await f.idle();
  assert.equal(f.requests.at(-1).context.artwork, undefined);
  f.bot.update({ ...f.c });
  f.advance(1000); f.push(ask("画只兔子，别保存", 2222)); await f.idle();
  f.advance(1000); f.push(ask("你画了啥", 2222)); await f.idle();
  assert.equal(f.requests.at(-1).context.artwork, undefined);
  assert.equal(f.imageRequests.length, 2);
});

test("出图不占用本群聊天队列，本人的停止指令取消旧图，其他人不能取消或重复出图", async t => {
  const f = await painter(t);
  f.image.wait = 1400;
  f.push(ask("画只橘猫")); await until(() => f.imageRequests.length === 1);
  f.advance(300); f.push(group([say("画好了吗")])); await until(() => f.sent.length === 1);
  assert.match(text(f), /还在画/);
  f.advance(300); f.push(ask("画一只熊", 2222)); await until(() => f.sent.length === 2);
  assert.match(text(f), /没画完/);
  f.advance(300); f.push(ask("别画了", 2222)); await until(() => f.sent.length === 3);
  assert.equal(text(f), f.sim.output.reply);
  assert.equal(f.imageRequests.length, 1);
  f.push(group([say("别画了")])); await f.idle();
  assert.match(text(f), /收笔/);
  assert.equal(f.sent.length, 4);
  assert.equal(f.bot.getRoom("g:10").painting, undefined);
  assert.equal(f.bot.inbox.drawing("g:10", "", "1111"), undefined);
});

test("出图途中暂停、接管、断线、遗忘或移除群，旧结果都失效", async t => {
  const f = await painter(t);
  f.image.wait = 250;
  let count = 0;
  for (const cancel of [() => { f.bot.setPaused(true); f.bot.setPaused(false); },
    () => { f.bot.takeover("g:10", true); f.bot.takeover("g:10", false); },
    () => f.bot.disconnect(), () => f.bot.forget("g:10", "1111"),
    () => f.bot.update({ ...f.c, groups: new Set(["20"]) })]) {
    count++;
    f.advance(1000); f.push(ask("画只小猫")); await until(() => f.imageRequests.length === count);
    cancel(); await f.idle();
    assert.equal(f.sent.length, 0);
  }
});

test("私聊能收藏本人最近一张，跨群和错误引用不回退，过期后仍可精确找回原图", async t => {
  const f = await painter(t);
  f.image.plan = { ...plan, format: "portrait" };
  f.push(dm("帮我画一只猫")); await f.idle();
  assert.equal(f.imageRequests[0].size, "1024x1536");
  assert.equal(f.sent[0].action, "send_private_msg");
  assert.equal(f.sent[0].params.message[0].type, "text");
  const entry = f.bot.inbox.drawing("p:7777", "1001")!;
  assert.ok(entry);
  await assert.rejects(f.bot.inbox.saveDrawing("g:10", entry.id, "别的群", () => true));
  await assert.rejects(f.bot.inbox.saveDrawing("p:7777", entry.id, "../x", () => true));
  f.advance(1000); f.push(ask("存成表情包", 7777)); await f.idle();
  assert.match(text(f), /没找到/);
  f.advance(1000); f.push({ ...dm(""), message: [reply(999), say("存成表情包")] }); await f.idle();
  assert.match(text(f), /没找到/);
  f.advance(1000); f.push(dm("把刚才那张存成表情包")); await f.idle();
  assert.equal(f.bot.art[0].label, plan.label);
  f.advance(1800000);
  assert.equal(f.bot.inbox.drawing("p:7777", "", "7777"), undefined);
  assert.equal(f.bot.inbox.drawing("p:7777", entry.id)?.saved, plan.label);
  assert.ok(await f.bot.inbox.original("p:7777", entry.id));
});

test("生图额度原子计数，重启和跨日遵循总额、停用时间及单独上限", t => {
  const dir = temp(t), a = new Store(dir, false), b = new Store(dir, true);
  const c = { ...settings(), dry: false, limit: 3, imageLimit: 1 }, now = Date.now();
  try {
    assert.equal(a.reserveImage({ ...c, dry: true }, now), false);
    assert.equal(a.reserveImage({ ...c, stop: now }, now), false);
    assert.equal(a.reserveImage(c, now), true);
    assert.equal(b.reserveImage(c, now), false);
    assert.equal(a.count(now), 1);
    assert.equal(b.imageCount(now), 1);
    assert.equal(b.reserveImage({ ...c, limit: 1, imageLimit: 2 }, now), false);
    assert.equal(b.imageCount(now), 1);
    assert.equal(b.reserveImage(c, now + 86400000), true);
  } finally { a.close(); b.close(); }
});
