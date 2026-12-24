// 只处理说话者本人的明确改口，引用、转述、询问和指向别人的话交给正常对话。
export function asksForSilence(text: string, names:string[]=[]) {
  let line = text.normalize("NFKC").trim();
  const name=names.find(n=>n && line.toLowerCase().startsWith(n.toLowerCase()));
  if (name) line=line.slice(name.length).trim();
  if (/[“”「」『』"']|他说|她说|别人说|如果|假如|比如|怎么回|什么意思|提及他人/.test(line)) return false;
  return /(?:^|[,。!、\s]|这条(?:消息)?|本条|上(?:一)?条|刚才那条|发错了|算了|请你?|你|就|先)(?:别|不要|不必|不需要|不用)你?(?:再|继续|给我|特意)?(?:回(?:答|复)?|理)(?:我|了|这条(?:消息)?|这个问题|这句|一下|啦|哈|哦|吧|呀|啊|就好|也不要发表情|也别发表情|[,。!~\s])*$/u.test(line);
}

export const noMemory = /(?:别|不要|不用|不必|不需要)(?:给我|再|特意|把.{1,14})?记(?:住|下|这|了|入|到|进|[,，。！!]|$)|不(?:要|用)保存(?:这条|到记忆)|别存进记忆|(?:别|不要)把.{1,14}(?:写进|放进|存进|加入)记忆/;
export const cancelName = /(?:别|不要|不用)(?:再)?改(?:了|名|称呼|[,，。！!]|$)|(?:继续|还是|就用)(?:叫|用)?(?:原来|之前|以前)的?(?:名字|称呼)|(?:这条|刚才|上条|改名).*不算/;
export const correction = /^(?:等等|等下|不对|等一下|哦|啊|我|刚刚|刚才|上条|上一条|前面|那句|那条|那个|这条|[,，。!！\s])*(?:(?:说|打|写|发|记)(?:错|反)了|更正(?:下|一下)?[,，:：]|改成|应该是|口误)/;
export function correctsTurn(text: string) {
  return !/[?？“”「」『』"']|如果|假如|你说错|他说错|她说错/.test(text) &&
    (correction.test(text) || /^不对[,，\s]*(?:是|我|应该)/.test(text));
}

// 只保留当前批次更正后的个人陈述。没有明确更正时，独立的两项偏好都能保留。
export function memoryLines(lines: string[]) {
  let keep: {line:string;index:number}[] = [];
  for (let [index,line] of lines.entries()) {
    if (correctsTurn(line)) {
      keep = [];
      line = line.replace(correction,"").replace(/^不对/,"").replace(/^[,，。!！:：\s]+/,"");
    }
    if (line) keep.push({line,index});
  }
  return keep;
}

export function defending(line: string, names: string[], elapsed: number) {
  if (!/禁止|不许|别|不要|不准|住手|适可而止/.test(line) ||
      !/骚扰|欺负|为难|骂|调戏|过分|越界/.test(line) ||
      /你别骚扰我|别骚扰我们|不要骚扰我|提及他人|[“”「」"]/.test(line)) return false;
  return /机器人|群助手/.test(line) || names.some(n=>line.includes(n)) ||
    (elapsed <= 90000 && /她|它|人家|都说了/.test(line));
}

export function capabilityQuestion(text: string) {
  return /存图|存(?:下|的|起来|到|进|个|一下|好了)|保存|收藏.*表情|表情包|群相册|画(?:画|好|完|图|一|张|个|幅|到|出来|稿)|画[啊呀吧]|生图|催稿|半成品|撤回|禁言|闹钟|提醒我|叫我起床|定时|你(?:有|会|能).{0,6}(?:功能|做什么|做啥)|你能干嘛/.test(text);
}
