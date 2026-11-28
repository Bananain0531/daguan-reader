$ErrorActionPreference = 'Stop'
$previewDirectory = Split-Path -Parent $PSScriptRoot
$env:TRANSIGHT_PREVIEW_PORT = '1442'
$env:TRANSIGHT_PREVIEW_CHATGPT = '1'
Push-Location -LiteralPath $previewDirectory
try {
    & node 'scripts/preview-research.mjs'
} finally {
    Pop-Location
}
