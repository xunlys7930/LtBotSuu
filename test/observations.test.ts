import test from "node:test";
import assert from "node:assert/strict";
import { fake, group, say, at, reply, temp } from "./fake.ts";
import { Relationships } from "../src/relationships.ts";
import { Store } from "../src/store.ts";

const mention=(qq:number)=>({type:"at",data:{qq}});
test("旁观只形成同群公开印象，连发、敏感内容、潜水和接管期间不累计",async t=>{
  const f=await fake(t,{watch:true,minimum:20});
  const panel=()=>f.bot.relationships.panel("g:10","1111",f.bot.now());
  const speak=async()=>{
    f.push(group([say("来看看我的草莓蛋糕")]));
    f.push(group([say("我要再吃一口")]));
    f.push(group([say("不要记我的奶茶")],10,2222));
    await f.idle();
    f.advance(61000);
  };
  f.bot.setQuiet(true);
  await speak();
  f.bot.setQuiet(false);
  f.bot.takeover("g:10",true);
  await speak();
  f.bot.takeover("g:10",false);
  await speak(); await speak();
  assert.equal(panel().roster.length,0);
  await speak();
  const p=panel();
  assert.equal(p.roster.length,1);
  assert.equal(p.person?.count,0);
  assert.equal(p.person?.scores,null);
  assert.deepEqual(p.person?.traits,["常聊美食"]);
  assert.equal(f.requests.length,0);
  assert.equal(f.bot.relationships.panel("g:20","1111",f.bot.now()).person,null);
  assert.doesNotMatch(JSON.stringify(f.bot.db.db.prepare("SELECT * FROM group_signals").all()),/蛋糕|奶茶/);
  f.advance(31*86400000);
  assert.equal(panel().person,null);
  f.bot.db.cleanup(f.bot.now());
  assert.equal(f.bot.db.db.prepare("SELECT count(*) n FROM group_signals").get()?.n,0);
});

test("双向提及和引用才关联，只有同桌的人共享简短关系，编号随发言顺序改变，清除后不重现",async t=>{
  const f=await fake(t,{watch:true,minimum:20});
  const r=f.bot.relationships;
  const peers=()=>r.panel("g:10","1111",f.bot.now()).person?.peers;
  for (let i=0;i<5;i++) {
    f.push({...group([mention(2222),say("今晚组队")]),message_id:300+i});
    f.push(group([...(i>=3?[reply(300+i)]:[]),say("我来开黑")],10,2222));
    f.push(group([mention(1111),mention(2222),say("今晚组队")],10,3333));
    await f.idle();
    f.advance(62000);
    if (i===3) assert.deepEqual(peers(),[]);
  }
  assert.deepEqual(peers(),[{id:"2222",kind:"常聊组队"}]);
  assert.deepEqual(r.groupContext("g:10",["1111","3333"],f.bot.now(),true,false)?.pairs,[]);
  assert.equal(r.groupContext("g:10",["1111","2222"],f.bot.now(),false,false),undefined);
  f.bot.db.note("g:10","1111","秘密甲",f.bot.now());
  f.bot.db.note("public","2222","秘密乙",f.bot.now());
  f.push(group([at,say("今晚吃火锅怎么样")],10,3333));
  f.push(group([say("我投烤肉")],10,2222));
  f.push(group([at,say("我也想吃火锅")]));
  await f.idle();
  const c=f.requests.at(-1).context;
  assert.deepEqual(c.groupContext.pairs,[{speakers:[2,3],kind:"常聊组队"}]);
  assert.doesNotMatch(JSON.stringify(c),/秘密|1111|2222|3333|affection|interactions/);
  f.advance(4000);
  f.push(group([say("那就火锅吧")]));
  await f.idle();
  assert.deepEqual(f.requests.at(-1).context.groupContext.pairs,[{speakers:[1,3],kind:"常聊组队"}]);
  f.bot.forget("g:10","1111");
  assert.deepEqual(r.panel("g:10","2222",f.bot.now()).person?.peers,[]);
  assert.equal(f.bot.db.db.prepare("SELECT count(*) n FROM group_signals WHERE who='1111' OR peer='1111'").get()?.n,0);
});

test("熟人互动尊重自选称呼，只有独自打招呼才尝试迎接，每群每人每天至多一次",async t=>{
  const f=await fake(t,{watch:true,minimum:8});
  const r=f.bot.relationships;
  for(let i=25;i>0;i--) r.remember("g:10","1111","吃蛋糕",[],f.bot.now()-i*86400000);
  const context=()=>r.groupContext("g:10",["1111"],f.bot.now(),true,true)?.speakers[0];
  assert.equal(context()?.nickname,"老搭档");
  assert.ok(context()?.play);
  f.bot.db.setPreferredName("g:10","1111","阿茶");
  assert.equal(context()?.nickname,undefined);
  const greet=async()=>{
    f.push(group([say("我回来啦")]));
    await f.idle();
    f.bot.tick(true);
    await f.idle();
  };
  await greet();
  assert.match(f.requests[0].context.opening,/欢迎/);
  assert.deepEqual(f.requests[0].context.speakerNames,{"1":"阿茶"});
  f.advance(3600000);
  await greet();
  assert.equal(f.requests.length,1);
  f.advance(6*3600000);
  assert.equal(r.offerGreeting("g:20","1111",f.bot.now()),false);
  f.advance(86400000);
  await greet();
  assert.equal(f.requests.length,1);
});

test("重启保留观察，按机器人隔离，每人仅保留最近六十份",t=>{
  const dir=temp(t),now=Date.now();
  const db=new Store(dir,false);
  try {
    const r=new Relationships(db,"9000");
    for(let i=80;i>0;i--) r.observations.observe({scope:"g:10",user:"1111",id:String(i),
      text:"新番追完了",quote:"",at:false,poke:false,time:now-i*60000},[],new Map(),false);
    assert.equal(db.db.prepare("SELECT count(*) n FROM group_signals").get()?.n,60);
  } finally { db.close(); }
  const next=new Store(dir,false);
  try {
    assert.equal(new Relationships(next,"9000").panel("g:10","1111",now).roster.length,1);
    assert.equal(new Relationships(next,"9001").panel("g:10","1111",now).roster.length,0);
  } finally { next.close(); }
});
