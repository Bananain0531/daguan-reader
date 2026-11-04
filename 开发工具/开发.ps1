[CmdletBinding()]
param([ValidateSet('Prepare','Check','Build','Dev','NativeDev')][string]$Task='Dev')
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
$editionRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$readerRoot=Join-Path $editionRoot '源码'
$nativeRoot=Join-Path $readerRoot 'native-app'
$editionConfig=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'profile.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$nodeExe=$env:TRANSIGHT_NODE_EXE
if(!$nodeExe){if(Test-Path -LiteralPath 'D:\nodejs\node.exe'){$nodeExe='D:\nodejs\node.exe'}else{$nodeExe=(Get-Command node -ErrorAction Stop).Source}}
& $nodeExe -e "if(Number(process.versions.node.split('.')[0])<22)process.exit(2)"
if($LASTEXITCODE -ne 0){throw 'Node.js 24 is recommended; Node.js 22.13+ is required.'}
$env:PATH=(Split-Path -Parent $nodeExe)+';'+$env:PATH
function Invoke-Node([string[]]$Arguments){
 & $nodeExe @Arguments
 if($LASTEXITCODE -ne 0){throw "Node command failed with exit code $LASTEXITCODE"}
}
function Restore-Dependencies([string]$Kind,[string]$Target){
 $metadata=Get-Content -LiteralPath (Join-Path $editionRoot "依赖缓存/$Kind-dependencies.json") -Raw -Encoding UTF8 | ConvertFrom-Json
 $lockHash=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $Target 'package-lock.json')).Hash.ToLowerInvariant()
 if($lockHash -cne $metadata.sourceLockSha256){
  if(Test-Path -LiteralPath (Join-Path $Target 'node_modules/typescript/bin/tsc')){Write-Warning "Lockfile changed: verify dependencies with npm ci in $Target";return}
  throw "Lockfile differs from the offline cache. Run npm ci --include=dev --include=optional in $Target"
 }
 if(Test-Path -LiteralPath (Join-Path $Target 'node_modules/typescript/bin/tsc')){return}
 $zip=Join-Path $editionRoot ('依赖缓存/'+$metadata.archive)
 if(!(Test-Path -LiteralPath $zip)){throw 'Offline cache is missing. Run npm ci in the source directory.'}
 if((Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant() -cne $metadata.sha256){throw 'Offline dependency archive hash mismatch.'}
 if(Test-Path -LiteralPath (Join-Path $Target 'node_modules')){throw "Partial node_modules already exists. Inspect it before restoring $Target"}
 Write-Output "Restoring verified $Kind dependencies..."
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 [IO.Compression.ZipFile]::ExtractToDirectory($zip,$Target)
}
Restore-Dependencies 'reader' $readerRoot
if($editionConfig.edition -ne 'web'){Restore-Dependencies 'native' $nativeRoot}
if($Task -eq 'Prepare'){Write-Output "Dependencies ready: $editionRoot";exit 0}
Push-Location $readerRoot
try{
 if($Task -eq 'Check'){
  Invoke-Node @('node_modules/typescript/bin/tsc','--noEmit')
  if($editionConfig.edition -ne 'web'){
   Push-Location $nativeRoot
   try{Invoke-Node @('node_modules/typescript/bin/tsc','--noEmit')}finally{Pop-Location}
  }
 }elseif($Task -eq 'Build'){
  if($editionConfig.edition -eq 'web'){Invoke-Node @('scripts/build-reader.mjs')}
  else{Push-Location $nativeRoot;try{Invoke-Node @('node_modules/vite/bin/vite.js','build')}finally{Pop-Location}}
 }elseif($Task -eq 'Dev'){
  if($editionConfig.edition -eq 'web'){
   if(!(Test-Path -LiteralPath '.dev.vars')){
    $seedBytes=New-Object byte[] 48
    $generator=[Security.Cryptography.RandomNumberGenerator]::Create();$generator.GetBytes($seedBytes);$generator.Dispose()
    $secret=[Convert]::ToBase64String($seedBytes)
    $variables="AUTH_MODE=transight`nAUTH_ORIGIN=http://127.0.0.1:$($editionConfig.port)`nAUTH_SECRET=$secret`nBILLING_ENABLED=false`n"
    [IO.File]::WriteAllText((Join-Path $readerRoot '.dev.vars'),$variables,[Text.UTF8Encoding]::new($false))
   }
   Invoke-Node @('scripts/run-framework.mjs','dev','--host','127.0.0.1','--port',"$($editionConfig.port)")
  }else{
   Push-Location $nativeRoot
   try{Invoke-Node @('node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',"$($editionConfig.port)",'--strictPort')}finally{Pop-Location}
  }
 }elseif($Task -eq 'NativeDev'){
  if($editionConfig.edition -eq 'web'){throw 'This edition does not contain the native shell.'}
  $oldTools='C:\Users\aige\Documents\Codex\2026-11-03\task-2\.native-tools'
  if(!(Get-Command cargo -ErrorAction SilentlyContinue)){
   $rustBin=Join-Path $oldTools 'rustup/toolchains/stable-x86_64-pc-windows-gnu/bin'
   if(!(Test-Path -LiteralPath (Join-Path $rustBin 'cargo.exe'))){throw 'Install Rust and the platform Tauri build prerequisites first.'}
   $env:CARGO_HOME=Join-Path $oldTools 'cargo';$env:RUSTUP_HOME=Join-Path $oldTools 'rustup';$env:RUSTUP_TOOLCHAIN='stable-x86_64-pc-windows-gnu'
   $env:PATH=$rustBin+';'+(Join-Path $oldTools 'cargo/bin')+';'+(Join-Path $oldTools 'mingw64/bin')+';'+$env:PATH
  }
  $env:CARGO_TARGET_DIR=Join-Path $editionRoot '.build-cache/cargo'
  $env:TRANSIGHT_READER_ROOT=$readerRoot
  foreach($name in @('TRANSIGHT_ACCOUNT_ORIGIN','TRANSIGHT_UPDATE_MANIFEST_URL','TRANSIGHT_UPDATE_RELEASE_ORIGIN','TRANSIGHT_UPDATE_PUBLIC_KEY')){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
  if($editionConfig.edition -eq 'app'){
   $public=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'native-public-config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
   $env:TRANSIGHT_ACCOUNT_ORIGIN=$public.TRANSIGHT_UPDATE_RELEASE_ORIGIN
   # Development app deliberately does not enable the production updater.
  }
  Push-Location $nativeRoot
  try{Invoke-Node @('node_modules/@tauri-apps/cli/tauri.js','dev','--config',(Join-Path $PSScriptRoot 'native-dev.config.json'))}finally{Pop-Location}
 }
 Write-Output "Completed $Task in $editionRoot"
}finally{Pop-Location}