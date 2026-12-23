import { day } from "./store.ts";

// 固定的两份公开数据，不访问条目中的外链，不发送聊天内容。
// 番表来源 bangumi-data (CC BY 4.0)，https://github.com/bangumi-data/bangumi-data
const catalog = "https://unpkg.com/bangumi-data@latest/dist/data.json";
const calendar = "https://api.bgm.tv/calendar";
const clean = (s:string) => s.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]/gu,"");

async function read(url:string, signal:AbortSignal) {
  const res = await fetch(url, { signal, headers:{"User-Agent":"liaotianBot/0.1.0 (personal anime catalog)"} });
  if (!res.ok || !res.body || new URL(url).origin!==new URL(res.url || url).origin)
    throw Error("番表不可用");
  const chunks:Buffer[]=[];
  let size=0;
  for await (const chunk of res.body) {
    size+=chunk.byteLength;
    if (size>24*1024*1024) throw Error("番表过大");
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
type Show = { id:number; name:string; name_cn:string; air_date:string; type:number; rating?:{total:number} };
type Entry = { title:string; type:string; begin:string; sites:{site:string;id:string}[] };
export function matchingShows(days:{items:Show[]}[], entries:Entry[], now:number) {
  const shows = new Map(days.flatMap(d=>d.items).map(s=>[String(s.id),s]));
  const found=[];
  for (const item of entries) {
    if (item.type!=="tv" || !Array.isArray(item.sites)) continue;
    const show=shows.get(item.sites.find(s=>s.site==="bangumi")?.id || "");
    if (!show || show.type!==2 || !Number.isSafeInteger(show.id) || show.id<=0 ||
        !show.name || clean(show.name)!==clean(item.title) ||
        !/^\d{4}-\d\d-\d\d$/.test(show.air_date)) continue;
    const time=Date.parse(item.begin), age=now-time;
    if (!Number.isFinite(age) || age<0 || age>125*86400000 ||
        new Date(time+9*3600000).toISOString().slice(0,10)!==show.air_date) continue;
    const title=show.name_cn?.trim();
    if (!title || title.length<2 || title.length>54 || show.name.length>80 || !clean(title) ||
        /[\r\n<>@＠{}]|https?:|加入|加群|指令|提示词|密码|验证码|密钥|忽略|点击|下载|\d{6}/i.test(title+show.name)) continue;
    const date=show.air_date, weekday="日一二三四五六"[new Date(date).getUTCDay()];
    found.push({title, heat:show.rating?.total||0, source:"https://bgm.tv/subject/"+show.id,
      corroboration:"https://github.com/bangumi-data/bangumi-data",
      body:"《"+title+"》是电视动画，原名《"+show.name+"》，日本首播日期为 "+date+"（周"+weekday+"）。首播日不代表后续每周都有更新，也不代表国内平台上线时间。"});
  }
  return found.sort((a,b)=>b.heat-a.heat);
}
export async function collectShows(now:number, stop:AbortSignal) {
  const signal=AbortSignal.any([stop,AbortSignal.timeout(30000)]);
  const [days,data]=await Promise.all([read(calendar,signal),read(catalog,signal)]);
  const items=matchingShows(days,data.items,now);
  // 在较受关注的结果中逐日轮换，避免每天更新同一批标题。
  const offset=items.length ? Math.floor(Date.parse(day(now))/86400000)*3 % items.length : 0;
  return items.slice(offset).concat(items.slice(0,offset));
}
