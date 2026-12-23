import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { stickers, qqImage, compress } from "../src/media.ts";
import { fake, group, at, temp, until, dm, say } from "./fake.ts";

test("仅允许 QQ 图片主机，模拟缩图传给视觉接口，从本地图库按编号发表情包", async (t) => {
  for (const url of [
    "file:///c:/foo",
    "https://127.0.0.1",
    "https://gchat.qpic.cn.invalid/1",
    "https://gchat.qpic.cn:8123/1",
    "https://gchat.qpic.cn@localhost/",
  ])
    assert.equal(qqImage(url), undefined);
  const png = await sharp({ create: { width: 1024, height: 128, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  assert.equal(await compress(Buffer.from("not an image")), undefined);
  const dir = temp(t);
  writeFileSync(join(dir, "开心.png"), png);
  const f = await fake(t);
  f.bot.art = stickers(dir);
  f.sim.output.sticker = f.bot.art.length;
  f.sim.output.reply = "";
  const url = "https://gchat.qpic.cn/test";
  const real = fetch;
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    if (input === url) return new Response(new Uint8Array(png));
    assert.ok(input.startsWith("http://127.0.0.1:"));
    return real(input, init);
  });
  f.push(group([at, { type: "image", data: { url } }]));
  await until(() => f.sent.length === 1);
  const content = f.requests[0].data.input[0].content;
  assert.equal(content[1].type, "input_image");
  assert.ok(content[1].image_url.startsWith("data:image/jpeg;base64,"));
  const img = await sharp(Buffer.from(content[1].image_url.split(",")[1], "base64")).metadata();
  assert.equal(img.width, 640);
  assert.equal(f.sent[0].params.message[0].type, "image");
  assert.equal(f.sent[0].params.message[0].data.file, "base64://" + png.toString("base64"));
});
test("同一账号只能跨群携带主动公开的资料，可以撤回", async (t) => {
  const f = await fake(t, { aliases: ["小酥", "酥酥"] });
  f.push(dm("/公开记住 爱看动漫", 3333));
  await until(() => f.sent.length === 1);
  for (const id of [10, 20]) {
    f.push(group([say("酥酥")], id, 3333));
    await until(() => f.sent.length === (id === 10 ? 2 : 3));
    assert.deepEqual(f.requests.at(-1).context.memories[0].shared, ["爱看动漫"]);
  }
  f.advance(2000);
  f.push(dm("/忘记公开", 3333));
  await until(() => f.sent.length === 4);
  assert.deepEqual(f.bot.db.notes("public", "3333"), []);
});
