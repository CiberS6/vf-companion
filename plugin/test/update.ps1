# Testa as atualizações do plugin. Chamado pelo build.ps1, depois de compilar o vfcompanion.dll.
param([Parameter(Mandatory)][string]$Clang, [Parameter(Mandatory)][string[]]$Common)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot
$out = "$root/build"
# As atualizações, com uma versão antiga e uma nova a fingir, numa pasta só para isto.
$fake = "$out/update-test"
if (Test-Path $fake) { Remove-Item -Recurse -Force $fake }
$inside = "$fake/zip/vf-companion-0.2.0"
New-Item -ItemType Directory -Force "$inside/vfcompanion/site/assets" | Out-Null
[IO.File]::WriteAllText("$inside/vfcompanion.dll", "MZ novo")
[IO.File]::WriteAllText("$inside/README.txt", "nao se instala")
[IO.File]::WriteAllText("$inside/vfcompanion/site/index.html", "novo")
$big = "$inside/vfcompanion/site/assets/grande.json"
[IO.File]::WriteAllText($big, [IO.File]::ReadAllText("$root/src/server.cpp") + [IO.File]::ReadAllText("$root/src/overlay.cpp"))
Compress-Archive -Path $inside -DestinationPath "$fake/new.zip"
Copy-Item "$out/vfcompanion.dll" $fake
$updateSrc = "$root/test/update.cpp", "$root/src/update.cpp", "$root/src/unzip.cpp", "$root/src/config.cpp"
$jobs = foreach ($name in "0.1.0", "0.2.0") {
  [IO.File]::WriteAllText("$fake/$name.h", "#define VF_VERSION `"$name`"")
  Start-Process $Clang -ArgumentList ($Common + "-Wall", "-Wextra", "-include", "$fake/$name.h", "-o", "$fake/$name.exe" + $updateSrc + "-lbcrypt", "-lwinhttp" | ForEach-Object { "`"$_`"" }) -NoNewWindow -PassThru
}
$jobs | Wait-Process
if (-not (Test-Path "$fake/0.1.0.exe") -or -not (Test-Path "$fake/0.2.0.exe")) { throw "O teste das atualizacoes nao compilou" }
foreach ($step in @(1, "0.1.0"), @(2, "0.2.0"), @(3, "0.1.0")) {
  & "$fake/$($step[1]).exe" $step[0] "$fake/new.zip" $big
  if ($LASTEXITCODE) { throw "O teste das atualizacoes falhou" }
}
