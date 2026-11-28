[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$RenderedScript,
  [Parameter(Mandatory)][string]$InstallerPath,
  [string]$Makensis = (Join-Path $env:LOCALAPPDATA 'tauri/NSIS/makensis.exe')
)
$ErrorActionPreference='Stop'
$source=(Resolve-Path -LiteralPath $RenderedScript).Path
$installer=(Resolve-Path -LiteralPath $InstallerPath).Path
$template=[IO.File]::ReadAllText($source)
if(!$template.Contains('!define PRODUCTNAME "大观阅读器"') -or
   !$template.Contains('!define BUNDLEID "com.transight.reader.open"') -or
   !$template.Contains('!define MAINBINARYNAME "transight-native"')){
  throw '安装器的产品名称、标识或二进制名称不匹配。'
}

# Keep the registry identity shared by previous Transight Open installations.
$replacements=[ordered]@{
  '!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCTNAME}"' =
    '!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Transight Open"'
  '!define MANUPRODUCTKEY "${MANUKEY}\${PRODUCTNAME}"' =
    '!define MANUPRODUCTKEY "${MANUKEY}\Transight Open"'
  '!define OUTFILE "nsis-output.exe"' =
    '!define OUTFILE "nsis-daguan-compatible.exe"'
}
foreach($entry in $replacements.GetEnumerator()){
  if([regex]::Matches($template,[regex]::Escape($entry.Key)).Count -ne 1){
    throw 'Tauri 的 NSIS 模板已变更，请检查安装器兼容规则。'
  }
  $template=$template.Replace($entry.Key,$entry.Value)
}

# Adopt only old shortcuts targeting the exact installation being updated.
$hook='  !ifmacrodef NSIS_HOOK_POSTINSTALL'
if([regex]::Matches($template,[regex]::Escape($hook)).Count -ne 1){
  throw 'Tauri 的 NSIS 安装后入口已变更，请检查快捷方式迁移。'
}
$shortcut=@'
  !insertmacro IsShortcutTarget "LOCATION\Transight Open.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro IsShortcutTarget "LOCATION\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $0
    ${If} $0 = 1
      Delete "LOCATION\Transight Open.lnk"
    ${ElseIfNot} ${FileExists} "LOCATION\${PRODUCTNAME}.lnk"
      Rename "LOCATION\Transight Open.lnk" "LOCATION\${PRODUCTNAME}.lnk"
    ${EndIf}
  ${EndIf}
'@
$locations=@('$SMPROGRAMS','$DESKTOP')
$shortcuts=($locations | ForEach-Object {$shortcut.Replace('LOCATION',$_)}) -join [Environment]::NewLine
$template=$template.Replace($hook,$shortcuts+[Environment]::NewLine+$hook)

$directory=Split-Path -Parent $source
$patched=Join-Path $directory 'installer-daguan-compatible.nsi'
$compiled=Join-Path $directory 'nsis-daguan-compatible.exe'
[IO.File]::WriteAllText($patched,$template,[Text.UTF8Encoding]::new($true))
Push-Location -LiteralPath $directory
try{
  & $Makensis /V2 /INPUTCHARSET UTF8 $patched
  if($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $compiled -PathType Leaf)){
    throw "NSIS 兼容安装器编译失败（$LASTEXITCODE）。"
  }
  Copy-Item -LiteralPath $compiled -Destination $installer -Force
}finally{Pop-Location}
