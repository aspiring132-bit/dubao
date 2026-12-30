$ErrorActionPreference = "Stop"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "请先安装 Node.js 20 或更高版本。"
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw "未找到 npm，请重新安装完整的 Node.js。"
}

Push-Location $PSScriptRoot
try {
  npm install --omit=dev
  if ($LASTEXITCODE -ne 0) {
    throw "依赖安装失败。"
  }
  Write-Host "安装完成。运行 start-local.ps1 即可打开页面。" -ForegroundColor Green
}
finally {
  Pop-Location
}
