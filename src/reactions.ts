import { createHash } from "node:crypto";
import type { Event } from "./onebot.ts";

// 只有单纯的招呼可以换掉整句，带问题、引用或图片时保留原答。
function classify(e: Event, names: string[]) {
  if (e.quote || e.image) return;
  if (e.poke) return "poke";
  if (!e.text && e.at) return "call";
  let line = e.text.toLowerCase().replace(/[\s，,。.!！?？~～]+/gu, "");
  if (!line) return;
  for (const name of names) {
    const n = name.trim().toLowerCase();
    if (n && line.startsWith(n)) {
      while (line.startsWith(n)) line = line.slice(n.length);
      if (!line) return "call";
      break;
    }
  }
  if (/^(在吗|在不在|在嘛|你好|嗨|哈喽|hello|hi)$/.test(line)) return "call";
  if (/^早(上好|安|呀|啊|哇)?$/.test(line)) return "morning";
  if (/^晚安[呀啊啦嘛]?$/.test(line)) return "night";
}

// 仅当模型重复或没给出可用内容时才从未用过的短句里选，不作为模型示例。
const fallback = {
  poke: ["看到了", "有事吗？", "收到", "在这里", "你说", "需要帮忙吗？", "有什么事？", "我在听"],
  call: ["在", "你好", "请说", "我在", "怎么了？", "有什么事吗？", "听到了", "需要什么帮助？"],
  morning: ["早", "早安", "早上好", "早晨好", "早，今天顺利", "早安，祝你愉快", "新的一天好", "你也早"],
  night: ["晚安", "好梦", "明天见", "早点休息", "祝你好梦", "睡个好觉", "晚安，明天聊", "休息好"],
};
type Action = keyof typeof fallback;
const angles = [
  "简短自然地应声，不特意找梗",
  "可以故作端庄，悄悄露一点玩心",
  "像被突然点到名，慢半拍才反应过来，有一点小雀跃",
  "如果有共同话题，顺势接一句，别硬编",
  "可以像同好之间那样随意打个趣",
];
function pick<T>(items: T[]) {
  return items[Math.floor(Math.random() * items.length)];
}

export function fingerprint(reply: string) {
  const plain = reply.normalize("NFKC").toLowerCase()
    .replace(/\([^()\p{Script=Han}]{1,24}\)/gu, "")
    .replace(/[\p{P}\p{S}\s]/gu, "");
  const core = plain.replace(/[呀啊啦嘛哦哇呢]+$/u, "");
  return createHash("sha256").update(core || plain || reply.trim()).digest("hex");
}

// 每个会话独立，只保留小酥已发文字的指纹，不把旧消息重新提交给模型。
export class Reactions {
  private recent = new Map<Action, { keys: string[]; angle: string }>();

  prepare(events: Event[], names: string[]) {
    const action = classify(events[0], names);
    if (!action || events.some((e, i) => i > 0 && classify(e, names) !== action)) return;
    const previous = this.recent.get(action);
    const keys = previous?.keys ?? [];
    const angle = pick(angles.filter((a) => a !== previous?.angle));
    const used = (line: string) => keys.includes(fingerprint(line));
    return {
      angle,
      choose(reply: string, sticker: boolean) {
        if (reply && !used(reply)) return reply;
        if (sticker && action === "poke") return "";
        return pick(fallback[action].filter((line) => !used(line)));
      },
      sent: (reply: string) => {
        this.recent.set(action, {
          angle,
          keys: reply ? [...keys, fingerprint(reply)].slice(-6) : keys,
        });
      },
    };
  }
}
