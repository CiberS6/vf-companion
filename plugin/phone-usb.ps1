# Links an Android phone to the plugin over USB, without creating a network. On the phone, open http://localhost:8573
# Needs Google's adb (platform-tools) and "USB debugging" turned on. Leave this window open while you play.
param([int]$Port = 8573, [string]$Adb = "", [switch]$Once)
if (-not $Adb) {
  $folders = @($PSScriptRoot)
  if (Test-Path "$PSScriptRoot/tools.local") { $folders += (Get-Content "$PSScriptRoot/tools.local" -TotalCount 1).Trim() }
  $Adb = $folders | ForEach-Object { "$_/platform-tools/adb.exe" } | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $Adb) { $Adb = (Get-Command adb.exe -ErrorAction SilentlyContinue).Source }
}
if (-not $Adb -or -not (Test-Path $Adb)) { Write-Host "adb not found. Extract Google's platform-tools folder next to this file."; exit 1 }
$last = ""
while ($true) {
  # One line per device: serial number, tab, state.
  $states = @(& $Adb devices | Where-Object { $_ -match "\t" } | ForEach-Object { ($_ -split "\t")[1].Trim() })
  if ($states -contains "device") {
    # Unplugging drops the link, so it is always set again. -d: only the device on the cable.
    & $Adb -d reverse "tcp:$Port" "tcp:$Port" | Out-Null
    $now = if ($LASTEXITCODE) { "The phone refused the connection." } else { "Connected. On the phone, open http://localhost:$Port" }
  } elseif ($states -contains "unauthorized") { $now = "Accept the USB debugging request on the phone." }
  else { $now = "Waiting for the phone. Plug in the cable and turn on USB debugging." }
  if ($now -ne $last) { Write-Host $now; $last = $now }
  if ($Once) { break }
  Start-Sleep -Seconds 3
}
