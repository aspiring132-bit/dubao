param(
  [ValidateRange(1024, 65535)][int]$Port = 8788,
  [switch]$NoBrowser,
  [switch]$Offline
)

$ErrorActionPreference = "Stop"
$url = "http://127.0.0.1:$Port/"
$serverPath = Join-Path $PSScriptRoot "server.mjs"
$pidPath = Join-Path $PSScriptRoot ".prealert.pid"
$startupLogPath = Join-Path $PSScriptRoot 'startup.log'
$startupStage = '读取程序版本'

function Write-StartupLog([string]$Message, [switch]$NewRun) {
  $line = [DateTimeOffset]::Now.ToString('yyyy-MM-dd HH:mm:ss zzz') + '  ' + $Message
  if ($NewRun) {
    Set-Content -LiteralPath $startupLogPath -Value $line -Encoding utf8 -ErrorAction SilentlyContinue
  } else {
    Add-Content -LiteralPath $startupLogPath -Value $line -Encoding utf8 -ErrorAction SilentlyContinue
  }
}

trap {
  Write-StartupLog "启动失败 · $startupStage"
  Write-Host "排查日志：$startupLogPath" -ForegroundColor Yellow
  break
}

Write-StartupLog "启动杜堡工具箱 · 端口 $Port" -NewRun
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot "package.json") -Raw | ConvertFrom-Json
$targetVersion = [version]$manifest.version
Write-StartupLog "杜堡工具箱 v$targetVersion"

function Get-ToolboxListener {
  Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
}

function Get-ToolboxInstance {
  try {
    Invoke-RestMethod -Uri ($url + "api/app/instance") -TimeoutSec 2 -MaximumRedirection 0
  } catch {
    $null
  }
}

function Test-LegacyToolbox {
  try {
    $page = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2 -MaximumRedirection 0
    $status = Invoke-RestMethod -Uri ($url + "api/app/status") -TimeoutSec 2 -MaximumRedirection 0
    return ($page.StatusCode -eq 200 -and $page.Content.Contains('杜堡工具箱') -and
      $page.Content.Contains('id="prealertTab"') -and $page.Content.Contains('id="wmsTab"') -and
      $null -ne $status.adminConfigured -and $null -ne $status.dhl.connected)
  } catch {
    return $false
  }
}

function Open-Toolbox {
  Write-StartupLog "服务已就绪 · 端口 $Port"
  Write-Host "杜堡工具箱 v$targetVersion 已就绪：$url" -ForegroundColor Green
  if (-not $NoBrowser) { Start-Process ($url + "?version=$targetVersion") }
}

function Get-CompatibleNodePath {
  $candidates = @()
  $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
  if ($nodeCommand) { $candidates += $nodeCommand.Source }
  if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles "nodejs\node.exe") }
  if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe") }

  foreach ($candidate in ($candidates | Select-Object -Unique)) {
    if (-not (Test-Path -LiteralPath $candidate)) { continue }
    $version = & $candidate --version 2>$null
    if ($LASTEXITCODE -eq 0 -and $version -match '^v(?<major>\d+)\.' -and [int]$Matches.major -ge 20) {
      return $candidate
    }
  }
  return $null
}

function Install-CompatibleNode {
  $currentNode = Get-CompatibleNodePath
  if ($currentNode) { return $currentNode }

  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if (-not $winget) {
    throw "未找到 Node.js 20+，并且此电脑没有 winget，无法自动安装。"
  }

  Write-Host "未找到 Node.js 20+，正在通过 winget 安装 Node.js LTS…" -ForegroundColor Cyan
  & $winget.Source install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements *> $null
  $wingetExitCode = $LASTEXITCODE
  if ($wingetExitCode -ne 0) {
    throw "Node.js 自动安装失败，请检查网络或管理员权限。"
  }

  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
  $installedNode = Get-CompatibleNodePath
  if (-not $installedNode) {
    throw "Node.js 已执行安装，但当前进程仍未找到 20+ 版本，请重新双击启动脚本。"
  }
  return $installedNode
}

function Get-AdrPythonPath {
  $ErrorActionPreference = 'Continue'
  $candidates = @($env:ADR_PYTHON)
  $python = Get-Command python.exe -ErrorAction SilentlyContinue
  if ($python) { $candidates += $python.Source }
  if ($env:LOCALAPPDATA) {
    $candidates += Join-Path $env:LOCALAPPDATA "Programs\Python\Python312\python.exe"
  }
  if ($env:ProgramFiles) { $candidates += Join-Path $env:ProgramFiles "Python312\python.exe" }
  $launcher = Get-Command py.exe -ErrorAction SilentlyContinue
  if ($launcher) {
    $registeredPython = & $launcher.Source -3 -c "import sys; print(sys.executable)" 2>$null
    if ($LASTEXITCODE -eq 0) { $candidates += $registeredPython }
  }
  foreach ($candidate in ($candidates | Where-Object { $_ } | Select-Object -Unique)) {
    if ($candidate -match '(?i)\\Microsoft\\WindowsApps\\python\.exe$' -or
        -not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
    & $candidate -c "import sys; sys.exit(sys.version_info < (3, 10))" *> $null
    if ($LASTEXITCODE -eq 0) { return $candidate }
  }
}

function Initialize-AdrPython {
  $ErrorActionPreference = 'Continue'
  if ($Offline) {
    $portablePython = Join-Path $PSScriptRoot 'runtime\python\python.exe'
    if (-not (Test-Path -LiteralPath $portablePython -PathType Leaf)) {
      throw '离线包缺少 runtime\python\python.exe，请将整个 ZIP 解压到新文件夹。'
    }
    & $portablePython -c "from reportlab.pdfgen import canvas; from PIL import Image" *> $null
    if ($LASTEXITCODE -ne 0) { throw '离线包的 PDF 组件无法加载，请检查是否完整解压。' }
    return $portablePython
  }
  $venv = Join-Path $PSScriptRoot '.adr-venv'
  $venvPython = Join-Path $venv 'Scripts\python.exe'
  if (Test-Path -LiteralPath $venvPython) {
    & $venvPython -c "import reportlab" *> $null
    if ($LASTEXITCODE -eq 0) { return $venvPython }
  }

  $python = Get-AdrPythonPath
  if (-not $python) {
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $winget) { throw '包裹 ADR 需要 Python 3.10+，本机缺少 Python 和 winget。' }
    Write-Host '正在通过 winget 安装 Python 3.12…' -ForegroundColor Cyan
    & $winget.Source install --id Python.Python.3.12 --exact --silent --accept-package-agreements --accept-source-agreements *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Python 自动安装失败，请检查网络或安装权限。' }
    $python = Get-AdrPythonPath
    if (-not $python) { throw '已执行 Python 安装，请重新双击启动脚本。' }
  }
  & $python -c "import reportlab" *> $null
  if ($LASTEXITCODE -eq 0) { return $python }

  $requirements = Join-Path $PSScriptRoot 'adr\requirements.txt'
  if (-not (Test-Path -LiteralPath $requirements -PathType Leaf)) {
    throw '缺少 adr\requirements.txt，请将整个 ZIP 解压到新文件夹。'
  }
  Write-Host '正在安装包裹 ADR 的 PDF 依赖…' -ForegroundColor Cyan
  & $python -m venv $venv | Out-Host
  if ($LASTEXITCODE -ne 0) { throw '创建 ADR 的 Python 环境失败。' }
  & $venvPython -m pip install --disable-pip-version-check -r $requirements | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'ADR 的 PDF 依赖安装失败，请检查网络。' }
  return $venvPython
}

$startupStage = '检查 Node.js'
Write-StartupLog $startupStage
if ($Offline) {
  $nodePath = Join-Path $PSScriptRoot 'runtime\node\node.exe'
  if (-not (Test-Path -LiteralPath $nodePath -PathType Leaf)) {
    throw '离线包缺少 runtime\node\node.exe，请将整个 ZIP 解压到新文件夹。'
  }
} else {
  $nodePath = @(Install-CompatibleNode | Where-Object { $_ -and (Test-Path -LiteralPath $_) }) | Select-Object -Last 1
}
if (-not $nodePath) {
  throw "未找到可用的 Node.js 20+。"
}
$nodeVersion = & $nodePath --version
Write-Host "Node.js $nodeVersion 已就绪。" -ForegroundColor Green
Write-StartupLog "Node.js $nodeVersion 已就绪"

$startupStage = '检查或安装 Node.js 依赖'
Write-StartupLog $startupStage
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot "node_modules\playwright-core\package.json")) -or
    -not (Test-Path -LiteralPath (Join-Path $PSScriptRoot "node_modules\jsbarcode\dist\barcodes\JsBarcode.code128.min.js"))) {
  if ($Offline) { throw '离线包的 node_modules 不完整，请将整个 ZIP 解压到新文件夹。' }
  $npmPath = Join-Path (Split-Path $nodePath -Parent) "npm.cmd"
  if (-not (Test-Path -LiteralPath $npmPath)) {
    $npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npmCommand) { throw "未找到 npm，请重新安装完整的 Node.js。" }
    $npmPath = $npmCommand.Source
  }
  Write-Host "首次运行，正在安装所需依赖…" -ForegroundColor Cyan
  Push-Location $PSScriptRoot
  try {
    & $npmPath install --omit=dev
    if ($LASTEXITCODE -ne 0) {
      throw "依赖安装失败。"
    }
  }
  finally {
    Pop-Location
  }
}

$startupStage = '检查端口或切换旧版本'
Write-StartupLog $startupStage
$mutex = New-Object System.Threading.Mutex($false, "Local\DuboToolbox-Port-$Port")
$lockHeld = $false
try {
  try { $lockHeld = $mutex.WaitOne(15000) }
  catch [System.Threading.AbandonedMutexException] { $lockHeld = $true }
  if (-not $lockHeld) { throw "另一个启动脚本正在处理端口 $Port，请稍后再试。" }

  $listeners = @(Get-ToolboxListener)
  $adrPython = $null
  if ($listeners.Count -gt 0) {
    if ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne "127.0.0.1") {
      throw "端口 $Port 的监听不属于已识别的本机工具，请检查端口占用。"
    }
    $listenerPid = [int]$listeners[0].OwningProcess
    $instance = Get-ToolboxInstance
    if ($instance -and ($instance.app -ne $manifest.name -or $instance.pid -ne $listenerPid -or !$instance.version)) {
      throw "端口 $Port 的服务身份不匹配，请检查端口占用。"
    }
    if ($instance -and [version]$instance.version -eq $targetVersion) {
      Open-Toolbox
      return
    }
    if ($instance -and [version]$instance.version -gt $targetVersion) {
      throw "端口 $Port 已运行较新版本 v$($instance.version)，请使用新版启动脚本。"
    }
    $old = Get-CimInstance Win32_Process -Filter "ProcessId = $listenerPid"
    if (!$old -or $old.Name -ne 'node.exe' -or
      $old.CommandLine -notmatch '(?i)\s(?:"[^"]*[\\/]server\.mjs"|(?:\S*[\\/])?server\.mjs)(?:\s|$)' -or
      (!$instance -and !(Test-LegacyToolbox))) {
      throw "端口 $Port 被其他程序占用，未停止该进程。"
    }
    $startupStage = '检查或安装 ADR PDF 依赖'
    Write-StartupLog $startupStage
    $adrPython = Initialize-AdrPython
    $startupStage = '切换旧版本'
    Write-StartupLog $startupStage
    $current = @(Get-ToolboxListener)
    $fresh = Get-CimInstance Win32_Process -Filter "ProcessId = $listenerPid"
    if ($current.Count -ne 1 -or $current[0].OwningProcess -ne $listenerPid -or $current[0].LocalAddress -ne "127.0.0.1" -or
      !$fresh -or $fresh.CreationDate -ne $old.CreationDate) {
      throw "端口占用进程已变化，请重新启动。"
    }
    Write-Host "正在停止旧版杜堡工具箱（PID $listenerPid）…" -ForegroundColor Cyan
    Stop-Process -Id $listenerPid -ErrorAction Stop
    for ($attempt = 0; $attempt -lt 40 -and @(Get-ToolboxListener).Count -gt 0; $attempt++) {
      Start-Sleep -Milliseconds 250
    }
    if (@(Get-ToolboxListener).Count -gt 0) { throw "旧进程停止后端口 $Port 仍被占用。" }
  }

  if (-not $adrPython) {
    $startupStage = '检查或安装 ADR PDF 依赖'
    Write-StartupLog $startupStage
    $adrPython = Initialize-AdrPython
  }
  Write-Host '包裹 ADR 的 PDF 环境已就绪。' -ForegroundColor Green
  $startupStage = '启动网站并验证服务'
  Write-StartupLog $startupStage
  $env:HOST = "127.0.0.1"
  $env:PORT = [string]$Port
  $env:COOKIE_SECURE = "0"
  $previousAdrPython = $env:ADR_PYTHON
  $env:ADR_PYTHON = $adrPython
  try {
    $process = Start-Process -FilePath $nodePath -ArgumentList ('"' + $serverPath + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
  }
  finally {
    Remove-Item Env:HOST -ErrorAction SilentlyContinue
    Remove-Item Env:PORT -ErrorAction SilentlyContinue
    Remove-Item Env:COOKIE_SECURE -ErrorAction SilentlyContinue
    $env:ADR_PYTHON = $previousAdrPython
  }

  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    if ($process.HasExited) { break }
    $new = Get-ToolboxInstance
    if ($new -and $new.app -eq $manifest.name -and $new.pid -eq $process.Id -and [version]$new.version -eq $targetVersion) {
      Set-Content -LiteralPath $pidPath -Value $process.Id -Encoding ascii
      Open-Toolbox
      return
    }
    Start-Sleep -Milliseconds 250
  }
  if (!$process.HasExited) { Stop-Process -InputObject $process -ErrorAction SilentlyContinue }
  throw "服务未能启动为 v$targetVersion，请检查端口和依赖。"
}
finally {
  if ($lockHeld) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
