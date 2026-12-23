# Copia o plugin e o site para a pasta do jogo. As opções, a chave e a sessão ficam como estão.
# uso: install.ps1 "D:\...\pasta do jogo"    Antes corre `npm run build` e build.ps1.
# Com -SiteOnly troca so o site, e o jogo pode estar aberto.
param([Parameter(Mandatory)][string]$Game, [switch]$SiteOnly)
$ErrorActionPreference = "Stop"
$release = "$PSScriptRoot/build/release"
if (-not (Test-Path -LiteralPath "$Game/spice64.exe")) { throw "spice64.exe is not in that folder" }
if (-not $SiteOnly -and (Get-Process spice64 -ErrorAction SilentlyContinue)) { throw "Close the game first" }
if (-not (Test-Path "$release/vfcompanion/site/index.html")) { throw "Run build.ps1 first" }
# Guarda a versão que lá está, para poder voltar atrás.
$before = "$PSScriptRoot/build/anterior"
if (Test-Path -LiteralPath "$Game/vfcompanion.dll") {
  if (Test-Path $before) { Remove-Item -Recurse -Force $before }
  New-Item -ItemType Directory -Force "$before/vfcompanion" | Out-Null
  Copy-Item -LiteralPath "$Game/vfcompanion.dll" $before
  if (Test-Path -LiteralPath "$Game/vfcompanion/site") { Copy-Item -Recurse -LiteralPath "$Game/vfcompanion/site" "$before/vfcompanion/site" }
}
New-Item -ItemType Directory -Force "$Game/vfcompanion" | Out-Null
if (-not $SiteOnly) { Copy-Item "$release/vfcompanion.dll" -Destination $Game -Force }
if (Test-Path -LiteralPath "$Game/vfcompanion/site") { Remove-Item -Recurse -Force -LiteralPath "$Game/vfcompanion/site" }
Copy-Item -Recurse "$release/vfcompanion/site" "$Game/vfcompanion/site"
if (-not $SiteOnly -and (Get-FileHash -LiteralPath "$Game/vfcompanion.dll").Hash -ne (Get-FileHash "$release/vfcompanion.dll").Hash) { throw "The copy does not match" }
"Plugin copied."
