[CmdletBinding()]
param([switch]$Build,[switch]$ReplaceVerified)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$false
$nativeRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$readerRoot=Split-Path -Parent $nativeRoot
$delivery='E:\B项目\测试版\Transight-0.2.7'
$toolWorkspace='C:\Users\aige\Documents\Codex\2026-11-03\task-2'
$toolRoot=Join-Path $toolWorkspace '.native-tools'
$cargoTarget=Join-Path $toolWorkspace 'release-build-0.2.2\cargo-target'
$rustBin=Join-Path $toolRoot 'rustup\toolchains\stable-x86_64-pc-windows-gnu\bin'
$cargoExe=Join-Path $rustBin 'cargo.exe'
$gccExe=Join-Path $toolRoot 'mingw64\bin\gcc.exe'
$nodeExe='D:\nodejs\node.exe'
$oldPackage='E:\B项目\测试版\Transight-0.2.6'
$configPath='E:\B项目\transight-app-backend\update-release-preparation\native-public-config.json'
$configHash='d14249eb23b29ffa36e151db0d505529c397109e0211e045259fe42c115f5f3a'
function Hash([string]$File){return (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()}
function Json([string]$File,$Value){[IO.File]::WriteAllText($File,($Value|ConvertTo-Json -Depth 12)+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))}
function Logged([string]$Executable,[string[]]$Arguments,[string]$Log){
 & $Executable @Arguments 2>&1 | Tee-Object -FilePath $Log | Where-Object {$_ -notmatch '^\s+Fresh '}
 if($LASTEXITCODE -ne 0){throw "Build command failed ($LASTEXITCODE). Log $Log"}
}
if($nativeRoot -ine 'E:\B项目\english-reader-demo\native-app'){throw 'Unexpected source directory.'}
if((Hash $configPath) -cne $configHash){throw 'Compile-time public configuration changed.'}
$config=Get-Content -LiteralPath $configPath -Raw|ConvertFrom-Json
$origin='https://transight-app-api.transight-reader-bf889fbe.workers.dev'
if($config.TRANSIGHT_UPDATE_RELEASE_ORIGIN -cne $origin){throw 'Unexpected release origin.'}
$oldHash=Hash (Join-Path $oldPackage 'transight-native.exe')
if($oldHash -cne 'cf4612264d127bc83277613b5baf66c24c4b2d5d08e6b5fe651ef1351c7afac1'){throw 'Previous delivery hash changed.'}
if(!$Build){Json ([IO.Path]::Combine($readerRoot,'tmp','skin-native-build-plan.json')) @{source=$nativeRoot;delivery=$delivery;version='0.2.7';published=$false};return}
$previousDelivery=Join-Path $delivery 'transight-native.exe'
$previousExists=Test-Path -LiteralPath $previousDelivery
if($previousExists){
 if(!$ReplaceVerified){throw 'Delivery already exists.'}
 $verification=Get-Content -LiteralPath (Join-Path $delivery 'build-verification.json') -Raw|ConvertFrom-Json
 $expected=($verification.payload|Where-Object {$_.name -eq 'transight-native.exe'}).sha256
 if(!$expected -or (Hash $previousDelivery) -cne $expected){throw 'Existing test executable does not match its build evidence.'}
}
$attempt=Join-Path $delivery ('build-evidence\attempt-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Path $attempt -Force|Out-Null
if($previousExists){
 foreach($file in @('transight-native.exe','build-verification.json','SHA256SUMS.txt')){
  Copy-Item -LiteralPath (Join-Path $delivery $file) -Destination (Join-Path $attempt ('previous-'+$file))
 }
}
$environment=[ordered]@{
 CARGO_HOME="$toolRoot\cargo";RUSTUP_HOME="$toolRoot\rustup";RUSTUP_TOOLCHAIN='stable-x86_64-pc-windows-gnu'
 CARGO_TARGET_DIR=$cargoTarget;CARGO_NET_OFFLINE='true';CARGO_BUILD_JOBS='1';RUST_MIN_STACK='33554432'
 CARGO_PROFILE_RELEASE_LTO='false';CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=$gccExe
 TRANSIGHT_ACCOUNT_ORIGIN=$origin;TRANSIGHT_UPDATE_MANIFEST_URL=$config.TRANSIGHT_UPDATE_MANIFEST_URL
 TRANSIGHT_UPDATE_RELEASE_ORIGIN=$config.TRANSIGHT_UPDATE_RELEASE_ORIGIN;TRANSIGHT_UPDATE_PUBLIC_KEY=$config.TRANSIGHT_UPDATE_PUBLIC_KEY
 TRANSIGHT_READER_ROOT=$readerRoot;CI='true';RUSTFLAGS='';CARGO_ENCODED_RUSTFLAGS=''
 PATH="$rustBin;$toolRoot\cargo\bin;$toolRoot\mingw64\bin;$env:PATH"
}
$saved=@{}
foreach($name in $environment.Keys){$saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process');[Environment]::SetEnvironmentVariable($name,$environment[$name],'Process')}
Push-Location $nativeRoot
try{
 Logged $nodeExe @("$nativeRoot\node_modules\typescript\bin\tsc",'--noEmit') (Join-Path $attempt 'typecheck.log')
 Logged $nodeExe @("$nativeRoot\node_modules\vite\bin\vite.js",'build') (Join-Path $attempt 'frontend-build.log')
 $compileNative=Join-Path $cargoTarget ('source-0.2.7\'+(Split-Path -Leaf $attempt)+'\native-app')
 $compileTauri=Join-Path $compileNative 'src-tauri'
 New-Item -ItemType Directory -Path $compileTauri|Out-Null
 foreach($name in @('Cargo.toml','Cargo.lock','build.rs','tauri.conf.json','src','account-service','file-service','identity-core','update-service','update-installer','icons','capabilities','permissions')){
  Copy-Item -LiteralPath (Join-Path "$nativeRoot\src-tauri" $name) -Destination (Join-Path $compileTauri $name) -Recurse
 }
 Copy-Item -LiteralPath "$nativeRoot\dist" -Destination (Join-Path $compileNative 'dist') -Recurse
 Copy-Item -LiteralPath "$nativeRoot\package.json" -Destination (Join-Path $compileNative 'package.json')
 $snapshot=@(Get-ChildItem -LiteralPath $compileNative -File -Recurse|Sort-Object FullName|ForEach-Object {
  $relative=[IO.Path]::GetRelativePath($compileNative,$_.FullName)
  $sourceHash=Hash (Join-Path $nativeRoot $relative)
  if($sourceHash -cne (Hash $_.FullName)){throw "Snapshot mismatch $relative"}
  [pscustomobject]@{path=$relative;sha256=$sourceHash}
 })
 Json (Join-Path $attempt 'compile-snapshot.json') @{target=$compileNative;files=$snapshot}
 # The existing local GNU compiler crashes optimizing the Tauri host crate.
 # Keep its workaround local to this command, with dependency optimizations intact.
 Logged $cargoExe @('--config','profile.release.package.pxfm.codegen-units=16','--config','profile.release.package.pxfm.opt-level=2','--config','profile.release.package.transight-native.codegen-units=32','--config','profile.release.package.transight-native.opt-level=0','rustc','--manifest-path',"$compileTauri\Cargo.toml",'-p','transight-native','--bin','transight-native','--release','--target','x86_64-pc-windows-gnu','--features','tauri/custom-protocol','--offline','--locked','--verbose','--','-C','lto=off') (Join-Path $attempt 'native-release-build.log')
 foreach($file in $snapshot){if((Hash (Join-Path $nativeRoot $file.path)) -cne $file.sha256){throw "Source changed during compilation $($file.path)"}}
 $built=Join-Path $cargoTarget 'x86_64-pc-windows-gnu\release\transight-native.exe'
 if((Get-Item -LiteralPath $built).VersionInfo.ProductVersion -cne '0.2.7'){throw 'EXE version mismatch.'}
 $mainAsset=[regex]::Match((Get-Content -LiteralPath "$nativeRoot\dist\index.html" -Raw),'assets/(index-[A-Za-z0-9_-]+\.js)').Groups[1].Value
 $binary=[Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes($built))
 foreach($marker in @($origin,$mainAsset,'qinglv-mountains','__TAURI_BUNDLE_TYPE_VAR_UNK')){if(!$marker -or !$binary.Contains($marker)){throw 'Compiled payload marker missing.'}}
 $nativeLog=Get-Content -LiteralPath (Join-Path $attempt 'native-release-build.log') -Raw
 if($nativeLog -notmatch 'Compiling transight-account-service v0\.1\.1'){throw 'The repaired native account service was not freshly compiled.'}
 $accountLinks=@([regex]::Matches($nativeLog,'--extern transight_account_service=([^\r\n]+?\.rlib)')|ForEach-Object {$_.Groups[1].Value}|Select-Object -Unique)
 if($accountLinks.Count -ne 1 -or !(Test-Path -LiteralPath $accountLinks[0])){throw 'Could not identify the linked account-service artifact.'}
 $accountRlibHash=Hash $accountLinks[0]
 Copy-Item -LiteralPath $built -Destination (Join-Path $delivery 'transight-native.exe')
 Copy-Item -LiteralPath (Join-Path $oldPackage 'WebView2Loader.dll') -Destination (Join-Path $delivery 'WebView2Loader.dll')
 $payload=@('transight-native.exe','WebView2Loader.dll')|ForEach-Object {$file=Join-Path $delivery $_;[pscustomobject]@{name=$_;bytes=(Get-Item -LiteralPath $file).Length;sha256=(Hash $file)}}
 Json (Join-Path $delivery 'build-verification.json') @{status='PASS_STATIC_BUILD';version='0.2.7';source=$nativeRoot;attempt=$attempt;payload=$payload;embeddedFrontend=$mainAsset;accountServiceVersion='0.1.1';accountRlibSha256=$accountRlibHash;published=$false;guiExecuted=$false;compilerWorkaround='Tauri host opt-level=0/codegen-units=32, dependency release optimizations retained'}
 [IO.File]::WriteAllText((Join-Path $delivery 'SHA256SUMS.txt'),(($payload|ForEach-Object {$_.sha256+'  '+$_.name}) -join [Environment]::NewLine),[Text.UTF8Encoding]::new($false))
 Write-Output "READY $delivery"
}finally{
 Pop-Location
 foreach($name in $saved.Keys){[Environment]::SetEnvironmentVariable($name,$saved[$name],'Process')}
 if((Hash (Join-Path $oldPackage 'transight-native.exe')) -cne $oldHash){throw 'Previous delivery changed.'}
}
