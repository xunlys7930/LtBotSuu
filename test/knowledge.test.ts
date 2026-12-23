import test from "node:test";
import assert from "node:assert/strict";
import { Knowledge } from "../src/knowledge.ts";
import { Store } from "../src/store.ts";
import { research } from "../src/research.ts";
import { fake, group, at, say, temp } from "./fake.ts";

test("本机语义、别名和无关闲聊，命中只为当前聊天补充少量参考", async t => {
  const f = await fake(t);
  const kb = f.bot.knowledge, now = f.bot.now();
  assert.equal(kb.list({}, now).total, 0);
  kb.change({action:"import", scope:"g:10", items:[
    {title:"借阅处",keywords:"还书台",body:"在图书馆归还借来的书籍"},
    {title:"运动场",body:"跑步和踢足球的场地"},
    {title:"放映室",body:"看电影的房间"},
    {title:"车棚",body:"存放自行车的地方"},
  ].map(row=>({...row,category:"群聊文化"}))}, f.c.groups, now);
  await kb.index();
  for (const [q,title] of [["图书馆归还借来的书籍","借阅处"],["存放自行车的地方","车棚"]]) {
    const result = await kb.lookup("g:10",q,now);
    assert.equal(result[0]?.title,title);
    assert.equal(result[0].match,"语义");
  }
  for (const q of ["今天好累","今天好累啊","吃饭了没","明天早八要起床","晚安啦"]) {
    assert.deepEqual(await kb.lookup("g:10",q,now),[],q);
  }
  const matches = await kb.lookup("g:10","还书台、运动场、放映室和车棚",now);
  assert.equal(matches.length,3);
  f.push(group([at,say("还书台在哪里")]));
  await f.idle();
  assert.equal(f.requests.length,1);
  assert.equal(f.requests[0].context.knowledge[0].title,"借阅处");
  assert.deepEqual(Object.keys(f.requests[0].context.knowledge[0]).sort(),["body","category","match","title"]);
});

test("群梗需审核，按小号、群号和预览模式隔离，编辑、停用和删除即时生效", async t => {
  t.after(() => { live.close(); dry.close(); });
  const dir = temp(t);
  const live = new Store(dir,false), dry = new Store(dir,true);
  const kb = new Knowledge(live.db,"9000"), now = Date.now(), groups = new Set(["10","20"]);
  const scope = "g:10", title = "机甲饼干";
  kb.propose(scope,title,"在本群形容饼干很硬",now);
  kb.propose(scope,title,"重复",now);
  assert.equal(kb.list({},now).pending,1);
  assert.deepEqual(kb.diarySlang(scope,now),[]);
  assert.deepEqual(await kb.lookup(scope,title,now),[]);
  const item = () => kb.list({scope},now).items[0];
  const edit = { ...item(), action:"save", expires:0, status:"enabled" };
  assert.throws(()=>kb.change(edit,groups,now),/审核/);
  kb.change({...edit,approve:true},groups,now);
  assert.deepEqual(kb.diarySlang(scope,now),[title]);
  assert.deepEqual(kb.diarySlang("g:20",now),[]);
  assert.equal((await kb.lookup(scope,title,now))[0].title,title);
  for (const s of ["g:20","p:10","shared"]) assert.deepEqual(await kb.lookup(s,title,now),[]);
  for (const other of [new Knowledge(live.db,"9001"),new Knowledge(dry.db,"9000")])
    assert.deepEqual(await other.lookup(scope,title,now),[]);
  assert.throws(()=>kb.change({...edit,approve:true},groups,now),/变更/);
  assert.throws(()=>kb.change({...item(),scope:"shared",action:"delete"},groups,now),/变更/);
  kb.change({...item(),action:"save",status:"disabled"},groups,now);
  assert.deepEqual(await kb.lookup(scope,title,now),[]);
  kb.change({...item(),action:"delete"},groups,now);
  assert.equal(kb.list({scope},now).total,0);
  assert.equal(new Knowledge(live.db,"9000").list({},now).total,0);
});

test("整批导入失败回滚，限定群范围，时效资讯自动失效", async t => {
  t.after(()=>db.close());
  const db = new Store(temp(t),true);
  const kb = new Knowledge(db.db,"9000"), now = Date.now();
  const row = {title:"海盐芝士",category:"共同回忆",body:"大家都在聊甜点"};
  const save = (scope:string,items:object[]) => kb.change({action:"import",scope,items},new Set(["10"]),now);
  assert.throws(()=>save("shared",[row]),/指定群聊/);
  assert.throws(()=>save("g:20",[row]),/启用/);
  assert.throws(()=>save("g:10",[row,{...row,title:"海盐 芝士！"}]),/第 2 条/);
  assert.equal(kb.list({scope:"g:10"},now).total,0);
  const news = {...row,category:"时效资讯",source:"https://example.com/"};
  assert.throws(()=>save("shared",[news]),/到期/);
  assert.throws(()=>save("shared",[{...news,source:"javascript:alert(1)",expires:now+1}]),/HTTPS/);
  save("shared",[{...news,expires:now+1}]);
  assert.equal((await kb.lookup("p:10",row.title,now)).length,1);
  assert.deepEqual(await kb.lookup("p:10",row.title,now+1),[]);
  assert.equal(kb.list({status:"expired"},now+1).total,1);
});

test("手动联网只提交指定话题，扣后台额度，缺少来源时不保存", async t => {
  const f = await fake(t);
  const bot = f.bot, term = "动画播出时间", count = bot.knowledge.list({},bot.now()).total;
  const requests:any[] = [];
  t.mock.method(globalThis,"fetch",async (_url:string,opts:RequestInit) => {
    requests.push(JSON.parse(String(opts.body)));
    const citation = {type:"url_citation",url:"https://example.org/news",title:"模拟来源"};
    return Response.json({status:"completed",output:[{type:"message",content:[
      {type:"output_text",text:"模拟摘要",annotations:requests.length===1?[citation]:[]}
    ]}]});
  });
  await assert.rejects(research(bot.model,"群号1234567"),/公开话题/);
  const before = bot.db.count(bot.now());
  const result = await research(bot.model,term);
  assert.equal(result.sources[0].title,"模拟来源");
  assert.equal(requests.length,1);
  assert.equal(requests[0].input,term);
  assert.equal(requests[0].tools[0].type,"web_search");
  assert.equal(bot.db.count(bot.now()),before+1);
  await assert.rejects(research(bot.model,term),/带来源/);
  assert.equal(bot.knowledge.list({},bot.now()).total,count);
});
