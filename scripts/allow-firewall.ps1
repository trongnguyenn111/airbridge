# AirBridge — mở Windows Firewall cho TCP 8765 trên mạng Private (Wi-Fi nhà).
# Chạy bằng PowerShell với quyền Administrator:
#   powershell -ExecutionPolicy Bypass -File scripts\allow-firewall.ps1
# CHƯA ĐO trên Windows thật — kiểm chứng khi có máy Windows.
# Chỉ mở cổng cho profile Private, không mở ra Internet.

$ErrorActionPreference = "Stop"
$ruleName = "AirBridge (TCP 8765, Private)"

$existing = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if ($existing) {
    Write-Host "Quy tắc '$ruleName' đã tồn tại, không tạo lại."
    exit 0
}

New-NetFirewallRule `
    -DisplayName $ruleName `
    -Direction Inbound `
    -Action Allow `
    -Protocol TCP `
    -LocalPort 8765 `
    -Profile Private `
    -Description "AirBridge: iPhone ket noi PC qua LAN (cong 8765, chi mang Private)"

Write-Host "Đã tạo quy tắc '$ruleName'. iPhone cùng Wi-Fi nhà (mạng Private) sẽ kết nối được."
Write-Host "Lưu ý: đặt mạng Wi-Fi nhà là Private trong Cài đặt Windows > Mạng & Internet."
