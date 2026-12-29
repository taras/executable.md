$ErrorActionPreference = 'Stop'
$source = @'
using System;
using System.Runtime.InteropServices;

public static class XmdRestartManager {
  [StructLayout(LayoutKind.Sequential)]
  public struct UniqueProcess {
    public int ProcessId;
    public System.Runtime.InteropServices.ComTypes.FILETIME StartTime;
  }

  public static long StartEpochMs(UniqueProcess process) {
    long ticks = ((long)(uint)process.StartTime.dwHighDateTime << 32) |
      (uint)process.StartTime.dwLowDateTime;
    return (ticks - 116444736000000000L) / 10000L;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct ProcessInfo {
    public UniqueProcess Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string AppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string ServiceName;
    public uint AppType;
    public uint AppStatus;
    public uint SessionId;
    [MarshalAs(UnmanagedType.Bool)] public bool Restartable;
  }

  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  public static extern int RmStartSession(out uint handle, int flags,
    System.Text.StringBuilder key);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  public static extern int RmRegisterResources(uint handle, uint fileCount, string[] files,
    uint appCount, IntPtr apps, uint serviceCount, IntPtr services);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  public static extern int RmGetList(uint handle, out uint needed, ref uint count,
    [In, Out] ProcessInfo[] processes, ref uint rebootReasons);
  [DllImport("rstrtmgr.dll")]
  public static extern int RmEndSession(uint handle);
}
'@

try {
  Add-Type -TypeDefinition $source
  $path = $env:XMD_LOCK_QUERY_PATH
  if ([string]::IsNullOrEmpty($path)) { throw 'missing exact executable path' }
  $session = [uint32]0
  $key = [System.Text.StringBuilder]::new(33)
  $code = [XmdRestartManager]::RmStartSession([ref]$session, 0, $key)
  if ($code -ne 0) { throw "RmStartSession=$code" }
  try {
    $code = [XmdRestartManager]::RmRegisterResources($session, 1, [string[]]@($path), 0,
      [IntPtr]::Zero, 0, [IntPtr]::Zero)
    if ($code -ne 0) { throw "RmRegisterResources=$code" }
    $needed = [uint32]0
    $count = [uint32]0
    $reboot = [uint32]0
    $code = [XmdRestartManager]::RmGetList($session, [ref]$needed, [ref]$count, $null, [ref]$reboot)
    if ($code -eq 0) {
      Write-Output '{"outcome":"no-holder-at-query-time"}'
    } elseif ($code -eq 234) {
      $processes = [XmdRestartManager+ProcessInfo[]]::new($needed)
      $count = $needed
      $code = [XmdRestartManager]::RmGetList($session, [ref]$needed, [ref]$count,
        $processes, [ref]$reboot)
      if ($code -ne 0) { throw "RmGetList=$code" }
      $owners = @($processes | Select-Object -First $count | ForEach-Object {
        $startedMs = [XmdRestartManager]::StartEpochMs($_.Process)
        $executable = $null
        try {
          $live = Get-Process -Id $_.Process.ProcessId -ErrorAction Stop
          $liveStartedMs = [DateTimeOffset]::new($live.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()
          if ($liveStartedMs -eq $startedMs) { $executable = $live.Path }
        } catch {
          # The holder may exit or deny process inspection before this observation.
        }
        @{ pid = $_.Process.ProcessId; startEpochMs = $startedMs; name = $_.AppName;
          service = $_.ServiceName; executable = $executable }
      })
      if ($owners.Count -eq 0) {
        Write-Output '{"outcome":"no-holder-at-query-time"}'
      } else {
        @{ outcome = 'holders'; owners = $owners } | ConvertTo-Json -Compress -Depth 3
      }
    } else {
      throw "RmGetList=$code"
    }
  } finally {
    [void][XmdRestartManager]::RmEndSession($session)
  }
} catch {
  [Console]::Error.WriteLine("Restart Manager query failed: $($_.Exception.Message)")
  exit 1
}
