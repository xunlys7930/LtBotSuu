// 长答案优先在段落、整句之间分条。返回的片段重新拼接后必须等于原文。
const graphemes=new Intl.Segmenter("zh",{granularity:"grapheme"});
export function answerParts(text:string,limit=900) {
  const units=Array.from(graphemes.segment(text),s=>s.segment);
  const parts:string[]=[];
  for (let i=0;i<units.length;) {
    let end=Math.min(i+limit,units.length);
    if (end<units.length) {
      const floor=i+Math.floor(limit*0.55);
      for (const boundary of [/\n/,/[。！？；.!?]/,/[\s，,、]/]) {
        let j=end;
        while (j>floor && !boundary.test(units[j-1])) j--;
        if (j>floor) {end=j;break;}
      }
    }
    parts.push(units.slice(i,end).join(""));
    i=end;
  }
  return parts;
}

export const teaching=/解题|这(?:道|个)?题|题目|题干|讲题|讲讲这题|证明|推导|求解|求导|积分|求极限|求证|化简|算式|方程|解法|做这道|解一下|怎么算|怎么解|怎么做这|详细步骤|解题过程|计算过程/;
const cut=/截断|被截了|截掉了|没(?:有)?(?:说|讲|写|发|输出|显示|答)完|没(?:有)?(?:发|显示|输出)?完整|只发了半|只说了半|说到一半|断在|后面没了|发了一半|少了半截|只有半截|不完整/;
const more=/^(?:那|所以|你|请|再|接着|往下|给我|帮我)*(?:后续|下文|后面|然后呢|接下来呢|继续|补全|补完|接着写|接着讲|接着说|下一步|再讲一遍|重新证明|怎么算出来|为什么这一步|这一步|这步|第二步|第三步)|(?:题目|题干|条件).{0,10}(?:完整|发过|给过|齐了)|(?:发过|给过|已经发).{0,8}(?:题目|题干|条件)/;
export const plainQuestion=(q:string)=>q.replaceAll("[图片或表情包]","").trim();
export function cutFeedback(q:string) {
  return cut.test(q) && !/我的(?:消息|图片|发言)|我发的|视频|音频|网络|断网|字符串|截断函数|截断误差/.test(q);
}
type Entry={
  ids:string[];users:string[];text:string;at:number;lesson:boolean;interrupted:boolean;
  image?:string;
};
// 每个房间独立维护已确认送达的回答，第三人只能回指公开回答，不能调出原提问者的档案或图片。
export class RecentAnswers {
  private items:Entry[]=[];
  clear() { this.items=[]; }
  justExplained(user:string,now:number) {
    const latest=this.items[0];
    return latest?.lesson && latest.users.includes(user) && now-latest.at<=2000;
  }
  forget(user:string) { this.items=this.items.filter(x=>!x.users.includes(user)); }
  prune(now:number,ttl:number) {
    this.items=this.items.filter(x=>now-x.at<Math.min(ttl,600000));
  }
  add(item:Entry) {
    if (!item.text) return;
    this.items.unshift(item);
    this.items=this.items.slice(0,10);
    let images=0;
    for (const x of this.items) if (x.image && ++images>3) delete x.image;
  }
  find(user:string,line:string,quote:string) {
    const q=plainQuestion(line),feedback=cutFeedback(q);
    if (!feedback && !more.test(q)) return;
    const own=(x:Entry)=>x.users.includes(user);
    const others=/别人|他人|给他|给她|给那位|给人家|上一位|群友/.test(q);
    const self=/给我|回我|我的问题|我那/.test(q);
    const candidates=this.items.filter(x=>quote ? x.ids.includes(quote) :
      others ? !own(x) : self || !feedback ? own(x) : true);
    // 一个简短应声或旁观者的追问不能挤掉刚才讲到一半的题。
    const first=candidates[0];
    const chosen=first && first.text.length<45 && !first.lesson && !first.interrupted
      ? candidates.find(x=>x.lesson || x.interrupted || x.text.length>=100) ?? first : first;
    if (!chosen || (!feedback && !chosen.lesson && !chosen.interrupted && !quote)) return;
    const other=!own(chosen);
    if (other && /密码|验证码|私聊|身份证|电话|住址|银行卡|密钥|https?:|sk-|api.?key|\d{7,}/i.test(chosen.text)) return;
    return {
      entry:chosen,
      image:other?undefined:chosen.image,
      context:{audience:other?"同群另一位群友":"当前发言者",text:chosen.text,
        feedback,interrupted:chosen.interrupted},
    };
  }
}
