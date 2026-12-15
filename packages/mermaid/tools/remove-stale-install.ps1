# Removes a stale @tunefun/dsh-mermaid entry from a DSH profile before an archive install.
#
# Why this exists: installing the plugin from a directory links the checkout into
# the profile (a Windows junction). Replacing that link with a `.tgz` archive
# makes pnpm import the linked directory as the package; because the checkout
# carries its own `node_modules`, pnpm has to recreate those entries as symlinks
# and fails with `ERR_PNPM_EPERM ... symlink` whenever the profile and the
# checkout are on different volumes or the account lacks the symlink privilege.
# Deleting the leftover link first makes the archive install a plain copy.
#
# The script only removes that one entry. A junction is unlinked, never followed,
# so the checkout it points at keeps every file.
#
#   pwsh -File tools/remove-stale-install.ps1
#   pwsh -File tools/remove-stale-install.ps1 -Profile desktop
#   pwsh -File tools/remove-stale-install.ps1 -DshHome D:\dsh
#   pwsh -File tools/remove-stale-install.ps1 -Force   # also delete a real copy
#
# Exit codes: 0 nothing to do or cleaned; 1 refused or failed.

[CmdletBinding()]
param(
  [string]$Profile = 'desktop',
  [string]$DshHome = $(Join-Path $env:USERPROFILE '.dsh'),
  [string]$Package = '@tunefun/dsh-mermaid',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$target = Join-Path (Join-Path $DshHome "profiles\$Profile") "node_modules\$Package"

Write-Host "profile : $Profile"
Write-Host "checking: $target"

if (-not (Test-Path -LiteralPath $target)) {
  Write-Host "nothing to clean: no $Package in this profile's node_modules." -ForegroundColor Green
  Write-Host "Next: Plugins > Add plugin, and paste the absolute path of dist\tunefun-dsh-mermaid-<version>.tgz."
  exit 0
}

$item = Get-Item -LiteralPath $target -Force
$isLink = $false
if ($null -ne $item.LinkType -and $item.LinkType -ne '') { $isLink = $true }
if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { $isLink = $true }

if ($isLink) {
  $linkedTo = @($item.Target) -join ', '
  Write-Host "found  : a $($item.LinkType) -> $linkedTo"
  # `rmdir` removes a junction or directory symlink itself, never its contents.
  cmd /c rmdir "$target" | Out-Null
  if (Test-Path -LiteralPath $target) {
    Write-Host "FAILED : could not remove the link. Close DSH and run this script again." -ForegroundColor Red
    exit 1
  }
  $kept = if ($linkedTo -ne '' -and (Test-Path -LiteralPath $linkedTo)) { 'still intact' } else { 'not present' }
  Write-Host "removed: the link only; the checkout it pointed at is $kept." -ForegroundColor Green
} elseif ($Force) {
  $count = (Get-ChildItem -LiteralPath $target -Recurse -File | Measure-Object).Count
  Write-Host "found  : a real directory with $count files; deleting it because -Force was given."
  Remove-Item -LiteralPath $target -Recurse -Force
  Write-Host "removed: the copied installation." -ForegroundColor Green
} else {
  Write-Host "found  : a real directory, not a link. Nothing was deleted." -ForegroundColor Yellow
  Write-Host "         This is an installed copy, so reinstalling should work as-is."
  Write-Host "         Delete it only if the install keeps failing, then run this script with -Force."
  exit 1
}

Write-Host ""
Write-Host "Next steps:"
Write-Host "  1. Open DSH > Plugins > Add plugin."
Write-Host "  2. Paste the absolute path of the archive, for example"
Write-Host "     D:\Projects\tools\dsh-plugins\packages\mermaid\dist\tunefun-dsh-mermaid-<version>.tgz"
Write-Host "  3. Enable the bundle, then hard-reload the page (Ctrl+R)."
exit 0
