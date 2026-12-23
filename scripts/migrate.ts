import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, renameSync, writeFileSync,
} from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { settings } from "../src/settings.ts";

const root = resolve(import.meta.dirname, "..");
const archive = "NapCat.Shell.Windows.Node.zip";
const launcher = "Start-NapCat.cmd";
const databases = ["live.sqlite", "preview.sqlite", "quota.sqlite"];
const files = [
  ".env", ".env.example", ".gitignore", "package.json", "package-lock.json", "tsconfig.json",
  "README.md", "LICENSE", "迁移说明.md",
  "打开群聊管理.cmd", "打开NapCat管理.cmd", "导出迁移包.cmd", "新电脑检查.cmd",
  "src", "scripts", "test", "web", "stickers", "models", "node_modules",
];

function ps(cmd: string) {
  return execFileSync("powershell.exe", ["-NoProfile", "-STA", "-Command",
    "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); " + cmd],
    { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function checkSource(dir: string) {
  const zip = join(dir, "runtime", archive);
  const start = join(dir, "runtime/NapCat", launcher);
  // 只读取用户准备的存档与启动脚本，跳过正在使用的 QQ 数据目录。
  const digest = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
  if (digest(zip) !== "77397ac38d66f46383e48f08f35d5f9d37ec575c22069f62d6c600e73b4521ed" ||
      digest(start) !== "62303c8dd61fc128765f3c728af784848badd5a706b074b4848c34c9d5ff8da9")
    throw Error();
  return { zip, start };
}

function offline(dir: string) {
  const port = settings(dir, {}).build().port;
  const occupied = ps("[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port")
    .split(/\s+/).map(Number);
  if ([6099, 6701, port].some(p => occupied.includes(p))) throw Error();
  if (readdirSync(join(dir, "data")).some(name => /\.sqlite-(journal|wal|shm)$/.test(name))) throw Error();
}

function inspect(dir: string) {
  const local = settings(dir, {});
  const cfg = local.build();
  if (settings(dir, process.env).snapshot.locked.length) throw Error();
  for (const name of databases) {
    const db = new DatabaseSync(join(dir, "data", name), { readOnly: true });
    try {
      if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw Error();
      db.prepare(name === "quota.sqlite" ? "SELECT n FROM quota LIMIT 0" : "SELECT k FROM state LIMIT 0");
    } finally { db.close(); }
  }
  return cfg;
}

function json(path: string) {
  return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
}

async function verify(dir: string) {
  const c = inspect(dir);
  const base = join(dir, "runtime/NapCat");
  const config = join(base, "napcat/config");
  const ui = json(join(config, "webui.json"));
  const client = json(join(config, "onebot11_" + c.bot + ".json")).network.websocketClients[0];
  if (!c.dry || ui.host !== "127.0.0.1" || ui.port !== 6099 || !ui.token || ui.disableWebUI ||
      !client.enable || client.url !== "ws://127.0.0.1:" + c.port + "/onebot" ||
      client.token !== c.token || client.messagePostFormat !== "array") throw Error();
  for (const file of ["node.exe", "napcat.bat", "index.js", "wrapper.node", "napcat/napcat.mjs"])
    if (!lstatSync(join(base, file)).isFile()) throw Error();
  await import("../src/panel.ts"); // 加载本机 sharp、ws 等依赖，不启动服务。
  const { embed } = await import("../src/embedding.ts");
  if ((await embed("本地知识库检查"))?.length !== 512)
    console.warn("本地语义模型不可用，知识库将只匹配标题和关键词。");
  console.log("检查通过。三个数据库可读，群数量 " + c.groups.size + "，当前仅预览。");
  if (Date.now() >= c.stop) console.log("注意：已到停止时间，请核对「聊天与用量」。");
}

function exportTo(parent: string, source: ReturnType<typeof checkSource>) {
  const dest = realpathSync(parent);
  const rel = relative(realpathSync(root), dest);
  if (!/^[a-z]:\\/i.test(dest) || !(isAbsolute(rel) || rel === ".." || rel.startsWith("..\\")))
    throw Error();
  if (!["Fixed", "Removable"].includes(ps("([IO.DriveInfo]::new('" + dest.slice(0, 2) + "')).DriveType")))
    throw Error();
  const out = mkdtempSync(join(dest, "Xiaosu-partial-"));
  console.log("正在导出到 " + out + "。如中途失败，此目录也可能含密钥，请自行删除。");
  const runtime = join(out, "runtime");
  const base = join(runtime, "NapCat");
  mkdirSync(base, { recursive: true });
  copyFileSync(source.zip, join(runtime, archive));
  copyFileSync(source.start, join(base, launcher));
  copyFileSync(process.execPath, join(runtime, "node.exe"));
  checkSource(out);
  execFileSync("tar.exe", ["-xf", join(runtime, archive), "-C", base], { windowsHide: true, stdio: "pipe" });
  for (const name of files) {
    cpSync(join(root, name), join(out, name), {
      recursive: true,
      filter(path) {
        if (lstatSync(path).isSymbolicLink()) throw Error();
        return basename(path) !== ".cache";
      },
    });
  }
  if (existsSync(join(root, "persona.md")))
    copyFileSync(join(root, "persona.md"), join(out, "persona.md"));
  const local = settings(out, {});
  const { fields } = local.snapshot;
  const preview = local.prepare({ ...local.snapshot, fields: { ...fields, DRY_RUN: "true" } });
  preview.commit();
  const { bot, port, token } = preview.c;
  const config = join(base, "napcat/config");
  writeFileSync(join(config, "webui.json"), JSON.stringify({
    host: "127.0.0.1", port: 6099, disableWebUI: false, enableXForwardedFor: false,
    token: randomBytes(32).toString("hex"), autoLoginAccount: bot,
  }), { flag: "wx" });
  writeFileSync(join(config, "onebot11_" + bot + ".json"), JSON.stringify({
    network: {
      httpServers: [], httpSseServers: [], httpClients: [], websocketServers: [], plugins: [],
      websocketClients: [{
        enable: true, name: "Xiaosu", url: "ws://127.0.0.1:" + port + "/onebot", token,
        reportSelfMessage: false, messagePostFormat: "array", debug: false,
        heartInterval: 30000, reconnectInterval: 3000, verifyCertificate: true,
      }],
    },
    enableLocalFile2Url: false, parseMultMsg: false,
  }), { flag: "wx" });
  offline(root);
  mkdirSync(join(out, "data"));
  for (const name of databases) copyFileSync(join(root, "data", name), join(out, "data", name));
  offline(root);
  execFileSync(join(runtime, "node.exe"), ["scripts/migrate.ts", "--check"], {
    cwd: out, windowsHide: true, stdio: "pipe",
  });
  const ready = join(dest, "Xiaosu-" + basename(out).slice(-6));
  renameSync(out, ready);
  console.log("迁移包已就绪，请整体复制该目录到新电脑：" + ready);
}

let hint = "请确认使用 Windows x64、Node.js 24.12+ 和正确的操作入口。";
try {
  if (process.platform !== "win32" || process.arch !== "x64") throw Error();
  hint = "请检查本机 NapCat 原始存档和启动文件是否完整、版本是否仍为 4.18.42。";
  const source = checkSource(root);
  if (process.argv[2] === "--check") {
    hint = "检查未通过。请确认完整复制了迁移包、仍为预览模式，且没有同名系统环境变量覆盖设置。";
    await verify(root);
  } else if (process.argv[2] === "--export") {
    hint = "请先停止机器人和 NapCat，检查端口、.env 和数据库状态后再试。请勿手动删除数据库附属文件。";
    offline(root);
    inspect(root);
    console.log("迁移包包含明文密钥和聊天记录，请选项目外的私人加密盘，勿放入同步目录。");
    hint = "请检查目标位置、可用空间和权限，选择项目之外的本机目录。";
    const target = process.argv[3] || ps("Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; " +
      "$d.Description='Xiaosu - Private offline destination'; if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath }");
    if (target) exportTo(target, source);
    else console.log("已取消。");
  } else throw Error();
} catch {
  console.error(hint);
  process.exitCode = 1;
}
