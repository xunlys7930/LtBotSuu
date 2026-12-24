import { editMemory, memories, timeline, vital } from "./life.js";
import { openTrial } from "./simulate.js";
const number = n => Number(n ?? 0).toLocaleString("zh-CN");
const clock = at => new Date(at).toLocaleTimeString("zh-CN",{hour12:false});
const shortDate = at => new Date(at).toLocaleString("zh-CN",{
  month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false,
});
const kinds = {direct:"直接对话",image:"手绘生图",curate:"挑选表情包",watch:"主动看群",diary:"日记",owner:"主动私聊",tool:"工具续答",study:"自动学习",research:"联网查询"};
const emotions = ["开心","兴奋","委屈","害羞","生气","好奇","得意","失落"];
const metric = (label,value,color="rose") =>
  `<span class="cpMeter ${color}"><span>${label}</span><progress aria-label="${label}" value="${value??0}" max="100" ${value==null?'aria-valuetext="暂无记录"':""}></progress><b>${value??"—"}</b></span>`;

export function profileHTML({person:p, roster:members, observing}, h) {
  const summary=[p.familiarity || (p.seen?"群里见过":""),p.count+" 次互动",p.days && "聊过 "+p.days+" 天",p.last && "最近 "+shortDate(p.last)].filter(Boolean);
  const a=p.scores;
  const perks=p.perks;
  const nameHint=perks?.preferred ? "沿用本人指定的称呼。" :
    perks?.optedOut ? "本人已停用爱称。" :
    perks?.nickname ? "闲聊时偶尔叫「"+h(perks.nickname)+"」。" : "平时按名片或昵称称呼。";
  const states=emotions.filter(k=>p.emotions?.[k]>0);
  const changes=[...(p.changes??[]),...(p.earlierChanges??[])].map(({at,reason,emotion,delta})=>{
    const cause={得意:"被夸奖",围观:"听到趣事",骚扰:"受到骚扰",辱骂:"受到辱骂",感谢:"收到感谢",不适:"感到不适"}[reason]??reason;
    const effect=delta?"好感 "+(delta>0?"+":"")+delta:"好感不变";
    return `<li><time>${shortDate(at)}</time>　${h(cause)}${emotion && emotion!==cause?" → "+h(emotion):""}　${h(effect)}</li>`;
  });
  return `
    <div class="cpBond">${p.stage?`<strong>${h(p.stage)}</strong>`:""}<small>${h(summary.join(" · "))}</small></div>
    <div class="cpScores">${metric("好感",a?.affection)+metric("信任",a?.trust,"mint")+metric("亲密",a?.closeness,"peach")+metric("默契",a?.rapport,"lilac")}</div>
    ${a?"":`<p class="cpHint">${p.count?"已保留过去的互动记录。":""}下次有效互动后开始记录关系数值。</p>`}
    ${perks && a?`<p class="cpHint">${nameHint}${a.affection<perks.playAt?
      `好感达到 ${perks.playAt} 后，聊游戏或抽卡时可能邀请你猜结果。`:
      a.affection<perks.greetAt?`可以一起猜游戏结果。好感达到 ${perks.greetAt} 后，小酥也可能主动迎接你。`:
      `可以一起猜游戏结果。${observing?"在群里打招呼时，小酥每天最多主动迎接一次。":"主动迎接已暂停。"}`}</p>`:""}
    ${p.seen?`<div class="cpBlock"><h4>群聊印象</h4>
      <p>${h(p.traits.join(" · ") || "还在慢慢了解")}　<small>最近发言 ${shortDate(p.seen)}</small></p>
      ${p.peers.map(peer=>{
        const m=members.find(m=>m.id===peer.id);
        return m?`<button class="cpPeer" data-member="${h(m.id)}">和 ${h(m.name || m.id)} ${h(peer.kind)}</button>`:"";
      }).join("")}</div>`:""}
    <div class="cpBlock"><h4>对这位朋友的情绪</h4>
      <p>${h(p.feeling || (states.length ? states.join("、") : a?"心情平静":"还没有情绪记录"))}</p>
      <div class="cpEmotions">${emotions.map(k=>`<span class="${states.includes(k)?"warm":""}">${k} <b>${a?(p.emotions[k]??0):"—"}</b></span>`).join("")}</div>
      ${changes.length?`<p class="cpHint">最近变化</p><ul>${changes.slice(0,3).join("")}</ul>${changes.length>3?`<details><summary>更早的变化 · ${changes.length-3} 条</summary><ul>${changes.slice(3).join("")}</ul></details>`:""}`:""}
    </div>
    ${memories(p,h)}`;
}

export function mount(root,{api,html:h,icon,friendly,fields,session,dry,goto,toast}) {
  const $ = sel => root.querySelector(sel);
  const alias = fields.ALIASES.split(/[,，]/)[0] || "小酥";
  const {scope}=session;
  const label = (id,name) => [name, id===fields.OWNER_QQ?"主人":"", id].filter(Boolean).join(" · ");
  let date="", serial=0, disposed=false, loading=false, portrait="";
  const option = (id,text) => `<option value="${h(id)}">${h(text)}</option>`;
  root.innerHTML=`
    <div class="cpTop"><h2>${h(alias)}动态</h2>${dry?'<span class="cpTag">预览数据</span>':""}
      <small id="cpTime"></small>
      <button id="cpSim" class="primary">${icon("chat")}模拟聊天</button>
      <button id="cpRefresh" aria-label="刷新动态">${icon("refresh")}刷新</button>
    </div>
    <p role="alert" id="cpError"></p>
    <div id="cpBody" hidden>
      <section class="cpLife" aria-label="虚拟日常">
        <img id="cpArt" src="/cat.svg" alt="">
        <div id="cpNow"></div>
        <div id="cpVitals"></div>
      </section>
      <div class="cpGrid">
        <section class="sheet cpPeople" hidden>
          <div class="cpHead"><h3>${icon("companion")}关系与记忆</h3></div>
          <div id="cpProfile"></div>
        </section>
        <section class="sheet" id="cpToday">
          <div class="cpHead"><h3>${icon("time")}今天的小事</h3><small id="cpDay"></small></div>
          <ol id="cpEvents" aria-label="今日生活记录"></ol>
        </section>
        <div class="cpSide">
          <section class="sheet" id="cpJournal">
            <div class="cpHead"><h3>${icon("knowledge")}日记与梦境</h3>
              <select id="cpDate" aria-label="日记日期"></select></div>
            <div id="cpPages"></div>
          </section>
          <section class="sheet">
            <div class="cpHead"><h3>${icon("bolt")}今日用量</h3><small>全部会话</small></div>
            <div id="cpUsage"></div>
          </section>
        </div>
      </div>
      <section id="cpRoster" class="sheet" hidden>
        <div class="cpHead">
          <h3>群友关系总览 <small id="cpCount"></small></h3>
          <button data-go="members">群友档案</button>
          <input id="cpSearch" type="search" placeholder="搜索昵称或 QQ 号" aria-label="搜索昵称或 QQ 号">
          <select id="cpSort" aria-label="群友排序">
            <option value="active">最近活跃</option><option value="last">最近互动</option>
            <option value="affection">好感从高到低</option><option value="count">互动次数</option>
          </select>
        </div>
        <div class="cpList">
          <div class="cpRow cpLabels"><span>群友</span><span>好感</span><span>关系</span><span>群聊印象</span><span>互动次数</span><span>最近互动</span></div>
          <div id="cpRows"></div>
        </div>
        <p class="cpHint" id="cpWatch"></p>
      </section>
    </div>`;
  let current;
  const controls={api,h,icon,friendly,toast,refresh:()=>{if (!disposed && scope) void refresh();}};
  $("#cpSim").onclick=()=>openTrial(controls,alias);
  if (!scope) {
    $("#cpRefresh").hidden=true;
    $("#cpError").textContent="启用一个群聊或添加私聊白名单后，就能在这里查看动态。";
    return;
  }
  function set(id,markup) {
    const element=$(id);
    if (element._markup===markup) return;
    const expanded=element.querySelector("details")?.open;
    element.innerHTML=markup;
    element._markup=markup;
    if (expanded && element.querySelector("details")) element.querySelector("details").open=true;
  }
  async function illustration(activity,mood) {
    const next=/午休|休息|放空/.test(activity) ? "小酥抱枕睡觉" : mood < -1 ? "小酥鼓脸生气" :
      mood>1 || activity==="挑下午茶" ? "小酥星星眼超期待" : "小酥挥手打招呼";
    if (next===portrait) return;
    portrait=next;
    try {
      const {url}=await api("messages",{action:"art",scope,label:next});
      if (!disposed && portrait===next) $("#cpArt").src=url;
    } catch {
      if (!disposed && portrait===next) $("#cpArt").src="/cat.svg";
    }
  }
  function showLife({life:s,mood}) {
    void illustration(s.activity,mood);
    const moodText=mood>2?"很开心":mood>0?"愉快":mood===0?"平静":mood>=-2?"低落":"闷闷不乐";
    set("#cpNow",`
      <div class="cpCurrent"><strong>${h(s.activity)}</strong><span class="cpTag">${scope.startsWith("g:")?"群":"私聊"}心情 · ${moodText} ${mood>0?"+":""}${mood}</span></div>
      <p>${s.fullness>=90?"已经吃饱啦":(s.fullness<40?"有点饿，想吃":"想吃")+h(s.wish)}${s.interest?"，最近在聊"+h(s.interest):""}</p>
      <div class="cpGoal ${s.goalMet?"done":""}">${icon(s.goalMet?"check":"smile")}${s.goalMet?"已达成":"今日目标"}　${h(s.goal)}</div>`);
    set("#cpVitals",[["energy","精力","mint"],["fullness","饱腹感","peach"],["boredom","无聊度","lilac"]]
      .map(([key,name,color])=>`<button data-vital="${key}" aria-label="查看${name}说明，当前 ${s[key]}">${metric(name,s[key],color)}${icon("arrow")}</button>`).join(""));
    $("#cpDay").textContent=[s.festival,s.feeling].filter(Boolean).join(" · ");
    set("#cpEvents",timeline(current,h));
  }
  let members=[];
  function list() {
    const q=$("#cpSearch").value.trim().toLowerCase(), key=$("#cpSort").value;
    const rows=members.filter(m=>[label(m.id,m.name),m.display].join(" ").toLowerCase().includes(q));
    if (key!=="active") rows.sort((a,b)=>(b[key]??-1)-(a[key]??-1));
    $("#cpCount").textContent=(q?rows.length+" / ":"")+members.length+" 人";
    set("#cpRows",rows.map(m=>{
      const name=label(m.id,m.name);
      return `<button class="cpRow" data-member="${h(m.id)}">
        <span title="${h(name)}"><strong>${h(m.name || (m.id===fields.OWNER_QQ?"主人":m.id))}</strong>
          ${m.name || m.id===fields.OWNER_QQ?`<small>${m.name && m.id===fields.OWNER_QQ?"主人 · ":""}${h(m.id)}</small>`:""}</span>
        <b>${m.affection??"—"}</b><span>${h(m.stage || (m.count?"聊过":"群里见过"))}</span>
        <span>${h(m.traits?.join(" · ") || "—")}</span><span>${number(m.count)}</span>
        <span>${m.last?shortDate(m.last):"—"}${m.seen>m.last?`<small>发言 ${shortDate(m.seen)}</small>`:""}</span>
      </button>`;
    }).join("") || `<p class="cpHint">${q?"没有匹配的群友":"还没认识这个群的朋友。"}</p>`);
  }
  function profile(d) {
    const group=scope.startsWith("g:");
    $(".cpPeople").hidden=group;
    $("#cpRoster").hidden=!group;
    if (group) {
      members=d.roster;
      list();
      $("#cpWatch").textContent=d.observing ? "观察中 · 公开发言累计 3 次后就能被认识，每分钟最多计一次。旁观不加好感。" :
        "群聊观察已暂停。已有记录仍可查看，直接互动单独记录。";
    } else if (d.person) set("#cpProfile",profileHTML(d,h));
  }
  function pages(d) {
    $("#cpJournal").hidden=!scope.startsWith("g:");
    set("#cpDate",d.dates.map(x=>option(x,x)).join(""));
    $("#cpDate").hidden=!d.dates.length;
    $("#cpDate").value=d.date || "";
    set("#cpPages",d.journal?`<p>${h(d.journal.entry)}</p>
      ${d.journal.dream?`<p class="cpDream">${icon("moon")}梦境　${h(d.journal.dream)}</p>`:""}`:
      `<p class="cpHint">${d.diary?"还没有日记。有互动的日子，小酥会在 17:00 后尝试整理，提前下线可在之后补写。":"本群尚未开启日记，可在群聊管理中开启。"}</p>`);
  }
  function usage(d) {
    const u=d.usage;
    const effort={low:"低",medium:"中",high:"高",none:"关闭"}[fields.REASONING_EFFORT] || "默认";
    set("#cpUsage",`<div class="cpModel">${h(fields.OPENAI_MODEL)} · 推理${effort} · 输出上限 ${number(fields.MAX_OUTPUT_TOKENS)}</div>
      <div class="cpPair">已用请求 <b>${number(d.requests)} / ${number(d.limit)}</b></div>
      <div class="cpPair">累计 Token <b>${u.reports?number(u.total):"—"}</b></div>
      <div class="cpTokenRows">
        <p>输入 <b>${u.reports?number(u.input):"—"}</b><small>含缓存 ${u.reports?number(u.cached):"—"}</small></p>
        <p>输出 <b>${u.reports?number(u.output):"—"}</b><small>含推理 ${u.reports?number(u.reasoning):"—"}</small></p></div>
        ${u.reports?`<details><summary>按用途查看 · ${number(u.reports)} 次用量回报</summary>
          ${d.byKind.map(k=>`<div class="cpPair">${h(kinds[k.kind]||k.kind)} · ${number(k.reports)} 次<b>${number(k.tokens)} Token</b></div>`).join("")}</details>`
        :'<p class="cpHint">今日还没有 Token 回报，仅统计启用用量记录后的请求。</p>'}`);
  }
  async function refresh(changed=false) {
    const seq=++serial;
    loading=true;
    $("#cpRefresh").disabled=true;
    if (changed) $("#cpBody").hidden=true;
    $("#cpError").textContent="";
    try {
      const d=await api("companion",{scope,date});
      if (disposed || seq!==serial) return;
      current=d;
      showLife(d);
      profile(d);
      pages(d);
      usage(d);
      $("#cpTime").textContent=clock(d.now)+" 更新";
      $("#cpBody").hidden=false;
    } catch(e) {
      if (disposed || seq!==serial) return;
      $("#cpBody").hidden=true;
      $("#cpError").textContent=friendly(e);
    } finally {
      if (!disposed && seq===serial) {
        loading=false;
        $("#cpRefresh").disabled=false;
      }
    }
  }
  $("#cpVitals").onclick=e=>{
    const key=e.target.closest("[data-vital]")?.dataset.vital;
    if (key && current) vital(current,key,h,icon);
  };
  $("#cpProfile").onclick=e=>{
    const token=e.target.closest("[data-entry]")?.dataset.entry;
    if (token) editMemory(current,token,controls);
  };
  $("#cpSearch").oninput=list;
  $("#cpSort").onchange=list;
  $("#cpEvents").onclick=$("#cpRows").onclick=e=>{
    const user=e.target.closest("[data-member]")?.dataset.member;
    if (user) goto("members",{scope,user});
  };
  $("#cpDate").onchange=e=>{date=e.target.value;refresh();};
  $("#cpRefresh").onclick=()=>refresh();
  const timer=setInterval(()=>{
    if (!loading && !document.hidden && !document.querySelector("dialog[open]") && !(CSS.supports("selector(:open)") && root.querySelector("select:open"))) refresh();
  },15000);
  refresh();
  return ()=>{disposed=true;clearInterval(timer);};
}
