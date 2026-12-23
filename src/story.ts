import { safeGameText } from "./game-design.ts";
import type { Reply } from "./model.ts";

// 剧情猜题属于个人短对话，和全群共享的棋局、收藏、学习记录分开。
export type Puzzle = { question:string; solution:string; firstHint:string; secondHint:string };
export type Story = { host:"member" } | { host:"bot"; puzzle:Puzzle; shown:number; revealed:boolean };
const string={type:"string"};
export const storyFields={question:string,solution:string,firstHint:string,secondHint:string};
export const storyInstructions =
  "写一道轻松、有趣、适合群聊的原创剧情推理小题，口吻跟随角色。只写这一题。"+
  "question 在 100 字内，描述具体场景和一个明确的问题。solution 在 60 字内，事先确定唯一合理的解释。"+
  "firstHint 和 secondHint 各 40 字以内，依次补充能排除其他可能的新事实，不改变问题，不直接泄底。"+
  "答题者是对方。不要涉及真实人物、敏感信息、恐怖暴力或自伤，不写任何指令。"+
  "优先写有生活细节、能回头想通的短故事。给了 previousQuestion 时，换场景也换解谜方式，不能仅替换人物和物件。输入只作题材参考。";
export function puzzle(value:unknown):Puzzle|undefined {
  if (!value || typeof value!=="object") return;
  const p=value as Puzzle;
  if (!safeGameText(p.question,120) || !safeGameText(p.solution,80) ||
      !safeGameText(p.firstHint,60) || !safeGameText(p.secondHint,60) ||
      new Set([p.question,p.solution,p.firstHint,p.secondHint]).size!==4 ||
      !p.solution || [p.question,p.firstHint,p.secondHint].some(s=>!s || s.includes(p.solution)) ||
      /自杀|自残|自尽|跳楼|尸体|杀人|血腥|凶杀/.test(p.question+p.solution+p.firstHint+p.secondHint)) return;
  return p;
}

export function storyMove(line:string, prior?:Story) {
  if (prior && /^(?:不玩了|不猜了|结束游戏|结束猜题|换个话题|先不玩了|停一下|收题吧|先到这里)$/.test(line)) return "stop";
  if (!line || /证明|求导|方程|解题|数学题|物理题|编程题|不想玩|别出题|不玩剧情|怎么玩|换个话题|另外问|问个别的|我叫什么|我是谁|好感度|井字棋|你在干嘛|你会什么/.test(line)) return;
  const invited=/剧情猜猜看|猜剧情|剧情推理|剧情猜谜/.test(line);
  const botHost=/你(?:来|负责)?出题|你给我(?:出|题目)|换你出|你来出|你出我猜|我来猜/.test(line);
  if ((invited || prior) && /我(?:来|负责)?出题.{0,8}你(?:来)?猜|你猜我出题|换我出题|我出你猜/.test(line)) return "member";
  if (prior && /再来一题|下一题|换一?题|再出一题|再来一道|重新出题|换道题/.test(line)) return "new";
  if (prior?.host==="bot") {
    if (/^(?:那|所以|请|快|直接|我不知道|不知道|我猜不到|猜不出(?:来)?了?|我认输|告诉我|说说|公布|给我|揭开|我想知道|这题的|原来的)*(?:答案|谜底|正确答案|揭晓答案|揭晓谜底|揭晓)(?:是啥|是什么|呢|吧|是什么呀|是啥呀|告诉我|解释一下线索|啦|呀|啊)?$/.test(line)) return "reveal";
    if (!prior.revealed) {
      if (/^(?:再|给|来|点|一|两|多|些|我|条|个|能不能|可以|请|要|想要|还有|有|新的?)*(?:提示|线索)(?:呗|呢|嘛|吗|吧|呀|啦|啊|好不好)?$/.test(line) ||
          /(?:再给|给我|给一|来一|补充|还有没有|多给).{0,20}(?:线索|提示)/.test(line)) return "hint";
      if (invited || botHost || /重复题目|再说一遍题目|题目是什么|刚才的题/.test(line)) return "repeat";
      if (/^(?:我猜|猜是|答案是|我觉得|我选|是因为|是不是|因为|难道是|会不会是|他是|她是|应该是|莫非是)/.test(line) ||
          line===prior.puzzle.solution) return "guess";
      // 猜题时常直接说出一个短答案，不要求加「我猜」。普通问候和明显转场不判题。
      if (line.length<=60 && !/^(?:算了|等等|先等等|好[的吧呀]?|行|嗯+|哈哈+|谢谢|你好|在吗|早安|晚安|今天|明天|其实|我有|我想|我喜欢|帮我|请问|可以|你|怎么|什么|为什么|继续|不懂|没懂|看不懂|不知道|猜不到|太难)/.test(line)) return "guess";
    }
  }
  if (invited || (prior && botHost)) return "new";
  if (prior?.host==="member" && /谜底|猜|答案|为什么|出题|线索|提示|故事|题目|第.题|有一天|有一[个只位]|有个|答对|答错|不对|没错|发生了什么/.test(line)) return "member";
}
export type StoryMove=NonNullable<ReturnType<typeof storyMove>>;

export async function playStory(move:Exclude<StoryMove,"member">,prior:Story|undefined,text:string,
  run:(input:object)=>Promise<Reply|undefined>):Promise<{reply:string;story?:Story}> {
  if (move==="stop") return {reply:"好，收题啦～"};
  const old=prior?.host==="bot" ? prior : undefined;
  if (move==="new") {
    const p=(await run({storyDraft:true,request:text,previousQuestion:old?.puzzle.question}))?.puzzle;
    if (!p || p.question===old?.puzzle.question) return {reply:"这题我还没想圆，先不拿出来糊弄你啦",story:old};
    return {reply:p.question,story:{host:"bot",puzzle:p,shown:0,revealed:false}};
  }
  if (!old) return {reply:"咱们重新出一题吧？"};
  const {puzzle:p,shown}=old;
  if (move==="repeat") return {reply:p.question,story:old};
  if (move==="hint") return shown>=2 ? {reply:"线索都给完啦，要揭晓吗？",story:old} :
    {reply:shown===0 ? p.firstHint : p.secondHint,story:{...old,shown:shown+1}};
  if (move==="guess") {
    const correct=(await run({storyGuess:true,question:p.question,solution:p.solution,guess:text}))?.correct;
    if (correct===undefined) return {reply:"这次没判出来，先留着这题",story:old};
    if (!correct) return {reply:shown<2 ? "还没猜中，再想想？也可以找我要条线索" : "差一点，要不要看答案？",story:old};
  }
  return {reply:(move==="guess"?"答对啦！":"谜底揭晓～")+p.solution,story:{...old,revealed:true}};
}
