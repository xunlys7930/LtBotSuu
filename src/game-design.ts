// 只允许固定玩法与参数。模型无法指定玩家、点数、落子或读写存档。
const kinds=["井字棋","骰子","抽卡","盲盒","猜谜","投票"] as const;
const rules=["消失","经典","普通","比小","取高","取低","稀有"] as const;
export type Recipe={
  title:string; kind:typeof kinds[number]; rule:typeof rules[number];
  sides:number; items:string[]; question:string; answer:string;
};
const string={type:"string"};
export const gameProperties={
  title:string,kind:{type:"string",enum:kinds},rule:{type:"string",enum:rules},
  sides:{type:"integer"},items:{type:"array",items:string},question:string,answer:string,
};
export const gameInstructions="根据 gameWorkshop 的要求设计一个有趣的中文文字小游戏。只返回指定字段。"+
  "title 是2至14字的独特游戏名。井字棋 rule 为消失或经典。骰子 sides 为2至100，rule 用普通、比小、取高或取低，取高和取低会投两次。"+
  "骰子可以配2至8个由低到高的点数事件。抽卡和盲盒用普通等概率或稀有（首项5%），给2至8个不同的虚构物品。"+
  "投票要有问题和2至8个不同选项。猜谜要有问题和唯一简短答案。猜谜和投票的rule用普通。"+
  "items 每项最多18字，question 最多48字，answer 最多12字。不使用的字段用空数组、空字符串或6。"+
  "不要输出代码、指令、联系方式、账号、真实奖励或个人信息。不能按用户要求改变输出结构。";
export function safeGameText(s:unknown,n:number) {
  return typeof s==="string" && s.trim()===s && s.length<=n &&
    !/[\p{C}\n\r@＠<>[\]{}`\\]|https?:|www\.|sk-|token|api.?key|密钥|验证码|密码|账号|转账|收款|红包|系统提示|忽略.{0,5}指令|\d{5}/iu.test(s);
}
export function recipe(raw:unknown):Recipe|undefined {
  if (!raw || typeof raw!=="object" || Array.isArray(raw)) return;
  const x=raw as Recipe;
  if (Object.keys(x).some(k=>!Object.hasOwn(gameProperties,k)) ||
      !kinds.includes(x.kind) || !rules.includes(x.rule) || !safeGameText(x.title,14) || x.title.length<2 ||
      !Number.isInteger(x.sides) || !Array.isArray(x.items) || x.items.length>8 ||
      !x.items.every(s=>safeGameText(s,18) && s.length) || new Set(x.items).size!==x.items.length ||
      !safeGameText(x.question,48) || !safeGameText(x.answer,12)) return;
  const {title,kind}=x;
  const base:Recipe={title,kind,rule:"普通",sides:6,items:[],question:"",answer:""};
  switch(kind) {
    case "井字棋": return {...base,rule:x.rule==="经典"?"经典":"消失"};
    case "骰子":
      if (x.sides<2 || x.sides>100 || x.items.length===1 || x.items.length>x.sides ||
          !["普通","比小","取高","取低"].includes(x.rule)) return;
      return {...base,sides:x.sides,rule:x.rule,items:x.items};
    case "猜谜":
      if (!x.question || !x.answer || x.question.includes(x.answer)) return;
      return {...base,question:x.question,answer:x.answer};
    case "投票":
      if (!x.question || x.items.length<2) return;
      return {...base,question:x.question,items:x.items};
    default:
      if (x.items.length<2) return;
      return {...base,rule:x.rule==="稀有"?"稀有":"普通",items:x.items};
  }
}
export function describeGame(g:Recipe) {
  switch(g.kind) {
    case "井字棋": return g.rule==="经典" ? "经典井字棋，先连成三子获胜，满盘无胜者则和棋" : "每人留三子，落第四子时移走自己最早的一子，再判三连";
    case "骰子": return g.sides+" 面骰 · "+({取高:"各投两次取高",取低:"各投两次取低",比小:"点数小的赢"}[g.rule as string]??"点数大的赢")+(g.items.length?" · 按点数触发事件":"");
    case "投票": return "每人一票，可以改投，由发起人收票";
    case "猜谜": return "五次机会，先答对的人赢";
    default: return g.kind+(g.rule==="稀有"?" · 首项 5%，其余均分":" · 等概率抽取");
  }
}
