# Optional user-run helper for the packaged copy only. It never changes the network profile.
$ErrorActionPreference = 'Stop'
$rule = 'CodexMaster-Local-HTTPS'
$target = Join-Path $PSScriptRoot 'node.exe'
$admin = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $admin.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw '请右键 Firewall.cmd，选择“以管理员身份运行”。'
}
Write-Host '1. 只允许当前选中的局域网连接这个目录的 CodexMaster'
Write-Host '2. 删除本工具创建的入站规则'
$choice = Read-Host '输入 1 或 2，直接回车退出'
if ($choice -eq '2') {
    Get-NetFirewallRule -Name $rule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    Write-Host '已移除规则。'
    exit 0
}
if ($choice -ne '1') {exit 0}
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {throw '请将此工具和发布包中的 node.exe 放在一起。'}
$web = [System.Net.WebClient]::new()
$web.Proxy = $null
$web.Headers.Add('X-CM','1')
$web.Headers.Add('Content-Type','application/json')
try {
    $status = $web.UploadString('http://127.0.0.1:37421/manage/state','POST','{}') | ConvertFrom-Json
} catch {throw '请先启动 CodexMaster 并开启局域网转发。此助手仅适用于默认端口。'}
$ip = [string]$status.network.ip
if ($ip -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' -or $status.origin -ne "https://$($ip):37422") {
    throw '请在控制台选择网卡并开启转发。本工具仅支持默认端口。'
}
$nic = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -eq $ip } | Select-Object -First 1
if (-not $nic -or $nic.PrefixLength -lt 8) {throw '当前网络地址无效。'}
$bytes = [IPAddress]::Parse($ip).GetAddressBytes()
for ($i=0; $i -lt 4; $i++) {
    $bits = [Math]::Min(8,[Math]::Max(0,[int]$nic.PrefixLength - 8*$i))
    $bytes[$i] = $bytes[$i] -band (256 - [int][Math]::Pow(2,(8-$bits)))
}
$subnet = ($bytes -join '.') + '/' + $nic.PrefixLength
Write-Host "应用 $target"
Write-Host "仅允许来自 $subnet 的连接访问 $($ip):37422/TCP，适用于此网卡的所有网络配置。"
Write-Host '请仅在可信网络中使用。此操作将替换之前由本工具创建的规则。'
if ((Read-Host '确认时输入 YES') -cne 'YES') {exit 0}
Get-NetFirewallRule -Name $rule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -Name $rule -DisplayName 'CodexMaster (LAN HTTPS)' -Direction Inbound -Action Allow -Enabled True -Program $target -Protocol TCP -LocalPort 37422 -LocalAddress $ip -RemoteAddress $subnet -InterfaceAlias $nic.InterfaceAlias -Profile Any -EdgeTraversalPolicy Block | Out-Null
Write-Host '已添加局域网规则。'
