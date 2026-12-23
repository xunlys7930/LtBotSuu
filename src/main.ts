import { panel } from "./panel.ts";
import { spawn } from "node:child_process";

const url = "http://127.0.0.1:6701/";
function openPanel() {
  console.log("群聊管理", url);
  if (process.argv.includes("--open") && process.platform === "win32") {
    const browser = spawn("explorer.exe", [url], { stdio: "ignore", detached: true });
    browser.on("error", () => console.log("请用浏览器打开上方地址"));
    browser.unref();
  }
}
try {
  const app = await panel({ standby: process.argv.includes("--panel-only") });
  openPanel();
  const s = app.status();
  console.log(s.problem || (s.dry ? "本机预览，API 仍计费" : "正式发送，已启用 " + s.active + " 个群"));
  if (s.expired) console.log("已过 STOP_AT，暂停 API 请求");
  let stopping = false;
  const stop = () => {
    if (!stopping) {
      stopping = true;
      void app.close();
    }
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
} catch (err) {
  if ((err as NodeJS.ErrnoException)?.code === "EADDRINUSE") {
    console.log("管理端口 6701 已占用，请勿重复启动。");
    const response = await fetch(url + "api/status", {
      headers: { "X-Panel": "local" },
      signal: AbortSignal.timeout(1500),
      redirect: "error",
    }).catch(() => null);
    if (response?.ok && typeof ((await response.json().catch(() => null)) as any)?.running === "boolean")
      openPanel();
  } else {
    console.error("面板启动失败，请检查本地文件和依赖");
    process.exitCode = 1;
  }
}
