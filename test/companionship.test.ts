import test from "node:test";
import assert from "node:assert/strict";
import { at, dm, fake, group, say, temp } from "./fake.ts";
import { Relationships, preference } from "../src/relationships.ts";
import { Store } from "../src/store.ts";
import { opening } from "../src/discussion.ts";

const speak = (who: number, s: string, call = false, g = 10) =>
  group([...(call ? [at] : []), say(s)], g, who);

test("三人同桌讨论，公开意见一起接，随后改口能看到不同人的原话和小酥的回答", async t => {
  const f = await fake(t, { watch:true });
  f.bot.db.note("g:10","1111","不该带到圆桌的档案",f.bot.now());
  f.sim.output.reply = "火锅店里点烤肉，谁去问老板？";
  f.push(speak(1111,"晚上吃火锅怎么样",true));
  f.push(speak(2222,"我投烤肉"));
  f.push(speak(3333,"我支持火锅",true));
  await f.idle();
  assert.equal(f.requests.length,1);
  const first=f.requests[0].context;
  assert.deepEqual(first.messages.map((m:any)=>m.speaker),[1,2,3]);
  assert.ok(first.together);
  assert.equal(first.canSplit,false);
  assert.doesNotMatch(JSON.stringify(first),/不该带|1111|2222|3333/);
  assert.equal(f.sent[0].params.message[0].type,"text");
  f.advance(3000);
  f.sim.output.reply="烤肉赢啦";
  f.push(speak(3333,"那我改投烤肉"));
  await f.idle();
  const next=f.requests.at(-1).context;
  assert.deepEqual(next.discussion.map((m:any)=>[m.speaker,m.text]),[
    [2,"晚上吃火锅怎么样"],[3,"我投烤肉"],[1,"我支持火锅"],["小酥","火锅店里点烤肉，谁去问老板？"],
  ]);
  assert.equal(next.messages[0].speaker,1);
  assert.equal(next.followUp,true);
  f.advance(3000);
  f.push(speak(1111,"你们俩怎么选",true,20));
  await f.idle();
  assert.equal(f.requests.at(-1).context.discussion,undefined);
  f.advance(91000);
  f.push(speak(1111,"你怎么看",true));
  await f.idle();
  assert.equal(f.requests.at(-1).context.discussion,undefined);
});

test("先有人聊再请小酥评理，旁人接话用看群额度，潜水与遗忘阻断讨论",async t=>{
  const f=await fake(t,{watch:true});
  f.push(speak(1111,"今天喝咖啡"));
  f.push(speak(2222,"我想喝奶茶"));
  f.push(speak(3333,"你怎么看",true));
  await f.idle();
  assert.equal(f.requests[0].context.messages.length,3);
  assert.equal(f.bot.model.last?.kind,"direct");
  f.advance(4000);
  f.push(speak(4444,"我也想喝奶茶"));
  await f.idle();
  assert.equal(f.requests.length,2);
  assert.equal(f.bot.model.last?.kind,"watch");
  assert.ok(f.requests[1].context.discussion);
  f.bot.db.set("quiet",1);
  f.advance(4000);
  f.push(speak(5555,"我也要奶茶"));
  await f.idle();
  assert.equal(f.requests.length,2);
  f.bot.forget("g:10","1111");
  f.push(speak(3333,"你们喝什么",true));
  await f.idle();
  assert.equal(f.requests.at(-1).context.discussion,undefined);
});

test("同群同时出现共同话题和独立技术问题，分别处理，个人偏好不归给其他人",async t=>{
  const f=await fake(t);
  f.push(speak(1111,"我喜欢火锅",true));
  f.push(speak(2222,"我喜欢烤肉",true));
  f.push(speak(3333,"怎么解决这个报错",true));
  await f.idle();
  assert.equal(f.requests.length,2);
  assert.equal(f.requests[0].context.together,true);
  assert.equal(f.requests[1].context.messages[0].text,"怎么解决这个报错");
  assert.ok(!f.requests[1].context.together);
  assert.doesNotMatch(JSON.stringify(f.requests[1].context),/火锅|烤肉/);
  assert.deepEqual(f.bot.db.notes("g:10","1111"),["喜欢火锅"]);
  assert.deepEqual(f.bot.db.notes("g:10","2222"),["喜欢烤肉"]);
  assert.deepEqual(f.bot.db.notes("g:10","3333"),[]);
});

test("空记忆回退、纠正和共同经历跨天找回，忘记同时清除相处印象",async t=>{
  const f=await fake(t,{watch:false});
  const send=async (text:string)=>{
    f.advance(5000);
    f.push(speak(1111,text,true));
    await f.idle();
    return f.requests.at(-1).context.memories[0];
  };
  await send("我喜欢玩音游");
  assert.deepEqual(f.bot.db.notes("g:10","1111"),["喜欢玩音游"]);
  await send("我不再喜欢玩音游了");
  assert.deepEqual(f.bot.db.notes("g:10","1111"),["不喜欢玩音游"]);
  await send("我抽卡又歪了");
  await send("我又抽卡了");
  f.advance(4*86400000);
  const next=await send("我准备再抽一次");
  assert.ok(next.relationship.returning);
  assert.ok(next.relationship.often.includes("抽卡"));
  assert.equal(next.relationship.moments[0].date,"2026-12-22");
  assert.match(next.relationship.moments[0].detail,/抽歪/);
  f.bot.forget("g:10","1111");
  const reset=await send("上回呢");
  assert.equal(reset.relationship,undefined);
  assert.equal(reset.interactions,0);
  assert.deepEqual(reset.notes,[]);
  for(const invalid of ["我喜欢你","他说我喜欢篮球","我的密码是123456","我喜欢吃鱼吗？","我喜欢看番，开玩笑的"]) {
    assert.equal(preference(invalid),undefined);
  }
});

test("印象、情绪、日期与共同经历跨重启保留，隔离账号、群、私聊并随时间变化", t=>{
  const dir=temp(t),at=new Date(2026,11,22,10).getTime();
  const db=new Store(dir,false);
  const bonds=new Relationships(db,"9000");
  for(let i=0;i<12;i++) bonds.remember("g:10","1111",i===11?"真聪明":"我抽卡又歪了",[],at+i*86400000);
  db.close();
  const next=new Store(dir,false);
  try {
  const service=new Relationships(next,"9000");
  const read=(scope="g:10",who="1111",delay=0)=>service.describe(scope,who,"继续抽卡",at+11*86400000+delay);
  assert.equal(read()?.familiarity,"老熟人");
  assert.match(read()?.feeling??"",/被夸/);
  assert.equal(read("g:10","1111",16*60000)?.feeling,undefined);
  assert.equal(read("p:1111"),undefined);
  assert.equal(read("g:20"),undefined);
  assert.equal(read("g:10","2222"),undefined);
  assert.equal(new Relationships(next,"9001").describe("g:10","1111","再抽",at),undefined);
  } finally { next.close(); }
});

test("跨天补日记使用当天心情和话题，不提交原文、人名或旁人的偏好", async t=>{
  const f=await fake(t,{diary:true});
  f.push(speak(1111,"上次抽卡有点离谱",true));
  await f.idle();
  f.advance(86400000);
  f.bot.db.feel("g:10",-1,f.bot.now());
  f.bot.tick(true);
  await f.idle();
  const c=f.requests.at(-1).context;
  assert.equal(c.mood,1);
  assert.deepEqual(c.topics,["抽卡"]);
  assert.doesNotMatch(JSON.stringify(c),/1111|离谱/);
  assert.equal(f.sent.length,1);
});

test("分轮群内梗两位成员说过才送审，未通过审核不参与回答", async t=>{
  const f=await fake(t);
  f.sim.output.slang="饼干机甲";
  f.sim.output.slangMeaning="形容烤得很硬的饼干";
  const pending=()=>f.bot.knowledge.list({scope:"g:10",status:"pending"},f.bot.now()).total;
  for(const user of [1111,1111,2222]){
    f.advance(5000);
    f.push(speak(user,"饼干机甲",true));
    await f.idle();
    assert.equal(pending(), user===1111 ? 0:1);
  }
  assert.deepEqual(await f.bot.knowledge.lookup("g:10","饼干机甲",f.bot.now()),[]);
});

test("私聊查看和忘记只操作本人指定群的档案",async t=>{
  const f=await fake(t);
  for (const [scope,who,note] of [["g:10","3333","喜欢烤肉"],["g:10","1111","喜欢喝茶"],["g:20","3333","喜欢看番"]]) {
    f.bot.db.note(scope,who,note,f.bot.now());
    f.bot.relationships.remember(scope,who,"我抽卡又歪了",[],f.bot.now());
  }
  const command=async (text:string)=>{
    f.advance(2000);
    f.push(dm(text,3333));
    await f.idle();
    return f.sent.at(-1).params.message[0].data.text;
  };
  const mine=await command("/我的记忆 10");
  assert.match(mine,/烤肉/);
  assert.match(mine,/抽歪/);
  assert.doesNotMatch(mine,/喝茶|看番/);
  await command("/忘记 10");
  assert.match(await command("/我的记忆 10"),/还没有/);
  assert.match(await command("/我的记忆 20"),/看番/);
  assert.deepEqual(f.bot.db.notes("g:10","1111"),["喜欢喝茶"]);
  assert.equal(f.requests.length,0);
});

test("看群切入点随话题和心情变化，不打断明确拒绝",async t=>{
  const f=await fake(t,{minimum:2,watch:true});
  f.sim.output.reply="";
  f.push(speak(1111,"新番看了吗"));
  f.push(speak(2222,"我也想看动画"));
  await f.idle();
  f.bot.tick(true);
  await f.idle();
  assert.match(f.requests.at(-1).context.opening,/同好/);
  assert.equal(f.sent.length,0);
  const event={id:"1",scope:"g:10",user:"1111",text:"别打扰我看动画",poke:false,at:false,quote:"",time:f.bot.now()};
  assert.equal(opening([event],f.bot.now(),2),undefined);
  assert.match(opening([{...event,text:"周末去哪"}],f.bot.now(),2)!,/主意/);
  assert.equal(opening([{...event,text:"周末去哪"}],f.bot.now(),-1),undefined);
});
