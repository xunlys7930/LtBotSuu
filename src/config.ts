import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { parseRules } from "./groups.ts";

export function readPersona(path: URL | string) {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

export function startupConfig(
  env: NodeJS.ProcessEnv = process.env,
  path = new URL("../.env", import.meta.url),
) {
  const local = existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
  return config(effectiveEnv(local, env));
}
export function effectiveEnv(local: NodeJS.ProcessEnv, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...local,
    ...env,
    OPENAI_API_KEY: local.OPENAI_API_KEY?.trim() || env.OPENAI_API_KEY,
  };
}

export function config(env: NodeJS.ProcessEnv = process.env) {
  const read = (k: string) => env[k]?.trim() ?? "";
  function required(k: string) {
    if (!read(k)) throw Error("请填写 " + k);
    return read(k);
  }
  function number(k: string, fallback: number, min: number, max: number) {
    const n = Number(read(k) || fallback);
    if (!Number.isSafeInteger(n) || n < min || n > max) throw Error("请检查 " + k);
    return n;
  }
  function flag(k: string, fallback: boolean) {
    if (!read(k)) return fallback;
    if (!["true", "false"].includes(read(k))) throw Error("请检查 " + k);
    return read(k) === "true";
  }
  const list = (k: string) =>
    read(k)
      .split(/[,，]/)
      .map((v) => v.trim())
      .filter(Boolean);
  function id(value: string, k: string) {
    if (!/^[1-9]\d{0,15}$/.test(value) || !Number.isSafeInteger(Number(value)))
      throw Error("请检查 " + k);
    return value;
  }
  const ids = (k: string) => new Set(list(k).map((x) => id(x, k)));
  const effort = read("REASONING_EFFORT");
  if (effort && !["none", "low", "medium", "high"].includes(effort))
    throw Error("请检查 REASONING_EFFORT");
  const stop = read("STOP_AT") ? Date.parse(read("STOP_AT")) : Infinity;
  if (Number.isNaN(stop)) throw Error("请检查 STOP_AT");
  const token = required("ONEBOT_TOKEN");
  if (!/^[!-~]{24,256}$/.test(token)) throw Error("ONEBOT_TOKEN 请用至少 24 位随机可见 ASCII 字符");
  const key = required("OPENAI_API_KEY");
  const imageModel = read("OPENAI_IMAGE_MODEL") || "gpt-image-2.6-sunburst";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(imageModel)) throw Error("请检查 OPENAI_IMAGE_MODEL");
  if (/^(key_|proj_|org-|user-)/.test(key)) {
    throw Error("请检查 OPENAI_API_KEY，当前填的是 ID，请改填创建时显示的完整 Secret Key");
  }
  return {
    token,
    key,
    model: required("OPENAI_MODEL"),
    imageModel,
    imageLimit: number("IMAGE_DAILY_LIMIT", 0, 0, 1000),
    autoStickers: flag("AUTO_COLLECT_STICKERS", true),
    effort,
    stop,
    port: number("PORT", 6700, 1, 65535),
    dry: flag("DRY_RUN", true),
    bot: id(required("BOT_QQ"), "BOT_QQ"),
    owner: read("OWNER_QQ") && id(read("OWNER_QQ"), "OWNER_QQ"),
    admins: ids("ADMIN_QQS"),
    groups: ids("GROUP_IDS"),
    rules: parseRules(read("GROUP_RULES")),
    friends: ids("PRIVATE_QQS"),
    aliases: list("ALIASES").length ? list("ALIASES") : ["小酥"],
    persona: readPersona(new URL("../persona.md", import.meta.url)),
    limit: number("DAILY_LIMIT", 300, 0, 100000),
    tokens: number("MAX_OUTPUT_TOKENS", 400, 128, 2048),
    timeout: number("TIMEOUT_MS", 20000, 1000, 90000),
    merge: number("MERGE_MS", 2200, 100, 15000),
    wait: number("MAX_WAIT_MS", 8000, 100, 30000),
    cooldown: number("COOLDOWN_MS", 6000, 1000, 600000),
    ttl: number("CONTEXT_SECONDS", 1800, 10, 3600) * 1000,
    history: number("HISTORY_TURNS", 20, 1, 20),
    watch: flag("WATCH_GROUP", true),
    minimum: number("WATCH_MIN_MESSAGES", 5, 2, 40),
    interval: number("WATCH_INTERVAL_SECONDS", 300, 60, 86400) * 1000,
    watchLimit: number("WATCH_LIMIT", 30, 0, 10000),
    vision: flag("VISION", true),
    diary: flag("DIARY", true),
    outreach: flag("OWNER_OUTREACH", false),
  };
}
export type Config = ReturnType<typeof config>;
