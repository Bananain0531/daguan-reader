[CmdletBinding()]
param([ValidateSet('Prepare','Check','Build','Dev','NativeDev','Installer')][string]$Task='Dev',[string]$ToolRoot=$env:TRANSIGHT_NATIVE_TOOLS,[switch]$Offline)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$reader=Join-Path $root '源码'
$native=Join-Path $reader 'native-app'
$nodeExe=$env:TRANSIGHT_NODE_EXE
if(!$nodeExe){$nodeExe=(Get-Command node -ErrorAction Stop).Source}
$env:Path=(Split-Path -Parent $nodeExe)+';'+$env:Path
function Run-Node([string[]]$Arguments){
  & $nodeExe @Arguments
  if($LASTEXITCODE -ne 0){throw "Node command failed ($LASTEXITCODE)"}
}
function Prepare-Dependencies([string]$Target,[string]$Kind){
  if(Test-Path -LiteralPath (Join-Path $Target 'node_modules/typescript/bin/tsc')){return}
  $index=Join-Path $root "依赖缓存/$Kind-dependencies.json"
  if(Test-Path -LiteralPath $index){
    $meta=Get-Content -LiteralPath $index -Raw | ConvertFrom-Json
    $zip=Join-Path $root ('依赖缓存/'+$meta.archive)
    $lockHash=(Get-FileHash -LiteralPath (Join-Path $Target 'package-lock.json')).Hash
    if((Test-Path -LiteralPath $zip) -and $lockHash -eq $meta.sourceLockSha256){
      if((Get-FileHash -LiteralPath $zip).Hash -ne $meta.sha256){throw '离线依赖归档校验失败。'}
      if(Test-Path -LiteralPath (Join-Path $Target 'node_modules')){throw "请先检查不完整的依赖目录：$Target"}
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      [IO.Compression.ZipFile]::ExtractToDirectory($zip,$Target)
      return
    }
  }
  throw "请在 $Target 运行 npm ci --include=dev --include=optional。"
}
Prepare-Dependencies $reader 'reader'
Prepare-Dependencies $native 'native'
if($Task -eq 'Prepare'){return}
if($Task -in 'NativeDev','Installer'){
  if($ToolRoot){
    $rustBin=Join-Path $ToolRoot 'rustup/toolchains/stable-x86_64-pc-windows-gnu/bin'
    $env:CARGO_HOME=Join-Path $ToolRoot 'cargo'
    $env:RUSTUP_HOME=Join-Path $ToolRoot 'rustup'
    $env:RUSTUP_TOOLCHAIN='stable-x86_64-pc-windows-gnu'
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=Join-Path $ToolRoot 'mingw64/bin/gcc.exe'
    $env:Path=$rustBin+';'+(Join-Path $ToolRoot 'cargo/bin')+';'+(Join-Path $ToolRoot 'mingw64/bin')+';'+$env:Path
  }
  if(!(Get-Command cargo -ErrorAction SilentlyContinue)){throw '请安装 Rust 和 Windows 的 Tauri 构建工具。'}
  if(!$env:CARGO_TARGET_DIR){$env:CARGO_TARGET_DIR=Join-Path $env:TEMP 'transight-open-cargo'}
  if($Offline){$env:CARGO_NET_OFFLINE='true'}
  if(!$env:CARGO_BUILD_JOBS){$env:CARGO_BUILD_JOBS='1'}
  if(!$env:RUST_MIN_STACK){$env:RUST_MIN_STACK='67108864'}
}
Push-Location -LiteralPath $native
try{
  switch($Task){
    'Check' {Run-Node @('--stack-size=2048','node_modules/typescript/bin/tsc','--noEmit')}
    'Build' {Run-Node @('node_modules/vite/bin/vite.js','build')}
    'Dev' {Run-Node @('node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','1420','--strictPort')}
    'NativeDev' {Run-Node @('node_modules/@tauri-apps/cli/tauri.js','dev','--config',(Join-Path $PSScriptRoot 'native-dev.config.json'))}
    'Installer' {
      $hostTriple=((rustc -vV | Select-String '^host:').Line -replace '^host:\s*','')
      if($hostTriple -notmatch '^x86_64-pc-windows-(msvc|gnu)$'){throw '本安装包只支持 Windows x64。'}
      Run-Node @('node_modules/vite/bin/vite.js','build')
      cargo build --manifest-path src-tauri/Cargo.toml --release --locked --bin transight-native --features tauri/custom-protocol
      if($LASTEXITCODE -ne 0){throw "Rust build failed ($LASTEXITCODE)"}
      $release=Join-Path $env:CARGO_TARGET_DIR 'release'
      $loader=Get-ChildItem -LiteralPath (Join-Path $release 'build') -Directory -Filter 'webview2-com-sys-*' | ForEach-Object {
        $candidate=Join-Path $_.FullName 'out/x64/WebView2Loader.dll'
        if(Test-Path -LiteralPath $candidate){Get-Item -LiteralPath $candidate}
      } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
      if(!$loader){throw 'WebView2 Loader 不在 Rust 构建产物中。'}
      $bundleConfig=Join-Path $env:CARGO_TARGET_DIR 'transight-open-nsis.json'
      Copy-Item -LiteralPath $loader.FullName -Destination (Join-Path $native 'src-tauri/WebView2Loader.dll') -Force
      $resourceMap=@{'WebView2Loader.dll'='WebView2Loader.dll';'../../LICENSE'='LICENSE.txt';'../../THIRD_PARTY_NOTICES.md'='THIRD_PARTY_NOTICES.md'}
      $installerIcon=Join-Path $native 'src-tauri/icons/icon.ico'
      @{bundle=@{resources=$resourceMap;windows=@{nsis=@{installerIcon=$installerIcon;uninstallerIcon=$installerIcon}}}} |
        ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $bundleConfig -Encoding utf8
      Run-Node @('node_modules/@tauri-apps/cli/tauri.js','bundle','--bundles','nsis','--config',$bundleConfig,'--ci')
      $installer=Get-ChildItem -LiteralPath (Join-Path $release 'bundle/nsis') -File -Filter '*.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
      if(!$installer){throw '未找到 NSIS 安装包。'}
      & (Join-Path $PSScriptRoot 'Windows安装包兼容.ps1') -RenderedScript (Join-Path $release 'nsis/x64/installer.nsi') -InstallerPath $installer.FullName
      $output=Join-Path $root '安装包/exe'
      New-Item -ItemType Directory -Path $output -Force | Out-Null
      Copy-Item -LiteralPath $installer.FullName -Destination $output
      Get-FileHash -LiteralPath (Join-Path $output $installer.Name)
    }
  }
}finally{Pop-Location}
