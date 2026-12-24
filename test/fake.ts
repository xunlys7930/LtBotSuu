import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import type { TestContext } from "node:test";
import { start } from "../src/app.ts";
import { config, type Config } from "../src/config.ts";

export function settings() {
  return config({
    ONEBOT_TOKEN: "only-for-test-0123456789012345",
    OPENAI_API_KEY: "fake-test",
    OPENAI_MODEL: "fake-model",
    BOT_QQ: "9000",
    OWNER_QQ: "7777",
    ADMIN_QQS: "8888",
    GROUP_IDS: "10,20",
    PRIVATE_QQS: "7777,8888,3333",
  });
}
export function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "qq-sim-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}
export async function until(check: () => boolean) {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await delay(10);
  }
  throw Error("模拟事件未按时完成");
}
export const say = (text: string) => ({ type: "text", data: { text } });
export const at = { type: "at", data: { qq: "9000" } };
export const reply = (id: number) => ({ type: "reply", data: { id } });
export function group(message: unknown[], group_id = 10, user_id = 1111) {
  return { post_type: "message", message_type: "group", message, group_id, user_id };
}
export function dm(str: string, user_id = 7777) {
  return { post_type: "message", message_type: "private", user_id, message: [say(str)] };
}
export const answer = { reply: "又是你", secondReply: "", sticker: 0, memory: "", slang: "", slangMeaning: "", mood: 1, attitude:"普通" };
export async function fake(t: TestContext, overrides: Partial<Config> = {}) {
  let now = new Date(2026, 11, 22, 12).getTime(),
    serial = 1,
    active = 0;
  const requests: any[] = [],
    imageRequests: any[] = [],
    sent: any[] = [],
    previews: string[] = [];
  const sim = { status: 200, wait: 0, peak: 0, output: { ...answer } as any, responses: [] as object[] };
  const image = { status: 200, wait: 0, response: {} as object, plan: undefined as object | undefined,
    review: { collect: false, label: "" } as object, reviewWait: 0 };
  const http = createServer(async (req, res) => {
    if (
      req.method !== "POST" ||
      (req.url !== "/v1/responses" && req.url !== "/v1/images/generations") ||
      req.headers.authorization !== "Bearer fake-test"
    ) {
      res.writeHead(400).end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const data = JSON.parse(body);
    if (req.url === "/v1/images/generations") {
      imageRequests.push(data);
      if (image.wait) await delay(image.wait);
      res.writeHead(image.status, { "Content-Type": "application/json" }).end(JSON.stringify(image.response));
      return;
    }
    requests.push({ data, context: JSON.parse(data.input[0].content[0].text) });
    const reviewing = data.text.format.schema.properties.collect;
    if (reviewing && image.reviewWait) await delay(image.reviewWait);
    active++;
    sim.peak = Math.max(sim.peak, active);
    if (sim.wait) await delay(sim.wait);
    active--;
    res.writeHead(sim.status, { "Content-Type": "application/json" });
    const result =
      reviewing ? image.review : data.text.format.schema.properties.draw ? image.plan :
      data.text.format.name === "decision" && data.text.format.schema.properties.entry
        ? { entry: "今天有人叫我。", dream: "梦到了云。" }
        : data.text.format.schema.properties.summary
          ? { summary: "", ...sim.output }
          : sim.output;
    res.end(
      JSON.stringify(sim.responses.shift() ?? {
        status: "completed",
        usage: { total_tokens: 110 },
        output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(result) }] }],
      }),
    );
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const port = (http.address() as { port: number }).port;
  const dir = mkdtempSync(join(tmpdir(), "qq-run-"));
  const c = { ...settings(), dry: false, port: 0, merge: 35, cooldown: 25, wait: 120, ...overrides };
  const app = await start(c, {
    dir,
    artDir: join(dir, "stickers"),
    endpoint: "http://127.0.0.1:" + port + "/v1/responses",
    now: () => now,
    preview: (s) => previews.push(s),
  });
  const url = "ws://127.0.0.1:" + (app.server.address() as { port: number }).port + "/onebot";
  const socket = new WebSocket(url, {
    headers: { Authorization: "Bearer " + c.token, "X-Self-ID": c.bot },
  });
  socket.on("message", (raw) => {
    const obj = JSON.parse(raw.toString());
    sent.push(obj);
    socket.send(
      JSON.stringify({
        status: "ok",
        retcode: 0,
        echo: obj.echo,
        data: { message_id: 1000 + sent.length },
      }),
    );
  });
  await once(socket, "open");
  t.after(async () => {
    socket.terminate();
    await app.close();
    http.closeAllConnections();
    http.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return {
    sim,
    image,
    imageRequests,
    requests,
    sent,
    previews,
    c,
    dir,
    bot: app.bot,
    url,
    socket,
    advance: (ms: number) => {
      now += ms;
    },
    push: (o: object) =>
      socket.send(
        JSON.stringify({ time: Math.floor(now / 1000), self_id: 9000, message_id: serial++, ...o }),
      ),
    idle: async () => {
      // 冷启动本地模型时事件循环可能暂停超过 20ms，先确认网关收到了此前的消息。
      if (socket.readyState === WebSocket.OPEN) {
        const ack = once(socket, "pong");
        socket.ping();
        await ack;
      }
      await delay(20);
      await until(
        () => !app.bot.tasks.size && [...app.bot.rooms.values()].every((r) => !r.busy && !r.batch.length),
      );
    },
  };
}
