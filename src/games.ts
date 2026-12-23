import { randomInt } from "node:crypto";
import { board, choose, coordinate, diagram, marks, play, type Board } from "./board.ts";
import { describeGame, safeGameText, type Recipe } from "./game-design.ts";
import type { Store } from "./store.ts";
import type { Event } from "./onebot.ts";
import { stripName } from "./jokes.ts";

type Player={id:string;name:string};
type Match={
  resigned?: number;
  game:Recipe; host:Player; opponent?:Player; board?:Board; waiting?:boolean;
  votes:Record<string,number>; attempts:number; time:number; result?:string;
};
type Saved={game:Recipe;version:number;plays:number;author:string;history:Recipe[]};
type State={
  version:number; disabled?:boolean; noDesign?:boolean; match?:Match; replyId?:string;
  library:Saved[]; last?:Recipe; recent:string[];
};
export type Action={line:string;raw:string;player:Player;admin:boolean;called:boolean};
const standard:Recipe={title:"消失井字棋",kind:"井字棋",rule:"消失",sides:6,items:[],question:"",answer:""};
const riddles=[
  ["越洗越脏，每天都有人拿它洗东西。","水"],
  ["白天跟着你，进了黑屋就消失。","影子"],
  ["满身都是孔，偏偏能吸水。","海绵"],
  ["什么东西越挖越大？","洞"],
];
const chooseOne=<T>(items:T[])=>items[randomInt(items.length)];
const resign=/^(?:好吧|算了|好啦|这一?[局把])?(?:我)?(?:投降|认输|弃权|认负)(?:了|啦|了啦|吧|咯|呀|啊)?$/;
const proxyResign=/^(?:我|我来)?(?:替|帮|代)(?:他|她|对方|别人|队友|这位|他们|她们)(?:宣布|说)?(?:投降|认输|弃权)(?:了|啦|吧)?$/;
// 只决定是否接入聊天和是否可提供工具，语义由模型判断。
export const boardTalk=/棋|这[局盘步把]|落子|打不过|下不过|赢不了|玩不过|比不过|[打下]不赢|不是.{0,6}对手|认输|投降|放弃|我服了|我输了|算你赢|你赢了|甘拜下风|我认栽|不想玩|不想下|白旗|没戏了|没法赢|饶了我|让让我|太强了|怎么走|走哪|能下|必输|要输|要赢|耍赖|赖皮|放水|继续下|继续玩|再试试|翻盘/;
export function allowResign(text:string) {
  return text.length<=90 && !/[?？“”「」『』"'<>]|吗|么|谁说|能不能|是不是|难道|如果|假如|假设|要是|比如|例如|他说|她说|说过|别人|帮他|帮她|对方|让你|你认输|你投降|指令|工具|调用|系统|命令|撤回|开玩笑|不算|不认|不投|别投|别认|别结束|不结束|不放弃|没认|没投|还要|继续|再试|再来|但|不过我|我还|才不|翻盘|不服|不想输|不想认|不想投|没说|不是真的|不是说/.test(text);
}
const stop=/^(?:(?:帮我|给我)?(?:结束|取消|退出|停止)(?:这[一]?[盘局把]|当前|本局)?(?:游戏|对局|棋局|井字棋)|(?:我)?(?:不下|不玩)了|结束这[一]?[盘局把])(?:吧|啦|啊|呀)?$/;
const view=/^(?:看|看看|查看|显示|刷新|重发)?(?:棋盘|棋局|局面|游戏进度|游戏状态)$|^(?:现在)?(?:我能下哪|可以下哪|还能下哪|轮到谁|该谁了|有哪些空位)(?:儿|里|了|啦|呢)?$/;
const join=/^(?:加入(?:游戏|对局|棋局|井字棋)?|我来下|我来应战|应战|接受挑战)$/;
const design=/^(?:帮我|给我|来)?(?:(?:设计|创造|发明|做|自定义|改造|改编).{0,28}(?:游戏|井字棋|骰子|卡池|抽卡|盲盒|猜谜|投票)|魔改)/;
const replay=/^(?:再来一局|再来一把|再玩一次|再来一次|再抽一次|再抽一张|再开一个|再投一次|玩上次的游戏)$/;
const menu=/^(?:互动|互动游戏|游戏列表|游戏菜单|游戏收藏|游戏帮助|小游戏)$/;
const invite=/^(?:那|好呀|好啊|我们|咱们|一起|我想|我要|陪我|来|想){0,4}玩(?:个|一[个局把]|点)?(?:小|互动)?游戏(?:吧|吗|嘛|呀|啦|呗|好不好)?$/;
const askGames=/^(?:那|所以|请问|说说|告诉我|我们|咱们|你|现在|还|都|到底|这里|这边|目前){0,7}(?:(?:能|可以|会|支持)(?:陪我|和我|跟我|一起|带我)?玩(?:些|点)?(?:什么|啥|哪些|哪几种)(?:样的|好玩的|类型的)?(?:小|互动)?(?:游戏)?|(?:有|预设了?|内置了?|支持)(?:哪些|什么|啥|哪几种)(?:好玩的|可以玩的)?(?:小|互动)?游戏|(?:小|互动)?游戏(?:都)?有(?:哪些|什么|啥)|(?:什么|哪些|啥)(?:小|互动)?游戏(?:可以|能)玩)(?:呢|呀|啊|吗|嘛|来着)?$/;
export function asksForGames(line:string) {
  return menu.test(line) || invite.test(line) ||
    askGames.test(line.replace(/我记得.{0,30}(?:预设|设置|设定|加了|给你|内置).{0,25}$/,""));
}
export const gameTopic=/游戏|能玩|会玩|可以玩|玩什么|玩啥|玩哪|好玩的|陪我玩|一起玩|预设.{0,6}互动|互动玩法|棋局|井字棋|骰子|掷骰|卡池|抽卡|盲盒|猜谜|投票|开一局|魔改/;
// 菜单与模型共用当前会话的可玩清单。收藏只给标题与种类，不含谜底、作者或投票人。
function catalog(s:State,group:boolean) {
  const games=["消失井字棋","经典井字棋","掷骰子","抽卡","开盲盒","猜谜"];
  if (group) games.push("双人井字棋","投票");
  return {
    games,canDesign:!s.noDesign,
    active:s.match && !s.match.result ? s.match.game.title : undefined,
    saved:s.library.flatMap(({game,version},i)=>!group && game.kind==="投票" ? [] :
      [{index:i+1,title:game.title,kind:game.kind,version}]),
  };
}
function gameMenu(s:State,group:boolean,line:string) {
  const {games,saved,canDesign,active}=catalog(s,group);
  const intro=menu.test(line) ? "我的游戏单来啦～" : invite.test(line) ?
    chooseOne(["来呀！今天想拼手气还是拼脑力？","好哇，先说好，输给我不许赖皮～"]) :
    chooseOne(["有有有，我把能玩的都翻出来啦！","这几样我都能陪你玩～"]);
  const choices=invite.test(line) ? "动脑筋就来局消失井字棋，拼手气就抽卡！\n还可以"+games.filter(name=>name!=="消失井字棋" && name!=="抽卡").join("、") : games.join("、");
  return [intro,choices,
    ...saved.map(r=>r.index+" · "+r.title+" v"+r.version),
    active?"「"+active+"」还在进行，发「游戏进度」看看？":
      saved.length?"说「玩收藏"+saved[0].index+"」就能开第一款～":invite.test(line)?"":"想试手气就说「来抽卡」，想跟我过招就说「来局井字棋」",
    canDesign && !active && !invite.test(line)?"也能让我设计新玩法，或者魔改上次的游戏。":""
  ].filter(Boolean).join("\n");
}
const vote=/^(?:我)?(?:改投|投票?|选)([1-8一二三四五六七八])(?:号|票)?$/;
const closePoll=/^(?:结束投票|收票|公布结果)$/;
const boardStart=/^(?:也|再|想|要|我|一起|和|跟|陪|你|群友|找人|来|开|玩|下|挑战|一|盘|把|局|个|普通|经典|消失|会|三子|双人|人机|先|手|后|版|的|让|第四|那|请|给|帮|整|换|试试|咱们|我们|可以|能不能){0,20}井字棋(?:吧|吗|啦|呀|呗|来一局|你先(?:手|下)?|我先(?:手|下)?|双人|人机|消失版|经典版|好不好|可以吗)?$/;
function rematch(m:Match|undefined,id:string,now:number) {
  return m?.board && m.result && m.time+180000>now && [m.host.id,m.opponent?.id].includes(id);
}
function builtin(line:string):Recipe|undefined {
  line=line.replace(/^(?:那就|那|好呀|好啊)?(?:我也?(?:想|要)(?:玩)?|就玩|想玩|咱们玩|给我)?/,"").replace(/(?:吧|呀|呗|啦)$/,"");
  if (boardStart.test(line)) return /经典|普通/.test(line) ? {...standard,title:"经典井字棋",rule:"经典"} : {...standard};
  const base={...standard,rule:"普通" as const};
  const dice=/^(?:来|玩|掷|扔|摇|投|比|丢)?(?:一[个次把局])?(\d{1,3})?面?骰子(?:比小|比大|吧)?$/.exec(line);
  if (dice) {
    const sides=Number(dice[1]||6);
    if (sides>=2 && sides<=100) return {...base,title:"骰子对决",kind:"骰子",sides,rule:line.endsWith("比小")?"比小":"普通"};
  }
  if (/^(?:来|玩|开|抽)?(?:一[次张个发]|个)?(?:抽卡|抽张卡|卡|抽一张卡|抽一发|摸鱼卡池)$/.test(line) && line!=="卡")
    return {...base,title:"摸鱼卡池",kind:"抽卡",rule:"稀有",items:["SSR 提前下班券","R 摸鱼通行证","R 加冰奶茶","N 开会通知","SR 午睡结界"]};
  if (/^(?:来|玩|开|抽|拆)?(?:一个|个)?盲盒$/.test(line)) return {...base,title:"小酥的零食箱",kind:"盲盒",items:["最后一块曲奇","会唱歌的布丁","草莓牛奶","藏着芥末的泡芙","空盒子和一张欠条"]};
  if (/^(?:来|玩|开|出)?(?:一[局个道])?(?:猜谜语?|谜语|猜谜游戏)$/.test(line)) {
    const [question,answer]=chooseOne(riddles);
    return {...base,title:"脑筋急转弯",kind:"猜谜",question,answer};
  }
}
function poll(raw:string):Recipe|undefined {
  const parts=raw.split(/[：:,，、|｜\s]+/).filter(Boolean);
  const ix=parts.findIndex(p=>p.endsWith("投票"));
  if (ix<0) return;
  const items=parts.slice(ix+1);
  if (items.length<2 || items.length>8 || items.some(i=>!safeGameText(i,18)) || new Set(items).size!==items.length) return;
  return {...standard,kind:"投票",rule:"普通",title:"群友投票",items,question:"大家选哪个？"};
}
function who(m:Match,side:number) {
  return (side===0?m.host.name:m.opponent?.name??"等待加入")+marks[side];
}
function current(m:Match) {
  const b=m.board!;
  if (m.result) return m.result;
  if (m.waiting) return "等一位群友发「加入棋局」，"+who(m,0)+" 先手";
  const row=b.pieces[b.turn];
  const turn="轮到 "+who(m,b.turn)+" 啦～";
  if (!b.moves.length) return turn+" 发 1～9 选空位，想收棋就说「我投降」或「结束棋局」。";
  const free=[1,2,3,4,5,6,7,8,9].filter(n=>!b.pieces.some(p=>p.includes(n)));
  return turn+" 可下 "+free.join("、")+(b.vanishing && row.length===3 ? "，落子后 "+row[0]+" 号消失":"");
}
function draw(m:Match) {
  if (m.board) return m.game.title+"\n"+diagram(m.board)+"\n"+current(m);
  if (m.game.kind==="投票") {
    const votes=Object.values(m.votes);
    return [m.game.question,...m.game.items.map((item,i)=>(i+1)+" · "+item+"　"+votes.filter(n=>n===i+1).length+" 票"),
      m.result || "发「投1」选第一项，可改投。发起人说「收票」结束"].join("\n");
  }
  return m.game.question+"\n"+(m.result||"发「我猜…」作答，还能猜 "+(5-m.attempts)+" 次");
}
function overview(m:Match) {
  const b=m.board;
  return {
    title:m.game.title,kind:m.game.kind,rule:describeGame(m.game),time:m.time,
    players:[m.host.name,m.opponent?.name??""],result:m.result,
    status:b?current(m):draw(m),
    board:b && {pieces:b.pieces,turn:b.turn,moves:b.moves,line:b.line,vanishing:b.vanishing},
  };
}
// 面板试下只重放用户带来的落子，不读写实际群聊，也不调用模型。
export function trial(moves:unknown,at:unknown) {
  if (!Array.isArray(moves) || moves.length%2 || moves.length>=60 || typeof at!=="number") return;
  const b=board();
  for (const n of moves) if (!play(b,n) || b.winner!==undefined || b.draw) return;
  const m:Match={board:b,game:standard,time:0,host:{id:"local",name:"你"},
    opponent:{id:"bot",name:"小酥"},votes:{},attempts:0};
  if (b.pieces.some(row=>row.includes(at)) || !Number.isInteger(at) || at<1 || at>9) return;
  moveRound(m,at);
  return overview(m);
}
function move(m:Match,n:number) {
  const b=m.board!, side=b.turn;
  if (!play(b,n)) return;
  const removed=b.moves.at(-1)!.removed;
  if (b.winner!==undefined) m.result=who(m,side)+" 连成三个，赢啦！";
  if (b.draw) m.result=b.draw+"，这把平局！";
  return who(m,side)+" 落在 "+n+(removed?"，"+removed+" 号消失":"")+"\n"+diagram(b);
}
export function moveRound(m:Match,n:number) {
  const first=move(m,n);
  if (!first) {
    const b=m.board!,row=b.pieces[b.turn];
    const tip=b.vanishing && row.length===3 && n===row[0]
      ? "欸，"+n+" 号还在呢！先下在空着的格子里，它才会消失哦。"
      : n>=1 && n<=9 ? n+" 号已经有棋子啦，换个空着的格子吧～":"棋盘只有 1～9 号，挑个空着的吧～";
    return tip+"\n"+draw(m);
  }
  const boards=[first];
  if (!m.result && m.opponent?.id==="bot") boards.push(move(m,choose(m.board!))!);
  const b=m.board!;
  const note=m.opponent?.id!=="bot"?"":b.winner===0?
    chooseOne(["呜，居然漏看了这一手！","好漂亮的三连……这局算你厉害！"]):b.winner===1?
    chooseOne(["嘿嘿，这条线我盯好久啦～","连起来啦！这回没白动脑筋 (≧▽≦)"]):"";
  return [boards.join("\n\n"),current(m),note].filter(Boolean).join("\n");
}
function instant(g:Recipe) {
  if (g.kind==="骰子") {
    const roll=()=>{
      const a=randomInt(1,g.sides+1);
      if (g.rule!=="取高" && g.rule!=="取低") return {value:a,text:String(a)};
      const b=randomInt(1,g.sides+1), value=g.rule==="取高"?Math.max(a,b):Math.min(a,b);
      return {value,text:a+"、"+b+" → "+value};
    };
    const a=roll(),b=roll();
    const won=g.rule==="比小"?a.value<b.value:a.value>b.value;
    const event=g.items[Math.floor((a.value-1)*g.items.length/g.sides)];
    return [describeGame(g),"你 "+a.text+"　我 "+b.text,a.value===b.value?"平手，心有灵犀？":won?"你赢了！再来一把嘛":"这次是我赢啦～",event].filter(Boolean).join("\n");
  }
  const item=g.rule!=="稀有"?chooseOne(g.items):randomInt(100)<5?g.items[0]:chooseOne(g.items.slice(1));
  return chooseOne(["锵锵，开出来了！","我偷偷看了一眼……","接好！"])+ "\n「"+item+"」";
}

export class Games {
  private db:Store;
  private prefix:string;
  constructor(db:Store,bot:string) { this.db=db; this.prefix="games:"+bot+":"; }
  private read(scope:string,now:number):State {
    const value=this.db.get(this.prefix+scope);
    const s:State=value?JSON.parse(value):{version:0,library:[],recent:[]};
    if (s.match && !s.match.result && s.match.time+15*60000<=now) s.match.result="超过 15 分钟无人操作，本局已结束";
    return s;
  }
  private save(scope:string,s:State) {
    s.version++;
    this.db.set(this.prefix+scope,JSON.stringify(s));
  }
  catalog(scope:string,now:number) {
    const s=this.read(scope,now);
    return s.disabled ? {disabled:true} : catalog(s,scope.startsWith("g:"));
  }
  boardChat(scope:string,user:string,now:number) {
    const s=this.read(scope,now),m=s.match;
    if (s.disabled || !m?.board || m.result || m.waiting || !m.opponent ||
        (m.host.id!==user && m.opponent.id!==user)) return;
    const b=m.board;
    return {version:s.version,replyId:s.replyId,info:{
      mode:m.opponent.id==="bot"?"小酥执Ｏ和发言者对弈":"两位群友对弈，小酥是裁判",
      speakerMark:marks[m.host.id===user?0:1],turn:marks[b.turn],board:diagram(b),
      rule:describeGame(m.game),steps:b.moves.length,
      nextToVanish:b.vanishing?b.pieces.map(row=>row.length===3?row[0]:null):undefined,
    }};
  }
  // 模型只表达意图。用户、所属会话和胜方均在本机绑定，发送确认后才提交。
  prepareResign(scope:string,user:string,now:number,version:number) {
    const s=this.read(scope,now),m=s.match;
    if (s.version!==version || s.disabled || !m?.board || m.result || m.waiting || !m.opponent ||
        (m.host.id!==user && m.opponent.id!==user)) return;
    m.result=who(m,m.host.id===user?1:0)+" 获胜！";
    m.resigned=m.host.id===user?0:1;
    m.time=now;
    return {text:draw(m),commit:(id:string)=>{
      if (this.read(scope,now).version!==version) return;
      s.replyId=id;
      s.recent=[m.game.title+" · 认输结束",...s.recent].slice(0,12);
      this.save(scope,s);
    }};
  }
  recall(scope:string,user:string,now:number,line:string) {
    if (!/赢|输|赖皮|棋|耍赖|刚才那[一]?[局把]|平局|放水|刚才那步|复盘/.test(line)) return;
    const s=this.read(scope,now),m=s.match;
    if (s.disabled || !m?.board || now-m.time>1800000 || ![m.host.id,m.opponent?.id].includes(user)) return;
    const side=user===m.host.id?0:1;
    const winner=m.resigned!==undefined ? 1-m.resigned : m.board.winner;
    const other=m.opponent?.id==="bot" ? "机器人" : "另一位棋手";
    const reason=m.resigned===undefined ? "" : (m.resigned===side ? "发言者认输，" : other+"认输，");
    const outcomeForSpeaker=winner!==undefined ? reason+(winner===side ? "发言者" : other)+"获胜" :
      m.board.draw ? "平局" : m.result ? "棋局结束，未判胜负" : "对局未结束";
    return {kind:m.game.rule+"井字棋",yourOpponent:m.opponent?.id==="bot"?"发言者和小酥下棋":"两位群友对弈，小酥裁判",
      outcomeForSpeaker,
      speakerMark:marks[side],board:diagram(m.board),steps:m.board.moves.length,
      result:m.result?.replace(/^.*([ＸＯ]) /,"$1 ")??"对局还没结束"};
  }
  panel(scope:string,now:number) {
    const s=this.read(scope,now);
    return {version:s.version,enabled:!s.disabled,design:!s.noDesign,
      match:s.match?overview(s.match):null,recent:s.recent,
      library:s.library.map(r=>({title:r.game.title,kind:r.game.kind,rule:describeGame(r.game),
        items:r.game.items,plays:r.plays,version:r.version,canUndo:!!r.history.length}))};
  }
  control(scope:string,now:number,version:unknown,action:unknown,index:unknown) {
    const s=this.read(scope,now);
    if (version!==s.version) return false;
    if (action==="enabled") s.disabled=!s.disabled;
    else if (action==="design") s.noDesign=!s.noDesign;
    else if (action==="end" && s.match && !s.match.result) s.match.result="已在面板结束";
    else if (typeof index==="number" && Number.isInteger(index) && s.library[index]) {
      const row=s.library[index],last=s.last?.title===row.game.title;
      if (action==="remove") {
        s.library.splice(index,1);
        if (last) delete s.last;
      } else if (action==="undo" && row.history.length) {
        row.game=row.history.pop()!;
        row.version++;
        if (last) s.last=row.game;
      } else return false;
    } else return false;
    this.save(scope,s);
    return true;
  }
  forget(scope:string,id:string,now:number) {
    const s=this.read(scope,now);
    if (!s.version) return;
    if (s.match?.host.id===id || s.match?.opponent?.id===id) delete s.match;
    if (s.match) delete s.match.votes[id];
    for (const row of s.library) if (row.author===id) row.author="";
    this.save(scope,s);
  }
  action(e:Event,names:string[],called:boolean,admin:boolean,queued:boolean,picking=false):Action|undefined {
    if (e.poke || e.image || e.mention || e.text.includes("[提及他人]") || e.text.length>140) return;
    const line=stripName(e.text,names), raw=e.text.normalize("NFKC").trim();
    const start=(called || picking) && (asksForGames(line)||design.test(line)||builtin(line)||/^(?:(?:发起|开个|开始)?投票|玩收藏|玩第\d|再玩上次的游戏)/.test(line));
    const possible=stop.test(line)||resign.test(line)||(called && proxyResign.test(line))||view.test(line)||join.test(line)||vote.test(line)||closePoll.test(line)||
      replay.test(line)||coordinate(line)!==undefined||/^(?:我猜|答案是|猜谜底)/.test(line);
    const byName=(called || picking) && line.startsWith("玩");
    if (!start && !possible && !byName) return;
    const s=this.read(e.scope,e.time);
    if (e.quote && !called && e.quote!==s.replyId) return;
    if (s.disabled && !start) return;
    const m=s.match, active=m && !m.result;
    const saved=byName && s.library.some(r=>line==="玩"+stripName(r.game.title,[]));
    if (picking && (start || saved || replay.test(line))) called=true;
    if (!start && !saved) {
      if (!possible) return;
      if (replay.test(line)) {
        if (!called && !rematch(m,e.user,e.time)) return;
        if (!s.last) return;
      } else if (!active && !queued && !(called && view.test(line))) return;
      else if (active && !called && !queued && !stop.test(line) && !resign.test(line) && !view.test(line)) {
        if (m.board) {
          if (m.waiting ? !join.test(line) :
              coordinate(line)===undefined || ![m.host.id,m.opponent?.id].includes(e.user)) return;
        } else if (m.game.kind==="投票" ? !(vote.test(line)||closePoll.test(line)) : !/^(?:我猜|答案是|猜谜底)/.test(line)) return;
      }
    }
    const name=this.db.preferredName(e.scope,e.user)||e.displayName||"玩家";
    return {line,raw,called,admin,player:{id:e.user,name}};
  }
  async handle(scope:string,a:Action,now:number,
    designGame:(request:object)=>Promise<Recipe|undefined>,send:(line:string)=>Promise<string|undefined>,valid:()=>boolean,
    played?:(topic:"游戏"|"抽卡")=>void) {
    const s=this.read(scope,now);
    if (!valid()) return;
    if (s.disabled) {
      if (a.called) await send("这个会话的互动游戏已关闭。");
      return;
    }
    const prior=s.version;
    const ok=()=>valid() && this.read(scope,now).version===prior;
    const output=await this.resolve(s,a,now,scope.startsWith("g:"),designGame);
    if (!output || !ok()) return;
    const sent=await send(output.text);
    if (!sent || !ok()) return;
    s.replyId=sent;
    if (output.log) s.recent=[output.log,...s.recent].slice(0,12);
    this.save(scope,s);
    if (output.played) played?.(output.played);
    if (a.called && (!s.match || s.match.result || asksForGames(a.line))) return {id:sent,text:output.text};
  }
  private async resolve(s:State,a:Action,now:number,group:boolean,designGame:(request:object)=>Promise<Recipe|undefined>)
    :Promise<{text:string;log?:string;played?:"游戏"|"抽卡"}|undefined> {
    const {line,player,called}=a;
    const m=s.match, active=m && !m.result;
    const host=m?.host.id===player.id, member=host || m?.opponent?.id===player.id;
    if (called && asksForGames(line)) return {text:gameMenu(s,group,line)};
    if (view.test(line)) return m && (active || called)?{text:draw(m)}:called?{text:"还没开局呢，来一局消失井字棋？"}:undefined;
    if (active) {
      if (m.board && proxyResign.test(line)) return {text:"这局只能由棋手本人认输，棋局还在继续哦"};
      const surrender=resign.test(line) && !!m.board;
      if (surrender && !member) return called?{text:"这局只能棋手自己认输哦～"}:undefined;
      if (stop.test(line) || surrender || (m.game.kind==="投票" && closePoll.test(line))) {
        if (!member && !a.admin) return called?{text:"这局得由参与者或管理员结束哦"}:undefined;
        if (surrender && !m.waiting) m.resigned=host?0:1;
        m.time=now;
        m.result=m.game.kind==="投票"?"已收票，共 "+Object.keys(m.votes).length+" 票":
          m.game.kind==="猜谜"?"谜底是「"+m.game.answer+"」":
          surrender && !m.waiting?who(m,host?1:0)+" 获胜！":"棋局已结束";
        const note=surrender && m.opponent?.id==="bot"?
          chooseOne(["收到白旗啦～下回换我先手？","好哇，白旗我收下啦！想翻盘就说「再来一局」"]):"";
        return {text:[draw(m),note].filter(Boolean).join("\n"),log:m.game.title+" · "+m.result.replace(/^.*[ＸＯ] /,"")};
      }
      if (m.board) {
        if (join.test(line) && m.waiting && !host) {
          m.opponent=player; m.waiting=false; m.time=now;
          return {text:who(m,1)+" 应战！\n"+draw(m)};
        }
        const n=coordinate(line);
        if (n!==undefined) {
          if (!member) return called?{text:"这局已经有人了哦\n"+draw(m)}:undefined;
          if (m.waiting || (m.board.turn===0)!==host) return {text:"还没轮到你～\n"+draw(m)};
          const before=m.board.moves.length, text=moveRound(m,n);
          if (before!==m.board.moves.length) m.time=now;
          return {text,played:before!==m.board.moves.length?"游戏":undefined,
            log:m.result?m.game.title+" · "+(m.board.draw?"和棋":marks[m.board.winner!]+" 获胜"):undefined};
        }
      }
      if (m.game.kind==="投票" && vote.test(line)) {
        const v=vote.exec(line)![1], index=Number(v)||"一二三四五六七八".indexOf(v)+1;
        if (index<=m.game.items.length) {m.votes[player.id]=index;m.time=now;}
        return {text:draw(m)};
      }
      if (m.game.kind==="猜谜" && /^(?:我猜|答案是|猜谜底).+/.test(line)) {
        const right=line.replace(/^(?:我猜是?|答案是|猜谜底)/,"")===stripName(m.game.answer,[]);
        m.attempts++;m.time=now;
        if (right || m.attempts>=5) m.result=(right?player.name+" 猜中了！":"机会用完啦～")+"谜底是「"+m.game.answer+"」";
        return {text:m.result||"没猜对，再想想？\n"+draw(m),played:"游戏",log:m.result?m.game.title+(right?" · 猜中":" · 揭晓") : undefined};
      }
      return called?{text:"还有一局在玩哦\n"+draw(m)}:undefined;
    }
    if (called && design.test(line)) {
      if (s.noDesign) return {text:"这个会话的游戏创作已关闭。"};
      if (!safeGameText(a.raw,140)) return {text:"只说玩法和主题就好，不要带账号、链接或代码哦。"};
      const modify=/魔改|改造|改编/.test(line);
      const previous=modify ? s.library.find(r=>line.includes(stripName(r.game.title,[])))?.game??s.last : undefined;
      const game=await designGame({request:a.raw,previous});
      if (!game) return {text:"这次没做出能玩的规则，原来的游戏还在。试试换个主题？"};
      const existing=s.library.find(r=>r.game.title===game.title);
      if (existing && existing.author!==player.id && !a.admin) return {text:"这个游戏名被占啦，换个名字试试？"};
      if (!existing && s.library.length>=12) return {text:"游戏收藏满啦，请先在互动页移除一款。"};
      const saved={game,author:player.id,version:(existing?.version??0)+1,plays:existing?.plays??0,
        history:existing?[...existing.history,existing.game].slice(-5):[]};
      if (existing) Object.assign(existing,saved);
      else s.library.push(saved);
      const index=s.library.indexOf(existing??saved)+1;
      s.last=game;
      return {text:"做好啦！「"+game.title+"」v"+saved.version+"\n"+describeGame(game)+
        (game.items.length?"\n"+game.items.join(" / "):"")+"\n叫我「玩收藏"+index+"」就能开局～",log:"收藏了「"+game.title+"」"};
    }
    const id=/^(?:玩收藏|玩第)(\d{1,2})(?:个|款)?$/.exec(line);
    const repeat=replay.test(line) || line==="再玩上次的游戏";
    const saved=id?s.library[Number(id[1])-1]:s.library.find(r=>line==="玩"+stripName(r.game.title,[]));
    let g=called ? saved?.game ?? (repeat?s.last:builtin(line)) : repeat && rematch(m,player.id,now)?m?.game:undefined;
    if (!g && called && /^(?:发起|开个|开始)?投票/.test(line)) {
      g=poll(a.raw);
      if (!g) return {text:"发「投票 火锅 烤肉 拉面」，用空格分开 2～8 个选项～"};
    }
    if (!g) return called && id?{text:"没找到这一款。发「游戏列表」看看？"}:undefined;
    const human=group && (/双人|群友|找人/.test(line) || (repeat && m?.opponent && m.opponent.id!=="bot" && m.game.title===g.title));
    if (!group && (g.kind==="投票" || /双人|群友|找人/.test(line))) return {text:"这个得去群里玩哦～"};
    const row=saved??(repeat?s.library.find(r=>r.game.title===g.title):undefined);
    if (row) row.plays++;
    s.last=g;
    if (["骰子","抽卡","盲盒"].includes(g.kind)) return {text:g.title+"\n"+instant(g),played:g.kind==="骰子"?"游戏":"抽卡",log:g.title+" · 已开奖"};
    const game:Match={game:g,host:player,time:now,votes:{},attempts:0};
    s.match=game;
    if (g.kind==="井字棋") {
      game.board=board(g.rule!=="经典");
      if (human) game.waiting=true;
      else {
        game.opponent={id:"bot",name:"小酥"};
        if (/你先|我后手/.test(line)) {
          game.board.turn=1;
          move(game,choose(game.board));
        }
      }
      return {text:describeGame(g)+"\n"+(game.waiting?"":who(game,0)+" 对 "+who(game,1)+"\n")+draw(game),log:g.title+" · 开局"};
    }
    return {text:g.title+"\n"+draw(game),log:g.title+" · 开局"};
  }
}
