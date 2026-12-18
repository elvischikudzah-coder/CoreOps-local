# Tells Vantora this PC's current Wi-Fi address, so sign-in codes work on phones on the same Wi-Fi.
# Run it again after changing networks:  powershell -ExecutionPolicy Bypass -File tools\set-phone-address.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
if (-not $route) { throw 'This PC is not connected to a network.' }
$ip = (Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 | Select-Object -First 1).IPAddress
$url = "https://${ip}:8080"
$file = Join-Path $root '.env'
$lines = @([IO.File]::ReadAllLines($file) | Where-Object { $_ -notmatch '^PHONE_URL=' }) + "PHONE_URL=$url"
[IO.File]::WriteAllLines($file, [string[]]$lines)   # UTF-8 without BOM, as Docker expects
Push-Location $root
try { docker compose up -d app; if ($LASTEXITCODE -ne 0) { throw 'Docker could not restart the app.' } } finally { Pop-Location }
Write-Output "Phones on this Wi-Fi now connect to $url"
