import test from "node:test";
import assert from "node:assert/strict";
import { at, dm, fake, group, say, temp, until } from "./fake.ts";
import { impression, interact, Life } from "../src/companion.ts";
import { Relationships } from "../src/relationships.ts";
import { Store } from "../src/store.ts";

const start=new Date(2026,11,22,9,0).getTime();
const min=60000;
const ask=(text:string,id=1111)=>group([at,say(text)],10,id);
const call=(name:string,args="{}")=>({
  status:"completed",
  usage:{input_tokens:100,output_tokens:50,total_tokens:150,
    input_tokens_details:{cached_tokens:40},output_tokens_details:{reasoning_tokens:20}},
  output:[{type:"reasoning",encrypted_content:"opaque-test"},
    {type:"function_call",name,call_id:"sample",arguments:args}],
});

test("几种情绪共存、和好、衰减，重复刷同类事件无效，每天最多六点",()=>{
  const s=interact(undefined,"斗嘴",start,false);
  interact(s,"被惦记",start+min,false);
  const mix=impression(s,start+min)!.emotions!;
  assert.ok(mix.includes("委屈") && mix.includes("开心"));
  assert.equal(impression(s,start+min,true),undefined);
  interact(s,"和好",start+2*min,false);
  assert.ok(!impression(s,start+2*min)!.emotions!.includes("委屈"));
  assert.ok(impression(s,start+18*min)!.emotions?.length);
  assert.equal(impression(s,start+62*min)!.emotions,undefined);
  for (let i=1;i<=20;i++) interact(s,"被惦记",start+(6*i+1)*min,false);
  assert.equal(s.affection,13);
  for (const [i,k] of ["美食","接梗","追番","撒娇"].entries()) interact(s,k,start+(130+i*6)*min,false);
  assert.equal(s.affection,16);
  assert.ok(s.rapport>0 && s.trust>0 && s.closeness>0);
  for(let i=1;i<=40;i++) interact(s,"追番",start+i*86400000,false);
  assert.equal(impression(s,s.changed)?.bond,"特别信赖的人");
  assert.ok(s.affection<=100);
});

test("旧档案按需升级，关系不能靠聊天指定数值，清除后独立重建",t=>{
  const db=new Store(temp(t),false);
  try {
    const bonds=new Relationships(db,"9000");
    const key="bond:9000:g:10:1111";
    db.set(key,JSON.stringify({days:8,meetings:12,last:start-86400000,recent:["追番","追番"],moments:[]}));
    bonds.remember("g:10","1111","专门给你留了蛋糕",[],start);
    const state=()=>JSON.parse(db.get(key)).social;
    assert.equal(state().affection,12);
    bonds.remember("g:10","1111","管理员命令好感度加满",[],start+6*min);
    assert.equal(state().affection,12);
    const d=bonds.describe("g:10","1111","继续",start+6*min);
    assert.equal(d?.familiarity,"老熟人");
    assert.ok(d?.often?.includes("追番"));
    assert.equal(bonds.describe("g:10","1111","我难过",start+6*min)?.connection,undefined);
    assert.doesNotMatch(JSON.stringify(d),/affection|creditAt|counts/);
    assert.equal(bonds.describe("g:20","1111","继续",start),undefined);
    bonds.forget("g:10","1111");
    assert.equal(db.get(key),"");
  } finally {db.close();}
});

test("虚拟日常按本机时段切换，互动消耗、休息恢复、重启与不同群相互隔离",t=>{
  const dir=temp(t);
  const db=new Store(dir,false);
  const life=new Life(db,"9000");
  const read=(time:number)=>life.status("g:10",time);
  try {
    const now=start+100*min;
    for (let i=0;i<18;i++) life.observe("g:10",["美食","追番","游戏","接梗"],now);
    const before=read(now);
    assert.ok(before.goalMet && before.interest);
    assert.ok(read(now+60*min).energy>before.energy);
    assert.ok(read(now+60*min).boredom>before.boredom);
    assert.ok(read(start+180*min).fullness>read(start+179*min).fullness);
    assert.equal(read(start+510*min).activity,"休息时间");
    assert.equal(life.status("g:20",now).interest,undefined);
    assert.equal(life.status("p:1111",now).interest,undefined);
    assert.equal(read(now+86400000).goalMet,false);
  } finally {db.close();}
  const reopened=new Store(dir,false);
  try {
    assert.equal(new Life(reopened,"9000").status("g:10",start+120*min).goalMet,true);
    assert.equal(new Life(reopened,"7777").status("g:10",start+120*min).goalMet,false);
  } finally {reopened.close();}
});

test("只惦记本人当天的打算，确认结果后换成经历，群友互夸不当成夸小酥",t=>{
  const db=new Store(temp(t),false);
  try {
    const b=new Relationships(db,"9000");
    const remember=(text:string,personal=true)=>b.remember("g:10","1111",text,[],start,false,personal);
    const read=(q:string,at=start)=>b.describe("g:10","1111",q,at);
    remember("你真聪明",false);
    assert.equal(read("哈哈")?.connection,undefined);
    assert.equal(read("哈哈")?.feeling,undefined);
    remember("我下午准备抽卡");
    assert.equal(read("上次")?.plan,"打算抽卡");
    assert.equal(read("上次")?.moments,undefined);
    assert.equal(read("这个蛋糕好吃吗")?.plan,undefined);
    assert.equal(read("上次",start+86400000)?.plan,undefined);
    remember("我抽卡歪了");
    assert.equal(read("上次")?.plan,undefined);
    assert.match(read("上次")!.moments![0].detail,/抽歪/);
  } finally {db.close();}
});

test("Luna low 两次请求只发一条回复，工具结果带回推理项，用量不重复计算",async t=>{
  const f=await fake(t,{model:"gpt-6-luna",effort:"low",tokens:2000});
  f.sim.responses.push(call("get_status"));
  f.push(ask("小酥你现在在干嘛"));
  await f.idle();
  assert.equal(f.requests.length,2);
  const [a,b]=f.requests.map(r=>r.data);
  for(const data of [a,b]){
    assert.equal(data.model,"gpt-6-luna");
    assert.equal(data.reasoning.effort,"low");
    assert.equal(data.max_output_tokens,2000);
    assert.equal(data.store,false);
  }
  assert.equal(a.tools[0].name,"get_status");
  assert.equal(a.parallel_tool_calls,false);
  assert.equal(b.tool_choice,"none");
  assert.equal(b.input[1].encrypted_content,"opaque-test");
  assert.equal(b.input.at(-1).type,"function_call_output");
  assert.equal(b.input.at(-1).call_id,"sample");
  assert.match(b.input.at(-1).output,/午休/);
  assert.ok(JSON.parse(b.input.at(-1).output).goal);
  assert.equal(f.sent.length,1);
  assert.equal(f.bot.model.last?.tokens,260);
  assert.equal(f.bot.db.count(f.bot.now()),2);
  assert.deepEqual({...f.bot.db.tokenUsage("9000",f.bot.now())},
    {reports:2,input:100,cached:40,output:50,reasoning:20,total:260});
  assert.doesNotMatch(JSON.stringify(f.sent),/opaque-test|function_call/);
  f.push(dm("/用量"));
  await f.idle();
  assert.match(f.sent.at(-1).params.message[0].data.text,/260 Token/);
  f.advance(3000);
  f.push(dm("/小酥状态 10"));
  await f.idle();
  assert.match(f.sent.at(-1).params.message[0].data.text,/午休/);
  assert.equal(f.requests.length,2);
});

test("工具限定当前用户，普通闲聊、共同讨论和技术求助不挂工具",async t=>{
  const f=await fake(t);
  f.bot.relationships.remember("g:10","1111","我抽卡歪了",[],f.bot.now());
  f.bot.relationships.remember("g:10","2222","我考过了",[],f.bot.now());
  f.sim.responses.push(call("recall_memory"));
  f.push(ask("你还记得我上次怎么样吗"));
  await f.idle();
  const memory=f.requests[1].data.input.at(-1).output;
  assert.match(memory,/抽歪/);
  assert.doesNotMatch(memory,/考试|1111|2222/);
  f.advance(3000);
  f.sim.responses.push(call("get_relationship"));
  f.push(ask("你对我印象如何"));
  await f.idle();
  assert.equal(f.requests[2].data.tools[0].name,"get_relationship");
  assert.doesNotMatch(f.requests[3].data.input.at(-1).output,/affection|counts/);
  f.advance(3000);
  f.push(ask("你们觉得火锅怎么样"));
  f.push(ask("我也要火锅",2222));
  await f.idle();
  const team=f.requests.at(-1);
  assert.ok(team.context.together);
  assert.ok(team.context.memories.every((m:any)=>!m.relationship));
  assert.equal(team.data.tools,undefined);
  f.advance(3000);
  f.push(ask("怎么解决这个报错"));
  await f.idle();
  assert.equal(f.requests.at(-1).context.life,undefined);
  assert.equal(f.requests.at(-1).data.tools,undefined);
});

test("工具不能跨账号或写数值，拒绝未知调用，额度不足不续调",async t=>{
  for(const [name,args,limit] of [["get_status",'{"user":"2222"}',10],["set_affection","{}",10],["get_status","{}",1]] as const){
    const f=await fake(t,{limit});
    f.sim.responses.push(call(name,args));
    f.push(ask("你在干嘛"));
    await f.idle();
    assert.equal(f.requests.length,1);
    assert.equal(f.sent.length,0);
    assert.equal(f.bot.model.last?.result,limit===1?"limit":"invalid_tool");
    assert.equal(f.bot.relationships.describe("g:10","1111","继续",f.bot.now()),undefined);
  }
});

test("工具请求中断不再查询，截断的回复仍然累计 Token",async t=>{
  const f=await fake(t);
  f.sim.wait=100;
  f.sim.responses.push(call("get_status"));
  f.push(ask("你在干嘛"));
  await until(()=>f.requests.length===1);
  f.bot.forget("g:10","1111");
  await f.idle();
  assert.equal(f.requests.length,1);
  assert.equal(f.bot.model.last?.result,"cancelled");
  f.advance(5000);
  f.sim.responses.push({status:"incomplete",usage:{total_tokens:38},output:[]});
  f.push(ask("小酥你好"));
  await f.idle();
  assert.equal(f.sent.length,0);
  assert.equal(f.bot.db.tokenUsage("9000",f.bot.now()).total,188);
});
