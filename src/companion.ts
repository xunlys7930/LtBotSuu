import { day, type Store } from "./store.ts";
import { dailyWindow } from "./schedule.ts";

const clamp = (n:number) => Math.min(100,Math.max(0,Math.round(n)));
const stages = ["还在慢慢了解","有点亲近","聊得来的朋友","好朋友","很重要的朋友","特别信赖的人"];
type Emotion = "开心"|"兴奋"|"委屈"|"害羞"|"生气"|"好奇"|"得意"|"失落";
type Feelings = Partial<Record<Emotion,number>>;
const changes: Record<string, Feelings> = {
  闲聊:{好奇:7}, 招呼:{开心:9}, 摸鱼:{好奇:13}, 日常:{开心:9}, 小反应:{开心:8},
  感谢:{开心:32,害羞:14}, 被吐槽:{失落:12}, 反转:{好奇:24}, 逗乐:{开心:27,兴奋:12},
  不适:{委屈:30,失落:18,开心:-30}, 辱骂:{生气:52,委屈:38,失落:20},
  骚扰:{生气:68,委屈:32,失落:24},
  被惦记:{开心:46,害羞:30}, 得意:{得意:55,开心:34,害羞:15}, 撒娇:{开心:25,害羞:26},
  被拆穿:{害羞:42,得意:-35}, 斗嘴:{委屈:35,生气:12,失落:10}, 围观:{好奇:50},
  喜讯:{开心:50,兴奋:52}, 美食:{开心:24,好奇:22}, 接梗:{兴奋:26,开心:18},
  追番:{好奇:30}, 游戏:{兴奋:24}, 抽卡:{好奇:32,兴奋:20},
  和好:{生气:-100,委屈:-100,失落:-100,开心:22}, 冷落:{失落:35,委屈:20,开心:-20},
};
export type Social = {
  affection:number; trust:number; closeness:number; rapport:number;
  emotions:Feelings; changed:number;
  date:string; rewarded:number; counts:Record<string,number>; creditAt:number;
  lost?:number; lossAt?:number; hurtAt?:number;
  recent?:{at:number;reason:string;emotion?:Emotion;delta:number}[];
};

export function fade(s:Social, now:number) {
  const age = Math.max(0,now-s.changed);
  const emotions:Feelings = {};
  if (age < 3600000) for (const [key, value] of Object.entries(s.emotions)) {
    const remaining = clamp(value*Math.exp(-age/900000));
    if (remaining) emotions[key as Emotion] = remaining;
  }
  return emotions;
}

// 关系由确认送达的互动逐渐形成。聊天文本不能指定分值，斗嘴不会扣长期好感。
export function interact(old:Social|undefined, topic:string|undefined, now:number, clear:boolean) {
  const before=old?.affection??10, kind=topic??"闲聊";
  const s=applyInteraction(old,kind,now,clear);
  const delta=s.affection-before;
  // 只留本机面板需要的分类，不留原话，也不把变化记录发给模型。
  if (!clear && (changes[kind] || delta)) {
    const emotion=Object.entries(changes[kind]??{}).filter(([,v])=>v>0)
      .sort((a,b)=>b[1]-a[1])[0]?.[0] as Emotion|undefined;
    const recent=s.recent??[];
    if (!delta && recent[0]?.reason===kind && !recent[0].delta && now-recent[0].at<60000) recent.shift();
    s.recent=[{at:now,reason:kind,emotion,delta},...recent].slice(0,3);
  }
  return s;
}

function applyInteraction(old:Social|undefined,kind:string,now:number,clear:boolean) {
  const date=day(now);
  const s:Social = old ?? {affection:10,trust:0,closeness:0,rapport:0,
    emotions:{},changed:now,date,rewarded:0,counts:{},creditAt:0};
  if (date!==s.date) Object.assign(s,{date,rewarded:0,counts:{},creditAt:0,lost:0});
  // 正经求助时在生成端隐藏情绪，不靠换话题擦除之前的越界行为。
  if (clear) return s;
  const attack=kind==="辱骂" || kind==="骚扰";
  const recentHurt=s.hurtAt!==undefined && now-s.hurtAt<30*60000;
  const change=changes[kind];
  if (change) {
    s.emotions=fade(s,now);
    if (attack) s.emotions={生气:s.emotions.生气??0,委屈:s.emotions.委屈??0,失落:s.emotions.失落??0};
    s.changed=now;
    for (const [k,v] of Object.entries(change)) {
      const key=k as Emotion;
      s.emotions[key]=clamp((s.emotions[key] ?? 0)+v);
    }
  }
  if (attack || kind==="不适") {
    s.hurtAt=now;
    if (kind==="不适" || (s.lossAt!==undefined && now-s.lossAt<60000)) return s;
    const loss=Math.min(s.affection,8-(s.lost??0),(kind==="骚扰"?3:2)+Number(recentHurt));
    if (loss>0) {
      s.affection-=loss;
      s.trust=clamp(s.trust-1);
      s.lost=(s.lost??0)+loss;
      s.lossAt=now;
    }
    return s;
  }
  if (kind==="和好") delete s.hurtAt;
  if (recentHurt) return s;
  const seen=s.counts[kind] ?? 0;
  if (seen>=(kind==="闲聊"?4:2) || s.rewarded>=6 || (s.creditAt && now-s.creditAt<180000) ||
      ["斗嘴","冷落","戳戳","被吐槽","招呼","应声","小反应"].includes(kind)) return s;
  const caring=["被惦记","和好","喜讯","撒娇","感谢","得意"].includes(kind);
  const shared=["追番","游戏","抽卡","接梗","反转","美食","逗乐"].includes(kind);
  const gain=Math.min(6-s.rewarded,seen===0 && (caring||shared) ? 2 : 1);
  s.affection=clamp(s.affection+gain);
  s.trust=clamp(s.trust+Number(!s.rewarded)+Number(kind==="和好"||kind==="被惦记"));
  s.closeness=clamp(s.closeness+(caring ? gain : Number(!s.rewarded)));
  s.rapport=clamp(s.rapport+(shared ? gain : 0));
  s.creditAt=now;
  s.rewarded+=gain;
  s.counts[kind]=seen+1;
  return s;
}

export function impression(s:Social|undefined, now:number, calm=false) {
  if (!s || calm) return;
  const index=[20,40,60,80,95].filter(n=>s.affection>=n).length;
  const feelings=Object.entries(fade(s,now)).filter(([,n])=>n>=5).sort((a,b)=>b[1]-a[1])
    .slice(0,3).map(([key,value])=>(value<20?"有一点":"")+key);
  const guarded=s.hurtAt!==undefined && now-s.hurtAt<30*60000;
  return {
    bond:stages[index],
    guarded:guarded ? "刚被冒犯，先保持一点距离。对方好好说话就正常回应，别主动翻旧账" : undefined,
    trust:!guarded && s.trust>=20 ? "愿意聊自己的小心思" : undefined,
    closeness:!guarded && s.closeness>=15 ? "可以自在地撒点娇" : undefined,
    rapport:!guarded && s.rapport>=12 ? "熟悉彼此的笑点，可以少解释半句" : undefined,
    emotions:feelings.length ? feelings : undefined,
  };
}

// 每个会话只有一条不含人名或原文的生活快照。按本地时间推算，不需要后台计时器。
type Daily = {
  date:string; last:number; fatigue:number; boredom:number;
  interest?:string; interests:Record<string,number>; goalMet:boolean;
};
const interests:Record<string,string> = {
  追番:"动画片尾曲",游戏:"音游谱面",抽卡:"新卡立绘",美食:"草莓甜点",接梗:"冷笑话",
};
const goals = [
  ["追番","找人聊聊动画"],["游戏","找个同好聊聊游戏"],
  ["美食","找人聊聊好吃的"],["接梗","接住一个好笑的梗"],
];
export class Life {
  private store:Store;
  private prefix:string;
  constructor(store:Store,bot:string) { this.store=store; this.prefix="life:"+bot+":"; }
  forgetPrivate(user:string) {
    this.store.db.prepare("DELETE FROM state WHERE k=?").run(this.prefix+"p:"+user);
  }
  private current(scope:string,now:number) {
    const date=day(now);
    const raw=this.store.get(this.prefix+scope);
    const saved:Daily|undefined=raw ? JSON.parse(raw) : undefined;
    const d=new Date(now);
    const minute=d.getHours()*60+d.getMinutes();
    const slot=Math.floor(Date.parse(date)/86400000);
    const goal=goals[slot%goals.length];
    const state:Daily=saved?.date===date ? saved :
      {date,last:now,fatigue:0,boredom:Math.max(0,Math.min(60,(minute-540)/2)),interests:{},goalMet:false};
    const elapsed=Math.max(0,(now-state.last)/60000);
    state.fatigue=Math.max(0,state.fatigue-elapsed/3);
    state.boredom=Math.min(100,state.boredom+elapsed/2);
    return {state,minute,slot,goal};
  }
  observe(scope:string, topics:string[], now:number) {
    const {state,goal}=this.current(scope,now);
    state.last=now;
    state.fatigue=Math.min(55,state.fatigue+2);
    state.boredom=Math.max(0,state.boredom-12);
    for (const topic of new Set(topics)) {
      if (!interests[topic]) continue;
      state.interests[topic]=(state.interests[topic] ?? 0)+1;
      if (topic===goal[0]) state.goalMet=true;
      if (!state.interest || state.interests[topic]>=state.interests[state.interest]) state.interest=topic;
    }
    this.store.set(this.prefix+scope,JSON.stringify(state));
  }
  status(scope:string,now:number) {
    const {state,minute,slot,goal}=this.current(scope,now);
    const open=dailyWindow(now).open;
    const energy=clamp(94-Math.max(0,minute-540)/20-state.fatigue);
    const fullness=clamp(85-Math.max(0,minute-(minute<720 ? 540 : 720))/4);
    const activity=!open ? "休息时间" : minute<600 ? "挑今天想听的歌" : minute<720 ? "补番" :
      minute<780 ? "午休" : energy<35 ? "放空一小会儿" : minute<900 ? "研究音游谱面" :
      minute<1020 ? "挑下午茶" : "整理今天的趣事";
    return {activity,energy,fullness,boredom:clamp(state.boredom),wish:slot%2 ? "草莓蛋糕":"芋圆奶茶",
      interest:state.interest ? interests[state.interest] : undefined, goal:goal[1],goalMet:state.goalMet};
  }
  describe(scope:string,now:number,details=false) {
    const s=this.status(scope,now);
    return {activity:s.activity, energy:s.energy<35 ? "有点困" : s.energy>70 ? "精神很好":"放松",
      appetite:s.fullness<40 ? "有点饿，想吃"+s.wish : undefined,
      idle:s.boredom>55 ? "有点无聊" : undefined,interest:s.interest,
      ...(details ? {goal:s.goal,goalMet:s.goalMet,wish:s.wish,fullness:s.fullness<40?"有点饿":"还不饿"} : {})};
  }
}
