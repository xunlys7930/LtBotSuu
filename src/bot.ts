import { setTimeout as delay } from "node:timers/promises";
import type { Config } from "./config.ts";
import { aliases, groupRule } from "./groups.ts";
import { Store, day } from "./store.ts";
import { Model, clean, conversationalText, type Reply, type ReadTool } from "./model.ts";
import { Life } from "./companion.ts";
import { choiceCue, dreamContent, dreamCue, echoRequest, playfulEcho } from "./continuity.ts";
import { offersFor, servingHints } from "./meals.ts";
import { attitudeOf, hostile, resolveAttitude, type Attitude } from "./attitude.ts";
import { findJoke, JokeMemory, keyStage, stripName, type KeyStage } from "./jokes.ts";
import { ChatStyle, memeCue, nextFeeling, sceneOf, serious, toneQuote, type Feeling } from "./chat-style.ts";
import { decode, type Event, type Send } from "./onebot.ts";
import { compress, stickerDir, stickers, conversationImages, type Segment } from "./media.ts";
import { artLine, artworkQuestion, drawingPrivacy, drawingProgress, drawingSubject, generateImage, sensitiveArt, stickerRequest, stopDrawing, wantsDrawing } from "./drawing.ts";
import { archiveOriginal } from "./drawing-archive.ts";
import { Inbox } from "./inbox.ts";
import { recallChat, recallIntent } from "./recall.ts";
import { Reactions } from "./reactions.ts";
import { Knowledge } from "./knowledge.ts";
import { Learning } from "./learning.ts";
import { dailyWindow } from "./schedule.ts";
import { mentionsNameChange, nicknameChoice, requestedName } from "./names.ts";
import { asksForSilence, cancelName, capabilityQuestion, correctsTurn, defending, memoryLines, noMemory } from "./intent.ts";
import { Discussion, discussionUsers, topicUsers, byArrival, encodeDiscussion, opening, publicLine, related } from "./discussion.ts";
import { Relationships, persistNote } from "./relationships.ts";
import type { Sources } from "./observations.ts";
import { Games, asksForGames, gameTopic, boardTalk, allowResign, type Action } from "./games.ts";
import { RecentAnswers, answerParts, teaching, cutFeedback } from "./answers.ts";
import { playStory, storyMove, type Story } from "./story.ts";

type Turn = { question: string; answer: string };
type Thread = {
  artwork?: number;
  story?: Story;
  until: number;
  gameUntil?:number;
  displayName?: string;
  keyStage?: KeyStage;
  feeling?: Feeling;
  quotes: { id: string; text: string; scene?: string }[][];
  history: Turn[];
  summary?: string;
  // 原文窗口开头已有多少轮并入了摘要。每批最多五轮，避免逐轮重写。
  covered: number;
};
type Incoming = Event & {
  artCall?: boolean;
  artwork?: number;
  historyId?:number;
  nicknames?: boolean;
  regrouped?: boolean;
  boardVersion?:number;
  followUp?: boolean; jokeOnly?: boolean; nameRequest?: string; crowded?: boolean; joining?: boolean;
  recall?: boolean; beforeCall?: boolean; greeting?: boolean;
};
const leadTime = 90000;
// 单独叫人或指向上文才补前文。带独立新问题的 @ 不把先前闲聊变成问题的一部分。
function pointsBack(prompt: string) {
  if (!prompt || /我刚才|我刚刚|我发的|上一?条消息|(?:前面|上面)(?:的|那)/.test(prompt)) return true;
  const request = prompt.replace(/^(?:请|麻烦)?你?(?:帮我|给我)?/, "");
  return /^(?:看一下|看看|看下|看到了?吗|怎么看|怎么想|觉得呢|回答一下|说说|评价一下|上面|上边|刚才|刚刚|前面|上一条|上条|之前说的|我刚|我上面|这[个条张事句是咋样]|这怎么|咋办|怎么办|怎么回事|什么情况|啥意思|什么意思|然后呢)/.test(request);
}
type Painting = {
  user: string;
  controller: AbortController;
  sketch?: { label: string; idea: string; at: number; opening?: { id: string; text: string } };
  conversation?: Promise<void>;
};
type Room = {
  painting?: Painting;
  answers:RecentAnswers;
  games: {action:Action;time:number}[];
  playing:boolean;
  sources: Sources;
  batch: Incoming[];
  discussion: Discussion;
  slang: Map<string, { people: Set<string>; since: number }>;
  inFlight: Incoming[];
  awaiting: Map<string, number>;
  recent: Event[];
  unanswered: Event[];
  threads: Map<string, Thread>;
  reactions: Reactions;
  jokes: JokeMemory;
  style: ChatStyle;
  received: number;
  lastDouble?: number;
  timer?: NodeJS.Timeout;
  next: number;
  busy: boolean;
  answering: boolean;
  delivering: boolean;
  refused?: { user: string; at: number };
  recentCapability?: { user: string; at: number; topic: string };
  watchAfter: number;
  lastCommand: number;
  revision: number;
  participants: Set<string>;
  lastSticker?: { label: string; time: number };
};
function room(): Room {
  return {
    answers:new RecentAnswers(),
    games:[],playing:false,
    sources: new Map(),
    batch: [],
    discussion: new Discussion(),
    slang: new Map(),
    inFlight: [],
    awaiting: new Map(),
    recent: [],
    unanswered: [],
    threads: new Map(),
    reactions: new Reactions(),
    jokes: new JokeMemory(),
    style: new ChatStyle(),
    received: 0,
    next: 0,
    busy: false,
    answering: false,
    delivering: false,
    watchAfter: 0,
    lastCommand: 0,
    revision: 0,
    participants: new Set(),
  };
}
// 等真正轮到这批消息时再取前文。此时上一轮可能已成功回复，也可能选择了沉默。
function withLeadIns(r: Room, now: number, ttl: number) {
  if (!r.unanswered.length) return r.batch;
  const queued = new Set(r.batch.map(e => e.id));
  const heads = new Map<string, Incoming[]>();
  for (const call of r.batch) {
    if (!call.recall || heads.has(call.user)) continue;
    const space = 8 - r.batch.filter(e => e.user === call.user).length;
    if (!space) continue;
    const prior = r.unanswered.filter(e => e.user === call.user && !queued.has(e.id) &&
      e.time <= call.time && call.time - e.time <= leadTime && now - e.time < ttl);
    if (!prior.length) continue;
    // 很长的连发保留开头和最后改口，点名本身仍占一个位置。
    if (prior.length > space) prior.splice(space === 1 ? 0 : 1, prior.length - space);
    heads.set(call.user, prior.map(e => ({ ...e, followUp: undefined, beforeCall: true })));
  }
  if (!heads.size) return r.batch;
  return r.batch.flatMap(e => {
    const prior = heads.get(e.user);
    heads.delete(e.user);
    return prior ? [...prior, e] : [e];
  });
}
function text(value: string): Segment {
  return { type: "text", data: { text: clean(value, Infinity) } };
}

function quotedReply(thread: Thread | undefined, id: string, now: number) {
  if (!id || !thread || thread.until <= now) return;
  for (const parts of thread.quotes) {
    const match = parts.find((part) => part.id === id);
    if (match) return match;
  }
}

function quotedText(thread: Thread | undefined, id: string, now: number) {
  return quotedReply(thread, id, now)?.text;
}

function currentStory(thread:Thread|undefined,now:number,ttl:number) {
  if (!thread?.story || thread.until<=now || now-(thread.until-ttl)>300000) return;
  return thread.story;
}

export class Bot {
  c: Config;
  db: Store;
  model: Model;
  send: Send;
  now: () => number;
  rooms = new Map<string, Room>();
  art: ReturnType<typeof stickers>;
  artDir: string;
  inbox: Inbox;
  knowledge: Knowledge;
  learning: Learning;
  relationships: Relationships;
  games: Games;
  life: Life;
  tasks = new Set<Promise<void>>();
  stopped = false;
  constructor(c: Config, store: Store, model: Model, send: Send, artDir?: string) {
    this.c = c;
    this.db = store;
    this.model = model;
    this.now = model.now;
    this.artDir = artDir ?? stickerDir;
    this.art = stickers(this.artDir);
    this.inbox = new Inbox(this, send);
    this.knowledge = new Knowledge(store.db, c.bot);
    this.learning = new Learning(model, this.knowledge);
    this.relationships = new Relationships(store, c.bot);
    this.games=new Games(store,c.bot);
    this.life = new Life(store,c.bot);
    void this.knowledge.index();
    this.send = (scope, parts) => this.inbox.deliver(scope, parts, "bot");
  }
  track(task: Promise<void>) {
    const safe = task.catch(() => {
      console.log("task failed");
    });
    this.tasks.add(safe);
    void safe.finally(() => this.tasks.delete(safe));
  }
  async close() {
    this.stopped = true;
    this.model.stop.abort();
    for (const r of this.rooms.values()) clearTimeout(r.timer);
    await Promise.all(this.tasks);
    this.db.close();
  }
  getRoom(scope: string) {
    if (!this.rooms.has(scope)) this.rooms.set(scope, room());
    return this.rooms.get(scope)!;
  }
  paused() {
    return this.db.get("pause") === "1";
  }
  rule(scope: string) {
    return scope.startsWith("g:") ? this.c.rules.get(scope.slice(2)) : undefined;
  }
  setPaused(paused: boolean) {
    if (paused) this.learning.invalidate();
    this.db.set("pause", Number(paused));
    if (paused) for (const r of this.rooms.values()) this.cancel(r);
  }
  takeover(scope: string, manual: boolean) {
    if (manual && scope.startsWith("g:")) this.learning.invalidate(scope);
    this.inbox.setManual(scope, manual);
    const r = this.rooms.get(scope);
    if (r) {
      this.cancel(r);
      r.threads.clear();
    }
  }
  private cancelDrawing(r: Room) {
    r.painting?.controller.abort();
    r.painting = undefined;
  }
  private cancel(r: Room) {
    this.cancelDrawing(r);
    r.answers.clear();
    r.refused = r.recentCapability = undefined;
    r.games=[];
    r.sources.clear();
    r.revision++;
    r.discussion.clear();
    r.slang.clear();
    r.inFlight = [];
    r.answering = false;
    r.awaiting.clear();
    clearTimeout(r.timer);
    r.batch = [];
    r.recent = [];
    r.unanswered = [];
  }
  disconnect() {
    this.learning.invalidate();
    // 连接恢复时不重放旧队列；使断线期间才生成的回答失效。
    for (const r of this.rooms.values()) this.cancel(r);
  }
  update(next: Config) {
    const old = this.c;
    const adminsChanged = old.admins.size !== next.admins.size ||
      [...old.admins].some(id => !next.admins.has(id));
    this.learning.invalidate();
    for (const id of old.groups) if (!next.groups.has(id)) this.learning.invalidate("g:"+id);
    for (const [scope, r] of this.rooms) {
      const id = scope.slice(2);
      const allowed = scope.startsWith("g:") ? next.groups.has(id) : next.friends.has(id);
      if (old.key !== next.key || old.model !== next.model || old.imageModel !== next.imageModel ||
          old.imageLimit !== next.imageLimit || old.stop !== next.stop) this.cancelDrawing(r);
      if (
        !allowed ||
        old.persona !== next.persona ||
        old.ttl !== next.ttl ||
        old.history !== next.history ||
        old.aliases.join() !== next.aliases.join() ||
        (scope.startsWith("g:") &&
          JSON.stringify(old.rules.get(id) ?? groupRule(id)) !==
            JSON.stringify(next.rules.get(id) ?? groupRule(id))) ||
        old.vision !== next.vision ||
        old.watch !== next.watch ||
        old.owner !== next.owner ||
        adminsChanged ||
        old.outreach !== next.outreach
      ) {
        this.cancel(r);
        r.threads.clear();
        if (!allowed) this.rooms.delete(scope);
      }
    }
    if (old.key !== next.key || old.model !== next.model) this.model.blockedUntil = 0;
    // 连接鉴权和发送路径与模型共用同一配置引用。
    Object.assign(old, next);
    this.inbox.prune();
  }
  // 清除档案时，也使尚未返回的旧一轮失效，以免把刚删掉的内容又写回来。
  forget(scope: string, user: string) {
    this.inbox.forget(scope,user);
    this.db.forget(scope, user);
    this.relationships.forget(scope, user);
    this.games.forget(scope,user,this.now());
    this.life.forget(scope,user);
    const r = this.getRoom(scope);
    if (r.painting?.user === user) this.cancelDrawing(r);
    r.answers.forget(user);
    if (r.refused?.user === user) r.refused = undefined;
    if (r.recentCapability?.user === user) r.recentCapability = undefined;
    r.games=r.games.filter(g=>g.action.player.id!==user);
    if (r.participants.has(user) || r.discussion.has(user)) r.revision++;
    if (r.discussion.has(user)) r.discussion.clear();
    for (const item of r.slang.values()) item.people.delete(user);
    r.threads.delete(user);
    r.style.forget(user);
    for (const [id,ref] of r.sources) if (ref.user===user) r.sources.delete(id);
    r.awaiting.delete(user);
    r.batch = r.batch.filter((e) => e.user !== user);
    r.recent = r.recent.filter((e) => e.user !== user);
    r.unanswered = r.unanswered.filter(e => e.user !== user);
  }
  correctMemory(scope:string,user:string,token:string,value:string|null) {
    const room=this.rooms.get(scope);
    if (room?.participants.has(user) || room?.batch.some(e=>e.user===user) ||
        (room?.busy && room.discussion.has(user))) return "stale";
    const result=this.relationships.correct(scope,user,token,value,this.now());
    if (result==="ok" && room) {
      room.threads.delete(user);
      room.awaiting.delete(user);
      room.answers.forget(user);
      if (room.discussion.has(user)) room.discussion.clear();
      room.recent=room.recent.filter(e=>e.user!==user);
      room.unanswered=room.unanswered.filter(e=>e.user!==user);
    }
    return result;
  }
  setQuiet(quiet: boolean) {
    this.db.set("quiet", Number(quiet));
    for (const r of this.rooms.values()) {
      r.refused = r.recentCapability = undefined;
      r.sources.clear();
      r.recent = [];
      r.unanswered = [];
    }
  }
  receive(raw: unknown) {
    if (this.stopped) return;
    const c = this.c,
      now = this.now(),
      e: Incoming | undefined = decode(c, raw, now);
    if (!e || !this.db.fresh(e.id, now)) return;
    e.historyId=this.inbox.receive(e,raw) || undefined;
    if (this.inbox.manual(e.scope)) return;
    const r = this.getRoom(e.scope),
      group = e.scope.startsWith("g:");
    r.answers.prune(now,c.ttl);
    // 同一人发题后补的纯 @ 已经被正在生成的解答接住。别再回一句“在呢”冲掉原题。
    if (group && e.at && !e.text && !e.image && !e.quote && !r.batch.some(x=>x.user===e.user) &&
        (r.inFlight.some(x=>x.user===e.user && teaching.test(x.text)) || r.answers.justExplained(e.user,now))) return;
    e.sequence=++r.received;
    if (!group && e.text.startsWith("/")) {
      if (now - r.lastCommand < 1000) return;
      r.lastCommand = now;
      const answer = this.command(e);
      if (answer)
        this.track(this.send(e.scope, [text(conversationalText(answer, 500))]).then(() => {}));
      return;
    }
    if (this.paused()) return;
    if (group && !e.poke && !e.image && !e.quote && this.db.get("quiet") !== "1")
      r.style.observe(e.user, e.text, now);
    const thread = r.threads.get(e.user);
    const rule = this.rule(e.scope);
    const names = aliases(rule, c.aliases);
    const named = names.some((name) => e.text.toLowerCase().includes(name.toLowerCase()));
    const reference=group && rule?.quote!==false && r.answers.find(e.user,stripName(e.text,names),e.quote);
    if (!e.image && !e.poke && !e.text.includes("[提及他人]") && !reference &&
        (!group || rule?.quote!==false || e.at || named) && boardTalk.test(e.text)) {
      const chat=this.games.boardChat(e.scope,e.user,now);
      if (chat && (!e.quote || e.quote===chat.replyId)) e.boardVersion=chat.version;
    }
    const artText = artLine(e.text, names);
    const sketch = r.painting?.user === e.user ? r.painting.sketch : undefined;
    const artQuote = e.quote && rule?.quote !== false ? this.inbox.drawing(e.scope, e.quote) : undefined;
    const reply = quotedText(thread, e.quote, now) !== undefined || !!(e.quote && reference) ||
      (rule?.quote !== false && (sketch?.opening?.id === e.quote || !!artQuote));
    const watching = group && (rule?.watch ?? c.watch) && this.db.get("quiet") !== "1";
    // 只有本人能消耗自己的续聊机会。有人在模型生成期间补充，也先按本人排队。
    for (const [user, until] of r.awaiting) if (until <= now) r.awaiting.delete(user);
    const awaiting = r.awaiting.has(e.user);
    r.awaiting.delete(e.user);
    const elsewhere = e.quote || e.text.includes("[提及他人]");
    const personal = !e.poke && !e.mention && !e.text.includes("[提及他人]") && (!e.quote || reply);
    const hush = personal && asksForSilence(e.text,names);
    if (personal && r.painting?.user === e.user && (stopDrawing.test(artText) || hush)) {
      this.cancelDrawing(r);
      if (!hush) this.track(this.send(e.scope, [text("好，收笔啦")]).then(() => {}));
      return;
    }
    const active = r.answering && !r.delivering && r.inFlight.some(x => x.user === e.user);
    if (personal && (hush || noMemory.test(e.text) || correctsTurn(e.text))) {
      const affected=[...r.batch,...(active?r.inFlight:[])].filter(x=>x.user===e.user);
      if (!affected.length && (hush || noMemory.test(e.text))) {
        const prior=r.unanswered.findLast(x=>x.user===e.user && now-x.time<=Math.min(leadTime,c.ttl));
        if (prior) affected.push(prior);
      }
      if (hush || noMemory.test(e.text)) affected.push(e);
      this.inbox.markRecall(affected.map(x=>x.historyId),false);
    }
    // 尚未发出第一条时，本人明确更正才重排。保留同批其他人的问题和正常补充。
    if (active && personal && (hush || correctsTurn(e.text) || noMemory.test(e.text) ||
        (cancelName.test(e.text) && r.inFlight.some(x => x.user===e.user && x.nameRequest!==undefined)))) {
      const retry = r.inFlight.filter(x => !hush || x.user !== e.user);
      r.revision++;
      r.inFlight = [];
      r.answering = false;
      r.batch.unshift(...retry);
    }
    const pending = r.batch.find(x => x.user === e.user);
    if (hush && (active || !group || e.at || named || reply || (pending && !pending.followUp))) {
      r.batch = r.batch.filter(x => x.user !== e.user);
      r.unanswered = r.unanswered.filter(x => x.user !== e.user);
      r.recent = r.recent.filter(x => x.user !== e.user);
      this.schedule(e.scope,r);
      return;
    }
    if (
      group && ((awaiting && (sketch || (thread && thread.until > now))) || (r.answering && r.participants.has(e.user))) &&
      rule?.quote !== false && !e.at && !e.poke && !named && !elsewhere && !pending
    ) {
      e.followUp = true;
    }
    // 明确引用只认原消息。无引用时，只有本人可以接着问最近的画，作画中不拿上一张充数。
    if (personal && artText && !e.pictures && !hush && !noMemory.test(e.text) && rule?.quote !== false &&
        !wantsDrawing(artText) && stickerRequest(artText) === undefined) {
      const recent = thread && thread.until > now && now - (thread.until - c.ttl) < 120000 ? thread.artwork : undefined;
      if (e.quote) e.artwork = artQuote?.id;
      else if (r.painting?.user !== e.user && artworkQuestion(artText, recent !== undefined) &&
          (!group || e.at || named || e.followUp || (recent !== undefined && /你画|你的画/.test(artText)))) {
        e.artwork = recent ?? this.inbox.drawing(e.scope, "", e.user)?.id;
        if (group && !e.at && !named && e.artwork !== undefined) e.followUp = true;
      }
    }
    const direct =
      !group ||
      (personal && r.painting?.user === e.user && rule?.quote !== false && drawingProgress.test(artText)) ||
      !!e.followUp ||
      (e.boardVersion!==undefined && !named && !e.at) ||
      (watching && !!reference && reference.context.feedback && !named && !e.at && !elsewhere && !e.poke) ||
      (e.at && rule?.at !== false) ||
      (e.poke && rule?.poke !== false) ||
      (named && rule?.named !== false) ||
      (reply && rule?.quote !== false);
    if (!direct && (e.poke || e.at || named || reply)) return;
    // 不把主动看群、旁人插话或无关续聊变成付费动作。
    const followingArt = e.followUp && thread && now - (thread.until - c.ttl) < 120000 &&
      (drawingSubject(artText) || /画画|画图|生图|手绘|会画/.test(thread.history.at(-1)?.question ?? "") ||
        (stickerRequest(artText) !== undefined && this.inbox.drawing(e.scope, "", e.user)));
    e.artCall = !!(direct && !e.poke && !e.mention && !e.text.includes("[提及他人]") &&
      (!group || (e.at && rule?.at !== false) || (named && rule?.named !== false) ||
        (reply && rule?.quote !== false) || followingArt ||
        (r.painting?.user === e.user && drawingProgress.test(artText))));
    // 发过游戏单的同一人可以直接选游戏，不把另一个人的“抽卡”也当作给小酥的指令。
    const picking=group && rule?.quote!==false && !elsewhere && !e.poke && !e.image &&
      ((thread?.gameUntil??0)>now || (r.playing && r.participants.has(e.user)) ||
        r.games.some(g=>g.action.player.id===e.user));
    const called=!!(direct && (!e.followUp || asksForGames(stripName(e.text,names))));
    if (!e.quote || rule?.quote!==false || called) {
      const action=this.games.action(e,names,called,this.roleOf(e.user)!=="普通用户",r.playing || r.games.length>0,picking);
      if (action) {
        r.recent=r.recent.filter(x=>x.user!==e.user);
        r.unanswered=r.unanswered.filter(x=>x.user!==e.user);
        if (r.games.length<24) r.games.push({action,time:now});
        this.schedule(e.scope,r);
        return;
      }
    }
    if (thread && (elsewhere || !direct)) delete thread.gameUntil;
    // 旁人接入公开话题时，先保留原话题。不因路人插话丢掉正在讨论的人。
    // 看群窗口由全群共用，会被别人的请求清空。未答前文单独保留，不能跨越转向他人的消息。
    if (watching) {
      this.relationships.observations.observe(e,names,r.sources,!!(e.at || named || reply));
      if (elsewhere || e.poke || /^\//.test(e.text)) {
        r.unanswered = r.unanswered.filter(line => line.user !== e.user);
      } else if ((!direct && (!pending || pending.followUp || pending.joining || pending.jokeOnly)) || e.followUp) {
        r.unanswered.push({ ...e });
        if (r.unanswered.length > 128) r.unanswered.shift();
      }
    }
    const open = watching && rule?.quote !== false && !reference && e.boardVersion===undefined && !elsewhere && publicLine(e, names);
    if (open && !direct && !pending) {
      const previous = [...r.inFlight, ...r.batch].some(other => {
        const line = publicLine(other, names);
        return line && related(line, open, names);
      });
      if (previous || r.discussion.context([e], names, now).length) e.joining = true;
    }
    if (!direct && !e.joining && !pending && !awaiting && r.awaiting.size < 2 && !r.answering && !r.batch.length &&
        !(r.painting?.sketch && r.awaiting.has(r.painting.user)))
      r.awaiting.clear();
    if (!direct && elsewhere && pending) return;
    if (!direct && pending?.joining) e.joining = true;
    if (direct && !e.followUp) {
      if (pending) {
        delete pending.followUp;
        delete pending.jokeOnly;
        delete pending.joining;
      }
      // 普通旁观彩蛋给点名让路，已接到的个人问题和续聊不受其他人打断。
      if (r.batch[0]?.jokeOnly) r.batch = [];
    }
    if ((direct || (pending && !pending.joining && !pending.jokeOnly)) && personal && !e.image) {
      if (!/[?？“”「」'"]/.test(e.text)) e.nicknames=nicknameChoice(stripName(e.text,names));
      if (e.nicknames===undefined) e.nameRequest = requestedName(e.text, names);
      else if (!e.nicknames) {
        const preferred=this.db.preferredName(e.scope,e.user);
        if (preferred && (e.text.includes("叫我"+preferred) || e.text.includes("喊我"+preferred))) e.nameRequest="";
      }
    }
    if (!direct && !pending && !e.joining) {
      if (!(rule?.watch ?? c.watch) || this.db.get("quiet") === "1") return;
      if (!elsewhere && !e.image && !r.batch.length && findJoke(e.text, names)) {
        // 未点名的口令先等连发和改口，合并后再决定是否接梗。
        e.jokeOnly = true;
      } else {
        r.recent.push(e);
        if (r.recent.length > 40) r.recent.shift();
        return;
      }
    }
    if (watching && direct && !e.followUp && !elsewhere && !e.poke && !e.nameRequest && (named || e.at)) {
      e.recall = pointsBack(stripName(e.text, names));
    }
    // 保留各人首句和最近的七次补充，排队顺序按首次呼叫，不能挤掉别人的问题。
    const own = r.batch.filter(item => item.user === e.user);
    if (!own.length && new Set(r.batch.map(item => item.user)).size >= 32) return;
    if (own.length >= 8) r.batch.splice(r.batch.indexOf(own[1]), 1);
    if (group && ((e.followUp && r.awaiting.size > 0) || (r.answering && !r.participants.has(e.user)) ||
        r.batch.some(item => item.user !== e.user))) e.crowded = true;
    r.batch.push(e);
    this.schedule(e.scope, r);
  }
  private roleOf(user: string) {
    if (user === this.c.owner) return "主人";
    return this.c.admins.has(user) ? "管理员" : "普通用户";
  }
  command(e: Event) {
    const role = this.roleOf(e.user);
    const owner = role === "主人", admin = owner || role === "管理员";
    const [cmd, ...args] = e.text.split(/\s+/);
    const arg = args.join(" ");
    if (cmd === "/公开记住" && arg) {
      this.db.note("public", e.user, clean(arg, 50), this.now());
      return "这条偏好会在你参与的所有已接入群聊中使用。";
    }
    if (cmd === "/忘记公开") {
      this.db.forget("public", e.user);
      for (const [scope, r] of this.rooms) {
        if (scope.startsWith("g:")) {
          r.threads.delete(e.user);
          if (r.participants.has(e.user)) r.revision++;
        }
      }
      return "已清除你主动公开的档案。";
    }
    if (cmd === "/我的记忆" || cmd === "/忘记") {
      if (arg && !this.c.groups.has(arg)) return "请填已接入的群号，留空是本次私聊。";
      const scope = arg ? "g:" + arg : e.scope;
      if (cmd === "/我的记忆") return this.relationships.personalSummary(scope, e.user, this.now());
      this.forget(scope, e.user);
      return arg ? "已清除你在这个群里的个人档案和续聊上下文。" : "已清除你的私聊档案和续聊上下文。";
    }
    if (!admin) return;
    const target = "g:" + (args[0] || [...this.c.groups][0]);
    const groupKnown = this.c.groups.has(target.slice(2));
    switch (cmd) {
      case "/用量": {
        const u=this.db.tokenUsage(this.c.bot,this.now());
        return "今日请求 "+this.db.count(this.now())+"/"+this.c.limit+
          "，生图 "+this.db.imageCount(this.now())+"/"+this.c.imageLimit+
          "，其中本账号有用量回报 "+(u.reports ?? 0)+" 次。累计 "+(u.total ?? 0)+" Token，输入 "+
          (u.input ?? 0)+"（含缓存 "+(u.cached ?? 0)+"），输出 "+(u.output ?? 0)+"（含推理 "+(u.reasoning ?? 0)+"）。";
      }
      case "/小酥状态": {
        if (!groupKnown) return "请填写已接入的群号。";
        const s=this.life.status(target,this.now());
        return s.activity+"，精力 "+s.energy+"，饱腹 "+s.fullness+"，无聊 "+s.boredom+
          "，想吃"+s.wish+"。"+(s.interest ? "最近在聊"+s.interest+"。":"")+
          "今天想"+s.goal+(s.goalMet ? "，已完成。":"。");
      }
      case "/状态":
      case "/额度":
        return (
          (this.paused() ? "已暂停" : "运行中") +
          "，今日请求 " +
          this.db.count(this.now()) +
          "/" +
          this.c.limit +
          (this.db.get("quiet") === "1" ? "，潜水中" : "")
        );
      case "/暂停":
      case "/恢复":
        this.setPaused(cmd === "/暂停");
        return cmd === "/暂停" ? "暂停聊天" : "恢复聊天";
      case "/潜水":
      case "/活跃":
        this.setQuiet(cmd === "/潜水");
        return cmd === "/潜水" ? "已关闭主动接话" : "已退出潜水模式";
      case "/心情":
        if (groupKnown) return "群内心情 " + this.db.mood(target, this.now()) + "（-5 到 5）";
        break;
      case "/日记":
        if (owner && groupKnown) {
          const date = args[1] || this.db.get("lastDiary:" + target);
          const log = this.db.journal(target, date);
          return log ? date + "\n" + log.entry + "\n梦境（虚构） " + log.dream : "还没有这天的日记";
        }
        break;
      case "/清除群记忆":
        if (owner && groupKnown && /^\d+$/.test(args[1] ?? "")) {
          this.forget(target, args[1]);
          return "已清除该成员在这个群的个人档案。";
        }
        break;
      case "/记住":
        if (owner && arg) {
          this.db.note(e.scope, e.user, clean(arg, 60), this.now());
          this.db.set("ownerActive", this.now());
          this.db.set("waiting", 0);
          return "已记到主人私聊档案。";
        }
        break;
    }
  }
  private drawingStatus(scope: string) {
    const c = this.c, now = this.now();
    return {
      enabled: !c.dry && this.rule(scope)?.drawing !== false && c.imageLimit > 0 && now < c.stop &&
        this.db.imageCount(now) < c.imageLimit,
      busy: !!this.rooms.get(scope)?.painting,
      autoStickers: scope.startsWith("g:") && c.autoStickers && (this.rule(scope)?.vision ?? c.vision) && !c.dry,
    };
  }
  // 只看已送达作品的小图。不带约画原话、参考图、成员信息或聊天历史，不占用会话的画笔。
  private async reviewDrawing(scope: string, r: Room, id: number, image: string) {
    const revision = r.revision, key = this.c.key, model = this.c.model;
    const valid = () => {
      if (this.stopped || this.paused() || r.revision !== revision || this.inbox.manual(scope) ||
          this.c.key !== key || this.c.model !== model || !this.c.imageLimit || this.now() >= this.c.stop ||
          !this.drawingStatus(scope).autoStickers || this.art.length >= 32) return false;
      const entry = this.inbox.drawing(scope, id);
      return !!entry && !entry.saved;
    };
    if (!valid() || this.art.some(item => item.seg.data.file === "base64://" + image)) return;
    const thumbnail = await compress(Buffer.from(image,"base64"), 256);
    if (!thumbnail || !valid()) return;
    const labels = this.art.map(item => item.label).filter(s => /^[\p{Script=Han}]{2,12}$/u.test(s) && !sensitiveArt.test(s));
    const choice = await this.model.run("curate", { labels }, thumbnail, valid);
    if (!choice?.collectAs || !valid() || this.art.some(item => item.label === choice.collectAs)) return;
    try {
      await this.inbox.saveDrawing(scope, id, choice.collectAs, valid, true);
    } catch {
      // 手动收藏、重名、满库或权限变化都不影响原画和消息。
      if (valid()) console.warn("手绘表情未入库，原图不受影响");
    }
  }
  private async artTurn(scope: string, r: Room, user: string, events: Incoming[], request: string,
    save: string | undefined, pictures: (string | undefined)[], valid: () => boolean) {
    const c = this.c, group = scope.startsWith("g:"), rule = this.rule(scope);
    const quote = events.find(e => e.quote)?.quote ?? "";
    const source = events.find(e => e.text && e.artCall) ?? events[0];
    const privacy = drawingPrivacy(request);
    const remember = !noMemory.test(request) && privacy.archive;
    const message = (line: string) => {
      const parts: Segment[] = [];
      if (group) parts.push({ type: "reply", data: { id: source.id.split(":").at(-1)! } });
      if (line) parts.push(text(line));
      return parts;
    };
    const respond = async (line: string, art?: { image: string; label: string; file?: string; candidate?: boolean }, active = valid) => {
      if (!active()) return;
      const parts = message(line);
      if (art) parts.push({ type: "image", data: { file: "base64://" + art.image } });
      const id = art ? await this.inbox.deliver(scope, parts, "bot", remember ? { user, label: art.label, file: art.file } : undefined)
        : await this.send(scope, parts);
      if (!id || !active()) return;
      const entry = art && remember ? this.inbox.drawing(scope, id) : undefined;
      if (art?.file && entry?.file === art.file && art.candidate && group && !pictures.length &&
          privacy.share && this.drawingStatus(scope).autoStickers)
        this.track(this.reviewDrawing(scope, r, entry.id, art.image));
      const end = this.now();
      this.inbox.markRecall(events.map(e => e.historyId), false);
      r.next = end + (rule?.cooldown ?? c.cooldown);
      if (group) {
        this.db.activity(scope, day(end), "direct", 0, !!pictures.length, rule?.diary ?? c.diary);
        r.watchAfter = end + Math.max(600000, c.interval);
      }
      if (!remember) return;
      const thread = r.threads.get(user);
      const prior = thread && thread.until > end ? thread : undefined;
      const answer = art ? line + " [已发手绘图：" + art.label + "]" : line;
      r.threads.set(user, {
        ...prior, artwork: entry?.id, until: end + c.ttl, covered: Math.max(0, (prior?.covered ?? 0) - 1),
        history: [...(prior?.history ?? []), { question: request, answer }].slice(-c.history),
        quotes: [...(prior?.quotes ?? []), [{ id, text: answer }]].slice(-c.history),
      });
      if (group && rule?.quote !== false) r.awaiting.set(user, end + c.ttl);
    };
    if (save !== undefined) {
      if (this.roleOf(user) === "普通用户") return respond("你可以在 QQ 里收藏这张图呀。指定加入我的共用表情库得请主人或管理员来");
      const entry = this.inbox.drawing(scope, quote, user);
      if (!entry || (quote && rule?.quote === false))
        return respond("没找到那张画，引用我刚发的手绘图再说「存成表情包」吧");
      if (entry.saved) return respond("这张已经存过啦，叫「" + entry.saved + "」");
      try {
        const label = await this.inbox.saveDrawing(scope, entry.id, save, valid);
        return respond("收进共用表情库啦，叫「" + label + "」");
      } catch (err) {
        return respond(err instanceof Error && /重名/.test(err.message)
          ? "没存上，可能重名了，或者表情库已经满 32 张了" : "没存上，换个简短的中英文名字试试？");
      }
    }
    if (r.painting) return respond(r.painting.user === user ? "还在画这张呢，等我一下呀" : "手上这张还没画完，等会儿再喊我吧");
    if (rule?.drawing === false || !c.imageLimit) return respond("这里还没开画画功能呢");
    if (c.dry) return respond("现在是本机预览，这次不会调用生图模型");
    if (!this.drawingStatus(scope).enabled || this.db.count(this.now()) + 2 > c.limit)
      return respond("这会儿没有可用的画画额度啦");
    if (sensitiveArt.test(request.normalize("NFKC"))) return respond("换个不带隐私和链接的题材吧");
    if (request.length > 1200) return respond("这张想放的东西太多了，挑最想画的几处告诉我吧");
    const subject = drawingSubject(request);
    let drawingReference: string | undefined;
    if (subject && subject !== "recent") {
      drawingReference = dreamContent(this.db, c.bot, scope, this.now(), subject, remember && group && (rule?.diary ?? c.diary));
      if (!drawingReference) return respond("那晚的梦记不清啦，给我说个画面好不好？");
    } else if (subject && !pictures.length) {
      // 只找本人在当前会话收到的回复。明确引用找不到时，不能拿最近的话顶替。
      const thread = r.threads.get(user), now = this.now();
      if (rule?.quote !== false && thread && thread.until > now)
        drawingReference = quote ? quotedReply(thread, quote, now)?.scene :
          now - (thread.until - c.ttl) < 120000 ? thread.quotes.at(-1)?.[0]?.scene : undefined;
      if (!drawingReference || sensitiveArt.test(drawingReference.normalize("NFKC")))
        return respond("你想画哪一幕呀？引用我刚才说的那句，或者告诉我画面吧");
    }
    const job: Painting = { user, controller: new AbortController() };
    r.painting = job;
    const active = () => !this.stopped && !job.controller.signal.aborted && r.painting === job &&
      !this.inbox.manual(scope) && !this.paused() && this.now() < c.stop;
    const current = () => active() && valid();
    const done = () => { if (r.painting === job) r.painting = undefined; };
    let dispatched = false;
    try {
      const { images } = await conversationImages((rule?.vision ?? c.vision) ? pictures : [], request, false);
      if (!current()) return;
      if (pictures.length && images.length !== pictures.length)
        return await respond("参考图没看全，发一两张能看清的图，或者用文字告诉我想画什么吧");
      const result = await this.model.run("direct", { drawingRequest: request, drawingReference }, images, current);
      if (!current()) return;
      const plan = result?.drawing;
      if (!plan) return await respond(result?.reply || "没想好这张怎么下笔，换个说法试试？");
      // 构思只在本次任务里使用。开场白只有在 QQ 确认后才算说过。
      const continuing = remember && group && rule?.quote !== false;
      if (remember) job.sketch = { label: plan.label, idea: plan.scene, at: this.now() };
      if (continuing) r.awaiting.set(user, this.now() + c.ttl);
      // 画图比聊天慢，交给独立任务。停机、断线、撤销、接管等会取消这张画。
      const opening = plan.opening;
      const timer = opening && setTimeout(() => {
        if (active()) this.track(this.send(scope, message(opening)).then(id => {
          if (!id || !active() || !job.sketch) return;
          job.sketch.opening = { id, text: opening };
          job.sketch.at = this.now();
          if (continuing) r.awaiting.set(user, this.now() + c.ttl);
        }));
      }, 4000);
      const image = generateImage(this.model, plan, job.controller.signal).finally(() => {
        if (timer) clearTimeout(timer);
      });
      this.track(image.then(async resultImage => {
        if (!active() || !resultImage) return;
        // 只等本人已在回答的这一轮，避免送图后才说“还在画”，或旧对话覆盖成图记录。
        if (job.conversation) await job.conversation.catch(() => {});
        if (!active()) return;
        job.sketch = undefined;
        if (resultImage.image) {
          const file = remember && resultImage.original
            ? archiveOriginal(this.db.drawingsDir, this.now(), plan.label, resultImage.original) : undefined;
          await respond(result.reply || "画好啦", { image: resultImage.image, label: plan.label,
            file, candidate: plan.stickerCandidate }, active);
        }
        else await respond(resultImage.error || "这次没画成……", undefined, active);
      }).finally(done));
      dispatched = true;
    } finally {
      if (!dispatched) done();
    }
  }
  private readTool(scope:string,user:string,line:string):ReadTool|undefined {
    if (/改成|设为|清空|加满|扣分|加分|重置|管理员|其他人|别人|\d{5}|提及他人/.test(line)) return;
    if (/^(?:你|你们)?(?:现在|都)?(?:可以|能|会|有)?(?:调用|使用|用|调)?(?:一下|什么|哪些|啥|什么样的)?工具(?:吗|呢|呀)?$/.test(line))
      return {name:"get_capabilities",description:"查看此会话目前支持的查询和游戏操作",
        read:()=>({queries:["近况","你和我的关系","自己的共同回忆"],drawing:this.drawingStatus(scope),
          games:this.games.catalog(scope,this.now()),playing:!!this.games.boardChat(scope,user,this.now())})};
    if (/^(?:你)?(?:现在|今天|最近)?(?:在干嘛|在做什么|在忙什么|饿不饿|饿了吗|想吃什么|状态如何)|今日目标|今天的?小?目标|你的状态|你今天想做什么/.test(line))
      return {name:"get_status",description:"查看小酥此刻的虚拟日常和今天的小目标",
        read:()=>this.life.describe(scope,this.now(),true)};
    if (/对我.*(?:好感|印象|感觉)|我们(?:俩)?(?:算|是什么|熟|关系)|咱俩.*关系|我的好感度|^(?:查询|看看|查一下)好感度$/.test(line))
      return {name:"get_relationship",description:"了解小酥和这位发言者在本会话中的相处情况",
        read:()=>{
          const bond=this.relationships.describe(scope,user,line,this.now());
          const observed=scope.startsWith("g:") && (this.rule(scope)?.watch ?? this.c.watch) && this.db.get("quiet")!=="1"
            ? this.relationships.observations.summary(scope,this.now(),[user]).get(user) : undefined;
          return {familiarity:bond?.familiarity ?? (observed?"群里见过":"刚认识"),traits:observed?.traits,
            connection:bond?.connection,often:bond?.often,
            recent:this.relationships.recall(scope,user).events.slice(0,2)};
        }};
    if (/还记得我(?:们)?(?:上次|以前|之前|那天)|我们上次|咱俩以前|共同回忆|一起经历过/.test(line))
      return {name:"recall_memory",description:"查这位发言者在当前会话里提过的几件往事，不含其他人的档案",
        read:()=>this.relationships.recall(scope,user)};
  }
  schedule(scope: string, r: Room) {
    if (r.busy || this.stopped) return;
    clearTimeout(r.timer);
    // 棋步不能像聊天一样合并。按收到顺序逐步确认，送达前不推进存档。
    while (r.games.length) {
      const {action,time}=r.games.shift()!;
      if (time+this.c.ttl<=this.now()) continue;
      const revision=r.revision;
      const valid=()=>!this.stopped && !this.paused() && !this.inbox.manual(scope) && revision===r.revision;
      if (!valid()) return;
      r.playing=r.busy=true;
      r.participants=new Set([action.player.id]);
      this.track(this.games.handle(scope,action,this.now(),
        async gameWorkshop=>(await this.model.run("direct",{gameWorkshop},undefined,valid))?.game,
        line=>this.send(scope,[text(line)]),valid,
        topic=>this.relationships.played(scope,action.player.id,this.now(),topic,action.player.name)).then(result=>{
          if (!result || !valid()) return;
          const user=action.player.id,end=this.now(),old=r.threads.get(user);
          const prior=old && old.until>end ? old : undefined;
          const gameUntil=end+Math.min(180000,this.c.ttl);
          const turn={question:action.raw,answer:result.text};
          r.threads.set(user,{
            until:end+this.c.ttl,gameUntil,displayName:prior?.displayName,
            history:[...(prior?.history??[]),turn].slice(-this.c.history),
            quotes:[...(prior?.quotes??[]),[result]].slice(-this.c.history),
            summary:prior?.summary,covered:Math.max(0,(prior?.covered??0)-1),
          });
          if (scope.startsWith("g:") && this.rule(scope)?.quote!==false) r.awaiting.set(user,gameUntil);
        }).finally(()=>{
          r.busy=r.playing=false;
          r.participants.clear();
          this.schedule(scope,r);
        }));
      return;
    }
    if (!r.batch.length) return;
    const first = r.batch[0];
    const last = r.batch.findLast(e => e.user === first.user || e.joining)!;
    const until = Math.min(first.time + this.c.wait, last.time + this.c.merge);
    const timer = r.timer = setTimeout(
      () => this.track((async () => {
        r.batch = r.batch.filter(e => e.time + this.c.ttl > this.now());
        if (!r.batch.length || this.paused()) return;
        if (r.batch[0] !== first) return this.schedule(scope, r);
        const names = aliases(this.rule(scope), this.c.aliases);
        const batch = withLeadIns(r, this.now(), this.c.ttl);
        const revision = r.revision;
        const people = new Set(batch.map(e => e.user));
        const together = people.size > 1 && people.size <= 6 && batch.every(e =>
          !e.poke && !e.quote && !e.image && !e.followUp &&
          /^(?:在吗|早安?|晚安|嗨|你好|哈喽|我也来|我也是)?$/.test(stripName(e.text, names)));
        const separate = new Set(batch.filter(e=>{
          const line=stripName(e.text,names);
          const art = artLine(e.text,names);
          return e.artwork !== undefined || r.painting?.user === e.user || wantsDrawing(art) || stickerRequest(art) !== undefined ||
            e.boardVersion!==undefined || e.nicknames!==undefined || cutFeedback(e.text) || e.beforeCall ||
            recallIntent(line) || storyMove(line,currentStory(r.threads.get(e.user),this.now(),this.c.ttl));
        }).map(e=>e.user));
        const isolated = separate.has(first.user);
        const nearby = !isolated && !together ? this.nearby(scope,r,batch,names) : [];
        const candidates = [...batch,...nearby].filter(e=>e.user===first.user || !separate.has(e.user));
        const chosen = isolated ? new Set([first.user]) :
          together && !separate.size ? people : await topicUsers(candidates,names);
        if (r.timer!==timer || r.busy || this.stopped || this.paused()) return;
        if (revision!==r.revision) return this.schedule(scope,r);
        const events = candidates.filter(e => chosen.has(e.user)).sort(byArrival);
        r.batch = r.batch.filter(e => !chosen.has(e.user));
        // 本次点名已划定话题边界，不把因条数限制略过的旧句留给下次点名。
        const called = new Set(events.filter(e => e.recall !== undefined || e.nameRequest).map(e => e.user));
        if (called.size) r.unanswered = r.unanswered.filter(e => !called.has(e.user));
        if (r.batch.length) {
          first.crowded = true;
          for (const e of r.batch) e.crowded = true;
        }
        this.start(scope, r, events, events.every(e => e.joining) ? "watch" : "direct");
      })()),
      Math.max(0, Math.max(r.next, until) - this.now()),
    );
  }
  private nearby(scope:string,r:Room,batch:Incoming[],names:string[]):Incoming[] {
    if (!scope.startsWith("g:") || this.rule(scope)?.quote===false ||
        !(this.rule(scope)?.watch ?? this.c.watch) || this.db.get("quiet")==="1") return [];
    const users = new Set(batch.map(e=>e.user));
    // 每个旁观者只取刚才的一句。明确叫到别人、引用和私事不参与语义匹配。
    const found:Incoming[]=[], first=publicLine(batch[0],names);
    if (!first) return found;
    for (const e of r.recent.slice(-5).reverse()) {
      if (users.has(e.user)) continue;
      users.add(e.user);
      const line=publicLine(e,names);
      const earlier=e.time<=batch[0].time && line && related(line,first,names);
      if (!e.quote && Math.abs(e.time-batch[0].time)<=Math.min(earlier?30000:8000,this.c.ttl) && line)
        found.unshift({...e,joining:true});
    }
    return found;
  }
  start(scope: string, r: Room, events: Incoming[], kind: "watch" | "direct" | "owner") {
    if (this.inbox.manual(scope)) return;
    r.busy = true;
    r.delivering = false;
    r.answering = kind === "direct" && !events[0].jokeOnly;
    r.inFlight = events;
    r.participants = new Set(events.map((e) => e.user));
    r.recent = [];
    r.watchAfter = this.now() + this.c.interval;
    const painting = r.painting;
    const turn = this.talk(scope, r, events, kind);
    if (painting?.sketch && kind === "direct" && events.every(e => e.user === painting.user))
      painting.conversation = turn;
    this.track(
      turn.finally(() => {
        r.busy = false;
        r.playing = false;
        r.answering = false;
        r.inFlight = [];
        r.participants.clear();
        // 看群后决定沉默、调用失败或已取消时，不给下一次直接呼叫加冷却。
        this.schedule(scope, r);
      }),
    );
  }
  async talk(scope: string, r: Room, events: Incoming[], kind: "watch" | "direct" | "owner") {
    const revision = r.revision;
    const received = r.received;
    const passive = !!events[0].jokeOnly;
    const now = this.now(),
      group = scope.startsWith("g:"),
      direct = kind === "direct";
    const users = [...new Set(events.map((e) => e.user))];
    const single = users.length === 1 && direct ? users[0] : undefined;
    const current = single ? r.threads.get(single) : undefined;
    const thread = current && current.until > now ? current : undefined;
    const history = thread?.history ?? [];
    const summarizeFirst = history.length === this.c.history && !thread?.covered
      ? Math.min(5, history.length)
      : undefined;
    const followUp = single ? events[0].followUp : undefined;
    const artId = events.findLast(e => e.artwork !== undefined)?.artwork;
    const personalArt = single && !passive && !events.some(e => e.pictures || e.poke || e.mention ||
      e.text.includes("[提及他人]") || e.beforeCall || e.joining || noMemory.test(e.text));
    const artwork = personalArt && artId !== undefined && events.every(e => !e.quote || e.artwork === artId)
      ? this.inbox.drawing(scope, artId) : undefined;
    const sketch = personalArt && !artwork && r.painting?.user === single &&
      events.every(e => !e.quote || e.quote === r.painting?.sketch?.opening?.id) ? r.painting?.sketch : undefined;
    if (followUp && !history.length && !sketch && !artwork) return;
    const messages: { speaker: number; text: string; replyTo?: string; repeat?: number; beforeCall?: boolean }[] = [];
    const displays = new Map<string, string>();
    const nameChanges = new Map<string, string>();
    const nicknameChanges = new Map<string,boolean>();
    const skipMemory = new Set(events.filter(e => noMemory.test(e.text)).map(e => e.user));
    const nameRequests = new Set<string>();
    const pictures:(string|undefined)[]=[];
    if (kind !== "owner")
      for (const e of events) {
        const t = r.threads.get(e.user);
        // 戳一戳通常不附名片，只沿用本人在当前会话有效期内的显示名。
        const display = e.poke ? e.displayName ?? displays.get(e.user) ??
          (t && t.until > now ? t.displayName : undefined) : e.displayName;
        if (display) displays.set(e.user, display);
        else displays.delete(e.user);
        if (direct && !e.beforeCall) {
          if (e.nicknames!==undefined && !skipMemory.has(e.user)) nicknameChanges.set(e.user,e.nicknames);
          else if (e.nameRequest !== undefined || mentionsNameChange(e.text)) nameRequests.add(e.user);
          if (e.nameRequest !== undefined && !skipMemory.has(e.user)) nameChanges.set(e.user, e.nameRequest);
          else if (cancelName.test(e.text)) nameChanges.delete(e.user);
        }
        const quoted = sketch?.opening?.id === e.quote ? sketch.opening.text : quotedText(t, e.quote, now);
        const speaker = users.indexOf(e.user) + 1;
        const text = e.text || "[叫你]";
        const last = messages.at(-1);
        if (!e.image && !e.quote && last?.speaker === speaker && last.text === text && !last.replyTo) {
          last.repeat = (last.repeat ?? 1) + 1;
          continue;
        }
        messages.push({ speaker, text, replyTo: quoted, beforeCall: e.beforeCall });
        if (single && e.pictures) pictures.push(...e.pictures);
        else if (single && e.image) pictures.push(e.image);
      }
    const valid = () =>
      !this.stopped &&
      (!events[0].greeting || (received===r.received && dailyWindow(this.now()).open)) &&
      revision === r.revision &&
      (!sketch || r.painting?.sketch === sketch) &&
      (!artwork || !!this.inbox.drawing(scope, artwork.id)) &&
      !this.paused() &&
      (kind !== "owner" || dailyWindow(this.now()).open) &&
      ((direct && !passive) || !r.batch.length) &&
      (!(kind === "watch" || passive) || this.db.get("quiet") !== "1") &&
      events.at(-1)!.time + this.c.ttl > this.now();
    const names = aliases(this.rule(scope), this.c.aliases);
    // 单独点名是触发信号。前面已有问题时，用实际问题识别语气、知识库和彩蛋。
    const content = single && events.length > 1
      ? events.filter(e => e.poke || e.image || e.quote || stripName(e.text, names)) : events;
    const subject = content.length ? content : events;
    const query = single && events.length > 1
      ? subject.map(e => e.text).join(" ") : messages.slice(-4).map(m => m.text).join(" ");
    const line = stripName(subject.at(-1)?.text ?? "", names);
    if (followUp && asksForSilence(subject.at(-1)?.text ?? "")) {
      r.unanswered = r.unanswered.filter(e => e.user !== single);
    }
    r.answers.prune(now,this.c.ttl);
    const reference=single && !artwork && (!group || this.rule(scope)?.quote!==false)
      ? r.answers.find(single,line,events.find(e=>e.quote)?.quote??"") : undefined;
    const prompt=stripName(query,names);
    if (single && !passive && events.some(e=>e.artCall) && !events.some(e=>e.poke || e.mention ||
        e.text.includes("[提及他人]") || e.beforeCall || e.joining || asksForSilence(e.text,names))) {
      const lines = events.map(e=>artLine(e.text,names)).filter(Boolean);
      const save = lines.length === 1 && !pictures.length ? stickerRequest(lines[0]) : undefined;
      const drawing = lines.join("，");
      if (save !== undefined || wantsDrawing(drawing) || (r.painting && drawingProgress.test(drawing))) {
        return this.artTurn(scope, r, single, events, drawing, save, pictures, valid);
      }
    }
    // 先判断是否在追问角色的选择，避免“刚才提的电影选好没”触发群友历史检索。
    const pendingChoice=single ? choiceCue(prompt,history) : undefined;
    const recalling=single && !artwork && !(pendingChoice && /^(?:刚才|之前)(?:说|提)的/.test(prompt)) && recallIntent(prompt);
    const priorStory=currentStory(thread,now,this.c.ttl);
    const story=single && !passive && !recalling && !reference && !nameRequests.size && !pictures.length &&
      !events.some(e=>e.poke || e.boardVersion!==undefined || e.mention || (e.quote && !quotedText(thread,e.quote,now))) &&
      !hostile(attitudeOf(line,[])) ? storyMove(prompt,priorStory) : undefined;
    const storyCatalog=story ? this.games.catalog(scope,now) : undefined;
    const storyBlock=storyCatalog && story!=="stop" ? "disabled" in storyCatalog ? "这里的互动游戏已经关闭啦" :
      storyCatalog.active ? "还有游戏进行中，等这局结束再猜剧情吧" :
      !storyCatalog.canDesign && story==="new" ? "这里关了游戏创作，你出题我来猜也行呀" : undefined : undefined;
    const lesson=direct && !story && !recalling && (teaching.test(query) || !!reference?.entry.lesson);
    const explaining=lesson || !!reference || cutFeedback(query);
    const boardVersion=subject.at(-1)?.boardVersion;
    const board=single && !explaining && boardVersion!==undefined ? this.games.boardChat(scope,single,now) : undefined;
    if (boardVersion!==undefined && !explaining && board?.version!==boardVersion) return;
    const sharedLines = group && !artwork && !sketch && !board && !explaining && !story && !recalling && this.rule(scope)?.quote !== false
      ? r.discussion.context(events, names, now) : [];
    const together = group && (sharedLines.length > 0 ||
      (users.length > 1 && (direct || discussionUsers(events, names).size > 1)));
    const observing = group && (this.rule(scope)?.watch ?? this.c.watch) && this.db.get("quiet")!=="1" &&
      this.rule(scope)?.quote!==false;
    const chatRecall=single && recalling && !together && !passive && !explaining && !board && !pictures.length &&
      !skipMemory.size && !nameChanges.size && !events.some(e=>e.quote || e.mention || e.poke || !e.historyId)
      ? recallChat(this.db,this.c.bot,scope,single,names,prompt,now,
          Math.min(...events.map(e=>e.historyId!)),observing) : undefined;
    const issue = r.refused;
    const supportFromPeer = observing && single && issue && issue.user!==single &&
      now-issue.at < Math.min(this.c.ttl,900000) && !events.some(e=>e.quote || e.mention) &&
      defending(query,names,now-issue.at);
    const capability = capabilityQuestion(query) || (thread && capabilityQuestion(history.at(-1)?.question ?? "") &&
      /刚才|刚刚|好了吗|完成|发来|发出|能不能|好了没|给我看|是吗|存了|催/.test(query));
    const lastAbility=r.recentCapability;
    const replyingToPeer = observing && single && lastAbility && single!==lastAbility.user &&
      now-lastAbility.at < Math.min(this.c.ttl,90000) && !events.some(e=>e.quote || e.mention) &&
      /^(?:她|它|你|这|那)?(?:当然|显然|肯定|大概|好像)?(?:不行|不能|不会|不可以|做不到|没法|可以|能|会)(?:吧|呀|啊|哦|存图)?$/.test(line);
    if (kind === "watch" && events[0].joining && !together) return;
    const lastChat = thread ? thread.until - this.c.ttl : undefined;
    const sketchLatest = sketch && (lastChat === undefined || sketch.at > lastChat);
    const elapsed = sketchLatest ? now - sketch.at : lastChat !== undefined ? now - lastChat : undefined;
    const lastTurn = !sketchLatest && elapsed !== undefined && elapsed <= 120000
      ? thread?.history.at(-1)
      : undefined;
    const joke = single && events.every((e) => !e.poke && !e.image && (!e.quote || quotedText(thread, e.quote, now) !== undefined))
      ? findJoke(subject.map(e => e.text).join(""), names, lastTurn && thread?.keyStage)
      : undefined;
    // 直接叫小酥时一定给梗背景；未点名仍然可以不接话。
    const fixed = passive && joke?.scene === "password" ? "宝塔镇河妖" : undefined;
    if (passive && !fixed && (!joke || Math.random() >= 0.75)) return;
    const performance = joke && !fixed ? r.jokes.prepare(joke) : undefined;
    const vision=this.rule(scope)?.vision ?? this.c.vision;
    const {images,original:originalImage,order:imageOrder}=await conversationImages(
      vision ? pictures : [],query,lesson,vision ? reference?.image : undefined);
    if (artwork && vision) {
      const thumbnail = await this.inbox.drawingThumbnail(scope, artwork.id);
      if (thumbnail) images.push(thumbnail);
    }
    const image=images[0];
    if (!valid()) return;
    const art = this.art;
    const available = art
      .map((s, i) => ({ ...s, id: i + 1 }))
      .filter((s) => {
        const last = r.lastSticker;
        return (
          s.seg.type === "image" &&
          (!last || now - last.time >= (s.label === last.label ? 600000 : 90000))
        );
      });
    const gameChat=direct && !passive && !joke &&
      (gameTopic.test(query) || (thread?.gameUntil??0)>now);
    const tones=new Map<string,Attitude>();
    if (direct && !passive && !explaining && !joke && !nameChanges.size) {
      for (const user of users) {
        const own=events.filter(e=>e.user===user && !e.beforeCall);
        if (!own.length || own.some(e=>e.poke || e.image || e.mention || e.text.includes("[提及他人]") ||
            (e.quote && quotedText(r.threads.get(user),e.quote,now)===undefined))) continue;
        const last=own.at(-1)!;
        if (together && !last.at && !names.some(n=>last.text.startsWith(n))) continue;
        const tone=attitudeOf(last.text,names);
        if (!together || hostile(tone)) tones.set(user,tone);
      }
    }
    const boundary=users.flatMap((user,i)=>hostile(tones.get(user))?[{speaker:i+1,kind:tones.get(user)}]:[]);
    const readAttitude=!!single && tones.get(single)==="普通" && !serious.test(query) && sceneOf(query)!=="共情";
    const reaction = direct && !boundary.length && !explaining && !board ? r.reactions.prepare(events, names) : undefined;
    const casual = kind !== "owner" && !boundary.length && !explaining && !nameChanges.size && (joke || !serious.test(query));
    const focused = replyingToPeer || supportFromPeer || events.some(e => e.quote) ? undefined : lastTurn;
    const scene = !casual || joke ? undefined
      : together && messages.some(m => sceneOf(m.text) === "共情") ? "共情"
      : together ? (reaction ? "招呼" : "同聊")
      : single ? sceneOf(line) ?? (reaction ? "招呼" : undefined) : undefined;
    const personalChat=!!single && !together && casual && !joke && scene!=="共情" && !serious.test(line);
    const ordinary=personalChat && !artwork && !sketch && !board && !story && !passive && !recalling && !skipMemory.size &&
      !events.some(e=>e.quote || e.mention || e.image || e.poke || e.beforeCall);
    const dream=ordinary ? dreamCue(this.db,this.c.bot,scope,now,prompt,group && (this.rule(scope)?.diary ?? this.c.diary)) : undefined;
    const choice=ordinary && !dream && scene!=="被吐槽" ? pendingChoice : undefined;
    const echoed=ordinary ? playfulEcho(line,focused) : undefined;
    const cue=personalChat && !echoed ? memeCue(line,focused) : undefined;
    // 角色的选择、梦境和照念的第一人称台词都不代表提问者本人的喜好。
    const echoGame=!!echoed || (ordinary && echoRequest(prompt));
    const roleTurn=!!(dream || choice || echoGame || artwork || sketch);
    // 共同讨论也保留小酥的语感，但不带入某个人上轮的私下情绪或接话线索。
    // 明确评价上一句时，即使超过短应声的两分钟窗口，也优先沿着同一段对话聊。
    const comment = scene === "被吐槽" && !sketchLatest && !together && !replyingToPeer && !supportFromPeer
      ? history.at(-1) : undefined;
    const omit = comment && messages.length === 1 && !events.some(e => e.quote || e.image || e.mention)
      ? toneQuote(messages[0].text, comment.answer) : undefined;
    const style = casual ? r.style.prepare(echoed ? "被拆穿" : scene, now, together ? undefined : comment ?? focused,
      together || scene==="和好" ? undefined : thread?.feeling) : undefined;
    const crowded = together || events.some(e => e.crowded) || r.batch.length > 0;
    const canSplit = !boundary.length && !board && !explaining && !!single && !passive && !crowded &&
      !dream && !choice && !sketch && !artwork && (r.lastDouble === undefined || now - r.lastDouble >= 45000);
    const round=storyBlock ? {reply:storyBlock,story:undefined} : story && story!=="member" ? await playStory(story,priorStory,query,
      input=>this.model.run("direct",input,undefined,valid)) : undefined;
    if (!valid()) return;
    const local: Reply | undefined = round
      ? {reply:round.reply,sticker:0,memory:"",slang:"",mood:0}
      : fixed
      ? { reply: fixed, sticker: 0, memory: "", slang: "", mood: 0 }
      : undefined;
    const knowledge = roleTurn || story || boundary.length || board || explaining || joke || reaction || !query || (scene === "应声" && focused)
      ? [] : await this.knowledge.lookup(scope, query, now);
    if (!valid()) return;
    const suggestSlang = group && !story && !roleTurn && !chatRecall && !skipMemory.size && !joke && !nameChanges.size && this.db.get("quiet") !== "1";
    const social = casual && !joke && scene !== "共情" && !serious.test(query) && sceneOf(query)!=="共情";
    // 与 encodeDiscussion 的编号一致，旧话题中出现过的人排在本轮发言人之后。
    const participants=[...new Set([...users,...sharedLines.map(line=>line.user).filter(Boolean)])];
    const relaxed=social && scene!=="被吐槽" && !nicknameChanges.size && !story && !board && !supportFromPeer && !replyingToPeer &&
      !/别闹|别叫|不要叫|别开玩笑|认真|正经|不想聊|对不起|抱歉/.test(query);
    const offers=direct && relaxed && !chatRecall && !passive ? offersFor(events,names,skipMemory) : [];
    const servings=offers.length ? this.life.prepare(scope,offers,now) : [];
    const invite=!!relaxed && !servings.length && !chatRecall && !skipMemory.size &&
      !events.some(e=>e.mention || e.quote || e.image || e.poke || e.beforeCall);
    const groupContext=group && relaxed && (together || users.length===1)
      ? this.relationships.groupContext(scope,participants,now,
        (this.rule(scope)?.watch ?? this.c.watch) && this.db.get("quiet")!=="1",!!single && !together,single ? displays.get(single) : undefined)
      : undefined;
    const canResign=!!board && !image && !joke && !passive && !together &&
      !events.some(e=>e.quote || e.poke || e.beforeCall || e.mention) && allowResign(query);
    const tool = canResign ? {name:"resign_game" as const,description:"当前发言者在本局主动认输。reply 写给这位棋手的一句短话，不含玩家编号或棋盘。"} :
      !board && social && single && !together && !passive && !image && !events.some(e=>e.quote || e.poke)
      ? this.readTool(scope,single,line) : undefined;
    const relationship=single && !together && !passive
      ? this.relationships.describe(scope,single,prompt,now,invite) : undefined;
    const generated = local ?? await this.model.run(
      passive ? "watch" : kind,
      {
        name: names[0],
        nickname: !group && relaxed && single ? this.relationships.nickname(scope,single,now,displays.get(single)) : undefined,
        nicknameChange: single && nicknameChanges.has(single) ? (nicknameChanges.get(single) ? "允许爱称" : "停用爱称") : undefined,
        memberRiddle: story==="member" || undefined,
        chatRecall,
        publicContext: supportFromPeer ? {recent:"你已拒绝同群另一位成员的越界发言",secondsAgo:Math.round((now-issue!.at)/1000)}
          : replyingToPeer ? {recent:lastAbility!.topic} : undefined,
        capability: capability ? {canUseGallery:art.length>0,attached:!!image} : undefined,
        drawing: this.drawingStatus(scope),
        drawingNow: sketch ? { label: sketch.label, idea: sketch.idea, said: sketch.opening?.text } : undefined,
        artwork: artwork ? { label: artwork.label, visible: !!image, archived: !!artwork.file, sticker: artwork.saved } : undefined,
        nameUpdate: nameRequests.size ? Object.fromEntries(users.flatMap((u,i)=>nameRequests.has(u)
          ? [[i+1,nameChanges.has(u) ? (nameChanges.get(u) ? "使用新称呼" : "恢复默认") : "未改动"]] : [])) : undefined,
        noMemory: skipMemory.size ? true : undefined,
        lesson:lesson || undefined,
        readAttitude:readAttitude || undefined,
        boundary:boundary.length ? boundary : undefined,
        recentAnswer:reference?.context,
        boardChat:board?.info,
        originalProblem:originalImage ? true : undefined,
        canSplit,
        jokeHint: performance?.hint,
        followUp,
        secondsSinceReply: followUp && elapsed !== undefined ? Math.round(elapsed / 1000) : undefined,
        reactionAngle: reaction?.angle,
        groupStyle: this.rule(scope)?.prompt || undefined,
        scene: group ? "群聊" : "私聊",
        time: new Date(now).toLocaleString("zh-CN"),
        mood: this.db.mood(scope, now),
        life:social && !dream ? this.life.describe(scope,now,false,servings.length ? "" : prompt) : undefined,
        dream,choice,echoed,
        servings:servings.length ? servingHints(servings,users) : undefined,
        opening: events[0].greeting ? "熟面孔刚来打招呼，可以顺着这句欢迎一下，别催、别翻旧事，没必要接就沉默" :
          kind === "watch" ? opening(events, now, this.db.mood(scope, now)) : undefined,
        groupContext,
        gameCatalog:gameChat ? this.games.catalog(scope,now) : undefined,
        lastGame:single && social && !board && !together ? this.games.recall(scope,single,now,query) : undefined,
        discussion: encodeDiscussion(sharedLines, users),
        together: together || undefined,
        // 看群时可能超过六人，身份映射不受下方记忆条数限制。
        speakerRoles: Object.fromEntries(users.map((user, i) => [i + 1, this.roleOf(user)])),
        speakerNames: Object.fromEntries(users.map((user, i) => {
          const preferred = nameChanges.get(user) ?? this.db.preferredName(scope, user);
          return [i + 1, preferred || displays.get(user)];
        })),
        history: together || replyingToPeer ? [] : omit && comment
          ? [...history.slice(0,-1), { ...comment, answer: comment.answer.replace(omit, "…") }] : history,
        summary: together || replyingToPeer ? undefined : thread?.summary,
        summarizeFirst: together || replyingToPeer ? undefined : summarizeFirst,
        memories: users.slice(0, 6).map((u, i) => ({
          speaker: i + 1,
          notes: together || kind==="watch" ? [] : this.db.notes(scope, u),
          shared: group && !together && kind!=="watch" ? this.db.notes("public", u) : [],
          interactions: together || kind==="watch" ? undefined : Number(this.db.get("met:" + scope + ":" + u)),
          relationship,
        })),
        knowledge: knowledge.length ? knowledge : undefined,
        suggestSlang: suggestSlang || undefined,
        imageFor: image && !artwork ? 1 : undefined,
        imageOrder,
        stickers: boundary.length || performance || explaining ? [] : available.map((s) => [s.id, s.label]),
        chatStyle: style?.hint,
        memeCue: cue,
        // 让本轮发言紧挨着回答，避免将前文、资料或语气提示当成最新一句。
        messages: omit ? [{ ...messages[0], text: messages[0].text.replace(omit, "…") }] : messages,
      },
      images.length>1 ? images : image,
      valid,
      tool,
    );
    if (!valid() || (passive && !generated?.reply) ||
        (followUp && asksForSilence(subject.at(-1)?.text ?? ""))) return;
    // 首条还没发出时有人接同一件事，只重组一次；无关问题仍排队，不丢弃已经发送的回答。
    if (direct && group && !artwork && !sketch && !passive && !board && !story && !chatRecall && !explaining && !joke && !tool && !nameChanges.size &&
        received!==r.received && !events.some(e=>e.regrouped || e.beforeCall) && users.length<6 &&
        this.now()-events[0].time<=this.c.wait && this.rule(scope)?.quote!==false) {
      const queued=r.batch.filter(e=>!users.includes(e.user) && e.artwork===undefined && r.painting?.user!==e.user &&
        e.boardVersion===undefined && !e.jokeOnly &&
        !wantsDrawing(artLine(e.text,names)) && stickerRequest(artLine(e.text,names))===undefined);
      const more=[...queued,...this.nearby(scope,r,[...events,...queued],names)];
      if (more.length) {
        const cluster=await topicUsers([...events,...more],names);
        if (!valid()) return;
        if (more.some(e=>cluster.has(e.user)) && r.batch.length+events.length<=256) {
          r.batch.unshift(...events.map(e=>({...e,regrouped:true})));
          return;
        }
      }
    }
    const decision = performance ? performance.choose(generated) : generated;
    if (!decision) return;
    if (single && readAttitude) tones.set(single,resolveAttitude(tones.get(single)!,decision.attitude));
    const offended=[...tones.values()].some(hostile);
    if (offended) {
      decision.secondReply=undefined;
      decision.mood=0;
      if (boundary.length && !together && !/别|不喜欢|不要|不行|不接受|不舒服|过分|尊重|住口|过界|越界|停|拒绝|不许|不爱听|生气/.test(decision.reply))
        decision.reply=history.at(-1)?.answer.includes("不喜欢这种玩笑") || history.at(-1)?.answer.includes("不许骂人")
          ?"我说过了，别再这样。":boundary[0].kind==="骚扰"?"打住，我不喜欢这种玩笑。":"哼，好好说话，不许骂人。";
    }
    if (board && single && (r.games.length || r.batch.some(e=>e.user===single) ||
        this.games.boardChat(scope,single,this.now())?.version!==board.version)) return;
    const settlement=decision.resign && single && board && canResign
      ? this.games.prepareResign(scope,single,this.now(),board.version) : undefined;
    if (decision.resign && !settlement) return;
    if (settlement) {
      r.playing=true;
      decision.reply+="\n"+settlement.text;
    }
    if (!offended && !story && !roleTurn && !chatRecall && !skipMemory.size && group && !nameChanges.size && !reaction && !joke && !this.inbox.manual(scope) && this.db.get("quiet") !== "1")
      for (const msg of messages) this.learning.observe(scope,msg.text,!!knowledge.length);
    if (suggestSlang && !offended && !skipMemory.size) this.learnSlang(scope, events, decision.slang, decision.slangMeaning);
    const saving = capability && /存图|保存|存的|存进|存到|刚才.*发出来/.test(query);
    const sticker = !saving && !offended && !explaining && art === this.art ? available.find((s) => s.id === decision.sticker) : undefined;
    if ((followUp || passive) && !decision.reply && !sticker) return;
    const original = decision.reply;
    if (reaction && !offended) decision.reply = reaction.choose(decision.reply, !!sticker);
    if (!decision.reply && !sticker) return;
    if (decision.secondReply && Array.from(decision.secondReply).length>40) {
      if (decision.reply && !decision.reply.includes(decision.secondReply)) decision.reply+="\n"+decision.secondReply;
      decision.secondReply=undefined;
    }
    const parts=answerParts(clean(decision.reply,Infinity));
    if (!parts.length && sticker) parts.push("");
    let replyId:string|undefined;
    // 引用只能取自本群、本轮实际收到的消息段，模型看不到也不能指定消息号。
    if (group && single && !passive && !together && (crowded || r.batch.some(e => e.user !== single))) {
      const source = events.find(e => !e.poke && !e.beforeCall && (e.at || e.text)) ?? events.find(e => !e.poke);
      if (source) replyId=source.id.split(":").at(-1)!;
    }
    // 长解答的连续分段属于同一条回答，不受闲聊补话冷却影响。只记录已确认送达的部分。
    const delivered:{id:string;text:string}[]=[];
    r.delivering = true;
    for (const [index,part] of parts.entries()) {
      if (this.stopped || revision!==r.revision || this.paused() || this.inbox.manual(scope)) return;
      const segments:Segment[]=[];
      if (replyId) segments.push({type:"reply",data:{id:replyId}});
      if (part) segments.push({type:"text",data:{text:part}});
      if (sticker && index===parts.length-1) segments.push(sticker.seg);
      const id=await this.send(scope,segments);
      if (!id) break;
      delivered.push({id,text:part});
    }
    const sent=delivered.at(-1)?.id;
    if (!sent || this.stopped || revision !== r.revision) return;
    this.inbox.markRecall(events.map(e=>e.historyId),!chatRecall && !skipMemory.size && !nameRequests.size && !nicknameChanges.size && !offended);
    settlement?.commit(sent);
    decision.reply=delivered.map(item=>item.text).join("");
    performance?.sent(decision.reply);
    reaction?.sent(decision.reply);
    style?.sent(decision.reply);
    const end = this.now();
    if (direct && !passive && !skipMemory.size && !chatRecall) r.answers.add({
      users,ids:delivered.map(item=>item.id),text:decision.reply,at:end,lesson,
      interrupted:delivered.length!==parts.length,
      image:lesson && single && !together && !artwork ? image : undefined,
    });
    r.next = end + (this.rule(scope)?.cooldown ?? this.c.cooldown);
    if (sticker) r.lastSticker = { label: sticker.label, time: end };
    const confirmed=!offended && delivered.length===parts.length && decision.reply ? servings : [];
    this.db.feel(scope, confirmed.some(s=>s.receipt) ? 1 : decision.mood, end);
    if (group) {
      // 只移除已经接住的消息。请求途中到达的补充留给下一轮。
      const answered = new Set(events.map(e => e.id));
      r.unanswered = r.unanswered.filter(e => !answered.has(e.id));
      r.watchAfter = end + Math.max(600000, this.c.interval);
      this.db.activity(scope, day(end), passive && !fixed ? "watch" : kind, events.filter((e) => e.poke).length,
        !!image, this.rule(scope)?.diary ?? this.c.diary);
    }
    for (const [user, name] of nameChanges) this.db.setPreferredName(scope, user, name);
    for (const [user, allow] of nicknameChanges) this.relationships.setNicknames(scope,user,allow);
    if (observing && single && this.db.get("quiet")!=="1" && !skipMemory.size) {
      if (boundary.length) r.refused={user:single,at:end};
      else if (r.refused?.user===single && tones.get(single)==="道歉") r.refused=undefined;
      if (capability && /图片|存图|表情包|相册|画图|生图/.test(query))
        r.recentCapability={user:single,at:end,topic:/画图|生图/.test(query)
          ? "刚才另一位成员在问你能否画图" : "刚才另一位成员在问你能否保存或发送群里的图片"};
    }
    if (kind === "owner") this.db.set("waiting", 1);
    if (!offended && !story && !chatRecall && !skipMemory.size && group && !joke && !nameChanges.size && this.rule(scope)?.quote !== false)
      r.discussion.remember(events, names, sharedLines, decision.reply, sent, end, this.c.ttl);
    if (!direct && !(kind === "watch" && together)) {
      if (kind==="watch") this.life.observe(scope,scene ? [scene] : [],end);
      return;
    }
    const topics = new Set<string>();
    if (group && (received === r.received || r.batch.length || crowded) && this.rule(scope)?.quote !== false) {
      for (const user of users) {
        if (!r.batch.some(e => e.user === user)) r.awaiting.set(user, end + this.c.ttl);
      }
    }
    if (!group && single === this.c.owner) {
      this.db.set("ownerActive", end);
      this.db.set("waiting", 0);
    }
    for (const user of users) {
      const own = events.filter(e => e.user === user);
      const said = own.map(e => e.text).join(" ");
      const tone=tones.get(user);
      if (!story && !chatRecall && !skipMemory.has(user) && !nameRequests.has(user) && !nicknameChanges.has(user) &&
          !own.some(e => (e.quote && !tone) || e.image)) {
        const serving=confirmed.find(s=>s.who===user);
        const addressed=!roleTurn && !own.some(e=>e.beforeCall || e.mention || e.quote || e.poke || e.joining);
        const notes:{text:string;id:number}[]=[],statements:{line:string;id?:number}[]=[];
        if (!joke && !roleTurn && direct && !servings.length && !hostile(tone) && !own.some(e=>e.quote)) {
          const lines = memoryLines(own.map(e => {
            const alias = names.find(n => e.text.startsWith(n) || e.text.startsWith("@"+n));
            return alias ? e.text.replace(/^@/,"").slice(alias.length).replace(/^[，,、\s]*/, "") : e.text;
          }));
          lines.forEach(({line:item,index},i) => {
            const id=own[index].historyId;
            statements.push({line:item,id});
            const note=persistNote(this.db, scope, user, item,
              !together && i === lines.length-1 && !own.some(e => correctsTurn(e.text)) ? decision.memory : "", end);
            if (note && id) notes.push({text:note,id});
          });
        }
        const ids=own.flatMap(e=>e.historyId && stripName(e.text,names) ? [e.historyId] : []);
        const topic = this.relationships.remember(scope, user, said, names, end, !!joke || echoGame, !together, displays.get(user),tone,
          {serving,addressed,thought:relationship?.thought,occasion:relationship?.occasion,ids,notes,statements});
        if (topic) topics.add(topic);
      } else {
        this.relationships.contact(scope,user,end,displays.get(user));
      }
      const key = "met:" + scope + ":" + user;
      this.db.set(key, Number(this.db.get(key)) + 1);
      if (skipMemory.has(user)) continue;
      const prior = r.threads.get(user);
      const previous = prior && prior.until > now ? prior : undefined;
      const digest = summarizeFirst && decision.summary
        ? { summary: decision.summary, covered: summarizeFirst }
        : previous;
      const turn = {
        question: messages
          .filter((msg) => msg.speaker === users.indexOf(user) + 1)
          .map((msg) => msg.text)
          .join(" "),
        answer: decision.reply || sticker?.label || "",
      };
      // 约画只沿用确认送达的单人闲聊。梦境取当晚原文，避免把临场发挥当成梦的内容。
      const drawable = ordinary && !offended && !echoGame && !tool && !knowledge.length && delivered.length===parts.length
        ? (dream ? dream.content : decision.reply) : undefined;
      r.threads.set(user, {
        artwork: artwork?.id,
        story: story==="member" && !storyBlock ? {host:"member"} : round?.story,
        until: end + this.c.ttl,
        gameUntil:gameChat && (gameTopic.test(turn.question) || gameTopic.test(turn.answer)) ?
          end+Math.min(180000,this.c.ttl) : undefined,
        displayName: displays.get(user),
        keyStage: keyStage(joke, turn.answer),
        feeling: single && casual && !together && !offended ? nextFeeling(scene, thread?.feeling, end) : undefined,
        quotes: [...(previous?.quotes ?? []), delivered.map(item=>({id:item.id,text:turn.answer,scene:drawable}))].slice(-this.c.history),
        history: [...(previous?.history ?? []), turn].slice(-this.c.history),
        summary: digest?.summary,
        covered: Math.max(0, (digest?.covered ?? 0) - 1),
      });
    }
    this.life.observe(scope,[...topics],end,confirmed);
    if (group && (this.rule(scope)?.diary ?? this.c.diary)) {
      const s=this.life.status(scope,end);
      const daily=s.timeline.filter(e=>e.kind!=="三餐").slice(0,5).reverse().map(e=>e.kind==="加餐"?"吃了"+e.title:e.title);
      this.relationships.snapshot(scope, day(end), [...topics], this.db.mood(scope, end),daily);
    }
    // 先让第一条能被立即引用。等待期间的任何新消息都让补话失效。
    const second = decision.secondReply;
    if (!canSplit || parts.length>1 || !single || !second || !original || sticker || original !== decision.reply ||
        original.includes(second) || received !== r.received) return;
    if (/保证|保密|不告诉别人|不外传/.test(original) && /[？?]$/.test(original)) return;
    await delay(650 + Math.min(850, Array.from(second).length * 45));
    if (!valid() || received !== r.received || this.inbox.manual(scope)) return;
    const secondId = await this.send(scope, [text(second)]);
    if (!secondId || this.stopped || revision !== r.revision) return;
    performance?.sent(second);
    style?.sent(second);
    const active = r.threads.get(single);
    if (!active) return;
    active.quotes.at(-1)!.push({ id: secondId, text: second });
    active.history.at(-1)!.answer += "\n" + second;
    active.keyStage = keyStage(joke, active.history.at(-1)!.answer);
    r.lastDouble = this.now();
    active.until = r.lastDouble + this.c.ttl;
    r.next = r.lastDouble + (this.rule(scope)?.cooldown ?? this.c.cooldown);
  }
  learnSlang(scope: string, events: Event[], phrase: string, meaning = "") {
    if (!/^[\p{Script=Han}a-zA-Z]{2,10}$/u.test(phrase)) return;
    if (events.some(e => e.displayName?.includes(phrase) || this.db.preferredName(scope,e.user).includes(phrase))) return;
    const now = this.now(), seen = this.getRoom(scope).slang;
    for (const [key,item] of seen) if (now - item.since > 3600000) seen.delete(key);
    const entry = seen.get(phrase) ?? {people:new Set<string>(), since:now};
    for (const e of events) if (!e.quote && e.text.includes(phrase)) entry.people.add(e.user);
    if (!entry.people.size) return;
    if (entry.people.size >= 2) {
      this.knowledge.propose(scope, phrase, meaning, now);
      seen.delete(phrase);
    } else {
      seen.set(phrase, entry);
      if (seen.size > 48) seen.delete(seen.keys().next().value!);
    }
  }
  study(connected: () => boolean) {
    const active = (scope:string) => !this.stopped && connected() && !this.paused() &&
      this.db.get("quiet") !== "1" && this.c.groups.size>0 &&
      (scope==="shared" || (this.c.groups.has(scope.slice(2)) && !this.inbox.manual(scope)));
    const task = this.learning.tick(active) ?? this.learning.calendar(active);
    if (task) this.track(task);
  }
  tick(connected: boolean) {
    const now = this.now(),
      date = day(now),
      window = dailyWindow(now);
    this.db.cleanup(now);
    this.inbox.prune();
    for (const [scope, r] of this.rooms) {
      // 续聊放宽到半小时，主动看群仍只看三分钟内的新消息。
      r.answers.prune(now,this.c.ttl);
      r.recent = r.recent.filter((e) => e.time + Math.min(180000, this.c.ttl) > now);
      r.unanswered = r.unanswered.filter(e => e.time + Math.min(leadTime, this.c.ttl) > now);
      for (const [u, t] of r.threads) {
        if (t.until > now) continue;
        r.threads.delete(u);
        r.awaiting.delete(u);
      }
      if (!connected || this.paused() || r.busy || r.batch.length || now < r.next) continue;
      if (
        scope.startsWith("g:") &&
        (this.rule(scope)?.watch ?? this.c.watch) &&
        this.db.get("quiet") !== "1" &&
        now >= r.watchAfter &&
        r.recent.length && !this.inbox.manual(scope)
      ) {
        const recent = r.recent.slice(-16);
        const groupNames = aliases(this.rule(scope), this.c.aliases);
        const last=recent.at(-1)!;
        if (window.open && recent.length===1 && !last.quote && now-last.time<=60000 &&
            /^(?:大家好|早上好|早安|早|早呀|早哇|午安|我回来|我来)(?:啦|了|咯|呀)?[!！。~～]*$/.test(last.text) &&
            publicLine(last,groupNames) && this.relationships.offerGreeting(scope,last.user,now)) {
          this.start(scope,r,[{...last,greeting:true}],"watch");
          continue;
        }
        if (r.recent.length<this.c.minimum) continue;
        const tail = recent.slice(-6).filter(e => publicLine(e, groupNames));
        const nowTalking = tail.at(-1);
        const topic = nowTalking && tail.filter(e => e.user === nowTalking.user ||
          related(publicLine(e,groupNames)!, publicLine(nowTalking,groupNames)!, groupNames));
        // 只追最近一拨相关的讨论，避免把旧话题里的旁观者拉进新对话。
        this.start(scope, r, nowTalking === recent.at(-1) && topic &&
          new Set(topic.map(e => e.user)).size >= 2 ? topic : recent, "watch");
      }
    }
    if (!connected || this.paused() || this.stopped || !window.open || now >= this.c.stop ||
        !this.c.limit || now < this.model.blockedUntil) return;
    for (const group of this.c.groups) {
      if (!(this.c.rules.get(group)?.diary ?? this.c.diary)) continue;
      const scope = "g:" + group;
      const room = this.rooms.get(scope);
      if (room?.busy || room?.batch.length) continue;
      const due = this.db.dueDiary(scope, date, window.diary);
      if (!due) continue;
      this.db.set("tried:" + scope, due.date);
      this.track(this.writeDiary(scope, due.date, due.counts));
    }
    const owner = this.c.owner,
      scope = "p:" + owner;
    const last = Number(this.db.get("ownerActive"));
    if (
      this.c.outreach &&
      !this.inbox.manual(scope) &&
      this.c.friends.has(owner) &&
      last &&
      now - last >= 24 * 3600000 &&
      this.db.get("outreach") !== date &&
      this.db.get("waiting") !== "1" &&
      this.db.notes(scope, owner).length
    ) {
      const r = this.getRoom(scope);
      if (!r.busy && !r.batch.length && now >= r.next) {
        this.db.set("outreach", date);
        this.start(
          scope,
          r,
          [{ scope, user: owner, id: "", text: "", quote: "", time: now, at: false, poke: false }],
          "owner",
        );
      }
    }
  }
  async writeDiary(scope: string, date: string, interactionCounts: Record<string,number>) {
    const snapshot = this.relationships.diary(scope, date);
    const resp = await this.model.run(
      "diary",
      {
        date,
        scene: "群聊",
        mood: snapshot?.mood ?? (date === day(this.now()) ? this.db.mood(scope, this.now()) : 0),
        topics: snapshot?.topics,
        daily:snapshot?.daily,
        slang: this.knowledge.diarySlang(scope, this.now()),
        interactionCounts,
      },
      undefined,
      () =>
        !this.stopped &&
        !this.paused() &&
        dailyWindow(this.now()).open &&
        this.c.groups.has(scope.slice(2)) &&
        (this.rule(scope)?.diary ?? this.c.diary),
    );
    if (
      resp?.entry &&
      !this.stopped &&
      this.c.groups.has(scope.slice(2)) &&
      (this.rule(scope)?.diary ?? this.c.diary)
    ) {
      this.db.writeDiary(scope, date, resp.entry, resp.dream,this.c.bot);
      this.db.set("lastDiary:" + scope, date);
    }
  }
}
