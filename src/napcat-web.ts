import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const check = fileURLToPath(new URL("../scripts/ensure-napcat.ps1", import.meta.url));
const failure = "请检查 NapCat 是否已在本机 6099 端口运行，以及 WebUI 配置是否正确。";

async function verifiedConfig() {
  const { stdout } = await promisify(execFile)("powershell.exe", [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-File", check, "-WebUiConfigPath",
  ], { windowsHide: true, timeout: 8000 });
  return stdout.trim();
}

async function openBrowser(url: string) {
  const child = spawn("explorer.exe", [url], { detached: true, stdio: "ignore" });
  await once(child, "spawn");
  child.unref();
}

// 浏览器的启动参数只有一次性地址，WebUI Token 不经过面板 API 或剪贴板。
export async function openNapCat(configPath = verifiedConfig, open = openBrowser) {
  const path = "/" + randomUUID();
  let used = false;
  const server = createServer({ maxHeaderSize: 8192 }, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (
      used || req.method !== "GET" || req.url !== path ||
      req.headers.host !== "127.0.0.1:" + req.socket.localPort ||
      req.headers.origin || req.headers.referer ||
      (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "none") ||
      (req.headers["sec-fetch-dest"] && req.headers["sec-fetch-dest"] !== "document")
    ) {
      res.writeHead(403).end();
      return;
    }
    used = true;
    res.writeHead(302, { Location: login.href, Connection: "close" }).end();
    server.close();
  });
  const login = new URL("http://127.0.0.1:6099/webui/web_login");
  try {
    const file = await configPath();
    const config = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
    if (config.host !== "127.0.0.1" || config.port !== 6099 || config.disableWebUI ||
        typeof config.token !== "string" || !config.token.trim()) throw Error();
    login.searchParams.set("token", config.token);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const expiry = setTimeout(() => {
      server.close();
      server.closeAllConnections();
    }, 15000);
    server.once("close", () => clearTimeout(expiry));
    await open("http://127.0.0.1:" + addr.port + path);
  } catch {
    server.close();
    server.closeAllConnections();
    throw Error(failure);
  }
}

if (import.meta.main) {
  try {
    await openNapCat();
  } catch {
    console.error(failure);
    process.exitCode = 1;
  }
}
