export type GroupRule = {
  id: string;
  name: string;
  aliases: string;
  prompt: string;
  at: boolean;
  poke: boolean;
  named: boolean;
  quote: boolean;
  drawing: boolean;
  watch: boolean | null;
  vision: boolean | null;
  diary: boolean | null;
  cooldown: number | null;
};

export function groupRule(id: string): GroupRule {
  return {
    id,
    name: "",
    aliases: "",
    prompt: "",
    at: true,
    poke: true,
    named: true,
    quote: true,
    drawing: true,
    watch: null,
    vision: null,
    diary: null,
    cooldown: null,
  };
}
export function parseRules(raw: string) {
  const result = new Map<string, GroupRule>();
  if (!raw) return result;
  try {
    const items = JSON.parse(raw);
    if (!Array.isArray(items) || items.length > 300) throw Error();
    for (const item of items) {
      if (
        typeof item?.id !== "string" ||
        !/^[1-9]\d{0,15}$/.test(item.id) ||
        !Number.isSafeInteger(Number(item.id)) ||
        result.has(item.id)
      )
        throw Error();
      const rule = groupRule(item.id);
      // 旧的群设置没有此项，仍由全局生图额度控制。
      if (item.drawing !== undefined) {
        if (typeof item.drawing !== "boolean") throw Error();
        rule.drawing = item.drawing;
      }
      for (const key of ["at", "poke", "named", "quote"] as const) {
        if (typeof item[key] !== "boolean") throw Error();
        rule[key] = item[key];
      }
      for (const key of ["watch", "vision", "diary"] as const) {
        if (item[key] !== null && typeof item[key] !== "boolean") throw Error();
        rule[key] = item[key];
      }
      for (const key of ["name", "aliases", "prompt"] as const) {
        if (
          typeof item[key] !== "string" ||
          item[key].length > { name: 60, aliases: 160, prompt: 1500 }[key]
        )
          throw Error();
        rule[key] = item[key].trim();
      }
      if (
        item.cooldown !== null &&
        (!Number.isInteger(item.cooldown) || item.cooldown < 1000 || item.cooldown > 600000)
      )
        throw Error();
      rule.cooldown = item.cooldown;
      result.set(item.id, rule);
    }
    return result;
  } catch {
    throw Error("请检查群号、重复群聊、群设置和冷却时间（1000～600000 毫秒）");
  }
}
export function aliases(rule: GroupRule | undefined, fallback: string[]) {
  const names = rule?.aliases
    .split(/[,，]/)
    .map((x) => x.trim())
    .filter(Boolean);
  return names?.length ? names : fallback;
}
