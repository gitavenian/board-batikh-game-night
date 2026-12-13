<#
  Board Batikh LAN firewall helper (run as Administrator; owner-approved networks only).
    Add:    powershell -ExecutionPolicy Bypass -File scripts\lan-firewall.ps1 -Ip 192.168.1.15 [-InterfaceAlias "Wi-Fi"]
    Remove: powershell -ExecutionPolicy Bypass -File scripts\lan-firewall.ps1 -Remove
  The rule allows ONLY: inbound TCP 3000 + 4000 · node.exe · the adapter that owns the approved address
  (or the explicit -InterfaceAlias) · TO the approved laptop address · FROM that address's own /24 subnet.
  If the laptop gets another address or joins another network, the rule no longer matches and Windows
  blocks the traffic (fail closed). It never changes network categories, VPN settings or the (disabled)
  broad Node.js rules. Read-only check of the result: `node scripts/check-lan.mjs --ip <ip>`.
#>
param([string]$Ip, [string]$InterfaceAlias, [switch]$Remove)
$ErrorActionPreference = 'Stop'
$name = 'Board Batikh LAN test'
if ($Remove) {
  Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  "removed (if it existed): $name"
  exit 0
}
# exactly four octets, each 0-255, inside 10/8, 172.16/12 or 192.168/16
$octet = '(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)'
if ($Ip -notmatch "^$octet\.$octet\.$octet\.$octet$") { throw "not an IPv4 address: $Ip" }
if ($Ip -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)') { throw "not a private address: $Ip" }

# The adapter (interface alias) that owns the approved address — no hard-coded 'Wi-Fi' (P2-9).
$owners = @(Get-NetIPAddress -IPAddress $Ip -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty InterfaceAlias -Unique)
if ($InterfaceAlias) {
  if ($owners.Count -eq 0) { throw "no adapter has the address $Ip right now (connect to the approved Wi-Fi first)" }
  if ($owners -notcontains $InterfaceAlias) { throw "the address $Ip belongs to '$($owners -join "', '")', not to -InterfaceAlias '$InterfaceAlias'" }
  $alias = $InterfaceAlias
} else {
  if ($owners.Count -eq 0) { throw "no adapter has the address $Ip right now (connect to the approved Wi-Fi first, or check the address)" }
  if ($owners.Count -gt 1) { throw "the address $Ip is on more than one adapter ('$($owners -join "', '")') - pass -InterfaceAlias explicitly" }
  $alias = $owners[0]
}

$subnet = ($Ip -replace '\.\d{1,3}$', '.0') + '/24'
$node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
if (-not $node) { throw 'node.exe was not found' }
Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3000,4000 `
  -Program $node -InterfaceAlias $alias -LocalAddress $Ip -RemoteAddress $subnet -Profile Any | Out-Null
"added: $name · local $Ip · remote $subnet · TCP 3000,4000 · node.exe · adapter '$alias' only"
