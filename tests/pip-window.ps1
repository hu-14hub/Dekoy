param([int]$DesktopPid)
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PipWindow {
 [StructLayout(LayoutKind.Sequential)] public struct Rect {public int left,top,right,bottom;}
 [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr handle,out Rect rect);
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string cls,string title);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle,out uint pid);
 [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr handle,int index);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr handle,int msg,int wp,int lp);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr handle,int command);
}
'@
$zero=[IntPtr]::Zero
$shell=[PipWindow]::FindWindowEx($zero,$zero,'DekoyDesktop','DEKOY')
$player=[PipWindow]::FindWindowEx($shell,$zero,'DekoyPlayer','DEKOY playback')
[uint32]$owner=0
[void][PipWindow]::GetWindowThreadProcessId($player,[ref]$owner)
if (!$shell -or !$player -or $owner -ne $DesktopPid) {throw 'Missing test playback surface'}
function Wait-ForSurface([IntPtr]$parent,[bool]$floating) {
 for ($i=0;$i -lt 60;$i++) {
  Start-Sleep -Milliseconds 50
  $found=[PipWindow]::FindWindowEx($parent,$zero,'DekoyPlayer','DEKOY playback')
  if ($found -eq $player -and [PipWindow]::IsWindowVisible($player) -and
      [bool]([PipWindow]::GetWindowLong($player,-20) -band 8) -eq $floating) {return}
 }
 throw "Expected floating=$floating on the same visible HWND"
}
[void][PipWindow]::PostMessage($player,0x8006,0,0)
Wait-ForSurface $zero $true
[void][PipWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
$bounds=New-Object 'PipWindow+Rect'
if (![PipWindow]::GetClientRect($player,[ref]$bounds) -or $bounds.right -ne 480 -or $bounds.bottom -ne 270) {
 throw "Expected 480 x 270 PiP, got $($bounds.right) x $($bounds.bottom)"
}
[void][PipWindow]::ShowWindowAsync($shell,6)
Start-Sleep -Milliseconds 1200
Wait-ForSurface $zero $true
[void][PipWindow]::PostMessage($player,0x100,27,0)
Wait-ForSurface $shell $false
