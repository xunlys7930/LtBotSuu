import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { start } from "./app.ts";
import { settings, errorText } from "./settings.ts";
import { compress, gallery, editSticker, stickers } from "./media.ts";
import { openNapCat } from "./napcat-web.ts";
import { imageData } from "./inbox.ts";
import { KnowledgeError } from "./knowledge.ts";
import { research } from "./research.ts";
import { day } from "./store.ts";
import { trial } from "./games.ts";
import { simulate } from "./simulation.ts";

const home = fileURLToPath(new URL("../", import.meta.url));
const assets = new Map([
  ["/", "index.html"],
  ["/app.js", "app.js"],
  ["/workspace.js", "workspace.js"],
  ["/workspace.css", "workspace.css"],
  ["/members.js", "members.js"],
  ["/messages.js", "messages.js"],
  ["/knowledge.js", "knowledge.js"],
  ["/companion.js", "companion.js"],
  ["/life.js","life.js"],
  ["/simulate.js","simulate.js"],
  ["/companion.css", "companion.css"],
  ["/games.js", "games.js"],
  ["/games.css", "games.css"],
  ["/style.css", "style.css"],
  ["/cat.svg", "cat.svg"],
]);
const types: Record<string, string> = {
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  svg: "image/svg+xml",
};
export async function panel(
  options: {
    root?: string;
    env?: NodeJS.ProcessEnv;
    port?: number;
    endpoint?: string;
    standby?: boolean;
    launchNapCatWeb?: () => Promise<void>;
  } = {},
) {
  const root = options.root ?? home,
    env = options.env ?? process.env;
  let preview: { text: string; at: number } | undefined;
  const appOpts = {
    dir: join(root, "data"),
    artDir: join(root, "stickers"),
    endpoint: options.endpoint,
    preview: (s: string) => {
      preview = { text: s, at: Date.now() };
      if (process.stdout.isTTY) process.stdout.write("[本机预览] " + s + "\n");
    },
  };
  let app: Awaited<ReturnType<typeof start>> | undefined;
  let file = settings(root, env),
    version = randomUUID(),
    problem = "",
    busy = false;
  const nonce = randomUUID();
  const artDir = join(root, "stickers");
  let standby = !!options.standby;
  let openingWeb = false;
  let fetchingHistory = false;
  let researching = false;
  let simulating = false;
  const waiting = "如果旧机器人还在运行，请在原窗口按 Ctrl+C。保留本面板窗口，然后点击「启动机器人」。";
  function status() {
    const bot = app?.bot;
    if (preview && (Date.now() - preview.at > 60000 || !bot?.c.dry)) preview = undefined;
    return {
      version,
      problem,
      busy,
      running: !!bot,
      messages: true,
      standby,
      napcatWeb: process.platform === "win32" || !!options.launchNapCatWeb,
      connected: !!app?.connected(),
      paused: bot?.paused() ?? false,
      quiet: bot?.db.get("quiet") === "1",
      used: bot?.db.count(Date.now()) ?? null,
      imagesUsed: bot?.db.imageCount(Date.now()) ?? null,
      tokenUsage: bot?.db.tokenUsage(bot.c.bot, Date.now()) ?? null,
      expired: bot ? Date.now() >= bot.c.stop : false,
      last: bot?.model.last,
      dry: bot?.c.dry ?? file.snapshot.fields.DRY_RUN !== "false",
      limit: bot?.c.limit ?? Number(file.snapshot.fields.DAILY_LIMIT),
      active: bot?.c.groups.size ?? file.snapshot.groups.filter((g) => g.enabled).length,
      preview: preview?.text,
      groupStats: bot
        ? Object.fromEntries(
            [...bot.c.groups].map((id) => [id, { mood: bot.db.mood("g:" + id, Date.now()) }]),
          )
        : {},
    };
  }
  function snapshot() {
    return { ...file.snapshot, nonce, status: status(), latestGroup: app?.bot.inbox.latestGroup() };
  }
  async function save(input: any) {
    const change = file.prepare(input),
      next = change.c,
      old = app?.bot.c;
    const rebind =
      !old ||
      old.port !== next.port ||
      old.token !== next.token ||
      old.dry !== next.dry ||
      old.bot !== next.bot;
    try {
      change.commit();
      const updated = settings(root, env);
      if (!standby && rebind) {
        const previous = app;
        app = undefined;
        await previous?.close();
        app = await start(next, appOpts);
      } else if (app) app.bot.update(next);
      file = updated;
      version = randomUUID();
      problem = standby ? waiting : "";
      preview = undefined;
    } catch (err) {
      change.rollback();
      if (!app && old) {
        try {
          app = await start(old, appOpts);
        } catch {
          problem = "重新连接失败，请检查 OneBot 端口";
        }
      }
      throw err;
    }
  }
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    const json = (code: number, v: object) => {
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(v));
    };
    const host = "127.0.0.1:" + req.socket.localPort;
    const path = req.url ?? "";
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== "http://" + host))
      return json(403, { error: "仅限本机管理" });
    try {
      const asset = assets.get(path);
      if (req.method === "GET" && asset) {
        const src = readFileSync(join(home, "web", asset));
        res.writeHead(200, { "Content-Type": types[asset.split(".").at(-1)!] + "; charset=utf-8" });
        res.end(src);
        return;
      }
      if (
        req.headers["x-panel"] !== "local" ||
        (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")
      )
        return json(403, { error: "请从本机面板操作" });
      if (req.method === "GET" && path === "/api/status") return json(200, status());
      if (req.method === "GET" && path === "/api/settings")
        return json(200, snapshot());
      if (
        req.method !== "POST" ||
        req.headers.origin !== "http://" + host ||
        req.headers["x-session"] !== nonce ||
        req.headers["content-type"] !== "application/json"
      )
        return json(403, { error: "会话已过期，请刷新面板" });
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > (path === "/api/stickers" || path === "/api/messages" ? 2900000 : 1500000))
          return json(413, { error: "数据过大" });
      }
      const input = JSON.parse(body);
      if (busy || input.version !== version)
        return json(409, { error: "配置正在更新或已经改变，请刷新后重试" });
      if (path === "/api/napcat") {
        if (openingWeb) return json(409, { error: "正在打开 NapCat 管理页" });
        openingWeb = true;
        try {
          await (options.launchNapCatWeb ?? openNapCat)();
          return json(200, { ok: true });
        } finally {
          openingWeb = false;
        }
      }
      if (path === "/api/start" && !app) {
        busy = true;
        try {
          app = await start(file.build(), appOpts);
          standby = false;
          problem = "";
          return json(200, status());
        } catch (err) {
          problem = errorText(err);
          throw err;
        } finally {
          busy = false;
        }
      }
      if (path === "/api/save") {
        busy = true;
        try {
          await save(input);
        } finally {
          busy = false;
        }
        return json(200, snapshot());
      }
      if (!app) return json(409, { error: "请先完成连接配置" });
      if (path === "/api/directory") {
        const { bot } = app;
        const { action, scope } = input;
        const now = bot.now();
        if (action === "search" && scope === undefined) {
          return json(200, { groups: [...bot.c.groups].map(id => ({
            id, members: bot.inbox.directory("g:" + id, now),
          })) });
        }
        if (typeof scope !== "string" || !scope.startsWith("g:") || !bot.inbox.allowed(scope))
          return json(403, { error: "请选择已启用的群" });
        if (action === "qq") {
          const members = await app.listMembers(scope.slice(2));
          if (bot.stopped || version !== input.version || !bot.inbox.allowed(scope))
            return json(409, { error: "配置已更新，请重新查询" });
          return json(200, { scope, members });
        }
        if (action === "home" || action === "list") {
          const members = bot.inbox.directory(scope, now);
          if (action === "list") return json(200, { scope, members });
          return json(200, { scope, members: members.slice(0, 5), total: members.length,
            ...bot.inbox.groupPreview(scope, now, input.preview === true) });
        }
        return json(400, { error: "请选择要查看的内容" });
      }
      if (path === "/api/games") {
        const {bot}=app,{scope,action}=input;
        if (action==="trial") {
          const match=trial(input.moves,input.at);
          return match ? json(200,{match}) : json(400,{error:"请重新试下"});
        }
        if (typeof scope!=="string" || !/^[gp]:[1-9]\d{0,15}$/.test(scope) || !bot.inbox.allowed(scope))
          return json(403,{error:"请选择已启用的群聊或白名单私聊"});
        const now=bot.now();
        if (action && (input.dry!==bot.c.dry || bot.rooms.get(scope)?.playing ||
            !bot.games.control(scope,now,input.revision,action,input.index)))
          return json(409,{error:"对局正在更新，请刷新后重试"});
        return json(200,bot.games.panel(scope,now));
      }
      if (path === "/api/simulate") {
        const {bot}=app;
        const paid=input.action==="reply";
        if (!paid && input.action!=="preview") return json(400,{error:"请选择预览或试回"});
        if (paid && input.confirm!==true) return json(400,{error:"试回会调用一次模型"});
        if (simulating) return json(409,{error:"上一轮模拟还在进行中"});
        simulating=true;
        try {
          const trial=await simulate(input.speakers,input.hour,bot.c.aliases,bot.now());
          if (!trial) return json(400,{error:"请使用一到四位虚构群友，名字不要重复，发言避免隐私信息"});
          const {context,preview}=trial;
          if (!paid) return json(200,{preview});
          const valid=()=>app?.bot===bot && !busy && !bot.stopped && input.version===version && !res.destroyed;
          if (!valid()) return json(409,{error:"配置已更新，请刷新后重试"});
          const answer=await bot.model.run("direct",context,undefined,valid);
          if (!answer) return json(503,{error:"这次没有拿到回复，请检查模型、额度或连接状态"});
          return json(200,{preview,reply:answer.reply,used:bot.db.count(bot.now()),limit:bot.c.limit});
        } finally {simulating=false;}
      }
      if (path === "/api/memory") {
        const {bot}=app,{scope,user,token,value}=input;
        if (typeof scope!=="string" || !/^[gp]:[1-9]\d{0,15}$/.test(scope) || !bot.inbox.allowed(scope) ||
            typeof user!=="string" || !/^[1-9]\d{0,15}$/.test(user) || (scope[0]==="p" && scope!=="p:"+user))
          return json(403,{error:"请选择当前会话中的成员"});
        if (typeof token!=="string" || (value!==null && typeof value!=="string"))
          return json(400,{error:"请选择一条记忆"});
        const result=input.dry!==bot.c.dry ? "stale" : bot.correctMemory(scope,user,token,value);
        if (result==="stale") return json(409,{error:"正在聊天或这条记忆已经变化，请刷新后重试"});
        if (result==="invalid") return json(400,{error:"请检查日期或内容，避免重复、隐私信息和指令"});
        return json(200,{ok:true});
      }
      if (path === "/api/companion") {
        const {bot}=app, {scope}=input;
        if (typeof scope!=="string" || !/^[gp]:[1-9]\d{0,15}$/.test(scope) || !bot.inbox.allowed(scope))
          return json(403,{error:"请选择已启用的群或白名单私聊"});
        const now=bot.now(), group=scope.startsWith("g:");
        const dates=group ? bot.db.db.prepare("SELECT date FROM journals WHERE scope=? ORDER BY date DESC")
          .all(scope).map(row=>String(row.date)) : [];
        const date=dates.includes(input.date) ? input.date : dates[0];
        const observing=group && (bot.rule(scope)?.watch ?? bot.c.watch) && !bot.paused() &&
          !bot.inbox.manual(scope) && bot.db.get("quiet")!=="1";
        const people=bot.relationships.panel(scope,input.user,now,observing);
        for (const m of people.roster)
          m.name ||= bot.rooms.get(scope)?.threads.get(m.id)?.displayName ?? "";
        return json(200,{
          scope,now,dry:bot.c.dry,...people,life:bot.life.status(scope,now),mood:bot.db.mood(scope,now),
          observing,
          diary:group && (bot.rule(scope)?.diary ?? bot.c.diary),dates,date,
          journal:date ? bot.db.journal(scope,date) : null,
          usage:bot.db.tokenUsage(bot.c.bot,now),requests:bot.db.count(now),limit:bot.c.limit,
          byKind:bot.db.usage.prepare(`SELECT kind,sum(reports) reports,sum(total) tokens FROM token_usage
            WHERE bot=? AND day=? GROUP BY kind ORDER BY tokens DESC`).all(bot.c.bot,day(now)),
        });
      }
      if (path === "/api/knowledge") {
        const { bot } = app;
        const kb = bot.knowledge;
        if (input.action === "list" && input.history === true) return json(200, {
          records:bot.learning.history(), items:kb.learnedItems(), busy:bot.learning.status().busy,
        });
        if (input.action === "list") return json(200, {...kb.list(input,bot.now()), learning:bot.learning.status()});
        if (input.action === "learning") return json(200, bot.learning.configure(input.limit));
        if (input.action === "preview") {
          if (typeof input.term !== "string" || !input.term.trim() || input.term.length > 500 ||
              typeof input.scope !== "string" ||
              !(input.scope === "shared" || (input.scope.startsWith("g:") && bot.c.groups.has(input.scope.slice(2)))))
            return json(400,{error:"请选择有效范围，填写 1～500 字的测试消息"});
          const hits = await kb.lookup(input.scope,input.term,bot.now());
          return json(200,{ hits });
        }
        if (input.action === "research") {
          if (researching) return json(409,{error:"正在联网查询，请稍候"});
          researching = true;
          try {
            const result = await research(bot.model,input.term);
            if (bot.stopped || version !== input.version) return json(409,{error:"配置已更新，请重新查询"});
            return json(200,result);
          } finally {
            researching = false;
          }
        }
        const result = kb.change(input, bot.c.groups, bot.now());
        void kb.index();
        return json(200,result);
      }
      if (path === "/api/messages") {
        const { bot } = app;
        const { inbox } = bot;
        const { action, scope } = input;
        if (!(action === "read" && scope === "") && !inbox.allowed(scope))
          return json(403, { error: "会话未启用或不在白名单内" });
        if (action === "history") {
          if (input.before !== undefined && (!Number.isSafeInteger(input.before) || input.before < 1))
            return json(400, { error: "历史页码无效" });
          return json(200, inbox.page(scope, input.before, input.filter));
        }
        if (action === "historyContext") return json(200, inbox.context(scope, input.id));
        if (action === "clearHistory") {
          if (fetchingHistory) return json(409, { error: "正在读取 QQ 历史，请稍后清空" });
          if (input.confirm !== scope) return json(400, { error: "请先确认清空当前会话" });
          inbox.clear(scope);
          return json(200, { ok: true });
        }
        if (action === "syncHistory") {
          if (fetchingHistory) return json(409, { error: "正在读取 QQ 历史，请稍后再试" });
          fetchingHistory = true;
          try {
            const cursor = input.earlier === true ? inbox.syncCursor(scope) : undefined;
            const rows = await app.history(scope, cursor?.remote);
            if (bot.stopped || version !== input.version || !inbox.allowed(scope))
              return json(409, { error: "配置已更新，请重新打开会话" });
            return json(200, inbox.importMessages(scope, rows, cursor));
          } finally {
            fetchingHistory = false;
          }
        }
        if (action === "album") {
          const page = inbox.album(scope, input.before);
          const items = [];
          for (const row of page.items) {
            if (bot.stopped || res.destroyed || version !== input.version || !inbox.allowed(scope))
              return json(409, { error: "配置已更新，请重新打开画册" });
            const bytes = await inbox.original(scope, Number(row.id));
            const thumbnail = bytes && await compress(bytes, 280).catch(() => undefined);
            if (inbox.drawing(scope, Number(row.id))) items.push({ ...row, thumbnail });
          }
          return json(200, { items, more: page.more });
        }
        if (action === "picture") {
          if (!Number.isSafeInteger(input.id)) return json(400, { error: "图片编号无效" });
          const full = input.original === true;
          const bytes = full ? await inbox.original(scope, input.id) : undefined;
          const url = full ? bytes && imageData({ type: "image", data: { file: "base64://" + bytes.toString("base64") } })
            : await inbox.picture(scope, input.id);
          if (!url || bot.stopped) return json(404, { error: "图片已失效或无法读取" });
          const drawing = inbox.drawing(scope, input.id);
          return json(200, { url, drawing: drawing && { label: drawing.label, saved: drawing.saved,
            archived: !!drawing.file, automatic: drawing.automatic } });
        }
        if (action === "saveDrawing") {
          if (!Number.isSafeInteger(input.id) || typeof input.name !== "string" || !input.name.trim() ||
              input.name.length > 30 || input.dry !== false || bot.c.dry)
            return json(400, { error: "请检查图片和表情名称" });
          const saved = await inbox.saveDrawing(scope, input.id, input.name,
            () => app?.bot === bot && input.version === version && !busy && !res.destroyed);
          return json(200, inbox.drawing(scope,input.id)?.automatic ? { saved, automatic:true } : { saved });
        }
        if (action === "art") {
          const items = bot.art.filter((a) => a.seg.type === "image");
          if (input.label === undefined) return json(200, { labels: items.map((a) => a.label) });
          const item = items.find((a) => a.label === input.label);
          if (!item) return json(404, { error: "表情已移出图库" });
          return json(200, { url: imageData(item.seg) });
        }
        if (action === "takeover") {
          bot.takeover(scope, input.manual);
        } else if (action === "send") {
          if (input.dry !== bot.c.dry || !inbox.manual(scope))
            return json(409, { error: "发送模式已改变，请核对当前会话和接管状态" });
          if (!bot.c.dry && !app.connected()) return json(409, { error: "NapCat 未连接，未发送" });
          const sent = await inbox.post(scope, input);
          if (!sent) return json(502, { error: "未收到发送确认，请核对 QQ 后再决定是否重发" });
          if (bot.stopped) return json(409, { error: "消息已处理，连接配置发生变化，请刷新" });
        } else if (action !== "read") return json(400, { error: "无效操作" });
        return json(200, {
          ...inbox.read(scope),
          dry: bot.c.dry,
          connected: app?.connected(),
          paused: bot.paused(),
          bot: bot.c.aliases[0],
        });
      }
      if (path === "/api/stickers") {
        if (input.action === "add" || input.action === "archive") {
          if (
            typeof input.name !== "string" ||
            (input.action === "add" && (!input.image || typeof input.image !== "string"))
          )
            return json(400, { error: "请填写名称并选择表情图片" });
          busy = true;
          try {
            await editSticker(artDir, input.name, input.action === "add" ? input.image : undefined);
            if (input.action === "archive") app.bot.inbox.stickerRemoved(input.name);
            app.bot.art = stickers(artDir);
          } finally {
            busy = false;
          }
        }
        return json(200, { files: gallery(artDir) });
      }
      if (path === "/api/groups") return json(200, { groups: await app.listGroups() });
      if (path === "/api/diary" || path === "/api/forget") {
        if (!app.bot.c.groups.has(input.id)) return json(400, { error: "请先启用并保存这个群" });
        const scope = "g:" + input.id;
        if (path === "/api/diary") {
          const date = input.date || app.bot.db.get("lastDiary:" + scope);
          return json(200, { date, diary: app.bot.db.journal(scope, date) ?? null });
        }
        if (typeof input.qq !== "string" || !/^[1-9]\d{0,15}$/.test(input.qq))
          return json(400, { error: "请检查成员 QQ 号" });
        app.bot.forget(scope, input.qq);
        return json(200, { ok: true });
      }
      if (path === "/api/control") {
        if (typeof input.value !== "boolean") throw Error("请检查开关");
        if (input.action === "pause") app.bot.setPaused(input.value);
          else if (input.action === "quiet") app.bot.setQuiet(input.value);
          else throw Error("请检查操作");
        return json(200, status());
      }
      json(404, { error: "操作不存在" });
    } catch (err) {
      json(400, { error: err instanceof KnowledgeError ? err.message : errorText(err) });
    }
  });
  server.listen(options.port ?? 6701, "127.0.0.1");
  await once(server, "listening");
  try {
    if (standby) problem = waiting;
    else app = await start(file.build(), appOpts);
  } catch (e) {
    standby = (e as NodeJS.ErrnoException)?.code === "EADDRINUSE";
    problem = errorText(e);
  }
  return {
    server,
    status,
    async close() {
      server.close();
      server.closeAllConnections();
      await app?.close();
    },
  };
}
