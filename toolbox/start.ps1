$ErrorActionPreference = "Stop"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 20 or newer is required."
}

$username = Read-Host -Prompt "DHL Basic Auth username"
$securePassword = Read-Host -Prompt "DHL Basic Auth password" -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)

try {
  $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  $environment = Read-Host -Prompt "DHL API environment: production or test (default production)"
  if ([string]::IsNullOrWhiteSpace($environment)) {
    $environment = "production"
  }
  if (($environment -ne "production") -and ($environment -ne "test")) {
    throw "Use production or test."
  }

  $env:DHL_USERNAME = $username
  $env:DHL_PASSWORD = $password
  $env:DHL_API_ENV = $environment
  node (Join-Path $PSScriptRoot "server.mjs")
}
finally {
  Remove-Item Env:DHL_USERNAME -ErrorAction SilentlyContinue
  Remove-Item Env:DHL_PASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:DHL_API_ENV -ErrorAction SilentlyContinue
  if ($passwordPointer -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
  }
  if ($securePassword) { $securePassword.Dispose() }
}
