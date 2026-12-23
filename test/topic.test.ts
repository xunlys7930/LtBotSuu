import test from "node:test";
import assert from "node:assert/strict";
import { at, fake, group, reply, say, until } from "./fake.ts";
import { embed } from "../src/embedding.ts";

const ask=(who:number,line:string)=>group([at,say(line)],10,who);
const aside=(who:number,line:string)=>group([say(line)],10,who);

test("两人同题一人接梗，只回一条；独立问题和个人记忆不混进来",async t=>{
  const f=await fake(t);
  f.bot.db.note("g:10","1111","独立的旧偏好",f.bot.now());
  f.sim.output.secondReply="额外补一句";
  f.push(ask(1111,"今天音游打一把就睡觉"));
  f.push(ask(2222,"他说的最后一把是从明早开始算的"));
  f.push(ask(3333,"我叫什么名字呀"));
  await f.idle();
  assert.equal(f.requests.length,2);
  const topic=f.requests[0].context;
  assert.equal(topic.together,true);
  assert.deepEqual(topic.messages.map((x:any)=>x.speaker),[1,2]);
  assert.equal(topic.canSplit,false);
  assert.deepEqual(topic.history,[]);
  assert.doesNotMatch(JSON.stringify(topic),/独立的旧偏好|我叫什么|1111|2222/);
  assert.equal(f.sent.length,2);
  assert.equal(f.requests[1].context.together,undefined);
  assert.equal(f.sent[1].params.message[0].data.id,"3");
});

test("先到的旁白和后到的同题发言一起读，跟自己无关的短问题不被吸入",async t=>{
  const f=await fake(t,{watch:true});
  f.push(aside(2222,"周六去骑行怎么样"));
  f.push(ask(1111,"骑行路线走湖边还是山里"));
  f.push(aside(3333,"我带修车工具，算我一个"));
  f.push(ask(4444,"请问怎么把分数化成小数"));
  await f.idle();
  assert.equal(f.requests.length,2);
  const c=f.requests[0].context;
  assert.equal(c.together,true);
  assert.deepEqual(c.messages.map((m:any)=>m.text),["周六去骑行怎么样","骑行路线走湖边还是山里","我带修车工具，算我一个"]);
  assert.doesNotMatch(JSON.stringify(c),/分数化成/);
  assert.equal(f.requests[1].context.messages[0].text,"请问怎么把分数化成小数");
});

test("未发出第一条时有人补充同一话题，只展示重组后的一条，不重复发送",async t=>{
  const f=await fake(t,{watch:true,wait:8000});
  f.sim.wait=130;
  f.push(ask(1111,"要不要周六一起去看电影"));
  await until(()=>f.requests.length===1);
  f.advance(900);
  f.push(aside(2222,"我也去，电影院旁边新开了家店"));
  await f.idle();
  assert.equal(f.requests.length,2);
  assert.equal(f.sent.length,1);
  assert.ok(f.requests[1].context.together);
  assert.deepEqual(f.requests[1].context.messages.map((m:any)=>m.speaker),[1,2]);
  for(const id of ["1111","2222"]) assert.equal(f.bot.getRoom("g:10").threads.get(id)?.history.length,1);
});

test("同一话题晚加入最多重组一次，之后的发言能沿用公开上下文",async t=>{
  const f=await fake(t,{watch:true,wait:8000});
  f.sim.wait=120;
  f.push(ask(1111,"下午去喝咖啡"));
  await until(()=>f.requests.length===1);
  f.advance(350);
  f.push(ask(2222,"我想喝奶茶"));
  await until(()=>f.requests.length===2);
  f.advance(350);
  f.push(ask(3333,"我支持奶茶"));
  await f.idle();
  assert.equal(f.requests.length,3);
  assert.equal(f.sent.length,2);
  assert.equal(f.requests[2].context.together,true);
  assert.deepEqual(f.requests[2].context.discussion.slice(0,2).map((x:any)=>x.text),
    ["下午去喝咖啡","我想喝奶茶"]);
});

test("同批多人都有自己的旧话题，新的赞成与反对可以同聊，身份查询和引用各自独立",async t=>{
  const f=await fake(t,{watch:false});
  f.push(ask(1111,"我叫什么"));
  f.push(ask(2222,"你知道我是谁吗"));
  await f.idle();
  f.advance(4000);
  f.push(aside(1111,"我投披萨"));
  f.push(aside(2222,"我反对，投烤肉"));
  await f.idle();
  assert.equal(f.sent.length,3);
  assert.equal(f.requests[2].context.together,true);
  assert.deepEqual(f.requests[2].context.history,[]);
  f.advance(3000);
  f.push(group([at,reply(1001),say("那我呢")],10,1111));
  f.push(group([at,reply(1002),say("那我呢")],10,2222));
  await f.idle();
  assert.equal(f.sent.length,5);
});

test("关闭看群时不收集没叫到自己的旁白，个人关系不混入讨论",async t=>{
  const f=await fake(t,{watch:false});
  f.push(ask(1111,"周末去哪，大家觉得呢"));
  f.push(aside(2222,"我也想去公园"));
  f.push(ask(3333,"查查我的好感度"));
  await f.idle();
  assert.equal(f.sent.length,2);
  assert.doesNotMatch(JSON.stringify(f.requests[0].context),/公园|好感度/);
  assert.equal(f.requests[0].context.together,undefined);
});

test("两段话交错出现，接话归到对应的内容，不能把中间的独立问题一起拉进来",async t=>{
  const f=await fake(t);
  f.push(ask(1111,"今晚要不要去吃火锅"));
  f.push(ask(2222,"怎么把分数转换成小数"));
  f.push(ask(3333,"我支持火锅"));
  f.push(ask(4444,"我来带手打丸子，算我一个"));
  await f.idle();
  assert.equal(f.requests.length,2);
  assert.deepEqual(f.requests[0].context.messages.map((m:any)=>m.text),
    ["今晚要不要去吃火锅","我支持火锅","我来带手打丸子，算我一个"]);
  assert.equal(f.requests[1].context.messages[0].text,"怎么把分数转换成小数");
  assert.equal(f.requests[1].context.together,undefined);
});

test("相似句式不代表在聊同一件事",async t=>{
  const f=await fake(t);
  for(const pair of [["你喜欢什么颜色","你喜欢什么动物"],["怎么学英语","怎么学画画"],
    ["推荐一部电影","推荐一本小说"],["你吃了吗","你睡了吗"],["你最喜欢吃什么","你最喜欢玩什么"]]) {
    f.advance(95000);
    f.push(ask(1111,pair[0]));f.push(ask(2222,pair[1]));
    await f.idle();
    assert.deepEqual(f.requests.slice(-2).map(x=>x.context.messages.map((m:any)=>m.text)),pair.map(x=>[x]));
    assert.equal(f.requests.at(-1).context.together,undefined);
  }
});

test("不用相同关键词也能接话，语义判断只在本地完成",async t=>{
  if (!await embed("测试")) return t.skip("未安装本地语义模型");
  const f=await fake(t,{watch:true});
  f.push(ask(1111,"周末去爬山吧"));
  f.push(aside(2222,"下雨的话不如去室内攀岩"));
  await f.idle();
  assert.equal(f.requests.length,1);
  assert.deepEqual(f.requests[0].context.messages.map((m:any)=>m.speaker),[1,2]);
  assert.equal(f.requests[0].context.together,true);
});

test("两人接连点名问同一具体问题，只需答一次",async t=>{
  const f=await fake(t);
  f.push(ask(1111,"今天能看见流星雨吗"));
  f.push(ask(2222,"今天能看见流星雨吗？"));
  await f.idle();
  assert.equal(f.requests.length,1);
  assert.equal(f.requests[0].context.messages.length,2);
  assert.equal(f.sent.length,1);
});
