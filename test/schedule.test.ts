import test from "node:test";
import assert from "node:assert/strict";
import { fake, until, temp, group, at, say } from "./fake.ts";
import { Learning } from "../src/learning.ts";
import { Store } from "../src/store.ts";

const atTime = (hour:number, minute=0, date=22, second=0) =>
  new Date(2026,11,date,hour,minute,second).getTime();

test("每日学习和番表只在 09:00 至 17:30 前发起，晚启动补查，重启不重复",async t=>{
  const f=await fake(t);
  const {model,knowledge,learning,now}=f.bot;
  const go=(time:number)=>f.advance(time-now());
  const calls:string[]=[];
  t.mock.method(globalThis,"fetch",async (url:string)=>{
    calls.push(url);
    if (url.includes("/v1/responses")) return new Response(null,{status:503});
    return Response.json(url.endsWith("calendar") ? [] : {items:[]});
  });
  const run=async (s=learning)=>{
    await s.tick(()=>true);
    await s.calendar(()=>true);
  };
  assert.equal(learning.status().limit,0);
  await run();
  assert.equal(calls.length,0);
  learning.configure(3);
  go(atTime(8,59,22,59));
  await run();
  assert.equal(calls.length,0);
  go(atTime(9));
  await run();
  assert.equal(calls.length,3);
  const restart=new Learning(model,knowledge);
  await run(restart);
  assert.equal(calls.length,3);
  restart.observe("g:10","动画《月光曲》是什么",false);
  go(atTime(17,30));
  await run(restart);
  assert.equal(calls.length,3);
  go(atTime(14,20,23));
  await run(restart);
  assert.equal(calls.length,6);
  assert.equal(restart.status().used,1);
  go(atTime(17,29,23,59));
  await run(restart);
  assert.equal(restart.status().used,2);
  go(atTime(17,30,24));
  await run(restart);
  assert.equal(restart.status().used,0);
  assert.equal(calls.length,7);
});

test("日记在 17:00 整理，提前下线后仍按原日期与原计数补写，关掉的群不写",async t=>{
  const f=await fake(t);
  const {db,now}=f.bot;
  const go=(time:number)=>f.advance(time-now());
  const scope="g:10";
  db.activity(scope,"2026-12-22","direct",2,true);
  go(atTime(16,59,22,59));
  f.bot.tick(true);
  assert.equal(f.requests.length,0);
  go(atTime(9,35,23));
  db.activity(scope,"2026-12-23","watch",0,false);
  f.bot.tick(true);
  await f.idle();
  assert.deepEqual(f.requests[0].context.interactionCounts,{direct:1,pokes:2,images:1});
  assert.ok(db.journal(scope,"2026-12-22"));
  assert.equal(db.dreamFor(f.c.bot,scope,"2026-12-22"),"梦到了云。");
  assert.equal(db.dreamFor("9001",scope,"2026-12-22"),undefined);
  assert.equal(db.journal(scope,"2026-12-23"),undefined);
  go(atTime(17,0,23));
  f.bot.tick(false);
  f.bot.tick(true);
  f.bot.tick(true);
  await f.idle();
  assert.deepEqual(f.requests[1].context.interactionCounts,{watch:1,pokes:0,images:0});
  assert.ok(db.journal(scope,"2026-12-23"));
  go(atTime(17,30,23));
  db.activity("g:20","2026-12-23","direct",0,false);
  f.bot.tick(true);
  go(atTime(9,0,24));
  f.bot.c.diary=false;
  f.bot.tick(true);
  await f.idle();
  assert.equal(f.requests.length,2);
  assert.equal(f.sent.length,0);
});

test("跨日统计在数据库关闭与重新打开后仍可补写一次",t=>{
  const dir=temp(t),scope="g:10";
  const first=new Store(dir,true);
  try {
    first.activity(scope,"2026-12-22","direct",0,false);
    first.activity(scope,"2026-12-23","watch",0,false);
  } finally { first.close(); }
  const second=new Store(dir,true);
  try {
    assert.equal(second.dueDiary(scope,"2026-12-23",false)?.date,"2026-12-22");
    second.set("tried:"+scope,"2026-12-22");
    assert.equal(second.dueDiary(scope,"2026-12-23",false),undefined);
    assert.equal(second.dueDiary(scope,"2026-12-23",true)?.date,"2026-12-23");
  } finally { second.close(); }
});

test("主动联系主人遵守时段，在途回复跨过 17:30 不再发送，正常对话不受限",async t=>{
  const f=await fake(t,{outreach:true});
  const {db,now}=f.bot;
  const go=(time:number)=>f.advance(time-now());
  db.set("ownerActive",atTime(8,0,21));
  db.note("p:7777","7777","喜欢音乐",atTime(8,0,21));
  go(atTime(8,59,22,59));
  f.bot.tick(true);
  assert.equal(db.get("outreach"),"");
  go(atTime(17,29,22,59));
  f.sim.wait=120;
  f.bot.tick(true);
  await until(()=>f.requests.length===1);
  go(atTime(17,30));
  await f.idle();
  assert.equal(f.sent.length,0);
  f.sim.wait=0;
  f.push(group([at,say("帮我看一下")]));
  await f.idle();
  assert.equal(f.sent.length,1);
  go(atTime(9,0,23));
  f.bot.tick(true);
  await f.idle();
  assert.equal(f.sent[1].params.user_id,7777);
  f.bot.tick(true);
  await f.idle();
  assert.equal(f.sent.length,2);
});
