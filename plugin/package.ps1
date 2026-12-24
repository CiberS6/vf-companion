# Junta num zip o que e preciso para instalar o plugin: DLL, site, ligacao por cabo, instrucoes e licencas.
# Corre depois do build.ps1. So leva o que o build fez: nunca a chave nem os dados de um jogador.
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$release = "$root/build/release"
if (-not (Test-Path "$release/vfcompanion/site/index.html")) { throw "Run build.ps1 first" }
$version = [regex]::Match((Get-Content "$root/src/overlay.h" -Raw), 'VF_VERSION "([\d.]+)"').Groups[1].Value
$out = "$root/build/package"
$folder = "$out/vf-companion-$version"
# A pasta pode estar aberta no Explorador, e ai o Windows nao a deixa apagar: apagam-se so os ficheiros.
if (Test-Path $out) { Get-ChildItem $out -Recurse -File | Remove-Item -Force; Get-ChildItem $out | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue }
New-Item -ItemType Directory -Force "$folder/licenses" | Out-Null
Copy-Item "$release/vfcompanion.dll", "$root/phone-usb.cmd", "$root/phone-usb.ps1" $folder
New-Item -ItemType Directory -Force "$folder/vfcompanion/site" | Out-Null
Copy-Item -Recurse "$release/vfcompanion/site/*" "$folder/vfcompanion/site"
Copy-Item "$root/README.md" "$folder/README.txt"
Copy-Item "$root/vendor/spicesdk/LICENSE.txt" "$folder/licenses/spice2x-sdk.txt"
Copy-Item "$root/vendor/imgui/LICENSE.txt" "$folder/licenses/dear-imgui.txt"
Copy-Item "$root/vendor/minhook/LICENSE.txt" "$folder/licenses/minhook.txt"
Copy-Item "$root/../node_modules/react/LICENSE" "$folder/licenses/react.txt"
Copy-Item "$root/../node_modules/@fontsource-variable/saira/LICENSE" "$folder/licenses/saira-font.txt"
$unexpected = Get-ChildItem $folder -Recurse -File | Where-Object { $_.Name -match '^(token|session|goals|goal-edits|charts|plays|notes|random)\.txt$|\.ini$' }
if ($unexpected) { throw "Player data in the package: $($unexpected.FullName)" }
Compress-Archive -Path "$folder" -DestinationPath "$out/vf-companion-$version.zip"
"Package ready: $out/vf-companion-$version.zip"
