[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$native = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$test = 'E:\B项目\测试版\Transight-0.2.7'
$delivery = 'E:\B项目\安装包\Transight-0.2.7-Windows'
$release = 'E:\B项目\transight-app-backend\release-preparation-0.2.7'
$publicConfig = 'E:\B项目\transight-app-backend\update-release-preparation\native-public-config.json'
$toolWorkspace = 'C:\Users\aige\Documents\Codex\2026-11-03\task-2'
$privateKey = Join-Path $toolWorkspace '.release-signing/ed25519-private.pem'
$toolRoot = Join-Path $toolWorkspace '.native-tools'
$sevenZip = Join-Path $toolWorkspace 'release-build-0.1.1/package-tools/7zip-portable/7z.exe'
$node = 'D:\nodejs\node.exe'
$target = 'x86_64-pc-windows-gnu'
$tempRoot = Join-Path $env:TEMP ('transight-nsis-027-' + [Guid]::NewGuid().ToString('N'))
$snapshot = Join-Path $tempRoot 'native-app'
$cargoTarget = Join-Path $tempRoot 'cargo-target'
$releaseBinary = Join-Path $cargoTarget "$target/release"
$installerName = 'Transight_0.2.7_x64-setup.exe'

function Hash([string]$file) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
}

function Invoke-Logged([string]$program, [string[]]$arguments, [string]$log) {
    & $program @arguments *> $log
    if ($LASTEXITCODE -ne 0) {
        Get-Content -LiteralPath $log -Tail 35
        throw "Command failed ($LASTEXITCODE). Log: $log"
    }
}

if ((Test-Path -LiteralPath $delivery) -or (Test-Path -LiteralPath $release)) {
    throw 'This release version already has a staged directory.'
}
$build = Get-Content -Raw -LiteralPath (Join-Path $test 'build-verification.json') | ConvertFrom-Json
if ($build.version -ne '0.2.7' -or $build.accountRlibSha256 -notmatch '^[a-f0-9]{64}$' -or $build.accountServiceVersion -ne '0.1.1') {
    throw 'Expected verified 0.2.7 account-service build.'
}
foreach ($file in $build.payload) {
    if ((Hash (Join-Path $test $file.name)) -cne $file.sha256) {
        throw "Build payload changed: $($file.name)"
    }
}

New-Item -ItemType Directory -Path (Join-Path $snapshot 'src-tauri'), $releaseBinary | Out-Null
foreach ($entry in @('Cargo.toml','Cargo.lock','build.rs','tauri.conf.json','src','account-service','file-service','identity-core','update-service','update-installer','icons','capabilities','permissions')) {
    Copy-Item -LiteralPath (Join-Path $native "src-tauri/$entry") -Destination (Join-Path $snapshot "src-tauri/$entry") -Recurse
}
Copy-Item -LiteralPath (Join-Path $native 'dist') -Destination (Join-Path $snapshot 'dist') -Recurse
Copy-Item -LiteralPath (Join-Path $native 'package.json') -Destination (Join-Path $snapshot 'package.json')
Copy-Item -LiteralPath (Join-Path $test 'WebView2Loader.dll') -Destination (Join-Path $snapshot 'src-tauri/WebView2Loader.dll')
Copy-Item -LiteralPath (Join-Path $test 'transight-native.exe') -Destination (Join-Path $releaseBinary 'transight-native.exe')
$overlay = Join-Path $tempRoot 'windows-runtime-bundle.json'
Set-Content -LiteralPath $overlay -Encoding utf8NoBOM -Value '{"bundle":{"resources":{"WebView2Loader.dll":"WebView2Loader.dll"}}}'

$environment = @{
    PATH = "$toolRoot\rustup\toolchains\stable-$target\bin;$toolRoot\cargo\bin;$toolRoot\mingw64\bin;$env:PATH"
    CARGO_HOME = "$toolRoot\cargo"
    RUSTUP_HOME = "$toolRoot\rustup"
    RUSTUP_TOOLCHAIN = "stable-$target"
    CARGO_TARGET_DIR = $cargoTarget
    CARGO_NET_OFFLINE = 'true'
    CI = 'true'
}
$saved = @{}
foreach ($name in $environment.Keys) {
    $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $environment[$name], 'Process')
}
Push-Location $snapshot
try {
    $bundleLog = Join-Path $tempRoot 'nsis-build.log'
    Invoke-Logged $node @((Join-Path $native 'node_modules/@tauri-apps/cli/tauri.js'), 'bundle','--bundles','nsis','--target',$target,'--config',$overlay,'--ci') $bundleLog
    $installer = Join-Path $releaseBinary "bundle/nsis/$installerName"
    $extractLog = Join-Path $tempRoot 'nsis-extract.log'
    $extract = Join-Path $tempRoot 'extracted'
    Invoke-Logged $sevenZip @('x','-y',"-o$extract",$installer) $extractLog
    $app = Join-Path $extract 'transight-native.exe'
    $loader = Join-Path $extract 'WebView2Loader.dll'
    if (!(Test-Path -LiteralPath (Join-Path $extract 'uninstall.exe')) -or (Hash $loader) -ne (Hash (Join-Path $test 'WebView2Loader.dll'))) {
        throw 'NSIS runtime or uninstaller is missing or differs.'
    }
    $before = [Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes((Join-Path $test 'transight-native.exe')))
    $after = [Text.Encoding]::Latin1.GetString([IO.File]::ReadAllBytes($app))
    if ($before.Replace('__TAURI_BUNDLE_TYPE_VAR_UNK','__TAURI_BUNDLE_TYPE_VAR_NSS') -cne $after -or
        !$after.Contains('qinglv-mountains') -or
        (Get-Item -LiteralPath $app).VersionInfo.ProductVersion -cne '0.2.7') {
        throw 'Extracted NSIS executable differs from the verified native 0.2.7 build.'
    }
    New-Item -ItemType Directory -Path $delivery | Out-Null
    $output = Join-Path $delivery $installerName
    Copy-Item -LiteralPath $installer -Destination $output
    Copy-Item -LiteralPath $bundleLog,$extractLog,$overlay -Destination $delivery
    $hash = Hash $output
    Set-Content -LiteralPath (Join-Path $delivery 'SHA256SUMS.txt') -Encoding ascii -Value "$hash  $installerName"
    @{
        status='PASS_NSIS_STATIC';version='0.2.7';filename=$installerName;sizeBytes=(Get-Item -LiteralPath $output).Length
        sha256=$hash;sourceTestSha256=(Hash (Join-Path $test 'transight-native.exe'));extractedExeSha256=(Hash $app)
        extractedLoaderSha256=(Hash $loader);exactPayloadExceptTauriNsisMarker=$true
        accountServiceVersion='0.1.1';accountRlibSha256=$build.accountRlibSha256
        windowsAuthenticode=(Get-AuthenticodeSignature -LiteralPath $output).Status.ToString()
        installedOnHost=$false;extractedPayload=$app
    } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $delivery 'verification.json') -Encoding utf8NoBOM

    $signingLog = Join-Path $tempRoot 'update-signing.log'
    $preparation = Join-Path $PSScriptRoot 'prepare-update-release.mjs'
    $env:TRANSIGHT_027_RELEASE_INSTALLER = $output
    $env:TRANSIGHT_027_RELEASE_KEY_PATH = $privateKey
    $env:TRANSIGHT_027_RELEASE_CONFIG = $publicConfig
    $env:TRANSIGHT_027_RELEASE_STAGE = $release
    $env:TRANSIGHT_027_RELEASE_MODULE = $preparation
    @'
import {pathToFileURL} from 'node:url';
const e=process.env;
const {prepareUpdateRelease}=await import(pathToFileURL(e.TRANSIGHT_027_RELEASE_MODULE));
const result=prepareUpdateRelease({
  installer:e.TRANSIGHT_027_RELEASE_INSTALLER,privateKey:e.TRANSIGHT_027_RELEASE_KEY_PATH,
  directory:e.TRANSIGHT_027_RELEASE_STAGE,configFile:e.TRANSIGHT_027_RELEASE_CONFIG,
  version:'0.2.7',notes:'修复 Windows 客户端访问外观商城、购买及下载皮肤时被错误拒绝的问题。',
});
console.log(JSON.stringify(result,null,2));
'@ | & $node --input-type=module *> $signingLog
    if ($LASTEXITCODE -ne 0) { throw "Signing failed. Log: $signingLog" }
    Write-Output "Verified and staged $output"
    Write-Output "SHA-256: $hash"
    Write-Output "Signed update staging: $release"
} finally {
    Pop-Location
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
    foreach ($name in @('INSTALLER','KEY_PATH','CONFIG','STAGE','MODULE')) {
        [Environment]::SetEnvironmentVariable("TRANSIGHT_027_RELEASE_$name", $null, 'Process')
    }
}
