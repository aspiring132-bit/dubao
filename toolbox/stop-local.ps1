$ErrorActionPreference = "Stop"
$pidPath = Join-Path $PSScriptRoot ".prealert.pid"

if (-not (Test-Path -LiteralPath $pidPath)) {
  Write-Host "未发现正在运行的本地服务。"
  return
}

$savedPid = [int](Get-Content -LiteralPath $pidPath -Raw).Trim()
$processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $savedPid" -ErrorAction SilentlyContinue

if ($processInfo -and $processInfo.CommandLine -match "server\.mjs") {
  Stop-Process -Id $savedPid -Force
  Write-Host "本地服务已停止。" -ForegroundColor Green
}
else {
  Write-Host "记录的进程已不存在，已清理状态。"
}

Remove-Item -LiteralPath $pidPath -Force
