const empty=()=>({
  title:"消失井字棋",players:["你","小酥"],status:"你先手，点一个空格落子。",
  rule:"每人最多留三枚棋子。落下第四枚时，最早的一枚消失。横、竖、斜连成三个就赢。",
  board:{moves:[],pieces:[[],[]],turn:0,vanishing:true},
});
export function mount(root,{api,html:h,icon,friendly,groups,fields,selected,dry}) {
  const $=q=>root.querySelector(q);
  const scopes=[
    ...groups.filter(g=>g.enabled).map(g=>["g:"+g.id,(g.name||"群聊")+" · "+g.id]),
    ...fields.PRIVATE_QQS.split(/[,，]/).map(s=>s.trim()).filter(Boolean).map(id=>["p:"+id,"私聊 · "+id]),
  ];
  let scope=scopes.find(([s])=>s==="g:"+selected)?.[0]||scopes[0]?.[0];
  let data,practice=empty(),mode="auto",stopped=false,busy=false,serial=0;
  root.classList.add("gameRoom");
  root.innerHTML=`<div class="cpTop"><h2>互动游戏</h2>${dry?'<span class="cpTag">预览数据</span>':""}
    <small id="gmSync"></small><select aria-label="切换游戏会话" id="gmScope" ${scope?"":"hidden"}>
      ${scopes.map(([s,name])=>`<option value="${h(s)}">${h(name)}</option>`).join("")}</select>
    <button id="gmRefresh" ${scope?"":"hidden"}>${icon("refresh")}刷新</button></div>
    <p role="alert" id="gmError"></p>
    <div id="gmMain" hidden>
      <section class="sheet gmStage">
        <div id="gmPlay"></div>
        <div class="gmInfo">
          <div class="gmTabs"><button data-mode="room">会话现场</button><button data-mode="trial">本机试下</button></div>
          <div id="gmDetail"></div>
        </div>
      </section>
      <div class="gmColumns">
        <div class="sheet">
          <div class="cpHead"><h3>${icon("games")}游戏收藏</h3><small id="gmCount"></small></div>
          <div id="gmLibrary"></div>
          <h4>在聊天里试试</h4>
          <div class="gmExamples">${[
            ["小酥，来一局井字棋","和小酥下棋，发 1～9 选位置"],
            ["小酥，开双人井字棋","另一位群友发「加入棋局」"],
            ["小酥，掷20面骰子","也能说「抽卡」「开盲盒」「猜谜」"],
            ["小酥，投票 火锅 烤肉","群友发「投1」，发起人说「收票」"],
            ["小酥，设计一个游戏，星空盲盒","再说「魔改上次的游戏」调整规则"],
          ].map(([cmd,tip])=>`<div><b>${h(cmd)}</b><small>${h(tip)}</small></div>`).join("")}</div>
        </div>
        <div class="sheet"><h3>会话设置</h3><div id="gmSettings"></div>
          <h4>最近活动</h4><div id="gmRecent"></div></div>
      </div>
    </div>`;
  if(scope) $("#gmScope").value=scope;
  const set=(id,html)=>{const node=$(id);if(node._markup!==html){node.innerHTML=html;node._markup=html;}};
  function render(){
    const local=mode==="trial" || !data.match;
    const m=local?practice:data.match,b=m.board;
    $("#gmMain").hidden=false;
    $(".gmColumns").hidden=!scope;
    for (const tab of root.querySelectorAll("[data-mode]")) {
      tab.disabled=tab.dataset.mode==="room"&&!data.match;
      tab.setAttribute("aria-pressed",String(local===(tab.dataset.mode==="trial")));
    }
    const label=i=>`<span class="gmPlayer ${i?"teal":"rose"}"><b>${i?"Ｏ":"Ｘ"}</b>${h(m.players[i]||"等待加入")}</span>`;
    set("#gmPlay",b?`<div class="gmPlayers">${label(0)}${label(1)}</div>
      <div class="gmBoard" role="group" aria-label="井字棋棋盘">${Array.from({length:9},(_,i)=>{
        const n=i+1,side=b.pieces.findIndex(p=>p.includes(n)),occupied=side!==-1;
        const fade=occupied && !m.result && b.vanishing && b.pieces[side].length===3 && b.pieces[side][0]===n;
        const title=n+" 号"+(occupied?(side?" 圈":" 叉"):" 空格")+(fade?"，该方下次落子后消失":"");
        return `<button data-cell="${n}" class="${side===0?"gx":side===1?"go":""} ${fade?"gmOld":""} ${b.line?.includes(n)?"gmWin":""}" title="${title}" aria-label="${title}" ${!local||m.result||occupied?"disabled":""}>${occupied?"":n}</button>`;
      }).join("")}</div>
      <small>${local?"本机试下，不会发到 QQ":"会话棋局，仅供查看"}${b.vanishing?" · 虚线标出下一枚会消失的棋子":""}</small>`:
        `<div class="gmQuestion">${icon("games")}<h3>${h(m.title)}</h3><p>${h(m.status)}</p></div>`);
    const rows=b?.moves.slice(-6).reverse()||[];
    set("#gmDetail",`<h2>${h(m.title)}</h2><p>${h(m.rule)}</p>
      <div id="gmTurn" aria-live="polite">${h(b?m.status:m.result||"进行中")}</div>
      ${b?`<h4>走子记录 <small>${b.moves.length} 步</small></h4>
        <div class="gmMoves">${rows.map((x,i)=>`<div><small>${b.moves.length-i}</small>
          <b class="${x.side?"teal":"rose"}">${x.side?"Ｏ":"Ｘ"}</b>落在 ${x.at} 号
          ${x.removed?`<small>${x.removed} 号消失</small>`:""}</div>`).join("")||"<small>落子后会在这里显示最近六步。</small>"}</div>`:""}
      <div class="gmActions">${local?'<button data-gm="reset">重新试下</button>':
        !m.result?'<button data-gm="end">结束本局</button><small>仅结束存档，不发送消息</small>':"<small>本局已结束</small>"}</div>`);
    $("#gmCount").textContent=data.library.length+" / 12";
    set("#gmLibrary",data.library.map((g,i)=>`<div class="gmSaved">
      <strong>${i+1}. ${h(g.title)}</strong> <small>v${g.version} · 玩过 ${g.plays} 次</small>
      <p>${h(g.rule)}</p>${g.items.length?`<small>${h(g.items.join("、"))}</small>`:""}
      <div class="gmActions"><small>叫小酥「玩收藏${i+1}」</small>
      ${g.canUndo?`<button data-gm="undo" data-index="${i}">回退</button>`:""}
      <button data-gm="remove" data-index="${i}">移除</button></div></div>`).join("")||
      "<p>让小酥设计一款游戏，收藏后就能反复玩。每个会话的收藏独立保存。</p>");
    set("#gmSettings",[["enabled","游戏互动","关闭后暂停响应游戏口令"],["design","允许小酥创作","设计或魔改时使用模型额度"]].map(([key,title,tip])=>
      `<div class="gmSetting"><span>${title}<small>${tip}</small></span><button role="switch" aria-label="${title}" aria-checked="${data[key]}" data-gm="${key}">${data[key]?"已开启":"已关闭"}</button></div>`).join(""));
    set("#gmRecent",data.recent.slice(0,6).map(s=>`<p>${h(s)}</p>`).join("")||"<small>这个会话还没玩过游戏。</small>");
  }
  async function load(action,index,at){
    const n=++serial;
    busy=true;
    $("#gmRefresh").disabled=true;
    $("#gmError").textContent="";
    try{
      const response=scope||action==="trial"?await api("games",{scope,dry,revision:data?.version,action,index,at,
        moves:at?practice.board.moves.map(m=>m.at):undefined}):{library:[],recent:[]};
      if(stopped||serial!==n)return;
      if(action==="trial") {practice=response.match;mode="trial";}
      else {
        data=response;
        $("#gmSync").textContent=scope?new Date().toLocaleTimeString("zh-CN",{hour12:false})+" 更新":"";
      }
      render();
    }catch(e){if(!stopped&&serial===n)$("#gmError").textContent=friendly(e);}
    finally{if(!stopped&&serial===n){busy=false;$("#gmRefresh").disabled=false;}}
  }
  $("#gmScope").onchange=e=>{scope=e.target.value;data=null;mode="auto";practice=empty();$("#gmMain").hidden=true;load();};
  $("#gmRefresh").onclick=()=>load();
  $("#gmMain").onclick=e=>{
    const btn=e.target.closest("button");
    if(!btn||btn.disabled||busy)return;
    const {mode:next,gm,cell,index}=btn.dataset;
    if(next){mode=next;render();return;}
    if(cell){load("trial",undefined,Number(cell));return;}
    if(gm==="reset"){practice=empty();mode="trial";render();return;}
    if(gm==="remove"&&!confirm("从这个会话移除该游戏和历史版本？"))return;
    if(gm==="end"&&!confirm("结束这个会话正在玩的游戏？"))return;
    if(gm==="undo"&&!confirm("用上一个版本替换当前玩法？"))return;
    if(gm)load(gm,index===undefined?undefined:Number(index));
  };
  const timer=setInterval(()=>{if(scope&&!busy&&!document.hidden)load();},5000);
  load();
  return ()=>{stopped=true;clearInterval(timer);};
}
