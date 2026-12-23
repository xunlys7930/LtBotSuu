import { Worker } from "node:worker_threads";
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { settings, temp } from "./fake.ts";

test("四个独立线程并发申请 200 次，预览与正式共用 17 次额度，重启不能绕过", async (t) => {
  const dir = temp(t),
    c = { ...settings(), limit: 17 },
    now = new Date(2026, 11, 22, 10).getTime();
  const signal = new Int32Array(new SharedArrayBuffer(4));
  const jobs = Array.from(
    { length: 4 },
    (_, i) =>
      new Worker(new URL("./race.ts", import.meta.url), {
        workerData: { dir, c: { ...c, dry: i % 2 === 0 }, now, signal },
      }),
  );
  const outcomes = await Promise.all(jobs.map((w) => once(w, "message")));
  assert.ok(outcomes.every(([r]) => r === "ready"));
  const finished = Promise.all(jobs.map((w) => once(w, "message")));
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
  assert.equal(
    (await finished).reduce((n, [v]) => n + v, 0),
    17,
  );
  const db = new Store(dir, false);
  try {
    assert.equal(db.count(now), 17);
    assert.equal(db.reserve(c, now, "direct"), false);
    assert.equal(db.reserve(c, now + 86400000, "direct"), true);
    assert.equal(db.count(now + 86400000), 1);
  } finally {
    db.close();
  }
});
test("达到主动上限后仍可被叫到，停用时间生效，记忆重启保留且与预览隔离", (t) => {
  const dir = temp(t),
    c = { ...settings(), limit: 5, watchLimit: 1 },
    now = Date.now();
  const db = new Store(dir, false);
  try {
    assert.equal(db.reserve(c, now, "watch"), true);
    assert.equal(db.reserve(c, now, "watch"), false);
    assert.equal(db.reserve(c, now, "direct"), true);
    assert.equal(db.reserve({ ...c, stop: now }, now, "direct"), false);
    db.note("g:10", "123", "喜欢围棋", now);
    db.setPreferredName("g:10", "123", "阿棋");
    assert.equal(db.fresh("g:10:1", now), true);
  } finally {
    db.close();
  }
  const next = new Store(dir, false),
    preview = new Store(dir, true);
  try {
    assert.deepEqual(next.notes("g:10", "123"), ["喜欢围棋"]);
    assert.deepEqual(preview.notes("g:10", "123"), []);
    assert.equal(next.preferredName("g:10", "123"), "阿棋");
    assert.equal(preview.preferredName("g:10", "123"), "");
    next.forget("g:10", "123");
    assert.equal(next.preferredName("g:10", "123"), "");
    assert.equal(next.fresh("g:10:1", now), false);
  } finally {
    next.close();
    preview.close();
  }
});
