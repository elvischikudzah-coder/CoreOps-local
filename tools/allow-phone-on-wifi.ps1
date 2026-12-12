# Lets phones on the same Wi-Fi reach the Vantora company app on this PC (port 8080), for testing.
# Only devices on the local network may connect; the operator console (8090) stays blocked.
# Run once in PowerShell as administrator:  powershell -ExecutionPolicy Bypass -File tools\allow-phone-on-wifi.ps1
# Remove later with:  Remove-NetFirewallRule -DisplayName "Vantora company app (Wi-Fi testing)"
Remove-NetFirewallRule -DisplayName "Vantora company app (Wi-Fi testing)" -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName "Vantora company app (Wi-Fi testing)" -Direction Inbound -Action Allow `
  -Protocol TCP -LocalPort 8080 -RemoteAddress LocalSubnet -Profile Any | Out-Null
Write-Host "Done: phones on this Wi-Fi can open http://$((Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias 'WiFi' -ErrorAction SilentlyContinue).IPAddress):8080"
