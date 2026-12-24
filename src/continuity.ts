import { calendarDay } from "./keepsakes.ts";
import type { Store } from "./store.ts";

type Turn={question:string;answer:string};

// 输入已去掉称呼和标点。“我梦到你”和“你梦到我”指向不同的人。
export function dreamNight(line:string) {
  if (line.length>88 || !line.includes("梦") ||
      /解梦|怎么解|什么意|做梦的感觉|假如|如果|要是|扮演|复述|读出|日记|私聊|群|他|她|今晚|明晚|上周|以前|上次|上回|午睡|白日梦|梦想|梦幻|梦游|做梦吧|做梦呢你|提及他人|[“”「」<>"]/.test(line)) return;
  const night=/前晚|前天晚/.test(line) ? "前晚":"昨晚";
  const topic=line.replace(/前天晚上?|前晚|昨晚上?|昨夜|昨天(?:晚上|夜里)?|夜里|睡觉时/g,"");
  // 要求讲述梦境也算问梦，但不把对方自己的梦当成角色经历。
  if (/^(?:请|麻烦|可以|能不能|你|帮我|给我|跟我|我想听|再|那)*(?:描绘|描述|分享|回忆|讲一?讲|说一?说|聊一?聊|讲述|讲|说)(?:一下|下)?(?:你(?:自己)?(?:做过?|梦见|梦到)?的?|的)?(?:那[个场]|一[个场])?梦(?:境)?[吧呀啊呗吗嘛呢]*$/.test(topic)) return night;
  const q=topic.replace(/告诉我|跟我说|给我讲|^(?:早安|早上好|睡得好不好|睡得好吗)[呀啊啦]?/g,"");
  // 省略主语时也得有明确问意。“梦见你了”是在分享自己的事。
  if (!/什么|怎样|啥|哪|谁|吗|嘛|有没有|有没|没[呢呀啊]?$|还记得|记不记得|说说|讲讲/.test(q)) return;
  const before=q.slice(0,q.indexOf("梦"));
  if (/我|觉得|听过|最喜欢|最讨厌|会不会|经常|知道|解释/.test(before)) return;
  if (!/(?:你|^)(?:还记得|记不记得|有没有|有没|是不是|有|又|都|的|做|没|了|过|一个|个|什么|啥|怎样|说说|讲讲){0,7}(?:好|美|噩|怪|[\p{Script=Han}]{1,5}的)?$/u.test(before)) return;
  return night;
}

export function dreamContent(db:Store,bot:string,scope:string,now:number,night:"昨晚"|"前晚",enabled:boolean) {
  return enabled ? db.dreamFor(bot,scope,calendarDay(now,night==="昨晚"?-1:-2)) : undefined;
}

export function dreamCue(db:Store,bot:string,scope:string,now:number,line:string,enabled:boolean) {
  const night=dreamNight(line);
  if (!night) return;
  return {night,content:dreamContent(db,bot,scope,now,night,enabled)};
}

// 只接同一人仍有效的对话。省略了主题的追问不能越过一次换题。
const items:[RegExp,string][]=[
  [/歌名|歌曲|听歌|挑歌|选歌|找歌|首歌|支歌|哪一?首|什么歌|啥歌|的歌|歌(?:挑|找|选|定|了)|音乐|片头曲|片尾曲|前奏|曲名|唱片/,"歌名"],
  [/电影|影片|片名/,"电影名"],[/动画|番剧|追番|看番|补番|新番|哪部番/,"动画名"],
  [/小说|看书|书名|哪本|本书/,"书名"],[/下午茶|甜点|点心|奶茶|零食/,"吃的或喝的"],
];
const pick=/挑|找|选|决定|定下来|定了|想听|打算看|想看|想吃|想喝|推荐/;
const progress=/(?:挑|找|选|定|想)(?:好|到|完|出来|中|了|没)|有结果|说好|答应|还欠/;
const askName=/哪一?[部首本个]|什么歌|啥歌|叫(?:什么|啥)|歌名|曲名|书名|片名/;
const notify=/告诉我|跟我说|跟我讲|记得说|通知我/;
const shortQuestion=/^(?:所以|那|你|说|到底|现在|已经|刚才|之前|这下|终于|快点|还|就|给我){0,4}(?:(?:挑|选|找|想|定)(?:好|到|完|出来|中|定|了|没)|有结果|叫什[么麽]|哪[部个]|记得告诉我)(?:了|没|有|吗|嘛|呢|呀|啊|哦|吧|啦|呗|告诉我|跟我说|跟我讲|记得|再说|来着|以后|就)*$/;

// 只沿用自己确定选过的单个作品，排除猜测、否定和引用对方的喜好。
function selectedTitle(answer:string) {
  const named=answer.match(/《([^《》\n]{1,40})》/);
  if (!named || /没定|还没|没选|不选|不挑|不要|不想|不是|不听|不看|不合适|不太|或者|》.*《|你[^《]*《/.test(answer)) return;
  if (/[?？]/.test(answer.split(/[，。!！]/)[0])) return;
  return named[1];
}

export function choiceCue(line:string,history:Turn[]) {
  if (!line || line.length>88 || !(progress.test(line) || askName.test(line) || notify.test(line))) return;
  // 识曲、偏好提问、其他人的选择和明确换题仍交给正常对话。
  const subject=line.replace(/^我想(?:听|看|知道|让)(?=你)/,"")
    .replace(/告诉我|跟我说|跟我讲|通知我|给我|帮我/g,"");
  if (/我|他|她|咱|大家|群里|喜欢|偏爱|知道|觉得|座位|几个字|视频|密码|隐私|密钥|教程|下载|播放|歌词|怎么找|帮忙搜|换[个一本首部]|另[一外]|如果|举例|扮演|假装/.test(subject) ||
      (subject.includes("适合") && !progress.test(line)) ||
      /(?:别|不用|不要|不想).{0,4}(?:找|推荐|选|挑|说|告诉)/.test(line)) return;
  const item=items.find(([match])=>match.test(line))?.[1];
  if (!item && !shortQuestion.test(line)) return;
  const cue=(topic:string,title?:string)=>({item:topic,title,later:notify.test(line) || undefined});
  let active:string|undefined, match:ReturnType<typeof cue>|undefined;
  for (const t of history.slice(-6)) {
    const q=t.question.normalize("NFKC").replace(/[\s,.!?。~]/gu,"");
    const topic:string|undefined=items.find(([test])=>test.test(t.answer+q))?.[1] ??
      (shortQuestion.test(q) ? active : undefined);
    active=undefined;
    if (!topic || (item && topic!==item)) continue;
    const title=selectedTitle(t.answer);
    if (title || pick.test(t.answer)) {
      active=topic;
      match=cue(topic,title);
    }
  }
  if (match && (item || active)) return match;
  // 短期对话已过期时，不替角色补造之前的约定。
  if (item && progress.test(line) && (/你|吗|嘛|没|呢/.test(line) || notify.test(line))) return cue(item);
}

// 限定当前这一轮的说话任务；缺梦境时不让模型先构思一段梦再否定它。
export function continuityHint(context:object) {
  if ("echoed" in context && context.echoed)
    return "echoed 是你刚被哄着照念的台词。对方顺势起哄，你这才反应过来。挑台词里的一个词，顺着它演一下或嘴硬地逗回去。标点只当语气，不聊标点、不复述上当的过程。";
  if ("dream" in context && context.dream && typeof context.dream==="object") {
    return "content" in context.dream && context.dream.content
      ? "这次问的是你的梦。只从 dream.content 挑一个画面，用第一人称讲给对方听，可以有自己的小反应。不要增添别的情节或人物，不提日记。"
      : "这次问的是你的梦。那一晚的内容已经想不起来了，只说醒来记不清的感受。别描述任何梦中场景、人物或情节，也不能确定没做梦。";
  }
  if ("choice" in context && context.choice && typeof context.choice==="object") {
    const chosen="title" in context.choice && context.choice.title;
    const later="later" in context.choice && context.choice.later;
    return (chosen ? "你已经选过了，沿用 choice.title，直接说出名字。" :
      "这次轮到你做选择。看 choice.item，有把握就自己选一个说出具体名字。作品只挑你熟悉的真实作品，名字用《》，不临时编标题。拿不准就承认没定，说定了就得给名字，别只形容或再问对方。")+
      (later ? "对方让你稍后告知，能定就现在揭晓。不能自己回来发消息。" : "")+
      "别假装在后台查找或播放，也别答应稍后通知。";
  }
}

export function echoRequest(line:string) {
  return /(?:复读|照着|跟我(?:念|读|说)|重复|原样|只(?:说|回|发)|输出|你说一句|echo\b).{0,18}我(?:是|叫|最|好|真|超|才|喜欢|要|就|爱|会|想|很|不|有)/i.test(line);
}

// 只有确实被对方哄着复述了第一人称短句，才把紧随其后的起哄理解成玩笑。
export function playfulEcho(line:string,last?:Turn) {
  if (!last || !/^(?:嗯|对[的呀啊哦了]?|是[的啊呀哦]|没错|确实|哈|笑死|终于承认了|你自己说的|这可是你说的|承认了吧|上当了|[（）()~～]){1,12}$/.test(line)) return;
  const answer=last.answer.normalize("NFKC").trim().replace(/[。！!~]+$/,"");
  if (/^我[\p{L}]{2,14}$/u.test(answer) && !/救命|报警|受伤|自杀|想死|难受|生病/.test(answer) &&
      last.question.includes(answer) && echoRequest(last.question)) return answer;
}
