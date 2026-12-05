# Opens the Providence desktop app. Rebuilds it first only if the code changed since the last build.
# Run via "Start Providence.bat".
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
$exe = Join-Path $root 'src-tauri\target\release\providence.exe'

function Fail($msg) {
  Write-Host ""
  Write-Host $msg -ForegroundColor Red
  Read-Host 'Press Enter to close'
  exit 1
}

# Already open? Just bring the user to it instead of starting a second copy.
if (Get-Process -Name 'providence' -ErrorAction SilentlyContinue) {
  Write-Host 'Providence is already running.'
  Start-Sleep -Seconds 2
  exit 0
}

# Newest source file vs. the built app: rebuild only when something changed.
$sources = @('src', 'src-tauri\src', 'src-tauri\capabilities', 'src-tauri\icons', 'public') |
  ForEach-Object { Get-ChildItem -Path (Join-Path $root $_) -Recurse -File -ErrorAction SilentlyContinue }
$sources += @('package.json', 'index.html', 'vite.config.ts', 'src-tauri\Cargo.toml', 'src-tauri\tauri.conf.json', 'src-tauri\build.rs') |
  ForEach-Object { Get-Item (Join-Path $root $_) -ErrorAction SilentlyContinue }
$newest = ($sources | Measure-Object -Property LastWriteTime -Maximum).Maximum
$needsBuild = -not (Test-Path $exe) -or ((Get-Item $exe).LastWriteTime -lt $newest)

if ($needsBuild) {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js is not installed. Get it from https://nodejs.org' }
  if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) { Fail 'Rust is not installed. Run: winget install Rustlang.Rustup' }
  if (-not (Test-Path (Join-Path $root 'node_modules'))) {
    Write-Host 'Installing packages (first run only)...' -ForegroundColor Cyan
    npm install
    if ($LASTEXITCODE) { Fail 'npm install failed.' }
  }
  Write-Host 'Building Providence (only after changes; the first build takes several minutes)...' -ForegroundColor Cyan
  npx tauri build --no-bundle
  if ($LASTEXITCODE -or -not (Test-Path $exe)) { Fail 'The build failed. Scroll up for the error.' }
}

Start-Process -FilePath $exe
