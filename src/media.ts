import { readdirSync, readFileSync, statSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

export type Segment = { type: string; data: Record<string, string | number> };
// 仅用于读懂群友发来的 QQ 表情，不作为机器人的候选回复。
export const faces: Record<string, string> = {
  "14": "微笑",
  "15": "难过",
  "13": "呲牙",
  "11": "发怒",
  "5": "流泪",
  "9": "大哭",
  "8": "睡",
  "32": "疑问",
  "12": "调皮",
  "1": "撇嘴",
};
export function gallery(dir: string) {
  mkdirSync(dir, { recursive: true });
  return readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /\.(jpg|jpeg|gif|png|webp)$/i.test(f.name))
    .map((f) => f.name);
}
export async function editSticker(dir: string, name: string, image?: string) {
  if (!image) {
    if (!gallery(dir).includes(name)) throw Error("请检查表情文件");
    const archive = join(dir, "archive");
    mkdirSync(archive, { recursive: true });
    renameSync(join(dir, name), join(archive, randomUUID() + "-" + name));
    return;
  }
  if (!/^[\p{L}\p{N} _-]{1,30}$/u.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name))
    throw Error("请检查名称，仅支持中英文、数字、空格、下划线或短横线");
  const bytes = Buffer.from(image, "base64");
  const format =
    bytes.length <= 2097152
      ? (
          await sharp(bytes)
            .metadata()
            .catch(() => null)
        )?.format
      : null;
  if (!format || !["jpeg", "png", "webp", "gif"].includes(format)) throw Error("请检查图片格式和大小");
  const names = gallery(dir);
  if (names.length >= 32 || names.some((n) => n.split(".")[0].toLowerCase() === name.toLowerCase()))
    throw Error("请检查是否重名，最多 32 张");
  writeFileSync(join(dir, name + "." + format), bytes, { flag: "wx" });
}
export function stickers(dir = fileURLToPath(new URL("../stickers/", import.meta.url))) {
  const entries: { label: string; seg: Segment }[] = [];
  for (const name of gallery(dir).slice(0, 32)) {
    const path = join(dir, name);
    if (statSync(path).size > 2 * 1024 * 1024) continue;
    entries.push({
      label: name.split(".")[0].slice(0, 30),
      seg: { type: "image", data: { file: "base64://" + readFileSync(path).toString("base64") } },
    });
  }
  return entries;
}

// 只接受消息段里的 QQ 图片地址。不读本地路径，不跟随跳转。
export function qqImage(raw: string) {
  try {
    const u = new URL(raw);
    if (
      u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      ["multimedia.nt.qq.com.cn", "gchat.qpic.cn", "c2cpicdw.qpic.cn", "gxh.vip.qq.com.cn"].includes(
        u.hostname,
      )
    )
      return u.href;
  } catch {}
}
export async function thumbnail(raw: string, maxSide=640) {
  const url = qqImage(raw);
  if (!url) return;
  try {
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(4000) });
    if (!res.ok || !res.body) return;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > 5 * 1024 * 1024) return;
      chunks.push(chunk);
    }
    return await compress(Buffer.concat(chunks),maxSide);
  } catch {
    return;
  }
}
export async function compress(input: Buffer, size = 640) {
  if (!/^(?:\x89PNG|\xff\xd8\xff|GIF8|RIFF....WEBP)/s.test(input.subarray(0, 12).toString("latin1")))
    return;
  const bytes = await sharp(input, { limitInputPixels: 16000000, pages: 1 })
    .rotate()
    .resize(size, size, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
  return "data:image/jpeg;base64," + bytes.toString("base64");
}
