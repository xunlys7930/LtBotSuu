import { fileURLToPath } from "node:url";
import { once } from "node:events";
import type { Config } from "./config.ts";
import { gateway } from "./onebot.ts";
import { Model } from "./model.ts";
import { Store } from "./store.ts";
import { Bot } from "./bot.ts";

export async function start(
  c: Config,
  opts: {
    dir?: string;
    artDir?: string;
    endpoint?: string;
    now?: () => number;
    preview?: (s: string) => void;
  } = {},
) {
  const db = new Store(opts.dir ?? fileURLToPath(new URL("../data/", import.meta.url)), c.dry);
  const model = new Model(c, db, opts.now ?? Date.now, opts.endpoint);
  const connection: ReturnType<typeof gateway> = gateway(
    c,
    (event) => bot.receive(event),
    opts.preview ??
      ((s) => {
        if (process.stdout.isTTY) process.stdout.write("[本机预览] " + s + "\n");
      }),
    () => bot.disconnect(),
  );
  const bot = new Bot(c, db, model, connection.send, opts.artDir);
  try {
    connection.server.listen(c.port, "127.0.0.1");
    await once(connection.server, "listening");
  } catch (err) {
    await bot.close();
    throw err;
  }
  const timer = setInterval(() => {
    try {
      bot.tick(connection.connected());
      bot.study(connection.connected);
    } catch {
      console.log("tick failed");
    }
  }, 30000);
  return {
    bot,
    server: connection.server,
    connected: connection.connected,
    listGroups: connection.listGroups,
    listMembers: connection.listMembers,
    history: connection.history,
    async close() {
      clearInterval(timer);
      connection.close();
      connection.server.closeAllConnections();
      await bot.close();
    },
  };
}
