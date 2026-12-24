import type { Bot } from "./bot.ts";
import type { Event, Send } from "./onebot.ts";
import { parseContent } from "./onebot.ts";
import { compress, editSticker, stickers, thumbnail, type Segment } from "./media.ts";
import { forChat, sensitiveArt } from "./drawing.ts";
import { readOriginal } from "./drawing-archive.ts";
import { clean } from "./model.ts";
import { day } from "./store.ts";
import { recallKey } from "./recall.ts";
import { asksForSilence, correctsTurn, noMemory } from "./intent.ts";

type HistoryFilter = { term?: string; start?: string; end?: string; snapshot?: number; author?: string };

function midnight(value: string, nextDay = false) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error("请检查日期");
  const d = new Date(value + "T00:00:00");
  if (day(d.getTime()) !== value) throw Error("请检查日期");
  if (nextDay) d.setDate(d.getDate() + 1);
  return d.getTime();
}

type Line = {
  id: number;
  time: number;
  scope: string;
  from: "member" | "bot" | "me";
  author?: string;
  name: string;
  text: string;
  image: boolean;
  preview?: boolean;
};

type Artwork = { user: string; label: string; file?: string };
type Media = { scope: string; ref: string; at: number };
const drawingRows = " FROM drawings d JOIN chat_history h ON h.id=d.id " +
  "WHERE h.bot=? AND h.scope=? AND h.origin='bot' AND h.preview=0 ";
// 展示用的消息和模型上下文分开。图片只用会话和序号按需读取。
export class Inbox {
  private bot: Bot;
  private send: Send;
  private media = new Map<number, Media>();
  private get db() {
    return this.bot.db.db;
  }
  private get account() {
    return this.bot.c.bot;
  }
  private held = new Set<string>();
  private sending = new Set<string>();

  constructor(bot: Bot, send: Send) {
    this.bot = bot;
    this.send = send;
    for (const scope of this.scopes()) {
      if (bot.db.get(this.key(scope)) === "1") this.held.add(scope);
    }
  }
  private key(scope: string) {
    return "manual:" + this.bot.c.bot + ":" + scope;
  }
  private scopes() {
    const c = this.bot.c;
    return [...Array.from(c.groups, (id) => "g:" + id), ...Array.from(c.friends, (id) => "p:" + id)];
  }
  allowed(scope: string) {
    if (typeof scope !== "string") return false;
    const c = this.bot.c;
    return scope.startsWith("g:")
      ? c.groups.has(scope.slice(2))
      : scope.startsWith("p:") && c.friends.has(scope.slice(2));
  }
  manual(scope: string) {
    return this.held.has(scope);
  }
  setManual(scope: string, value: boolean) {
    if (!this.allowed(scope) || typeof value !== "boolean") throw Error("请检查会话");
    if (this.sending.has(scope)) throw Error("当前会话正在发送消息，请稍后再试");
    this.bot.db.set(this.key(scope), Number(value));
    if (value) this.held.add(scope);
    else this.held.delete(scope);
  }
  prune() {
    const cutoff = this.bot.now() - 30 * 60000;
    for (const [id, item] of this.media)
      if (item.at <= cutoff || !this.allowed(item.scope)) this.media.delete(id);
    for (const scope of this.held) {
      if (this.allowed(scope)) continue;
      this.held.delete(scope);
      this.bot.db.set(this.key(scope), 0);
    }
  }
  private append(
    scope: string,
    from: Line["from"],
    name: string,
    text: string,
    image: string | undefined,
    remote: string | null,
    time: number,
    preview = false,
    author?: string,
    excluded = false,
  ) {
    if (this.bot.stopped || !this.allowed(scope)) return false;
    if (author && time<=Number(this.bot.db.get(recallKey(this.account,scope,author)))) excluded=true;
    const body = image && from !== "member" ? (text ? text + " " : "") + "[图片]" : text;
    const line=body.replace(/^@\S+\s+/,"");
    const withdrawn=author && !excluded && !line.includes("[提及他人]") &&
      (noMemory.test(line) || asksForSilence(line,this.bot.c.aliases) || correctsTurn(line));
    const recall=withdrawn ? -2 : excluded ? -1 : 0;
    const row = this.db
      .prepare(
        `INSERT INTO chat_history(bot,scope,remote,time,origin,name,body,preview,author,recall)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(bot,scope,remote) DO NOTHING`,
      )
      .run(this.account, scope, remote, time, from, name, body, Number(preview),author??null,recall);
    if (!row.changes) {
      // 给补取时能核对原消息号、原文和时间的旧行补全作者，不覆盖已有归属或撤回标记。
      if (author && remote) this.db.prepare(`UPDATE chat_history SET author=?,recall=min(recall,?)
        WHERE bot=? AND scope=? AND remote=? AND origin='member' AND author IS NULL AND body=? AND abs(time-?)<=120000`)
        .run(author,recall,this.account,scope,remote,body,time);
      return false;
    }
    if (image) {
      this.media.set(Number(row.lastInsertRowid), { scope, ref: image, at: this.bot.now() });
      if (this.media.size > 48) this.media.delete(this.media.keys().next().value!);
    }
    return Number(row.lastInsertRowid);
  }
  private content(event: Pick<Event, "text" | "at" | "quote">) {
    return (
      (event.at ? "@" + this.bot.c.aliases[0] + " " : "") +
      (event.text || (event.quote ? "[回复]" : ""))
    );
  }
  receive(e: Event, raw: unknown) {
    const sender = (raw as { sender?: { card?: unknown; nickname?: unknown } }).sender;
    const name = clean(sender?.card, 32) || clean(sender?.nickname, 32) || e.user;
    return this.append(
      e.scope,
      "member",
      name,
      this.content(e),
      e.image,
      e.poke ? null : e.id.split(":").at(-1)!,
      e.time,
      false,
      e.user,
      !!(e.poke || e.quote || e.mention || this.bot.paused() || this.manual(e.scope)),
    );
  }
  private cursorKey(scope: string) {
    return "historyCursor:" + this.account + ":" + scope;
  }
  markRecall(ids:(number|undefined)[],accepted:boolean) {
    const valid=ids.filter((n):n is number=>!!n);
    if (!valid.length) return;
    this.db.prepare("UPDATE chat_history SET recall=? WHERE bot=? AND origin='member' AND recall>=0 AND id IN ("+
      valid.map(()=>"?").join(",")+")").run(accepted?1:-1,this.account,...valid);
  }
  forget(scope:string,user:string) {
    const removed = this.db.prepare("DELETE FROM drawings WHERE who=? AND id IN " +
      "(SELECT id FROM chat_history WHERE bot=? AND scope=?) RETURNING id").all(user,this.account,scope);
    for (const row of removed) this.media.delete(Number(row.id));
    this.bot.db.set(recallKey(this.account,scope,user),this.bot.now());
    this.db.prepare("UPDATE chat_history SET recall=-1 WHERE bot=? AND scope=? AND author=?")
      .run(this.account,scope,user);
  }
  // QQ 翻页只能从上次返回的那批消息继续。本地可能有更早的孤立记录。
  syncCursor(scope: string) {
    if (!this.allowed(scope)) return;
    const saved = this.bot.db.get(this.cursorKey(scope));
    if (saved) return JSON.parse(saved) as { remote: string; time: number; seq: number };
  }
  importMessages(
    scope: string,
    rows: unknown[],
    cursor?: { remote: string; time: number; seq: number },
  ) {
    if (this.bot.stopped || !this.allowed(scope)) throw Error("请检查会话");
    const target = scope.slice(2),
      group = scope.startsWith("g:");
    let added = 0,
      valid = 0;
    let first: { remote: string; time: number; seq: number } | undefined;
    this.db.exec("BEGIN");
    try {
      const ordered = rows
        .filter((r): r is Record<string, any> => !!r && typeof r === "object")
        .sort((a, b) => Number(a.time) - Number(b.time) || Number(a.real_seq) - Number(b.real_seq));
      for (const row of ordered) {
        const sender = String(row.user_id),
          own = sender === this.account;
        if (
          String(row.self_id) !== this.account ||
          !/^[1-9]\d{0,15}$/.test(sender) ||
          !/^-?\d{1,20}$/.test(String(row.message_id)) ||
          !Array.isArray(row.message) ||
          !Number.isSafeInteger(row.time) ||
          row.time <= 0
        )
          continue;
        if (group) {
          if (row.message_type !== "group" || String(row.group_id) !== target) continue;
        } else {
          if (
            row.message_type !== "private" ||
            (!own && sender !== target) ||
            (row.target_id != null && String(row.target_id) !== (own ? target : this.account))
          )
            continue;
        }
        const time = row.time < 1e12 ? row.time * 1000 : row.time;
        if (time > this.bot.now() + 120000) continue;
        valid++;
        const remote = String(row.message_id);
        const seq = Number.isSafeInteger(Number(row.real_seq)) ? Number(row.real_seq) : 0;
        if (!first || time < first.time || (time === first.time && seq < first.seq))
          first = { remote, time, seq };
        const event = parseContent(this.bot.c, scope, row.message);
        const name = own
          ? "我"
          : clean(row.sender?.card, 32) || clean(row.sender?.nickname, 32) || sender;
        if (
          this.append(
            scope,
            own ? "me" : "member",
            name,
            this.content(event) || "[其他消息]",
            undefined,
            String(row.message_id),
            time,
            false,
            own ? undefined : sender,
            !!event.quote,
          )
        )
          added++;
      }
      const advanced =
        !!first &&
        (!cursor ||
          (first.remote !== cursor.remote &&
            (first.time < cursor.time ||
              (first.time === cursor.time && (!first.seq || !cursor.seq || first.seq < cursor.seq)))));
      if (advanced) this.bot.db.set(this.cursorKey(scope), JSON.stringify(first));
      this.db.exec("COMMIT");
      return { added, valid, advanced };
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  clear(scope: string) {
    if (!this.allowed(scope)) return;
    this.db.prepare("DELETE FROM chat_history WHERE bot=? AND scope=?").run(this.account, scope);
    this.bot.db.set(this.cursorKey(scope), "");
    for (const [id, item] of this.media) if (item.scope === scope) this.media.delete(id);
  }
  private line(row: Record<string, unknown>, archive = false): Line {
    const id = Number(row.id), text = String(row.body);
    const image = !archive && (this.media.has(id) || (row.origin === "bot" && text.endsWith("[图片]") &&
      !!this.drawing(String(row.scope), id)?.file));
    return {
      id,
      scope: String(row.scope),
      time: Number(row.time),
      from: row.origin as Line["from"],
      ...(row.origin === "member" && String(row.scope).startsWith("g:") && row.author
        ? { author: String(row.author) } : {}),
      name: String(row.name),
      preview: !!row.preview,
      image,
      text: image && row.origin !== "member" ? text.replace(/ ?\[图片\]$/, "") : text,
    };
  }
  context(scope: string, id: number) {
    if (!this.allowed(scope) || !Number.isSafeInteger(id)) throw Error("请检查会话和消息");
    const sql = "SELECT * FROM chat_history WHERE bot=? AND scope=?";
    const match = this.db.prepare(sql + " AND id=?").get(this.account, scope, id);
    if (!match) throw Error("请检查历史记录是否已清空");
    const args = [this.account, scope, match.time, id];
    const before = this.db
      .prepare(sql + " AND (time,id)<(?,?) ORDER BY time DESC,id DESC LIMIT 5")
      .all(...args);
    const after = this.db.prepare(sql + " AND (time,id)>(?,?) ORDER BY time,id LIMIT 5").all(...args);
    return { lines: [...before.reverse(), match, ...after].map((x) => this.line(x, true)) };
  }
  page(scope: string, before?: number, filter?: HistoryFilter) {
    if (!this.allowed(scope)) return { lines: [], more: false };
    let where = "bot=? AND scope=?";
    const params: (string | number)[] = [this.account, scope];
    let meta;
    if (filter !== undefined) {
      if (!filter || typeof filter !== "object" || Array.isArray(filter)) throw Error("请检查搜索条件");
      const { term = "", start = "", end = "" } = filter;
      if (typeof term !== "string" || term.length > 100 || term.includes("\0"))
        throw Error("请检查关键词，最多 100 字");
      const from = start === "" ? 0 : midnight(start);
      const until = end === "" ? Number.MAX_SAFE_INTEGER : midnight(end, true);
      if (from >= until) throw Error("请检查起止日期，开始日期不能晚于结束日期");
      // 固定本次搜索的上界，翻页途中到达的新消息留到刷新时再显示。
      const snapshot =
        filter.snapshot ??
        Number(
          this.db
            .prepare("SELECT coalesce(max(id),0) AS last FROM chat_history WHERE bot=? AND scope=?")
            .get(...params)?.last,
        );
      if (!Number.isSafeInteger(snapshot) || snapshot < 0) throw Error("请检查历史记录页码");
      where += " AND time>=? AND time<? AND id<=?";
      params.push(from, until, snapshot);
      if (filter.author !== undefined) {
        if (!scope.startsWith("g:") || typeof filter.author !== "string" || !/^[1-9]\d{0,15}$/.test(filter.author))
          throw Error("请检查群友 QQ 号");
        where += " AND origin='member' AND author=?";
        params.push(filter.author);
      }
      if (term.trim()) {
        where += " AND (instr(lower(body),lower(?))>0 OR instr(lower(name),lower(?))>0)";
        params.push(term.trim(), term.trim());
      }
      const total = Number(
        this.db.prepare("SELECT count(*) AS n FROM chat_history WHERE " + where).get(...params)?.n,
      );
      meta = { total, snapshot, through: this.syncCursor(scope)?.time };
    }
    const cursor =
      before &&
      this.db
        .prepare("SELECT time FROM chat_history WHERE bot=? AND scope=? AND id=?")
        .get(this.account, scope, before);
    if (before && !cursor) throw Error("请检查历史记录是否已清空");
    const rows = this.db
      .prepare(
        `SELECT * FROM chat_history WHERE ${where} AND (time,id)<(?,?)
      ORDER BY time DESC,id DESC LIMIT 81`,
      )
      .all(...params, cursor ? cursor.time : Number.MAX_SAFE_INTEGER, before || 0);
    return {
      ...meta,
      lines: rows
        .slice(0, 80)
        .reverse()
        .map((x) => this.line(x, !!filter)),
      more: rows.length > 80,
    };
  }
  latestGroup() {
    const last = this.db.prepare(
      "SELECT time,id FROM chat_history WHERE bot=? AND scope=? ORDER BY time DESC,id DESC LIMIT 1",
    );
    let latest = "", time = -1, row = -1;
    for (const id of this.bot.c.groups) {
      const item = last.get(this.account, "g:" + id);
      if (item && (Number(item.time) > time || (Number(item.time) === time && Number(item.id) > row))) {
        latest = id;
        time = Number(item.time);
        row = Number(item.id);
      }
    }
    return latest;
  }
  groupPreview(scope: string, now: number, showText: boolean) {
    if (!this.allowed(scope) || !scope.startsWith("g:")) throw Error("请选择已启用的群");
    const start = new Date(now).setHours(0, 0, 0, 0);
    const today = this.db.prepare(
      "SELECT count(*) AS n FROM chat_history WHERE bot=? AND scope=? AND time>=? AND time<=?",
    ).get(this.account, scope, start, now)?.n;
    const lines = showText ? this.db.prepare(
      "SELECT * FROM chat_history WHERE bot=? AND scope=? ORDER BY time DESC,id DESC LIMIT 4",
    ).all(this.account, scope).reverse().map(row => {
      const line = this.line(row, true);
      return { ...line, text: line.text.slice(0, 160) };
    }) : [];
    return { today, lines, manual: this.manual(scope) };
  }
  // 本机通讯录只按有明确发送者的记录补充群名片，不能把同名发言归入档案。
  directory(scope: string, now: number) {
    if (!this.allowed(scope) || !scope.startsWith("g:")) throw Error("请选择已启用的群");
    const { roster } = this.bot.relationships.roster(scope, now);
    const members = new Map(roster.map(m => [m.id, {
      id: m.id, name: m.name, display: m.display, card: "", known: true,
      last: m.last, active: Math.max(m.last, m.seen ?? 0), count: m.count,
      affection: m.affection, stage: m.stage,
    }]));
    const rows = this.db.prepare(`
      SELECT author,name,time FROM chat_history AS m WHERE m.id IN (
        SELECT (SELECT id FROM chat_history
          WHERE bot=$bot AND scope=$scope AND author=a.author AND origin='member'
          ORDER BY time DESC,id DESC LIMIT 1)
        FROM (SELECT DISTINCT author FROM chat_history
          WHERE bot=$bot AND scope=$scope AND author IS NOT NULL) AS a
      )`).all({ $bot: this.account, $scope: scope });
    for (const row of rows) {
      const id = String(row.author);
      if (!/^[1-9]\d{0,15}$/.test(id) || id === this.account) continue;
      const card = String(row.name).slice(0, 60);
      const m = members.get(id);
      if (m) {
        m.card = card;
        m.active = Math.max(m.active, Number(row.time));
      } else members.set(id, {
        id, name: "", card, known: false, count: 0, last: 0, active: Number(row.time),
        stage: undefined, affection: undefined, display: undefined,
      });
    }
    return [...members.values()].sort((a,b) => b.active - a.active || b.count - a.count);
  }
  read(scope: string) {
    this.prune();
    const last = this.db.prepare(
      "SELECT * FROM chat_history WHERE bot=? AND scope=? ORDER BY time DESC,id DESC LIMIT 1",
    );
    const peer = this.db.prepare(
      "SELECT name FROM chat_history WHERE bot=? AND scope=? AND origin='member' ORDER BY time DESC,id DESC LIMIT 1",
    );
    const rooms = this.scopes().map((key) => {
      const id = key.slice(2),
        group = key.startsWith("g:");
      const name = group ? this.bot.c.rules.get(id)?.name : peer.get(this.account, key)?.name;
      const row = last.get(this.account, key);
      return {
        scope: key,
        name: name || (group ? "QQ群 " : "QQ ") + id,
        manual: this.manual(key),
        last: row && this.line(row),
      };
    });
    rooms.sort(
      (a, b) => (b.last?.time ?? 0) - (a.last?.time ?? 0) || (b.last?.id ?? 0) - (a.last?.id ?? 0),
    );
    const selected = scope || rooms[0]?.scope || "";
    return { rooms, selected, ...this.page(selected) };
  }
  async picture(scope: string, id: number) {
    this.prune();
    const item = this.media.get(id);
    if (!item) {
      const bytes = await this.original(scope, id);
      const image = bytes && await forChat(bytes).catch(() => undefined);
      if (image && this.drawing(scope, id))
        return "data:image/jpeg;base64," + image;
      return;
    }
    if (item.scope !== scope) return;
    const url = item.ref.startsWith("data:") ? item.ref : await thumbnail(item.ref);
    if (this.allowed(scope) && this.media.get(id) === item) return url;
  }
  // 只读已确认送达的作品。精确引用可跨重启，省略引用时只找本人半小时内的作品。
  drawing(scope: string, ref: number | string, user?: string) {
    if (this.bot.stopped || this.bot.c.dry || !this.allowed(scope)) return;
    const exact = typeof ref === "number" ? "d.id=?" : ref ? "h.remote=?" : undefined;
    if (!exact && !user) return;
    const row = this.db.prepare("SELECT d.*" + drawingRows + "AND " +
      (exact ?? "d.who=? AND h.time>? ORDER BY d.id DESC LIMIT 1"))
      .get(this.account, scope, ...(exact ? [ref] : [user!, this.bot.now() - 1800000]));
    if (!row) return;
    const id = Number(row.id), cached = this.media.get(id);
    if (!row.file && (!cached || cached.at <= this.bot.now() - 1800000)) return;
    return { id, label: String(row.label), file: row.file ? String(row.file) : undefined,
      saved: row.saved ? String(row.saved) : undefined, automatic: row.automatic === 1 };
  }
  album(scope: string, before = Number.MAX_SAFE_INTEGER) {
    if (this.bot.c.dry || !this.allowed(scope) || !Number.isSafeInteger(before) || before <= 0)
      throw Error("请检查会话和画册页码");
    const rows = this.db.prepare("SELECT d.id,d.label,d.saved,d.automatic,h.time" + drawingRows +
      "AND d.file IS NOT NULL AND d.id<? ORDER BY d.id DESC LIMIT 13").all(this.account, scope, before);
    return { items: rows.slice(0,12), more: rows.length > 12 };
  }
  async original(scope: string, id: number) {
    const source = this.drawing(scope, id);
    if (!source?.file) return;
    const data = await readOriginal(this.bot.db.drawingsDir, source.file);
    if (data && this.drawing(scope,id)?.file === source.file) return data;
  }
  // 只取本会话确认送达的手绘作品，不把原图、文件路径或 QQ 消息号传给聊天模型。
  async drawingThumbnail(scope: string, id: number) {
    const entry = this.drawing(scope, id);
    if (!entry) return;
    const cached = this.media.get(id);
    const bytes = cached?.scope === scope && cached.at > this.bot.now() - 1800000 &&
      cached.ref.startsWith("data:image/jpeg;base64,")
      ? Buffer.from(cached.ref.split(",")[1],"base64") : await this.original(scope, id);
    const thumbnail = bytes && await compress(bytes, 768).catch(() => undefined);
    if (thumbnail && this.drawing(scope, id)) return thumbnail;
  }
  async saveDrawing(scope: string, id: number, name: string, valid: () => boolean, automatic = false) {
    const a = this.drawing(scope, id);
    if (!a || !valid()) throw Error("当前会话没有这张可收藏的画");
    if (a.saved) return a.saved;
    const label = name.trim() || a.label;
    if (sensitiveArt.test(label.normalize("NFKC"))) throw Error("请检查表情名称，避免隐私信息");
    const url = await this.picture(scope, id);
    if (!url?.startsWith("data:image/jpeg;base64,")) throw Error("请检查原图是否还在画册中");
    const image = url.split(",")[1];
    await editSticker(this.bot.artDir, label, image, () => {
      const current = this.drawing(scope, id);
      return !!current && !current.saved && valid() &&
        (!automatic || !this.bot.art.some(item => item.seg.data.file === "base64://" + image));
    });
    this.db.prepare("UPDATE drawings SET saved=?,automatic=? WHERE id=?").run(label,Number(automatic),id);
    this.bot.art = stickers(this.bot.artDir);
    return label;
  }
  stickerRemoved(filename: string) {
    this.db.prepare("UPDATE drawings SET saved=NULL,automatic=0 WHERE saved||'.jpeg'=?").run(filename);
  }
  async deliver(scope: string, parts: Segment[], from: "me" | "bot", drawing?: Artwork) {
    if (this.bot.stopped || !this.allowed(scope) || this.manual(scope) !== (from === "me")) return;
    if (parts.some((part, i) => part.type !== "image" && part.type !== "text" &&
        !(part.type === "reply" && i === 0 && parts.length > 1 && from === "bot" &&
          scope.startsWith("g:") && /^-?\d{1,20}$/.test(String(part.data.id))))) return;
    // 手动预览只出现在当前会话，避免进入控制台或全局预览条。
    const result = from === "me" && this.bot.c.dry ? "preview" : await this.send(scope, parts);
    if (!result) return;
    let text = "",
      image: string | undefined;
    for (const part of parts) {
      if (part.type === "text") text += part.data.text;
      if (part.type === "image") image = imageData(part);
    }
    const id = this.append(
      scope,
      from,
      from === "me" ? "我" : this.bot.c.aliases[0],
      text,
      image,
      this.bot.c.dry ? null : result,
      this.bot.now(),
      this.bot.c.dry,
    );
    if (id && image && drawing && from === "bot" && !this.bot.c.dry)
      this.db.prepare("INSERT INTO drawings(id,who,file,label) VALUES(?,?,?,?)")
        .run(id, drawing.user, drawing.file ?? null, drawing.label);
    return result;
  }
  async post(scope: string, input: { text?: unknown; image?: unknown; sticker?: unknown }) {
    if (!this.manual(scope) || this.sending.has(scope)) throw Error("请检查接管状态或等待发送完成");
    this.sending.add(scope);
    try {
      const parts: Segment[] = [];
      if (typeof input.text === "string" && input.text.trim()) {
        if (input.text.length > 1000) throw Error("请检查消息长度");
        const text = clean(input.text, 1000);
        if (text) parts.push({ type: "text", data: { text } });
      }
      if (input.sticker !== undefined) {
        const item = this.bot.art.find((a) => a.label === input.sticker && a.seg.type === "image");
        if (!item || input.image !== undefined) throw Error("请检查表情是否仍在图库");
        parts.push(item.seg);
      } else if (input.image !== undefined) {
        if (typeof input.image !== "string" || input.image.length > 2796204)
          throw Error("请检查图片大小");
        const bytes = Buffer.from(input.image, "base64");
        const url = bytes.length <= 2097152 && (await compress(bytes, 1600).catch(() => null));
        if (!url) throw Error("请检查图片格式和大小");
        parts.push({ type: "image", data: { file: "base64://" + url.split(",")[1] } });
      }
      if (!parts.length) throw Error("请填写消息或选择图片");
      return await this.deliver(scope, parts, "me");
    } finally {
      this.sending.delete(scope);
    }
  }
}

export function imageData(part: Segment) {
  const raw = String(part.data.file).slice("base64://".length);
  const type = raw.startsWith("iVBOR")
    ? "png"
    : raw.startsWith("R0lG")
      ? "gif"
      : raw.startsWith("UklGR")
        ? "webp"
        : "jpeg";
  return "data:image/" + type + ";base64," + raw;
}
