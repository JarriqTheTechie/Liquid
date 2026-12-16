param(
    [Parameter(Mandatory)][ValidateSet('resize','resizeClient','close','dialog','watch','cancel','state','bounds','screens','topmost')][string]$Action,
    [Parameter(Mandatory)][int]$StudioProcessId,
    [string]$DialogTitle,
    [string]$Selection,
    [int]$Width, [int]$Height, [int]$Left, [int]$Top,
    [string]$WindowTitle
)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class StudioNative {
    public delegate bool Visit(IntPtr hwnd, IntPtr parameter);
    [DllImport("user32")] public static extern bool EnumWindows(Visit visit,IntPtr arg);
    [DllImport("user32")] public static extern bool EnumChildWindows(IntPtr parent,Visit visit,IntPtr arg);
    [DllImport("user32")] public static extern int GetDlgCtrlID(IntPtr hwnd);
    [DllImport("user32")] public static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32")] static extern IntPtr GetDlgItem(IntPtr hwnd,int id);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr hwnd,int msg,IntPtr wp,string text);
    [DllImport("user32")] public static extern int GetWindowThreadProcessId(IntPtr hwnd,out int id);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,StringBuilder value,int size);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,StringBuilder value,int size);
    [DllImport("user32")] public static extern bool PostMessage(IntPtr hwnd,int msg,IntPtr wp,IntPtr lp);
    [DllImport("user32")] public static extern bool SetWindowPos(IntPtr hwnd,IntPtr sibling,int x,int y,int w,int h,int flags);
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; }
    [StructLayout(LayoutKind.Sequential)] struct Track { public Point Reserved,MaxSize,MaxPosition,Min,Max; }
    [DllImport("user32",EntryPoint="SendMessageW")] static extern IntPtr GetSizing(IntPtr hwnd,int msg,IntPtr wp,ref Track info);
    public static int[] Minimum(IntPtr hwnd) {
        var info=new Track();GetSizing(hwnd,0x24,IntPtr.Zero,ref info);return new int[]{info.Min.X,info.Min.Y};
    }
    [DllImport("user32")] static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
    [DllImport("user32")] static extern bool GetClientRect(IntPtr hwnd,out Rect rect);
    [DllImport("user32")] static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
    [DllImport("user32")] public static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32")] static extern bool ShowWindow(IntPtr hwnd,int command);
    public static bool SizeClient(IntPtr hwnd,int width,int height) {
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        if(IsZoomed(hwnd)) ShowWindow(hwnd,9);
        Rect outer,client;
        if(!GetWindowRect(hwnd,out outer)||!GetClientRect(hwnd,out client)) return false;
        double scale=GetDpiForWindow(hwnd)/96.0;
        return SetWindowPos(hwnd,IntPtr.Zero,0,0,(int)Math.Round(width*scale)+outer.Right-outer.Left-client.Right,
            (int)Math.Round(height*scale)+outer.Bottom-outer.Top-client.Bottom,6);
    }
    public static IntPtr Dialog(int owner,string caption) {
        IntPtr found=IntPtr.Zero;
        EnumWindows(delegate(IntPtr hwnd,IntPtr arg) {
            int pid;GetWindowThreadProcessId(hwnd,out pid);
            if(pid!=owner) return true;
            var name=new StringBuilder(255);GetClassName(hwnd,name,255);
            var title=new StringBuilder(255);GetWindowText(hwnd,title,255);
            if(name.ToString()=="#32770" && IsWindowVisible(hwnd) &&
                    (String.IsNullOrEmpty(caption) || title.ToString()==caption)){found=hwnd;return false;}
            return true;
        },IntPtr.Zero);
        return found;
    }
    public static string Caption(IntPtr hwnd) {
        var title=new StringBuilder(512);GetWindowText(hwnd,title,512);return title.ToString();
    }
    public static string AcceptCaption(IntPtr hwnd) { return Caption(GetDlgItem(hwnd,1)); }
    public static IntPtr Window(int owner,string caption) {
        IntPtr found=IntPtr.Zero;
        EnumWindows(delegate(IntPtr hwnd,IntPtr arg) {
            int pid; GetWindowThreadProcessId(hwnd,out pid);
            if(pid==owner && IsWindowVisible(hwnd) && Caption(hwnd)==caption) {found=hwnd;return false;}
            return true;
        },IntPtr.Zero);
        return found;
    }
    public static int[] Bounds(IntPtr hwnd) {
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        Rect r; if(!GetWindowRect(hwnd,out r))throw new Exception("Window bounds unavailable");
        return new int[]{r.Left,r.Top,r.Right-r.Left,r.Bottom-r.Top};
    }
    public static IntPtr FileNameEdit(IntPtr dialog) {
        IntPtr found=IntPtr.Zero;
        EnumChildWindows(dialog,delegate(IntPtr hwnd,IntPtr arg) {
            var name=new StringBuilder(255);GetClassName(hwnd,name,255);
            if(name.ToString()!="Edit") return true;
            for(IntPtr node=hwnd;node!=dialog && node!=IntPtr.Zero;node=GetParent(node)){
                int id=GetDlgCtrlID(node);
                if(id==1001 || id==1148 || id==1152){found=hwnd;return false;}
            }
            return true;
        },IntPtr.Zero);
        return found;
    }
}
'@
$process = Get-Process -Id $StudioProcessId
if ($Action -eq 'watch') {
    [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
    $previous = [IntPtr]::Zero
    while (-not $process.HasExited) {
        $current = [StudioNative]::Dialog($StudioProcessId,$null)
        if ($current -ne [IntPtr]::Zero -and $current -ne $previous) {
            [Console]::WriteLine((@{title=[StudioNative]::Caption($current);button=[StudioNative]::AcceptCaption($current)} | ConvertTo-Json -Compress))
        }
        $previous = $current
        Start-Sleep -Milliseconds 150
    }
    exit
}
if ($Action -eq 'screens') {
    Add-Type -AssemblyName System.Windows.Forms
    $areas = @([System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
        @{primary=$_.Primary;x=$_.WorkingArea.X;y=$_.WorkingArea.Y;width=$_.WorkingArea.Width;height=$_.WorkingArea.Height}
    })
    ConvertTo-Json -InputObject $areas -Compress
    exit
}
$main = [IntPtr]::Zero
$titles = if ($WindowTitle) { @($WindowTitle) } else { @('Liquid','Liquid Studio','Liquidation Studio') }
foreach ($caption in $titles) {
    $main = [StudioNative]::Window($StudioProcessId,$caption)
    if ($main -ne [IntPtr]::Zero) { break }
}
if ($Action -in @('state','bounds','topmost','close','resize','resizeClient') -and $main -eq [IntPtr]::Zero) {
    throw "Studio window '$WindowTitle' was unavailable."
}
if ($Action -eq 'state') {
    $bounds = [StudioNative]::Bounds($main)
    @{handle=$main.ToInt64().ToString();min=[StudioNative]::Minimum($main);x=$bounds[0];y=$bounds[1];width=$bounds[2];height=$bounds[3];
      focused=($main -eq [StudioNative]::GetForegroundWindow());maximized=[StudioNative]::IsZoomed($main);
      minimized=[StudioNative]::IsIconic($main)} | ConvertTo-Json -Compress
    exit
}
if ($Action -eq 'bounds') {
    $null = [StudioNative]::Bounds($main)
    if (-not [StudioNative]::SetWindowPos($main,0,$Left,$Top,$Width,$Height,4)) {throw 'Could not place Studio window.'}
    exit
}
if ($Action -eq 'topmost') {
    $order = if ($Selection -eq 'on') {-1} else {-2}
    if (-not [StudioNative]::SetWindowPos($main,$order,0,0,0,0,3)) {throw 'Could not set window z-order.'}
    if ($Selection -eq 'on') {$null = [StudioNative]::SetForegroundWindow($main)}
    exit
}
if ($Action -eq 'close') {
    if (-not [StudioNative]::PostMessage($main,0x10,0,0)) { throw 'Could not close the test window.' }
    exit
}
if ($Action -eq 'resizeClient') {
    if (-not [StudioNative]::SizeClient($main,$Width,$Height)) {throw 'Could not resize Studio client area.'}
    exit
}
if ($Action -eq 'resize') {
    if (-not [StudioNative]::SetWindowPos($main,0,0,0,$Width,$Height,6)) {
        throw 'Could not resize the test window.'
    }
    exit
}
$limit = [DateTime]::UtcNow.AddSeconds(30)
do {
    $hwnd = [StudioNative]::Dialog($StudioProcessId,$DialogTitle)
    if ($hwnd -ne [IntPtr]::Zero) {
        if ($Action -eq 'cancel') {
            $null = [StudioNative]::PostMessage($hwnd,0x111,[IntPtr]2,[IntPtr]::Zero)
            exit
        }
        $field = [StudioNative]::FileNameEdit($hwnd)
        if ($field -ne [IntPtr]::Zero) {
            $null = [StudioNative]::SendMessage($field,0x0c,[IntPtr]::Zero,$Selection)
            if (-not [StudioNative]::PostMessage($hwnd,0x111,[IntPtr]1,[IntPtr]::Zero)) {
                throw 'Could not accept the file selection.'
            }
            if (Test-Path -LiteralPath $Selection -PathType Container) {
                # A typed absolute folder may first navigate the picker into that folder.
                Start-Sleep -Milliseconds 650
                if ([StudioNative]::Dialog($StudioProcessId,$DialogTitle) -eq $hwnd) {
                    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
                    $dialog = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
                    $navigationLimit = [DateTime]::UtcNow.AddSeconds(15)
                    do {
                        if ([StudioNative]::Dialog($StudioProcessId,$DialogTitle) -ne $hwnd) { exit }
                        $children = $dialog.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
                        $atTarget = $children | Where-Object { ([string]$_.Current.Name).EndsWith($Selection,[StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
                        if (-not $atTarget) { Start-Sleep -Milliseconds 200 }
                    } while (-not $atTarget -and [DateTime]::UtcNow -lt $navigationLimit)
                    if (-not $atTarget) {throw "The directory picker did not navigate to '$Selection'."}
                    $null = [StudioNative]::PostMessage($hwnd,0x111,[IntPtr]1,[IntPtr]::Zero)
                }
            }
            exit
        }
    }
    Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $limit)
if ($hwnd -ne [IntPtr]::Zero) {
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    $dialog = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
    $fields=$dialog.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
    $fields | Where-Object {$_.Current.ControlType.ProgrammaticName -like '*Edit' } |
        ForEach-Object { Write-Error -ErrorAction Continue ("Dialog field: "+$_.Current.Name+" "+$_.Current.AutomationId+" "+$_.Current.ClassName) }
}
throw "Studio did not show its native dialog '$DialogTitle'."
