param(
  [Parameter(Mandatory)][int] $Owner,
  [Parameter(Mandatory)][ValidateSet('Capture','Minimum','SaveOriginal','Tray','Controls')] [string] $Action,
  [string] $Destination
)
$ErrorActionPreference = 'Stop'
$p = Get-Process -Id $Owner -ErrorAction Stop
$hwnd = $p.MainWindowHandle
if ($Action -notin 'SaveOriginal','Tray' -and ($hwnd -eq [IntPtr]::Zero -or $p.MainWindowTitle -ne 'Live 2D Nano')) { throw 'Not the expected smoke workbench window' }
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class SmokeWindow {
  private delegate bool Enumerate(IntPtr hwnd, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool EnumWindows(Enumerate callback, IntPtr data);
  [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr hwnd, Enumerate callback, IntPtr data);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int count);
  [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr hwnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr p, string value, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr p, IntPtr l);
  private static string ClassName(IntPtr hwnd) {
    var text = new StringBuilder(256); GetClassName(hwnd, text, text.Capacity); return text.ToString();
  }
  public static string AcceptSaveDialog(int owner, string path) {
    var windows = new List<string>();
    bool submitted = false;
    EnumWindows((hwnd, unused) => {
      int pid; GetWindowThreadProcessId(hwnd, out pid);
      if (pid != owner || !IsWindowVisible(hwnd)) return true;
      var kind = ClassName(hwnd); windows.Add(kind);
      if (kind != "#32770") return true;
      IntPtr edit = IntPtr.Zero, button = IntPtr.Zero;
      EnumChildWindows(hwnd, (child, ignored) => {
        var type = ClassName(child); var id = GetDlgCtrlID(child);
        if (type == "Edit" && IsWindowVisible(child)) {
          if (id == 1001 || edit == IntPtr.Zero) edit = child;
        }
        if (type == "Button" && id == 1) button = child;
        return true;
      }, IntPtr.Zero);
      if (edit == IntPtr.Zero || button == IntPtr.Zero) { windows.Add("MissingSaveControls"); return true; }
      IntPtr result;
      if (SendMessageTimeout(edit, 0x000C, IntPtr.Zero, path, 2, 1200, out result) == IntPtr.Zero || result == IntPtr.Zero) {
        windows.Add("FileNameNotSet"); return true;
      }
      submitted = PostMessage(hwnd, 0x0111, new IntPtr(1), button);
      return !submitted;
    }, IntPtr.Zero);
    return submitted ? "Saved" : string.Join(",", windows.ToArray());
  }
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int command);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] private static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  public static int HitTest(IntPtr hwnd, int x, int y) {
    IntPtr result;
    var ok = SendMessageTimeout(hwnd, 0x0084, IntPtr.Zero, new IntPtr(((y & 0xffff) << 16) | (x & 0xffff)), 2, 1200, out result);
    return ok == IntPtr.Zero ? -1 : result.ToInt32();
  }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out Rect rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect rect);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out Rect rect, int size);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hgt, bool repaint);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
"@
[void][SmokeWindow]::SetProcessDPIAware()
if ($Action -eq 'Minimum') {
  $bounds = New-Object SmokeWindow+Rect
  [void][SmokeWindow]::GetWindowRect($hwnd, [ref]$bounds)
  if (-not [SmokeWindow]::MoveWindow($hwnd, $bounds.Left, $bounds.Top, 400, 320, $true)) { throw 'Could not resize smoke window' }
  try {
    Start-Sleep -Milliseconds 300
    $min = New-Object SmokeWindow+Rect
    [void][SmokeWindow]::GetClientRect($hwnd, [ref]$min)
    $scale = [SmokeWindow]::GetDpiForWindow($hwnd) / 96.0
    "{0}x{1} DIP" -f [Math]::Round(($min.Right - $min.Left) / $scale), [Math]::Round(($min.Bottom - $min.Top) / $scale)
  } finally {
    [void][SmokeWindow]::MoveWindow($hwnd, $bounds.Left, $bounds.Top, ($bounds.Right - $bounds.Left), ($bounds.Bottom - $bounds.Top), $true)
  }
} elseif ($Action -eq 'Controls') {
  $bounds = New-Object SmokeWindow+Rect
  [void][SmokeWindow]::GetWindowRect($hwnd, [ref]$bounds)
  $hit = [SmokeWindow]::HitTest($hwnd, ($bounds.Left + 350), ($bounds.Top + 18))
  [void][SmokeWindow]::ShowWindow($hwnd, 3)
  $max = [SmokeWindow]::IsZoomed($hwnd)
  [void][SmokeWindow]::ShowWindow($hwnd, 6)
  $min = [SmokeWindow]::IsIconic($hwnd)
  [void][SmokeWindow]::ShowWindow($hwnd, 9)
  if ([SmokeWindow]::IsZoomed($hwnd)) { [void][SmokeWindow]::ShowWindow($hwnd, 9) }
  "Native window: caption hit $hit; maximize $max; minimize $min; restored $(-not [SmokeWindow]::IsIconic($hwnd) -and -not [SmokeWindow]::IsZoomed($hwnd))"
} elseif ($Action -eq 'Capture') {
  if (-not [IO.Path]::IsPathRooted($Destination)) { throw 'Capture path must be absolute' }
  [void][SmokeWindow]::SetForegroundWindow($hwnd)
  Start-Sleep -Milliseconds 250
  $area = New-Object SmokeWindow+Rect
  if ([SmokeWindow]::DwmGetWindowAttribute($hwnd, 9, [ref]$area, 16) -ne 0) { throw 'No visible DWM bounds' }
  Add-Type -AssemblyName System.Drawing
  $bmp = New-Object Drawing.Bitmap (($area.Right - $area.Left), ($area.Bottom - $area.Top))
  $g = [Drawing.Graphics]::FromImage($bmp)
  try {
    if ([SmokeWindow]::GetForegroundWindow() -eq $hwnd) {
      $g.CopyFromScreen($area.Left, $area.Top, 0, 0, $bmp.Size)
      if ([SmokeWindow]::GetForegroundWindow() -ne $hwnd) { throw 'Workbench lost foreground; capture discarded' }
    } else {
      $dc = $g.GetHdc()
      try { if (-not [SmokeWindow]::PrintWindow($hwnd, $dc, 3)) { throw 'Cannot capture workbench' } }
      finally { $g.ReleaseHdc($dc) }
    }
    $caption = $bmp.GetPixel(($bmp.Width - 130), 18)
    if ($caption.ToArgb() -eq 0 -or ($caption.R -eq 0 -and $caption.G -eq 0 -and $caption.B -eq 0)) { throw 'No visible workbench pixels' }
    $bmp.Save($Destination, [Drawing.Imaging.ImageFormat]::Png)
    "Native caption sample: #{0:X2}{1:X2}{2:X2}" -f $caption.R, $caption.G, $caption.B
  } finally { $g.Dispose(); $bmp.Dispose() }
} elseif ($Action -eq 'SaveOriginal') {
  if (-not [IO.Path]::IsPathRooted($Destination)) { throw 'Save path must be absolute' }
  $end = [DateTime]::UtcNow.AddSeconds(8)
  do {
    $state = [SmokeWindow]::AcceptSaveDialog($Owner, $Destination)
    if ($state -eq 'Saved') { return }
    Start-Sleep -Milliseconds 180
  } while ([DateTime]::UtcNow -lt $end)
  throw "WorkBench Save As dialog could not be automated ($state)"
} else {
  Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
  $root = [Windows.Automation.AutomationElement]::RootElement
  function Get-TrayChildren {
    $bars = $root.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition) |
      Where-Object { $_.Current.ClassName -in 'Shell_TrayWnd','TopLevelWindowForOverflowXamlIsland','NotifyIconOverflowWindow' }
    foreach ($bar in $bars) {
      $bar.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
    }
  }
  $controls = Get-TrayChildren
  $found = $controls | Where-Object { $_.Current.Name -like 'Live 2D Nano*' } | Select-Object -First 1
  if (-not $found) {
    $overflow = $controls | Where-Object {
      $_.Current.Name -match 'Show hidden icons|显示隐藏.{0,3}图标' -or $_.Current.AutomationId -eq 'SystemTrayIconOverflowButton'
    } | Select-Object -First 1
    if ($overflow) {
      $invoke = $null
      if ($overflow.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
        $invoke.Invoke()
        try {
          Start-Sleep -Milliseconds 400
          $found = Get-TrayChildren | Where-Object { $_.Current.Name -like 'Live 2D Nano*' } | Select-Object -First 1
        } finally { $invoke.Invoke() }
      }
    }
  }
  if ($found) { 'PASS Windows notification area exposes the Live 2D Nano tray item' }
  else { 'UNVERIFIED tray: icon not exposed in the current Windows Shell accessibility tree' }
}
