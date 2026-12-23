// 同一自然日重启或刷新时仍是同一件事，每个时段只揭晓已经发生的部分。
const stories = [
  {topic:"游戏",mood:"不服气",energy:0,steps:["挑了首新曲子","谱面最后两个键又按反了","终于把那两个键按对了，前面又漏了一个"],later:"昨天没打好的那首歌，今天还想再试一次"},
  {topic:"追番",mood:"好奇",energy:0,steps:["翻到一部画风很可爱的动画","原本只打算看开头，回过神已经两集了","被片尾的小彩蛋骗去倒回开头重看"],later:"昨天那部动画的片尾曲还在脑袋里转"},
  {topic:"休息",mood:"犯困",energy:-12,steps:["昨晚翻来覆去没睡好","午睡做梦梦到闹钟也在睡觉","打了好几个哈欠，打算早点睡"],later:"昨晚换了个枕头，舒服多了"},
  {topic:"美食",mood:"期待",energy:0,steps:["想试试画一张甜品菜单","菜单上画的草莓怎么看都像萝卜","给那颗草莓补了小点点，终于像了"],later:"昨天画的甜品菜单夹进了本子里"},
  {topic:"音乐",mood:"开心",energy:5,steps:["随机播放到了很喜欢的老歌","哼了一下午，第二句还是接不上","找到了歌词，原来第一句也唱错了"],later:"昨天哼错的那句歌，今天总算唱对了"},
  {topic:"日常",mood:"得意",energy:0,steps:["翻出半包舍不得用的贴纸","给最喜欢的那张挑了个位置","贴得歪了一点，干脆在旁边又贴了一张"],later:"昨天贴歪的两张贴纸，现在看还挺搭"},
];
const festivals:Record<string,string>={"01-01":"元旦","05-01":"劳动节","06-01":"儿童节","10-01":"国庆节","12-24":"平安夜","12-25":"圣诞节","12-31":"跨年夜"};
const wishes=["草莓蛋糕","芋圆奶茶","布丁","小鱼干","曲奇饼干","热可可","冰淇淋"];
const activities:Record<string,string>={游戏:"研究音游谱面",追番:"补番",休息:"午睡刚醒",美食:"画甜品菜单",音乐:"单曲循环",日常:"整理贴纸"};
function pick(n:number) {
  // 每两天一组，第二天有下文。相邻组错开，避免两组连续重复。
  const pair=Math.floor(n/2);
  const i=((Math.imul(pair,2654435761)>>>0)>>>9)%(stories.length/2);
  return stories[i*2+pair%2];
}
export function dailyStory(date:string,slot:number,minute:number) {
  const story=pick(slot);
  const nextDay=slot%2===1;
  const steps=nextDay ? [story.later] : story.steps;
  const hours=nextDay ? [9] : [9,14,19];
  const entries=steps.flatMap((title,i)=>minute>=hours[i]*60 ? [{hour:hours[i],title}] : []);
  const energy=!entries.length || nextDay ? 0 : story.topic==="休息" && minute>=780 ? -4 : story.energy;
  const mood=!entries.length ? undefined : nextDay ? "放松" :
    story.topic==="游戏" && entries.length===1 ? "期待" : story.mood;
  return {topic:story.topic,mood,energy,entries,current:entries.at(-1)?.title,activity:activities[story.topic],
    wish:wishes[(Math.imul(slot,2654435761)>>>8)%wishes.length],festival:festivals[date.slice(5)]};
}
