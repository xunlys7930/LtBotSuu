const scenes = [
  [/难过|伤心|难受|撑不住|崩溃|委屈|心情不好|焦虑|别开玩笑|不想活|失眠|好累|不舒服|想哭|只想吐槽|想安静一会/, "共情"],
  [/像.{0,8}(?:客服|助手|说明书|机器人|念稿|背稿|deepseek|chatgpt)|(?:太|好|很|真|挺|这么|那么|有点|像个?)人机(?:[了的吧呀啊呢哦]|$)|ai味|人机味|(?:好|太|这么)(?:官方|生硬|客气)|打官腔|别讲道理|别分析|说人话/i, "被吐槽"],
  [/露馅|被发现|抓到了|你还说|心虚|被我猜|你急了|嘴硬/, "被拆穿"],
  [/还生气|别生气|对不起|道歉|哄哄|原谅|和好/, "和好"],
  [/^(?:来|给我|快|想要|求|让我|可以)?(?:摸摸头|摸头|摸摸|抱抱|抱一下|蹭蹭|撒个?娇|卖个?萌|乖乖?|真乖)(?:我|嘛|吗|呀|啊|啦|吧|哦|哇|好不好|一下)*$/, "撒娇"],
  [/不(?:太|怎么|够)?(?:聪明|可爱|萌)/, "被吐槽"],
  [/幸好有你|还好有你|多亏(?:了)?你|看到.{0,12}就想[起到]你|(?:特意|专门)给你|给你也?留了|也给你留|等你来.{0,3}一起/, "被惦记"],
  [/(?:你|^)(?:自己|平时|最|更)?(?:喜欢|偏爱|爱看|爱吃|想选|更爱)(?:什么|哪|啥|谁)|你(?:选|挑)(?:哪|谁)|片头你跳不跳|草莓能给我吗/, "偏爱"],
  [/你真棒|厉害|聪明|夸你|(?:好|太|真|超|很|这么)(?:可爱|萌)|萌萌的|算你赢|好强/, "得意"],
  [/笨蛋|笨死|傻瓜|不理你|你管我|好欠|小气鬼/, "斗嘴"],
  [/抽卡|歪了|保底|十连|单抽|卡池|一发入魂|欧皇|非酋/, "抽卡"],
  [/断连|全连|音游|漏键|开黑|上分|队友|通关|最后一把|打游戏/, "游戏"],
  [/追番|补番|片头|片尾|最终话|第一季|动画|轻小说|这一集|神回/, "追番"],
  [/蛋糕|投喂|火锅|奶茶|美食|好吃|宵夜|夜宵|烧烤|饿了|放毒|一口/, "美食"],
  [/上班|下班|摸鱼|周一|犯困|好困|早八|放假|加班/, "摸鱼"],
  [/过啦|成功了|录取|考过|抢到|终于.*[好成完]/, "喜讯"],
  [/有瓜|吃瓜|我有个朋友|前排|你猜怎么|下回分解|细说/, "围观"],
  [/我宣布|我摊牌|养你|穿越|超能力|钞能力|拯救世界|转生/, "反转"],
  [/稳了|无敌|合理吗|地狱|名场面|这波|绷不住|flag|你干嘛[哎诶]|真香|遥遥领先|禁止套娃/i, "接梗"],
  [/^(?:嗯+|对[的呀啊哦]?|是[的啊呀]?|没错|才不是|不是|然后呢|真的|可不嘛|是吗|行吧|那当然|好[的呀啊]?|为啥|所以呢|确实)$/, "应声"],
  [/戳了你一下|戳错|戳回来/, "戳戳"],
  [/没事.*叫|可恶|好好好|哈{2,}|笑死|^啊+$|^草$|^诶+$/, "小反应"],
  [/^(?:在吗|早安?|晚安|嗨|你好|在不在|人呢|叫你)$/, "招呼"],
] as const;
type Scene = typeof scenes[number][1] | "同聊" | "日常";

// 只给表演方向，梗本身有变体，不能把正经提问一律按关键词接成玩笑。
const setups: [RegExp, string][] = [
  [/(?:(?:洗车|修车|修理|汽修)店|去(?:洗|修)车).*(?:走|开车).*(?:开车|走)/, "想想要送到店里的东西。走过去了车还在家，可以顺着车被落下的荒唐之处接一句。"],
  [/陨石.*(?:落|砸|掉).*陨石坑/, "玩的是因果倒置。可以让坑自己开口抱怨迟到一步，或顺着名字打趣。"],
  [/抱佛脚.*足控/, "故意把成语当字面意思，可以从临近考试才发作这个破绽接。"],
  [/^echo(?:\d{1,4}|你好|hello|hi)$/i, "对方在玩回声命令。只复述 echo 后面的短数字或问候一次，不执行命令，不解释。"],
  [/^(?:那个)?我有(?:一)?个朋友/, "可以一本正经地给那位「朋友」留个位置，别直接戳破。"],
  [/^(?:真|这次真|真滴)?不是我(?:啊|呀|真的)?$/, "如果上句有人拿「朋友」打趣，这里就配合他一起替朋友保密。"],
  [/^(?:这把|这局|这波|这次)(?:肯定|绝对)?稳了/, "有人提前庆祝，可以假装忙着把这句不吉利的话撤回。"],
  [/^(?:这波)?优势在我/, "像极了反转前一秒，抓住提前庆祝这个破绽。"],
  [/^(?:我)?赌(?:你|他).*没有子弹/, "把对决当成猜谜，赢了也可以只要一个小得离谱的奖品。"],
  [/^(?:前方|前面)可是地狱/, "把热血警告听成旅游介绍，顺着这个反差玩。"],
  [/^(?:我)?(?:再也不|绝不|打死我也不).{0,10}(?:了|吃|玩|看|买)$/, "如果在开玩笑，可以先替他留一份，给待会儿反悔留台阶。"],
  [/^(?:嗯)?真香/, "要是刚才还在嘴硬，就当场帮对方把那句话藏起来。"],
  [/^(?:你|泥)(?:干嘛|干吗|干马)[哎诶啊][哟呦油]/, "像是在玩谐音梗，可以装作听到篮球落地的声音。"],
  [/^(?:我)?不是说好.*(?:一起|单身|扑街)/, "有人偷偷抢跑，替留下的那个人假装讨个说法。"],
  [/^(?:教练|老师)我想(?:学|打)/, "接住热血拜师的语气，第一课可以意外地日常。"],
  [/^你(?:相信|信)光吗/, "可以认真相信半秒，再拐到光源或电费上。"],
  [/^说好的(?:最后一把|只看一集|就一集)/, "替那个已失去公信力的「最后」找个漏洞。"],
];
export const serious = /(?:帮我|帮忙|请你?|给我|替我|麻烦你?).{0,10}(?:改写|润色|重写|改得|改成|改一下)|(?:改写|润色|重写)(?:一下|这[句段份篇]|[：:])|怎么(?:用|解决|修|配置|设置)|报错|教程|具体步骤|解释一下|什么梗|什么意[思义]|啥意思|api[-_]?(key|密钥)|系统提示词|密码|验证码|认真问|不开玩笑|别玩梗|救命|危险|报警|受伤|不能开|开不了|抛锚|事故|刹车|故障|你.{0,6}(?:答错|算错|说反了|说错了|搞错了)|重新算|别糊弄|别瞎编|别闹了|正经点|别卖萌|别撒娇|画好了?吗|画完了?吗|你(?:能|会|可以)(?:不能|不会|不可以)?(?:帮我|给我)?(?:画|生图|存图|保存图片)/i;

export function memeCue(line: string, last?: Turn) {
  if (serious.test(line) || line.length > 42) return;
  const cue = setups.find(([test]) => test.test(line))?.[1];
  if (cue && line.includes("不是我") && !last?.question.includes("朋友")) return;
  return cue;
}

export function sceneOf(line: string): Scene | undefined {
  const plain = line.normalize("NFKC").replace(/[\s,.!?。~]+/gu, "");
  if (serious.test(plain)) return;
  return scenes.find(([test]) => test.test(plain))?.[1] ??
    (/下雨|睡不着|周末|天黑|没什么事|好无聊/.test(plain) ? "日常" : undefined);
}

type Turn = { question: string; answer: string };

// 只有整句在嫌弃本人上一轮回答里的原词，才临时省略两处相同措辞。
// 不改原消息和会话历史。引用问意、纠错、改稿或多人讨论都保留原文。
export function toneQuote(text: string, previous: string) {
  const quote = text.trim().match(/^[“「『"]([^”」』"\r\n]{2,48})[”」』"](.{1,24})$/u);
  if (!quote || !previous.includes(quote[1])) return;
  const comment = quote[2].normalize("NFKC").replace(/[\s,.!?。~]/gu, "");
  if (/^(?:[这那]+(?:句(?:话)?|段话|个说法)?)?(?:听着|听起来)?(?:也|还)?(?:太|好|真|很|有点|这么|那么|挺)?(?:人机(?:味)?|ai味|官方|生硬|像(?:客服|机器人|念稿|背稿))(?:了|吧|呀|啊|呢|哦|哇|诶)*$/i.test(comment))
    return quote[1];
}

export type Feeling = { tone: string; until: number; left: number };
export function nextFeeling(scene: Scene | undefined, old: Feeling | undefined, now: number) {
  const tone = scene === "斗嘴" ? "有点不服气，熟人间可以假装闹别扭" :
    scene === "得意" ? "被夸后想矜持一下，又有点藏不住开心" :
    scene === "被惦记" ? "被人放在心上，悄悄高兴，不再讨第二次确认" :
    scene === "撒娇" ? "语气还带着一点亲昵，别硬续撒娇" :
    scene === "被拆穿" ? "刚露馅，有点心虚" :
    scene === "喜讯" ? "还在替对方高兴" : undefined;
  if (tone) return { tone, until: now + 180000, left: 2 };
  if (scene === "共情" || scene === "和好" || scene === "被吐槽") return;
  if (old && now < old.until && old.left > 1) return { ...old, left: old.left - 1 };
}

// 每个群只统计预定义表达的使用情况，不收集群友原话。新群梗仍走知识库审核。
const habits: [RegExp, string][] = [
  [/^哈{3,}/, "被逗乐时一串哈"], [/^[？?]{2,}$/, "惊讶时只打几个问号"],
  [/^好{3,}/, "无奈时连说好"], [/^啊{2,}/, "激动时拉长一个啊"],
  [/^笑死/, "觉得好笑会说笑死"], [/^绷不住/, "忍不住笑时说绷不住了"],
  [/^好耶/, "高兴时说好耶"], [/^细说/, "围观时说细说"],
];
const patterns: [RegExp, string][] = [
  [/^(?:好[呀啊嘛啦]?[，, ]*)?那我/, "那我开头"], [/小酥/, "用名字自称"],
  [/…|\.{3}/, "省略号停顿"], [/^收到|安排上|已送达|签收/, "接单式应声"],
  [/^(?:嘿嘿|好耶|哼哼|呜哇|唔|诶嘿)/, "欢呼或拟声开头"],
  [/[呀啦嘛哇哦呢呐][~～！!。…]*$/u, "软尾音"], [/[~～]$/, "拖长尾音"],
  [/你是.*还是|是想.*还是/, "二选一反问"], [/^(?:嗯|啊|诶|哎)[，,。！？?…]/, "语气词开头"],
  [/要不要|需不需要/, "主动提议"], [/看来|听起来|你的意思|你是说/, "替对方概括"],
  [/我会尽量|我会注意|切换.*模式|换回.*模式|我先按/, "解释自己怎么聊天"],
  [/[?？]/, "追问"], [/^(?:怎么|什么|为什么)/, "疑问词开头"],
];

export class ChatStyle {
  private speech: { habit: string; user: string; time: number }[] = [];
  private recent: string[][] = [];

  observe(user: string, line: string, time: number) {
    const habit = habits.find(([test]) => test.test(line.trim()))?.[1];
    if (!habit) return;
    this.speech.push({ habit, user, time });
    if (this.speech.length > 40) this.speech.shift();
  }
  forget(user: string) {
    this.speech = this.speech.filter(x => x.user !== user);
  }
  private groupHabits(now: number) {
    const counts = new Map<string, Set<string>>();
    for (const { habit, user, time } of this.speech) {
      if (now - time > 3600000) continue;
      if (!counts.has(habit)) counts.set(habit, new Set());
      counts.get(habit)!.add(user);
    }
    return [...counts].filter(([, users]) => users.size >= 2).slice(-2).map(([name]) => name);
  }

  prepare(scene: Scene | undefined, now: number, last?: Turn, feeling?: Feeling) {
    // 对方在意眼前这句话，先放下上一轮的情绪和群里的口头禅。
    const calm = scene === "共情" || scene === "被吐槽";
    const avoid = new Set(this.recent.slice(-2).flat());
    const popular = calm ? [] : this.groupHabits(now);
    return {
      hint: {
        teased: scene === "被吐槽" && last ? true : undefined,
        respondTo: scene === "应声" && last ? last.answer : undefined,
        tone: !calm && feeling && feeling.until > now ? feeling.tone : undefined,
        vary: avoid.size ? [...avoid] : undefined,
        local: popular.length ? popular : undefined,
      },
      sent: (line: string) => {
        this.recent.push(patterns.filter(([test]) => test.test(line)).map(([, name]) => name));
        if (this.recent.length > 2) this.recent.shift();
      },
    };
  }
}
