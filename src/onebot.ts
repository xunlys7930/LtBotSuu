import { createServer } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import type { Config } from "./config.ts";
import { faces, qqImage, type Segment } from "./media.ts";
import { displayName } from "./names.ts";

export type Event = {
  scope: string;
  user: string;
  displayName?: string;
  id: string;
  text: string;
  at: boolean;
  poke: boolean;
  quote: string;
  mention?: string;
  image?: string;
  pictures?: (string | undefined)[];
  sequence?: number;
  time: number;
};
export type Send = (scope: string, segments: Segment[]) => Promise<string | undefined>;
function valid(v: unknown) {
  return /^[1-9]\d{0,15}$/.test(String(v)) && Number.isSafeInteger(Number(v));
}
export function decode(c: Config, raw: any, now: number): Event | undefined {
  if (!raw || String(raw.self_id) !== c.bot || !valid(raw.user_id) || String(raw.user_id) === c.bot)
    return;
  const user = String(raw.user_id);
  const poke =
    raw.post_type === "notice" &&
    raw.notice_type === "notify" &&
    raw.sub_type === "poke" &&
    String(raw.target_id) === c.bot;
  if (!poke && raw.post_type !== "message") return;
  const isGroup = poke || raw.message_type === "group";
  const group = String(raw.group_id);
  if (isGroup ? !c.groups.has(group) : raw.message_type !== "private" || !c.friends.has(user)) return;
  if (!Number.isSafeInteger(raw.time) || Math.abs(now - raw.time * 1000) > 120000) return;
  const scope = isGroup ? "g:" + group : "p:" + user;
  const name = displayName(raw.sender, isGroup);
  const key = c.bot + ":" + scope + ":";
  if (poke)
    return {
      scope,
      user,
      displayName: name,
      id: key + "poke:" + user + ":" + raw.time,
      text: "[戳了你一下]",
      at: false,
      poke,
      quote: "",
      time: now,
    };
  if (!/^-?\d{1,20}$/.test(String(raw.message_id)) || !Array.isArray(raw.message)) return;
  const content = parseContent(c, scope, raw.message);
  if (!content.text && !content.at && !content.quote) return;
  const targets = isGroup && !content.at ? raw.message.slice(0,60).filter((s:any)=>s?.type==="at") : [];
  const qq = targets.length===1 ? targets[0].data?.qq : undefined;
  const mention = valid(qq) && String(qq)!==user ? String(qq) : undefined;
  return { scope, user, displayName: name, id: key + raw.message_id, ...content, mention, poke, time: now };
}

// 历史记录只复用消息段解析，不进入实时事件或模型队列。
export function parseContent(c: Config, scope: string, message: any[]) {
  const pictures:(string | undefined)[]=[];
  let at = false,
    quote = "",
    text = "",
    image: string | undefined;
  for (const seg of message.slice(0, 60)) {
    const data = seg?.data;
    if (!data) continue;
    switch (seg.type) {
      case "text":
        if (typeof data.text === "string") text += data.text.slice(0, 800);
        break;
      case "at":
        if (String(data.qq) === c.bot) at = true;
        else text += "[提及他人]";
        break;
      case "reply":
        quote = String(data.id);
        break;
      case "face":
        text += "[表情：" + (faces[String(data.id)] ?? "QQ表情") + "]";
        break;
      case "image":
      case "mface":
        if (
          ((scope.startsWith("g:") ? c.rules.get(scope.slice(2))?.vision : undefined) ?? c.vision) &&
          typeof data.url === "string"
        ) {
          const url=qqImage(data.url);
          image ??= url;
          pictures.push(url);
        } else pictures.push(undefined);
        text += "[图片或表情包]";
        break;
    }
  }
  text = text.trim().slice(0, 800);
  return { text, at, quote, image, pictures:pictures.length ? pictures : undefined };
}

export function gateway(
  c: Config,
  onEvent: (raw: unknown) => void,
  preview: (text: string) => void,
  disconnected: () => void,
) {
  // 大群的成员名片可能超过普通事件的 512 KiB 上限。
  const ws = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024, perMessageDeflate: false });
  const server = createServer((_, res) => {
    res.writeHead(404);
    res.end();
  });
  const pending = new Map<string, (id?: string) => void>();
  let listing: { echo: string; finish: (rows?: unknown) => void } | undefined;
  let history: { echo: string; finish: (rows?: unknown) => void } | undefined;
  let active: WebSocket | undefined;
  const expected = Buffer.from("Bearer " + c.token);
  server.on("upgrade", (req, socket, head) => {
    const auth = Buffer.from(req.headers.authorization ?? "");
    if (
      req.url !== "/onebot" ||
      auth.length !== expected.length ||
      !timingSafeEqual(auth, expected) ||
      (req.headers["x-self-id"] && req.headers["x-self-id"] !== c.bot) ||
      active
    ) {
      socket.on("error", () => socket.destroy());
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    ws.handleUpgrade(req, socket, head, (client) => {
      active = client;
      console.log("onebot connected");
      client.on("error", () => client.terminate());
      client.on("close", () => {
        active = undefined;
        disconnected();
        for (const finish of pending.values()) finish();
        listing?.finish();
        history?.finish();
        console.log("onebot disconnected");
      });
      client.on("message", (buf, binary) => {
        const large = Buffer.isBuffer(buf) && buf.length > 512 * 1024;
        if (binary || (large && !listing)) return;
        try {
          const obj = JSON.parse(buf.toString());
          if (large && obj?.echo !== listing?.echo) return;
          if (history && obj?.echo === history.echo) {
            history.finish(obj.status === "ok" && obj.retcode === 0 ? obj.data?.messages : undefined);
            return;
          }
          if (listing && obj?.echo === listing.echo) {
            listing.finish(obj.status === "ok" && obj.retcode === 0 ? obj.data : undefined);
            return;
          }
          if (typeof obj?.echo === "string" && pending.has(obj.echo)) {
            const id = String(obj.data?.message_id);
            pending.get(obj.echo)!(
              obj.status === "ok" && obj.retcode === 0 && /^-?\d+$/.test(id) ? id : undefined,
            );
          } else onEvent(obj);
        } catch {
          console.log("onebot invalid event");
        }
      });
    });
  });
  const send: Send = async (scope, segments) => {
    const [kind, target] = scope.split(":");
    const group = kind === "g";
    if (
      !(group ? c.groups : c.friends).has(target) ||
      !segments.length ||
      active?.readyState !== WebSocket.OPEN
    )
      return;
    if (c.dry) {
      preview(segments.map((s) => (s.type === "text" ? s.data.text : "[" + s.type + "]")).join(""));
      return "preview-" + randomUUID();
    }
    const params = group ? { group_id: Number(target) } : { user_id: Number(target) };
    const echo = randomUUID();
    return new Promise((resolve) => {
      const finish = (id?: string) => {
        clearTimeout(timer);
        pending.delete(echo);
        console.log("onebot", id ? "sent" : "unconfirmed");
        resolve(id);
      };
      const timer = setTimeout(finish, 8000);
      pending.set(echo, finish);
      active!.send(
        JSON.stringify({
          action: group ? "send_group_msg" : "send_private_msg",
          params: { ...params, message: segments },
          echo,
        }),
        (err) => {
          if (err && pending.has(echo)) finish();
        },
      );
    });
  };
  function list(group?: string): Promise<Record<string, unknown>[]> {
    return new Promise((resolve, reject) => {
      if (group !== undefined && (!valid(group) || !c.groups.has(group)))
        return reject(Error("请选择已启用的群"));
      if (active?.readyState !== WebSocket.OPEN || listing)
        return reject(Error("NapCat 暂未连接或正在读取列表"));
      const echo = randomUUID();
      const timer = setTimeout(() => listing?.finish(), 8000);
      listing = {
        echo,
        finish(rows) {
          clearTimeout(timer);
          listing = undefined;
          if (!Array.isArray(rows))
            return reject(Error(group ? "读取群列表失败，请在 NapCat 检查本群成员" : "读取群列表失败，请检查 NapCat 或手动输入群号"));
          resolve(rows);
        },
      };
      const action = group ? "get_group_member_list" : "get_group_list";
      const params = group ? { group_id: Number(group), no_cache: false } : {};
      active.send(JSON.stringify({ action, params, echo }), err => {
        if (err && listing?.echo === echo) listing.finish();
      });
    });
  }
  return {
    server,
    send,
    history(scope: string, before?: string): Promise<unknown[]> {
      const id = scope.slice(2),
        group = scope.startsWith("g:");
      return new Promise((resolve, reject) => {
        if (
          !(group ? c.groups.has(id) : scope.startsWith("p:") && c.friends.has(id)) ||
          active?.readyState !== WebSocket.OPEN ||
          history
        )
          return reject(Error("NapCat 暂未连接或正在读取历史"));
        const echo = randomUUID();
        const timer = setTimeout(() => history?.finish(), 10000);
        history = {
          echo,
          finish(rows) {
            clearTimeout(timer);
            history = undefined;
            if (Array.isArray(rows)) resolve(rows.slice(0, 50));
            else reject(Error("NapCat 暂未返回历史，可能没有更早的消息或连接已断开"));
          },
        };
        active.send(
          JSON.stringify({
            action: group ? "get_group_msg_history" : "get_friend_msg_history",
            params: {
              [group ? "group_id" : "user_id"]: id,
              message_seq: before,
              count: 50,
              disable_get_url: true,
              parse_mult_msg: false,
            },
            echo,
          }),
          (err) => {
            if (err && history?.echo === echo) history.finish();
          },
        );
      });
    },
    async listGroups() {
      return (await list()).filter(r => valid(r?.group_id)).map(r => ({
        id: String(r.group_id), name: String(r.group_name ?? "").slice(0, 60),
      }));
    },
    async listMembers(group: string) {
      const members = new Map<string,{ id: string; card: string; nickname: string }>();
      const name = (x: unknown) => typeof x === "string" ? x.trim().slice(0, 60) : "";
      for (const row of await list(group)) {
        if (!valid(row?.user_id) || (row.group_id != null && String(row.group_id) !== group)) continue;
        const id = String(row.user_id);
        if (id !== c.bot) members.set(id, { id, card: name(row.card), nickname: name(row.nickname) });
      }
      return [...members.values()];
    },
    connected: () => active?.readyState === WebSocket.OPEN,
    close() {
      active?.terminate();
      ws.close();
      server.close();
    },
  };
}
