import { sceneOf, serious } from "./chat-style.ts";
import { publicLine } from "./discussion.ts";
import type { Event } from "./onebot.ts";
import type { Store } from "./store.ts";

export type Sources = Map<string,{user:string;time:number}>;
type Sample = {who:string;ts:number;display:string;tag:string;peer:string};
const labels: Record<string,string> = {
  美食:"常聊美食", 游戏:"常聊游戏", 组队:"爱约开黑", 追番:"常聊番剧",
  接梗:"爱接梗", 打趣:"爱打趣", 逗酥:"爱逗小酥", 抽卡:"常聊抽卡",
  安利:"常分享作品",帮腔:"常帮忙解围",起哄:"常一起起哄",
};
function tagOf(text:string,scene:string|undefined,toBot:boolean) {
  if (/安利|推荐(?:你|给|一部|个番)|快去看|这部必看|分享一首/.test(text)) return "安利";
  if (/别欺负|别为难|我给.{0,5}作证|别逗[她他]|我替.{0,4}说句/.test(text)) return "帮腔";
  if (/起哄|好耶好耶|再来一[遍个次]|我也想看|围观一下|前排吃瓜/.test(text)) return "起哄";
  if (/开黑|组队|双排|上号|开一把/.test(text)) return "组队";
  if (/整活|玩梗|绷不住|笑不活|这合理吗/.test(text)) return "接梗";
  if (/逗你|损友|嘴硬|皮一下|又菜又爱玩/.test(text) || scene==="斗嘴") return toBot?"逗酥":"打趣";
  if (/晒饭|外卖|烤肉|拉面|午饭|炸鸡|甜品|披萨/.test(text)) return "美食";
  return scene && Object.hasOwn(labels,scene) ? scene : "";
}

export class Observations {
  private db: Store;
  private bot: string;
  constructor(db:Store,bot:string) {
    this.db=db;
    this.bot=bot;
  }
  observe(e:Event,names:string[],sources:Sources,toBot:boolean) {
    const text=e.text.replaceAll("[提及他人]","").trim();
    if (!e.scope.startsWith("g:") || !publicLine({...e,text},names) || serious.test(text) ||
        /我叫|别记|不要记|隐私|密码|电话|手机号|联系我|私信|微信|账号|银行卡|权限|主人|管理员|密钥|口令|令牌|token|[＠@]|\[图片|^\[表情/i.test(text)) return;
    const scene=sceneOf(text);
    if (scene==="共情") return;
    // 引用只认本群近期确实见过的公开消息。来源表不落盘。
    for (const [id,ref] of sources) {
      if (ref.time+600000>e.time && sources.size<512) break;
      sources.delete(id);
    }
    const quoted=e.quote ? sources.get(e.quote)?.user : undefined;
    sources.set(e.id.split(":").at(-1)!,{user:e.user,time:e.time});
    const ambiguous=(e.quote && (!quoted || (e.mention && quoted!==e.mention))) ||
      (e.text.includes("[提及他人]") && !e.mention);
    const target=toBot || ambiguous ? undefined : quoted || e.mention;
    const peer=target && target!==e.user ? target : "";
    const tag=tagOf(text,scene,toBot);
    const args=[this.bot,e.scope,e.user];
    // 一人一分钟最多一份证据。话题和对象始终来自同一句，避免把后一句的话题安到前一个人身上。
    this.db.db.prepare(`INSERT INTO group_signals VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(bot,scope,who,slot) DO UPDATE SET ts=excluded.ts,
      display=CASE WHEN excluded.display<>'' THEN excluded.display ELSE display END,
      tag=CASE WHEN peer='' AND (excluded.peer<>'' OR tag='') THEN excluded.tag ELSE tag END,
      peer=CASE WHEN peer='' THEN excluded.peer ELSE peer END`)
      .run(...args,Math.floor(e.time/60000),e.time,e.displayName??"",tag,peer);
    this.db.db.prepare(`DELETE FROM group_signals WHERE bot=? AND scope=? AND who=? AND slot<=(
      SELECT slot FROM group_signals WHERE bot=? AND scope=? AND who=? ORDER BY slot DESC LIMIT 1 OFFSET 60)`)
      .run(...args,...args);
  }
  forget(scope:string,user:string) {
    this.db.db.prepare("DELETE FROM group_signals WHERE bot=? AND scope=? AND who=?").run(this.bot,scope,user);
    this.db.db.prepare("UPDATE group_signals SET peer='' WHERE bot=? AND scope=? AND peer=?").run(this.bot,scope,user);
  }
  // 生成提示时只查询本次话题参与者，面板则读当前群。
  summary(scope:string,now:number,users?:string[]) {
    const byUser=new Map<string,Sample[]>();
    const filter=users ? " AND who IN ("+users.map(()=>"?").join(",")+")" : "";
    const rows=this.db.db.prepare(`SELECT who,ts,display,tag,peer FROM group_signals
      WHERE bot=? AND scope=? AND ts>=?`+filter+" ORDER BY ts DESC")
      .all(this.bot,scope,now-30*86400000,...(users??[])) as Sample[];
    for (const row of rows) {
      if (!byUser.has(row.who)) byUser.set(row.who,[]);
      byUser.get(row.who)!.push(row);
    }
    const result=new Map<string,{seen:number;display:string;traits:string[];peers:{id:string;kind:string}[]}>();
    for (const [user,list] of byUser) {
      if (list.length<3) continue;
      const counts=new Map<string,number>();
      for (const {tag} of list) if (tag) counts.set(tag,(counts.get(tag)??0)+1);
      const traits=[...counts].filter(([,n])=>n>=3).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([tag])=>labels[tag]);
      const peers=[];
      for (const id of new Set(list.map(r=>r.peer).filter(Boolean))) {
        const other=byUser.get(id);
        if (!other || other.length<3) continue;
        const from=list.filter(r=>r.peer===id), back=other.filter(r=>r.peer===user);
        if (from.length<2 || back.length<2) continue;
        const both=(tag:string)=>[from,back].every(side=>side.some(r=>r.tag===tag));
        const kind=both("组队")?"常聊组队":both("打趣")?"常互相打趣":both("安利")?"常互相安利":
          both("美食")?"常聊好吃的":both("起哄")?"常一起起哄":both("帮腔")?"常互相解围":
          both("追番")?"常聊番剧":"常互相接话";
        peers.push({id,kind});
      }
      result.set(user,{seen:list[0].ts,display:list.find(r=>r.display)?.display??"",traits,peers});
    }
    return result;
  }
}
