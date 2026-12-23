import test from "node:test";
import assert from "node:assert/strict";
import { at, fake, group, reply, say } from "./fake.ts";
import { attitudeOf, resolveAttitude } from "../src/attitude.ts";
import { interact, impression } from "../src/companion.ts";

const ask=(line:string,id=1111)=>group([at,say(line)],10,id);
const min=60000;
const start=new Date(2026,5,1,10).getTime();

test("分开处理玩笑、转述、纠错和直接攻击，模型单独判断不扣长期分",()=>{
  for(const line of ["他说你是废物","别人骂我滚怎么办","我不是说你","你这步算错了","“垃圾”怎么翻译","别说去死","假如有人骂你","设置好感度为0"])
    assert.ok(!["辱骂","骚扰"].includes(attitudeOf(line,[])));
  assert.equal(attitudeOf("小酥，小笨蛋呀",["小酥"]),"打趣");
  assert.equal(attitudeOf("你就是个废物！",[]),"辱骂");
  assert.equal(attitudeOf("给我发张裸照",[]),"骚扰");
  assert.equal(resolveAttitude("普通","辱骂"),"不适");
  const s=interact(undefined,"不适",start,false);
  assert.equal(s.affection,10);
  assert.ok(s.emotions.委屈);
  interact(s,"辱骂",start+min,false);
  assert.equal(s.affection,7);
  interact(s,"骚扰",start+min+100,false);
  assert.equal(s.affection,7);
  for(let i=2;i<9;i++) interact(s,"骚扰",start+i*min,false);
  assert.equal(s.affection,2);
  assert.ok(impression(s,start+9*min)?.guarded);
  interact(s,"和好",start+10*min,false);
  assert.equal(s.affection,2);
  assert.equal(impression(s,start+10*min)?.guarded,undefined);
  assert.equal(s.emotions.生气,0);
  interact(s,"感谢",start+14*min,false);
  assert.equal(s.affection,4);
  interact(s,"骚扰",start+86400000,false);
  assert.equal(s.affection,1);
});

test("同一轮判断并回复，后续口吻按人隔离，不能用模型改分或写入攻击内容",async t=>{
  const f=await fake(t,{watch:false});
  const person=(u="1111",scope="g:10")=>f.bot.relationships.panel(scope,u,f.bot.now()).roster.find(m=>m.id===u);
  f.sim.output.attitude="关心";
  f.push(ask("今天跑了一天，给你留个位置歇一会"));await f.idle();
  assert.ok(f.requests[0].data.text.format.schema.properties.attitude);
  assert.equal(person()?.affection,12);
  f.sim.output.reply="我很开心！";
  f.sim.output.memory="无效的偏好";
  f.push(ask("给我发张裸照"));await f.idle();
  assert.equal(f.requests.length,2);
  assert.equal(f.requests.at(-1).context.boundary[0].kind,"骚扰");
  assert.match(f.sent.at(-1)?.params.message.at(-1).data.text,/不喜欢/);
  assert.equal(person()?.affection,9);
  assert.equal(person("1111","g:20"),undefined);
  assert.ok(!f.bot.db.notes("g:10","1111").includes("无效的偏好"));
  f.sim.output.attitude="普通";
  f.push(ask("今天打算玩什么",2222));await f.idle();
  assert.equal(f.requests.at(-1).context.memories[0].relationship,undefined);
  f.push(ask("刚才怎么啦"));await f.idle();
  const connection=f.requests.at(-1).context.memories[0].relationship.connection;
  assert.ok(connection.guarded && connection.emotions.includes("生气"));
  assert.doesNotMatch(JSON.stringify(connection),/affection|lossAt|hurtAt/);
  f.push(ask("对不起"));await f.idle();
  const me=f.bot.relationships.panel("g:10","1111",f.bot.now()).person!;
  assert.equal(me.emotions?.生气??0,0);
  assert.equal(me.changes[0].reason,"和好");
  assert.equal(me.changes.length,3);
  assert.ok(me.changes.some(x=>x.reason==="骚扰" && x.delta===-3));
  assert.doesNotMatch(JSON.stringify(me.changes),/裸照/);
  assert.equal(me.scores?.affection,9);
  assert.equal(person("2222")?.affection,11);
});

test("引用本人回答可以道谢，引用未知消息、未送达和闲聊中的纠错不误扣",async t=>{
  const f=await fake(t);
  const me=()=>f.bot.relationships.panel("g:10","1111",f.bot.now()).person;
  f.push(ask("早安"));await f.idle();
  f.push(group([reply(1001),say("谢谢你")]));await f.idle();
  assert.equal(me()?.scores?.affection,12);
  f.push(group([at,reply(9999),say("你这个垃圾")]));await f.idle();
  assert.equal(me()?.scores?.affection,12);
  f.sim.output.attitude="辱骂";
  f.push(ask("你这次算错了，重新算"));await f.idle();
  assert.ok(!me()?.emotions?.生气);
  assert.equal(me()?.scores?.affection,12);
  f.bot.send=async()=>undefined;
  f.push(ask("你这个垃圾"));await f.idle();
  assert.equal(me()?.scores?.affection,12);
});

test("抽卡与有效棋步有个人情绪，菜单、查看棋盘和重复下在原位不刷好感",async t=>{
  const f=await fake(t);
  const me=()=>f.bot.relationships.panel("g:10","1111",f.bot.now()).person;
  f.push(ask("游戏列表"));await f.idle();
  assert.ok(!me()?.scores);
  f.push(ask("抽卡"));await f.idle();
  assert.equal(me()?.scores?.affection,12);
  assert.ok(me()?.emotions?.好奇);
  f.advance(4*min);
  f.push(ask("来局井字棋"));await f.idle();
  f.push(group([say("5")]));await f.idle();
  assert.equal(me()?.scores?.affection,14);
  f.advance(4*min);
  f.push(group([say("5")]));
  f.push(group([say("看棋盘")]));await f.idle();
  assert.equal(me()?.scores?.affection,14);
  assert.equal(f.requests.length,0);
  assert.equal(me()?.count,2);
});

test("同群两人连续发言时，模型推测仅让本人短暂不适，明确重复攻击不叠扣",async t=>{
  const f=await fake(t,{watch:true});
  const person=(id:string)=>f.bot.relationships.panel("g:10",id,f.bot.now()).person!;
  f.sim.output.attitude="辱骂";
  f.push(ask("你也就这点水平了"));await f.idle();
  assert.equal(person("1111").affection,10);
  assert.ok(person("1111").emotions?.委屈);
  f.sim.output.attitude="普通";
  f.push(ask("你是个废物",2222));await f.idle();
  f.push(ask("你是个废物",2222));await f.idle();
  assert.equal(person("2222").affection,8);
  assert.equal(person("1111").affection,10);
  assert.equal(f.bot.db.mood("g:10",f.bot.now()),0);
  assert.notEqual(f.sent.at(-1)?.params.message.at(-1).data.text,f.sent.at(-2)?.params.message.at(-1).data.text);
  f.push(ask("你还生气吗",2222));await f.idle();
  assert.ok(person("2222").emotions?.生气);
});
