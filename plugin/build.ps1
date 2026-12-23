# Compila o plugin, testa-o fora do jogo e junta-lhe o site em build/release. Corre antes `npm run build`. Usa as bibliotecas de plugin/vendor e o clang++ do LLVM-MinGW:
# o de LLVM_MINGW, se existir, ou o da pasta escrita em plugin/tools.local, ou o que estiver no PATH.
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$out = "$root/build"
$imgui = "$root/vendor/imgui"
$tools = if ($env:LLVM_MINGW) { $env:LLVM_MINGW } elseif (Test-Path "$root/tools.local") { (Get-Content "$root/tools.local" -TotalCount 1).Trim() + "/llvm-mingw" } else { "" }
$clang = if (Test-Path "$tools/bin/clang++.exe") { "$tools/bin/clang++.exe" } else { "clang++" }
New-Item -ItemType Directory -Force $out | Out-Null
# Sem o caminho desta pasta dentro do DLL.
$common = "-std=c++20", "-ffile-prefix-map=$root=plugin", "-O2", "-static", "-I$root/vendor/spicesdk", "-I$imgui", "-I$imgui/backends"
$src = "main", "overlay", "config", "server", "watch", "book", "pick", "jump" | ForEach-Object { "$root/src/$_.cpp" }
$lib = "imgui", "imgui_draw", "imgui_tables", "imgui_widgets", "backends/imgui_impl_dx9" | ForEach-Object { "$imgui/$_.cpp" }

# O ImGui não muda: compila-se uma vez, tudo ao mesmo tempo.
New-Item -ItemType Directory -Force "$out/obj" | Out-Null
$objects = $lib | ForEach-Object { "$out/obj/" + [IO.Path]::GetFileNameWithoutExtension($_) + ".o" }
$jobs = for ($i = 0; $i -lt $lib.Count; $i++) {
  if (-not (Test-Path $objects[$i])) { Start-Process $clang -ArgumentList ($common + "-c", $lib[$i], "-o", $objects[$i] | ForEach-Object { "`"$_`"" }) -NoNewWindow -PassThru }
}
if ($jobs) { $jobs | Wait-Process }

& $clang @common -Wall -Wextra -shared -s -o "$out/vfcompanion.dll" @src @objects -ld3d9 -ldwmapi -lgdi32 -limm32 -luser32 -lws2_32 -liphlpapi -lbcrypt
if ($LASTEXITCODE) { throw "O plugin nao compilou" }
& $clang @common -Wall -o "$out/host.exe" "$root/test/host.cpp" -ld3d9 -lgdi32 -luser32
if ($LASTEXITCODE) { throw "O teste nao compilou" }
$env:VFCOMPANION_TEST_TAB = "0" # com a janela a vista
& "$out/host.exe" "$out/vfcompanion.dll" "$out/captura.bmp"
$env:VFCOMPANION_TEST_TAB = $null
if ($LASTEXITCODE) { throw "O teste falhou" }
& $clang @common -Wall -o "$out/pick.exe" "$root/test/pick.cpp" "$root/src/pick.cpp" "$root/src/book.cpp"
if ($LASTEXITCODE) { throw "O teste da escolha nao compilou" }
& "$out/pick.exe"
if ($LASTEXITCODE) { throw "O teste da escolha falhou" }
& $clang @common -Wall -o "$out/jump.exe" "$root/test/jump.cpp" "$root/src/jump.cpp"
if ($LASTEXITCODE) { throw "O teste do salto nao compilou" }
& "$out/jump.exe"
if ($LASTEXITCODE) { throw "O teste do salto falhou" }

# Pasta pronta a copiar para o jogo: o DLL e o site.
$release = "$out/release"
if (Test-Path $release) { Remove-Item -Recurse -Force $release }
New-Item -ItemType Directory -Force "$release/vfcompanion" | Out-Null
Copy-Item "$out/vfcompanion.dll" $release
Copy-Item -Recurse "$root/../dist" "$release/vfcompanion/site"

# Versões comprimidas do que é grande, para um Wi-Fi fraco: a lista de mapas passa de 3 MB para menos de 0,5 MB.
Get-ChildItem "$release/vfcompanion/site" -Recurse -File -Include *.js, *.css, *.json | ForEach-Object {
  $from = [IO.File]::OpenRead($_.FullName)
  $to = New-Object IO.Compression.GZipStream([IO.File]::Create("$($_.FullName).gz"), [IO.Compression.CompressionLevel]::Optimal)
  $from.CopyTo($to)
  $to.Dispose()
  $from.Dispose()
}
