import { randomInt } from "node:crypto";

export const marks=["Ｘ","Ｏ"];
const lines=[[1,2,3],[4,5,6],[7,8,9],[1,4,7],[2,5,8],[3,6,9],[1,5,9],[3,5,7]];
const squares=[1,2,3,4,5,6,7,8,9];
export type Board={
  pieces:number[][];
  turn:number;
  moves:{side:number;at:number;removed?:number}[];
  vanishing:boolean;
  winner?:number;
  line?:number[];
  draw?:string;
  repeats:Record<string,number>;
};
export function board(vanishing=true):Board {
  return {pieces:[[],[]],turn:0,moves:[],vanishing,repeats:{}};
}
function empty(b:Board) {
  return squares.filter(n=>!b.pieces.some(row=>row.includes(n)));
}
export function play(b:Board,at:number) {
  if (b.winner!==undefined || b.draw || !empty(b).includes(at)) return false;
  const side=b.turn, own=b.pieces[side];
  own.push(at);
  const removed=b.vanishing && own.length>3 ? own.shift() : undefined;
  b.moves.push({side,at,removed});
  b.line=lines.find(line=>line.every(n=>own.includes(n)));
  if (b.line) b.winner=side;
  else {
    b.turn=1-side;
    // 顺序决定下次消失的棋子，不能只按占用的格子判重复。
    const key=JSON.stringify([b.turn,...b.pieces]);
    b.repeats[key]=(b.repeats[key]??0)+1;
    if (!empty(b).length) b.draw="棋盘已满";
    else if (b.repeats[key]>=3) b.draw="同一局面出现三次";
    else if (b.moves.length>=60) b.draw="已走满60步";
  }
  return true;
}
// 向前看三步。每个候选都按真实规则先移子再判断三连。
export function choose(b:Board) {
  function score(position:Board,at:number,depth:number):number {
    const next=structuredClone(position);
    play(next,at);
    if (next.winner!==undefined) return 100+depth;
    if (next.draw) return 0;
    if (!depth) return at===5 ? 2 : at%2 ? 1 : 0;
    return -Math.max(...empty(next).map(n=>score(next,n,depth-1)));
  }
  const options=empty(b).map(n=>({n,value:score(b,n,2)}));
  const best=Math.max(...options.map(o=>o.value));
  const choices=options.filter(o=>o.value===best);
  return choices[randomInt(choices.length)].n;
}
export function diagram(b:Board) {
  const cells=squares.map(n=>marks[b.pieces.findIndex(row=>row.includes(n))]??String.fromCharCode(0xff10+n));
  return [0,3,6].map(i=>cells.slice(i,i+3).join("│")).join("\n");
}
export function coordinate(line:string) {
  const match=/^(?:我先|我|我要)?(?:选|落子|下在|下|走|放在|放|第)?(?:第)?([0-9]{1,2}|[一二三四五六七八九]|[abc][123]|左上|右上|左下|右下|正中|中间|中心|上中|下中|左中|右中)(?:号位?|格|位|吧|啦|了)?$/.exec(line);
  if (!match) return;
  const s=match[1];
  if (/^[abc]/.test(s)) return (s.charCodeAt(0)-97)*3+Number(s[1]);
  if (/^\d/.test(s)) return Number(s);
  if (s==="正中" || s==="中心") return 5;
  return Math.max("一二三四五六七八九".indexOf(s),
    ["左上","上中","右上","左中","中间","右中","左下","下中","右下"].indexOf(s))+1;
}
