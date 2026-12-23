const $ = s => document.querySelector(s);
const privateViews = ["messages", "companion", "games"];
const shortcuts = ["home", "messages", "members", "companion"];
const groupName = g => g.name || "QQ群 " + g.id;
const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* 禁用存储时仅在本页记住 */ } };
async function tag(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash, 0, 12), b => b.toString(16).padStart(2, "0")).join("");
}

// 只保存账号和当前群的本机标识。私聊、成员、关键词和草稿都不写入浏览器存储。
export async function openSession(data, previous, selected) {
  const groups = data.groups.filter(g => g.enabled).map(({id,name}) => ({id,name,enabled:true}));
  const friends = data.fields.PRIVATE_QQS.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  const account = data.fields.BOT_QQ + "/" + (data.status.dry ? "preview" : "live");
  const same = previous?.account === account;
  const enabled = id => groups.some(g => g.id === id);
  let key, stored;
  const tags = new Map();
  if (globalThis.crypto?.subtle) {
    key = "miaoliao.group." + await tag(account);
    stored = read(key);
    await Promise.all(groups.map(async g => tags.set(g.id, await tag(account + "/" + g.id))));
  }
  const last = stored && groups.find(g => tags.get(g.id) === stored)?.id;
  const id = [same && selected, same && previous.id, last, data.latestGroup, groups[0]?.id].find(enabled) || "";
  const scope = id ? "g:" + id : friends.length ? "p:" + friends[0] : "";
  const s = {
    account, groups, friends, enabled, id, scope, sending: false,
    drafts: new Map(), people: new Map(), qq: new Map(), names: new Map(),
    knowledgeScope: same ? previous.knowledgeScope : "",
    name(g) { return g.name || s.names.get(g.id) || ""; },
    select(scope) {
      const value = scope.slice(2);
      if (scope.startsWith("g:") && enabled(value)) {
        s.id = value;
        if (key) write(key, tags.get(value));
      } else if (!scope.startsWith("p:") || !friends.includes(value)) return false;
      s.scope = scope;
      return true;
    },
  };
  if (same) {
    for (const [scope, draft] of previous.drafts) {
      if (scope.startsWith("g:") ? enabled(scope.slice(2)) : friends.includes(scope.slice(2)))
        s.drafts.set(scope, draft);
    }
  }
  if (id && (last !== id || same)) s.select(scope);
  return s;
}

export function navigation({ session, fields, tabs, tab, html: h, icon }, groups, selected, onlyScope = false) {
  const config = tab === "groups";
  const allowPrivate = privateViews.includes(tab);
  const choices = config ? groups : session.groups;
  const current = config ? (selected ? "g:" + selected : "") : allowPrivate ? session.scope :
    session.id ? "g:" + session.id : "";
  const label = (text, key) => `<option value="${h(key)}">${h(text)}</option>`;
  const options = choices.map(g => label((session.name(g) ? session.name(g) + " · " : "QQ群 ") + g.id +
    (g.enabled ? "" : "（停用）"), "g:" + g.id));
  if (allowPrivate) for (const id of session.friends)
    options.push(label((id === fields.OWNER_QQ ? "主人私聊" : "私聊") + " · " + id, "p:" + id));
  const scoped = config || allowPrivate || ["home", "members"].includes(tab);
  const selector = $("#currentScope");
  selector.hidden = !scoped || !options.length;
  selector.innerHTML = options.join("");
  selector.value = current;
  selector.disabled = options.length < 2;
  selector.title = selector.selectedOptions[0]?.textContent || "";
  const mark = current.startsWith("p:") ? "person" : "groups";
  $("#scopeIcon").innerHTML = selector.hidden
    ? icon(scoped ? "groups" : tab) + h(scoped ? "未选择群聊" : tabs[tab]) : icon(mark);
  if (onlyScope) return;
  const item = k => `<button data-tab="${k}" ${tab === k ? 'class="chosen" aria-current="page"' : ""}>
    ${icon(k)}${h(tabs[k])}</button>`;
  const menu = [
    ["", ["home", "messages", "members", "groups"]],
    ["陪伴", ["companion", "games", "knowledge", "chat"]],
    ["设置", ["person", "sliders", "plug"]],
  ].map(([name, keys]) => `<div class="navSet">${name ? `<small>${name}</small>` : ""}${keys.map(item).join("")}</div>`).join("");
  $("#nav").innerHTML = menu;
  $("#dock").innerHTML = shortcuts.map(item).join("") +
    `<button id="openMore" aria-haspopup="dialog" ${shortcuts.includes(tab) ? "" : 'class="chosen"'}>${icon("more")}更多</button>`;
  $("#openMore").onclick = () => {
    const d = $("#moreMenu");
    d.innerHTML = `<div class="modalHead"><h2>全部功能</h2><button aria-label="关闭">${icon("close")}</button></div>${menu}`;
    d.querySelector(".modalHead button").onclick = () => d.close();
    d.showModal();
  };
  const find = $("#quickFind");
  find.disabled = false;
  if (!find.querySelector(".icon")) find.insertAdjacentHTML("afterbegin", icon("search"));
}

export const memberName = m => m.name || m.card || m.nickname || m.display || m.id;
export function mergeNames(local, qq) {
  if (!qq) return local;
  const byId = new Map(local.map(m => [m.id, m]));
  for (const item of qq) {
    const m = byId.get(item.id);
    byId.set(item.id, { ...m, ...item, card: item.card || m?.card, oldCard: m?.card, inQQ: true });
  }
  return [...byId.values()];
}
const normalize = v => String(v || "").normalize("NFKC").replace(/\s/g, "").toLowerCase();
export const matches = (q, ...values) => values.some(v => normalize(v).includes(normalize(q)));
export const memberMatches = (m, q) => matches(q, m.id, m.name, m.display, m.card, m.oldCard, m.nickname);
export const avatar = (m, h) => `<span class="initial hue${Number(m.id.slice(-2)) % 4}" aria-hidden="true">${
  h(Array.from(memberName(m))[0])}</span>`;
export const stamp = time => !time ? "" : new Date(time).toLocaleString("zh-CN",
  new Date(time).toDateString() === new Date().toDateString()
    ? { hour: "2-digit", minute: "2-digit", hour12: false }
    : { month: "numeric", day: "numeric" });

export function quickSearch({ html: h, icon, session, groups, tabs, goto, api, status }) {
  const d = $("#finder");
  d.innerHTML = `<div class="finderInput">${icon("search")}<input type="search" autocomplete="off"
    aria-label="搜索群友、群聊或功能" placeholder="群名、群号、昵称、QQ 或功能" maxlength="80">
    <button aria-label="关闭搜索">${icon("close")}</button></div>
    <div class="findResults"></div><small role="status"></small>`;
  const input = d.querySelector("input"), list = d.querySelector(".findResults");
  let directory = [], loading = status.running, problem = "", targets = [], position = 0;
  const draw = () => {
    const q = input.value.trim();
    targets = [];
    position = 0;
    const item = (name, detail, kind, tab, target) => {
      const i = targets.push({ tab, target }) - 1;
      return `<button data-result="${i}">${icon(kind)}<strong>${h(name)}</strong><small>${h(detail)}</small></button>`;
    };
    const section = (title, body) => body ? `<h3>${title}</h3>${body}` : "";
    const ordered = rows => [...rows].sort((a,b) => Number(b.id === session.id) - Number(a.id === session.id));
    let results = "";
    if (q) {
      let people = "";
      for (const { id, members } of ordered(directory)) {
        const g = session.groups.find(g => g.id === id);
        if (!g) continue;
        for (const m of members) {
          if (!memberMatches(m, q)) continue;
          people += item(memberName(m), m.id + " · " + groupName(g), "members", "members",
            { scope: "g:" + id, user: m.id });
          if (targets.length >= 30) break;
        }
        if (targets.length >= 30) break;
      }
      results += section("群友", people);
    }
    results += section("群聊", ordered(groups).filter(g => matches(q, session.name(g), g.id)).slice(0, 12)
      .map(g => item(session.name(g) || groupName(g), (g.enabled ? "消息" : "已停用") + " · " + g.id, "groups",
        g.enabled ? "messages" : "groups", g.enabled ? { scope: "g:" + g.id } : { config: g.id })).join(""));
    results += section("功能", Object.entries(tabs).filter(([k, name]) =>
      matches(q, name, ({members:"记忆关系好感档案找人共同回忆生日约定",messages:"聊天记录历史",companion:"日记心情用量模拟聊天饱腹感精力无聊度投喂今日生活",plug:"NapCat"})[k]))
      .map(([k, name]) => item(name, "", k, k)).join(""));
    list.innerHTML = results || '<p class="empty">' + (loading ? "正在查找…" : "没有匹配项，试试 QQ 号或在「群友」中读取本群成员。") + '</p>';
    d.querySelector("[role=status]").textContent = problem || (loading ? "正在读取本机群友…" :
      "↑ ↓ 选择，回车打开。群友来自本机记录和本页已读取的 QQ 名单。");
    list.scrollTop = 0;
    list.querySelector("button")?.classList.add("current");
  };
  function choose(i) {
    const match = targets[i];
    if (!match) return;
    d.close();
    goto(match.tab, match.target);
  }
  input.oninput = draw;
  input.onkeydown = e => {
    if (e.isComposing || !targets.length) return;
    if (e.key === "Enter") {
      e.preventDefault();
      return choose(position);
    }
    if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    position = (position + (e.key === "ArrowDown" ? 1 : -1) + targets.length) % targets.length;
    const next = list.querySelectorAll("button")[position];
    list.querySelector(".current")?.classList.remove("current");
    next.classList.add("current");
    next.scrollIntoView({ block: "nearest" });
  };
  list.onclick = e => choose(e.target.closest("[data-result]")?.dataset.result);
  d.querySelector("button").onclick = () => d.close();
  draw();
  d.showModal();
  input.focus();
  if (loading) api("directory", { action: "search" }).then(data => {
    directory = data.groups.map(g => ({ id: g.id, members: mergeNames(g.members, session.qq.get(g.id)) }));
  }).catch(() => { problem = "读取群友失败，请重新打开搜索。"; }).finally(() => {
    loading = false;
    if (d.open && list.isConnected) draw();
  });
}

export function home(root, { session, html: h, icon, goto, api, friendly, status, viewHistory }) {
  const g = session.groups.find(g => g.id === session.id);
  if (!g || !status.running) {
    root.innerHTML = `<div class="sheet empty big">${icon("groups")}<h3>${g ? "机器人待启动" : "接入第一个群聊"}</h3>
      <p>${g ? "启动后就能查看本群的消息和群友。" : "在群聊管理中添加并启用一个 QQ 群。"}</p>
      <button class="primary" data-go="groups">群聊管理</button></div>`;
    return;
  }
  const key = "miaoliao.hidePreview";
  const scope = "g:" + g.id;
  let preview = read(key) !== "yes", disposed = false, serial = 0, busy = false;
  const find = s => root.querySelector(s);
  root.innerHTML = `<div class="homeGrid">
    <section class="homePanel recentPanel">
      <div class="homeTitle">
        <div class="homeTopic"><h2 title="${h(groupName(g))}">${h(groupName(g))}</h2>
          <small id="daily">正在读取消息…</small></div>
        <button class="primary" data-go="messages">${icon("messages")}进入群聊</button>
      </div>
      <div class="recentBar"><h3>最近消息</h3><button id="hidePreview" class="ghost"></button>
        <button id="openHistory" class="ghost">${icon("time")}聊天记录</button></div>
      <div class="recentLines"></div>
    </section>
    <section class="homePanel activePanel">
      <div class="homeTitle"><h2>本群群友 <small id="peopleTotal"></small></h2>
        <button data-go="members" class="ghost">全部群友${icon("arrow")}</button></div>
      <div class="activePeople"></div>
    </section>
  </div>
  <div id="homeProblem" role="alert"></div>
  <section class="otherGroups"><div class="homeTitle"><h2>我的群聊</h2>
    <button data-go="groups" class="ghost">群聊管理${icon("arrow")}</button></div>
    <div class="groupJumps">${session.groups.map(group => `<button data-room="${group.id}"
      ${group.id === g.id ? 'aria-current="true"' : ""}>
      <span class="avatar hue${Number(group.id.slice(-2))%4}">${icon("groups")}</span>
      <span><strong>${h(groupName(group))}</strong><small>${group.id}</small></span>${icon("arrow")}</button>`).join("")}</div>
  </section>`;
  const hidden = '<p class="empty">消息内容已隐藏</p>';
  const replace = (selector, body) => {
    const node = find(selector);
    if (node._body === body) return;
    node.innerHTML = node._body = body;
  };
  function visibility() {
    const label = preview ? "隐藏消息预览" : "显示消息预览";
    const b = find("#hidePreview");
    b.setAttribute("aria-label", label);
    b.title = label;
    b.innerHTML = icon(preview ? "eye" : "hidden");
    if (!preview) replace(".recentLines", hidden);
  }
  async function refresh() {
    const seq = ++serial;
    busy = true;
    try {
      const d = await api("directory", { scope, action: "home", preview });
      if (disposed || seq !== serial) return;
      find("#homeProblem").textContent = "";
      find("#daily").textContent = (d.manual ? "手动接管中 · " : "") + "今日 " + d.today + " 条消息";
      find("#peopleTotal").textContent = d.total;
      if (preview) replace(".recentLines", d.lines.map(x => `<div class="recentLine">
        ${x.author ? `<button class="sender" data-user="${h(x.author)}">${h(x.name)}</button>` :
          `<strong class="${x.from === "member" ? "" : "self"}">${h(x.name)}</strong>`}
        <span>${x.preview ? "［预览］" : ""}${h(x.text || "[图片]")}</span><time>${stamp(x.time)}</time></div>`).join("") ||
        '<p class="empty">本机还没有消息，可以在「聊天记录」里从 QQ 补取。</p>');
      replace(".activePeople", d.members.map(m => `<button class="personRow" data-user="${h(m.id)}">
        ${avatar(m,h)}<span class="personText"><strong>${h(memberName(m))}</strong>
        <small>${h(m.stage || (m.count ? "聊过" : m.known ? "群里见过" : "有发言记录"))}</small></span>
        <time>${stamp(m.active)}</time></button>`).join("") ||
        '<p class="empty">本群还没有互动记录。<br>去「全部群友」读取 QQ 成员。</p>');
    } catch (err) {
      if (disposed || seq !== serial) return;
      find("#daily").textContent = "暂时无法更新";
      find("#homeProblem").textContent = friendly(err);
    } finally { if (seq === serial) busy = false; }
  }
  find("#hidePreview").onclick = () => {
    preview = !preview;
    write(key, preview ? "no" : "yes");
    visibility();
    refresh();
  };
  find("#openHistory").onclick = () => viewHistory(g, refresh);
  find(".homeGrid").onclick = e => {
    const user = e.target.closest("[data-user]")?.dataset.user;
    if (user) goto("members", { scope, user });
  };
  find(".groupJumps").onclick = e => {
    const id = e.target.closest("[data-room]")?.dataset.room;
    if (id) goto("messages", { scope: "g:" + id });
  };
  visibility();
  refresh();
  const timer = setInterval(() => { if (!document.hidden && !busy) refresh(); }, 12000);
  return () => { disposed = true; clearInterval(timer); };
}
