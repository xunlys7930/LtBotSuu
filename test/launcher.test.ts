import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";

const windows = { skip: process.platform !== "win32" };

test("迁移目录优先选择随包 NapCat，缺文件时不会误启其他目录的 QQ", windows, (t) => {
  const root = mkdtempSync(join(tmpdir(), "模拟 迁移-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "runtime", "NapCat"), { recursive: true });
  copyFileSync("scripts/ensure-napcat.ps1", join(root, "scripts/ensure-napcat.ps1"));
  const probe = String.raw`
    . .\scripts\ensure-napcat.ps1
    if ($runtime -ne (Join-Path (Get-Location) 'runtime\NapCat\node.exe')) { throw 'Unexpected binary' }
    if ($launcher -ne (Join-Path (Get-Location) 'runtime\NapCat\Start-NapCat.cmd')) { throw 'Unexpected launcher' }
    'PORTABLE_OK'
  `;
  const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", probe], {
    cwd: root, windowsHide: true,
  });
  assert.match(out.toString(), /PORTABLE_OK/);
});

test("一键启动只补开缺少的 NapCat，重复点击、端口冲突或缺少脚本时不再启动", windows, () => {
  const probe = String.raw`
    $ErrorActionPreference = 'Stop'
    . .\scripts\ensure-napcat.ps1
    $script:opened = 0
    $script:state = 'Ready'
    function Get-NapCatStartupState { return $script:state }
    function Show-NapCatLogin { $script:opened++; $script:state = 'Running' }
    Invoke-NapCatStartup
    Invoke-NapCatStartup
    $script:state='PortBusy'
    Invoke-NapCatStartup
    $script:state='Missing'
    Invoke-NapCatStartup
    if ($script:opened -ne 1) { throw 'Unexpected start count' }
    'PROBE_OK'
  `;
  const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", probe]);
  assert.match(out.toString(), /PROBE_OK/);
});

test("Windows 双击入口按序调用登录检查和管理页，兼容带空格的中文路径", windows, (t) => {
  const root = mkdtempSync(join(tmpdir(), "模拟 启动-"));
  t.after(() => rmSync(root, {recursive:true,force:true,maxRetries:4}));
  mkdirSync(join(root,"scripts"));
  mkdirSync(join(root,"src"));
  copyFileSync("打开群聊管理.cmd", join(root,"打开群聊管理.cmd"));
  writeFileSync(join(root,"scripts","ensure-napcat.ps1"),"Write-Output 'CHECK_LOGIN'");
  writeFileSync(join(root,"src","main.ts"),"console.log('PANEL', process.argv[2])");
  const out = execFileSync("cmd.exe", ["/d","/c","打开群聊管理.cmd"], {
    cwd:root, timeout:10000, windowsHide:true
  });
  assert.match(out.toString(),/CHECK_LOGIN\s+PANEL --open/);
});
