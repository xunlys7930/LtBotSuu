export function mount(root, { api, friendly, html, icon, toast, session, selectScope, goto }) {
  root.className = "inbox" + (session.scope ? " open-room" : "");
  root.innerHTML = `
    <div class="contacts">
      <div class="inbox-title"><h2>消息</h2><small id="roomCount"></small></div>
      <div class="search">${icon("search")}<input type="search" aria-label="搜索会话" placeholder="搜索群聊、昵称或号码"></div>
      <div class="contacts-list"></div>
      <small class="privacy">文字记录保存在本机，可按会话清空</small>
    </div>
    <div class="conversation">
      <div class="room-bar">
        <button id="backRooms" aria-label="返回会话">${icon("back")}</button>
        <div class="name"><strong></strong><small></small></div>
        <button id="showMembers" aria-label="查看本群群友" title="查看本群群友" hidden>${icon("members")}</button>
        <button id="history" disabled>历史</button>
        <button id="takeover" disabled>接管会话</button>
      </div>
      <div class="timeline" role="log" aria-label="聊天消息"></div>
      <div class="composer">
        <div class="tools">
          <button id="pickArt" aria-label="表情包" title="表情包">${icon("smile")}</button>
          <button id="pickPhoto" aria-label="发送图片" title="选择图片，限 2 MiB">${icon("photo")}</button>
          <button id="openAlbum" aria-label="画册" title="查看当前会话的手绘作品">画册</button>
          <input type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif">
          <small id="delivery"></small>
        </div>
        <div class="tray" hidden></div>
        <div class="attachment" hidden></div>
        <textarea rows="2" maxlength="1000" aria-label="消息内容" placeholder="输入消息"></textarea>
        <div class="send-row"><small></small><button class="primary" id="sendNow" disabled></button></div>
      </div>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const list = $(".contacts-list"),
    log = $(".timeline"),
    box = $("textarea"),
    tray = $(".tray");
  const send = $("#sendNow"),
    hold = $("#takeover"),
    file = $("input[type=file]");
  const drafts = session.drafts,
    seen = new Map();
  const time = (t) =>
    new Date(t).toDateString() === new Date().toDateString()
      ? new Date(t).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })
      : new Date(t).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
  let current = session.scope,
    initial = true,
    rooms = [],
    data,
    room,
    pending = false,
    reading = false,
    disposed = false;
  let epoch = 0,
    listKey = "",
    lastLines = "",
    pick = 0;
  const request = (action, payload = {}) => api("messages", { scope: current, action, ...payload });
  const avatar = (key) =>
    `<span class="avatar hue${Number(key.slice(2).slice(-2)) % 4}">${icon(key.startsWith("g:") ? "groups" : "person")}</span>`;
  function contacts() {
    const filter = $("input[type=search]").value.toLowerCase().trim();
    const next =
      rooms
        .filter((r) => (r.name + " " + r.scope.slice(2)).toLowerCase().includes(filter))
        .map((r) => {
          const last = r.last,
            unread = last && last.from === "member" && seen.has(r.scope) && seen.get(r.scope) < last.id;
          const summary = last
            ? (last.from === "member" && r.scope.startsWith("p:") ? "" : last.name + "：") +
              (last.text || "[图片]")
            : (r.scope.startsWith("g:") ? "群聊" : "私聊") + " · " + r.scope.slice(2);
          return `<button data-scope="${r.scope}" class="group ${current === r.scope ? "selected" : ""}">
        ${avatar(r.scope)}<span class="name"><strong>${html(r.name)}</strong><small>${html(summary)}</small></span>
        <span class="stamp">${last ? time(last.time) : ""}${r.manual ? "<b>手动</b>" : ""}${unread ? '<i aria-label="有新消息"></i>' : ""}</span>
      </button>`;
        })
        .join("") ||
      `<p class="empty">${filter ? "没有匹配的会话" : "启用群聊或添加私聊白名单后，会话将出现在这里。"}</p>`;
    if (next !== listKey) {
      list.innerHTML = next;
      listKey = next;
    }
    $("#roomCount").textContent = rooms.length + " 个会话";
  }
  function controls() {
    const manual = !!room?.manual;
    const enabled = manual && !pending && (data?.connected || data?.dry);
    hold.disabled = pending || !room;
    $("#history").disabled = pending || !room;
    $("#openAlbum").disabled = pending || !room;
    $("#openAlbum").hidden = !!data?.dry;
    hold.textContent = manual ? "结束接管" : "接管会话";
    hold.classList.toggle("held", manual);
    box.disabled = !room || pending;
    box.placeholder = manual ? "输入消息，也可以粘贴图片" : "可先写草稿，接管此会话后发送";
    $("#delivery").textContent = data?.dry
      ? "仅本机预览"
      : !data?.connected
        ? "NapCat 未连接"
        : "正式发送";
    $(".send-row small").textContent = manual ? "Ctrl + Enter 发送" : "接管后仅暂停此会话的自动回复";
    for (const el of [$("#pickArt"), $("#pickPhoto")]) el.disabled = !room || pending;
    send.disabled = !enabled || (!box.value.trim() && !drafts.get(current)?.media);
    const caption = pending ? "处理中" : data?.dry ? "预览" : "发送";
    if (send.textContent !== caption) send.innerHTML = icon("send") + caption;
  }
  function drawingForm(d, drawing, scope, id) {
    const form = document.createElement("form");
    form.className = "save-drawing";
    form.innerHTML = '<div class="entry"><input aria-label="表情名称" maxlength="30" required>' +
      '<button type="submit" class="primary">存为表情包</button></div><small role="status"></small>';
    const name = form.querySelector("input"), submit = form.querySelector("button");
    const hint = form.querySelector("small");
    name.value = drawing.label;
    const help = (drawing.archived ? "原图已存入画册。" : "原图存档失败，当前只能从缓存收藏。") +
      "表情库由所有群聊和私聊共用。";
    hint.textContent = help;
    name.oninput = () => {
      hint.textContent = help;
      submit.disabled = !name.value.trim();
    };
    function stored(label) {
      name.value = label;
      name.disabled = submit.disabled = true;
      submit.textContent = drawing.automatic ? "已自动收藏" : "已收藏";
      hint.textContent = "已存入共用表情库，可在「角色设定」中移出。" + (drawing.archived ? "移出后原图仍在画册。" : "");
    }
    if (drawing.saved) stored(drawing.saved);
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!name.value.trim() || submit.disabled) return;
      name.disabled = submit.disabled = true;
      try {
        const result = await request("saveDrawing", { scope, id, name: name.value.trim(), dry: false });
        drawing.saved = result.saved;
        drawing.automatic = result.automatic;
        stored(result.saved);
      } catch (err) {
        hint.textContent = friendly(err);
        name.disabled = submit.disabled = false;
        name.focus();
      }
    };
    d.append(form);
  }
  function photoDialog() {
    const d = document.querySelector("#dialog");
    d.classList.add("drawing-dialog");
    d.onclose = () => {
      d.classList.remove("drawing-dialog", "album-dialog");
      d.replaceChildren();
      d.onclose = null;
    };
    return d;
  }
  function showPhoto(url, drawing, scope, id, back) {
    const d = photoDialog();
    d.classList.remove("album-dialog");
    d.innerHTML = '<div class="modalHead"><h3></h3><button aria-label="关闭">' + icon("close") +
      '</button></div><img class="full-photo" alt="消息图片">';
    const title = d.querySelector("h3"), img = d.querySelector("img");
    title.textContent = drawing?.label || "图片";
    img.src = url;
    img.alt = drawing?.label || "消息图片";
    d.querySelector("button").onclick = () => d.close();
    if (back) {
      const returnButton = document.createElement("button");
      returnButton.innerHTML = icon("back") + "画册";
      returnButton.onclick = back;
      title.before(returnButton);
    }
    if (drawing?.archived) {
      const download = document.createElement("a");
      download.className = "download-art";
      download.textContent = "下载原图";
      download.download = drawing.label + "." + (url.match(/^data:image\/(png|webp);/)?.[1] || "jpg");
      download.href = url;
      img.after(download);
    }
    if (drawing) drawingForm(d, drawing, scope, id);
    if (!d.open) d.showModal();
    d.scrollTop = 0;
    d.querySelector("button").focus();
  }
  async function openDrawing(button, scope, id, back) {
    button.disabled = true;
    try {
      const result = await request("picture", { scope, id, original: true });
      if (!disposed && button.isConnected && scope === current)
        showPhoto(result.url, result.drawing, scope, id, back);
    } catch (err) {
      if (button.isConnected) toast(friendly(err));
    } finally { button.disabled = false; }
  }
  $("#openAlbum").onclick = () => {
    hideTray();
    const scope = current, d = photoDialog(), pages = [undefined];
    async function showPage() {
      d.classList.add("album-dialog");
      d.innerHTML = '<div class="modalHead"><h3>画册</h3><button aria-label="关闭">' + icon("close") +
        '</button></div><p class="album-caption"></p><div class="album-grid"></div><div class="album-nav"></div>';
      const grid = d.querySelector(".album-grid"), caption = d.querySelector(".album-caption");
      caption.textContent = "正在翻开画册…";
      d.querySelector("button").onclick = () => d.close();
      if (!d.open) d.showModal();
      d.scrollTop = 0;
      try {
        const { items, more } = await request("album", { scope, before: pages.at(-1) });
        if (disposed || !grid.isConnected || scope !== current) return;
        caption.textContent = items.length ? "当前会话的手绘作品，点开可下载原图或收藏表情。" :
          "这个会话还没有作品。画好并发出的图会出现在这里。";
        for (const art of items) {
          const item = document.createElement("button");
          item.innerHTML = '<img alt=""><b></b><small></small>';
          const img = item.querySelector("img");
          if (art.thumbnail) img.src = art.thumbnail;
          else { img.alt = "未找到原图"; item.disabled = true; }
          item.querySelector("b").textContent = art.label;
          const state = art.automatic ? "自动收藏" : art.saved ? "已收藏" : "";
          item.querySelector("small").textContent = new Date(art.time).toLocaleDateString("zh-CN",
            { month: "numeric", day: "numeric" }) + (state ? " · " + state : "");
          item.onclick = () => openDrawing(item, scope, art.id, showPage);
          grid.append(item);
        }
        const turn = (name, move) => {
          const b = document.createElement("button");
          b.textContent = name;
          b.onclick = () => { move(); showPage(); };
          d.querySelector(".album-nav").append(b);
        };
        if (pages.length > 1) turn("上一页", () => pages.pop());
        if (more && items.length) turn("更早作品", () => pages.push(items.at(-1).id));
      } catch (err) { caption.textContent = friendly(err); }
    }
    showPage();
  };
  function renderLines(lines) {
    const key = current + "|" + lines.map((x) => x.id + (x.image ? "i" : "")).join(",");
    if (lastLines === key) return;
    const bottom = !lastLines || log.scrollHeight - log.scrollTop - log.clientHeight < 70;
    lastLines = key;
    const existing = new Map(
      Array.from(log.querySelectorAll("[data-line]"), (el) => [el.dataset.line, el]),
    );
    const nodes = lines.map((x) => {
      const id = x.id + (x.image ? "i" : "");
      if (existing.has(id)) return existing.get(id);
      const el = document.createElement("div");
      const out = x.from !== "member";
      el.className = "line" + (out ? " outgoing" : "");
      el.dataset.line = id;
      const who = x.author && current.startsWith("g:")
        ? `<button class="sender" data-author="${html(x.author)}" title="查看群友档案">${html(x.name)}</button>` : html(x.name);
      el.innerHTML =
        `<div class="byline">${who}${x.from === "bot" ? " · 自动" : ""}${x.preview ? " · 预览" : ""}<time>${time(x.time)}</time></div>` +
        (x.text ? `<div class="bubble">${html(x.text)}</div>` : "");
      if (x.image) {
        const btn = document.createElement("button");
        btn.className = "msg-image";
        btn.innerHTML = icon("photo") + "查看图片";
        const scope = current;
        let drawing;
        btn.onclick = async () => {
          if (btn.querySelector("img")) {
            if (drawing?.archived) await openDrawing(btn, scope, x.id);
            else showPhoto(btn.querySelector("img").src, drawing, scope, x.id);
            return;
          }
          btn.disabled = true;
          try {
            const res = await request("picture", { id: x.id, scope });
            if (disposed || scope !== current || !btn.isConnected) return;
            const pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 90;
            const img = new Image();
            drawing = res.drawing;
            if (drawing) btn.setAttribute("aria-label", "查看手绘图或存为表情包");
            img.alt = "消息图片";
            img.onload = () => {
              if (pinned) log.scrollTop = log.scrollHeight;
            };
            img.src = res.url;
            btn.replaceChildren(img);
          } catch (err) {
            if (btn.isConnected) btn.textContent = friendly(err);
          } finally {
            btn.disabled = false;
          }
        };
        el.append(btn);
        if (out && x.id >= lines.at(-1).id - 12)
          queueMicrotask(() => {
            if (el.isConnected) btn.click();
          });
      }
      return el;
    });
    log.replaceChildren(...nodes);
    if (!nodes.length)
      log.innerHTML = `<div class="waiting"><img src="/cat.svg" alt=""><h3>${room ? "还没有消息" : "暂无会话"}</h3><p>${room ? "点击右上角「历史」，可以从 QQ 补取最近的消息。" : "请先启用群聊或添加私聊白名单。"}</p></div>`;
    if (bottom) log.scrollTop = log.scrollHeight;
  }
  function paint(next) {
    data = next;
    if (next.more === undefined) $(".privacy").textContent = "请重启喵聊以启用历史记录";
    rooms = data.rooms;
    for (const r of rooms) {
      if (r.scope.startsWith("g:")) r.name = session.names.get(r.scope.slice(2)) || r.name;
    }
    current = data.selected;
    room = rooms.find((r) => r.scope === current);
    for (const r of rooms) if (!seen.has(r.scope)) seen.set(r.scope, r.last?.id || 0);
    if (room && (!matchMedia("(max-width: 700px)").matches || root.classList.contains("open-room")))
      seen.set(current, room.last?.id || 0);
    contacts();
    $(".room-bar strong").textContent = room?.name || "消息";
    $("#showMembers").hidden = !room || !current.startsWith("g:");
    $(".room-bar small").textContent = room
      ? (current.startsWith("g:") ? "群聊 " : "私聊 ") +
        current.slice(2) +
        " · " +
        (room.manual ? "手动接管中" : data.paused ? "全局已暂停" : data.bot + " 自动回复")
      : "";
    renderLines(data.lines);
    controls();
  }
  async function read() {
    if (pending || disposed || reading || document.hidden) return;
    reading = true;
    const n = epoch;
    try {
      const result = await request("read");
      if (!disposed && n === epoch) {
        paint(result);
        if (initial && room) {
          initial = false;
          if (current !== session.scope) selectScope(current);
          box.value = drafts.get(current)?.text || "";
          attach(drafts.get(current)?.media);
          list.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
        }
      }
    } catch (err) {
      if (!disposed && n === epoch) {
        $("#delivery").textContent = friendly(err);
        send.disabled = hold.disabled = true;
      }
    } finally {
      reading = false;
    }
  }
  function attach(media) {
    const draft = drafts.get(current) || {};
    draft.media = media;
    drafts.set(current, draft);
    const el = $(".attachment");
    el.hidden = !media;
    el.innerHTML = media
      ? `<img alt="待发图片"><span>${html(media.sticker || "图片")}</span><button aria-label="移除图片">${icon("close")}</button>`
      : "";
    if (media) {
      el.querySelector("img").src = media.url;
      el.querySelector("button").onclick = () => attach(null);
    }
    controls();
  }
  function hideTray() {
    pick++;
    tray.hidden = true;
    tray.replaceChildren();
  }
  $("#showMembers").onclick = () => goto("members", { scope: current });
  log.onclick = e => {
    const user = e.target.closest("[data-author]")?.dataset.author;
    if (user) goto("members", { scope: current, user });
  };
  list.onclick = (e) => {
    const btn = e.target.closest("[data-scope]");
    if (!btn || pending) return;
    root.classList.add("open-room");
    const scope = btn.dataset.scope;
    if (current === scope) {
      seen.set(scope, room.last?.id || 0);
      contacts();
      return;
    }
    epoch++;
    hideTray();
    selectScope(scope);
    lastLines = "";
    paint({ ...data, selected: scope, lines: [] });
    box.value = drafts.get(current)?.text || "";
    attach(drafts.get(current)?.media);
    reading = false;
    read();
  };
  $("#backRooms").onclick = () => {
    hideTray();
    root.classList.remove("open-room");
  };
  $("input[type=search]").oninput = contacts;
  box.oninput = () => {
    drafts.set(current, { ...drafts.get(current), text: box.value });
    controls();
  };
  box.onkeydown = (e) => {
    if (!e.isComposing && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      send.click();
    }
  };
  async function action(kind, payload) {
    if (pending || !room) return;
    session.sending = pending = true;
    epoch++;
    hideTray();
    controls();
    try {
      const next = await request(kind, payload);
      if (disposed) return;
      if (kind === "send") {
        box.value = "";
        attach(null);
        drafts.delete(current);
        log.scrollTop = log.scrollHeight;
      }
      paint(next);
    } catch (err) {
      toast(friendly(err));
    } finally {
      session.sending = pending = false;
      if (!disposed) {
        controls();
        read();
      }
    }
  }
  hold.onclick = () => action("takeover", { manual: !room.manual });
  $("#history").onclick = () => {
    if (data.more === undefined) return toast("请重启喵聊以启用历史记录");
    hideTray();
    openHistory({ api, html, icon, friendly, scope: current, title: room.name,
      connected: () => !!data.connected, refresh: read });
  };
  send.onclick = () => {
    const media = drafts.get(current)?.media;
    const payload = { text: box.value, dry: data.dry };
    if (media?.sticker) payload.sticker = media.sticker;
    else if (media) payload.image = media.url.split(",")[1];
    action("send", payload);
  };
  function upload(image) {
    if (!image || !room || pending) return;
    if (image.size > 2097152 || !/^image\/(png|jpeg|webp|gif)$/.test(image.type))
      return toast("请选择 2 MiB 以内的图片");
    hideTray();
    const reader = new FileReader(),
      n = pick;
    reader.onload = () => {
      if (n === pick && !disposed) attach({ url: reader.result });
    };
    reader.onerror = () => toast("图片读取失败");
    reader.readAsDataURL(image);
  }
  $("#pickPhoto").onclick = () => file.click();
  file.onchange = () => {
    upload(file.files[0]);
    file.value = "";
  };
  box.onpaste = (e) => {
    if (e.clipboardData.files.length) {
      e.preventDefault();
      upload(e.clipboardData.files[0]);
    }
  };
  $("#pickArt").onclick = async () => {
    if (!tray.hidden) return hideTray();
    const n = ++pick;
    tray.hidden = false;
    tray.textContent = "正在读取表情…";
    try {
      const { labels } = await request("art");
      if (n !== pick) return;
      tray.textContent = labels.length ? "" : "请在角色设定中添加表情包";
      for (const label of labels) {
        if (n !== pick) return;
        const { url } = await request("art", { label });
        if (n !== pick) return;
        const b = document.createElement("button"),
          img = new Image();
        img.src = url;
        img.alt = label;
        b.title = label;
        b.append(img);
        b.onclick = () => {
          hideTray();
          attach({ url, sticker: label });
          box.focus();
        };
        tray.append(b);
      }
    } catch (err) {
      if (n === pick) toast(friendly(err));
    }
  };
  root.onkeydown = (e) => {
    if (e.key === "Escape") hideTray();
  };
  controls();
  read();
  const timer = setInterval(read, 1600);
  return () => {
    disposed = true;
    document.querySelector("#dialog.history-modal, #dialog.drawing-dialog")?.close();
    hideTray();
    clearInterval(timer);
  };
}

// 历史窗口始终绑定打开时的会话，关闭后留在原来的页面和滚动位置。
export function openHistory({ api, html, icon, friendly, scope, title, author, connected, refresh }) {
  const d = document.querySelector("#dialog");
  const request = (action, payload = {}) => api("messages", { scope, action, ...payload });
  d.classList.add("history-modal");
  d.innerHTML = `<div class="modalHead"><h2>聊天记录</h2><button aria-label="关闭">${icon("close")}</button></div>
  <p class="history-name">${html(title)} · ${scope.startsWith("g:") ? "群" : "QQ"} ${scope.slice(2)}</p>
  ${author ? `<p class="byAuthor">只看 ${html(author.name)}（${html(author.id)}）的发言 · 仅含已确认账号的记录</p>` : ""}
  <form class="history-search">
    <div class="search">${icon("search")}<input type="search" placeholder="搜索消息或昵称" aria-label="搜索消息或昵称" maxlength="100" autocomplete="off"></div>
    <button class="primary">搜索</button><button type="button" id="resetHistory">重置</button>
    <div class="history-dates">
      <input type="date" aria-label="开始日期" id="historyFrom"><span>至</span><input type="date" aria-label="结束日期" id="historyTo">
    </div>
  </form>
  <div class="history-meta"><strong id="countHistory"></strong><button id="clearLocal">清空本地记录</button></div>
  <div class="history-body"></div>
  <div class="history-tools">
    <button id="older">更早一页</button><span id="pageNo"></span><button id="newer">更新一页</button>
    <button id="returnHistory" hidden>${icon("back")}返回搜索结果</button>
  </div>
  <div class="history-sync">
    <select aria-label="每次补取上限"><option value="1">最多 50 条</option><option value="3">最多 150 条</option><option value="6">最多 300 条</option></select>
    <button id="syncRecent" title="从 QQ 最新消息开始，重设本会话补取进度">补取最新</button><button id="syncOlder" title="从上次补取的位置继续">补取更早</button>
    <button id="stopHistory" hidden>停止</button>
  </div>
  <small id="historyStatus" role="status"></small>`;
  const find = (s) => d.querySelector(s),
    body = find(".history-body"),
    info = find("#historyStatus");
  const older = find("#older"),
    newer = find("#newer"),
    sync = find("#syncRecent"),
    earlier = find("#syncOlder"),
    clear = find("#clearLocal"),
    stop = find("#stopHistory"),
    back = find("#returnHistory"),
    form = find("form"),
    keyword = find("input[type=search]"),
    start = find("#historyFrom"),
    end = find("#historyTo"),
    size = find("select");
  let cursors = [undefined],
    page,
    filter = {},
    busy = false,
    closed = false,
    stopping = false,
    contextId,
    previousTop = 0;
  const active = () => !closed && form.isConnected && d.open;
  clear.hidden = !!author;
  const stamp = (t) => new Date(t).toLocaleString("zh-CN", { hour12: false });
  const progress = () =>
    page?.through ? "上次补到 " + stamp(page.through) : "仅向 NapCat 请求当前会话，不调用模型。";
  function buttons() {
    const legacy = page && page.total === undefined;
    for (const el of form.elements) el.disabled = busy || !!legacy;
    const lock = busy || !!contextId;
    older.disabled = lock || !page?.more;
    newer.disabled = lock || cursors.length <= 1;
    clear.disabled = !!author || lock || !page?.lines.length || !!(filter.term || filter.start || filter.end);
    size.disabled = sync.disabled = lock || !connected() || !!legacy;
    earlier.disabled = sync.disabled || !page?.through;
    older.hidden = newer.hidden = find("#pageNo").hidden = !!contextId;
    back.hidden = !contextId;
    back.disabled = busy;
    if (legacy) info.textContent = "请重启喵聊以启用新版搜索和补取。";
  }
  function highlight(text) {
    const term = filter.term;
    if (!term) return html(text);
    const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig");
    let out = "",
      last = 0;
    for (const match of text.matchAll(re)) {
      out += html(text.slice(last, match.index)) + "<mark>" + html(match[0]) + "</mark>";
      last = match.index + match[0].length;
    }
    return out + html(text.slice(last));
  }
  function render(lines) {
    const n = page.total;
    find("#countHistory").textContent = contextId
      ? "上下文 · 前后各 5 条"
      : n === undefined
        ? "本地记录"
        : (filter.term || filter.start || filter.end ? "匹配 " : "本地 ") + n + " 条";
    find("#pageNo").textContent =
      n === undefined
        ? "第 " + cursors.length + " 页"
        : cursors.length + " / " + Math.max(1, Math.ceil(n / 80));
    body.innerHTML =
      lines
        .map(
          (x) => `<div class="history-line${x.id === contextId ? " focus-line" : ""}">
    <div class="history-by"><b>${highlight(x.name)}${x.from === "bot" ? " · 自动" : ""}${x.preview ? " · 预览" : ""}</b>
    <time>${stamp(x.time)}</time>${!contextId && n !== undefined ? `<button data-around="${x.id}">上下文</button>` : ""}</div>
    <div>${highlight(x.text || "[图片]")}</div></div>`,
        )
        .join("") ||
      `<p class="empty">${filter.term || filter.start || filter.end ? "没有匹配的本地消息，试试其他关键词或日期。" : "暂无本地记录，可以从 QQ 补取。"}</p>`;
    if (contextId) find(".focus-line")?.scrollIntoView({ block: "center" });
    else body.scrollTop = body.scrollHeight;
  }
  async function loadPage(next, query) {
    const result = await request("history", { before: next.at(-1), filter: query });
    if (!active()) return;
    page = result;
    cursors = next;
    filter = { ...query, snapshot: page.snapshot };
    contextId = undefined;
    render(page.lines);
  }
  function inputs() {
    return { term: keyword.value.trim(), start: start.value, end: end.value, author: author?.id };
  }
  async function run(work) {
    if (busy) return;
    busy = true;
    buttons();
    info.textContent = "正在读取…";
    try {
      const tip = await work();
      if (active()) info.textContent = tip || progress();
    } catch (err) {
      if (active()) info.textContent = friendly(err);
    } finally {
      busy = false;
      if (active()) buttons();
    }
  }
  async function fetchBatch(resume) {
    const limit = Number(size.value);
    let added = 0,
      done = 0,
      endReason = "";
    stopping = false;
    stop.hidden = limit === 1;
    stop.disabled = false;
    earlier.hidden = limit > 1;
    try {
      while (done < limit && !stopping && active()) {
        info.textContent = `正在从 QQ 补取第 ${done + 1} 批，已新增 ${added} 条`;
        const r = await request("syncHistory", { earlier: resume || done > 0 });
        done++;
        added += r.added;
        if (!r.advanced) {
          endReason = "未找到更早的消息。";
          break;
        }
        if (r.valid < 50) {
          endReason = "本批不足 50 条，可继续尝试。";
          break;
        }
      }
    } catch (err) {
      endReason = friendly(err);
    } finally {
      stop.hidden = true;
      earlier.hidden = false;
    }
    if (!active()) return;
    if (done) {
      await loadPage([undefined], inputs());
      refresh();
    }
    return `新增 ${added} 条。${stopping ? "已停止。" : endReason || progress()}`;
  }
  find(".modalHead button").onclick = () => d.close();
  form.onsubmit = (e) => {
    e.preventDefault();
    run(() => loadPage([undefined], inputs()));
  };
  keyword.onsearch = () => {
    if (!keyword.value) run(() => loadPage([undefined], inputs()));
  };
  find("#resetHistory").onclick = () => {
    form.reset();
    run(() => loadPage([undefined], inputs()));
  };
  older.onclick = () => run(() => loadPage([...cursors, page.lines[0].id], filter));
  newer.onclick = () => run(() => loadPage(cursors.slice(0, -1), filter));
  body.onclick = (e) => {
    const target = e.target.closest("[data-around]");
    if (!target) return;
    run(async () => {
      const id = Number(target.dataset.around);
      const result = await request("historyContext", { id });
      if (!active()) return;
      previousTop = body.scrollTop;
      contextId = id;
      render(result.lines);
      return "显示这条消息前后的本地记录，不受搜索条件限制。";
    });
  };
  back.onclick = () => {
    contextId = undefined;
    render(page.lines);
    body.scrollTop = previousTop;
    buttons();
    info.textContent = progress();
  };
  sync.onclick = () => run(() => fetchBatch(false));
  earlier.onclick = () => run(() => fetchBatch(true));
  stop.onclick = () => {
    stopping = true;
    stop.disabled = true;
    info.textContent = "本批完成后停止";
  };
  clear.onclick = () => {
    if (!confirm(`清空「${title}」在喵聊的全部本地聊天记录？画册中的关联会一并清空。原图文件、共用表情包、QQ 原消息和小酥的记忆会保留。`)) return;
    run(async () => {
      await request("clearHistory", { confirm: scope });
      if (!active()) return;
      form.reset();
      await loadPage([undefined], inputs());
      refresh();
      return "本地聊天记录已清空。";
    });
  };
  d.onclose = () => {
    closed = true;
    d.classList.remove("history-modal");
    d.replaceChildren();
    d.onclose = null;
  };
  d.showModal();
  run(() => loadPage([undefined], inputs()));
}
