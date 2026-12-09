<#
  Board Batikh LAN firewall helper (run as Administrator; owner-approved networks only).
    Add:    powershell -ExecutionPolicy Bypass -File scripts\lan-firewall.ps1 -Ip 192.168.1.15
    Remove: powershell -ExecutionPolicy Bypass -File scripts\lan-firewall.ps1 -Remove
  The rule allows ONLY: inbound TCP 3000 + 4000 · node.exe · the Wi-Fi adapter · TO the approved laptop
  address · FROM that address's own /24 subnet. If the laptop gets another address or joins another
  network, the rule no longer matches and Windows blocks the traffic (fail closed). It never changes
  network categories, VPN settings or the (disabled) broad Node.js rules.
#>
param([string]$Ip, [switch]$Remove)
$name = 'Board Batikh LAN test'
if ($Remove) {
  Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  "removed (if it existed): $name"
  exit 0
}
if ($Ip -notmatch '^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(\.\d{1,3})?$') { throw "not a private address: $Ip" }
$subnet = ($Ip -replace '\.\d{1,3}$', '.0') + '/24'
Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3000,4000 `
  -Program (Get-Command node).Source -InterfaceAlias 'Wi-Fi' -LocalAddress $Ip -RemoteAddress $subnet -Profile Any | Out-Null
"added: $name · local $Ip · remote $subnet · TCP 3000,4000 · node.exe · Wi-Fi only"
