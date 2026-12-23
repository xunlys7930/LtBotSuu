[CmdletBinding()]
param(
    [string] $NapCatDir,
    [switch] $CheckOnly,
    [switch] $WebUiConfigPath
)

$ErrorActionPreference = 'Stop'
if (-not $PSBoundParameters.ContainsKey('NapCatDir')) {
    $NapCatDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'runtime\NapCat'
}
$launcher = Join-Path $NapCatDir 'Start-NapCat.cmd'
$runtime = Join-Path $NapCatDir 'node.exe'

if ($WebUiConfigPath) {
    # 只向本机安装的 NapCat 打开快捷登录，端口被其他程序占用时拒绝。
    $listener = @(Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -LocalPort 6099)
    if ($listener.Count -ne 1 -or (Get-Process -Id $listener[0].OwningProcess).Path -ne $runtime) {
        throw 'Unexpected NapCat listener'
    }
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    Write-Output (Join-Path $NapCatDir 'napcat\config\webui.json')
    return
}

function Get-NapCatStartupState {
    # 在扫码和管理页初始化期间，WebSocket 尚未连上，也不能重复启动。
    $running = Get-Process -Name node -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -eq $runtime } | Select-Object -First 1
    if ($running) { return 'Running' }
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($listeners.Port -contains 6099) { return 'PortBusy' }
    if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) { return 'Missing' }
    return 'Ready'
}

function Show-NapCatLogin {
    # 独立可见窗口用于用户本人扫码。沿用已有隔离目录，绝不选择账号或代登录。
    Start-Process -FilePath $launcher -WorkingDirectory $NapCatDir -WindowStyle Normal
}

function Invoke-NapCatStartup {
    $gate = [Threading.Mutex]::new($false, 'Local\LiaotianBot.NapCat.Startup')
    $owns = $false
    try {
        try { $owns = $gate.WaitOne(0) }
        catch [Threading.AbandonedMutexException] { $owns = $true }
        if (-not $owns) { Write-Host '[NapCat] 正在启动，请勿重复点击。'; return }
        $state = Get-NapCatStartupState
        if ($CheckOnly) { return $state }
        switch ($state) {
            'Running' { Write-Host '[NapCat] 已运行，保留当前登录窗口。' }
            'PortBusy' { Write-Warning '6099 端口已有其他服务，已跳过启动 NapCat。' }
            'Missing' { Write-Warning "找不到 $launcher，请检查 NapCat 所在目录。" }
            'Ready' {
                Write-Host '[NapCat] 正在启动。如出现二维码，请用小号扫码。'
                Show-NapCatLogin
                for ($i = 0; $i -lt 24; $i++) {
                    Start-Sleep -Milliseconds 250
                    if ((Get-NapCatStartupState) -in @('Running', 'PortBusy')) { return }
                }
                Write-Warning '尚未检测到 NapCat，请检查小号登录窗口。'
            }
        }
    } finally {
        if ($owns) { $gate.ReleaseMutex() }
        $gate.Dispose()
    }
}

if ($MyInvocation.InvocationName -ne '.') { Invoke-NapCatStartup }
