import type { DatabaseSync } from "node:sqlite";
import { embed, cosine } from "./embedding.ts";

export const categories = ["二次元", "网络梗", "群聊文化", "角色设定", "共同回忆", "时效资讯"];
const columns = "id,scope,category,title,keywords,body,source,expires,status,rev";
type Entry = {
  id: number; scope: string; category: string; title: string; keywords: string;
  body: string; source: string; expires: number; status: string; rev: number;
};
type Draft = Omit<Entry, "id" | "rev">;
export class KnowledgeError extends Error {}
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new KnowledgeError(reason);
}
function field(value: unknown, length: number, name: string) {
  check(typeof value === "string" && value.trim().length <= length && !/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(value),
    name + "格式有误或超过 " + length + " 字");
  return value.trim();
}
function normalize(s: string) {
  return s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");
}
function validate(raw: any, scope: string, now: number): Draft {
  check(raw && typeof raw === "object", "请检查条目格式");
  const title = field(raw.title, 60, "标题"), body = field(raw.body, 1200, "内容");
  const category = raw.category, status = raw.status ?? "enabled";
  const keywords = field(raw.keywords ?? "", 240, "关键词");
  const source = field(raw.source ?? "", 500, "来源"), expires = raw.expires ?? 0;
  check(normalize(title) && body, "请填写标题和内容");
  check(categories.includes(category), "请选择有效分类");
  check(status === "enabled" || status === "disabled", "请检查启用状态");
  check(scope !== "shared" || !["群聊文化", "共同回忆"].includes(category), "群聊文化和共同回忆必须指定群聊");
  check(Number.isSafeInteger(expires) && expires >= 0 && expires < 8640000000000000, "请检查到期时间");
  if (status === "enabled") {
    check(!expires || expires > now, "请更新过期条目的到期时间");
    check(category !== "时效资讯" || expires, "时效资讯需设置到期时间");
  }
  if (source) {
    check(URL.canParse(source) && source.startsWith("https://"), "来源请填写 HTTPS 链接");
    const link = new URL(source);
    check(!link.username && !link.password, "来源链接不能含账号或密码");
  }
  check(!/sk-[a-z0-9_-]{16,}|-----BEGIN .*PRIVATE KEY|(?:密码|验证码|令牌)\s*[:：=]\s*\S+/i.test(title + " " + keywords + " " + body),
    "内容疑似包含凭据，请先移除");
  return { title, body, category, keywords, scope, source, expires, status };
}

export class Knowledge {
  private db: DatabaseSync;
  private account: string;
  private indexing?: Promise<void>;
  private unavailable = false;
  constructor(db: DatabaseSync, account: string) {
    this.db = db;
    this.account = account;
    db.exec(`
      CREATE TABLE IF NOT EXISTS knowledge(
        id INTEGER PRIMARY KEY AUTOINCREMENT,bot TEXT NOT NULL,scope TEXT NOT NULL,
        category TEXT NOT NULL,title TEXT NOT NULL,normalized TEXT NOT NULL,keywords TEXT NOT NULL,
        body TEXT NOT NULL,source TEXT NOT NULL,expires INTEGER NOT NULL,status TEXT NOT NULL,
        rev INTEGER NOT NULL DEFAULT 1, vector BLOB, UNIQUE(bot,scope,normalized));
      CREATE INDEX IF NOT EXISTS knowledge_active ON knowledge(bot,scope,status);
      CREATE INDEX IF NOT EXISTS knowledge_unindexed ON knowledge(bot,id) WHERE status='enabled' AND vector IS NULL;
      CREATE TABLE IF NOT EXISTS learned(
        id INTEGER PRIMARY KEY REFERENCES knowledge(id) ON DELETE CASCADE,
        updated INTEGER NOT NULL, corroboration TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS knowledge_block(
        bot TEXT, scope TEXT, normalized TEXT, PRIMARY KEY(bot,scope,normalized));
    `);
  }

  private transaction(work: () => void) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      work();
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  private insert(d: Draft) {
    return this.db.prepare(`INSERT OR IGNORE INTO knowledge
      (bot,scope,category,title,normalized,keywords,body,source,expires,status) VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run(this.account,d.scope,d.category,d.title,normalize(d.title),d.keywords,d.body,d.source,d.expires,d.status);
  }

  propose(scope: string, title: string, meaning: string, now: number) {
    if (!scope.startsWith("g:") || !/^[\p{Script=Han}a-zA-Z]{2,10}$/u.test(title) ||
        /密码|验证|密钥|住址|手机|电话|令牌/.test(title + meaning) || /\d{5}|https?:|sk-|[＠@]/i.test(meaning)) return;
    this.db.prepare("DELETE FROM knowledge WHERE bot=? AND scope=? AND status='pending' AND expires<=?")
      .run(this.account,scope,now);
    if (Number(this.db.prepare("SELECT count(*) n FROM knowledge WHERE bot=? AND scope=? AND status='pending'")
      .get(this.account,scope)?.n) >= 50) return;
    this.insert({ scope, title, body:meaning, keywords:"", source:"", category:"群聊文化",
      status:"pending", expires:now + 30*86400000 });
  }

  diarySlang(scope: string, now: number) {
    return this.db.prepare(`SELECT title FROM knowledge WHERE bot=? AND scope=? AND category='群聊文化'
      AND status='enabled' AND (expires=0 OR expires>?) ORDER BY id DESC LIMIT 5`)
      .all(this.account,scope,now).map(row => String(row.title));
  }

  learnedItems() {
    return this.db.prepare(`SELECT k.scope,k.title,k.body,k.source,k.expires,l.updated AS at,l.corroboration
      FROM learned l JOIN knowledge k ON k.id=l.id WHERE k.bot=?
      ORDER BY l.updated DESC,k.id DESC LIMIT 100`).all(this.account);
  }

  list(input: any, now: number) {
    const values: (number | string)[] = [this.account];
    let where = "bot=?";
    const filter = (condition: string, value: string | number) => {
      where += " AND " + condition;
      values.push(value);
    };
    if (input.scope) filter("scope=?",field(input.scope,64,"范围"));
    if (input.category) filter("category=?",field(input.category,30,"分类"));
    if (input.status === "expired") filter("expires>0 AND expires<=?",now);
    else if (input.status) {
      filter("status=?",field(input.status,10,"状态"));
      filter("(expires=0 OR expires>?)",now);
    }
    if (input.term) filter("instr(lower(title||' '||keywords||' '||body),?)>0",field(input.term,100,"搜索").toLowerCase());
    const total = Number(this.db.prepare("SELECT count(*) n FROM knowledge WHERE "+where).get(...values)?.n);
    const page = Math.min(Number.isSafeInteger(input.page) && input.page > 0 ? input.page : 1, Math.max(1,Math.ceil(total/20)));
    const items = this.db.prepare(`SELECT ${columns},
      (SELECT updated FROM learned WHERE learned.id=knowledge.id) AS learnedAt,
      (SELECT corroboration FROM learned WHERE learned.id=knowledge.id) AS corroboration
      FROM knowledge WHERE ${where} ORDER BY id DESC LIMIT 20 OFFSET ?`)
      .all(...values,(page-1)*20);
    const pending = this.db.prepare("SELECT count(*) n FROM knowledge WHERE bot=? AND status='pending' AND expires>?").get(this.account,now)?.n;
    return { items, page, total, pending, categories, index: this.unavailable ? "关键词" : this.indexing ? "索引中" : "本地语义检索" };
  }

  change(input: any, groups: Set<string>, now: number) {
    const scope = field(input.scope,64,"范围");
    const allowed = scope === "shared" || (scope.startsWith("g:") && groups.has(scope.slice(2)));
    if (input.action === "import" || (input.action === "save" && input.id === undefined)) {
      check(allowed, "请选择已启用的群聊或通用范围");
      const rows = input.action === "import" ? input.items : [input];
      check(Array.isArray(rows) && rows.length >= 1 && rows.length <= 500, "每次导入 1～500 条");
      this.transaction(() => {
        for (const [i, row] of rows.entries()) {
          try {
            check(!row?.scope || row.scope === scope, "导入条目的范围不一致");
            check(this.insert(validate(row,scope,now)).changes, "这个范围已有同名条目");
          } catch (e) {
            if (e instanceof KnowledgeError) throw new KnowledgeError("第 " + (i+1) + " 条，" + e.message);
            throw e;
          }
        }
      });
      return { count:rows.length };
    }
    check(Number.isSafeInteger(input.id) && Number.isSafeInteger(input.rev),"请重新打开条目");
    const key = [this.account,scope,input.id,input.rev];
    const condition = "bot=? AND scope=? AND id=? AND rev=?";
    const old = this.db.prepare("SELECT status,normalized FROM knowledge WHERE "+condition).get(...key);
    check(old,"条目已变更，请刷新后重试");
    if (input.action === "delete") {
      this.transaction(() => {
        if (old.status !== "pending") this.db.prepare("INSERT OR IGNORE INTO knowledge_block VALUES(?,?,?)")
          .run(this.account,scope,old.normalized);
        this.db.prepare("DELETE FROM knowledge WHERE "+condition).run(...key);
      });
    } else {
      check(allowed && input.action === "save","请检查范围和操作");
      const d = validate(input,scope,now);
      check(old.status !== "pending" || (input.approve === true && d.category === "群聊文化"),"请审核后再收录");
      const changed = this.db.prepare(`UPDATE OR IGNORE knowledge SET title=?, normalized=?, category=?, keywords=?,
        body=?,source=?,expires=?,status=?,rev=rev+1,vector=NULL WHERE ${condition}`)
        .run(d.title,normalize(d.title),d.category,d.keywords,d.body,d.source,d.expires,d.status,...key);
      check(changed.changes,"这个范围已有同名条目");
      this.db.prepare("DELETE FROM learned WHERE id=?").run(input.id);
    }
    return { count:1 };
  }

  // 只更新机器收录且未经手动修改的内容。改过或删除的标题不自动恢复。
  publish(scope: string, info: {title:string; body:string; source:string; corroboration:string},
          meme: boolean, now: number, kind: "search" | "calendar" = "search") {
    const entry = validate({...info,category:meme ? "网络梗" : "二次元",
      expires:now+(meme ? 14 : 60)*86400000},scope,now);
    const key = normalize(entry.title);
    let saved = false;
    this.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM knowledge_block WHERE bot=? AND scope IN ('shared',?) AND normalized=?")
        .get(this.account,scope,key)) return;
      const rows = this.db.prepare(`SELECT k.id,k.scope,l.updated,l.corroboration FROM knowledge k LEFT JOIN learned l ON l.id=k.id
        WHERE k.bot=? AND k.scope IN ('shared',?) AND k.normalized=?`).all(this.account,scope,key);
      if (rows.some(row => !row.updated || row.scope !== scope)) return;
      if (kind==="calendar" && rows.some(row=>row.corroboration!==info.corroboration)) return;
      const id = rows[0]?.id ?? this.insert(entry).lastInsertRowid;
      if (rows.length) this.db.prepare(`UPDATE knowledge SET body=?,source=?,expires=?,vector=NULL,rev=rev+1
        WHERE id=?`).run(entry.body,entry.source,entry.expires,id);
      this.db.prepare("INSERT OR REPLACE INTO learned VALUES(?,?,?)").run(id,now,info.corroboration);
      saved = true;
    });
    if (saved) void this.index();
    return saved;
  }

  maintain(now: number) {
    this.db.prepare(`DELETE FROM knowledge WHERE bot=? AND expires>0 AND
      ((status='pending' AND expires<=?) OR (id IN (SELECT id FROM learned) AND expires<=?))`)
      .run(this.account,now,now-7*86400000);
  }

  // 单次只计算一条，在异步推理期间允许其他消息进入；仅回写仍匹配的版本。
  index() {
    return this.indexing ??= this.buildIndex().catch(() => {
      this.unavailable = true;
      console.warn("Knowledge index unavailable");
    }).finally(() => { this.indexing = undefined; });
  }
  private async buildIndex() {
    while (this.db.isOpen && !this.unavailable) {
      const row = this.db.prepare(`SELECT id,rev,title,body FROM knowledge
        WHERE bot=? AND status='enabled' AND vector IS NULL LIMIT 1`).get(this.account);
      if (!row) return;
      const v = await embed(row.title+" "+row.body);
      if (!v) { this.unavailable = true; return; }
      if (this.db.isOpen) this.db.prepare("UPDATE knowledge SET vector=? WHERE id=? AND rev=?")
        .run(new Uint8Array(v.buffer),row.id,row.rev);
    }
  }

  async lookup(scope: string, question: string, now: number) {
    const line = normalize(question);
    if (line.length < 2) return [];
    const query = line.length >= 5 ? await embed(question.slice(-480)) : undefined;
    if (line.length >= 5 && !query) this.unavailable = true;
    if (!this.db.isOpen) return [];
    const rows = this.db.prepare(`SELECT ${columns},vector FROM knowledge WHERE bot=? AND scope IN ('shared',?)
      AND status='enabled' AND (expires=0 OR expires>?)`).iterate(this.account,scope,now);
    const hits: { score: number; entry: Entry }[] = [];
    for (const raw of rows) {
      const row = raw as unknown as Entry & {vector: Uint8Array | null};
      if (!categories.includes(row.category)) continue;
      const words = [row.title,...row.keywords.split(/[,，、;；\n]/)].map(normalize);
      const exact = words.some(w => w.length >= 2 && line.includes(w));
      const score = exact ? (row.scope === "shared" ? 2 : 3)
        : query && row.vector && row.category !== "角色设定" ? cosine(query,row.vector) : 0;
      if (score >= 0.47) hits.push({ entry: row, score });
    }
    hits.sort((a,b) => b.score-a.score || b.entry.id-a.entry.id);
    const top = hits[0]?.score;
    const confident = top >= 0.55 && (top >= 0.60 || top-(hits[1]?.score ?? 0) >= 0.08);
    return hits.filter(({score},i) => score >= 2 || (i === 0 && confident))
      .slice(0,3).map(({entry:e,score}) => ({
        category:e.category, title:e.title, body:Array.from(e.body).slice(0,260).join(""),
        match:score >= 2 ? "关键词" : "语义",
      }));
  }
}
