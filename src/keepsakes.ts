import { day } from "./store.ts";

export type Plan = {date:string; topic:string; detail:string; created?:string; mentioned?:boolean};
const activities = [
  {topic:"抽卡",what:"抽卡",action:/^(?:抽卡|来个十连|抽(?:新|这个)?池子|抽个十连|抽十连)/,about:/抽卡|歪了|保底|十连|卡池|池子|出货|单抽|攒石|抽到了/,cancel:/不抽|再抽|弃池/},
  {topic:"游戏",what:"玩音游",action:/^(?:打音游|玩音游|打歌)/,about:/音游|打歌|谱面|全连|漏键|断连/,cancel:/不打|不玩|再打|再玩/},
  {topic:"追番",what:"补番",action:/^(?:补番|追番|看动画)/,about:/补番|追番|这集|动画|新番|看完/,cancel:/不追|不补|不看|再看/},
  {topic:"电影",what:"看电影",action:/^看电影/,about:/电影|影院|影厅|散场/,cancel:/不看|再看/},
  {topic:"考试",what:"考试",action:/^(?:考试|考个试|参加考试)/,about:/考试|考场|考完|考过|成绩|试卷/,cancel:/不考|缓考/},
  {topic:"奶茶",what:"请我喝奶茶",action:/^(?:请你喝|给你买|给你带)(?:一杯)?(?:珍珠|芋圆)?奶茶/,about:/奶茶|请你喝|请客/,cancel:/不请|不买|不带|改天请/},
];
const dateWord="今天|明天|后天|等会儿?|待会儿?|下午|晚上|一会儿?";
const start=new RegExp("^(?:我("+dateWord+")|("+dateWord+")我?)"+"(?:上午|下午|晚上|早上)?(?:准备|打算|想|要|会|就|说好|决定)?(?:去)?(.+)$");
export function calendarDay(now:number,offset:number) {
  const d=new Date(now);
  d.setDate(d.getDate()+offset);
  return day(d.getTime());
}
// 仅保存明确的日期和枚举活动，不保存自由文本或根据猜测扩展计划。
export function parsePlan(line:string,now:number):Plan|undefined {
  const m=start.exec(line);
  if (!m || /不想|不要|不[抽打玩请看考去]了|改天|取消|计划有变|算了|可能|没准|也许|要是|如果|好像|听说|他说|她说|吗|呢[?？]?$|朋友|同学|别人|替他|替她|帮我|提醒/.test(line)) return;
  const when=m[1] || m[2];
  const item=activities.find(a=>a.action.test(m[3]));
  if (!item || (!m[1] && !line.startsWith(when+"我") && item.topic!=="奶茶")) return;
  const offset=when==="明天" ? 1 : when==="后天" ? 2 : 0;
  return {date:calendarDay(now,offset),created:day(now),topic:item.topic,detail:"打算"+item.what};
}
export function cancelled(plan:Plan,line:string,now:number) {
  if (/^[他她你]|希望|如果|假如|听说|朋友|同学|有没有|吗$/.test(line)) return false;
  const when=line.match(/今天|明天|后天/)?.[0];
  if (when && plan.date!==calendarDay(now,when==="明天"?1:when==="后天"?2:0)) return false;
  const intent=line.replace(/^.*(?:计划有变|算了|还是|不对)/,"").replace(/不(?:想|要|用|再)/,"不");
  if (!/不[抽打玩看追补请买带考去提聊问]|改天|取消|缓考|别再?[提问]/.test(intent)) return false;
  const one=activities.find(a=>a.topic===plan.topic);
  const targets=activities.filter(a=>a.about.test(line));
  if (targets.length && (!one || !targets.includes(one))) return false;
  return /不提|不聊|不问|别再?[提问]|取消|不去|改天再说/.test(intent) || !!one?.cancel.test(intent);
}
export function done(topic:string,line:string) {
  if (/^[他她你]|假如|如果|比如|希望|[?？]|有没有|要是|听说|据说|不知|还没|朋友|同学|吗$/.test(line)) return;
  const results:Record<string,[RegExp,string]>={
    抽卡:[/^(?:我|今天|刚才|刚刚|终于|已经|刚|这次|十连|又){0,5}(?:抽卡?完了|抽了(?:十连|一发)|出货了|抽到了|歪了)/,"说自己抽完卡了"],
    游戏:[/^(?:我|今天|刚才|刚|终于|已经|又)*(?:打完歌了|打完了音游|音游打完了|断连了)/,"提过已经打完歌了"],
    追番:[/^(?:我|今天|刚才|刚|终于|已经)*(?:追完了|补完了|看完动画了)/,"说自己追完了动画"],
    电影:[/^(?:我|今天|刚才|刚|终于|已经)*(?:电影看完了|看完电影了|散场了)/,"说自己看完了电影"],
    考试:[/^(?:我|今天|刚才|刚|终于|已经)*(?:考完了|考过了|没考过|考砸了|考试结束了)/,"说自己考完了"],
  };
  const rule=results[topic];
  return rule?.[0].test(line) ? rule[1] : undefined;
}
export function relevant(plan:Plan,question:string) {
  return activities.find(a=>a.topic===plan.topic)?.about.test(question) ||
    /还记得|后来|上次|我刚才|说好|约好|约定|我今天.*(?:干|做|计划|打算)/.test(question);
}
export function birthdayOf(line:string) {
  const m=/^(?:请|帮我)?(?:记住|记下|记一下|记得)(?:我的?生日(?:是|在)?(\d{1,2})月(\d{1,2})[日号]|(\d{1,2})月(\d{1,2})[日号]是我的?生日)[哦啊呀啦]?$/.exec(line);
  if (!m) return;
  const month=Number(m[1]??m[3]),date=Number(m[2]??m[4]);
  const d=new Date(2000,month-1,date,12);
  if (d.getMonth()===month-1 && d.getDate()===date) return day(d.getTime()).slice(5);
}
export const habits:Record<string,string>={
  投喂:"常分我好吃的，有新口味时容易想起对方",
  斗嘴:"常互相逗着玩，可以接梗嘴硬一下，别拿人短处开玩笑",
  追番:"常一起聊番，可以分享看片时留意到的小细节，别剧透",
  游戏:"常聊游戏，可以聊点自己的手滑或得意时刻",
  关心:"常在我低落时哄我，可以更坦率地说自己的感受",
  抽卡:"常一起聊抽卡，能懂对方等出货的心情",
};
export function usual(list:string[]) {
  const recent=list.slice(-24).reverse();
  const top=[...new Set(recent)].filter(key=>Object.hasOwn(habits,key) && recent.indexOf(key)!==recent.lastIndexOf(key));
  const count=(key:string)=>recent.filter(x=>x===key).length;
  return top.sort((a,b)=>count(b)-count(a)).slice(0,2);
}
