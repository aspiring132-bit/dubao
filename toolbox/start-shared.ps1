param(
  [string]$HostAddress = "0.0.0.0",
  [int]$Port = 8788,
  [switch]$Https
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 20 or newer is required."
}

$env:HOST = $HostAddress
$env:PORT = [string]$Port
$env:COOKIE_SECURE = if ($Https) { "1" } else { "0" }

try {
  node (Join-Path $PSScriptRoot "server.mjs")
}
finally {
  Remove-Item Env:HOST -ErrorAction SilentlyContinue
  Remove-Item Env:PORT -ErrorAction SilentlyContinue
  Remove-Item Env:COOKIE_SECURE -ErrorAction SilentlyContinue
}
