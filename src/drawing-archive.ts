import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { day } from "./store.ts";

// 仅接收本机已验证可解码的生图结果。路径不含发起者、群号或提示词。
export function archiveOriginal(dir: string | undefined, time: number, label: string, bytes: Buffer) {
  if (!dir) return;
  const date = day(time), folder = join(dir, date);
  const clock = new Date(time).toTimeString().slice(0, 8).replaceAll(":", "");
  const title = /^[\p{Script=Han}]{2,12}$/u.test(label) ? label : "手绘";
  const ext = bytes[0] === 0xff ? "jpg" : bytes[0] === 0x89 ? "png" : "webp";
  const name = clock + "-" + title + "-" + randomUUID() + "." + ext;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) throw Error();
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (!lstatSync(folder).isDirectory()) throw Error();
    writeFileSync(join(folder, name), bytes, { flag: "wx", mode: 0o600, flush: true });
    return date + "/" + name;
  } catch {
    // 本机存储故障不能吞掉已经画好的作品。
    console.warn("手绘原图存档失败，请检查 data/drawings 的空间和写入权限");
  }
}

export async function readOriginal(dir: string | undefined, file: string | undefined) {
  if (!dir || !file || !/^\d{4}-\d\d-\d\d\/\d{6}-[\p{Script=Han}]{2,12}-[a-f0-9-]{36}\.(?:jpg|png|webp)$/u.test(file)) return;
  const folder = join(dir, file.slice(0, 10)), path = join(dir, file);
  try {
    if (!lstatSync(dir).isDirectory() || !lstatSync(folder).isDirectory()) return;
    const info = lstatSync(path);
    if (!info.isFile() || info.size > 16 * 1024 * 1024) return;
    return await readFile(path);
  } catch {
    return;
  }
}
