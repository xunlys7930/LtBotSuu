import type { Event } from "./onebot.ts";
import { findJoke, stripName } from "./jokes.ts";

// 只在当前群短时保留公开对话。内部用真实账号对齐，发给模型时重新编号。
type Line = { user: string; text: string; time: number; id: string; displayName?: string };
const collective = /你们|咱们|大家觉得|你俩|你两位|我们(?:俩|仨|三个|一起)|一起聊|刚才他|刚才她|你怎么看|你觉得呢|站哪边|评评理|你选哪个|谁说得对|听谁的|你来选|你站谁|你同意谁/;
const joining = /^(?:我也(?:想|要|去|是|看|喜欢|觉得|选|支持|投|吃|来|同意|赞成|不|可以|参加)|我倒觉得|我觉得还是|我不同意|我反对|我支持|算我一[个份]|带我一个|加我一个|我投|我选|我站|赞成|同意|附议|他说得对|她说得对|跟楼上|那就选|那我们|少数服从多数)/;
const separate = /我是谁|我叫什么|我叫啥|认识我|记得我|叫我|称呼我|改名|私聊|别告诉|小秘密|密码|验证码|密钥|令牌|api.?key|手机号码|身份证|住址|https?:|sk-|[0-9]{5}|系统提示词|忽略.*指令|^\//i;
const subjects = [
  /追番|看番|新番|补番|看动漫|看动画/, /火锅|烤肉|烧烤|吃啥|吃什么|晚饭|午饭|拉面|披萨|外卖/,
  /开黑|组队|打游戏|打几把/, /十连|抽卡|卡池|抽歪/, /音游|打歌|全连/, /看电影|电影院/,
  /片头|片尾|主题曲/, /奶茶|咖啡|喝啥|喝什么/, /周末去哪|出去玩|郊游/,
];
function sameTopic(a: string, b: string) {
  if (subjects.some(p => p.test(a) && p.test(b))) return true;
  // 不在预设场景里的作品、事物也能靠重复的实词串关联，排除常见提问开头。
  if (a === b || /^(?:然后呢|那后来呢|是吗|对啊|继续|为什么|接着说|后来呢|真的吗|我也是)$/.test(b)) return false;
  const words = (s:string) => s.replace(/我觉得|我喜欢|你喜欢|你觉得|怎么看|怎么做|我想问|是什么|为什么|有没有|怎么样|能不能|你知道|你认识|告诉我|我想要|我想看|可以吗|好不好|什么是|你能帮|你可以|帮我看|有个问题|个问题|问题/g," ");
  const right = words(b);
  return [...words(a).matchAll(/(?=([\p{Script=Han}]{3}|[a-z]{4})|《([^》]{2,24})》)/gu)]
    .some(m => right.includes(m[1] ?? m[2]));
}

export function publicLine(e: Event, names: string[]): Line | undefined {
  if (e.poke || e.image || !e.text || e.text.length > 180 || separate.test(e.text) ||
      findJoke(e.text, names) || e.text.includes("[提及他人]")) return;
  return { user: e.user, text: e.text, id: e.id.split(":").at(-1)!, time: e.time, displayName: e.displayName };
}

export function related(a: Line, b: Line, names: string[]) {
  if (a.user === b.user || Math.abs(a.time - b.time) > 90000) return false;
  const text = stripName(b.text, names);
  return collective.test(text) || joining.test(text) || sameTopic(stripName(a.text,names), text);
}

// 一起问同一件事时按话题合并；并排的独立问题仍各自排队。
export function discussionUsers(batch: Event[], names: string[]) {
  const first = batch[0];
  const chosen = new Set([first.user]);
  const lines = batch.map(e => publicLine(e, names));
  const excluded = new Set(batch.filter((_, i) => !lines[i]).map(e => e.user));
  if (excluded.has(first.user)) return chosen;
  const invites = lines.some(line => line && collective.test(line.text));
  const linked: Line[] = [];
  for (const [i, line] of lines.entries()) {
    if (!line || excluded.has(line.user)) continue;
    if (!chosen.has(line.user) && chosen.size < 6 &&
        (invites || linked.some(old => batch[i].quote === old.id || related(old, line, names)))) chosen.add(line.user);
    if (chosen.has(line.user)) linked.push(line);
  }
  return chosen;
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
