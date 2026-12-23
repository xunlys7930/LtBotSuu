import { memberName, memberMatches, mergeNames, avatar, stamp } from "./workspace.js";
import { profileHTML } from "./companion.js";
import { editMemory } from "./life.js";

export function mount(root, { api, html:h, icon, friendly, session, fields, viewHistory, toast, dry }, target = {}) {
  const g = session.groups.find(g => g.id === session.id);
  if (!g) {
    root.innerHTML = '<div class="sheet empty big">先在群聊管理里启用一个群。<button data-go="groups">群聊管理</button></div>';
    return;
  }
  const scope = "g:" + g.id;
  const $ = s => root.querySelector(s);
  const state = session.people.get(g.id) || { term:"", sort:"active", filter:"", scroll:0 };
  session.people.set(g.id, state);
  let members = [], local = [], selected = target.user || state.user || "";
  let disposed = false, revision = 0, loading = false, lastList = "", lastProfile = "";
  root.classList.add("memberPage");
  root.innerHTML = `<div class="cpTop">
    <h2>群友</h2>${dry ? '<span class="cpTag">预览数据</span>' : ""}
    <button id="membersRefresh" aria-label="刷新本机记录" title="刷新本机记录">${icon("refresh")}</button>
    <button id="readQQ" title="按需读取当前群的 QQ 号、群名片和昵称，名单仅留在当前页面">${icon("groups")}读取 QQ 成员</button>
    <button data-go="messages">${icon("messages")}群消息</button>
  </div>
  <div id="memberAlert" role="status"></div>
  <div class="directory">
    <div class="memberBrowser">
      <div class="memberFilters">
        <div class="search">${icon("search")}<input type="search" id="findMember" maxlength="80" autocomplete="off"
          placeholder="搜昵称、群名片、称呼或 QQ 号" aria-label="搜索本群群友"></div>
        <div class="memberOptions">
          <select id="memberFilter" aria-label="筛选群友"><option value="">全部</option>
            <option value="known">有档案</option><option value="chat">互动过</option>
            <option value="qq" disabled>QQ 群内</option></select>
          <select id="memberSort" aria-label="群友排序"><option value="active">最近活跃</option>
            <option value="last">最近互动</option><option value="affection">好感优先</option>
            <option value="count">互动最多</option><option value="name">按名称</option></select>
        </div>
        <small id="memberCount" role="status">正在读取…</small>
      </div>
      <div id="memberList" aria-label="本群群友"></div>
      <div class="listFoot"><button id="manualForget" class="ghost">按 QQ 号清除记忆</button></div>
    </div>
    <section id="memberDetail" aria-label="群友档案"></section>
  </div>`;
  const query = $("#findMember"), order = $("#memberSort"), filter = $("#memberFilter");
  const list = $("#memberList"), detail = $("#memberDetail"), alert = $("#memberAlert"), qq = $("#readQQ");
  query.value = state.term;
  order.value = state.sort;
  filter.value = state.filter;
  const role = m => m.id === fields.OWNER_QQ ? "主人" : m.stage || (m.count ? "聊过" :
    m.known ? "有档案" : m.active ? "有发言记录" : "QQ 群成员");
  const mobile = matchMedia("(max-width: 740px)");
  const current = () => members.find(m => m.id === selected);
  function filtered() {
    const rows = members.filter(m => memberMatches(m, query.value) &&
      (!filter.value || (filter.value === "known" ? m.known : filter.value === "chat" ? m.count > 0 : m.inQQ)));
    const key = order.value;
    return rows.sort((a,b) => key === "name" ? memberName(a).localeCompare(memberName(b),"zh-CN") :
      (b[key] ?? -1) - (a[key] ?? -1));
  }
  function showList(rows) {
    const count = session.qq.get(g.id)?.length;
    filter.querySelector('[value="qq"]').disabled = count === undefined;
    $("#memberCount").textContent = (rows.length !== members.length ? "匹配 " + rows.length + " / " : "") +
      members.length + " 人" + (count === undefined ? " · 本机记录" : " · QQ 群内 " + count + " 人");
    const markup = rows.map(m => {
      const label = memberName(m);
      const secondary = m.card && m.card !== label && m.card !== m.id ? m.card + " · " : "";
      const score = order.value === "count" ? (m.count || 0) + " 次" :
        order.value === "last" ? stamp(m.last) : m.affection != null ?
          icon("companion") + m.affection : stamp(m.active);
      return `<button data-person="${h(m.id)}" class="personRow" aria-pressed="${selected === m.id}">
        ${avatar(m,h)}<span class="personText">
        <strong title="${h(label)}">${h(label)}</strong><small>${h(secondary + m.id)}</small></span>
        <span class="affinity">${score}<small>${h(role(m))}</small></span></button>`;
    }).join("") || `<p class="empty">${members.length ? "没找到匹配的群友。" : "还没有本群记录。"}
      ${count === undefined ? "可从 QQ 读取本群成员。" : ""}
      ${query.value || filter.value ? '<button class="ghost" id="clearFilter">重置筛选</button>' : ""}</p>`;
    if (lastList === markup) return;
    const focused = list.contains(document.activeElement) && document.activeElement.dataset.person;
    list.innerHTML = lastList = markup;
    if (focused) list.querySelector(`[data-person="${focused}"]`)?.focus({preventScroll:true});
  }
  let displayed;
  async function showProfile(m, reset) {
    const n = ++revision;
    const name = memberName(m);
    const names = [...new Set([m.card, m.nickname, m.display, m.oldCard])].filter(v => v && v !== name && v !== m.id);
    const head = `<div class="memberHead">
      <button id="backToList" aria-label="返回群友列表">${icon("back")}</button>
      ${avatar(m,h)}<div class="who"><h3>${h(name)}${m.id === fields.OWNER_QQ ? '<small>主人</small>' : ""}</h3>
      <button class="ghost copyId" title="复制 QQ 号">QQ ${h(m.id)} ${icon("copy")}</button></div>
      <button id="userHistory" title="按 QQ 号筛选本群聊天记录">${icon("time")}只看发言</button>
      </div>
      ${names.length ? `<p class="alsoKnown">名片与昵称　${h(names.join(" / "))}</p>` : ""}`;
    const update = body => {
      const next = head + body;
      if (lastProfile !== next) {
        const back = document.activeElement === $("#backToList");
        detail.innerHTML = lastProfile = next;
        if (back) $("#backToList").focus({preventScroll:true});
      }
      if (reset) detail.scrollTop = 0;
    };
    if (!m.known) {
      update(`<div class="emptyProfile"><h4>还没有关系档案</h4>
        <p>${m.active ? "本机留有这位群友的发言，可以点「只看发言」查看。" : "这位群友来自 QQ 成员名单。"}
        有了互动，关系和记忆就会出现在这里。</p></div>`);
      return;
    }
    if (reset || !detail.children.length) update('<p class="empty">正在查看关系与记忆…</p>');
    try {
      const data = await api("companion", { scope, user:m.id });
      if (disposed || n !== revision) return;
      if (data.scope !== scope || data.person?.id !== m.id)
        return update('<p class="empty">档案已变动，请刷新名单。</p>');
      displayed=data;
      update(profileHTML(data,h) + `<div class="profileFoot">
        <button id="forgetMember" class="ghost">${icon("trash")}清除本群记忆</button></div>`);
    } catch (e) {
      if (!disposed && n === revision) update(`<p class="empty">${h(friendly(e))}</p>`);
    }
  }
  function render({ reveal = false, reset = false, force = false } = {}) {
    const rows = filtered();
    const m = rows.find(m => m.id === selected) || rows[0];
    const changed = selected !== m?.id;
    selected = state.user = m?.id || "";
    showList(rows);
    if (m) {
      if (changed || reset || force || !lastProfile) void showProfile(m, changed || reset);
      if (reveal) {
        root.classList.add("viewProfile");
        list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
        if (mobile.matches) {
          window.scrollTo(0,0);
          $("#backToList")?.focus({ preventScroll:true });
        }
      }
    } else {
      revision++;
      root.classList.remove("viewProfile");
      detail.innerHTML = '<p class="empty">选择群友后，在这里查看关系和记忆。</p>';
      lastProfile = "";
    }
  }
  function resetFilter() {
    query.value = state.term = filter.value = state.filter = "";
  }
  function pick(id) {
    if (!members.some(m => m.id === id)) return;
    if (!filtered().some(m => m.id === id)) resetFilter();
    selected = id;
    render({ reveal:true, reset:true });
  }
  async function load(source = "list", first = false) {
    if (loading) return;
    loading = true;
    qq.disabled = $("#membersRefresh").disabled = true;
    alert.textContent = source === "qq" ? "正在从 QQ 读取本群成员…" : "";
    try {
      const data = await api("directory", { action:source, scope });
      if (disposed || data.scope !== scope) return;
      if (source === "qq") {
        session.qq.set(g.id, data.members);
        alert.textContent = "已读取 " + data.members.length + " 位 QQ 群成员，名单只在当前页面保留。";
      } else local = data.members;
      members = mergeNames(local, session.qq.get(g.id));
      if (first && target.user) {
        resetFilter();
        if (!current()) {
          query.value = state.term = target.user;
          alert.textContent = "找不到这位群友，请刷新本机记录或读取 QQ 成员。";
        }
      }
      render({ reveal:first && !!target.user && !!current(), force:true });
      if (first && !target.user) list.scrollTop = state.scroll;
    } catch (e) {
      if (!disposed) {
        alert.textContent = friendly(e);
        if (!members.length) $("#memberCount").textContent = "暂时无法读取";
      }
    } finally {
      loading = false;
      if (!disposed) qq.disabled = $("#membersRefresh").disabled = false;
    }
  }
  function forget(m) {
    const d = document.querySelector("#dialog");
    d.innerHTML = `<div class="modalHead"><h2>清除本群记忆</h2><button aria-label="关闭">${icon("close")}</button></div>
      <p>群聊　${h(g.name || "QQ群")}（${g.id}）</p>
      ${m ? `<p>群友　${h(memberName(m))}（${h(m.id)}）</p>` :
        '<label class="field">群友 QQ 号<input inputmode="numeric" maxlength="16" autocomplete="off"></label>'}
      <p>会清除这位群友在本群的关系、称呼、笔记、观察和续聊记忆，并移除本人参与的棋局和投票记录。操作无法撤销。聊天记录、公开偏好和其他群的档案会保留。</p>
      <p role="alert"></p><div class="modalFoot"><button id="cancelForget" autofocus>取消</button>
      <button class="danger">${m ? "确认清除" : "核对群友"}</button></div>`;
    const close = () => d.close();
    const error = d.querySelector("[role=alert]"), action = d.querySelector(".danger");
    d.querySelector(".modalHead button").onclick = d.querySelector("#cancelForget").onclick = close;
    action.onclick = async () => {
      if (!m) {
        const id = d.querySelector("input").value.trim();
        if (!/^[1-9]\d{0,15}$/.test(id)) { error.textContent = "请检查成员 QQ 号"; return; }
        return forget(members.find(v => v.id === id) || { id, name:"未收录的成员" });
      }
      action.disabled = true;
      try {
        await api("forget", { id:g.id, qq:m.id });
        if (disposed) return;
        if (action.isConnected) close();
        toast("已清除该成员在本群的记忆");
        revision++;
        lastProfile = "";
        detail.replaceChildren();
        await load();
      } catch(e) {
        error.textContent = friendly(e);
        action.disabled = false;
      }
    };
    if (!d.open) d.showModal();
    else d.querySelector("#cancelForget").focus();
  }
  list.onclick = e => {
    if (e.target.closest("#clearFilter")) { resetFilter(); render(); query.focus(); return; }
    const id = e.target.closest("[data-person]")?.dataset.person;
    if (id) pick(id);
  };
  detail.onclick = async e => {
    const m = current(), b = e.target.closest("button");
    if (!b || !m) return;
    if (b.dataset.entry && displayed?.person?.id===m.id) {
      editMemory(displayed,b.dataset.entry,{api,h,icon,friendly,toast,refresh:()=>{if (!disposed) void load();}});
    } else if (b.id === "backToList") {
      root.classList.remove("viewProfile");
      list.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
    } else if (b.classList.contains("copyId")) {
      try { await navigator.clipboard.writeText(m.id); toast("已复制 QQ 号"); }
      catch { toast("请手动复制 QQ 号"); }
    } else if (b.id === "userHistory") {
      viewHistory(g, () => load(), { id:m.id, name:memberName(m) });
    } else if (b.id === "forgetMember") forget(m);
    else if (b.dataset.member) pick(b.dataset.member);
  };
  $("#manualForget").onclick = () => forget(null);
  $("#membersRefresh").onclick = () => load();
  qq.onclick = () => load("qq");
  let debounce;
  query.oninput = () => {
    state.term = query.value;
    clearTimeout(debounce);
    debounce = setTimeout(() => { list.scrollTop = 0; render(); }, 100);
  };
  query.onkeydown = e => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      clearTimeout(debounce);
      const m = filtered()[0];
      if (m) pick(m.id);
      else render();
    }
  };
  filter.onchange = order.onchange = () => {
    state.filter = filter.value;
    state.sort = order.value;
    list.scrollTop = 0;
    render();
  };
  load("list", true);
  return () => { disposed = true; state.scroll = list.scrollTop; clearTimeout(debounce); };
}
