import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { at, fake, group, say } from "./fake.ts";

const base="https://gchat.qpic.cn/";
const pic=(id:string)=>({type:"image",data:{url:base+id}});
const images=(req:any)=>req.data.input[0].content.filter((x:any)=>x.type==="input_image").map((x:any)=>x.image_url);
async function photos(t:TestContext) {
  const make=async(background:string)=>new Uint8Array(await sharp({create:{width:100,height:60,channels:3,background}}).png().toBuffer());
  const colors=new Map([["red",await make("red")],["blue",await make("blue")],["green",await make("green")]]);
  const loaded:string[]=[];
  const real=fetch;
  t.mock.method(globalThis,"fetch",async(input:string,init:RequestInit)=>{
    if (!input.startsWith(base)) return real(input,init);
    const id=input.slice(base.length);loaded.push(id);
    return colors.has(id) ? new Response(colors.get(id)) : new Response(null,{status:404});
  });
  return loaded;
}

test("同一人一条多图和连发两图都保持顺序，只解更正图时第一张不会被读取",async t=>{
  const loaded=await photos(t);
  const f=await fake(t,{vision:true});
  f.push(group([at,pic("red"),pic("blue"),say("这两张颜色分别是什么")]));
  await f.idle();
  const pair=images(f.requests[0]);
  assert.equal(pair.length,2);assert.notEqual(pair[0],pair[1]);
  assert.deepEqual(f.requests[0].context.imageOrder,{total:2,attached:[1,2]});
  f.advance(3000);
  f.push(group([at,pic("blue")]));f.push(group([pic("red"),say("按顺序来")]));
  await f.idle();
  assert.deepEqual(images(f.requests[1]),[pair[1],pair[0]]);
  f.advance(3000);loaded.length=0;
  f.push(group([at,pic("red"),pic("blue"),pic("green"),say("第一张发错了，只看第二张")]));
  await f.idle();
  assert.deepEqual(loaded,["blue"]);
  assert.deepEqual(images(f.requests[2]),[pair[1]]);
  assert.deepEqual(f.requests[2].context.imageOrder,{total:3,attached:[2]});
});

test("两张上限，读图失败或地址不允许时保留缺失图号，停用视觉完全不发图",async t=>{
  const loaded=await photos(t);
  const f=await fake(t,{vision:true});
  f.push(group([at,pic("red"),pic("missing"),pic("green"),say("按顺序读")]));
  await f.idle();
  assert.deepEqual(loaded,["missing","green"]);
  assert.deepEqual(f.requests[0].context.imageOrder,{total:3,attached:[3]});
  assert.equal(images(f.requests[0]).length,1);
  f.advance(3000);
  f.push(group([at,{type:"image",data:{url:"https://example.invalid/image"}},pic("red"),say("看看两张")]));
  await f.idle();
  assert.deepEqual(f.requests[1].context.imageOrder,{total:2,attached:[2]});
  assert.equal(images(f.requests[1]).length,1);
  f.bot.update({...f.c,vision:false});f.advance(3000);loaded.length=0;
  f.push(group([at,pic("red"),pic("blue"),say("看看两张")]));
  await f.idle();
  assert.equal(images(f.requests[2]).length,0);
  assert.deepEqual(loaded,[]);
});

test("不同人同时发图不混在一次请求里",async t=>{
  await photos(t);
  const f=await fake(t);
  f.push(group([at,pic("red"),say("看看这张花的照片")],10,1111));
  f.push(group([at,pic("blue"),say("我也拍了这朵花")],10,2222));
  await f.idle();
  assert.equal(f.requests.length,2);
  assert.deepEqual(f.requests.map(x=>images(x).length),[1,1]);
  assert.notEqual(images(f.requests[0])[0],images(f.requests[1])[0]);
  for (const req of f.requests) assert.equal(req.context.imageFor,1);
});
