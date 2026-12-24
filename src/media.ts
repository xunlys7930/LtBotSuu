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
export async function editSticker(dir: string, name: string, image?: string, valid?: () => boolean) {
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
  if (valid && !valid()) throw Error("当前会话或图片已失效");
  const names = gallery(dir);
  if (names.length >= 32 || names.some((n) => n.split(".")[0].toLowerCase() === name.toLowerCase()))
    throw Error("请检查是否重名，最多 32 张");
  writeFileSync(join(dir, name + "." + format), bytes, { flag: "wx" });
}
export const stickerDir = fileURLToPath(new URL("../stickers/", import.meta.url));
export function stickers(dir = stickerDir) {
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

// 标号按原消息的图片顺序计算，下载失败不把第二张冒充第一张。追问时给原题保留一个位置。
export async function conversationImages(pictures:(string|undefined)[],query:string,lesson:boolean,original?:string) {
  const replace=/忽略(?:第?一张|上张|前一张|之前的)|(?:第?一张|上张|前一张).{0,5}(?:错了|发错|不要)|只(?:看|用|解)最后一?张|(?:图|我)?发错了.{0,12}(?:这张|第二张|新的)/.test(query);
  const first=/忽略第二张|第二张.{0,5}(?:错了|发错|不要)/.test(query);
  const index=/只(?:看|用|解)(?:一下)?第([一二三四五六七八九]|\d{1,2})张/.exec(query)?.[1];
  const requested=index ? Number(index)||"一二三四五六七八九".indexOf(index)+1 : first ? 1 : undefined;
  if (replace || requested) original=undefined;
  const numbered=pictures.map((url,i)=>({url,index:i+1}));
  const chosen=requested && pictures.length>1 ? numbered.filter(x=>x.index===requested) :
    numbered.slice(original || replace ? -1 : -2);
  const images:string[]=original ? [original] : [];
  const order:(number|string)[]=original ? ["原题"] : [];
  const loaded=await Promise.all(chosen.map(x=>x.url ? thumbnail(x.url,lesson ? 1280 : 640) : undefined));
  loaded.forEach((img,i)=>{
    if (img && img!==original) {
      images.push(img);
      order.push(chosen[i].index);
    }
  });
  return {images,original,order:pictures.length>1 || order.length<pictures.length+Number(!!original) ?
    {total:pictures.length,attached:order} : undefined};
}
