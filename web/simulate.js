const levels=["刚认识","有点亲近","聊得来","好朋友","很重要","特别信赖"];
const habits=["","斗嘴","追番","投喂","关心","游戏","抽卡"];
const names=["小桃","阿梨","松子","铃兰"];
const scenes=[
  {name:"一起投喂",hour:15,rows:[["给你一块蛋糕！",3,"投喂"],["我也请你喝奶茶",2]]},
  {name:"一起起哄",hour:16,rows:[["你真可爱",2],["她昨天还骂我笨蛋",3],["那说明你确实笨",1]]},
  {name:"昨天的约定",hour:14,rows:[["今天卡池开了！",3,"斗嘴","我明天要去抽卡了，希望别歪"]]},
  {name:"试试称呼",hour:11,rows:[["你平时想怎么叫我呀？",4,"关心"]]},
  {name:"聊到不同的事",hour:17,rows:[["今晚这集动画怎么看？",2,"追番"],["给你一杯热牛奶",1]]},
];

export function openTrial({api,h,icon,friendly,refresh},alias) {
  const dialog=document.querySelector("#dialog");
  const options=(array,chosen)=>array.map((text,i)=>`<option value="${i}" ${chosen===i?"selected":""}>${h(text||"无预设")}</option>`).join("");
  dialog.innerHTML=`<section class="cpTrial">
    <div class="modalHead"><h2>模拟聊天</h2><button aria-label="关闭" autofocus>${icon("close")}</button></div>
    <p class="trialIntro">用虚构群友试试${h(alias)}的反应。不会发到 QQ，也不会读写正式聊天和记忆。</p>
    <div class="trialSetup"><label>场景<select id="trialScene">${options(scenes.map(s=>s.name),0)}</select></label>
      <label>时间<select id="trialHour">${options(Array.from({length:24},(_,i)=>i+" 时"),15)}</select></label>
      <button id="trialAdd" aria-label="加一人">${icon("plus")}加一人</button></div>
    <div id="trialRows"></div>
    <section id="trialResult" aria-live="polite" aria-atomic="true"></section>
    <p role="alert"></p>
    <div class="trialActions">
      <p>预览免费。试回会把模拟发言发给模型，消耗一次额度。</p>
      <button id="trialPreview">本地预览</button><button class="primary" id="trialReply">${icon("play")}试回一句</button>
    </div>
  </section>`;
  const $=sel=>dialog.querySelector(sel);
  const panel=$(".cpTrial"),list=$("#trialRows"),hour=$("#trialHour"),scene=$("#trialScene"),add=$("#trialAdd");
  const result=$("#trialResult"),alert=$("[role=alert]"),reply=$("#trialReply"),preview=$("#trialPreview");
  let index=0,active=false;
  function append(name,[text="",level=2,habit="",past=""]=[]) {
    const id=++index;
    list.insertAdjacentHTML("beforeend",`<fieldset class="trialLine">
      <legend>群友 ${id}</legend><div>
        <label>昵称<input class="trialName" maxlength="12" value="${h(name)}" autocomplete="off"></label>
        <label>关系<select class="trialLevel">${options(levels,level)}</select></label>
        <label>习惯<select class="trialHabit">${options(habits,habits.indexOf(habit))}</select></label>
        <button aria-label="移除群友 ${id}" class="trialRemove">${icon("trash")}</button>
      </div>
      <input class="trialText" maxlength="180" value="${h(text)}" aria-label="群友 ${id} 的发言" placeholder="这一轮，想对${h(alias)}说什么？" autocomplete="off">
      <details ${past?"open":""}><summary>昨天说过的话</summary>
        <input class="trialPast" maxlength="100" aria-label="群友 ${id} 昨天的发言" placeholder="可选，例如我明天要去考试" value="${h(past)}" autocomplete="off">
      </details></fieldset>`);
  }
  function changed() {
    add.disabled=list.children.length>=4;
    for (const b of list.querySelectorAll(".trialRemove")) b.disabled=list.children.length===1;
    alert.textContent="";
    result.innerHTML="<p>点本地预览，看看哪些话会一起回。</p>";
  }
  function collect() {
    return Array.from(list.children,row=>{
      const value=key=>row.querySelector(".trial"+key).value.trim();
      return {name:value("Name"),text:value("Text"),level:Number(value("Level")),
        habit:habits[Number(value("Habit"))],yesterday:value("Past")};
    });
  }
  function show({preview:p,reply:answer,used,limit}) {
    const reasons=[
      p.nickname && "可能会叫「"+p.nickname+"」",p.occasion,p.thought && "还惦记着对方"+p.thought,
      ...(p.style??[]).map(s=>s.split("，")[0]),...(p.servings??[]).map(s=>p.joined[s.speaker-1]+"递来"+s.food+"，"+s.result.replace(/^我/,alias)),
    ].filter(Boolean);
    const joined=p.joined.length>1?"一起回 "+p.joined.join("、"):"先回 "+p.joined[0];
    const wait=p.waiting.length?" · "+p.waiting.join("、")+" 的话另开一轮":"";
    result.innerHTML=`<div class="trialSummary"><strong>${h(joined+wait)}</strong>${p.servings?.length?`<span>饱腹感 ${p.before} → ${p.after}</span>`:""}</div>
      ${reasons.length ? `<p>${h(reasons.join(" · "))}</p>`:`<p>此刻 · ${h(p.activity)}</p>`}
      ${answer!==undefined ? `<div class="trialAnswer"><b>${h(alias)}</b><p>${h(answer||"这次她没有发言。")}</p>
        <small>今日已用 ${used} / ${limit} 次</small></div>`:""}`;
  }
  async function run(paid) {
    if (active) return;
    const speakers=collect();
    if (speakers.some(s=>!s.name || !s.text)) {
      alert.textContent="给每位群友填上昵称和发言吧。";
      list.querySelector("input:not(.trialPast):placeholder-shown")?.focus();
      return;
    }
    active=true;
    alert.textContent="";
    result.textContent=paid ? alias+"正在想怎么回…":"正在看大家聊的是不是同一件事…";
    const controls=[...panel.querySelectorAll("select,input,button:not(.modalHead button)")].filter(x=>!x.disabled);
    controls.forEach(x=>x.disabled=true);
    try {
      const data=await api("simulate",{action:paid?"reply":"preview",confirm:paid,hour:Number(hour.value),speakers});
      if (panel.isConnected && dialog.open) show(data);
    } catch (e) {
      result.textContent="";
      alert.textContent=friendly(e);
    } finally {
      active=false;
      controls.forEach(x=>x.disabled=false);
      if (paid) refresh();
      if (dialog.open && panel.isConnected && paid) result.scrollIntoView({block:"nearest"});
    }
  }
  function preset() {
    const value=scenes[Number(scene.value)];
    index=0;list.replaceChildren();
    value.rows.forEach((row,i)=>append(names[i],row));
    hour.value=String(value.hour);
    changed();void run(false);
  }
  list.oninput=hour.oninput=changed;
  list.onclick=e=>{
    const remove=e.target.closest(".trialRemove");
    if (remove && !active && list.children.length>1) {remove.closest("fieldset").remove();changed();}
  };
  add.onclick=()=>{
    if (active || list.children.length>=4) return;
    const used=collect().map(s=>s.name);
    append(names.find(n=>!used.includes(n)));
    changed();
    list.lastElementChild.querySelector(".trialText").focus();
  };
  scene.onchange=preset;
  $(".modalHead button").onclick=()=>dialog.close();
  preview.onclick=()=>run(false);
  reply.onclick=()=>run(true);
  dialog.showModal();
  preset();
}
