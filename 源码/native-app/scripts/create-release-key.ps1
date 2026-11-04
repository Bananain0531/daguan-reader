param(
  [string]$KeyDirectory = (Join-Path $PSScriptRoot '..\..\.release-signing'),
  [string]$PublicConfig = (Join-Path $PSScriptRoot '..\..\update-release-preparation\native-public-config.json')
)
$ErrorActionPreference = 'Stop'
$KeyDirectory = [IO.Path]::GetFullPath($KeyDirectory)
$PublicConfig = [IO.Path]::GetFullPath($PublicConfig)
New-Item -ItemType Directory -Path $KeyDirectory -Force | Out-Null
if ((Get-Item -LiteralPath $KeyDirectory -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Private key directory must not be a reparse point.' }
$current = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true, $false)
foreach ($sid in @($current, [Security.Principal.SecurityIdentifier]::new('S-1-5-18'), [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))) {
  $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
}
$existingKey = Join-Path $KeyDirectory 'ed25519-private.pem'
# An established key is validated, never reset or silently rotated.
if (-not (Test-Path -LiteralPath $existingKey)) { Set-Acl -LiteralPath $KeyDirectory -AclObject $acl }
$protected = Get-Acl -LiteralPath $KeyDirectory
$expectedSids = @($current.Value, 'S-1-5-18', 'S-1-5-32-544') | Sort-Object -Unique
$actualSids = @($protected.Access | ForEach-Object {
  if ($_.AccessControlType -ne 'Allow' -or $_.FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl) { throw 'Unexpected private directory access.' }
  $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
}) | Sort-Object -Unique
if (-not $protected.AreAccessRulesProtected -or (Compare-Object $expectedSids $actualSids) -or @($protected.Access).Count -ne 3) { throw 'Private directory ACL verification failed before key generation.' }
foreach ($entry in $protected.Access) {
  if ($entry.InheritanceFlags -ne ([Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit)) { throw 'Private directory ACL must protect child keys.' }
}
if (Test-Path -LiteralPath $existingKey) {
  if ((Get-Item -LiteralPath $existingKey -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Private key must not be a reparse point.' }
  $existingAcl = Get-Acl -LiteralPath $existingKey
  $existingSids = @($existingAcl.Access | ForEach-Object {
    if ($_.AccessControlType -ne 'Allow' -or $_.FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl) { throw 'Unexpected existing key access.' }
    $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
  }) | Sort-Object -Unique
  if ((Compare-Object $expectedSids $existingSids) -or @($existingAcl.Access).Count -ne 3) { throw 'Existing key ACL verification failed before reading.' }
}
$env:TRANSIGHT_LOCAL_SIGNING_DIRECTORY = $KeyDirectory
$env:TRANSIGHT_PUBLIC_CONFIG_OUTPUT = $PublicConfig
try {
  node (Join-Path $PSScriptRoot 'create-release-key.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Offline release key initialization failed.' }
  $actual = Get-Acl -LiteralPath (Join-Path $KeyDirectory 'ed25519-private.pem')
  $allowed = @($current.Value, 'S-1-5-18', 'S-1-5-32-544')
  foreach ($entry in $actual.Access) {
    if ($entry.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed -or $entry.AccessControlType -ne 'Allow') { throw 'Private key ACL has an unexpected principal.' }
  }
  Write-Output 'Offline Ed25519 key ready; ACL limited to current user, SYSTEM, Administrators. Only public configuration was emitted.'
} finally {
  Remove-Item Env:TRANSIGHT_LOCAL_SIGNING_DIRECTORY -ErrorAction SilentlyContinue
  Remove-Item Env:TRANSIGHT_PUBLIC_CONFIG_OUTPUT -ErrorAction SilentlyContinue
}
