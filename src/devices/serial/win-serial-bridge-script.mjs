export const BRIDGE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$stdout = [Console]::OpenStandardOutput()
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::ASCII)
$port = $null
function Send([string]$s) {
  $b = [System.Text.Encoding]::ASCII.GetBytes($s + [string][char]10)
  $stdout.Write($b, 0, $b.Length)
  $stdout.Flush()
}
function Fail([string]$code, [string]$text) {
  $t = ($text -replace '\s+', ' ').Trim()
  Send ('E ' + $code + ' ' + $t)
}
# Verlust melden und sofort beenden (kein Close() am entfernten Gerät; die Brücke wird vom Elternprozess neu gestartet)
function Abandon([string]$text) {
  Fail 'port-lost' $text
  [Environment]::Exit(0)
}
# Lebendprobe: liefert $null (lebt) oder den Grund des Verlusts
function Probe {
  if (-not $port.IsOpen) { return 'port closed' }
  try { [void]$port.CtsHolding; [void]$port.DsrHolding; [void]$port.CDHolding } catch { return ('modem status: ' + $_.Exception.Message) }
  try { if ([System.IO.Ports.SerialPort]::GetPortNames() -notcontains $port.PortName) { return 'port name gone' } } catch { }
  return $null
}
$pnpPs = $null
$pnpHandle = $null
$pnpBase = $null
$pnpNext = 0
function PnpStart {
  $ps = [powershell]::Create()
  [void]$ps.AddScript({ param($n) try { $m = @(Get-CimInstance -ClassName Win32_PnPEntity -Filter "PNPClass='Ports'" -ErrorAction Stop | Where-Object { $_.Name -match ('\(' + $n + '\)$') }); if ($m.Count -eq 0) { '-' } else { [string]$m[0].PNPDeviceID } } catch { '?' } }).AddArgument($port.PortName)
  $script:pnpPs = $ps
  $script:pnpHandle = $ps.BeginInvoke()
}
# PnP-Prüfung ohne Blockieren: liefert $null oder den Grund des Verlusts
function PnpPoll([long]$now) {
  if ($pnpPs -eq $null) {
    if ($now -ge $pnpNext) { try { PnpStart } catch { $script:pnpBase = '-'; $script:pnpNext = [long]::MaxValue } }
    return $null
  }
  if (-not $pnpHandle.IsCompleted) { return $null }
  $r = '?'
  try { $r = [string](@($pnpPs.EndInvoke($pnpHandle))[0]) } catch { }
  try { $pnpPs.Dispose() } catch { }
  $script:pnpPs = $null
  $script:pnpHandle = $null
  $script:pnpNext = $now + 1500
  if ($r -eq '?' -or $r -eq '') { return $null }
  if ($pnpBase -eq $null) { $script:pnpBase = $r; return $null }
  if ($pnpBase -eq '-') { return $null }
  if ($r -eq '-') { return 'USB device no longer present' }
  if ($r -ne $pnpBase) { return 'USB device changed' }
  return $null
}
function FromHex([string]$h) {
  if ($h.Length % 2 -ne 0) { throw 'odd hex length' }
  $n = [int]($h.Length / 2)
  $b = New-Object byte[] $n
  for ($i = 0; $i -lt $n; $i++) { $b[$i] = [Convert]::ToByte($h.Substring($i * 2, 2), 16) }
  return ,$b
}
$buf = New-Object byte[] 4096
$clock = [System.Diagnostics.Stopwatch]::StartNew()
$probeNext = 0
$spinUntil = 0
$task = $reader.ReadLineAsync()
try {
  while ($true) {
    $idle = $true
    if ($port -ne $null) {
      try {
        $n = $port.BytesToRead
        if ($n -gt 0) {
          if ($n -gt 4096) { $n = 4096 }
          $got = $port.Read($buf, 0, $n)
          if ($got -gt 0) { Send ('R ' + [BitConverter]::ToString($buf, 0, $got).Replace('-', '')); $idle = $false }
        }
      } catch { Abandon $_.Exception.Message }
      $now = $clock.ElapsedMilliseconds
      if ($now -ge $probeNext) {
        $probeNext = $now + 500
        $why = Probe
        if ($why) { Abandon $why }
        $why = PnpPoll $now
        if ($why) { Abandon $why }
      }
    }
    if ($task.IsCompleted) {
      $line = $task.Result
      if ($line -eq $null) { break }
      $idle = $false
      $p = $line.Trim().Split(' ')
      $cmd = $p[0]
      if ($cmd -eq 'Q') { break }
      try {
        if ($cmd -eq 'A') {
          if ($port -ne $null -or $p.Length -lt 3 -or $p.Length -gt 4 -or $p[1] -notmatch '^COM[0-9]+$' -or $p[2] -notmatch '^[0-9]+$' -or ($p.Length -eq 4 -and $p[3] -notmatch '^D[01]$')) { Fail 'bad-args' 'A <COMn> <baud> [D1]' }
          else {
            $sp = New-Object System.IO.Ports.SerialPort($p[1], [int]$p[2], [System.IO.Ports.Parity]::None, 8, [System.IO.Ports.StopBits]::One)
            $sp.Handshake = [System.IO.Ports.Handshake]::None
            $sp.DtrEnable = ($p.Length -eq 4 -and $p[3] -eq 'D1')
            $sp.RtsEnable = $false
            $sp.ReadTimeout = 100
            $sp.WriteTimeout = 5000
            try { $sp.Open(); $port = $sp; Send 'O' }
            catch [System.UnauthorizedAccessException] { Fail 'busy' $_.Exception.Message; $sp.Dispose() }
            catch { Fail 'open-failed' $_.Exception.Message; $sp.Dispose() }
          }
        }
        elseif ($port -eq $null) { Fail 'bad-args' 'port not open' }
        elseif ($cmd -eq 'W' -and $p.Length -eq 2) { $bytes = FromHex $p[1]; $port.Write($bytes, 0, $bytes.Length); Send 'K'; $spinUntil = $clock.ElapsedMilliseconds + 40 }
        elseif ($cmd -eq 'S' -and $p.Length -ge 2) {
          foreach ($t in $p[1..($p.Length - 1)]) { if ($t -notmatch '^[DR][01]$') { throw ('bad signal step ' + $t) } }
          foreach ($t in $p[1..($p.Length - 1)]) {
            if ($t[0] -eq 'D') { $port.DtrEnable = ($t[1] -eq '1') } else { $port.RtsEnable = ($t[1] -eq '1') }
          }
          Send 'K'
        }
        elseif ($cmd -eq 'B' -and $p.Length -eq 2) { $port.BaudRate = [int]$p[1]; Send 'K' }
        else { Fail 'bad-args' ('unknown command ' + $cmd) }
      } catch { Fail 'failed' $_.Exception.Message }
      $task = $reader.ReadLineAsync()
    }
    if ($idle -and $clock.ElapsedMilliseconds -ge $spinUntil) { [void]$task.Wait(5) }
  }
} catch { Fail 'port-lost' $_.Exception.Message }
finally {
  if ($pnpPs -ne $null) { try { $pnpPs.Dispose() } catch { } }
  if ($port -ne $null) { try { $port.Close() } catch { } try { $port.Dispose() } catch { } }
}
`;
