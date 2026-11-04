[CmdletBinding()]
param([switch]$Build)
# Default: read-only plan. -Build compiles a local test package; no install/publication.
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
$version='0.2.3'
$nativeRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$readerRoot=Split-Path -Parent $nativeRoot
$workspace='C:\Users\aige\Documents\Codex\2026-11-03\task-2'
$toolRoot=Join-Path $workspace '.native-tools'
$cargoTarget=Join-Path $workspace 'release-build-0.2.2\cargo-target'
$delivery='E:\B项目\测试版\Transight-0.2.3'
$preparation=Join-Path $delivery 'build-evidence'
$configPath='E:\B项目\transight-app-backend\update-release-preparation\native-public-config.json'
$configHash='d14249eb23b29ffa36e151db0d505529c397109e0211e045259fe42c115f5f3a'
$origin='https://transight-app-api.transight-reader-bf889fbe.workers.dev'
$nodeExe='D:\nodejs\node.exe'
$rustBin=Join-Path $toolRoot 'rustup\toolchains\stable-x86_64-pc-windows-gnu\bin'
$cargoExe=Join-Path $rustBin 'cargo.exe'
$gccExe=Join-Path $toolRoot 'mingw64\bin\gcc.exe'
$cachedExe=Join-Path $cargoTarget 'x86_64-pc-windows-gnu\release\transight-native.exe'
$dllSource='E:\B项目\测试版\Transight-0.2.2\WebView2Loader.dll'
$dllHash='86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5'
$oldGuards=[ordered]@{
 'E:\B项目\测试版\Transight-0.2.2\transight-native.exe'='d504568c1799ca4639936ed8b1c015e219dc4a96643833e100972904bdf382d3'
 'E:\B项目\安装包\Transight-0.2.2-Windows\Transight_0.2.2_x64-setup.exe'='853f46d6a0ff9f90afe3236a6ae6f2a1b5351a73476cbf01eb70f58a8eb2ebb8'
}
$oldGuards[(Join-Path $cargoTarget 'x86_64-pc-windows-gnu\release\bundle\nsis\Transight_0.2.2_x64-setup.exe')]='853f46d6a0ff9f90afe3236a6ae6f2a1b5351a73476cbf01eb70f58a8eb2ebb8'
function Get-Sha256([string]$File){return (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()}
function Write-Json([string]$File,$Value){[IO.File]::WriteAllText($File,($Value|ConvertTo-Json -Depth 12)+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))}
function Assert-Directory([string]$Directory){
 $item=Get-Item -LiteralPath $Directory -Force
 if(!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw "Expected ordinary directory: $Directory"}
}
function Assert-OldDeliveries{
 foreach($item in $oldGuards.GetEnumerator()){if((Get-Sha256 $item.Key) -cne $item.Value){throw "Old 0.2.2 delivery changed: $($item.Key)"}}
}
function Get-SourceManifest{
 $trees=@("$nativeRoot\src","$nativeRoot\src-tauri\src","$nativeRoot\src-tauri\account-service\src","$nativeRoot\src-tauri\file-service\src","$nativeRoot\src-tauri\identity-core\src","$nativeRoot\src-tauri\update-service\src","$nativeRoot\src-tauri\update-installer\src","$nativeRoot\src-tauri\capabilities","$readerRoot\components","$readerRoot\lib","$readerRoot\hooks","$readerRoot\workers","$readerRoot\app")
 $files=[Collections.Generic.List[string]]::new()
 foreach($tree in $trees){if(Test-Path -LiteralPath $tree){foreach($item in (Get-ChildItem -LiteralPath $tree -Recurse -File)){if($item.Extension -in @('.ts','.tsx','.js','.mjs','.css','.rs','.toml','.json')){$files.Add($item.FullName)}}}}
 foreach($relative in @('package.json','package-lock.json','tsconfig.json','vite.config.ts','postcss.config.mjs','index.html','src-tauri\Cargo.toml','src-tauri\Cargo.lock','src-tauri\tauri.conf.json','src-tauri\build.rs')){$files.Add((Join-Path $nativeRoot $relative))}
 foreach($crate in @('account-service','file-service','identity-core','update-service','update-installer')){$files.Add((Join-Path $nativeRoot "src-tauri\$crate\Cargo.toml"))}
 foreach($file in ($files|Sort-Object -Unique)){[pscustomobject]@{path=[IO.Path]::GetRelativePath($readerRoot,$file);sha256=(Get-Sha256 $file)}}
}
function Invoke-Logged([string]$Executable,[string[]]$Arguments,[string]$Log){
 & $Executable @Arguments 2>&1 | Tee-Object -FilePath $Log | Where-Object {$_ -notmatch '^\s+Fresh '}
 if($LASTEXITCODE -ne 0){throw ('Command failed with exit {0}: {1}; log={2}' -f $LASTEXITCODE,$Executable,$Log)}
}
if($nativeRoot -ine 'E:\B项目\english-reader-demo\native-app'){throw 'Use the approved E source tree.'}
foreach($directory in @('E:\B项目','E:\B项目\测试版',$delivery,$preparation,$nativeRoot,$cargoTarget)){Assert-Directory $directory}
foreach($file in @($nodeExe,$cargoExe,$gccExe,$configPath,$dllSource,$cachedExe)){if(!(Test-Path -LiteralPath $file -PathType Leaf)){throw "Required existing file missing: $file"}}
if((Get-Sha256 $configPath) -cne $configHash){throw 'Public compile configuration changed; review first.'}
$config=Get-Content -LiteralPath $configPath -Raw|ConvertFrom-Json
if($config.TRANSIGHT_UPDATE_RELEASE_ORIGIN -cne $origin -or $config.TRANSIGHT_UPDATE_MANIFEST_URL -cne "$origin/api/updates/stable.json"){throw 'Unexpected public service origin.'}
if((Get-Sha256 $dllSource) -cne $dllHash){throw 'WebView2 loader hash mismatch.'}
Assert-OldDeliveries
$package=Get-Content -LiteralPath "$nativeRoot\package.json" -Raw|ConvertFrom-Json
$lock=Get-Content -LiteralPath "$nativeRoot\package-lock.json" -Raw|ConvertFrom-Json -AsHashtable
$tauri=Get-Content -LiteralPath "$nativeRoot\src-tauri\tauri.conf.json" -Raw|ConvertFrom-Json
$cargoText=Get-Content -LiteralPath "$nativeRoot\src-tauri\Cargo.toml" -Raw
$cargoLockText=Get-Content -LiteralPath "$nativeRoot\src-tauri\Cargo.lock" -Raw
$versionsReady=$package.version -ceq $version -and $lock.version -ceq $version -and $lock['packages']['']['version'] -ceq $version -and $tauri.version -ceq $version -and $cargoText -match '(?ms)\[package\]\s+name = "transight-native"\s+version = "0\.2\.3"' -and $cargoLockText -match '(?ms)\[\[package\]\]\s+name = "transight-native"\s+version = "0\.2\.3"'
$plan=[ordered]@{
 status='PREPARED_NOT_BUILT';version=$version;versionsReady=[bool]$versionsReady
 source=$nativeRoot;readerSource=$readerRoot;delivery=$delivery;cargoTarget=$cargoTarget
 publicConfiguration=$configPath;publicConfigurationSHA256=$configHash
 compilation='GNU release/custom-protocol/offline/locked/jobs1/LTO-off; pxfm opt2/codegen16'
 cacheMutation='Cargo outputs and cached root EXE are mutable; old cached EXE backed up before compilation'
 nativeCompileSource='Exact ASCII snapshot of src-tauri and freshly built dist under mutable Cargo cache'
 copiedTarget=$false;hardlinkedOutputs=$false;installed=$false;executed=$false;published=$false
}
if(!$Build){$plan|ConvertTo-Json -Depth 5;return}
if(!$versionsReady){throw 'All five application version files must be 0.2.3 before -Build.'}
foreach($name in @('transight-native.exe','WebView2Loader.dll','SHA256SUMS.txt','build-verification.json','使用说明.md')){if(Test-Path -LiteralPath (Join-Path $delivery $name)){throw "Existing 0.2.3 payload will not be overwritten: $name"}}
$attempt=Join-Path $preparation ('attempt-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Path $attempt|Out-Null
Write-Json (Join-Path $attempt 'plan.json') $plan
$sourceBefore=@(Get-SourceManifest)
Write-Json (Join-Path $attempt 'sources-before.json') $sourceBefore
Copy-Item -LiteralPath $cachedExe -Destination (Join-Path $attempt 'cached-executable-before-build.exe')
Write-Json (Join-Path $attempt 'cached-executable-before-build.json') @{path=$cachedExe;sha256=(Get-Sha256 $cachedExe);productVersion=(Get-Item -LiteralPath $cachedExe).VersionInfo.ProductVersion}
$environment=[ordered]@{
 CARGO_HOME="$toolRoot\cargo";RUSTUP_HOME="$toolRoot\rustup";RUSTUP_TOOLCHAIN='stable-x86_64-pc-windows-gnu'
 CARGO_TARGET_DIR=$cargoTarget;CARGO_NET_OFFLINE='true';CARGO_BUILD_JOBS='1';RUST_MIN_STACK='33554432'
 CARGO_PROFILE_RELEASE_LTO='false';CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=$gccExe;RUST_BACKTRACE='1'
 TRANSIGHT_ACCOUNT_ORIGIN=$origin;TRANSIGHT_UPDATE_MANIFEST_URL=$config.TRANSIGHT_UPDATE_MANIFEST_URL
 TRANSIGHT_UPDATE_RELEASE_ORIGIN=$config.TRANSIGHT_UPDATE_RELEASE_ORIGIN;TRANSIGHT_UPDATE_PUBLIC_KEY=$config.TRANSIGHT_UPDATE_PUBLIC_KEY
 TRANSIGHT_READER_ROOT=$readerRoot;CI='true';RUSTFLAGS='';CARGO_ENCODED_RUSTFLAGS=''
 PATH="$rustBin;$toolRoot\cargo\bin;$toolRoot\mingw64\bin;$env:PATH"
}
$savedEnvironment=@{}
foreach($name in $environment.Keys){$savedEnvironment[$name]=[Environment]::GetEnvironmentVariable($name,'Process');[Environment]::SetEnvironmentVariable($name,$environment[$name],'Process')}
Push-Location $nativeRoot
try{
 Invoke-Logged $nodeExe @("$nativeRoot\node_modules\typescript\bin\tsc",'--noEmit') (Join-Path $attempt 'typecheck.log')
 Invoke-Logged $nodeExe @("$nativeRoot\node_modules\vite\bin\vite.js",'build') (Join-Path $attempt 'frontend-build.log')
 $compileStage=Join-Path $cargoTarget ('source-0.2.3\'+(Split-Path -Leaf $attempt))
 if(Test-Path -LiteralPath $compileStage){throw 'ASCII compile snapshot already exists.'}
 $compileNative=Join-Path $compileStage 'native-app'
 $compileTauri=Join-Path $compileNative 'src-tauri'
 New-Item -ItemType Directory -Path $compileTauri|Out-Null
 foreach($name in @('Cargo.toml','Cargo.lock','build.rs','tauri.conf.json','src','account-service','file-service','identity-core','update-service','update-installer','icons','capabilities','permissions')){
  Copy-Item -LiteralPath (Join-Path "$nativeRoot\src-tauri" $name) -Destination (Join-Path $compileTauri $name) -Recurse
 }
 Copy-Item -LiteralPath "$nativeRoot\dist" -Destination (Join-Path $compileNative 'dist') -Recurse
 Copy-Item -LiteralPath "$nativeRoot\package.json" -Destination (Join-Path $compileNative 'package.json')
 $snapshotFiles=@(Get-ChildItem -LiteralPath $compileNative -File -Recurse|Sort-Object FullName|ForEach-Object {
  $relative=[IO.Path]::GetRelativePath($compileNative,$_.FullName)
  $sourceHash=Get-Sha256 (Join-Path $nativeRoot $relative)
  $copyHash=Get-Sha256 $_.FullName
  if($sourceHash -cne $copyHash){throw "Compile snapshot mismatch: $relative"}
  [pscustomobject]@{path=$relative;sha256=$copyHash}
 })
 Write-Json (Join-Path $attempt 'ascii-compile-snapshot.json') @{source=$nativeRoot;target=$compileNative;files=$snapshotFiles;allHashesMatch=$true}
 $compileLog=Join-Path $attempt 'native-release-build.log'
 Invoke-Logged $cargoExe @('--config','profile.release.package.pxfm.codegen-units=16','--config','profile.release.package.pxfm.opt-level=2','rustc','--manifest-path',"$compileTauri\Cargo.toml",'-p','transight-native','--bin','transight-native','--release','--target','x86_64-pc-windows-gnu','--features','tauri/custom-protocol','--offline','--locked','--verbose','--','-C','lto=off') $compileLog
 $sourceAfter=@(Get-SourceManifest)
 Write-Json (Join-Path $attempt 'sources-after.json') $sourceAfter
 if(($sourceBefore|ConvertTo-Json -Compress) -cne ($sourceAfter|ConvertTo-Json -Compress)){throw 'Source changed during compilation; do not deliver.'}
 if((Get-Item -LiteralPath $cachedExe).VersionInfo.ProductVersion -cne $version){throw 'Compiled EXE version mismatch.'}
 $html=Get-Content -LiteralPath "$nativeRoot\dist\index.html" -Raw
 $mainAsset=[regex]::Match($html,'assets/(index-[A-Za-z0-9_-]+\.js)').Groups[1].Value
 if(!$mainAsset){throw 'Fresh frontend main asset missing.'}
 $binaryText=[Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes($cachedExe))
 foreach($marker in @($origin,$config.TRANSIGHT_UPDATE_MANIFEST_URL,$config.TRANSIGHT_UPDATE_PUBLIC_KEY,$mainAsset,'__TAURI_BUNDLE_TYPE_VAR_UNK')){if(!$binaryText.Contains($marker)){throw 'EXE missing required production configuration/frontend marker.'}}
 $compilerLines=@(Get-Content -LiteralPath $compileLog|Where-Object {$_ -match 'Running .rustc --crate-name transight_native(?:_lib)? '})
 if(!$compilerLines.Count){throw 'Actual native compiler evidence missing.'}
 if(@($compilerLines|Where-Object {$_ -match '(?:^|\s)--cfg\s+dev(?:\s|$)'}).Count){throw 'Development cfg in production EXE.'}
 $binLine=@($compilerLines|Where-Object {$_ -match '--crate-name transight_native '})[-1]
 if(!$binLine -or !$binLine.Contains('-C lto=off')){throw 'Final binary LTO workaround missing.'}
 $tauriHash=[regex]::Match($binLine,'--extern tauri=\S*libtauri-([a-f0-9]+)\.rlib').Groups[1].Value
 if(!$tauriHash){throw 'Actual Tauri fingerprint missing.'}
 $fingerprint=Get-Content -LiteralPath (Join-Path $cargoTarget "x86_64-pc-windows-gnu\release\.fingerprint\tauri-$tauriHash\lib-tauri.json") -Raw|ConvertFrom-Json
 if($fingerprint.features -notmatch '"custom-protocol"'){throw 'Actual Tauri lacks custom-protocol.'}
 Assert-OldDeliveries
 Copy-Item -LiteralPath $cachedExe -Destination (Join-Path $delivery 'transight-native.exe')
 Copy-Item -LiteralPath $dllSource -Destination (Join-Path $delivery 'WebView2Loader.dll')
 $payload=@('transight-native.exe','WebView2Loader.dll')|ForEach-Object {$file=Join-Path $delivery $_;[pscustomobject]@{name=$_;bytes=(Get-Item -LiteralPath $file).Length;sha256=(Get-Sha256 $file)}}
 if($payload[0].sha256 -cne (Get-Sha256 $cachedExe) -or $payload[1].sha256 -cne $dllHash){throw 'Copied payload checksum mismatch.'}
 $result=[ordered]@{
  status='PASS_STATIC_BUILD_NOT_EXECUTED';version=$version;checkedAt=[DateTime]::UtcNow.ToString('o')
  source=$nativeRoot;readerSource=$readerRoot;nativeCompileSnapshot=$compileNative;attempt=$attempt;payload=$payload
  typecheck='PASS';frontendBuild='PASS';nativeBuild='PASS';sourceUnchangedDuringBuild=$true
  embeddedFrontendAsset=$mainAsset;publicConfigurationSHA256=$configHash;customProtocol=$true
  nativeCfgDev=$false;finalBinaryLto=$false;old022DeliveriesUnchanged=$true
  guiActions=0;installed=$false;executed=$false;published=$false;dataIsolation=$false
 }
 Write-Json (Join-Path $delivery 'build-verification.json') $result
 $notes=[string]::Join([Environment]::NewLine,@(
  '# Transight 0.2.3 测试包','',
  '1. 先正常关闭旧版 0.2.2，再打开本目录的 transight-native.exe；WebView2Loader.dll 保持在同一目录。',
  '2. 登录后选择原来的资料文件夹，不需要重新导入书籍。',
  '3. 此版修复临时断网时被误判为退出登录的问题；AI 请求失败后可重新连接并重试。',
  '4. 账号会话当前仅保存在 App 进程内，关闭 App 后再次打开仍需重新登录。',
  '5. 本轮已通过隔离 UI 和合成服务回归，没有使用用户账号发起付费 AI 请求。',
  '6. 本轮未改变线上服务，也未发布自动更新。','',
  '此测试包与安装版共用本机资料设置，不是隔离便携版。构建脚本没有自动运行应用或安装软件。',
  '构建和静态核验见 build-verification.json；实际运行中的问题仍需结合具体提示复核。',''
 ))
 [IO.File]::WriteAllText((Join-Path $delivery '使用说明.md'),$notes,[Text.UTF8Encoding]::new($false))
 $sums=@('transight-native.exe','WebView2Loader.dll','build-verification.json','使用说明.md')|ForEach-Object {(Get-Sha256 (Join-Path $delivery $_))+'  '+$_}
 [IO.File]::WriteAllText((Join-Path $delivery 'SHA256SUMS.txt'),($sums -join [Environment]::NewLine)+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))
 $result|ConvertTo-Json -Depth 8
}catch{
 Write-Json (Join-Path $attempt 'failure.json') @{status='FAILED_NOT_READY';message=$_.Exception.Message;version=$version;executed=$false;installed=$false;published=$false}
 throw
}finally{
 Pop-Location
 foreach($name in $savedEnvironment.Keys){[Environment]::SetEnvironmentVariable($name,$savedEnvironment[$name],'Process')}
 Assert-OldDeliveries
}
