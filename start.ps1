<#
.SYNOPSIS
    一键启动 Teach Your Self Web（单端口 FastAPI + 已构建 PWA 前端）。
.EXAMPLE
    .\start.ps1
    .\start.ps1 -RebuildFrontend
    .\start.ps1 -Port 8080 -OpenBrowser
#>
[CmdletBinding()]
param(
    [string]$HostAddr = "127.0.0.1",
    [int]$Port = 8000,
    [switch]$RebuildFrontend,
    [switch]$OpenBrowser
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$PythonExe = Join-Path $RepoRoot "backend\.venv\Scripts\python.exe"
$FrontendDir = Join-Path $RepoRoot "frontend"
$DistIndex = Join-Path $FrontendDir "dist\index.html"

if (-not (Test-Path $PythonExe)) {
    Write-Host "[ERROR] 未找到后端虚拟环境：$PythonExe" -ForegroundColor Red
    Write-Host "请先初始化 Python 虚拟环境：" -ForegroundColor Yellow
    Write-Host "  python -m venv backend\.venv"
    Write-Host "  .\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt"
    exit 1
}

if ($RebuildFrontend -or -not (Test-Path $DistIndex)) {
    Write-Host "[INFO] 正在构建前端静态资源 (frontend/dist)..." -ForegroundColor Cyan
    Push-Location $FrontendDir
    try {
        if (-not (Test-Path (Join-Path $FrontendDir "node_modules"))) {
            & npm install --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw "npm install 失败" }
        }
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build 失败" }
    } finally {
        Pop-Location
    }
}

$Url = "http://${HostAddr}:${Port}"
Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  Teach Your Self Web 正在启动" -ForegroundColor Green
Write-Host "  访问地址: $Url" -ForegroundColor White
Write-Host "  提示: 请在日常浏览器中打开上述地址；按 Ctrl+C 停止服务。" -ForegroundColor DarkGray
Write-Host "============================================================" -ForegroundColor Green
Write-Host ""

if ($OpenBrowser) {
    Start-Job -ScriptBlock {
        param($TargetUrl)
        Start-Sleep -Seconds 2
        Start-Process $TargetUrl
    } -ArgumentList $Url | Out-Null
}

Push-Location $RepoRoot
try {
    & $PythonExe -m uvicorn backend.app.main:app --host $HostAddr --port $Port
} finally {
    Pop-Location
}
