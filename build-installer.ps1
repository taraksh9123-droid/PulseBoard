param(
  [string]$CompilerPath
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$installerScript = Join-Path $PSScriptRoot 'Pulseboard.iss'
$versionMatch = [regex]::Match((Get-Content -LiteralPath $installerScript -Raw), '(?m)^#define MyAppVersion "([^"]+)"\s*$')
if (-not $versionMatch.Success) {
  throw 'Could not read MyAppVersion from packaging\Pulseboard.iss.'
}
$appVersion = $versionMatch.Groups[1].Value

if (-not $CompilerPath) {
  $compilerCommand = Get-Command 'ISCC.exe' -ErrorAction SilentlyContinue
  if ($compilerCommand) {
    $CompilerPath = $compilerCommand.Source
  }
  else {
    $programFilesX86 = [Environment]::GetFolderPath('ProgramFilesX86')
    $programFiles = [Environment]::GetFolderPath('ProgramFiles')
    $candidates = @(
      (Join-Path $programFilesX86 'Inno Setup 6\ISCC.exe'),
      (Join-Path $programFiles 'Inno Setup 6\ISCC.exe')
    )
    $CompilerPath = $candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  }
}

if (-not $CompilerPath -or -not (Test-Path -LiteralPath $CompilerPath -PathType Leaf)) {
  throw 'Inno Setup 6 was not found. Install it from https://jrsoftware.org/isinfo.php or pass -CompilerPath with the path to ISCC.exe.'
}

$requiredFiles = @(
  'index.html',
  'styles.css',
  'app.js',
  'monitor.ps1',
  'Click to Open.bat',
  'Pulseboard.svg',
  'Pulseboard.ico',
  'LICENSE.txt'
)
foreach ($file in $requiredFiles) {
  $path = Join-Path $projectRoot $file
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Required installer input is missing: $path"
  }
}

$outputDirectory = Join-Path $projectRoot 'dist'
New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
& $CompilerPath $installerScript
if ($LASTEXITCODE -ne 0) {
  throw "Inno Setup failed with exit code $LASTEXITCODE."
}

$outputFile = Join-Path $outputDirectory "Pulseboard-Setup-$appVersion.exe"
if (-not (Test-Path -LiteralPath $outputFile -PathType Leaf)) {
  throw "Inno Setup completed without creating the expected installer: $outputFile"
}

Write-Host "Installer created: $outputFile"
