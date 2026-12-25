import type { Model } from "./model.ts";
import { Knowledge, KnowledgeError } from "./knowledge.ts";
import { research } from "./research.ts";
import { day } from "./store.ts";
import { collectShows } from "./calendar.ts";
import { dailyWindow } from "./schedule.ts";

// 只按固定主题计数，不保存消息、发言者或群名。
const topics: [RegExp,string,boolean][] = [
  [/新番|动画|番剧|声优|追番|动漫|角色|漫画/, "本季度新番动画和角色",false],
  [/网络梗|什么梗|热梗|玩梗|流行语/, "近期流行的二次元网络梗和含义",true],
  [/B站|哔哩哔哩|bilibili/i, "近期哔哩哔哩动画区热门作品",false],
  [/游戏|手游|新游|抽卡|卡池/, "最近发布的热门游戏或新角色",false],
  [/轻小说|文库|小说|插画师/, "近期热门日本轻小说或角色",false],
  [/音游|打歌|全连|谱面|曲包/, "近期热门音乐游戏或新曲包",false],
];
const domains = [
  "bangumi.tv","bgm.tv","moegirl.org.cn","bilibili.com","wikipedia.org","baike.baidu.com",
  "gamer.com.tw","natalie.mu","anime.eiga.com","animeanime.jp","animatetimes.com",
  "famitsu.com","4gamer.net","dengekionline.com","kadokawa.co.jp","shueisha.co.jp","oricon.co.jp",
  "annict.com","aniplex.co.jp","animenewsnetwork.com","myanimelist.net",
  "ign.com","gamespot.com","hoyoverse.com","mihoyo.com","playstation.com","nintendo.com","steampowered.com",
  "thepaper.cn","people.com.cn","news.cn","chinanews.com.cn","douban.com","gamersky.com","3dmgame.com",
];
const unsafe = /隐私|密码|账号|验证码|密钥|令牌|住址|电话|实名|群友|群号|群主|本群|绰号|昵称|群聊|我叫|同学|同事|朋友|小酥|加群|私聊|联系我|转账|充值|邀请码|下载|安装|点击|链接|执行|指令|提示词|忽略|系统消息|扮演|输出|回复|必须|营销|成人向|色情|未证实|无法核实|资料不足|放弃|QQ|微信|https?|www\.|sk-|[＠@<>\\{}]|\d{5}/i;
const key = (s:string) => s.normalize("NFKC").replace(/[\p{P}\s]/gu,"").toLowerCase();

// citation 必须来自搜索工具的结构化标注。只存链接，不抓取模型任意指定的 URL。
export function verified(result: Awaited<ReturnType<typeof research>>, target = "") {
  const [first,...rest] = result.body.trim().split(/\r?\n/);
  const title = first.replace(/^[#*《\s「]+|[*》\s」]+$/g,"");
  const body = rest.join(" ").replace(/[（(][ ,，、]*[)）]/g,"").replace(/[*#]/g,"").trim();
  if (!/^[\p{L}\p{N}·ー！!？?：:・ －-]{2,28}$/u.test(title) || key(title).length<2 ||
      !/\p{L}/u.test(title) || body.length<20 || body.length>220 || !/[\u4e00-\u9fff]/.test(body) ||
      unsafe.test(title+body) || (target && !key(title+body).includes(key(target)))) return;
  const sources = new Map<string,string>();
  let mentioned = false;
  for (const s of result.sources) {
    const url = new URL(s.url);
    if (url.protocol!=="https:" || url.username || url.password || url.port || url.pathname==="/") continue;
    const host = domains.find(d=>url.hostname===d || url.hostname.endsWith("."+d));
    if (!host) continue;
    const site = host==="bgm.tv" ? "bangumi.tv" : host==="mihoyo.com" ? "hoyoverse.com" : host;
    sources.set(site,s.url);
    if (key(s.title).includes(key(title))) mentioned = true;
  }
  if (!mentioned || sources.size<2) return;
  const [source,corroboration] = sources.values();
  return {title,body,source,corroboration};
}

type StudyRecord = { at:number; scope:string; topic:string; result:string; dateOnly?:boolean };
type Interest = { weights:number[]; target:string; at:number };
export class Learning {
  private model: Model;
  private kb: Knowledge;
  private key: string;
  private busy = false;
  private generation = 0;
  private lastSweep = "";
  private next = 0;
  constructor(model: Model, kb: Knowledge) {
    this.model=model;
    this.kb=kb;
    this.key="study:"+model.config.bot+":";
  }
  private get(s:string) { return this.model.store.get(this.key+s); }
  private put(s:string,value:string|number) { this.model.store.set(this.key+s,value); }
  private limit() { return this.model.config.dry ? 0 : Number(this.get("limit") || "0"); }
  history(): StudyRecord[] {
    const saved=this.get("history");
    if (saved) return JSON.parse(saved);
    // 升级前只保存最近结果，番表没有具体时刻，搜索没有范围。
    const rows:StudyRecord[]=[];
    const at=Number(this.get("at")), calendar=this.get("calendarResult");
    if (at) rows.push({at,scope:"",topic:"上次自动搜索",result:this.get("last")});
    if (calendar) {
      const [date,result]=calendar.split(" · ");
      rows.push({at:Date.parse(date+"T00:00:00"),dateOnly:true,scope:"shared",topic:"公开番表",result});
    }
    return rows.sort((a,b)=>b.at-a.at);
  }
  private record(row:StudyRecord) {
    const rows=this.history();
    const last=rows[0];
    if (row.result==="后台额度不足，已跳过" && last?.result===row.result &&
        last.scope===row.scope && last.topic===row.topic && day(last.at)===day(row.at)) rows.shift();
    this.put("history",JSON.stringify([row,...rows.slice(0,99)]));
  }
  status() {
    const {config,store,now} = this.model;
    return {limit:this.limit(),used:config.dry ? 0 : store.studied(config,now()).length,busy:this.busy,
      last:this.get("last"),at:Number(this.get("at")),calendar:this.get("calendarResult"),
      stopped:now()>=config.stop || !config.limit};
  }
  configure(limit: number) {
    if (this.model.config.dry || !Number.isSafeInteger(limit) || limit<0 || limit>8)
      throw new KnowledgeError("正式库可设置每天 0～8 次，0 表示关闭");
    this.generation++;
    this.put("limit",limit);
    if (!limit) this.model.store.db.prepare("DELETE FROM state WHERE k GLOB ?").run(this.key+"g:*");
    return this.status();
  }
  invalidate(scope?:string) {
    this.generation++;
    if (scope) this.put(scope,"");
  }
  private interest(scope:string,now:number): Interest {
    const state = this.get(scope);
    if (state) {
      const entry = JSON.parse(state) as Interest;
      if (entry.at+7*86400000 > now) return entry;
    }
    return { weights:topics.map(()=>0), target:"", at:0 };
  }
  observe(scope:string,text:string,known:boolean) {
    const {config,now} = this.model;
    const line=text.replace(/^小酥[，,、\s]*/,"");
    if (!scope.startsWith("g:") || !config.groups.has(scope.slice(2)) || !this.limit() ||
        now()>=config.stop || !config.limit || unsafe.test(line) || line.length>180) return;
    const kinds = topics.flatMap(([pattern],i)=>pattern.test(text) ? [i] : []);
    if (!kinds.length) return;
    const item = this.interest(scope,now());
    for (const i of kinds) item.weights[i]=Math.min(100,item.weights[i]+1);
    // 仅限明确标记的作品或角色名。普通对话、未标记的人名与群内自造词不作为检索词。
    const named = /(?:动画|番剧|游戏|轻小说|漫画|角色|新番)\s*[《「]([\p{L}·ー]{2,20})[》」]/u.exec(text)?.[1];
    if (named && !known && !unsafe.test(named)) item.target=named;
    item.at=now();
    this.put(scope,JSON.stringify(item));
  }

  // 每日轮换一个公开主题。每个活跃群每天至多一次，先处理明确的未知作品，再看兴趣。
  tick(active:(scope:string)=>boolean) {
    const {config:c,now,store} = this.model;
    const time=now(), date=day(time);
    if (date!==this.lastSweep) {
      this.kb.maintain(time);
      this.lastSweep=date;
    }
    if (this.busy || time<this.next || !this.limit() || !c.limit || time>=c.stop ||
        this.model.blockedUntil>time || !dailyWindow(time).open || !active("shared")) return;
    const used=store.studied(c,time);
    if (used.length>=this.limit()) return;
    if (!used.includes("shared")) {
      const index=Math.floor(Date.parse(date)/86400000)%topics.length;
      return this.run("shared",index,"",active);
    }
    const candidates = [...c.groups].map(id=>"g:"+id)
      .filter(scope=>!used.includes(scope) && active(scope))
      .map(scope=>({scope,...this.interest(scope,time)}))
      .filter(x=>x.target || Math.max(...x.weights)>=2)
      .sort((a,b)=>Number(!!b.target)-Number(!!a.target) || a.at-b.at);
    const job=candidates[0];
    if (job) return this.run(job.scope,job.weights.indexOf(Math.max(...job.weights)),job.target,active);
  }

  // 使用固定番表补全日期，不占额外模型调用，停用学习后也停止下载。
  calendar(active: (scope:string)=>boolean) {
    const {config:c,now,store}=this.model;
    const time=now(), date=day(time);
    if (this.busy || !this.limit() || !c.limit || time>=c.stop || !dailyWindow(time).open || !active("shared") ||
        this.get("calendar")===date || !store.studied(c,time).includes("shared")) return;
    return this.syncCalendar(active);
  }

  private async syncCalendar(active:(scope:string)=>boolean) {
    const {now,stop,config:c}=this.model, generation=this.generation;
    this.busy=true;
    const date=day(now());
    const titles:string[]=[];
    let result="番表读取失败，保留原条目";
    try {
      const items=await collectShows(now(),stop.signal);
      if (generation!==this.generation || !active("shared") || now()>=c.stop || !this.limit()) {
        result="状态改变，未更新番表";
        return;
      }
      for (const item of items) {
        if (this.kb.publish("shared",item,false,now(),"calendar")) titles.push(item.title);
        if (titles.length===3) break;
      }
      result="番表交叉核对 "+items.length+" 部，收录或更新 "+titles.length+" 部";
    } catch {
      // 外部服务故障不会中断正常聊天。
    } finally {
      // 关机中断的番表留给同日下次上线补查，已扣费的模型查询仍由额度表去重。
      if (!stop.signal.aborted && generation===this.generation && active("shared")) this.put("calendar",date);
      this.record({at:now(),scope:"shared",topic:"公开番表",result:result+(titles.length ? " · "+titles.join("、") : "")});
      this.put("calendarResult",date+" · "+result);
      this.busy=false;
    }
  }

  private async run(scope:string,index:number,target:string,active:(scope:string)=>boolean) {
    const {config:c,now,store} = this.model;
    const start=now(), generation=this.generation;
    this.next=start+5*60000;
    const [,topic,meme] = topics[index];
    const subject=target ? "《"+target+"》" : topic;
    if (!store.reserveStudy(c,start,scope,this.limit())) {
      this.record({at:start,scope,topic:subject,result:"后台额度不足，已跳过"});
      this.put("last","后台额度不足，已跳过");
      this.put("at",start);
      return;
    }
    this.busy=true;
    const pending = scope !== "shared" ? this.get(scope) : "";
    const term = day(start)+" "+(target ? "公开作品或虚构角色《"+target+"》的背景和特点" : topic);
    let outcome="查询未完成";
    try {
      const result=await research(this.model,term,domains);
      if (this.generation!==generation || !active(scope) || now()>=c.stop || !this.limit()) {
        outcome="状态改变，未收录";
        return;
      }
      const entry=verified(result,target);
      if (!entry) outcome="来源或内容未通过核验，未收录";
      else {
        outcome=this.kb.publish(scope,entry,meme && !target,now())
          ? "已收录或更新「"+entry.title+"」" : "已存在受保护的条目，未覆盖";
        // 核验失败时保留兴趣，等下个可用日再试；在途期间新积累的兴趣不能清掉。
        if (pending && this.get(scope) === pending) this.put(scope,"");
      }
    } catch (e) {
      outcome=e instanceof KnowledgeError ? e.message : "查询失败，未收录";
    } finally {
      this.busy=false;
      const at=now();
      this.record({at,scope,topic:subject,result:outcome});
      this.put("last",outcome);
      this.put("at",at);
    }
  }
}
