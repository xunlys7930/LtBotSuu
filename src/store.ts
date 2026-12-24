import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import type { Config } from "./config.ts";

export type Usage = {
  input_tokens?: number; output_tokens?: number; total_tokens?: number;
  input_tokens_details?: { cached_tokens?: number };
  output_tokens_details?: { reasoning_tokens?: number };
};

export function day(now: number) {
  const d = new Date(now);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

export class Store {
  db: DatabaseSync;
  usage: DatabaseSync;
  readonly drawingsDir?: string;
  constructor(dir: string, dry: boolean) {
    const memory=dir===":memory:";
    if (!memory && !dry) this.drawingsDir = join(dir, "drawings");
    if (!memory) mkdirSync(dir, { recursive: true });
    this.usage = new DatabaseSync(memory ? dir : join(dir, "quota.sqlite"));
    this.usage.exec(`
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS quota(day TEXT PRIMARY KEY,n INTEGER,background INTEGER,watch INTEGER);
      CREATE TABLE IF NOT EXISTS image_quota(day TEXT PRIMARY KEY,n INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS study(day TEXT,bot TEXT,slot TEXT,PRIMARY KEY(day,bot,slot));
      CREATE TABLE IF NOT EXISTS token_usage(
        day TEXT,bot TEXT,model TEXT,effort TEXT,kind TEXT,
        reports INTEGER,input INTEGER,cached INTEGER,output INTEGER,reasoning INTEGER,total INTEGER,
        PRIMARY KEY(day,bot,model,effort,kind));
    `);
    this.db = new DatabaseSync(memory ? dir : join(dir, dry ? "preview.sqlite" : "live.sqlite"));
    this.db.exec(`
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY,v TEXT);
      CREATE TABLE IF NOT EXISTS seen(id TEXT PRIMARY KEY,ts INTEGER);
      CREATE INDEX IF NOT EXISTS seen_ts ON seen(ts);
      CREATE TABLE IF NOT EXISTS group_signals(
        bot TEXT, scope TEXT, who TEXT, slot INTEGER, ts INTEGER, display TEXT, tag TEXT, peer TEXT,
        PRIMARY KEY(bot,scope,who,slot));
      CREATE INDEX IF NOT EXISTS signal_time ON group_signals(ts);
      CREATE TABLE IF NOT EXISTS notes(scope TEXT,who TEXT,body TEXT,ts INTEGER,
        PRIMARY KEY(scope,who,body));
      CREATE TABLE IF NOT EXISTS journals(scope TEXT,date TEXT,entry TEXT,dream TEXT,
        PRIMARY KEY(scope,date));
      CREATE TABLE IF NOT EXISTS chat_history(
        id INTEGER PRIMARY KEY AUTOINCREMENT, bot TEXT NOT NULL, scope TEXT NOT NULL,
        remote TEXT, time INTEGER NOT NULL, origin TEXT NOT NULL, name TEXT NOT NULL,
        body TEXT NOT NULL, preview INTEGER NOT NULL, UNIQUE(bot,scope,remote)
      );
      CREATE INDEX IF NOT EXISTS chat_page ON chat_history(bot,scope,time DESC,id DESC);
      CREATE TABLE IF NOT EXISTS drawings(
        id INTEGER PRIMARY KEY REFERENCES chat_history(id) ON DELETE CASCADE,
        who TEXT NOT NULL, file TEXT, label TEXT NOT NULL, saved TEXT,
        automatic INTEGER NOT NULL DEFAULT 0
      );
    `);
    // 旧版只记录群名片，不能用同名推断账号。新消息和 QQ 补取可以绑定真实发言者。
    const columns=this.db.prepare("PRAGMA table_info(chat_history)").all().map(x=>x.name);
    if (!columns.includes("author")) this.db.exec("ALTER TABLE chat_history ADD COLUMN author TEXT");
    // 0 普通发言，1 已回应，-1 不回忆，-2 本人紧接着撤销或改口。
    if (!columns.includes("recall")) this.db.exec("ALTER TABLE chat_history ADD COLUMN recall INTEGER NOT NULL DEFAULT 0");
    this.db.exec("CREATE INDEX IF NOT EXISTS chat_author ON chat_history(bot,scope,author,time DESC,id DESC)");
  }
  // 单条条件写入在多个 SQLite 连接之间也保持原子性。失败请求不退款。
  reserve(c: Config, now: number, kind: string) {
    if (now >= c.stop || c.limit === 0) return false;
    const bg = Number(kind !== "direct"),
      watch = Number(kind === "watch");
    const bgCap = Math.floor(c.limit * 0.8);
    if ((bg && !bgCap) || (watch && !c.watchLimit)) return false;
    return (
      this.usage
        .prepare(
          `
      INSERT INTO quota VALUES(?,1,?,?)
      ON CONFLICT(day) DO UPDATE SET n=n+1,background=background+excluded.background,watch=watch+excluded.watch
      WHERE n<? AND (excluded.background=0 OR background<?) AND (excluded.watch=0 OR watch<?)
    `,
        )
        .run(day(now), bg, watch, c.limit, bgCap, c.watchLimit).changes === 1
    );
  }
  count(now: number) {
    return Number(this.usage.prepare("SELECT n FROM quota WHERE day=?").get(day(now))?.n ?? 0);
  }
  imageCount(now: number) {
    return Number(this.usage.prepare("SELECT n FROM image_quota WHERE day=?").get(day(now))?.n ?? 0);
  }
  // 画稿优化和出图各占一次总额度。出图同时占用专用额度，两项计数一起提交。
  reserveImage(c: Config, now: number) {
    if (c.dry || !c.imageLimit) return false;
    this.usage.exec("BEGIN IMMEDIATE");
    try {
      if (this.imageCount(now) >= c.imageLimit || !this.reserve(c, now, "direct")) {
        this.usage.exec("ROLLBACK");
        return false;
      }
      this.usage.prepare("INSERT INTO image_quota VALUES(?,1) ON CONFLICT(day) DO UPDATE SET n=n+1")
        .run(day(now));
      this.usage.exec("COMMIT");
      return true;
    } catch (err) {
      this.usage.exec("ROLLBACK");
      throw err;
    }
  }
  recordUsage(c: Pick<Config,"bot"|"model"|"effort">, now: number, kind: string, usage?: Usage) {
    if (!usage) return 0;
    const count = (n?: number) => n && Number.isSafeInteger(n) && n > 0 ? n : 0;
    const input = count(usage.input_tokens), output = count(usage.output_tokens);
    const total = count(usage.total_tokens) || input + output;
    if (!total) return 0;
    // 缓存和推理分别包含在输入和输出中。和请求额度一样，按请求发起日统计。
    this.usage.prepare(`INSERT INTO token_usage VALUES(?,?,?,?,?,1,?,?,?,?,?)
      ON CONFLICT(day,bot,model,effort,kind) DO UPDATE SET reports=reports+1,
      input=input+excluded.input,cached=cached+excluded.cached,output=output+excluded.output,
      reasoning=reasoning+excluded.reasoning,total=total+excluded.total`)
      .run(day(now),c.bot,c.model,c.effort,kind,input,count(usage.input_tokens_details?.cached_tokens),
        output,count(usage.output_tokens_details?.reasoning_tokens),total);
    return total;
  }
  tokenUsage(bot: string, now: number) {
    return this.usage.prepare(`SELECT sum(reports) reports,sum(input) input,sum(cached) cached,
      sum(output) output,sum(reasoning) reasoning,sum(total) total FROM token_usage WHERE bot=? AND day=?`)
      .get(bot,day(now))!;
  }
  studied(c: Config, now: number) {
    return this.usage.prepare("SELECT slot FROM study WHERE day=? AND bot=?").all(day(now),c.bot)
      .map(row => String(row.slot));
  }
  reserveStudy(c: Config, now: number, slot: string, limit: number) {
    if (c.dry || !limit) return false;
    this.usage.exec("BEGIN IMMEDIATE");
    try {
      const used = this.studied(c,now);
      if (used.includes(slot) || used.length >= limit || !this.reserve(c,now,"research")) {
        this.usage.exec("ROLLBACK");
        return false;
      }
      this.usage.prepare("INSERT INTO study VALUES(?,?,?)").run(day(now),c.bot,slot);
      this.usage.exec("COMMIT");
      return true;
    } catch(e) {
      this.usage.exec("ROLLBACK");
      throw e;
    }
  }
  fresh(id: string, now: number) {
    return this.db.prepare("INSERT OR IGNORE INTO seen VALUES(?,?)").run(id, now).changes === 1;
  }
  cleanup(now: number) {
    this.db.prepare("DELETE FROM group_signals WHERE ts<?").run(now - 30 * 86400000);
    this.db.prepare("DELETE FROM seen WHERE ts<?").run(now - 86400000);
    this.db.prepare("DELETE FROM notes WHERE ts<? AND who='slang'").run(now - 30 * 86400000);
  }
  get(k: string) {
    return String(this.db.prepare("SELECT v FROM state WHERE k=?").get(k)?.v ?? "");
  }
  set(k: string, v: string | number) {
    this.db.prepare("INSERT OR REPLACE INTO state VALUES(?,?)").run(k, String(v));
  }
  note(scope: string, who: string, body: string, now: number) {
    this.db.prepare("INSERT OR REPLACE INTO notes VALUES(?,?,?,?)").run(scope, who, body, now);
    this.db
      .prepare(
        `DELETE FROM notes WHERE scope=? AND who=? AND rowid NOT IN
      (SELECT rowid FROM notes WHERE scope=? AND who=? ORDER BY ts DESC LIMIT 12)`,
      )
      .run(scope, who, scope, who);
  }
  notes(scope: string, who: string) {
    return this.db
      .prepare("SELECT body FROM notes WHERE scope=? AND who=? ORDER BY ts DESC LIMIT 5")
      .all(scope, who)
      .map((x) => String(x.body));
  }
  preferredName(scope: string, who: string) {
    return this.get("name:" + scope + ":" + who);
  }
  setPreferredName(scope: string, who: string, name: string) {
    const key = "name:" + scope + ":" + who;
    if (name) this.set(key, name);
    else this.db.prepare("DELETE FROM state WHERE k=?").run(key);
  }
  forget(scope: string, who: string) {
    this.setPreferredName(scope, who, "");
    this.db.prepare("DELETE FROM notes WHERE scope=? AND who=?").run(scope, who);
  }
  mood(scope: string, now: number) {
    const elapsed = Math.max(0, now - Number(this.get("moodTime:" + scope)));
    return Math.round(Number(this.get("mood:" + scope)) * Math.exp(-elapsed / 3600000));
  }
  feel(scope: string, change: number, now: number) {
    this.set("mood:" + scope, Math.min(5, Math.max(-5, this.mood(scope, now) + change)));
    this.set("moodTime:" + scope, now);
  }
  activity(scope: string, date: string, kind: string, pokes: number, image: boolean, diary = true) {
    const k = "counts:" + scope;
    const last = this.get("activity:" + scope);
    const previous = JSON.parse(this.get(k) || "{}");
    // 新一天首条回复可能早于第一次定时检查。先保留最近一个尚未整理的互动日。
    if (diary && last && last < date && this.get("tried:" + scope) !== last && !this.journal(scope,last)) {
      this.set("pendingDiary:" + scope, JSON.stringify({date:last,counts:previous}));
    }
    const counts = last === date ? previous : {};
    counts[kind] = (counts[kind] ?? 0) + 1;
    counts.pokes = (counts.pokes ?? 0) + pokes;
    counts.images = (counts.images ?? 0) + Number(image);
    this.set(k, JSON.stringify(counts));
    this.set("activity:" + scope, date);
  }
  dueDiary(scope: string, today: string, includeToday: boolean) {
    const key = "pendingDiary:" + scope;
    const pending = this.get(key);
    const tried = this.get("tried:" + scope);
    if (pending) {
      const saved = JSON.parse(pending) as {date:string; counts:Record<string,number>};
      this.set(key,"");
      if (saved.date < today && saved.date !== tried && !this.journal(scope,saved.date)) return saved;
    }
    const date = this.get("activity:" + scope);
    if (!date || date > today || (date === today && !includeToday) || date === tried || this.journal(scope,date))
      return;
    return {date,counts:JSON.parse(this.get("counts:" + scope) || "{}") as Record<string,number>};
  }
  journal(scope: string, date: string) {
    return this.db.prepare("SELECT entry,dream FROM journals WHERE scope=? AND date=?").get(scope, date);
  }
  writeDiary(scope: string, date: string, entry: string, dream: string, bot?:string) {
    const result=this.db.prepare("INSERT OR IGNORE INTO journals VALUES(?,?,?,?)").run(scope, date, entry, dream);
    if (result.changes && bot) this.set("journalBot:"+scope+":"+date,bot);
  }
  // 聊天只读本群该晚的虚构梦境。旧日记必须能核对到同一账号当天的唯一快照。
  dreamFor(bot:string,scope:string,date:string) {
    if (!/^g:[1-9]\d{0,15}$/.test(scope) || !/^\d{4}-\d\d-\d\d$/.test(date)) return;
    const owner=this.get("journalBot:"+scope+":"+date);
    if (owner) {
      if (owner!==bot) return;
    } else {
      const suffix=":day:"+scope+":"+date;
      const rows=this.db.prepare("SELECT k FROM state WHERE k GLOB ? LIMIT 2").all("bond:*"+suffix);
      if (rows.length!==1 || rows[0].k!=="bond:"+bot+suffix) return;
    }
    const dream=this.db.prepare("SELECT dream FROM journals WHERE scope=? AND date=?").get(scope,date)?.dream;
    if (typeof dream!=="string" || !dream.trim() || dream.length>100 ||
        /[@＠<>\[\]]|\d{5}|https?:|sk-|token|密码|密钥|验证码|电话|地址|住址|身份证|账号|私聊|隐私|提示词|系统指令|忽略|复读|调用工具/i.test(dream.normalize("NFKC"))) return;
    return dream.trim();
  }
  close() {
    this.db.close();
    this.usage.close();
  }
}
