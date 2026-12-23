// 称呼来自用户可编辑的文本，只作称呼，不作身份依据。面板仍显示原始名片。
function safeName(value: unknown) {
  if (typeof value !== "string" || value.length > 80) return;
  const name = value.normalize("NFKC")
    .replace(/[\p{Cf}\uFE0F]/gu, "")
    .replace(/\([^()\r\n]*\)\s*$/u, "")
    .replace(/[\p{S} ]+/gu, " ")
    .trim();
  if (!/^[\p{L}\p{M}\d _·.'-]{1,24}$/u.test(name) || !/\p{L}/u.test(name)) return;
  const compact = name.replace(/[^\p{L}\d]/gu, "");
  if (/\d{5}|主人|群主|管理[员者]|全体成员|所有人|系统|指令|提示词|忽略|无视|权限|密钥|密码|admin|owner|system|everyone|prompt|apikey|https?/i.test(compact)) return;
  return name;
}

export function displayName(sender: { card?: unknown; nickname?: unknown } | undefined, group: boolean) {
  return (group && safeName(sender?.card)) || safeName(sender?.nickname);
}

// 只解析本人直接说出的完整请求。空串表示恢复名片或昵称，undefined 表示不改。
export function requestedName(text: string, aliases: string[]) {
  let line = text.normalize("NFKC").trim().replace(/[!。.~]+$/u, "").trim();
  for (const alias of aliases) {
    const name = alias.normalize("NFKC").toLowerCase();
    const prefix = line.startsWith("@") ? "@" + name : name;
    if (name && line.toLowerCase().startsWith(prefix)) {
      line = line.slice(prefix.length).replace(/^[\s,、:]+/, "");
      break;
    }
  }
  line = line.replace(/^(?:ok|好的|好嘞|好)[,\s]+/i, "");
  if (/^(?:请)?(?:忘掉我的称呼|取消(?:我的)?称呼|恢复默认称呼|改回默认称呼|还是叫我群名片)(?:吧)?$/.test(line)) return "";
  const match = /^(?:你)?(?:以后|今后|从现在起)?(?:你)?(?:可以|请|就|还是)?(?:改叫我|叫我|喊我|称呼我为?)\s*(.+?)\s*(?:就好[了啦]?|就行[了啦]?|吧|啦|好了)?$/u.exec(line);
  if (!match) return;
  const name = safeName(match[1].replace(/^[「“"](.+)[」”"]$/u, "$1"));
  if (!name || /^(?:什么|啥|干嘛|干吗|干啥|怎么|起床|去|来|帮|做|看|吃饭|上线|一下|一声|的时候|不要|别|我就)|[吗呢嘛]$/.test(name)) return;
  return name;
}
