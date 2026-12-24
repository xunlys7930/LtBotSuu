import { openSession, navigation, quickSearch, home } from "./workspace.js";
import { openHistory } from "./messages.js";
const $ = (s) => document.querySelector(s);
const html = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const paths = {
  home: "M3 11l9-8 9 8v9q0 1-1 1h-5v-7H9v7H4q-1 0-1-1z",
  members: "M7 4h13v17H4V4h3zM2 8h4m-4 5h4m-4 4h4M15 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM9 17q.7-3 3.5-3t3.5 3",
  more: "M5 12h.2m6.6 0h.2m6.6 0h.2M3 12a2 2 0 1 0 4 0 2 2 0 0 0-4 0m7 0a2 2 0 1 0 4 0 2 2 0 0 0-4 0m7 0a2 2 0 1 0 4 0 2 2 0 0 0-4 0",
  down: "m6 9 6 6 6-6",
  eye: "M2 12q10-15 20 0Q12 27 2 12zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  hidden: "M3 3l18 18M10 5q7-1 12 7l-3 4M6 6l-4 6q5 8 14 6",
  time: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l4 2",
  games:"M8 3v18M16 3v18M3 8h18M3 16h18",
  companion: "M12 21 3.6 12.4A5.7 5.7 0 0 1 12 4.8a5.7 5.7 0 0 1 8.4 7.6Z",
  refresh: "M20 10a8 8 0 1 0-1.5 7M20 4v6h-6",
  knowledge: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  messages: "M21 11a9 9 0 0 1-9 9H4l1-4a9 9 0 1 1 16-5ZM8 11h.1m3.9 0h.1m3.9 0h.1",
  photo: "M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M15 8h.1",
  send: "M3 3l19 9-19 9 3-9zM6 12h15",
  back: "M15 5l-7 7 7 7",
  groups:
    "M2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M9 10a4 4 0 1 0 0-8 4 4 0 1 0 0 8Zm7-7q6 3 0 7m2 4q5 1 4 6",
  person: "M12 12a5 5 0 1 0 0-10 5 5 0 1 0 0 10ZM3 22q1-8 9-8t9 8",
  chat: "M6 18 3 22V7q0-4 4-4h10q4 0 4 4v7q0 4-4 4ZM8 9h8m-8 4h5",
  sliders: "M3 5h5m4 0h9M3 12h11m4 0h3M3 19h3m4 0h11M8 3v4m10 3v4M6 17v4",
  plug: "M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4",
  plus: "M12 4v16M4 12h16",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  check: "m4 13 5 5L20 6",
  pause: "M8 5v14m8-14v14",
  play: "M6 4v16l13-8Z",
  moon: "M21 14A10 10 0 0 1 10 3a9 9 0 1 0 11 11Z",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  brain: "M7 3v3m5-3v3m5-3v3M7 18v3m5-3v3m5-3v3M3 8h3m-3 8h3m12-8h3m-3 8h3M6 6h12v12H6zM10 10h4v4h-4z",
  bolt: "M14 2 4 14h7l-1 8 10-12h-7Z",
  close: "M5 5l14 14m0-14L5 19",
  copy: "M8 8h12v13H8zM4 15V3h12",
  smile: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM8 9v1m8-1v1m-8 5q4 4 8 0",
  folder: "M2 6h8l2 2h10v12H2z",
  arrow: "m9 5 7 7-7 7",
};
const icon = (k) =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
const tabs = {
  home: "首页",
  messages: "消息",
  members: "群友",
  groups: "群聊管理",
  companion: "动态",
  games: "互动游戏",
  knowledge: "知识库",
  chat: "角色设定",
  person: "私聊与权限",
  sliders: "聊天与用量",
  plug: "连接设置",
};
const standalone = (key) => ["home", "members", "messages", "knowledge", "companion", "games"].includes(key);
const hashTab = () => Object.hasOwn(tabs, location.hash.slice(1)) ? location.hash.slice(1) : "home";
let state,
  base,
  status,
  session,
  tab = hashTab(),
  selected = "",
  search = "",
  saving = false,
  offline = false,
  toastId;
const dirty = () => JSON.stringify(state) !== JSON.stringify(base);
const field = (k) => html(state.fields[k]);
const current = () => state.groups.find((g) => g.id === selected);
function toast(msg) {
  $("#toast").textContent = msg;
  $("#toast").classList.add("show");
  clearTimeout(toastId);
  toastId = setTimeout(() => $("#toast").classList.remove("show"), 3500);
}
async function api(route, body) {
  const headers = { "X-Panel": "local" };
  if (body) {
    headers["Content-Type"] = "application/json";
    headers["X-Session"] = state.nonce;
    body.version = state.status.version;
  }
  const res = await fetch("/api/" + route, {
    headers,
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(route === "simulate" || (route === "knowledge" && body?.action === "research") ? 65000 : 14000),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "操作失败");
  return data;
}
const friendly = (e) => (e instanceof TypeError ? "无法连接本地管理服务，请检查启动窗口" : e.message);
function showStatus() {
  const s = status;
  if (s.connected && !offline && !session.checkedNames) void resolveNames(session);
  $("#link").innerHTML =
    `<i class="dot ${s.connected && !offline ? "green" : ""}"></i><span>${offline ? "服务离线" : s.connected ? "NapCat 已连接" : "NapCat 未连接"}</span><b aria-hidden="true">${offline ? "离线" : s.connected ? "QQ" : "未连接"}</b>${icon("arrow")}`;
  $("#preview").textContent = !offline && s.preview && !standalone(tab) ? "本机预览 · " + s.preview : "";
  $("#botName").textContent = base.fields.ALIASES.split(/[,，]/)[0] || "群友";
  $("#mode").textContent = !s.running
    ? s.standby
      ? "待启动"
      : "待配置"
    : s.paused
      ? "已暂停"
      : s.dry
        ? "仅本机预览"
        : "正式发送";
  $("#mode").title = "管理发送模式";
  $("#model").innerHTML = icon("brain") + html(base.fields.OPENAI_MODEL || "未设置模型");
  $("#usage").innerHTML = icon("bolt") + "今日请求 <b>" + (s.used ?? "—") + " / " + s.limit + "</b>";
  const images = $("#imagesUsed");
  if (images) images.textContent = s.imagesUsed ?? "—";
  $("#active").innerHTML = icon("groups") + "启用群聊 <b>" + s.active + "</b>";
  $("#pause").innerHTML = icon(s.paused ? "play" : "pause") + (s.paused ? "恢复聊天" : "暂停聊天");
  $("#quiet").innerHTML = icon("moon") + (s.quiet ? "退出潜水" : "进入潜水");
  $("#quiet").title = "潜水时只关闭主动接话，仍响应呼叫";
  if (!s.running) $("#pause").innerHTML = icon("play") + "启动机器人";
  $("#pause").disabled = offline || s.busy || saving;
  $("#quiet").disabled = offline || !s.running || saving;
  $("footer").hidden = !dirty();
  document.body.classList.toggle("editing", dirty());
  $("#save").textContent = s.standby ? "保存设置" : "保存并应用";
  $("#warning").textContent = offline
    ? "本地管理服务已断开，请检查程序窗口。"
    : s.problem ||
      (s.version !== state.status.version
        ? "其他窗口已保存设置，请刷新本页。"
        : !s.connected
          ? "等待 NapCat 连接。点击右上角检查小号是否已登录，或在「连接设置」核对地址。"
          : s.expired
            ? "已到 API 停用时间，在「聊天与用量」中调整。"
            : s.used >= s.limit
              ? "今日请求已达到上限。"
              : s.paused
                ? "已暂停所有聊天，仍可用管理员指令恢复。"
                : s.quiet
                  ? "潜水中，所有群暂时停止主动接话。"
                  : "");
  const last = s.last;
  const result =
    last &&
    ({
      ok: "生成成功",
      error: "生成失败",
      timeout: "请求超时",
      http_401: "密钥验证失败",
      http_429: "限流或额度不足",
      limit: "触发额度限制",
    }[last.result] ||
      last.result);
  $("#feedback").textContent = saving
    ? "正在应用…"
    : dirty()
      ? "有未保存的更改"
      : last
        ? "最近请求 · " + result + " · " + last.ms + " ms · " + last.tokens + " tokens"
        : "设置已同步";
  $("#mode").title = "管理发送模式 · " + $("#feedback").textContent;
  $("#undo").hidden = !dirty();
  $("#save").disabled = !dirty() || saving || offline || state.status.version !== s.version;
}
function heading(desc, action = "") {
  return `<div class="heading"><div><h2>${tabs[tab]}</h2><p>${desc}</p></div>${action}</div>`;
}
function toggle(label, key, value, desc = "", scope = "field") {
  return `<label class="switch"><span>${label}${desc ? `<small>${desc}</small>` : ""}</span><input role="switch" type="checkbox" data-${scope}="${key}" ${value ? "checked" : ""}><em></em></label>`;
}
function input(label, k, type = "text", hint = "", attrs = "") {
  const secret = type === "password";
  const locked = state.locked.includes(k);
  return `<label class="field">${label}<input type="${type}" data-field="${k}" ${locked ? "disabled" : ""} value="${field(k)}" autocomplete="${secret ? "new-password" : "off"}" ${attrs}>${hint || locked ? `<small>${locked ? "已由 Windows 环境变量指定" : hint}</small>` : ""}</label>`;
}
function options(values, v) {
  return values
    .map(([x, name]) => `<option value="${x}" ${String(v) === x ? "selected" : ""}>${name}</option>`)
    .join("");
}
function section(title, inside, cls = "") {
  return `<section class="sheet ${cls}"><h3>${title}</h3><div class="formgrid">${inside}</div></section>`;
}
const accounts = (k) =>
  state.fields[k]
    .split(/[,，]/)
    .map((x) => x.trim())
    .filter(Boolean);
function people(k, label) {
  const disabled = state.locked.includes(k) ? "disabled" : "";
  return `<div class="field">${label}
 <div class="people">${accounts(k)
   .map(
     (id) =>
       `<button data-drop="${k}" data-qq="${html(id)}" ${disabled} aria-label="移除 ${html(id)}">${html(id)}${icon("close")}</button>`,
   )
   .join("")}</div>
 <div class="entry"><input id="${k}" inputmode="numeric" placeholder="输入一个 QQ 号" ${disabled}><button data-insert="${k}" ${disabled}>添加</button></div>
 ${k === "PRIVATE_QQS" ? `<button data-action="allowOwner" ${disabled}>将主人加入白名单</button>` : ""}</div>`;
}
let unmount;
// 已设置的本地备注优先。只在当前页面补齐缺失的群名，不改配置或接入名单。
async function resolveNames(view) {
  view.checkedNames = true;
  const missing = view.groups.filter(g => !g.name);
  if (!missing.length) return;
  try {
    const { groups } = await api("groups", {});
    if (view !== session) return;
    for (const group of missing) {
      const name = groups.find(entry => entry.id === group.id)?.name;
      if (name) {
        view.names.set(group.id, name);
        group.name = name;
      }
    }
    if (!view.names.size) return;
    navigation(context(), state.groups, selected, true);
    if (tab === "home" && !document.querySelector("dialog[open]")) render();
    if (tab === "groups") {
      roster();
      if (current()) $("#detailName").textContent = session.name(current()) || "QQ群 " + selected;
    }
  } catch {
    // NapCat 未就绪时，群号仍可用。
  }
}
function context() {
  return {api, html, icon, friendly, toast, tabs, tab, goto, session, status, groups: base.groups,
    fields: base.fields, dry: status.dry, selectScope,
    viewHistory: (group, refresh, author) => openHistory({
      api, html, icon, friendly, author, refresh, scope: "g:" + group.id,
      title: group.name || "QQ群 " + group.id, connected: () => status.connected,
    })};
}
function selectScope(scope) {
  session.select(scope);
  if (scope.startsWith("g:")) selected = scope.slice(2);
  navigation(context(), state.groups, selected, true);
}
function render(target = {}) {
  unmount?.();
  unmount = undefined;
  document.body.classList.toggle("messaging", tab === "messages");
  document.body.dataset.page = tab;
  document.title = tabs[tab] + " · 喵聊";
  $(".banner").hidden = tab !== "home";
  navigation(context(), state.groups, selected);
  const F = state.fields;
  const flag = (k, label, desc) => toggle(label, k, F[k] === "true", desc);
  const num = (k, n, min, max, hint = "") =>
    input(n, k, "number", hint, "min=" + min + " max=" + max + " required");
  let content = "";
  if (tab === "groups") {
    if (!current()) selected = state.groups[0]?.id || "";
    navigation(context(), state.groups, selected, true);
    content =
      heading(
        "为每个群单独设置回应方式，只有启用的群会接入。",
        `<button class="primary" data-action="add">${icon("plus")}添加群聊</button>`,
      ) +
      `<div class="workspace"><aside><div class="search">${icon("search")}<input id="search" aria-label="搜索群聊" placeholder="搜索群名或群号" value="${html(search)}"></div><div class="listHeading">我的群聊 <b>${state.groups.length}</b></div><div id="roster"></div></aside><div id="details"></div></div>`;
  } else if (tab === "person") {
    content =
      heading("权限按 QQ 号识别。管理员和主人也需要加入私聊白名单。") +
      section(
        "身份与管理",
        input("主人 QQ 号", "OWNER_QQ", "text", "仅一个账号") + people("ADMIN_QQS", "管理员 QQ 号"),
      ) +
      section(
        "私聊白名单",
        people("PRIVATE_QQS", "允许私聊的 QQ 号 · 留空关闭私聊") +
          flag(
            "OWNER_OUTREACH",
            "允许主动联系主人",
            "09:00 至 17:30 前，有私聊记忆且一天未互动时才会考虑。",
          ),
      );
  } else if (tab === "chat") {
    content =
      heading("在这里调整她的称呼和说话习惯。群内的专属设定可在群聊管理中补充。") +
      section(
        "全局角色",
        input("名字与别名", "ALIASES", "text", "第一个作为默认名字，用逗号分隔其他称呼") +
          `<label class="field">角色提示词<textarea data-persona="yes" maxlength="20000" rows="8">${html(state.persona)}</textarea><small>保存在 persona.md，私聊和所有群共用。</small></label>`,
        "single",
      ) +
      section(
        "自定义表情包",
        `<div><p>所有群共用，单张不超过 2 MiB。表情名称会提供给模型，添加和移出立即生效。</p>
    <div class="entry stickers"><input type="file" aria-label="表情图片" id="sticker" accept="image/png,image/jpeg,image/gif,image/webp"><input id="label" aria-label="表情名称" maxlength="30" placeholder="表情名称，例如 猫猫疑惑"><button data-action="upload">添加表情</button></div><div id="gallery" class="people"></div></div>`,
        "single",
      );
  } else if (tab === "sliders") {
    content =
      heading("群聊和私聊共用每日请求上限，预览和失败请求同样计数。") +
      section(
        "发送与用量",
        flag("DRY_RUN", "只在本机预览", "打开后不向 QQ 发消息，仍会调用模型。") +
          num("DAILY_LIMIT", "每日请求上限 · 次", 0, 100000) +
          num("MAX_OUTPUT_TOKENS", "单次输出上限 · tokens", 128, 2048) +
          `<label class="field">停止调用时间 · 本地<input type="datetime-local" id="stop" step="1" value="${localDate(F.STOP_AT)}"><small>留空表示不按日期停止。</small></label>`,
      ) +
      section(
        "手绘与表情包",
        input("生图模型 ID", "OPENAI_IMAGE_MODEL", "text", "与聊天共用 OpenAI 密钥。可换用 gpt-image-2.6-flare。", "required") +
          num("IMAGE_DAILY_LIMIT", "每日生图上限 · 张", 0, 1000,
            '今天已请求 <b id="imagesUsed"></b> 张。填 0 关闭。原图按日期保存在 data/drawings，已送达的作品可在「消息 → 画册」查看。') +
          flag("AUTO_COLLECT_STICKERS", "自动挑选表情包", "开启图片识别后，群聊候选画作会额外用一次看图请求。适合接话的作品加入共用表情库，私聊和带参考图的作品只存原图。"),
      ) +
      section(
        "群聊默认行为",
        flag("WATCH_GROUP", "主动看群", "有新话题时判断是否接话。") +
          flag("VISION", "图片识别", "直接互动时按需发送缩略图。") +
          flag("DIARY", "日记与梦境", "有互动时 17:00 起整理，提前下线可在下次上线补写。") +
          num("WATCH_LIMIT", "每日看群上限 · 次", 0, 10000) +
          num("WATCH_MIN_MESSAGES", "触发看群的新消息数", 2, 40) +
          num("WATCH_INTERVAL_SECONDS", "看群间隔 · 秒", 60, 86400),
      ) +
      section(
        "消息节奏",
        num("MERGE_MS", "合并消息 · 毫秒", 100, 15000) +
          num("MAX_WAIT_MS", "最长等待 · 毫秒", 100, 30000) +
          num("COOLDOWN_MS", "默认冷却 · 毫秒", 1000, 600000) +
          num("CONTEXT_SECONDS", "续聊有效期 · 秒", 10, 3600, "回复后重新计时，超时不再带入前文和摘要。") +
          num("HISTORY_TURNS", "保留对话轮数", 1, 20, "一问一答算一轮。最多 20 轮，更早的内容自动总结。") +
          num("TIMEOUT_MS", "模型超时 · 毫秒", 1000, 90000),
      );
  } else if (tab === "plug") {
    content =
      heading("更换密钥时填写新值，留空保留当前值。保存连接变更时会自动重连。") +
      section(
        "NapCat · 反向 WebSocket",
        input("机器人小号 QQ", "BOT_QQ", "text", "", "required") +
          num("PORT", "本机监听端口", 1, 65535) +
          `<div>${input("OneBot 连接令牌", "ONEBOT_TOKEN", "password", "需与 NapCat 客户端 Token 相同", "placeholder='" + (state.hasToken ? "已设置 · 输入替换" : "至少 24 位随机字符") + "'")}<button data-action="token" ${state.locked.includes("ONEBOT_TOKEN") ? "disabled" : ""}>生成并复制新令牌</button></div>` +
          `<div class="field">反向连接地址<button id="url" data-action="copy">${icon("copy")}<span>ws://127.0.0.1:${field("PORT")}/onebot</span></button><small>在 NapCat 中选择 Websocket 客户端，格式选 Array。</small></div>`,
      ) +
      section(
        "OpenAI · Responses",
        input("模型 ID", "OPENAI_MODEL", "text", "", "required") +
          `<label class="field">推理强度<select data-field="REASONING_EFFORT">${options(
            [
              ["", "使用模型默认值"],
              ["none", "关闭"],
              ["low", "低"],
              ["medium", "中"],
              ["high", "高"],
            ],
            F.REASONING_EFFORT,
          )}</select></label>` +
          input(
            "OpenAI API Key",
            "OPENAI_API_KEY",
            "password",
            "填写创建时显示的 Secret Key，不能填密钥 ID。",
            "placeholder='" + (state.hasKey ? "已设置 · 输入替换" : "尚未设置") + "'",
          ),
      );
  }
  $("#content").innerHTML = content;
  if (tab === "home") {
    unmount = home($("#content"), context());
  } else if (standalone(tab)) {
    const root = document.createElement("div");
    $("#content").append(root);
    if (tab === "companion" || tab === "games" || tab === "members") root.className = "companion";
    if (!status.running || (tab === "messages" && !status.messages)) {
      root.className = "empty big";
      root.innerHTML = '请先启动机器人。<button data-go="home">返回首页</button>';
    } else {
      import("./" + tab + ".js").then(({ mount }) => {
        if (root.isConnected) unmount = mount(root, context(), target);
      }).catch(() => { root.textContent = "页面加载失败，请刷新页面。"; });
    }
  }
  if (tab === "chat") {
    $("#sticker").onchange = () => {
      $("#label").value =
        $("#sticker")
          .files[0]?.name.replace(/\.[^.]+$/, "")
          .slice(0, 30) || "";
    };
    if (status.running) gallery({});
  }
  if (tab === "groups") {
    roster();
    details();
  }
  document.querySelectorAll("[data-field]").forEach((el) => {
    if (state.locked.includes(el.dataset.field)) el.disabled = true;
  });
  showStatus();
}
function localDate(v) {
  const d = new Date(v);
  if (isNaN(d)) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}
function roster() {
  const items = state.groups.filter((g) =>
    (session.name(g) + " " + g.id).toLowerCase().includes(search.trim().toLowerCase()),
  );
  $("#roster").innerHTML =
    items
      .map(
        (g) =>
          `<button data-id="${g.id}" class="group ${selected === g.id ? "selected" : ""}"><span class="avatar hue${Number(g.id.slice(-2)) % 4}">${icon("groups")}</span><span class="name"><strong>${html(session.name(g) || "QQ群 " + g.id)}</strong><small>${g.id}</small></span><i class="dot ${g.enabled ? "green" : ""}" title="${g.enabled ? "已启用" : "已停用"}"></i></button>`,
      )
      .join("") || `<p class="empty">${search ? "没有匹配的群聊" : "还没有添加群聊"}</p>`;
  const active = $("#roster .selected");
  if (active) {
    const list = $("#roster");
    const row = active.getBoundingClientRect(), box = list.getBoundingClientRect();
    if (row.left < box.left || row.right > box.right) list.scrollLeft += row.left - box.left;
    if (row.top < box.top || row.bottom > box.bottom) list.scrollTop += row.top - box.top;
  }
}
function details() {
  const g = current();
  if (!g) {
    $("#details").innerHTML =
      `<div class="empty big">${icon("chat")}<h3>接入第一个群聊</h3><p>从 NapCat 读取列表，或直接输入群号。</p><button class="primary" data-action="add">添加群聊</button></div>`;
    return;
  }
  const tri = (k, n, f) =>
    `<label class="field">${n}<select data-rule="${k}">${options(
      [
        ["null", "跟随默认 · " + (state.fields[f] === "true" ? "开" : "关")],
        ["true", "开启"],
        ["false", "关闭"],
      ],
      g[k],
    )}</select></label>`;
  $("#details").innerHTML =
    `<div class="detailHead"><div><h3 id="detailName">${html(session.name(g) || "QQ群 " + g.id)}</h3><p>群号 ${g.id}</p></div>${toggle("启用群聊", "enabled", g.enabled, "", "rule")}</div>
 ${session.enabled(g.id) ? `<div class="groupLinks">
 <button data-go="messages">${icon("messages")}群消息</button>
 <button data-go="members">${icon("members")}群友</button>
 <button data-go="companion">${icon("companion")}动态</button></div>` : ""}
 <div class="formgrid">
 <label class="field">群备注<input data-rule="name" maxlength="60" placeholder="仅在本机显示" value="${html(g.name)}"></label>
 <label class="field">群内称呼<input data-rule="aliases" maxlength="160" placeholder="${field("ALIASES")}" value="${html(g.aliases)}"></label>
 </div>
 <h4>触发方式</h4>
 <div class="triggers">${[
   ["at", "@ 机器人"],
   ["poke", "戳一戳"],
   ["named", "叫名字"],
   ["quote", "引用和自然续聊"],
 ]
   .map(
     ([k, n]) =>
       `<label><input type="checkbox" data-rule="${k}" ${g[k] ? "checked" : ""}><span>${icon("check")}${n}</span></label>`,
   )
   .join("")}</div>
 <div class="formgrid options">${tri("watch", "主动接话", "WATCH_GROUP")}${tri("vision", "看图", "VISION")}${tri("diary", "日记", "DIARY")}
 <label class="field">冷却 · 秒<input type="number" min="1" max="600" step="0.001" data-rule="cooldown" value="${g.cooldown ? g.cooldown / 1000 : ""}" placeholder="${Number(state.fields.COOLDOWN_MS) / 1000}"></label></div>
 ${toggle("允许群友约画", "drawing", g.drawing !== false, "每日生图上限在「聊天与用量」里设置。", "rule")}
 <label class="field">本群专属设定<textarea data-rule="prompt" rows="2" maxlength="1500" placeholder="可选，例如只聊已播出的剧情，别剧透">${html(g.prompt)}</textarea></label>
 <div class="detailEnd"><span>${icon("smile")}本群心情　${status.groupStats[g.id]?.mood ?? "—"}</span><button data-action="diary">本群日记</button><button data-action="remove">${icon("trash")}移除群聊</button></div>`;
}

function change(el) {
  if (standalone(tab)) return;
  const key = el.dataset.field,
    rule = el.dataset.rule;
  if (el.id === "search") {
    search = el.value;
    roster();
    return;
  }
  if (key) {
    state.fields[key] = el.type === "checkbox" ? String(el.checked) : el.value;
    if (key === "PORT") $("#url span").textContent = "ws://127.0.0.1:" + el.value + "/onebot";
  } else if (el.dataset.persona) state.persona = el.value;
  else if (el.id === "stop") state.fields.STOP_AT = el.value ? new Date(el.value).toISOString() : "";
  else if (rule) {
    const g = current();
    g[rule] =
      el.type === "checkbox"
        ? el.checked
        : el.tagName === "SELECT"
          ? JSON.parse(el.value)
          : rule === "cooldown"
            ? el.value
              ? Math.round(Number(el.value) * 1000)
              : null
            : el.value;
    if (rule === "name") $("#detailName").textContent = session.name(g) || "QQ群 " + g.id;
    if (rule === "name" || rule === "enabled") navigation(context(), state.groups, selected, true);
    roster();
  }
  showStatus();
}
$("#content").addEventListener("input", (e) => change(e.target));
function validPage() {
  for (const el of $("#content").querySelectorAll("input,select,textarea")) {
    if (!el.reportValidity()) return false;
  }
  return true;
}
function goto(k, target = {}, fromHistory = false) {
  if (saving || !session || !Object.hasOwn(tabs, k)) return false;
  if (standalone(k) && dirty()) {
    toast("请先保存或放弃设置更改，再打开" + tabs[k]);
    return false;
  }
  if (!standalone(tab) && tab !== "plug" && !validPage()) return false;
  if (session.sending) {
    toast("正在处理这条消息，请稍后切换");
    return false;
  }
  if (tab === k && !Object.keys(target).length) return true;
  if (target.scope) {
    if (!session.select(target.scope)) return false;
    selected = session.id;
  } else if (["home", "groups", "members"].includes(k) && session.id) {
    session.select("g:" + session.id);
  }
  if (k === "groups") {
    selected = target.config || session.id || selected;
    search = "";
  }
  if (!fromHistory && tab !== k) history.pushState(null, "", "#" + k);
  tab = k;
  render(target);
  window.scrollTo(0, 0);
  return true;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-tab],[data-go]");
  if (!b || !session) return;
  $("#moreMenu").close();
  goto(b.dataset.tab || b.dataset.go);
});
$("#currentScope").onchange = e => {
  const scope = e.target.value;
  if (tab === "groups" && scope.startsWith("g:") && !session.enabled(scope.slice(2))) {
    if (validPage()) {
      selected = scope.slice(2);
      search = "";
      render();
    }
  } else if (!goto(tab, { scope })) navigation(context(), state.groups, selected, true);
};
window.addEventListener("hashchange", () => {
  if (!session) return;
  if (document.querySelector("dialog[open]") || !goto(hashTab(), {}, true))
    history.replaceState(null, "", "#" + tab);
});
$("#quickFind").onclick = () => quickSearch(context());
document.addEventListener("keydown", e => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k" || e.isComposing || !session) return;
  e.preventDefault();
  if (!saving && !document.querySelector("dialog[open]")) quickSearch(context());
});
$("#mode").onclick = () => goto("sliders");
let openingNapCat = false;
$("#link").onclick = async (event) => {
  if (!status?.napcatWeb || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (openingNapCat) return;
  openingNapCat = true;
  toast("正在打开 NapCat 管理页…");
  try {
    await api("napcat", {});
    toast("已请求用默认浏览器打开 NapCat");
  } catch (err) {
    toast(friendly(err));
  } finally {
    openingNapCat = false;
  }
};
const dialog = $("#dialog");
function openAdd() {
  dialog.innerHTML = `<div class="modalHead"><h2>添加群聊</h2><button aria-label="关闭" id="close">${icon("close")}</button></div>
 <p>新群默认关闭。勾选启用并保存后，机器人才会响应。</p>
 <div class="modalFields"><label class="field">QQ群号<input id="newId" inputmode="numeric" placeholder="输入群号"></label><label class="field">群备注<input id="newName" maxlength="60" placeholder="选填"></label></div>
 <button id="fetchList">${icon("groups")}从 NapCat 选择</button><div id="choices"></div><p id="addError" role="alert"></p>
 <div class="modalFoot"><button id="cancel">取消</button><button class="primary" id="confirm">添加到列表</button></div>`;
  dialog.showModal();
  $("#cancel").onclick = $("#close").onclick = () => dialog.close();
  $("#fetchList").onclick = async () => {
    const b = $("#fetchList");
    b.disabled = true;
    b.textContent = "读取中…";
    try {
      const data = await api("groups", {});
      if (!dialog.open || !b.isConnected) return;
      $("#choices").innerHTML =
        data.groups
          .map(
            (g) =>
              `<button type="button" data-choice="${g.id}" ${state.groups.some((r) => r.id === g.id) ? "disabled" : ""}><strong>${html(g.name)}</strong><small>${g.id}</small></button>`,
          )
          .join("") || "暂时没有可选群聊";
      $("#choices").onclick = (e) => {
        const row = e.target.closest("button");
        if (row) {
          $("#newId").value = row.dataset.choice;
          $("#newName").value = row.querySelector("strong").textContent;
        }
      };
    } catch (err) {
      if (b.isConnected) $("#addError").textContent = friendly(err);
    } finally {
      b.disabled = false;
      b.textContent = "重新读取群列表";
    }
  };
  $("#confirm").onclick = () => {
    const id = $("#newId").value.trim();
    if (!/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(Number(id))) {
      $("#addError").textContent = "请填写有效的数字群号";
      return;
    }
    if (state.groups.some((g) => g.id === id)) {
      $("#addError").textContent = "该群已存在";
      return;
    }
    state.groups.push({
      id,
      name: $("#newName").value.trim(),
      aliases: "",
      prompt: "",
      at: true,
      poke: true,
      named: true,
      quote: true,
      drawing: true,
      watch: null,
      vision: null,
      diary: null,
      cooldown: null,
      enabled: false,
    });
    selected = id;
    search = "";
    dialog.close();
    render();
    toast("已添加到草稿，新群默认关闭");
  };
}
async function gallery(data) {
  const box = $("#gallery");
  try {
    const { files } = await api("stickers", data);
    box.innerHTML =
      files
        .map(
          (name) =>
            `<button data-archive="${html(name)}" title="移出图库">${html(name)}${icon("close")}</button>`,
        )
        .join("") || "还没有表情包。可以上传图片，也可以在消息中打开手绘图收藏。";
    if (data.action === "add" && box.isConnected) {
      $("#sticker").value = "";
      $("#label").value = "";
      toast("已加入表情库");
    }
  } catch (err) {
    toast(friendly(err));
  }
}
$("#content").onclick = async (e) => {
  const b = e.target.closest("button");
  if (!b || standalone(tab)) return;
  if (b.dataset.archive && confirm("移出表情库？原文件将保留在 stickers/archive。"))
    await gallery({ action: "archive", name: b.dataset.archive });
  if (b.dataset.action === "upload") {
    const file = $("#sticker").files[0],
      name = $("#label").value.trim();
    if (!file || !name || file.size > 2097152) return toast("请填写名称，选择 2 MiB 以内的图片");
    const reader = new FileReader();
    reader.onload = () => gallery({ action: "add", name, image: reader.result.split(",")[1] });
    reader.readAsDataURL(file);
  }
  const key =
    b.dataset.drop || b.dataset.insert || (b.dataset.action === "allowOwner" ? "PRIVATE_QQS" : "");
  if (key) {
    const id =
      b.dataset.qq ||
      (b.dataset.action === "allowOwner" ? state.fields.OWNER_QQ : $("#" + key).value).trim();
    if (!/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(Number(id)))
      return toast("请先填写有效的 QQ 号");
    const ids = new Set(accounts(key));
    if (b.dataset.drop) ids.delete(id);
    else ids.add(id);
    state.fields[key] = [...ids].join(",");
    render();
    return;
  }
  if (b.dataset.action === "token") {
    if (state.hasToken && !confirm("保存新令牌后需要同步更新 NapCat 客户端。继续生成吗？")) return;
    try {
      const value = Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) =>
        v.toString(16).padStart(2, "0"),
      ).join("");
      await navigator.clipboard.writeText(value);
      state.fields.ONEBOT_TOKEN = value;
      render();
      toast("已复制新令牌，请同步到 NapCat 并保存设置");
    } catch {
      toast("无法写入剪贴板，请检查浏览器权限");
    }
  }
  if (b.dataset.action === "diary") {
    dialog.innerHTML = `<div class="modalHead"><h2>本群日记</h2><button id="close" aria-label="关闭">${icon("close")}</button></div><input type="date" id="day" aria-label="日记日期"><p id="entry"></p><p id="dream"></p>`;
    $("#close").onclick = () => dialog.close();
    dialog.showModal();
    const day = $("#day"),
      entry = $("#entry"),
      dream = $("#dream");
    day.onchange = async () => {
      try {
        const data = await api("diary", { id: selected, date: day.value });
        day.value = data.date;
        entry.textContent = data.diary?.entry || "这天还没有写日记。";
        dream.textContent = data.diary?.dream ? "梦境（虚构） · " + data.diary.dream : "";
      } catch (err) {
        entry.textContent = friendly(err);
      }
    };
    day.onchange();
  }
  if (tab === "groups" && b.dataset.id && validPage()) {
    selected = b.dataset.id;
    selectScope("g:" + selected);
    roster();
    details();
  }
  if (b.dataset.action === "add" && validPage()) openAdd();
  if (b.dataset.action === "remove" && confirm("从接入名单移除这个群？保存后生效，历史记忆会保留。")) {
    state.groups = state.groups.filter((g) => g.id !== selected);
    selected = "";
    render();
  }
  if (b.dataset.action === "copy") {
    try {
      await navigator.clipboard.writeText($("#url span").textContent);
      toast("已复制反向连接地址");
    } catch {
      toast("请手动复制地址");
    }
  }
};
async function control(action, value) {
  try {
    status = await api("control", { action, value });
    showStatus();
    toast(
      action === "pause"
        ? value
          ? "聊天已暂停"
          : "聊天已恢复"
        : value
          ? "已暂停主动接话"
          : "已退出潜水",
    );
  } catch (err) {
    toast(friendly(err));
  }
}
$("#pause").onclick = async () => {
  if (status.running) return control("pause", !status.paused);
  if (dirty()) return toast("请先保存或放弃更改");
  if (!status.dry && !confirm("即将按已保存的设置启用正式发送，确认启动吗？")) return;
  try {
    status = await api("start", {});
    render();
    toast("机器人已启动");
  } catch (err) {
    toast(friendly(err));
  }
};
$("#quiet").onclick = () => control("quiet", !status.quiet);
$("#undo").onclick = () => {
  state = structuredClone(base);
  search = "";
  if (!current()) selected = session.id;
  render();
};
async function load(data) {
  const next = await openSession(data, session, selected);
  session = next;
  selected = session.id || data.groups[0]?.id || "";
  document.querySelectorAll("dialog[open]").forEach(d => d.close());
  state = data;
  base = structuredClone(data);
  status = data.status;
  offline = false;
  if (!status.running && !status.standby) {
    tab = "plug";
    history.replaceState(null, "", "#plug");
  }
  render();
}
$("#save").onclick = async () => {
  if (!validPage()) return;
  const newly = state.groups.filter((g) => g.enabled && !base.groups.find((b) => b.id === g.id)?.enabled);
  const live = state.fields.DRY_RUN === "false";
  if (
    live &&
    (base.fields.DRY_RUN !== "false" ||
      newly.length ||
      state.fields.PRIVATE_QQS !== base.fields.PRIVATE_QQS) &&
    !confirm(
      "正式模式会真实发送 QQ 消息。" +
        (newly.length ? "本次启用群号 " + newly.map((g) => g.id).join("、") + "。" : "") +
        "确认应用吗？",
    )
  )
    return;
  saving = true;
  showStatus();
  $("#content").inert = true;
  $("#undo").disabled = true;
  $("#nav").inert = true;
  try {
    const data = await api("save", {
      fields: state.fields,
      groups: state.groups,
      persona: state.persona,
    });
    await load(data);
    toast(status.standby ? "已保存，启动后生效" : "已保存并应用");
  } catch (e) {
    toast(friendly(e));
  } finally {
    saving = false;
    $("#content").inert = false;
    $("#undo").disabled = false;
    $("#nav").inert = false;
    showStatus();
  }
};
window.onbeforeunload = (e) => {
  if (state && dirty()) {
    e.preventDefault();
    e.returnValue = true;
  }
};
try {
  await load(await api("settings"));
  setInterval(async () => {
    if (saving || document.hidden) return;
    const v = state.status.version;
    try {
      const next = await api("status");
      if (saving || v !== state.status.version) return;
      if (next.version !== v && !dirty()) {
        await load(await api("settings"));
        return;
      }
      offline = false;
      status = next;
    } catch {
      offline = true;
    }
    showStatus();
  }, 3500);
} catch (e) {
  $("#feedback").textContent = friendly(e);
  $("#warning").textContent = "加载失败，请刷新页面或重新启动本地管理程序。";
}
