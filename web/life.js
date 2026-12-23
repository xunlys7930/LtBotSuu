const titles={note:"偏好与笔记",moment:"共同回忆",plan:"还惦记着",birthday:"生日"};
const habitNames={斗嘴:"爱互相逗",关心:"常哄我开心",投喂:"常分我好吃的",游戏:"常聊游戏",抽卡:"聊抽卡的手气",追番:"一起聊番"};
const hm=at=>new Date(at).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hourCycle:"h23"});

export function memories(p,h) {
  const entries=p.entries??[];
  const groups=Object.entries(titles).map(([type,title])=>{
    const rows=entries.filter(e=>e.type===type);
    if (!rows.length) return "";
    return `<h5>${title}</h5>${rows.map((e,i)=>{
      const meta=type==="moment" ? p.moments[i]?.date : type==="plan" ? p.plans[i]?.date : "";
      const label=type==="birthday" ? e.text.replace("-"," 月 ")+" 日" : e.text;
      return `<div class="cpMemory"><div>${meta ? `<time>${h(meta)}</time>`:""}${h(label)}</div>
        <button class="ghost" data-entry="${h(e.token)}" aria-label="修改${title}第${i+1}条">修改</button></div>`;
    }).join("")}`;
  });
  return `<div class="cpBlock cpMemories"><h4>记住的事</h4>
    ${p.firstMet?`<p class="cpHint">初次互动　${h(p.firstMet)}</p>`:""}
    ${p.habits?.length ? `<p>相处习惯　${h(p.habits.map(k=>habitNames[k]??k).join("、"))}</p>`:""}
    ${p.often?`<p>常聊　${h(p.often.join("、"))}</p>`:""}
    ${groups.join("")}
    ${p.shared.length?`<h5>公开偏好</h5>${p.shared.map(s=>`<p>${h(s)}</p>`).join("")}`:""}
    ${!entries.length && !p.shared.length ? '<p class="cpHint">还没有记下偏好或共同经历。</p>':""}</div>`;
}

export function editMemory(data,token,{api,h,icon,friendly,toast,refresh}) {
  const p=data?.person, entry=p?.entries?.find(e=>e.token===token);
  if (!entry) return;
  const d=document.querySelector("#dialog"),title=titles[entry.type];
  const plan=entry.type==="plan",birthday=entry.type==="birthday";
  const help=plan?"写清今天、明天或后天和要做的事，例如“我明天打算抽卡”。也能记录打音游、补番、考试、看电影和请喝奶茶。":
    birthday?"仅保留月日，按 05-20 的格式填写。":"请用简短的一句话，避开隐私和指令。";
  const old=plan ? p.plans.find(x=>x.detail===entry.text) : null;
  const hint=entry.linked ? "关联的原消息将不再用于回忆，消息页保留原文。" : "这条没有关联原消息，主动查聊天记录时仍可能查到旧说法。";
  d.innerHTML=`<section class="cpEdit"><div class="modalHead"><h2>修改${title}</h2><button aria-label="关闭">${icon("close")}</button></div>
    <p>${h(p.name||p.id)} · ${data.scope.startsWith("g:")?"仅本群":"仅私聊"}${data.dry?" · 预览数据":""}</p>
    <p class="cpBefore">${h([old?.date,entry.text].filter(Boolean).join("　"))}</p>
    <label class="field">改成<input maxlength="60" autocomplete="off" value="${plan?"":h(entry.text)}" autofocus></label>
    <p class="cpEditHelp">${help}</p><p>${hint}</p>
    <p class="cpWarning" hidden>将只删除上面这一条，其他记忆和关系会保留。删除后无法撤销。</p>
    <p role="alert"></p><div class="modalFoot"><button class="ghost cpDelete">${icon("trash")}删除</button>
    <button class="cpCancel">取消</button><button class="primary">保存修改</button></div></section>`;
  const $=sel=>d.querySelector(sel),field=$("input"),save=$(".primary"),remove=$(".cpDelete"),err=$("[role=alert]");
  let deleting=false;
  $(".modalHead button").onclick=()=>d.close();
  function mode(value) {
    deleting=value;
    err.textContent="";
    $(".cpWarning").hidden=!value;
    $(".field").hidden=$(".cpEditHelp").hidden=remove.hidden=value;
    save.className=value?"danger":"primary";
    save.textContent=value?"确认删除":"保存修改";
    (value?$(".cpCancel"):field).focus();
  }
  $(".cpCancel").onclick=()=>deleting ? mode(false) : d.close();
  remove.onclick=()=>mode(true);
  save.onclick=async()=>{
    const value=deleting?null:field.value.trim();
    if (!deleting && (!value || value===entry.text)) {err.textContent="请先填写修改后的内容";field.focus();return;}
    const controls=[...d.querySelectorAll("button,input")];
    controls.forEach(b=>b.disabled=true);
    try {
      await api("memory",{scope:data.scope,user:p.id,dry:data.dry,token,value});
      if (save.isConnected && d.open) d.close();
      toast(deleting?"已删除这条记忆":"已更新这条记忆");
      refresh();
    } catch (e) {
      err.textContent=friendly(e);
      controls.forEach(b=>b.disabled=false);
    }
  };
  d.showModal();
  field.select();
}

export function timeline({life:s,roster,scope},h) {
  return (s.timeline??[]).map(item=>{
    const name=roster.find(m=>m.id===item.who)?.name;
    const snack=item.kind==="加餐",meal=item.kind==="三餐";
    const person=item.who && scope.startsWith("g:") && name ?
      `<button data-member="${h(item.who)}" class="ghost">${h(name)}</button>`:"";
    const summary=meal?"吃过"+item.title:snack?(person?"分享了":"加餐 · ")+item.title:item.title;
    return `<li class="${snack?"snack":meal?"meal":"story"}"><time>${hm(item.at)}</time><span>${person}${h(summary)}</span>
      ${snack?`<small>饱腹 +${item.gain}</small>`:""}</li>`;
  }).join("") || `<li class="morning">今天还很安静，早上 8 点吃早餐。</li>`;
}

export function vital(data,key,h,icon) {
  const d=document.querySelector("#dialog"),s=data.life;
  const feeds=s.timeline.filter(t=>t.kind==="加餐"),last=feeds[0];
  const reasons={
    fullness:["饱腹感",s.fullness>=90?"已经吃饱了":s.fullness<40?"有点饿了":"肚子还挺舒服",
      "每天 8 点、12 点、18 点自动吃三餐，吃完至少有 85 点，之后约每 6 分钟消耗 1 点，最低留 15 点。",
      "直接对她说“给你一块蛋糕”或“请你喝奶茶”，第一次分别能加 25 点和 15 点，上限 100 点。她吃饱了、刚吃过或不爱吃时会婉拒。晒图不算投喂。",
      last ? `${hm(last.at)} 吃了${last.title}，饱腹增加 ${last.gain} 点。${s.next}。` : `今天还没加餐。${s.next}。`],
    energy:["精力",s.sleepy?"吃得有点撑，想打个盹":s.energy<35?"有点犯困":s.energy>70?"精神很好":"慢慢放松",
      "从早上 9 点起，精力随时间下降。连续聊天会累，歇一会儿，聊天带来的疲劳就会慢慢恢复。",
      "吃到很饱会困一阵，睡眠和当天的小事也会影响精神。",
      [s.fatigue?"聊天消耗 "+s.fatigue+" 点":"暂时没有聊天疲劳",s.eventEnergy?"今日小事 "+(s.eventEnergy>0?"+":"")+s.eventEnergy+" 点":"",s.sleepy?"饭后犯困 −12 点":""].filter(Boolean).join("，")+"。"],
    boredom:["无聊度",s.boredom>55?"想找点事做":"还有事可忙",
      "没人聊天时，无聊度会慢慢上升。和她聊几句、聊聊今天想做的事，都能让她开心一些。",
      "这个数值只影响聊天时的兴致，主动发言仍然受群设置和作息限制。",
      "每次聊完一轮，无聊度降低 12 点。过一阵子，每两分钟会回升 1 点。"],
  };
  const [title,feeling,rule,tip,reason]=reasons[key];
  const changes=key==="fullness" ? [] : (s.changes??[]).flatMap(x=>{
    const amount=key==="energy" ? x.fatigue : x.boredom;
    return amount ? [`<li><time>${hm(x.at)}</time>　聊完一轮，${key==="energy"?"疲劳 +":"无聊度 −"}${amount}</li>`] : [];
  }).slice(0,3);
  d.innerHTML=`<div class="cpWhy"><div class="modalHead"><h2>${title} · ${s[key]}</h2><button aria-label="关闭" autofocus>${icon("close")}</button></div>
    <h3>${feeling}</h3><p class="cpBefore">${h(reason)}</p>
    ${changes.length ? `<h3>最近变化</h3><ul>${changes.join("")}</ul>` : ""}
    <p>${rule}</p><p>${tip}</p></div>`;
  d.querySelector("button").onclick=()=>d.close();
  d.showModal();
}
