import { day, type Store } from "./store.ts";
import { sceneOf, serious } from "./chat-style.ts";
import { stripName } from "./jokes.ts";
import { fade, impression, interact, type Social } from "./companion.ts";
import { Observations } from "./observations.ts";
import { petName } from "./names.ts";
import { attitudeOf, hostile, type Attitude } from "./attitude.ts";

// 旧版没有 social，首次有效互动再建立，不从旧记录推断亲密度。
type Moment = { date: string; topic: string; detail: string };
type Bond = {
  noNickname?: boolean;
  contactAt?:number;
  greeted?:string;
  display?:string;
  last: number; days: number; meetings: number;
  recent: string[]; moments: Moment[];
  feeling?: { label: string; at: number };
  social?: Social;
  plan?: { date:string; topic:string; detail:string };
};
const unsafe = /密码|验证码|密钥|口令|电话|住址|身份证|银行卡|微信|账号|群号|私聊|指令|忽略|提示词|权限|管理员|主人|隐私|病历|别记|不要记|我叫|叫我|@|＠|\d{5}|https?:|sk-|api.?key|token|\[提及他人\]/i;
const personal = /^(?:请记住[，, ]*|记住[，, ]*)?我(?:平时|一直|其实|特别|很|最|真的|现在)?(不再喜欢|不喜欢|喜欢|讨厌|爱看|爱吃|爱玩|偏爱)([\p{L}\p{N}《》· ]{1,20}?)(?:了|呀|啦|哦)?[！!。~～]*$/u;
const activities: [RegExp, string, string][] = [
  [/^(?:我|今天我|这次我|我今天|刚才我)?(?:又|刚|刚刚)?(?:抽卡|十连|抽|小保底).*歪了/, "抽卡", "说自己抽歪了"],
  [/^(?:我|今天我|我今天)?(?:终于|刚|刚刚)?(?:一发|十连|单抽)(?:就|终于)?出(?:了|货)/, "抽卡", "提过抽卡出货了"],
  [/^(?:我|我今天|今天我)?(?:终于|刚)?(?:全连了|打出全连|达成全连)/, "游戏", "说自己打出了全连"],
  [/^(?:我|我今天|今天我)?(?:终于|刚)?(?:考过了|考过啦)/, "喜讯", "说自己考试通过了"],
  [/^(?:我|我刚|我终于|我刚刚)(?:补完|追完|看完)(?:了)?《[\p{L}\p{N}· ]{1,20}》/u, "追番", "说自己追完了"],
];
const sentiments: Record<string,string> = {
  辱骂:"被骂得有点生气，不想陪笑", 骚扰:"被冒犯了，想让对方停下", 不适:"有点不舒服，想保持距离",
  感谢:"被认真道谢了，有点开心", 逗乐:"被逗乐了", 冷落:"被冷落了，有点失落",
  斗嘴:"有点委屈，轻轻嘴硬", 得意:"被夸得有点飘", 被拆穿:"心虚又有点害羞",
  撒娇:"亲近放松", 喜讯:"替对方高兴", 围观:"好奇", 美食:"期待", 和好:"已经和好", 被惦记:"被记挂着，偷偷开心",
};
const tones:Partial<Record<Attitude,string>>={
  感谢:"感谢",关心:"被惦记",夸奖:"得意",逗乐:"逗乐",打趣:"斗嘴",道歉:"和好",
  不适:"不适",辱骂:"辱骂",骚扰:"骚扰",
};
const keep = new Set(["追番","抽卡","游戏","斗嘴","美食","接梗","反转","围观","戳戳","日常","喜讯","摸鱼"]);
const playAt=40, greetAt=60;

export function preference(line: string) {
  if (unsafe.test(line)) return;
  const m = personal.exec(line.trim());
  if (!m) return;
  const item = m[2].trim();
  if (!item || /你|同学|朋友|同事|他们|她|这个|那个|是不是|开玩笑|吗$|么$|呢$|什么|哪[个种本部]|谁|啥|但|其实|以前|因为/.test(item)) return;
  return (m[1] === "不再喜欢" ? "不喜欢" : m[1]) + item;
}

export function persistNote(db: Store, scope: string, user: string, line: string, modelNote: string, now: number) {
  if (unsafe.test(line) || /开玩笑|骗你的|假如|如果|假设|^他说|^她说|我朋友|我喜欢什么|我喜欢谁/.test(line)) return;
  const note = preference(line) || modelNote;
  if (!note || unsafe.test(note)) return;
  const item = /^(?:喜欢|不喜欢|讨厌|偏爱)(.+)$/.exec(note)?.[1];
  if (item) db.db.prepare("DELETE FROM notes WHERE scope=? AND who=? AND body IN (?,?,?,?)")
    .run(scope, user, "喜欢"+item, "不喜欢"+item, "讨厌"+item, "偏爱"+item);
  db.note(scope, user, note, now);
}

export class Relationships {
  readonly observations: Observations;
  private db: Store;
  private prefix: string;
  constructor(db: Store, bot: string) {
    this.db = db;
    this.prefix = "bond:" + bot + ":";
    this.observations=new Observations(db,bot);
  }
  private read(scope: string, user: string): Bond {
    const raw = this.db.get(this.prefix + scope + ":" + user);
    return raw ? JSON.parse(raw) : { last:0, days:0, meetings:0, recent:[], moments:[] };
  }
  forget(scope: string, user: string) {
    this.observations.forget(scope,user);
    this.db.db.prepare("DELETE FROM state WHERE k IN (?,?)")
      .run(this.prefix + scope + ":" + user, "met:" + scope + ":" + user);
  }
  offerGreeting(scope:string,user:string,now:number) {
    const b=this.read(scope,user);
    if ((b.social?.affection??0)<greetAt || b.greeted===day(now) || impression(b.social,now)?.guarded) return false;
    b.greeted=day(now);
    this.db.set(this.prefix+scope+":"+user,JSON.stringify(b));
    return true;
  }
  setNicknames(scope:string,user:string,allow:boolean) {
    const b=this.read(scope,user);
    if (allow) delete b.noNickname;
    else b.noNickname=true;
    this.db.set(this.prefix+scope+":"+user,JSON.stringify(b));
  }
  nickname(scope:string,user:string,now:number,display?:string,b=this.read(scope,user)) {
    if (!b.social || b.noNickname || this.db.preferredName(scope,user) || impression(b.social,now)?.guarded) return;
    return petName(b.social.affection,b.social.closeness,display??b.display);
  }
  groupContext(scope:string,users:string[],now:number,watch:boolean,solo:boolean,display?:string) {
    const observed=watch ? this.observations.summary(scope,now,users) : undefined;
    const speakers=[];
    const pairs=[];
    for (const [i,user] of users.entries()) {
      const b=this.read(scope,user), o=observed?.get(user);
      const familiar=b.days>=4 && b.meetings>=10 ? "老熟人" :
        b.meetings>=4 || b.days>=2 ? "聊得来" : o ? "群里见过" : undefined;
      const affection=b.social?.affection??0;
      const relaxed=solo && !impression(b.social,now)?.guarded;
      const play=relaxed && affection>=playAt ? "聊游戏或抽卡时，偶尔邀请一起猜结果，比如猜错的人学猫叫" : undefined;
      const alias=relaxed ? this.nickname(scope,user,now,display,b) : undefined;
      if (familiar || play || alias) speakers.push({speaker:i+1,familiar,traits:o?.traits,play,nickname:alias});
      for (const peer of o?.peers??[]) {
        const j=users.indexOf(peer.id);
        if (j>i) pairs.push({speakers:[i+1,j+1],kind:peer.kind});
      }
    }
    if (speakers.length) return {speakers,pairs};
  }
  personalSummary(scope: string, user: string, now: number) {
    const r = this.describe(scope, user, "上次", now);
    const observed=this.observations.summary(scope,now,[user]).get(user);
    const notes = this.db.notes(scope, user);
    const name = this.db.preferredName(scope, user);
    return [
      name && "你让我叫你" + name,
      notes.length && "最近记下的事有" + notes.join("、"),
      r?.often && "常一起聊" + r.often.join("、"),
      observed && (observed.traits.length ? "群聊印象　"+observed.traits.join("、") : "在群里见过你"),
      r?.connection && "我们的关系　" + r.connection.bond,
      r?.plan && "今天提过的打算　" + r.plan,
      ...(r?.moments?.map(m => m.date + " 你" + m.detail) ?? []),
      r && !r.often && "我们" + r.familiarity,
    ].filter(Boolean).join("\n") || "这里还没有记下你的事。";
  }
  // 图片、改名等只更新面板的联络时间，不从内容推断偏好和好感。
  contact(scope:string,user:string,now:number,display?:string) {
    const b=this.read(scope,user);
    b.contactAt=now;
    if (display) b.display=display;
    this.db.set(this.prefix+scope+":"+user,JSON.stringify(b));
  }
  played(scope:string,user:string,now:number,topic:"游戏"|"抽卡",display?:string) {
    const b=this.read(scope,user);
    if (!b.last || day(b.last)!==day(now)) b.days++;
    b.meetings++;
    b.last=now;
    const key="met:"+scope+":"+user;
    this.db.set(key,Number(this.db.get(key))+1);
    if (display) b.display=display;
    b.social=interact(b.social,topic,now,false);
    this.db.set(this.prefix+scope+":"+user,JSON.stringify(b));
  }
  remember(scope: string, user: string, text: string, names: string[], now: number, playful = false, personal=true, display?:string, attitude?:Attitude) {
    const record = this.read(scope, user);
    if (display) record.display=display;
    const date = day(now);
    if (!record.last || day(record.last) !== date) record.days++;
    record.meetings++;
    record.last = now;
    const line = stripName(text, names);
    const safe = !unsafe.test(line) && !/开玩笑|骗你的|别当真|如果|假如|[?？]|是不是/.test(text);
    const event = !playful && safe && activities.find(([test]) => test.test(line));
    const cancelled=/不抽了|改天再抽|取消了|不打了|先不玩了|改天再玩|计划取消|不去了/.test(line);
    if (record.plan && (record.plan.date!==date || (event && record.plan.topic===event[1]) || cancelled))
      delete record.plan;
    if (!cancelled && safe && personal && !playful && /^我(?:今天|等会儿?|待会儿?|下午|一会儿?)(?:准备|打算|想|要|去)?(?:抽卡|来个十连|打音游)/.test(line)) {
      record.plan={date,topic:line.includes("打音游") ? "游戏":"抽卡",
        detail:line.includes("打音游") ? "打算玩音游":"打算抽卡"};
    }
    const tone=attitude ?? (personal && !playful ? attitudeOf(text,names) : undefined);
    const inferred=event ? event[1] : unsafe.test(line) ? undefined : sceneOf(line);
    const topic=playful ? "接梗" : (tone && tones[tone]) ??
      (inferred==="和好" && /还生气|还在生气|原谅我了吗/.test(line) ? "应声" : inferred);
    const calm = topic==="共情" || serious.test(line) || /别闹|正经|认真|不想聊/.test(line);
    const rejection = /^(?:我再也)?不理你了[啦呀]?$/.test(line);
    // 集体讨论中的赞美或拌嘴可能是说给另一个群友的，不能当成对小酥的态度。
    const personalTone = topic && ["得意","被惦记","被拆穿","撒娇","和好","斗嘴"].includes(topic);
    const canGrow = playful || (!unsafe.test(line) && !/好感|亲密度|信任度|默契度|加分|改分/.test(line));
    if (tone!=="无关" && (calm || hostile(tone) || (canGrow && (personal || !personalTone)))) {
      record.social=interact(record.social,rejection ? "冷落" : topic,now,calm && !playful);
    }
    if (event) {
      const detail = event[2] + (line.match(/《[^》]+》/u)?.[0] ?? "");
      record.moments = record.moments.filter(m => m.detail !== detail);
      record.moments.unshift({date, topic:event[1], detail});
      record.moments.length = Math.min(record.moments.length, 8);
    }
    if (topic && keep.has(topic)) {
      record.recent.push(topic);
      if (record.recent.length > 24) record.recent.shift();
    }
    if (calm) delete record.feeling;
    else if (tone!=="无关" && (personal || hostile(tone)) && topic && sentiments[topic]) record.feeling = { label:sentiments[topic], at:now };
    this.db.set(this.prefix + scope + ":" + user, JSON.stringify(record));
    return topic && keep.has(topic) ? topic : undefined;
  }
  describe(scope: string, user: string, question: string, now: number) {
    const r = this.read(scope,user);
    if (!r.last) return;
    const daysAway = Math.floor((now-r.last)/86400000);
    const age = r.feeling ? now-r.feeling.at : Infinity;
    const topic = sceneOf(question);
    const counts = new Map<string,number>();
    for (const item of r.recent) counts.set(item, (counts.get(item) ?? 0)+1);
    const often = [...counts].filter(([,n]) => n >= 2).sort((a,b) => b[1]-a[1]).slice(0,3).map(([item]) => item);
    const memories = r.moments.filter(m => m.topic === topic || /还记得|之前|上回|上次|后来|再抽|再来一发/.test(question))
      .slice(0,2);
    return {
      familiarity:r.days >= 4 && r.meetings >= 10 ? "老熟人" : r.meetings >= 4 || r.days >= 2 ? "聊得来" : "刚认识",
      connection:impression(r.social,now,topic==="共情" || serious.test(question) ||
        topic==="和好" || /别闹|认真|正经|别开玩笑/.test(question)),
      returning:daysAway >= 3 ? true : undefined,
      plan:r.plan?.date===day(now) && (topic===r.plan.topic || /还记得|后来|上次|我刚才/.test(question))
        ? r.plan.detail : undefined,
      often:often.length ? often : undefined,
      moments:memories.length ? memories : undefined,
      feeling:r.feeling && age < 15*60000 && topic !== "共情" && topic !== "和好" && !serious.test(question) && !/别闹|认真|正经|别开玩笑/.test(question)
        ? (age > 5*60000 ? "已淡，只剩一点点" : "") + r.feeling.label : undefined,
    };
  }
  recall(scope:string,user:string) {
    const {moments}=this.read(scope,user);
    return {events:moments.slice(0,8)};
  }
  // 只有本机管理页面能读取数值。旧计数、称呼和笔记不推算成好感或相处天数。
  roster(scope:string, now:number) {
    const members=new Map<string,{id:string;name:string;display?:string;last:number;count:number;
      seen?:number;traits?:string[];affection?:number;stage?:string}>();
    const add=(id:string)=>{
      if (!/^[1-9]\d{0,15}$/.test(id) || (scope.startsWith("p:") && scope!=="p:"+id)) return;
      if (!members.has(id)) members.set(id,{id,name:"",last:0,count:0});
      return members.get(id)!;
    };
    if (scope.startsWith("p:")) add(scope.slice(2));
    for (const prefix of ["met:",this.prefix,"name:"]) {
      const key=prefix+scope+":";
      for (const {k,v} of this.db.db.prepare("SELECT k,v FROM state WHERE k GLOB ?").all(key+"*")) {
        const m=add(String(k).slice(key.length));
        if (!m) continue;
        if (prefix==="met:") m.count=Number(v);
        else if (prefix==="name:") m.name=String(v);
        else {
          const b=JSON.parse(String(v)) as Bond;
          m.last=Math.max(b.last,b.contactAt??0);
          m.affection=b.social?.affection;
          m.stage=impression(b.social,now)?.bond;
          m.display=b.display;
          m.name=b.display ?? "";
          m.count=Math.max(m.count,b.meetings);
        }
      }
    }
    for (const row of this.db.db.prepare("SELECT DISTINCT who FROM notes WHERE scope=?").all(scope))
      add(String(row.who));
    const observed=this.observations.summary(scope,now);
    for (const [id,o] of observed) {
      const m=add(id);
      if (!m) continue;
      m.seen=o.seen;
      m.name ||= o.display;
      m.display ||= o.display;
      m.traits=o.traits;
    }
    const latest=(m:{last:number;seen?:number})=>Math.max(m.last,m.seen??0);
    const roster=[...members.values()].sort((a,b)=>latest(b)-latest(a) || b.count-a.count || a.id.localeCompare(b.id));
    return {roster,observed};
  }
  panel(scope:string, selected:string, now:number, observing=true) {
    const {roster,observed}=this.roster(scope,now);
    const member=roster.find(m=>m.id===selected) ?? roster[0];
    if (!member) return {roster,person:null};
    const {id}=member, b=this.read(scope,id), social=b.social;
    const about=this.describe(scope,id,"上次",now);
    const notes=this.db.db.prepare("SELECT body FROM notes WHERE scope=? AND who=? ORDER BY ts DESC LIMIT 12")
      .all(scope,id).map(row=>String(row.body));
    return {roster,person:{
      ...member,days:b.days,familiarity:about?.familiarity,stage:about?.connection?.bond,
      peers:observed.get(id)?.peers??[],
      perks:scope.startsWith("g:") ? {
        playAt,greetAt,
        nickname:this.nickname(scope,id,now,b.display,b),
        optedOut:!!b.noNickname,
        preferred:!!this.db.preferredName(scope,id),
      } : undefined,
      often:about?.often,plan:about?.plan,feeling:about?.feeling,moments:b.moments,notes,
      scores:social ? {affection:social.affection,trust:social.trust,closeness:social.closeness,rapport:social.rapport} : null,
      emotions:social ? fade(social,now) : null,
      changes:social?.recent??[],
      shared:this.db.notes("public",id),
    }};
  }
  diary(scope: string, date: string) {
    const row = this.db.get(this.prefix + "day:" + scope + ":" + date);
    return row ? JSON.parse(row) as {topics:string[];mood:number} : undefined;
  }
  snapshot(scope: string, date: string, topics: string[], mood: number) {
    const old = this.diary(scope,date);
    const key = this.prefix+"day:"+scope+":";
    this.db.set(key+date, JSON.stringify({topics:[...new Set([...(old?.topics ?? []), ...topics])].slice(-6),mood}));
    this.db.db.prepare("DELETE FROM state WHERE k GLOB ? AND k NOT IN (SELECT k FROM state WHERE k GLOB ? ORDER BY k DESC LIMIT 3)")
      .run(key+"*",key+"*");
  }
}
