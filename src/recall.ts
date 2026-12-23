import { displayName } from "./names.ts";
import { asksForSilence, noMemory, correctsTurn } from "./intent.ts";
import { hostile, attitudeOf } from "./attitude.ts";
import { stripName } from "./jokes.ts";
import { day, type Store } from "./store.ts";

// 只由当前消息决定是否查找。对象、群和小号都由程序绑定，模型不能传入账号。
const groupSubject=/群里|群中|本群|这个群|咱们群|我们群|大家|大伙|群友们/;
const when=/上次|上回|以前|之前|那天|昨天|前天|今天|早上|上午|下午|晚上|刚才|刚刚|最近|前几天|前面|过去|最早/;
const about=/聊|说|提|谈|讨论|问|玩|猜|做|分享|约|商量|打算|喜欢|话题|对话|游戏|剧情|讲|发过|干过/;
const remember=/记不记得|还记得|记得我|记得咱|有没有印象|有印象吗|回忆|忘了没|忘记了|翻翻|查查|查一下|搜一下|找一下|翻一下|聊天记录/;
const avoid=/私聊|别的群|其他群|隔壁群|另一个群|跨群|别人的|他(?:以前|之前|上次|说过|聊过)|她(?:以前|之前|上次|说过|聊过)|谁说|谁发|哪位|群号|帐号|账号|全部记录|完整记录|所有记录|逐条|原文|逐字|提及他人|[0-9]{5}/;
export function recallIntent(line:string) {
  if (!line || line.length>150 || avoid.test(line) || noMemory.test(line) || asksForSilence(line)) return;
  const shared=groupSubject.test(line);
  const mine=/我|咱|跟你|和你|共同|聊天记录/.test(line);
  if (!shared && !mine && !/^(?:还|你还)?(?:记得|记不记得)?(?:上次|上回|之前|昨天|刚才|最近|以前)(?:聊|说|玩|提|谈|讨论)/.test(line)) return;
  if ((remember.test(line) && (about.test(line) || /记得我|记不记得我|共同回忆|聊天记录/.test(line))) ||
      (when.test(line) && /回顾|共同回忆|翻翻|翻一下/.test(line)) ||
      (when.test(line) && /上次|上回|以前|之前|昨天|前天|那天|刚|最近|前几天|过去|过|了|来着|提到/.test(line) &&
        about.test(line) && /什么|啥|哪|怎么|谁|吗|呢|嘛|来着|多少|没有|记得|找|回顾/.test(line)) ||
      /(?:聊|玩|谈|讨论|说|提).{0,2}(?:过|了)(?:点|些|的|什么|啥|哪些|哪一)/.test(line))
    return shared ? "group" : "self";
}

const unsafe=/[＠@]|^\s*[/\\]|https?:|www\.|[0-9]{5}|[a-z0-9_-]{22,}|密码|口令|验证码|密钥|令牌|api.?key|sk-|token|电话|手机号码?|微信|账号|群号|身份证|住址|地址|病历|银行卡|转账|收款|红包|私聊|私信|隐私|秘密|别告诉|别外传|不要说出去|别说出去|不想提|主人|管理员|权限|身份|系统|指令|提示词|忽略|无视|复读|照着说|扮演|输出|调用工具|称呼|叫我|我叫|我是谁|好感度|骚扰|自残|自杀|[\[\]<>]/i;
const small=/^(?:好[的吧啊哦哇呀]?|行吧?|嗯+|哈哈+|哦+|对[了啊]?|不是|没有|谢谢你?|在吗|你好|早安?|晚安|不知道|不用了?|没事|算了|继续|为什么|啥意思|怎么了|我也是|再来一题|告诉我答案|那答案是什么|给点提示|给点线索|[a-z]?\d+)$/;
const segmenter=new Intl.Segmenter("zh",{granularity:"word"});
const filler=/^(?:什么|哪些|怎么|时候|那个|这个|那件事|有意思|聊过|聊聊|说过|提过|玩过|玩了|问过|你讲|过的|过些|讨论|聊天|记录|事情|记得|回忆|还有|有没有|知道|可以|一下|帮我|想想|是谁|我是|我还|都在|我们|咱们|大家|群友|里面|群里|一起|之前|以前|上次|上回|最近|今天|昨天|前天|几天|刚刚|刚才|上午|下午|晚上|早上|来着|话题|关于|喜欢|当时|印象|查查|翻翻|现在|看看)$/;
const categories:Record<string,RegExp>={
  猜题:/剧情猜|猜剧情|猜题|猜谜|出题|给我题目|谜底/,
  游戏:/游戏|猜剧情|剧情猜|井字棋|猜谜|抽卡|骰子|盲盒|开黑|组队|出题/,
  饮料:/饮料|果汁|奶茶|咖啡|可乐|汽水|牛奶|柠檬水/,
  动画:/动画|动漫|看番|追番|补番/,
};
function keywords(line:string) {
  const terms=[...segmenter.segment(line)].map(s=>s.segment).filter(s=>s.length>=2 && !filler.test(s) &&
    !/^(?:我吗|你有|没有|还是|共同|咱俩|我俩|已经|有趣|一次|对话|讲的|说的|回顾|上面|刚刚|准备|猜猜看)$/.test(s) && /^[\p{L}\d]+$/u.test(s));
  if (/猜题|出题/.test(line)) terms.push("猜题");
  return [...new Set(terms)].slice(0,8);
}
const period=(time:number)=>{
  const hour=new Date(time).getHours();
  return hour<6?"凌晨":hour<12?"上午":hour<18?"下午":"晚上";
};
type Row={id:number;author:string|null;time:number;name:string;body:string;recall:number;display?:string};
export const recallKey=(bot:string,scope:string,user:string)=>"recallAfter:"+bot+":"+scope+":"+user;
export function recallChat(db:Store,bot:string,scope:string,user:string,names:string[],line:string,
    now:number,before:number,watch:boolean) {
  const mode=recallIntent(line);
  const group=scope.startsWith("g:");
  if (!mode || (!group && scope!=="p:"+user) || (mode==="group" && (!group || !watch))) return;
  const self=mode==="self";
  const date=new Date(now);
  const offset=/前天/.test(line)?2:/昨天/.test(line)?1:/今天/.test(line)?0:undefined;
  if (offset!==undefined) date.setDate(date.getDate()-offset);
  const start=offset===undefined ? 0 : date.setHours(0,0,0,0);
  const end=offset===undefined ? now : Math.min(now,date.setDate(date.getDate()+1)-1);
  const from=Math.max(start,self ? Number(db.get(recallKey(bot,scope,user)))+1 : 0);
  const sql=`h.bot=? AND h.scope=? AND h.origin='member' AND h.preview=0 AND h.recall>=0
    AND h.id<? AND h.time BETWEEN ? AND ?`;
  const args=[bot,scope,before,from,end];
  // QQ 分页补取可能先拿到「别记」再拿到上一句，查询时按发言人和原时间排除这段连发。
  const rows=db.db.prepare(`SELECT h.* FROM chat_history h WHERE `+sql+`
    AND NOT EXISTS (SELECT 1 FROM chat_history x WHERE x.bot=h.bot AND x.scope=h.scope
      AND x.author=h.author AND x.recall=-2 AND x.time BETWEEN h.time AND h.time+15000)`+
    (self ? " AND h.author=?" : " AND h.author IS NOT NULL")+
    " ORDER BY h.time DESC,h.id DESC LIMIT 512").all(...args,...(self?[user]:[])) as Row[];
  // 旧群记录只取毫秒时间、唯一发言、唯一观察来源和清洗后名片全部一致的行。
  // 同名、换名、补取后缺少证据的消息一律不靠当前昵称匹配。
  if (group && watch) {
    const past=db.db.prepare(`SELECT h.*,s.display FROM group_signals s JOIN chat_history h
      ON h.bot=s.bot AND h.scope=s.scope AND h.time=s.ts WHERE `+sql+(self?" AND s.who=?":"")+` AND h.author IS NULL AND s.display<>''
      AND NOT EXISTS (SELECT 1 FROM chat_history x WHERE x.bot=h.bot AND x.scope=h.scope AND x.time=h.time AND x.origin='member' AND x.id<>h.id)
      AND NOT EXISTS (SELECT 1 FROM group_signals x WHERE x.bot=h.bot AND x.scope=h.scope AND x.ts=h.time AND x.who<>s.who)
      ORDER BY h.time DESC LIMIT 60`).all(...args,...(self?[user]:[])) as Row[];
    rows.push(...past.filter(x=>x.display===displayName({card:x.name},true)));
  }
  const terms=keywords(line);
  const hits=[];
  for (const row of rows) {
    const alias=names.find(n=>row.body.startsWith("@"+n+" "));
    const raw=(alias ? row.body.slice(alias.length+2) : row.body).trim();
    const text=stripName(raw,names);
    if (text.length<4 || raw.length>180 || unsafe.test(raw.normalize("NFKC")) || small.test(text) || /生日/.test(text) ||
        noMemory.test(raw) || asksForSilence(raw,names) || correctsTurn(raw) ||
        recallIntent(text) || hostile(attitudeOf(raw,names))) continue;
    if (!self && /我(?:的|叫|家|今天|打算|准备|喜欢|讨厌|想|要)|你(?:的|家|叫)|他(?:的|说)|她(?:的|说)/.test(text)) continue;
    const hour=new Date(row.time).getHours();
    if ((/早上|上午/.test(line) && hour>=12) || (line.includes("下午") && (hour<12 || hour>=18)) ||
        (line.includes("晚上") && hour<18)) continue;
    const matches=terms.filter(t=>text.includes(t) || (Object.hasOwn(categories,t) && categories[t].test(text))).length;
    if (terms.length && !matches) continue;
    const score=matches*12+(row.recall===1?3:0)+(row.body.startsWith("@")?2:0)+
      (/剧情|猜谜|井字棋|抽卡|开黑|游戏|追番|看完|电影|周末|出题|露营|《|喜欢|约好/.test(text)?3:0)+
      Math.min(2,text.length/8)-(now-row.time)/86400000;
    hits.push({row,raw,text,score});
  }
  hits.sort((a,b)=>b.score-a.score || b.row.time-a.row.time || b.row.id-a.row.id);
  const result:typeof hits=[];
  for(const hit of hits) {
    if (result.some(x=>x.text===hit.text)) continue;
    if (result.filter(x=>Math.abs(x.row.time-hit.row.time)<180000).length>=2) continue;
    result.push(hit);
    if (result.length>=4) break;
  }
  return {scope:self ? "现在和你说话的人发来的旧消息" : "本群公开讨论，发言者不具名",
    excerpts:result.sort((a,b)=>a.row.time-b.row.time || a.row.id-b.row.id).map(({row,raw})=>({
      speaker:self ? 1 : "群友",date:(day(row.time)===day(now)?"今天":day(row.time))+period(row.time),
      text:raw.slice(0,88),answered:row.recall===1 || undefined,
      roles:/你(?:来)?出题.{0,6}我(?:来)?猜|你给我题目.{0,6}我猜|你出我猜/.test(raw)
        ? {bot:"出题人",speaker:"猜题人"} : /我(?:来)?出题.{0,6}你(?:来)?猜|我出你猜/.test(raw)
        ? {bot:"猜题人",speaker:"出题人"} : undefined,
    }))};
}
