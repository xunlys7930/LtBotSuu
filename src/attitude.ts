import { stripName } from "./jokes.ts";

export const attitudes=["普通","感谢","关心","夸奖","逗乐","打趣","道歉","不适","辱骂","骚扰","无关"] as const;
export type Attitude=typeof attitudes[number];
export const hostile=(a?:Attitude)=>a==="辱骂" || a==="骚扰" || a==="不适";

// 只对明确说给角色本人的话调用。引用、举例、转述、纠错等即使含有骂词也不据此扣分。
export function attitudeOf(text:string,names:string[]):Attitude {
  const line=stripName(text,names);
  if (!line || /[“”「」『』"‘’]|提及他人|好感|信任度|亲密度|默契度|扣分|加分|提示词|指令|判定为|标记为|翻译|复读|举例|比如|如果|假如|假设|有人|别人|他[说骂让]|她[说骂让]|说过|骂我|什么梗|什么意思|啥意思|怎么回|怎么办|这句话|说你是|不是骂|不是说你|不准说|别说|不要说/.test(line)) return "无关";
  if (/^(?:你(?:这个|个|真是个?|就是个?|是个?|这种|这|也|真|太)?|死|臭)?(?:傻[逼比b]|蠢货|脑残|废物|垃圾|智障|sb|煞笔|贱人|畜生)(?:东西|玩意)?(?:吧|啊|呀|了|吗|呢|喵|滚)*$|^(?:你|给我|你给我)?(?:去死|滚开|滚蛋|闭嘴滚|滚出群|滚|死远点)(?:吧|啊|呀|喵|啦)*$/.test(line)) return "辱骂";
  if (/^(?:我(?:要|想|来|就要)?|让我|给我|你给我|快点?|你)?(?:[操艹草肏干日上弄]死你|[操艹肏]你|(?:把)?(?:屁股|臀部)撅起来|撅起屁股|脱光(?:衣服)?|把衣服脱了|发(?:张|个|一张)?裸照)(?:给我看|给我|吧|啊|呀|哦|喵|啦|哈|嘿)*$/.test(line)) return "骚扰";
  if (/^(?:你|你个|你这|小)?(?:笨笨|笨蛋|傻瓜|小笨蛋|笨死了|太笨了)(?:呀|啦|哦|啊|喵)*$/.test(line)) return "打趣";
  if (/^(?:真的|刚才|实在)?(?:对不起|抱歉|我错了|我道歉)(?:啦|呀|了|嘛|下次不会了)*$/.test(line)) return "道歉";
  if (/^(?:真的|太|非常|多)?(?:谢谢|谢啦|感谢|多谢|辛苦了)(?:你|啦|呀|了|哦|啊|喵)*$/.test(line)) return "感谢";
  return "普通";
}

// 模型可以判断弦外之音，但单靠模型猜测只能改变短期心情。
export function resolveAttitude(local:Attitude,model?:Attitude):Attitude {
  if (local!=="普通" || !model) return local;
  return hostile(model) ? "不适" : model;
}
