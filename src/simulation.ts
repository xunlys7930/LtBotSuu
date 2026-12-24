import { Store } from "./store.ts";
import { Life, interact } from "./companion.ts";
import { Relationships } from "./relationships.ts";
import { habits } from "./keepsakes.ts";
import { topicUsers } from "./discussion.ts";
import { offersFor, servingHints } from "./meals.ts";
import { noMemory } from "./intent.ts";
import { stripName } from "./jokes.ts";
import { ChatStyle, sceneOf, serious } from "./chat-style.ts";
import { attitudeOf, hostile } from "./attitude.ts";
import { displayName } from "./names.ts";
import { choiceCue, dreamCue } from "./continuity.ts";

type Speaker={name:string; text:string; level:number; habit?:string; yesterday?:string};
const levels=[[10,0],[28,4],[47,9],[66,18],[86,30],[96,45]];
const privateText=/[＠@]|\d{5}|https?:|api.?key|sk-|验证码|密码|密钥|token|住址|银行卡|身份证|手机号|私聊记录/i;
function valid(s:Speaker) {
  return s && typeof s.name==="string" && s.name.length<=12 && displayName({nickname:s.name},false)===s.name &&
    typeof s.text==="string" && s.text.trim() && s.text.length<=180 && !privateText.test(s.text) &&
    (!s.habit || (typeof s.habit==="string" && Object.hasOwn(habits,s.habit))) &&
    (s.yesterday===undefined || (typeof s.yesterday==="string" && s.yesterday.length<=100 && !privateText.test(s.yesterday))) &&
    Number.isInteger(s.level) && !!levels[s.level];
}

// 与在线会话共用话题归组、称呼、约定、投喂与语气。只接收虚构输入和角色名。
// 不创建 QQ 网关，不加载真实会话、群设置、知识库或图库。模型调用留给面板显式触发。
export async function simulate(speakers:Speaker[],hour:number,names:string[],now:number) {
  if (!Array.isArray(speakers) || speakers.length<1 || speakers.length>4 || !speakers.every(valid) ||
      new Set(speakers.map(s=>s.name)).size!==speakers.length || !Number.isInteger(hour) || hour<0 || hour>23) return;
  const at=new Date(now).setHours(hour,0,0,0);
  const date=new Date(at),prior=date.setDate(date.getDate()-1);
  const scope="g:1";
  const events=speakers.map((s,i)=>({user:String(i+1),scope,text:s.text.trim(),time:at+i,displayName:s.name,
    id:"trial:"+i,quote:"",at:true,poke:false}));
  const greeting=events.every(e=>/^(?:在吗|早安?|晚安|嗨|你好|哈喽|我也来|我也是)?$/.test(stripName(e.text,names)));
  const chosen=greeting ? new Set(events.map(e=>e.user)) : await topicUsers(events,names);
  const turn=events.filter(e=>chosen.has(e.user)),users=turn.map(e=>e.user);
  const db=new Store(":memory:",true);
  try {
    const bonds=new Relationships(db,"0"),life=new Life(db,"0");
    for (const e of turn) {
      const s=speakers[Number(e.user)-1];
      const [affection,closeness]=levels[s.level];
      const social={...interact(undefined,undefined,prior,true),affection,closeness,trust:closeness,rapport:closeness};
      db.set("bond:0:"+scope+":"+e.user,JSON.stringify({display:s.name,last:prior,days:s.level*3+1,
        meetings:s.level*5+1,social,recent:[],moments:[],habits:s.habit ? [s.habit,s.habit] : []}));
      if (s.yesterday?.trim() && !noMemory.test(s.yesterday))
        bonds.remember(scope,e.user,s.yesterday,names,prior,false,true,s.name);
    }
    const together=turn.length>1;
    const skip=new Set(turn.filter(e=>noMemory.test(e.text)).map(e=>e.user));
    const boundary=turn.flatMap((e,i)=>{
      const kind=attitudeOf(e.text,names);
      return hostile(kind) ? [{speaker:i+1,kind}]:[];
    });
    const prompt=stripName(turn[0].text,names);
    const scene=turn.some(e=>sceneOf(e.text)==="共情")?"共情":together?"同聊":sceneOf(prompt);
    const relaxed=!boundary.length && scene!=="共情" && !turn.some(e=>serious.test(e.text));
    const offers=relaxed ? offersFor(turn,names,skip) : [];
    const servings=life.prepare(scope,offers,at);
    const relationship=!together ? bonds.describe(scope,users[0],prompt,at,relaxed && !skip.size && !servings.length) : undefined;
    const groupContext=relaxed ? bonds.groupContext(scope,users,at,false,!together,turn[0].displayName) : undefined;
    const before=life.status(scope,at);
    const solo=relaxed && !together && !skip.size;
    const dream=solo ? dreamCue(db,"0",scope,at,prompt,false) : undefined;
    const context={
      name:names[0],scene:"群聊",time:new Date(at).toLocaleString("zh-CN"),mood:0,canSplit:false,
      groupContext,life:relaxed && !dream ? life.describe(scope,at,false,servings.length ? "" : prompt) : undefined,
      dream,choice:solo && !dream ? choiceCue(prompt,[]) : undefined,
      servings:servings.length ? servingHints(servings,users) : undefined,
      together:together || undefined,noMemory:skip.size ? true : undefined,
      speakerRoles:Object.fromEntries(turn.map((_,i)=>[i+1,"普通用户"])),
      speakerNames:Object.fromEntries(turn.map((e,i)=>[i+1,e.displayName])),
      memories:turn.map((_,i)=>({speaker:i+1,notes:[],shared:[],relationship})),history:[],stickers:[],
      boundary:boundary.length ? boundary : undefined,
      readAttitude:!together && relaxed && attitudeOf(prompt,[])==="普通" || undefined,
      chatStyle:!boundary.length ? new ChatStyle().prepare(scene,at).hint : undefined,
      messages:turn.map((e,i)=>({speaker:i+1,text:e.text})),
    };
    life.observe(scope,[],at,servings);
    const preview={
      joined:turn.map(e=>e.displayName),waiting:events.filter(e=>!chosen.has(e.user)).map(e=>e.displayName),
      nickname:groupContext?.speakers[0]?.nickname,style:relationship?.style,
      thought:relationship?.thought,occasion:relationship?.occasion,
      servings:context.servings,before:before.fullness,after:life.status(scope,at).fullness,
      activity:before.activity,event:before.event,
    };
    return {context,preview};
  } finally {db.close();}
}
