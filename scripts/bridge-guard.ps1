# bridge-guard.ps1 -- compute the AI Browser Bridge protected pid set for orphan reapers.
#
# WHY: the 2026-12-17/18 daytime 2-hour WorkBuddy AI inspection ran
# kill-zombie-procs.ps1 -Kill -Brief and named the bridge service
# (node ...\src\server.js) an orphan almost every round (12-17 10:08, 12:01,
# 14:03, 16:01, 18:01, 20:01, 22:03; 12-18 08:54-09:00, 10:02). The service is
# spawned detached by design (start.ps1 Start-Process, and src/instance-manager.js
# spawns with detached:true), so its ppid is a dead pid while the bridge's own
# pwsh watchdog keeps it alive. Measured live: server pid 31800 -> ppid 19760 not
# found. Each reaper round killed it with TerminateProcess(h,1), which left
# previousExit=unrecorded_exit in .local/service-lifecycle.jsonl; the watchdog
# restarted it ~10s later. Reapers never asked "is this the bridge service";
# this file answers that, plus the anchor's ancestor/descendant closure.
#
# Usage from a reaper that already has a toolhelp table (pid -> "name|ppid"):
#   . '<repo>\scripts\bridge-guard.ps1'
#   $guard = Get-BridgeGuardPids $tree
#   foreach ($k in $guard.Keys) { $protected[$k] = 1 }
#
# Standalone report (own snapshot, never kills anything):
#   powershell -NoProfile -Command ". K:\PythonProjects5\AI-Browser-Bridge\scripts\bridge-guard.ps1; Get-BridgeGuardPids"
#
# Anchor rules:
#   * TCP LISTEN socket on the bridge port (config.json port, default 19387) -> "port<nnnn>"
#   * node process whose command line names this repo AND src/server.js (either slash)
#                                                                    -> "cmdline:server.js"
#   * ancestor chain / descendant chain of an anchor                 -> "anc:<pid>" / "desc:<pid>"
# src/mcp.js stdio adapters are NOT anchored: they are per-session children of an
# AI host and stay reapable when that host dies. A bare node.exe is NOT protected.
#
# Never uses WMI: Get-CimInstance returns incomplete process tables under load on
# this box, which is exactly what would make a live service look orphaned.
# Pure ASCII: PowerShell 5.1 parses .ps1 as GBK.

if (-not ('BGrd' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class BGrd {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)]
  public struct PROCESSENTRY32 {
    public uint dwSize; public uint cntUsage; public uint th32ProcessID; public IntPtr th32DefaultHeapID;
    public uint th32ModuleID; public uint cntThreads; public uint th32ParentProcessID; public int pcPriClassBase;
    public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string szExeFile;
  }
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet=CharSet.Ansi, SetLastError=true)] public static extern bool Process32First(IntPtr snap, ref PROCESSENTRY32 pe);
  [DllImport("kernel32.dll", CharSet=CharSet.Ansi, SetLastError=true)] public static extern bool Process32Next(IntPtr snap, ref PROCESSENTRY32 pe);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int procId);
  [DllImport("ntdll.dll")] public static extern int NtQueryInformationProcess(IntPtr h, int cls, IntPtr buf, int len, out int ret);
  public static Dictionary<int,string> Tree() {
    var d = new Dictionary<int,string>();
    IntPtr snap = CreateToolhelp32Snapshot(0x00000002, 0);
    if (snap == IntPtr.Zero || snap.ToInt64() == -1) return d;
    PROCESSENTRY32 pe = new PROCESSENTRY32();
    pe.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
    if (Process32First(snap, ref pe)) {
      do { d[(int)pe.th32ProcessID] = pe.szExeFile + "|" + ((int)pe.th32ParentProcessID).ToString(); }
      while (Process32Next(snap, ref pe));
    }
    CloseHandle(snap);
    return d;
  }
  // command line via PEB, no WMI. "<unreadable>" when the handle or the read fails.
  public static string CmdLine(int procId) {
    IntPtr h = OpenProcess(0x1000, false, procId);   // PROCESS_QUERY_LIMITED_INFORMATION
    if (h == IntPtr.Zero) return "<unreadable>";
    int need = 0;
    int st = NtQueryInformationProcess(h, 60, IntPtr.Zero, 0, out need);
    if (need <= 0) { CloseHandle(h); return "<unreadable>"; }
    IntPtr buf = Marshal.AllocHGlobal(need);
    int got = 0;
    st = NtQueryInformationProcess(h, 60, buf, need, out got);
    string res;
    if (st != 0) { res = "<unreadable>"; }
    else {
      int len = (int)Marshal.ReadInt16(buf, 0);
      IntPtr strPtr = Marshal.ReadIntPtr(buf, 8);
      if (len <= 0 || strPtr == IntPtr.Zero) { res = "<empty>"; }
      else { byte[] raw = new byte[len]; Marshal.Copy(strPtr, raw, 0, len); res = Encoding.Unicode.GetString(raw); }
    }
    Marshal.FreeHGlobal(buf);
    CloseHandle(h);
    return res;
  }
}
'@ -ErrorAction Stop
}

function Get-BridgeGuardRoot {
  $root = $null
  try { if ($PSCommandPath) { $root = Split-Path -Parent (Split-Path -Parent $PSCommandPath) } } catch {}
  if (-not $root) {
    try { if ($MyInvocation.MyCommand.Path) { $root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path) } } catch {}
  }
  if (-not $root) { $root = 'K:\PythonProjects5\AI-Browser-Bridge' }
  return $root
}

function Get-BridgeGuardPort([string]$root) {
  $port = 19387
  $cfg = Join-Path $root '.local\config.json'
  if (Test-Path -LiteralPath $cfg) {
    try {
      $p = [int]((Get-Content -LiteralPath $cfg -Raw | ConvertFrom-Json).port)
      if ($p -gt 4 -and $p -lt 65536) { $port = $p }
    } catch {}
  }
  return $port
}

$BridgeStartCache = @{}
function Get-BridgeStartTime([int]$procId, $cache) {
  if ($cache.ContainsKey($procId)) { return $cache[$procId] }
  $t = [datetime]::MinValue
  try { $t = ([System.Diagnostics.Process]::GetProcessById($procId)).StartTime } catch {}
  $cache[$procId] = $t
  return $t
}

# A recycled pid left in a stale ppid field is not an ancestor: a parent born
# after the child cannot be its real parent. Unknown start times keep the edge
# (over-protect by one, never drop the service).
function Test-BridgeEdge([int]$parentPid, [int]$childPid, $cache) {
  $pt = Get-BridgeStartTime $parentPid $cache
  $ct = Get-BridgeStartTime $childPid $cache
  if ($pt -eq [datetime]::MinValue -or $ct -eq [datetime]::MinValue) { return $true }
  return ($pt -le $ct)
}

# Returns pid -> $true for every TCP LISTEN socket on $port (IPv4 and IPv6 rows).
function Get-BridgeListenerPids([int]$port) {
  $found = @{}
  $pat = ':' + $port + '$'
  foreach ($line in (@(& netstat -ano -p TCP 2>$null) + @(& netstat -ano -p TCPv6 2>$null))) {
    $f = @($line -split '\s+' | Where-Object { $_ -ne '' })
    if ($f.Count -lt 5) { continue }
    if ($f[3] -ne 'LISTENING') { continue }
    if ($f[1] -notmatch $pat) { continue }
    $p = 0
    if ([int]::TryParse($f[4], [ref]$p) -and $p -gt 4) { $found[$p] = $true }
  }
  return $found
}

# Returns hashtable pid -> reason. $tree is optional (own snapshot when omitted).
function Get-BridgeGuardPids {
  param($tree = $null, [string]$Root = $null, [int]$Port = 0)

  if ($null -eq $tree) { $tree = [BGrd]::Tree() }
  if ($tree.Count -lt 20) { throw ('bridge-guard: snapshot too small (' + $tree.Count + ' pids), refusing to decide') }
  if (-not $Root) { $Root = Get-BridgeGuardRoot }
  if ($Port -le 0) { $Port = Get-BridgeGuardPort $Root }

  $rootBack = $Root.ToLower()
  $rootFwd  = $rootBack.Replace('\','/')

  # ---- anchor: listener on the bridge port ----
  $seeds = @{}
  $listen = Get-BridgeListenerPids $Port
  foreach ($lp in $listen.Keys) {
    if ($tree.ContainsKey($lp)) { $seeds[$lp] = 'port' + $Port }
  }

  # ---- anchor: node running <root>\src\server.js ----
  $probed = 0
  foreach ($pidKey in $tree.Keys) {
    if ($pidKey -le 4) { continue }
    $nm = (($tree[$pidKey] -split '\|')[0]).ToLower() -replace '\.exe$',''
    if ($nm -notmatch '^(node|nodejs)$') { continue }
    if ($seeds.ContainsKey($pidKey)) { continue }
    $cl = [BGrd]::CmdLine($pidKey)
    if ($cl -eq '<unreadable>' -or $cl -eq '<empty>') { continue }
    $probed++
    $l = $cl.ToLower().Replace('\','/')
    if (-not ($l.Contains($rootFwd) -or $l.Contains('ai-browser-bridge'))) { continue }
    if ($l -match 'src/server\.js') { $seeds[$pidKey] = 'cmdline:server.js' }
  }

  # ---- closure: descendants + ancestors of every anchor ----
  $kids = @{}
  foreach ($pidKey in $tree.Keys) {
    $pp = [int](($tree[$pidKey] -split '\|')[1])
    if ($pp -le 4) { continue }
    if (-not $kids.ContainsKey($pp)) { $kids[$pp] = New-Object System.Collections.ArrayList }
    [void]$kids[$pp].Add($pidKey)
  }
  $guard = @{}
  $startCache = @{}
  $queue = New-Object System.Collections.ArrayList
  foreach ($s in $seeds.Keys) { $guard[$s] = $seeds[$s]; [void]$queue.Add($s) }
  $head = 0
  while ($head -lt $queue.Count) {
    $cur = [int]$queue[$head]; $head++
    if (-not $kids.ContainsKey($cur)) { continue }
    foreach ($ch in $kids[$cur]) {
      if ($guard.ContainsKey($ch)) { continue }
      if (-not (Test-BridgeEdge $cur $ch $startCache)) { continue }
      $guard[$ch] = 'desc:' + $cur
      [void]$queue.Add($ch)
    }
  }
  foreach ($s in @($seeds.Keys)) {
    $cur = $s; $steps = 0
    while ($steps -lt 64) {
      $steps++
      if (-not $tree.ContainsKey($cur)) { break }
      $pp = [int](($tree[$cur] -split '\|')[1])
      if ($pp -le 4) { break }
      if (-not $tree.ContainsKey($pp)) { break }   # dead ppid: nothing left to protect
      if ($guard.ContainsKey($pp)) { break }
      if (-not (Test-BridgeEdge $pp $cur $startCache)) { break }
      $guard[$pp] = 'anc:' + $cur
      $cur = $pp
    }
  }

  $script:BridgeGuardSeeds = $seeds
  $script:BridgeGuardProbed = $probed
  return $guard
}

function Format-BridgeGuardLine($guard) {
  if ($null -eq $guard) { return 'BRIDGE_GUARD = 0' }
  $seeds = @()
  foreach ($k in ($guard.Keys | Sort-Object)) { if ($guard[$k] -notmatch '^(anc|desc):') { $seeds += ([string]$k + '=' + $guard[$k]) } }
  return ('BRIDGE_GUARD = ' + $guard.Count + '  seeds[' + ($seeds -join ' ') + ']')
}
