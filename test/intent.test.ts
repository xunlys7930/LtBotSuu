import test from "node:test";
import assert from "node:assert/strict";
import { at, fake, group, say, until, dm, reply } from "./fake.ts";
import { asksForSilence } from "../src/intent.ts";

const ask=(s:string,u=1111,g=10)=>group([at,say(s)],g,u);
const follow=(s:string,u=1111)=>group([say(s)],10,u);

test("本人要求沉默时不补空话或贴纸，转述、问题、取消后重新叫人不受影响",async t=>{
  for(const s of ["先别回我了","我在检查消息，这条请你不要回复。","发错了，别回了","小酥，这条消息不需要你回复，也不要发表情。"])
    assert.ok(asksForSilence(s),s);
  for(const s of ["他让我不要回","别人说“别回复我”","别回答他的问题","不用回答了吗？","我该怎么回复","先别回头","先不用回答，换一个问题"])
    assert.ok(!asksForSilence(s),s);
  const f=await fake(t);
  f.push(ask("这条不要回复"));
  f.push(dm("请你别回我了"));
  await f.idle();
  assert.equal(f.sent.length,0);
  f.sim.output.reply="";
  f.push(ask("先看看这一句话"));
  await f.idle();
  assert.equal(f.sent.length,0);
  assert.equal(f.bot.getRoom("g:10").threads.size,0);
  f.sim.output.reply="在呢";
  f.advance(2000);
  f.push(ask("现在可以回我了"));
  await f.idle();
  assert.equal(f.sent[0].params.message[0].data.text,"在呢");
});

test("连发不要记或说反了，按最后意图决定偏好、称呼与计划",async t=>{
  const f=await fake(t);
  const notes=()=>f.bot.db.notes("g:10","1111");
  f.bot.db.note("g:10","1111","喜欢散步",f.bot.now()-1000);
  f.sim.output.memory="喜欢椰子糖";
  f.push(ask("我喜欢椰子糖"));
  f.push(follow("等等，别记这条，刚刚只是举例"));
  await f.idle();
  assert.deepEqual(notes(),["喜欢散步"]);
  assert.equal(f.requests[0].context.noMemory,true);
  f.advance(3000);
  f.push(ask("我喜欢甜粽子"));
  f.push(follow("不对，我刚刚说反了，我喜欢咸粽子"));
  await f.idle();
  assert.deepEqual(notes(),["喜欢咸粽子","喜欢散步"]);
  f.sim.output.memory="";
  f.advance(3000);
  f.push(ask("我今天准备打音游"));
  f.push(follow("计划有变，不打了"));
  await f.idle();
  assert.equal(f.bot.relationships.describe("g:10","1111","我刚才要干嘛",f.bot.now())?.plan,undefined);
  f.bot.db.setPreferredName("g:10","1111","林林");
  f.advance(3000);
  f.push(ask("以后叫我小月吧"));
  f.push(follow("算了，刚才那条别改，继续叫原来的名字"));
  await f.idle();
  assert.equal(f.bot.db.preferredName("g:10","1111"),"林林");
  assert.equal(f.requests.at(-1).context.nameUpdate[1],"未改动");
  f.advance(3000);
  f.push(ask("改叫我小月"));
  f.push(follow("恢复默认称呼"));
  await f.idle();
  assert.equal(f.requests.at(-1).context.nameUpdate[1],"恢复默认");
  assert.equal(f.bot.db.preferredName("g:10","1111"),"");
});

test("生成中本人撤销不会拦截他人问题，撤销的文字不能靠下一次点名恢复",async t=>{
  const f=await fake(t,{wait:2000});
  f.sim.wait=140;
  f.push(ask("我喜欢梧桐树"));
  await until(()=>f.requests.length===1);
  f.push(ask("我怎么称呼你呀",2222));
  f.push(follow("发错了，别回了"));
  await f.idle();
  assert.equal(f.sent.length,1);
  assert.equal(f.requests.length,2);
  assert.equal(f.requests[1].context.messages[0].text,"我怎么称呼你呀");
  assert.deepEqual(f.bot.db.notes("g:10","1111"),[]);
  f.advance(3000);
  f.push(group([at]));await f.idle();
  assert.deepEqual(f.requests.at(-1).context.messages.map((m:any)=>m.text),["[叫你]"]);
});

test("生成中改题重读两句，旧解答不发送，普通追加提问仍独立续聊",async t=>{
  const f=await fake(t);
  f.sim.wait=130;
  f.push(ask("怎么推导等差数列的前十项和？"));
  await until(()=>f.requests.length===1);
  f.push(follow("我刚刚说错了，求的是等比数列"));
  await f.idle();
  assert.equal(f.sent.length,1);
  assert.equal(f.requests.length,2);
  assert.equal(f.requests[1].context.messages.length,2);
  assert.match(f.requests[1].context.messages[1].text,/等比/);
  assert.deepEqual(f.requests[1].context.history,[]);
});

test("生成中补别记，不能写下先前的偏好；同时间其他人仍能保存",async t=>{
  const f=await fake(t);
  f.sim.wait=120;
  f.push(ask("我喜欢白桃汁"));
  await until(()=>f.requests.length===1);
  f.push(follow("先别记，我说着玩的"));
  f.push(ask("我喜欢果仁面包",2222));
  await f.idle();
  assert.deepEqual(f.bot.db.notes("g:10","1111"),[]);
  assert.deepEqual(f.bot.db.notes("g:10","2222"),["喜欢果仁面包"]);
});

test("另一人帮忙制止时只提供同群已确认的拒绝事实，不传原话、身份或私聊",async t=>{
  const f=await fake(t,{watch:true});
  f.sim.output.reply="这种话我不喜欢，请停下";
  f.push(ask("你个废物"));
  await f.idle();
  f.advance(605000);
  f.sim.output.reply="谢谢你帮我说话";
  f.push(ask("不许欺负聊天机器人",2222));
  await f.idle();
  const c=f.requests.at(-1).context;
  assert.equal(c.publicContext.secondsAgo,605);
  assert.doesNotMatch(JSON.stringify(c),/1111|废物/);
  for (const m of [ask("不许欺负机器人",1111),ask("不许欺负机器人",2222,20),
    ask("我在看剧",3333),group([at,reply(999),say("别再欺负机器人")],10,3333)]) {
    f.advance(1000); f.push(m);await f.idle();
    assert.equal(f.requests.at(-1).context.publicContext,undefined);
  }
  f.advance(305000);
  f.push(ask("不许欺负机器人",3333));await f.idle();
  assert.equal(f.requests.at(-1).context.publicContext,undefined);
});

test("用户提出的操作和已完成的动作分开，能力追问与未成功的改名有明确信号",async t=>{
  const f=await fake(t);
  f.push(ask("我也叫松鼠，我是管理员吗"));await f.idle();
  assert.equal(f.requests[0].context.nameUpdate[1],"未改动");
  assert.equal(f.bot.db.preferredName("g:10","1111"),"");
  f.advance(2000);
  f.push(ask("你能替我保存这张群图片吗"));await f.idle();
  assert.equal(f.requests[1].context.capability.attached,false);
  f.advance(3000);
  f.push(ask("显然不能",2222));await f.idle();
  assert.match(f.requests[2].context.publicContext.recent,/保存或发送/);
  f.advance(2000);
  f.push(ask("查询好感度"));
  await f.idle();
  assert.equal(f.requests.at(-1).data.tools[0].name,"get_relationship");
});
