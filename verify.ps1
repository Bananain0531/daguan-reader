$ErrorActionPreference='Stop'
$nodeExe=$env:TRANSIGHT_NODE_EXE
if(!$nodeExe){if(Test-Path -LiteralPath 'D:\nodejs\node.exe'){$nodeExe='D:\nodejs\node.exe'}else{$nodeExe=(Get-Command node -ErrorAction Stop).Source}}
& $nodeExe (Join-Path $PSScriptRoot '开发工具/verify-archive.mjs')
exit $LASTEXITCODE