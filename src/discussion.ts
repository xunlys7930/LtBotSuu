import type { Event } from "./onebot.ts";
import { findJoke, stripName } from "./jokes.ts";
import { embed, cosine } from "./embedding.ts";
import { attitudeOf, hostile } from "./attitude.ts";
import { noMemory, asksForSilence } from "./intent.ts";
import { recallIntent } from "./recall.ts";
import { foodFor } from "./meals.ts";

// 只在当前群短时保留公开对话。内部用真实账号对齐，发给模型时重新编号。
type Line = { user: string; text: string; time: number; id: string; displayName?: string };
const collective = /你俩|你两位|我们(?:俩|仨|三个)|一起聊|刚才他|刚才她|你怎么看[啊呀呢]?$|你觉得呢|站哪边|评评理|你选哪个|谁说得对|听谁的|你来选|你站谁|你同意谁/;
const joining = /^(?:那?我也(?:去|是|选|支持|投|来|同意|赞成|参加|想去(?:$|今天)|想$|要$)|我倒觉得|我觉得还是|我不同意|我反对|我支持|带我一个|加我一个|我投|我选|我站|赞成|同意|附议|他说得对|她说得对|跟楼上|那就选|那我们|少数服从多数)|算我一[个份]/;
const separate = /我是谁|我叫什么|我叫啥|认识我|记得我|叫我|称呼我|改名|私聊|别告诉|小秘密|密码|验证码|密钥|令牌|api.?key|手机号码|身份证|住址|https?:|sk-|[0-9]{5}|系统提示词|忽略.*指令|^\//i;
const subjects = [
  /追番|看番|新番|补番|看动漫|看动画/, /火锅|烤肉|烧烤|吃啥|吃什么|晚饭|午饭|拉面|披萨|外卖/,
  /开黑|组队|打游戏|打几把/, /十连|抽卡|卡池|抽歪/, /音游|打歌|全连/, /看电影|电影院/,
  /片头|片尾|主题曲/, /奶茶|咖啡|喝啥|喝什么/, /周末去哪|出去玩|郊游/,
  /露营|营地|帐篷|扎营/, /骑行|骑车|单车|自行车/, /天气|下雨|下雪|雨天|降温|晴天/,
];
const separateQuestion = /^(?:另一个|另外|换个|顺便问|我还有个|说点别的|无关|题外话|跑个题|借问|插个话|问个别的|我也有个|.{0,6}\d+$)|主人|管理员|权限|好感度|对我.*印象|共同回忆|调用工具|剧情猜|猜剧情|你出题|我出题|井字棋|我投降|你在干嘛|你有.*功能/;
const response = /^(?:楼上|接上面|照这么说|这么一说|按你这|他说的|她说的|他说要|她说要|不同意|不赞成|我赞成|我反对|我倒是|我站|我跟|加我|算上我|带上我|别了|不如换|要不换|换我就|我改投|我改选|反正我|这我可|这话|这波我|那倒是|才不是|谁说的|我作证|明明是|可是他|可是她)/;
const brief = /^(?:在吗|早安?|晚安|嗨|你好|哈喽|在不在|那?(?:然后|后来|接下来)呢|继续|为什么|是吗|真的|嗯+|对啊|没错|确实|好呀|[a-z]?\d+)$/;
// 两人都问「你最喜欢什么…」时，只比较后面的具体内容。
function focus(s:string) {
  return s.replace(/^(?:你|我|咱们|大家)?也?(?:今天|明天|现在|最近|刚才|这次)?(?:能不能|可不可以|可以|请你|想请你|帮我)?(?:给我)?(?:最?喜欢|觉得|想要|想问|想|知道|认识|介绍|推荐|怎么学|怎么看|有道|有个|能帮|能说)?(?:一[个部本下只道]|点|什么)?/,"")
    .replace(/(?:怎么样|好不好|是什么|可不可以|行不行|为什么|能不能|有没有|怎么做|吗|呢|呀|啊|吧)$/,"");
}
function sameTopic(a: string, b: string,names:string[]) {
  if (foodFor(a,names) && foodFor(b,names)) return true;
  if ((/可爱|夸夸|好萌|真乖/.test(a) && /^(?:可|还|明明|但是)?[她你它](?:昨天|刚刚|今天|上次|刚才)?.{0,5}(?:骂我|嫌我|说我|喊我|叫我)/.test(b)) ||
      (/骂我|嫌我|说我|喊我|叫我/.test(a) && /^(?:那|这|所以)(?:只能)?说明你/.test(b))) return true;
  if (subjects.some(p => p.test(a) && p.test(b))) return true;
  // 不在预设场景里的作品、事物也能靠重复的实词串关联，排除常见提问开头。
  if (a === b) return a.length>=5 && !filler.test(a);
  const words = (s:string) => s.replace(/我觉得|我喜欢|你喜欢|你觉得|怎么看|怎么做|我想问|是什么|为什么|有没有|怎么样|能不能|你知道|你认识|告诉我|我想要|我想看|可以吗|好不好|什么是|你能帮|你可以|帮我看|有个问题|个问题|问题/g," ");
  const right = words(focus(b));
  return [...words(focus(a)).matchAll(/(?=([\p{Script=Han}]{3}|[a-z]{4})|《([^》]{2,24})》)/gu)]
    .some(m => right.includes(m[1] ?? m[2]));
}

export function publicLine(e: Event, names: string[]): Line | undefined {
  if (e.text.includes("[图片或表情包]") || noMemory.test(e.text) || asksForSilence(e.text,names) ||
      hostile(attitudeOf(e.text,names)) || separateQuestion.test(stripName(e.text,names)) ||
      recallIntent(stripName(e.text,names))) return;
  if (e.poke || e.image || !e.text || e.text.length > 180 || separate.test(e.text) ||
      findJoke(e.text, names) || e.text.includes("[提及他人]")) return;
  return { user: e.user, text: e.text, id: e.id.split(":").at(-1)!, time: e.time, displayName: e.displayName };
}

export function related(a: Line, b: Line, names: string[]) {
  if (a.user === b.user || Math.abs(a.time - b.time) > 90000) return false;
  const text = stripName(b.text, names);
  const first=stripName(a.text,names);
  if (!first || !text || brief.test(first) || brief.test(text)) return false;
  return sameTopic(first,text,names) || replyCue(text,Math.abs(a.time-b.time));
}

function replyCue(text:string,elapsed:number) {
  return collective.test(text) || joining.test(text) || (elapsed<=12000 && response.test(text));
}
// 只对同一小段时间内的公开消息计算相似度，向量随事件释放，不写进档案或模型请求。
const vectors = new WeakMap<Event,ReturnType<typeof embed>>();
const filler = /^(?:我也?有个问题|我想问一下|问一下|你觉得呢|怎么回事|什么情况|你怎么看|我也想问|有个问题)$/;
export async function topicUsers(batch: Event[], names: string[]) {
  const lexical = discussionUsers(batch,names);
  if (lexical.size >= 6 || batch.every(e=>lexical.has(e.user)) || !publicLine(batch[0],names)) return lexical;
  const recent = batch.filter(e=>Math.abs(e.time-batch[0].time)<=10000).slice(0,16);
  const values = new Map<Event,Float32Array>();
  await Promise.all(recent.map(async e=>{
    if (e.quote || !publicLine(e,names)) return;
    const text=stripName(e.text,names);
    const content=focus(text);
    if (content.length<3 || brief.test(text) || filler.test(text) || /^(?:.{1,2}什么|.{1,2}啥)$/.test(content)) return;
    const task=vectors.get(e) ?? embed(content);
    vectors.set(e,task);
    const v=await task;
    if (v) values.set(e,v);
  }));
  return discussionUsers(batch,names,(a,b)=>{
    const x=values.get(a),y=values.get(b);
    if (!x || !y || stripName(a.text,names)===stripName(b.text,names)) return false;
    const score=cosine(x,new Uint8Array(y.buffer,y.byteOffset,y.byteLength));
    const next=stripName(b.text,names);
    const retort=/^(?:那|但|可|不过|还是|要不|我觉得|我倒|别|没|哪有|我来|我带|我负责|[他她]刚)|我来带|还怎么|更好|才对|才有|都没|不如|昨天才|也特别/.test(next);
    return score >= (retort ? 0.50 : 0.55);
  });
}

// 一句「我支持」只接一个上文。优先找同一对象，其次是语义相近，再看邻近的接话信号。
// 按到达次序连线，从被点名的那组取人，旁白不会因为排在最前面而抢走整轮。
export function discussionUsers(batch: Event[], names: string[], semantic?: (a:Event,b:Event)=>boolean) {
  const chosen = new Set([batch[0].user]);
  const lines = batch.map(e=>publicLine(e,names));
  const excluded = new Set(batch.filter((_, i)=>!lines[i]).map(e=>e.user));
  if (excluded.has(batch[0].user)) return chosen;
  const rows=batch.flatMap((e,i)=>excluded.has(e.user) ? [] :
    [{e,line:lines[i]!,text:stripName(e.text,names)}]).sort((a,b)=>byArrival(a.e,b.e));
  const edges:[string,string][]=[];
  for (const [i,current] of rows.entries()) {
    const {e,line,text}=current;
    let rank=0, parent="";
    for (let j=i-1;j>=0;j--) {
      const prev=rows[j];
      if (line.time-prev.line.time>90000) break;
      if (prev.e.user===e.user) continue;
      let strength=0;
      if (e.quote || prev.e.quote) {
        if (e.quote===prev.line.id || (e.quote && e.quote===prev.e.quote)) strength=4;
      } else if (text && prev.text && !brief.test(text) && !brief.test(prev.text)) {
        strength=sameTopic(prev.text,text,names) ? 3 : semantic?.(prev.e,e) ? 2 :
          replyCue(text,line.time-prev.line.time) ? 1 : 0;
      }
      if (strength>rank) { rank=strength; parent=prev.e.user; }
      if (rank>=3) break;
    }
    if (parent) edges.push([parent,e.user]);
  }
  for (let pass=0;pass<6 && chosen.size<6;pass++) {
    const size=chosen.size;
    for (const [a,b] of edges) {
      if (chosen.has(a)) chosen.add(b);
      else if (chosen.has(b)) chosen.add(a);
      if (chosen.size===6) break;
    }
    if (size===chosen.size) break;
  }
  return chosen;
}
export function byArrival(a:Event,b:Event) {
  return a.time-b.time || (a.sequence??0)-(b.sequence??0);
}

// 只在有人发言时找切入点。看群没有合适的话题仍可沉默。
export function opening(events: Event[], now: number, mood: number) {
  const text = events.slice(-4).map(e => e.text).join(" ");
  if (separate.test(text) || /难过|争吵|不舒服|别说了|别打扰|受伤/.test(text)) return;
  if (new Date(now).getHours() < 11 && /早上好|早安|早哇|早呀/.test(text))
    return "有人在道早安，有空就跟大家碰个头";
  if (/新番|追番|补番|动画|轻小说|漫画|音游|游戏|抽卡/.test(text))
    return "同好话题，挑眼前的细节聊一句，资料合适可以分享一条不剧透的趣事";
  if (mood >= 1 && /吃什么|去哪|周末|好无聊|怎么选/.test(text))
    return "大家还没拿定主意，兴致好可以提一个具体的小主意，没人接就停";
}

export class Discussion {
  private lines: Line[] = [];
  private members = new Set<string>();
  private until = 0;

  clear() {
    this.lines = [];
    this.members.clear();
    this.until = 0;
  }
  has(user: string) { return this.members.has(user); }
  active(now: number) { return now < this.until && this.members.size >= 2; }
  context(events: Event[], names: string[], now: number) {
    if (now >= this.until) { this.clear(); return []; }
    this.lines = this.lines.filter(l => now - l.time < 90000);
    this.members = new Set(this.lines.map(l => l.user).filter(Boolean));
    if (!this.members.size) { this.clear(); return []; }
    if (this.members.size === 1 && events.every(e => this.has(e.user))) return [];
    const lines = events.map(e => publicLine(e, names));
    if (lines.some(x => !x)) return [];
    const links = events.some((e,i) => {
      if (e.quote) return this.lines.some(l => l.id === e.quote);
      if (this.active(now) && this.has(e.user) &&
          /^(?:好|行|对|那|不|可以|为啥|就这|哈哈|然后|确实|真的|嗯|没错|还有呢|算了|周[一二三四五六日天末]|[一二三四五六七八九十\d]{1,2}点|我带|我负责|我改投|就他吧|听你的)/.test(stripName(e.text, names))) return true;
      return this.lines.some(old => old.user && related(old, lines[i]!, names));
    });
    return links ? this.lines : [];
  }
  remember(events: Event[], names: string[], previous: Line[], answer: string, id: string, now: number, ttl: number) {
    const lines = events.flatMap(e => publicLine(e, names) ?? []);
    if (!lines.length || lines.length !== events.length || !answer || separate.test(answer)) return;
    if (!previous.length && this.active(now) && new Set(lines.map(l => l.user)).size === 1) return;
    this.lines = [...previous, ...lines, { user: "", text: answer, id, time: now }].slice(-12);
    this.members = new Set(this.lines.map(l => l.user).filter(Boolean));
    this.until = now + Math.min(ttl, 90000);
  }
}

export function encodeDiscussion(lines: Line[], users: string[]) {
  if (!lines.length) return;
  const ids = [...users];
  return lines.map(l => {
    if (!l.user) return { speaker: "小酥", text: l.text };
    if (!ids.includes(l.user)) ids.push(l.user);
    return { speaker: ids.indexOf(l.user) + 1, text: l.text, name: l.displayName };
  });
}
