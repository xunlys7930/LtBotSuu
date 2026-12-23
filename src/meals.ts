import { stripName } from "./jokes.ts";
import { day } from "./store.ts";
import type { Event } from "./onebot.ts";

// 只识别当面、现在、明确递给角色的一份食物。聊天原文不进进食记录。
const menu = [
  [25,"草莓蛋糕","巧克力蛋糕","小蛋糕","蛋糕","提拉米苏","芝士蛋糕","蛋糕卷"],
  [15,"芋圆奶茶","珍珠奶茶","奶茶","热可可","果茶","热牛奶","牛奶","奶昔","果汁","咖啡","可乐"],
  [12,"曲奇饼干","曲奇","小饼干","饼干","巧克力","布丁","草莓","冰淇淋","冰激凌","冰棍","糖果","棒棒糖","糖","泡芙","苹果","西瓜","薯片"],
  [30,"烤肉","烤串","烧烤","炸鸡","鸡腿","汉堡","三明治","面包","饭团","寿司","拉面","小鱼干","鱼干","烤鱼","披萨","火锅","蛋炒饭","饺子","包子","鸡蛋"],
  [0,"香菜","苦瓜"],
] as const;
const portions=new Map<string,number>();
for (const [amount,...items] of menu) for (const food of items) portions.set(food,amount);
const gift=/^(?:来|那|现在|今天|这就)?我?(?:也|再|还|专门|特意)?(?:投喂(?:给你|你)?|喂你|请你|给你|送(?:给)?你|递给你|分(?:给)?你|塞给你|赏你|奖励你)(?:来|吃|喝|尝尝|尝|买了|带了|留了|点了|准备了|一口)?(?:[一1这那]?[小大]?[杯份块片颗碗瓶根串个包口袋盒只条盘顿点把张]儿?)?(.{1,9}?)(?:给你|收好|趁热吃|尝尝|吃|喝)?[啦哟啊哦呀吧呢喽咯]*$/u;
export function foodFor(text:string,names:string[]) {
  if (text.length>70 || /[?？“”"'「」『』【】\[\]<>]|提及他人/.test(text)) return;
  let line=stripName(text,names);
  for (const alias of names) {
    const name=stripName(alias,[]);
    if (!name) continue;
    for (const verb of ["投喂","喂","给","请","送给","递给","送","分给"]) {
      const prefix=line.match(/^(?:我)?(?:也|再)?/)![0]+verb;
      if (line.startsWith(prefix+name)) line=prefix+"你"+line.slice(prefix.length+name.length);
    }
  }
  line=line.replace(/^给你投喂/,"投喂").replace(/(?:快吃吧?|快喝吧?|趁热喝|趁热吃|尝尝看|尝一口吧)$/,"");
  const offered=/^(?:这|那|这一)(?:杯|份|个|块|颗|根|碗|盘|袋|包)(.{1,9}?)(?:送|递|分)?给你(?:吃|喝)?[啦哦呀吧]*$/u;
  const food=gift.exec(line)?.[1] ?? offered.exec(line)?.[1];
  return food && portions.has(food) ? food : undefined;
}
export type Offer = { who:string; food:string };
type Message=Event & {beforeCall?:boolean;joining?:boolean};
// 同一人短时间补发或改口只取最后一个明确意图。群里顺带听见的转述不算投喂。
export function offersFor(events:Message[],names:string[],skip:Set<string>) {
  const last=new Map<string,Message>();
  const ignored=new Set(skip);
  for (const e of events) {
    if (e.beforeCall) continue;
    if (e.image || e.quote || e.mention || e.poke || e.text.includes("[提及他人]")) ignored.add(e.user);
    if (stripName(e.text,names)) last.set(e.user,e);
  }
  return events.flatMap(e=>{
    if (ignored.has(e.user) || last.get(e.user)!==e ||
        (e.joining && !/^(?:我)?也(?:投喂|请你|给你|喂你)/.test(stripName(e.text,names)))) return [];
    const food=foodFor(e.text,names);
    return food ? [{who:e.user,food}] : [];
  });
}
export type Receipt = { at:number; food:string; after:number; gain:number; who?:string };
export type Serving = Offer & {result:string; receipt?:Receipt};
const regular = [
  {hour:8,title:"早餐",after:85},
  {hour:12,title:"午饭",after:85},
  {hour:18,title:"晚饭",after:85},
];
const minute=60000;
export function meals(now:number,snacks:Receipt[]) {
  const today=new Date(now);
  const calendar=regular.map(m=>({...m,at:today.setHours(m.hour,0,0,0)}));
  const eaten=calendar.filter(m=>m.at<=now);
  const last=eaten.at(-1);
  const baseline=last ?? {at:today.setDate(today.getDate()-1),after:85};
  const snack=snacks.at(-1);
  const remaining=(m:{at:number;after:number})=>Math.max(15,m.after-Math.floor(Math.max(0,now-m.at)/(6*minute)));
  const fullness=Math.max(remaining(baseline),snack ? remaining(snack) : 0);
  const sleepy=!!snack && snack.after>=95 && now-snack.at<45*minute;
  const next=calendar.find(m=>m.at>now);
  return {fullness,eaten,next:next ? next.hour+" 点吃"+next.title : "明早 8 点吃早餐",sleepy};
}
function category(food:string) {
  return food.match(/蛋糕|奶茶|饼干|鱼干|牛奶/)?.[0] ?? food;
}
// 生成前只做推演。只有最终回复送达后才交给 Life.observe 落盘。
export function serve(offers:Offer[],snacks:Receipt[],now:number,wish:string):Serving[] {
  const seen=[...snacks];
  let total=meals(now,seen).fullness;
  return offers.map(({who,food})=>{
    const amount=portions.get(food)??0;
    const repeats=seen.filter(s=>day(s.at)===day(now) && category(s.food)===category(food)).length;
    const decline=!amount ? "不爱吃，婉拒" :
      total>=90 ? "已经很饱了，没吃" :
      seen.some(s=>s.who===who && now-s.at<90*1000) ? "上一口还没咽下，先不吃" :
      repeats>=2 ? "今天吃腻了，想换个口味，没吃" : "";
    if (decline) return {who,food,result:decline};
    const gain=Math.min(100-total,repeats ? Math.ceil(amount/2) : amount);
    total+=gain;
    const receipt={who,at:now,food,gain,after:total};
    seen.push(receipt);
    const reaction=repeats ? "吃了一小半" : category(wish)===category(food) ? "正好馋这个，开心地吃了" :
      /草莓|蛋糕|奶茶|鱼干/.test(food) ? "喜欢，开心地吃了" : "吃了";
    return {who,food,receipt,result:reaction+(total>=95 ? "，饱得有点困":"")};
  });
}
export function servingHints(servings:Serving[],users:string[]) {
  return servings.map(({who,food,result})=>({speaker:users.indexOf(who)+1,food,result:"我"+result}));
}
