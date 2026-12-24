import { existsSync, readFileSync, renameSync, writeFileSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { config, effectiveEnv, readPersona } from "./config.ts";
import { groupRule, parseRules } from "./groups.ts";

export const defaults: Record<string, string> = {
  OPENAI_MODEL: "",
  OPENAI_IMAGE_MODEL: "gpt-image-2.6-sunburst",
  IMAGE_DAILY_LIMIT: "0",
  AUTO_COLLECT_STICKERS: "true",
  REASONING_EFFORT: "",
  BOT_QQ: "",
  OWNER_QQ: "",
  ADMIN_QQS: "",
  PRIVATE_QQS: "",
  ALIASES: "小酥",
  PORT: "6700",
  DRY_RUN: "true",
  DAILY_LIMIT: "300",
  STOP_AT: "",
  MAX_OUTPUT_TOKENS: "400",
  TIMEOUT_MS: "20000",
  MERGE_MS: "2200",
  MAX_WAIT_MS: "8000",
  COOLDOWN_MS: "6000",
  CONTEXT_SECONDS: "1800",
  HISTORY_TURNS: "20",
  WATCH_GROUP: "true",
  WATCH_MIN_MESSAGES: "5",
  WATCH_INTERVAL_SECONDS: "300",
  WATCH_LIMIT: "30",
  VISION: "true",
  DIARY: "true",
  OWNER_OUTREACH: "false",
};
const secrets = ["OPENAI_API_KEY", "ONEBOT_TOKEN"];
function read(path: string) {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}
function atomic(path: string, value: string) {
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temp, value, { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
}
function replace(source: string, k: string, v: string) {
  const key = new RegExp("^([ \\t]*(?:export[ \\t]+)?" + k + "[ \\t]*=)[^\\r\\n]*", "gm");
  if (!key.test(source)) return source + (source.endsWith("\n") ? "" : "\n") + k + "=" + v + "\n";
  return source.replace(key, (_, prefix) => prefix + v);
}
function quote(value: string) {
  if (/[\r\n\0]/.test(value)) throw Error("请检查输入，单行字段不能换行");
  if (!/[\s#'"\x60]/.test(value)) return value;
  if (!value.includes("'")) return "'" + value + "'";
  if (!value.includes('"') && !value.includes("\\")) return '"' + value + '"';
  throw Error("请检查引号或特殊字符");
}
export function errorText(err: unknown) {
  if (
    err instanceof Error &&
    /^(请检查|请填写|ONEBOT_TOKEN |当前设置|当前会话|配置已|读取群列表|NapCat 暂未)/.test(err.message)
  )
    return err.message;
  if ((err as NodeJS.ErrnoException)?.code === "EADDRINUSE")
    return "端口已被占用，请检查是否重复启动或更换端口";
  return "操作失败，请检查本地文件、端口和权限";
}

export function settings(root: string, env: NodeJS.ProcessEnv) {
  const path = join(root, ".env"),
    role = join(root, "persona.md");
  const source = read(path),
    persona = readPersona(role);
  const effective = effectiveEnv(parseEnv(source), env);
  const fields = Object.fromEntries(
    Object.entries(defaults).map(([k, d]) => [k, effective[k]?.trim() || d]),
  );
  const enabled = new Set(
    (effective.GROUP_IDS ?? "")
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const rules = parseRules(effective.GROUP_RULES ?? "");
  for (const id of enabled) if (!rules.has(id)) rules.set(id, groupRule(id));
  const groups = [...rules.values()].map((g) => ({ ...g, enabled: enabled.has(g.id) }));
  const locked = [...Object.keys(defaults), "ONEBOT_TOKEN", "GROUP_IDS", "GROUP_RULES"].filter(
    (k) => env[k] !== undefined,
  );
  function build(raw: string, roleText: string) {
    const c = config(effectiveEnv(parseEnv(raw), env));
    c.persona = roleText;
    return c;
  }
  return {
    snapshot: {
      fields,
      groups,
      persona,
      locked,
      hasKey: !!effective.OPENAI_API_KEY,
      hasToken: !!effective.ONEBOT_TOKEN,
    },
    build: () => build(source, persona),
    prepare(data: any) {
      if (
        !data ||
        !Array.isArray(data.groups) ||
        !data.fields ||
        typeof data.persona !== "string" ||
        data.persona.length > 20000
      )
        throw Error("请检查角色提示词和配置");
      let next = source;
      for (const k of [...Object.keys(defaults), ...secrets]) {
        const value = data.fields[k];
        if (secrets.includes(k) && !value) continue;
        if (typeof value !== "string" || value.length > 4096) throw Error("请检查 " + k);
        if (value.trim() === fields[k]) continue;
        if (locked.includes(k)) throw Error("当前设置由系统环境变量控制，请检查 " + k);
        next = replace(next, k, quote(value.trim()));
      }
      if (JSON.stringify(data.groups) !== JSON.stringify(groups)) {
        if (locked.includes("GROUP_IDS") || locked.includes("GROUP_RULES"))
          throw Error("当前设置由系统环境变量控制，请检查群名单");
        const clean = parseRules(JSON.stringify(data.groups));
        const ids = data.groups.filter((r: any) => r.enabled === true).map((r: any) => r.id);
        next = replace(next, "GROUP_IDS", ids.join(","));
        next = replace(
          next,
          "GROUP_RULES",
          "'" + JSON.stringify([...clean.values()]).replaceAll("'", "\\u0027") + "'",
        );
      }
      const nextRole = data.persona;
      const c = build(next, nextRole);
      if (c.wait < c.merge) throw Error("请检查最长等待时间，应大于或等于消息合并时间");
      if (c.outreach && (!c.owner || !c.friends.has(c.owner)))
        throw Error("请填写主人 QQ 并将其加入私聊白名单");
      if (c.port === 6701) throw Error("请检查端口，6701 已留给管理页");
      for (const k of secrets) {
        if (data.fields[k] && parseEnv(next)[k] !== data.fields[k].trim()) throw Error("请检查密钥格式");
      }
      let wroteRole = false,
        wroteEnv = false;
      return {
        c,
        commit() {
          if (read(path) !== source || readPersona(role) !== persona)
            throw Error("配置已在其他位置更改，请刷新页面");
          if (nextRole !== persona) {
            atomic(role, nextRole);
            wroteRole = true;
          }
          if (next !== source) {
            atomic(path, next);
            wroteEnv = true;
          }
        },
        rollback() {
          if (wroteEnv && read(path) === next) atomic(path, source);
          if (wroteRole && readPersona(role) === nextRole) atomic(role, persona);
        },
      };
    },
  };
}
