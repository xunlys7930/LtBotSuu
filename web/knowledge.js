export function mount(root, { api, friendly, html, icon, toast, groups, dry, session, selectScope }) {
  const post = (action, args = {}) => api("knowledge", { ...args, action });
  const labels = { enabled:"已启用", pending:"待审核", disabled:"已停用", expired:"已过期" };
  const option = (value, name, selected) =>
    `<option value="${html(value)}" ${selected === value ? "selected" : ""}>${html(name)}</option>`;
  const scopeName = key => key === "shared" ? "全局通用" :
    groups.find(g => "g:" + g.id === key)?.name || session.names.get(key.slice(2)) || "群 " + key.slice(2);
  const scopes = (key, filter = false) => option("shared","全局通用",key) +
    groups.filter(g => filter || g.enabled || "g:" + g.id === key)
      .map(g => option("g:"+g.id,(session.name(g) ? session.name(g) + " · " : "群 ") + g.id,key)).join("") +
    (key && key !== "shared" && !groups.some(g => "g:"+g.id === key) ? option(key,scopeName(key),key) : "");
  const dialog = document.createElement("dialog");
  dialog.className = "kbDialog";
  document.body.append(dialog);
  const $ = selector => root.querySelector(selector);
  const field = name => dialog.querySelector('[name="'+name+'"]');
  let current, category = "", serial = 0, timer, refresh;
  root.className = "kb";
  root.innerHTML = `
    <div class="kbTop"><div><h2>知识库</h2><p>${dry ? "预览库" : "正式库"} · <span id="kbIndex">加载中</span> · 保存后立即生效</p></div>
    <div class="kbActions"><button data-kb="try">${icon("search")}检索测试</button>
      <button data-kb="import">批量导入</button><button class="primary" data-kb="new">${icon("plus")}新增条目</button></div></div>
    <section class="sheet kbSheet">
    <div class="kbStudy">${icon("brain")}<b>自主学习</b><span id="studyUsage"></span>
      <span id="studyResult" aria-live="polite"></span><button data-kb="history">学习记录</button><button data-kb="learning">学习设置</button></div>
    <div class="kbCats" aria-label="分类"></div>
    <div class="kbTools"><input type="search" aria-label="搜索知识库" placeholder="搜索标题、关键词或内容" maxlength="100">
      <select aria-label="范围"><option value="">全部范围</option>${scopes("",true)}</select>
      <select aria-label="状态"><option value="">全部状态</option>${Object.entries(labels).map(([k,v])=>option(k,v)).join("")}</select>
      <button data-kb="refresh">刷新</button></div>
    <div class="kbItems" aria-live="polite">正在加载…</div><div class="kbPage"></div></section>`;
  const search = $(".kbTools input"), scope = $('[aria-label="范围"]'), status = $('[aria-label="状态"]');
  if (session.knowledgeScope === "current" && session.id) scope.value = "g:" + session.id;
  if (session.knowledgeScope === "shared") scope.value = "shared";
  const defaultScope = () => groups.some(g => g.enabled && "g:"+g.id === scope.value) ? scope.value : "shared";
  async function load(page = 1) {
    clearTimeout(refresh);
    clearTimeout(timer);
    const id = ++serial;
    try {
      const data = await post("list", { term:search.value, scope:scope.value, status:status.value, category, page });
      if (id !== serial) return;
      current = data;
      $("#kbIndex").textContent = data.index;
      const study = data.learning;
      $("#studyUsage").textContent = dry ? "仅正式库运行" : !study.limit ? "已关闭" : "今日 "+study.used+" / "+study.limit+" 次";
      $("#studyResult").textContent = dry ? "预览期间不会自动联网" : !study.limit ? "原有条目已保留" :
        study.busy ? "正在联网核对…" : study.stopped ? "已到停止时间或总额度为零" :
        study.calendar || (study.at ? new Date(study.at).toLocaleString("zh-CN")+" · "+study.last : "每天 09:00 起上线后学习，17:30 停止安排新任务");
      if (data.index === "索引中" || study.busy) refresh = setTimeout(() => load(data.page), 3000);
      $(".kbCats").innerHTML = ["", ...data.categories].map(c =>
        `<button data-cat="${html(c)}" aria-pressed="${c === category}">${html(c || "全部")}</button>`).join("") +
        `<button data-kb="pending" aria-pressed="${status.value === 'pending'}">待审核 ${data.pending}</button>`;
      $(".kbItems").innerHTML = data.items.map((e,i) => {
        const state = e.expires && e.expires <= Date.now() ? "expired" : e.status;
        return `<button class="kbRow" data-row="${i}">
          <span class="kbTag kind${data.categories.indexOf(e.category)}">${html(e.category)}</span>
          <span class="kbText"><strong>${html(e.title)}${e.learnedAt ? "<small>自动收录</small>" : ""}</strong><span>${html(e.body || "请补充释义")}</span></span>
          <span class="kbScope">${html(scopeName(e.scope))}</span>
          <span class="kbState ${state}">${labels[state]}</span>${icon("arrow")}</button>`;
      }).join("") || '<div class="empty big">没有匹配条目</div>';
      $(".kbPage").innerHTML = `<span>共 ${data.total} 条</span><button data-kb="prev" ${data.page === 1 ? "disabled":""}>上一页</button>
        ${data.page} / ${Math.max(1,Math.ceil(data.total/20))}<button data-kb="next" ${data.total <= data.page*20 ? "disabled":""}>下一页</button>`;
    } catch (err) {
      if (id === serial) $(".kbItems").textContent = friendly(err);
    }
  }
  search.oninput = () => { clearTimeout(timer); timer = setTimeout(load,240); };
  status.onchange = () => load();
  scope.onchange = () => {
    if (scope.value.startsWith("g:") && session.enabled(scope.value.slice(2))) {
      selectScope(scope.value);
      session.knowledgeScope = "current";
    } else session.knowledgeScope = scope.value === "shared" ? "shared" : "";
    load();
  };

  function modal(heading, fields, action, submit, extra = "") {
    dialog.innerHTML = `<form><div class="modalHead"><h3>${heading}</h3>
      <button aria-label="关闭" type="button" name="dismiss">${icon("close")}</button></div>
      ${fields}<div class="kbError" role="alert"></div>
      <div class="modalFoot">${extra}<button type="button" name="cancel">取消</button>
      <button class="primary" type="submit">${action}</button></div></form>`;
    const form = dialog.querySelector("form"), error = dialog.querySelector(".kbError");
    let busy = false;
    const run = async fn => {
      if (busy) return;
      busy = true;
      error.textContent = "";
      const buttons = [...form.querySelectorAll("button:enabled")];
      buttons.forEach(b => b.disabled = true);
      try { await fn(); }
      catch (e) { error.textContent = friendly(e); error.scrollIntoView({block:"nearest"}); }
      finally { busy = false; buttons.forEach(b => b.disabled = false); }
    };
    dialog.oncancel = ev => { if (busy) ev.preventDefault(); };
    field("dismiss").onclick = field("cancel").onclick = () => dialog.close();
    form.onsubmit = ev => { ev.preventDefault(); run(submit); };
    dialog.showModal();
    return run;
  }
  function done(message, reset = false) {
    dialog.close();
    toast(message);
    if (reset) search.value = scope.value = status.value = category = "";
    load(reset ? 1 : current.page);
  }
  function preview() {
    modal("检索测试", `<label class="field">模拟范围<select name="scope">${scopes(defaultScope())}</select></label>
      <label class="field">消息<input name="term" required maxlength="500" placeholder="输入已保存的关键词或相关问题"></label>
      <p>只在本机检索，选群后也会匹配全局条目。不会发到 QQ。</p><div class="kbResult" aria-live="polite"></div>`,
      "检索", async () => {
        const {hits} = await post("preview",{term:field("term").value, scope:field("scope").value});
        dialog.querySelector(".kbResult").innerHTML = hits.map(e =>
          `<article><strong>${html(e.title)} · ${html(e.match)}</strong><p>${html(e.body)}</p></article>`).join("") || "没有命中，小酥会照常聊天。";
      });
    field("term").focus();
  }
  function studyHistory() {
    const run = modal("学习记录", `
      <div class="kbCats"><button type="button" name="records">学习过程</button>
        <button type="button" name="items">已收录内容</button></div>
      <p class="studyHint"></p><div class="studyLog" aria-live="polite">正在读取…</div>`,
      "刷新", reload);
    field("cancel").textContent = "关闭";
    const log = dialog.querySelector(".studyLog"), hint = dialog.querySelector(".studyHint");
    let data, tab = "records";
    function show(key) {
      tab = key;
      for (const name of ["records","items"]) field(name).setAttribute("aria-pressed",String(tab === name));
      hint.textContent = (data.busy ? "正在学习，稍后可刷新。 " : "") + (tab === "records"
        ? data.legacy ? "当前服务仅保留最近结果，重启服务后开始逐次记录。" : "最近 100 条任务结果，含未收录和跳过的原因。"
        : "最近更新的 100 条自动维护资料，转为手动或删除后不再显示。");
      log.innerHTML = data[tab].map(row => {
        const date = new Date(row.at);
        const time = row.dateOnly ? date.toLocaleDateString("zh-CN") : date.toLocaleString("zh-CN");
        const scope = row.scope ? " · " + scopeName(row.scope) : "";
        return `<article><small>${html(time + scope)}${row.expires <= Date.now() ? " · 已过期" : ""}</small>
          <strong>${html(row.topic || row.title)}</strong><div>${html(row.result || row.body)}</div>
          ${tab === "items" ? `<a href="${html(row.source)}" target="_blank" rel="noopener noreferrer">来源一</a>
            <a href="${html(row.corroboration)}" target="_blank" rel="noopener noreferrer">来源二</a>` : ""}</article>`;
      }).join("") || (dry ? "预览库不运行自主学习，请在正式库查看。" :
        tab === "records" ? "暂无记录。自动搜索或番表核对结束后会显示在这里。" : "暂无自动收录的资料。");
      log.scrollTop = 0;
    }
    async function reload() {
      try {
        const response = await post("list",{history:true});
        // 面板静态文件可先于服务更新，旧服务只返回普通知识列表。
        if (response.records) data = response;
        else {
          const {learning:study,items,total} = response;
          for (let page=2; page<=Math.ceil(total/20); page++)
            items.push(...(await post("list",{page})).items);
          const records = [];
          if (study.at) records.push({at:study.at,topic:"上次自动搜索",result:study.last});
          if (study.calendar) {
            const [date,result] = study.calendar.split(" · ");
            records.push({at:Date.parse(date+"T00:00:00"),dateOnly:true,scope:"shared",topic:"公开番表",result});
          }
          data = {legacy:true,busy:study.busy,records:records.sort((a,b)=>b.at-a.at),
            items:items.filter(e=>e.learnedAt).map(e=>({...e,at:e.learnedAt})).sort((a,b)=>b.at-a.at).slice(0,100)};
        }
        show(tab);
      } catch (error) {
        if (!data) log.textContent = "读取失败，请点击刷新重试。";
        throw error;
      }
    }
    for (const key of ["records","items"]) field(key).onclick = () => data && show(key);
    run(reload);
  }
  function learning() {
    const study = current.learning;
    modal("自主学习", `
      <p>每天 09:00 起上线后先查一次公开热点，余量按群兴趣分配，每群每天最多一次。17:30 起不再安排新查询。仅正式库运行，暂停、潜水或断开连接时不查询。</p>
      <label class="field">每日自动模型搜索上限<select name="limit" ${dry?"disabled":""}>
        ${Array.from({length:9},(_,n)=>option(n,n ? n+" 次" : "关闭",study.limit)).join("")}</select></label>
      <p>联网可能产生搜索和模型费用。失败也占用次数和后台额度。手动查资料单独计入后台额度。关闭会清除待学习的群兴趣，不删除已收录的知识。</p>
      <p>只查固定主题或群聊中明确标记的作品、角色名，不附带聊天上下文或群号。群兴趣条目只在本群生效。两站引用通过检查后自动收录，内容仍可能出错。群内梗继续人工审核。</p>
      <p>自动收录的梗保留 14 天，其他资料 60 天。手动编辑后不再自动更新或清理。</p>
      <p>另每天读取 Bangumi 和 bangumi-data 公开番表各一次，核对后最多更新 3 部，不消耗模型额度。关闭学习也会停止读取番表。</p>
      <p>${dry ? "请在正式库调整学习次数。" : study.at ? html(new Date(study.at).toLocaleString("zh-CN")+" · "+study.last) : "暂无自动搜索记录"}</p>
      <p>${html(study.calendar)}</p>`,
      dry ? "知道了" : "保存设置", async () => {
        if (dry) return dialog.close();
        await post("learning",{limit:Number(field("limit").value)});
        done("学习设置已保存");
      });
  }
  function batch() {
    modal("批量导入", `<label class="field">全部导入到<select name="scope">${scopes(defaultScope())}</select></label>
      <p>每次最多 500 条，文件不超过 1 MB。同范围标题重复或格式有误时，整批取消。</p>
      <label class="field">选择 UTF-8 JSON 文件<input type="file" accept=".json" name="file"></label>
      <label class="field">或直接粘贴 JSON 数组<textarea rows="8" name="json" required
        placeholder='[{"category":"二次元","title":"作品名","keywords":"别名,简称","body":"无剧透简介"}]'></textarea></label>
      <p>可选字段 source 为 HTTPS 链接，expires 为到期时间（毫秒时间戳）。群聊文化和共同回忆须指定群。</p>`,
      "确认导入", async () => {
        let items;
        try { items = JSON.parse(field("json").value); } catch { throw Error("JSON 格式错误，请检查引号和逗号"); }
        const {count} = await post("import",{scope:field("scope").value, items});
        done("已导入 " + count + " 条",true);
      });
    field("file").onchange = async ev => {
      const file = ev.target.files[0], box = field("json");
      if (!file) return;
      box.value = "";
      try {
        if (file.size > 1048576) throw Error("文件超过 1 MB");
        box.value = await file.text();
        dialog.querySelector(".kbError").textContent = "";
      } catch(e) { dialog.querySelector(".kbError").textContent = friendly(e); }
    };
  }
  function edit(e = {}) {
    const pending = e.status === "pending", key = e.scope || defaultScope();
    const date = new Date(e.expires || 0);
    const expiry = e.expires && !pending ? new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,16) : "";
    const run = modal(pending ? "审核群聊文化" : e.id ? "编辑条目" : "新增条目", `
      ${pending ? "<p>来自本群多人提到的表达。请核对含义，移除个人信息，审核通过后才可检索。</p>" : ""}
      ${e.learnedAt ? `<p>自动收录于 ${new Date(e.learnedAt).toLocaleString("zh-CN")} ·
        <a href="${html(e.source)}" target="_blank" rel="noopener noreferrer">来源一</a>
        <a href="${html(e.corroboration)}" target="_blank" rel="noopener noreferrer">来源二</a>
        保存修改后改为手动维护，请一并检查到期时间。</p>` : ""}
      <div class="kbPair"><label class="field">分类<select name="category" ${pending?"disabled":""}>
        ${current.categories.map(c=>option(c,c,e.category || category)).join("")}</select></label>
      <label class="field">可见范围<select name="scope" ${e.id?"disabled":""}>${scopes(key)}</select></label></div>
      <label class="field">标题<input name="title" value="${html(e.title)}" maxlength="60" required></label>
      <label class="field">关键词<input name="keywords" value="${html(e.keywords)}" maxlength="240" placeholder="别名或常用说法，用逗号分隔"></label>
      <details><summary>联网查资料</summary><p>仅发送下方手填的公开话题。使用已配置的模型和后台额度，可能产生搜索费用。请核实来源再保存。</p>
        <div class="kbActions"><input aria-label="公开话题" name="term" maxlength="120" placeholder="输入公开话题"><button type="button" name="research">联网查询</button></div>
        <div class="kbResult" aria-live="polite"></div></details>
      <label class="field">内容<textarea name="body" rows="4" maxlength="1200" required placeholder="把重点放在前 260 字，小酥会根据聊天语境决定怎么用。">${html(e.body)}</textarea></label>
      <label class="field">来源链接（可选）<input type="url" name="source" maxlength="500" value="${html(e.source)}" placeholder="https://"></label>
      <div class="kbPair"><label class="field">到期时间（时效资讯必填）<input type="datetime-local" name="expires" value="${expiry}"></label>
      <label class="kbCheck"><input type="checkbox" name="enabled" ${e.status !== "disabled" ? "checked":""}>启用条目</label></div>`,
      pending ? "审核通过" : "保存条目", async () => {
        const data = { id:e.id, rev:e.rev, approve:pending, status:field("enabled").checked ? "enabled":"disabled",
          expires:field("expires").value ? +new Date(field("expires").value) : 0 };
        for (const name of ["title","scope","keywords","category","body","source"]) data[name] = field(name).value;
        await post("save",data);
        done("条目已保存", !e.id);
      },e.id ? `<button type="button" name="remove">${icon("trash")}${pending?"驳回":"删除"}</button>` : "");
    if (e.id) field("remove").onclick = () => {
      if (confirm("确定删除「"+ e.title +"」？此操作无法撤销。")) run(async () => {
        await post("delete",{id:e.id, rev:e.rev, scope:e.scope});
        done("已删除条目");
      });
    };
    field("term").onkeydown = ev => {
      if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); field("research").click(); }
    };
    field("research").onclick = () => run(async () => {
      const result = dialog.querySelector(".kbResult");
      result.textContent = "正在核对资料…";
      try {
        const {body,sources} = await post("research",{term:field("term").value});
        result.innerHTML = `<article>${html(body)}${sources.map(s =>
          `<a href="${html(s.url)}" target="_blank" rel="noopener noreferrer">${html(s.title)}</a>`).join("")}
          <button type="button" name="adopt">采用草稿和首条来源</button></article>`;
        field("adopt").onclick = () => {
          if (field("body").value && !confirm("替换编辑框中的内容和来源？保存后才会生效。")) return;
          field("body").value = body;
          field("source").value = sources[0].url;
          dialog.querySelector("details").open = false;
          field("body").focus();
        };
      } catch(err) { result.textContent = friendly(err); }
    });
  }
  root.onclick = ev => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    const {cat,row,kb} = btn.dataset;
    if (kb === "refresh") return load(current?.page);
    if (!current) return;
    if (cat !== undefined) { category = cat; return load(); }
    if (row !== undefined) return edit(current.items[Number(row)]);
    if (kb === "pending") {
      status.value = status.value === "pending" ? "" : "pending";
      search.value = scope.value = category = "";
      return load();
    }
    if (kb === "prev" || kb === "next") {
      load(current.page + (kb === "next" ? 1 : -1));
      root.scrollIntoView({block:"start"});
    }
    if (kb === "try") preview();
    if (kb === "history") studyHistory();
    if (kb === "learning") learning();
    if (kb === "import") batch();
    if (kb === "new") edit();
  };
  load();
  return () => { serial++; clearTimeout(timer); clearTimeout(refresh); dialog.remove(); };
}
