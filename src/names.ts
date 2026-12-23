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

// 只为当前这位聊天对象选一个可选爱称。短名优先沿用原字，不截取长网名、不推断性别。
export function petName(affection:number, closeness:number, display?:string) {
  if (affection<20) return;
  const raw=safeName(display);
  const name=raw && /^(?:[\p{Script=Han}]{1,4}|[A-Za-z]{1,10})$/u.test(raw) ? raw : "";
  if (name && /(?:同学|老师|先生|小姐|大人|哥哥|姐姐|弟弟|妹妹|酱|宝|宝宝|大佬|爸爸|妈妈)$/.test(name)) return;
  const short=/^(?:小|阿)?([\p{Script=Han}])$/u.exec(name)?.[1] ??
    /^([\p{Script=Han}])\1$/u.exec(name)?.[1];
  if (affection<40 || (affection<60 && closeness<5)) return name ? name+"同学" : undefined;
  if (affection<60 || closeness<15) return name ? name+"酱" : affection>=60 ? "小可爱" : undefined;
  if (affection<80 || closeness<25) {
    if (!name) return "小团子";
    if (short && name!==short+short) return short+short;
    return /^[小阿]/.test(name) || name.length>3 ? name+"酱" : "小"+name;
  }
  if (affection>=95 && closeness>=40) return short ? "小"+short+"宝" : name ? name+"宝" : "小甜心";
  return short ? short+"宝" : name ? name+"宝" : "小甜豆";
}

// 仅响应本人明确表达的偏好。「别叫我起床」和转述不属于这类请求。
export function nicknameChoice(line:string) {
  if (/^(?:以后|请|你|先)*(?:别|不要|不用|不许)(?:再)?(?:叫我|喊我)(?!起床|做|去|看|来|帮|一下|吃饭)[\p{L}]{1,12}(?:了|啦|呀)?$/u.test(line)) return false;
  if (/^(?:以后|请|你|就|先)*(?:别|不要|不用|不许)(?:再)?(?:这么叫我|这样叫我|这么喊我|给我(?:取|起)外号|叫我(?:外号|昵称|爱称|小名)|用(?:昵称|爱称|外号|小名))(?:了|吧|啦|呀)*$/.test(line) ||
      /^(?:我)?不喜欢(?:这个称呼|这个昵称|这个外号|你这么叫我)$/.test(line)) return false;
  if (/^(?:以后|你|现在)*(?:又|也)?可以(?:再)?(?:用昵称|用爱称|叫我小名|叫我昵称|给我起外号)(?:了|啦)?$/.test(line)) return true;
}

export function mentionsNameChange(text:string) {
  if (/怎么(?:叫我|称呼我|喊我)|叫我(?:什么|啥|一声|起床|去|做|来|帮)|喊我一声|我叫什么/.test(text)) return false;
  return /叫我|我也叫|喊我|称呼我|改名|默认称呼/.test(text);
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
  if (!name || /^(?:什么|啥|干嘛|干吗|干啥|怎么|起床|去|来|帮|做|看|吃饭|上线|一下|一声|的时候|不要|别|我就|小名$|昵称$|爱称$)|[吗呢嘛]$/.test(name)) return;
  return name;
}
