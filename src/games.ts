import { randomInt } from "node:crypto";
import { board, choose, coordinate, diagram, marks, play, type Board } from "./board.ts";
import { describeGame, safeGameText, type Recipe } from "./game-design.ts";
import type { Store } from "./store.ts";
import type { Event } from "./onebot.ts";
import { stripName } from "./jokes.ts";

type Player={id:string;name:string};
type Match={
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
const stop=/^(?:结束游戏|结束对局|取消对局|结束棋局|不下了|退出游戏|认输|我认输|投降)$/;
const view=/^(?:看|看看|查看|显示|刷新|重发)?(?:棋盘|棋局|局面|游戏进度|游戏状态)$/;
const join=/^(?:加入(?:游戏|对局|棋局|井字棋)?|我来下|我来应战|应战|接受挑战)$/;
const design=/^(?:帮我|给我|来)?(?:(?:设计|创造|发明|做|自定义|改造|改编).{0,28}(?:游戏|井字棋|骰子|卡池|抽卡|盲盒|猜谜|投票)|魔改)/;
const replay=/^(?:再来一局|再来一把|再玩一次|再来一次|再抽一次|再抽一张|再开一个|再投一次|玩上次的游戏)$/;
const menu=/^(?:互动|互动游戏|游戏列表|游戏菜单|小游戏|有什么小游戏|能玩什么|玩游戏|游戏收藏)$/;
const vote=/^(?:我)?(?:改投|投票?|选)([1-8一二三四五六七八])(?:号|票)?$/;
const closePoll=/^(?:结束投票|收票|公布结果)$/;
const boardStart=/^(?:想|要|我|一起|和|跟|陪|你|群友|找人|来|开|玩|下|挑战|一|盘|把|局|个|普通|经典|消失|会|三子|双人|人机|先|手|后|版|的|让|第四|那){0,20}井字棋(?:吧|吗|啦|呀|来一局|你先(?:手|下)?|我先(?:手|下)?|双人|人机|消失版|经典版)?$/;
function rematch(m:Match|undefined,id:string,now:number) {
  return m?.board && m.result && m.time+180000>now && [m.host.id,m.opponent?.id].includes(id);
}
function builtin(line:string):Recipe|undefined {
  if (boardStart.test(line)) return /经典|普通/.test(line) ? {...standard,title:"经典井字棋",rule:"经典"} : {...standard};
  const base={...standard,rule:"普通" as const};
  const dice=/^(?:来|玩|掷|扔|摇|投|比|丢)?(?:一[个次把局])?(\d{1,3})?面?骰子(?:比小|比大|吧)?$/.exec(line);
  if (dice) {
    const sides=Number(dice[1]||6);
    if (sides>=2 && sides<=100) return {...base,title:"骰子对决",kind:"骰子",sides,rule:line.endsWith("比小")?"比小":"普通"};
  }
  if (/^(?:来|玩|开|抽)?(?:一[次张个发])?(?:抽卡|抽张卡|卡|抽一张卡)$/.test(line) && line!=="卡")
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
  return "轮到 "+who(m,b.turn)+(b.vanishing && row.length===3 ? "，落子后 "+row[0]+" 号消失":"")+"。发 1～9 选空位";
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
  if (!first) return "只能选空着的 1～9 号格哦\n"+draw(m);
  const boards=[first];
  if (!m.result && m.opponent?.id==="bot") boards.push(move(m,choose(m.board!))!);
  return boards.join("\n\n")+"\n"+current(m);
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
  recall(scope:string,user:string,now:number,line:string) {
    if (!/赢|输|赖皮|棋|耍赖|刚才那[一]?[局把]|平局|放水|刚才那步|复盘/.test(line)) return;
    const s=this.read(scope,now),m=s.match;
    if (s.disabled || !m?.board || now-m.time>1800000 || ![m.host.id,m.opponent?.id].includes(user)) return;
    const side=user===m.host.id?0:1;
    return {kind:m.game.rule+"井字棋",yourOpponent:m.opponent?.id==="bot"?"发言者和小酥下棋":"两位群友对弈，小酥裁判",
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
  action(e:Event,names:string[],called:boolean,admin:boolean,queued:boolean):Action|undefined {
    if (e.poke || e.image || e.mention || e.text.includes("[提及他人]") || e.text.length>140) return;
    const line=stripName(e.text,names), raw=e.text.normalize("NFKC").trim();
    const start=called && (menu.test(line)||design.test(line)||builtin(line)||/^(?:(?:发起|开个|开始)?投票|玩收藏|玩第\d|再玩上次的游戏|游戏帮助)/.test(line));
    const possible=stop.test(line)||view.test(line)||join.test(line)||vote.test(line)||closePoll.test(line)||
      replay.test(line)||coordinate(line)!==undefined||/^(?:我猜|答案是|猜谜底)/.test(line);
    const byName=called && line.startsWith("玩");
    if (!start && !possible && !byName) return;
    const s=this.read(e.scope,e.time);
    if (e.quote && !called && e.quote!==s.replyId) return;
    if (s.disabled && !start) return;
    const m=s.match, active=m && !m.result;
    if (!start && !(byName && s.library.some(r=>line==="玩"+stripName(r.game.title,[])))) {
      if (!possible) return;
      if (replay.test(line)) {
        if (!called && !rematch(m,e.user,e.time)) return;
        if (!s.last) return;
      } else if (!active && !queued && !(called && view.test(line))) return;
      else if (active && !called && !queued && !stop.test(line) && !view.test(line)) {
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
    designGame:(request:object)=>Promise<Recipe|undefined>,send:(line:string)=>Promise<string|undefined>,valid:()=>boolean) {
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
  }
  private async resolve(s:State,a:Action,now:number,group:boolean,designGame:(request:object)=>Promise<Recipe|undefined>)
    :Promise<{text:string;log?:string}|undefined> {
    const {line,player,called}=a;
    const m=s.match, active=m && !m.result;
    const host=m?.host.id===player.id, member=host || m?.opponent?.id===player.id;
    if (called && (menu.test(line)||line==="游戏帮助")) return {text:[
      "想玩哪个？叫我名字加玩法就能开～","消失井字棋 / 双人井字棋 / 经典井字棋",
      "掷骰子 / 抽卡 / 开盲盒 / 猜谜 / 投票 火锅 烤肉",
      ...s.library.map((r,i)=>(i+1)+" · "+r.game.title+" v"+r.version),
      s.library.length?"发「玩收藏1」开第一款":"",
      s.noDesign?"":"还可以让我「设计一个星空主题的盲盒游戏」或「魔改上次的游戏」",
    ].filter(Boolean).join("\n")};
    if (view.test(line)) return m && (active || called)?{text:draw(m)}:called?{text:"还没开局呢，来一局消失井字棋？"}:undefined;
    if (active) {
      if (stop.test(line) || (m.game.kind==="投票" && closePoll.test(line))) {
        if (!member && !a.admin) return called?{text:"这局得由参与者或管理员结束哦"}:undefined;
        m.time=now;
        m.result=m.game.kind==="投票"?"已收票，共 "+Object.keys(m.votes).length+" 票":
          m.game.kind==="猜谜"?"谜底是「"+m.game.answer+"」":
          member && !m.waiting && /认输|投降/.test(line)?who(m,host?1:0)+" 获胜！":"棋局已结束";
        return {text:draw(m),log:m.game.title+" · "+m.result.replace(/^.*[ＸＯ] /,"")};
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
          return {text,log:m.result?m.game.title+" · "+(m.board.draw?"和棋":marks[m.board.winner!]+" 获胜"):undefined};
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
        return {text:m.result||"没猜对，再想想？\n"+draw(m),log:m.result?m.game.title+(right?" · 猜中":" · 揭晓") : undefined};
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
    if (["骰子","抽卡","盲盒"].includes(g.kind)) return {text:g.title+"\n"+instant(g),log:g.title+" · 已开奖"};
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
