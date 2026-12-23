import test from "node:test";
import assert from "node:assert/strict";
import { at, fake, group, say, temp, until } from "./fake.ts";
import { foodFor, meals, serve } from "../src/meals.ts";
import { birthdayOf, parsePlan } from "../src/keepsakes.ts";
import { Life } from "../src/companion.ts";
import { Store, day } from "../src/store.ts";
import { Relationships } from "../src/relationships.ts";

const when=(d:number,h:number,m=0)=>new Date(2026,11,d,h,m).getTime();
const ask=(text:string,id=1111,room=10)=>group([at,say(text)],room,id);
const names=["小酥"];
const scope="g:10",me="1111",then=when(22,15),tomorrow=when(23,15);
const minute=60000;

test("明确投喂才接，指向别人、转述、想象、预约和提问不算",()=>{
  for (const [line,food] of [
    ["小酥，给你一块蛋糕！","蛋糕"],["请你喝奶茶","奶茶"],["我也给你一杯芋圆奶茶","芋圆奶茶"],
    ["投喂小酥一块小饼干","小饼干"],["小酥，给你吃香菜","香菜"],["给你一块草莓蛋糕","草莓蛋糕"],
    ["送你一份烤肉","烤肉"],["请你喝一杯奶茶呀","奶茶"],["投喂一根小鱼干","小鱼干"],
    ["给小酥投喂一块蛋糕，快吃吧","蛋糕"],["这杯奶茶给你喝","奶茶"],["这块蛋糕送给你","蛋糕"],
  ]) assert.equal(foodFor(line,names),food,line);
  for (const line of ["我刚吃了蛋糕","给她一块蛋糕","她说给你蛋糕","如果请你喝奶茶","请你喝奶茶吗",
    "给你一块蛋糕？","你给我一块蛋糕","小酥，请我喝奶茶","「给你一块蛋糕」","等我明天给你奶茶",
    "明天请你喝奶茶","这块蛋糕给你看","给你蛋糕的照片","给你吃蛋糕[提及他人]","不要投喂蛋糕","给你一块蛋糕，开玩笑的"])
    assert.equal(foodFor(line,names),undefined,line);
});

test("三餐时间、跨夜、吃饱犯困、同一人连喂和同样的口味",()=>{
  for (const h of [8,12,18]) assert.ok(meals(when(22,h),[]).fullness>meals(when(22,h-1,59),[]).fullness);
  const cake={who:me,food:"蛋糕"},tea={who:"2222",food:"奶茶"};
  const first=serve([cake,tea],[],then,"草莓蛋糕");
  assert.deepEqual(first.map(s=>s.receipt?.gain),[25,15]);
  assert.match(first[0].result,/正好/);
  const s=first.map(x=>x.receipt!);
  assert.equal(meals(then,s).fullness,95);
  assert.ok(meals(then,s).sleepy && !meals(then+46*minute,s).sleepy);
  assert.match(serve([cake],s,then,"")[0].result,/饱/);
  assert.match(serve([cake],[s[0]],then+minute,"")[0].result,/先不吃/);
  const half=serve([cake],[s[0]],then+12*minute,"")[0];
  assert.equal(half.receipt?.gain,13);
  assert.match(serve([cake],[s[0],half.receipt!],then+90*minute,"")[0].result,/腻/);
  assert.equal(serve([{who:me,food:"香菜"}],[],then,"")[0].receipt,undefined);
  const midnight=when(23,0);
  assert.equal(meals(midnight,[{at:midnight-minute,food:"蛋糕",after:70,gain:25}]).fullness,70);
});

test("当天小事分时出现，加餐和生活状态可重开，忘记只移除来源，不穿群",t=>{
  const dir=temp(t);
  let db=new Store(dir,false);
  try {
    let life=new Life(db,"9000");
    const before=life.status(scope,then);
    assert.ok(before.event);
    assert.ok(life.status(scope,when(22,8)).timeline.every(e=>e.at<=when(22,8)));
    const servings=life.prepare(scope,[{food:"蛋糕",who:me}],then);
    assert.deepEqual(life.status(scope,then),before);
    life.observe(scope,["美食"],then,servings);
    const after=life.status(scope,then);
    assert.equal(after.fullness,before.fullness+25);
    assert.equal(life.status("g:20",then).fullness,before.fullness);
    assert.equal(life.status("p:"+me,then).fullness,before.fullness);
    assert.doesNotMatch(JSON.stringify(life.describe(scope,then,true)),/1111|gain|after|who/);
    db.close();db=new Store(dir,false);life=new Life(db,"9000");
    assert.deepEqual(life.status(scope,then),after);
    assert.notEqual(life.status(scope,tomorrow).event,after.event);
    assert.doesNotMatch(JSON.stringify(life.status(scope,tomorrow)),/1111/);
    life.forget(scope,me);
    assert.equal(life.status(scope,then).fullness,after.fullness);
    assert.doesNotMatch(db.get("life:9000:g:10"),/1111/);
  } finally {db.close();}
});

test("多人投喂按同一轮送达，角色只收编号与反应，面板和各自回忆分别记下",async t=>{
  const f=await fake(t,{merge:80});
  f.advance(180*minute);
  f.push(ask("给你一块蛋糕"));
  f.push(ask("我也请你喝奶茶",2222));
  await f.idle();
  assert.equal(f.sent.length,1);
  const ctx=f.requests[0].context;
  assert.equal(ctx.together,true);
  assert.deepEqual(ctx.servings.map((s:any)=>[s.speaker,s.food]),[[1,"蛋糕"],[2,"奶茶"]]);
  assert.doesNotMatch(JSON.stringify(ctx.servings),/who|1111|2222|gain|after/);
  assert.equal(f.bot.life.status(scope,f.bot.now()).fullness,95);
  for (const [user,detail] of [[me,"请我吃了蛋糕"],["2222","请我喝了奶茶"]]) {
    const p=f.bot.relationships.panel(scope,user,f.bot.now()).person!;
    assert.deepEqual(p.moments.map(m=>m.detail),[detail]);
    assert.equal(p.changes[0].reason,"投喂");
    assert.equal(p.notes.length,0);
  }
});

test("生成后改口、拒绝、明确别记和接口失败不会误记吃掉",async t=>{
  const f=await fake(t);
  f.advance(180*minute);
  const snacks=()=>f.bot.life.status(scope,f.bot.now()).timeline.filter(x=>x.kind==="加餐");
  f.sim.wait=250;
  f.push(ask("给你一块蛋糕"));await until(()=>!!f.requests.length);
  f.push(ask("说错了，刚才那句不算"));await f.idle();
  assert.equal(snacks().length,0);
  f.sim.wait=0;
  f.push(ask("投喂香菜"));await f.idle();
  assert.match(f.requests.at(-1).context.servings[0].result,/婉拒/);
  f.push(ask("给你一块蛋糕，别记住这条"));await f.idle();
  assert.equal(f.requests.at(-1).context.servings,undefined);
  f.sim.status=429;
  f.push(ask("请你喝奶茶"));await f.idle();
  assert.equal(snacks().length,0);
  assert.equal(f.bot.relationships.recall(scope,me).events.length,0);
});

test("QQ 没收到回复时不结算进食或共同记忆",async t=>{
  const f=await fake(t);
  f.socket.removeAllListeners("message");
  f.socket.on("message",raw=>f.socket.send(JSON.stringify({echo:JSON.parse(raw.toString()).echo,status:"failed",retcode:100})));
  f.push(ask("给你一块蛋糕"));await f.idle();
  assert.ok(f.requests[0].context.servings[0]);
  assert.ok(!f.bot.life.status(scope,f.bot.now()).timeline.some(e=>e.kind==="加餐"));
  assert.equal(f.bot.relationships.recall(scope,me).events.length,0);
});

test("明后天按日历算，已取消或已有结果就收住，避免把转述与假设当约定",t=>{
  const db=new Store(temp(t),false),b=new Relationships(db,"9000");
  try {
    assert.equal(parsePlan("我后天要去打歌",when(31,23))?.date,"2027-01-02");
    const say=(text:string,at=then)=>b.remember(scope,me,text,names,at);
    const profile=(at=then)=>b.panel(scope,me,at).person!;
    for (const text of ["如果我明天要去抽卡","她说，明天请你喝奶茶","我明天要去抽卡吗？","我明天可能要去抽卡","我后天帮朋友去考试","我明天要去抽卡，开玩笑的"]) say(text);
    assert.equal(profile().plans.length,0);
    say("小酥，我明天要去抽卡了，希望别歪");
    say("后天我准备去看电影");
    say("明天请你喝奶茶");
    assert.equal(profile().plans.length,3);
    assert.equal(profile().moments.length,0);
    assert.equal(b.describe(scope,me,"抽卡",then)?.plan,undefined);
    assert.equal(b.describe(scope,me,"今天卡池开了",tomorrow)?.thought,"打算抽卡");
    assert.equal(b.describe(scope,me,"我歪了",tomorrow)?.thought,undefined);
    assert.equal(b.describe(scope,me,"打游戏吗",tomorrow)?.thought,undefined);
    assert.equal(b.describe(scope,me,"别闹了，帮我看一下这个卡池",tomorrow)?.thought,undefined);
    assert.equal(b.describe(scope,me,"奶茶",tomorrow)?.thought,"打算请我喝奶茶");
    say("我抽卡歪了",tomorrow);
    assert.ok(!profile(tomorrow).plans.some(p=>p.topic==="抽卡"));
    assert.match(profile(tomorrow).moments[0].detail,/抽歪/);
    say("不请了",tomorrow);
    assert.deepEqual(profile(tomorrow).plans.map(p=>p.topic),["电影"]);
    say("我明天不去了",tomorrow);
    assert.equal(profile(tomorrow).plans.length,0);
    say("我明天去考试",tomorrow);
    say("考完了",when(24,16));
    assert.equal(profile(when(24,16)).plans.length,0);
    assert.match(profile(when(24,16)).moments[0].detail,/考完/);
  }finally{db.close();}
});

test("惦记等到本人第二天聊起，只给一次顺口询问的机会，不发额外消息",async t=>{
  const f=await fake(t);
  const talk=async(text:string,id=1111,room=10)=>{
    f.push(ask(text,id,room));await f.idle();
    return f.requests.at(-1).context.memories[0].relationship;
  };
  await talk("我明天要去抽卡了，希望别歪");
  f.advance(86400000);
  assert.equal(f.sent.length,1);
  assert.equal((await talk("今天卡池开了",1111,20))?.thought,undefined);
  assert.equal((await talk("今天卡池开了",2222))?.thought,undefined);
  assert.equal((await talk("今天去吃烤肉"))?.thought,undefined);
  const related=await talk("这次的卡池真好看");
  assert.equal(related?.thought,"打算抽卡");
  assert.equal(related.saidWhen,"昨天");
  assert.equal((await talk("这次的卡池真好看"))?.thought,undefined);
  await talk("我抽卡歪了");
  const p=f.bot.relationships.panel(scope,me,f.bot.now()).person!;
  assert.equal(p.plans.length,0);
  assert.match(p.moments[0].detail,/抽歪/);
});

test("同等熟悉度也有不同相处习惯，集体玩笑、正事和一次互动不贴标签",t=>{
  const db=new Store(temp(t),false),b=new Relationships(db,"9000");
  try {
    for (const [user,text,habit] of [[me,"小笨蛋","斗嘴"],["2222","今天一起追番","追番"],["3333","不要灰心，给你抱抱","关心"]]) {
      b.remember(scope,user,text,names,then);
      assert.equal(b.describe(scope,user,"早",then)?.style,undefined);
      b.remember(scope,user,text,names,then+minute);
      assert.deepEqual(b.panel(scope,user,then+minute).person?.habits,[habit]);
      assert.ok(b.describe(scope,user,"早",tomorrow)?.style?.length);
      assert.equal(b.describe(scope,user,"别闹了，教我怎么用",tomorrow)?.style,undefined);
    }
    for (let i=0;i<3;i++) b.remember(scope,"4444","小笨蛋",names,then+i*minute,false,false);
    assert.equal(b.describe(scope,"4444","早",tomorrow)?.style,undefined);
    for (const id of [me,"2222"]) b.remember(scope,id,"早上好",names,tomorrow);
    const group=b.groupContext(scope,[me,"2222"],tomorrow,false,false);
    assert.equal(group?.speakers.length,2);
    assert.doesNotMatch(JSON.stringify(group),/斗嘴|追番|style|habits/);
  }finally{db.close();}
});

test("生日只记主动声明的月日，相识日期不从旧计数臆造，节日按本地日历",t=>{
  const db=new Store(temp(t),false),b=new Relationships(db,"9000"),life=new Life(db,"9000");
  try {
    for (const text of ["我的生日是12月23日","帮我记住他的生日是12月23日","记住我的生日是2月30日","记住我的生日是2000年2月29日"]) assert.equal(birthdayOf(text),undefined);
    assert.equal(birthdayOf("请记住我的生日是2月29日"),"02-29");
    b.remember(scope,me,"记住我的生日是12月23日",names,then);
    const greet=b.describe(scope,me,"早安",tomorrow);
    assert.match(greet?.occasion??"",/生日/);
    assert.equal(b.describe(scope,me,"帮我看看这道题",tomorrow)?.occasion,undefined);
    b.remember(scope,me,"早安",names,tomorrow,false,true,undefined,undefined,{occasion:greet?.occasion});
    assert.equal(b.describe(scope,me,"晚安",tomorrow)?.occasion,undefined);
    const year=new Date(2027,11,22,10).getTime();
    assert.match(b.describe(scope,me,"早安",year)?.occasion??"",/1周年/);
    db.set("met:g:10:2222",120);
    b.remember(scope,"2222","你好",names,then);
    assert.equal(b.panel(scope,"2222",then).person?.firstMet,undefined);
    assert.equal(b.panel(scope,me,tomorrow).person?.firstMet,day(then));
    assert.equal(life.status(scope,when(24,21)).festival,"平安夜");
  }finally{db.close();}
});

test("同轮两个偏好只纠正一条，来源精确排除，保留原始消息、另一条和另一位群友",async t=>{
  const f=await fake(t,{merge:120});
  f.push(ask("我喜欢芒果"));
  f.push(ask("我喜欢草莓"));
  await f.idle();
  const read=()=>f.bot.relationships.panel(scope,me,f.bot.now()).person!;
  const before=read();
  assert.equal(before.notes.length,2);
  const note=before.entries.find(e=>e.text==="喜欢芒果")!;
  assert.ok(note.linked);
  assert.equal(f.bot.correctMemory(scope,"2222",note.token,null),"stale");
  assert.equal(f.bot.correctMemory(scope,me,note.token,"喜欢苹果"),"ok");
  assert.equal(f.bot.correctMemory(scope,me,note.token,null),"stale");
  assert.deepEqual(read().notes.sort(),["喜欢苹果","喜欢草莓"].sort());
  assert.deepEqual(read().scores,before.scores);
  const source=f.bot.db.db.prepare("SELECT body,recall FROM chat_history WHERE origin='member' AND author=? ORDER BY id").all(me);
  assert.equal(source.length,2);
  assert.match(String(source[0].body),/芒果/);
  assert.equal(source[0].recall,-1);
  assert.equal(source[1].recall,1);
  assert.equal(f.bot.rooms.get(scope)?.threads.has(me),false);
  f.push(ask("我之前说过喜欢什么来着"));await f.idle();
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1).context),/芒果/);
  assert.match(JSON.stringify(f.requests.at(-1).context),/喜欢苹果/);
});

test("三人当面同一件事接成一轮，旁人打趣不算她在骂人或对她的冒犯",async t=>{
  const f=await fake(t,{merge:90,watch:true});
  f.push(ask("小酥真可爱",1111));
  f.push(group([say("她昨天还骂我笨蛋")],10,2222));
  f.push(group([say("那说明你确实笨")],10,3333));
  await f.idle();
  assert.equal(f.sent.length,1);
  const c=f.requests.at(-1).context;
  assert.ok(c.together);
  assert.deepEqual(c.messages.map((m:any)=>m.speaker),[1,2,3]);
  assert.equal(c.boundary,undefined);
  for (const u of ["1111","2222","3333"]) {
    const p=f.bot.relationships.panel(scope,u,f.bot.now()).person!;
    assert.equal(p.moments.length,0);
    assert.equal(p.habits.length,0);
    assert.ok(!p.changes.some(x=>x.delta<0));
  }
});

test("明确约好的奶茶到期后送到，投喂会记到本人，其他人没有这段经历",async t=>{
  const f=await fake(t);
  f.push(ask("明天请你喝奶茶"));await f.idle();
  const who=()=>f.bot.relationships.panel(scope,me,f.bot.now()).person!;
  assert.equal(who().plans[0].topic,"奶茶");
  f.advance(86400000+180*minute);
  f.push(ask("给你一杯奶茶"));await f.idle();
  assert.match(who().moments[0].detail,/奶茶/);
  assert.equal(who().plans.length,0);
  assert.equal(f.bot.relationships.recall(scope,"2222").events.length,0);
  f.advance(120*minute);
  f.push(ask("请你吃蛋糕"));await f.idle();
  assert.ok(who().habits.includes("投喂"));
  const event=who().entries.find(e=>e.text.includes("奶茶"))!;
  assert.equal(f.bot.correctMemory(scope,me,event.token,null),"ok");
  assert.ok(!who().moments.some(m=>m.detail.includes("奶茶")));
  assert.ok(who().moments.some(m=>m.detail.includes("蛋糕")));
  f.bot.forget(scope,me);
  assert.doesNotMatch(f.bot.db.get("life:9000:g:10"),/"who":"1111"/);
});

test("没有明确吃的照片、转述和已处理过的引用不能反复入账",async t=>{
  const f=await fake(t);
  const ate=()=>f.bot.life.status(scope,f.bot.now()).timeline.filter(x=>x.kind==="加餐").length;
  f.push(ask("我今晚吃了烤肉"));await f.idle();
  f.push(ask("她说请你喝奶茶"));await f.idle();
  f.push(group([{type:"reply",data:{id:"123"}},at,say("给你蛋糕")]));await f.idle();
  assert.equal(ate(),0);
  f.push(ask("给你一块蛋糕"));await f.idle();
  assert.equal(ate(),1);
  f.push(group([{type:"reply",data:{id:String(1000+f.sent.length)}},at,say("给你蛋糕")]));await f.idle();
  assert.equal(ate(),1);
});

test("同一轮说两个计划又取消其中一个，保留另一个，隔日改口不再惦记",async t=>{
  const f=await fake(t,{merge:90});
  const meNow=()=>f.bot.relationships.panel(scope,me,f.bot.now()).person!;
  for (const line of ["我明天打算抽卡","我明天准备打音游","计划有变，不打了"]) f.push(ask(line));
  await f.idle();
  assert.deepEqual(meNow().plans.map(p=>p.topic),["抽卡"]);
  f.advance(86400000);
  f.push(ask("我今天不想抽了，卡池先放着"));await f.idle();
  assert.equal(f.requests.at(-1).context.memories[0].relationship.thought,undefined);
  assert.equal(meNow().plans.length,0);
});

test("跨午夜保留刚吃过的饱腹，清空昨日署名、生活列表与疲劳，惦记仍属同一人",t=>{
  const db=new Store(temp(t),false),life=new Life(db,"9000"),b=new Relationships(db,"9000");
  try {
    const last=when(31,23,59),midnight=last+minute;
    const serving=life.prepare(scope,[{who:me,food:"蛋糕"}],last);
    life.observe(scope,["美食"],last,serving);
    b.remember(scope,me,"我明天要去打音游",[],last);
    assert.equal(life.status(scope,midnight).fullness,life.status(scope,last).fullness);
    assert.deepEqual(life.status(scope,midnight).timeline,[]);
    assert.deepEqual(life.status(scope,midnight).changes,[]);
    life.observe(scope,["游戏"],midnight);
    assert.doesNotMatch(db.get("life:9000:g:10"),/1111/);
    assert.equal(b.describe(scope,me,"音游更新了",midnight)?.thought,"打算玩音游");
    assert.equal(life.status(scope,midnight).festival,"元旦");
    assert.equal(life.status(scope,midnight+8*60*minute).fullness,85);
    assert.equal(life.status(scope,midnight+8*60*minute).timeline[0].title,"早餐");
  }finally{db.close();}
});

test("生日和相处习惯只给本人，问近况才提日常，给模型的生活不含私有来源和数值",async t=>{
  const f=await fake(t);
  const talk=async(text:string,id=1111)=>{
    f.push(ask(text,id));await f.idle();
    return f.requests.at(-1).context;
  };
  await talk("请记住我的生日是4月12日");
  const self=await talk("你还记得我的生日吗");
  assert.equal(self.memories[0].relationship.birthday,"04月12日");
  assert.equal((await talk("你还记得我的生日吗",2222)).memories[0].relationship?.birthday,undefined);
  assert.equal((await talk("给你香菜")).life.today,undefined);
  const status=await talk("你今天有什么趣事呀");
  assert.ok(status.life.today);
  assert.doesNotMatch(JSON.stringify(status.life),/1111|2222|who|at":|gain|after|fatigue|energy":\d/);
  const profile=f.bot.relationships.panel(scope,me,f.bot.now()).person!;
  assert.ok(profile.entries.find(e=>e.type==="birthday")?.linked);
  assert.equal(profile.notes.length,0);
});
