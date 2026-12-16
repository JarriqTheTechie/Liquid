// Verify the operating system frame on an actual packaged or development Studio window.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');

const { values } = parseArgs({ options: {
  dev: { type: 'boolean' }, exe: { type: 'string' }, 'no-pointer': { type: 'boolean' },
} });

async function poll(check, message) {
  const deadline = Date.now() + 9000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 70));
  }
  throw Error(message);
}

function probeWindow(handle, options) {
  const ps = `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WindowProbe {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left,top,right,bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x,y; }
  [DllImport("user32")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect r);
  [DllImport("user32")] public static extern bool GetClientRect(IntPtr hwnd, out Rect r);
  [DllImport("user32")] public static extern bool ClientToScreen(IntPtr hwnd, ref Point p);
  [DllImport("user32")] static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32")] static extern bool GetCursorPos(out Point p);
  [DllImport("user32")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32")] static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  [DllImport("user32", EntryPoint="GetWindowLongW")] public static extern int GetStyle(IntPtr hwnd, int index);
  [DllImport("user32")] public static extern IntPtr GetSystemMenu(IntPtr hwnd, bool revert);
  [DllImport("user32")] public static extern int GetMenuState(IntPtr menu, uint id, uint flags);
  [DllImport("user32", EntryPoint="PostMessageW")] public static extern bool Post(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32", EntryPoint="SendMessageTimeoutW")] static extern IntPtr SendTimeout(
    IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);
  public static int Hit(IntPtr hwnd, int x, int y) {
    IntPtr result;
    if (SendTimeout(hwnd, 0x84, IntPtr.Zero, (IntPtr)((y << 16) | (x & 65535)), 2, 2000, out result) == IntPtr.Zero)
      throw new Exception("Studio did not answer WM_NCHITTEST.");
    return result.ToInt32();
  }
  public static Rect Drag(IntPtr hwnd, int x, int y, int dx, int dy) {
    Point old, start;
    if (GetAsyncKeyState(1) < 0 || !GetCursorPos(out old)) throw new Exception("The desktop pointer is in use.");
    start.x = x; start.y = y;
    // Do not inject a click if the Studio test window is obscured.
    if (GetAncestor(WindowFromPoint(start), 2) != hwnd) throw new Exception("The test window is obscured at the drag handle.");
    bool down = false;
    try {
      if (!SetCursorPos(x,y)) throw new Exception("Cannot position the pointer.");
      System.Threading.Thread.Sleep(60);
      if (GetAncestor(WindowFromPoint(start), 2) != hwnd) throw new Exception("Studio lost the drag handle.");
      mouse_event(2,0,0,0,UIntPtr.Zero); down = true;
      System.Threading.Thread.Sleep(120);
      if (GetForegroundWindow() != hwnd) throw new Exception("Studio did not own the foreground after pressing its verified drag handle.");
      for (int step = 1; step <= 6; step++) {
        SetCursorPos(x + dx * step / 6, y + dy * step / 6);
        System.Threading.Thread.Sleep(35);
      }
    }
    finally {
      if (down) mouse_event(4,0,0,0,UIntPtr.Zero);
      System.Threading.Thread.Sleep(70);
      SetCursorPos(old.x,old.y);
    }
    Rect after;
    if (!GetWindowRect(hwnd, out after)) throw new Exception("Cannot inspect resized window.");
    return after;
  }
}
'@
$null = [WindowProbe]::SetThreadDpiAwarenessContext([IntPtr](-4))
$window = [IntPtr]([long]${handle})
if (${options.command ?? 0}) {
  if (-not [WindowProbe]::Post($window, 0x112, [IntPtr]${options.command ?? 0}, [IntPtr]::Zero)) { throw "Could not send the system command." }
  'true'
  exit 0
}
$outer = New-Object WindowProbe+Rect
$client = New-Object WindowProbe+Rect
$origin = New-Object WindowProbe+Point
if (-not ([WindowProbe]::GetWindowRect($window,[ref]$outer) -and [WindowProbe]::GetClientRect($window,[ref]$client) -and [WindowProbe]::ClientToScreen($window,[ref]$origin))) { throw "Could not inspect Studio HWND." }
$style = [WindowProbe]::GetStyle($window,-16)
$scale = $client.right / ${options.width ?? 1}
$center = [int](($outer.left + $outer.right) / 2)
$titleY = [int](($outer.top + $origin.y) / 2)
$menu = [WindowProbe]::GetSystemMenu($window, $false)
$buttons = @()
for ($x = $outer.right - 10; $x -gt [Math]::Max($center,$outer.right - 220 * $scale); $x -= 6) {
  $buttons += [WindowProbe]::Hit($window,$x,$titleY)
}
$result = @{ caption = ($style -band 0xc00000); thick = ($style -band 0x40000)
  minMax = ($style -band 0x30000); titleInset = $origin.y - $outer.top
  captionHit = [WindowProbe]::Hit($window, $center, $titleY)
  contentHit = [WindowProbe]::Hit($window, $center, ($origin.y + 18))
  cornerHit = [WindowProbe]::Hit($window, ($outer.right - 3), ($outer.bottom - 3))
  captionButtons = $buttons | Select-Object -Unique
  menuItems = @(0xf020, 0xf030, 0xf120, 0xf060 | ForEach-Object { [WindowProbe]::GetMenuState($menu, $_, 0) })
}
if (${options.drag ? '$true' : '$false'}) {
  $moved = [WindowProbe]::Drag($window, $center, $titleY, 16, 12)
  $shrank = [WindowProbe]::Drag($window, ($moved.right - 3), ($moved.bottom - 3), -40, -32)
  $null = [WindowProbe]::Drag($window, ($shrank.right - 3), ($shrank.bottom - 3), (-380 * $scale), (-280 * $scale))
  $result.moveX = $moved.left - $outer.left
  $result.moveY = $moved.top - $outer.top
  $result.shrinkX = $moved.right - $shrank.right
  $result.shrinkY = $moved.bottom - $shrank.bottom
}
$result | ConvertTo-Json -Compress
`;
  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  try {
    const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', encoded],
      { encoding: 'utf8', stdio:['ignore','pipe','pipe'], windowsHide: true, timeout: 18000 });
    return JSON.parse(output);
  } catch (error) {
    throw Error(error.stderr?.trim() || 'The native Windows probe could not finish.');
  }
}

async function verify() {
  assert.equal(process.platform, 'win32', 'This verification checks Win32 frame styles and hit testing.');
  assert(!(values.dev && values.exe), 'Choose --dev or --exe.');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-window-'));
  const env = { ...process.env, STUDIO_CODEX: path.join(root, 'offline.exe') };
  const args = ['--user-data-dir=' + path.join(root, 'profile')];
  const executablePath = values.dev ? developmentExecutable() : path.resolve(values.exe ??
    path.join(__dirname, '../dist/Liquid-Windows-x64/Liquid.exe'));
  let app;
  try {
    app = await launchDesktop({ executablePath, args, env, timeout: 45000 });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(18000);
    await page.getByRole('button', {name:'Appearance', exact:true}).waitFor();
    const initial = await app.state(page);
    assert(initial.min[0] > 0 && initial.min[1] > 0, 'Native minimum track size is unavailable');
    const screens = await app.screens();
    const area = screens.find(bounds=>initial.x>=bounds.x&&initial.x<bounds.x+bounds.width) || screens[0];
    await app.setBounds(page,{x:area.x+5,y:area.y+5,width:Math.max(initial.min[0]+88,Math.min(1180,area.width-20)),
      height:Math.max(initial.min[1]+78,Math.min(760,area.height-20))});
    if (!values['no-pointer']) await app.topmost(page,true);
    const native = probeWindow(initial.handle, {
      width: await page.evaluate(() => innerWidth), drag: !values['no-pointer'],
    });
    assert.equal(native.caption, 0xc00000, 'The HWND needs a native Windows caption');
    assert.equal(native.thick, 0x40000, 'The HWND needs a native resizing border');
    assert.equal(native.minMax, 0x30000, 'Minimize and maximize must be available');
    assert(native.titleInset > 8, 'Expected space for the native caption above the editor');
    assert.equal(native.captionHit, 2, 'Title bar must hit-test as HTCAPTION');
    assert.equal(native.contentHit, 1, 'The Studio toolbar must be ordinary client content');
    assert.equal(native.cornerHit, 17, 'Bottom-right border must hit-test as HTBOTTOMRIGHT');
    for (const [hit, name] of [[8,'Minimize'],[9,'Maximize / Snap layouts'],[20,'Close']]) {
      assert(native.captionButtons.includes(hit), name + ' must be a native Windows hit target: ' + native.captionButtons);
    }
    assert(native.menuItems.every(state => state !== -1), 'System menu must include minimize, maximize, restore, and close');
    if (values['no-pointer']) {
      await app.window.resize(...initial.min);
    } else {
      assert(native.moveX > 4 && native.moveY > 3, 'Dragging the native caption must move Studio');
      assert(native.shrinkX > 12 && native.shrinkY > 10, 'Dragging the native border must resize Studio');
    }
    await app.topmost(page,false);
    await poll(async () => {
      const bounds = await app.state(page);
      return bounds.width === initial.min[0] && bounds.height === initial.min[1];
    }, 'The native window must reach its declared minimum size.');
    assert.equal(await page.locator('.window-menu,.window-edge').count(), 0);
    await page.getByRole('button', {name:'Appearance', exact:true}).click();
    await page.getByRole('button', {name:'Done', exact:true}).click();


    const systemCommand = command => probeWindow(initial.handle, {command});
    systemCommand(0xf030);
    await poll(async () => (await app.state(page)).maximized, 'System Maximize failed');
    systemCommand(0xf120);
    await poll(async () => !(await app.state(page)).maximized, 'System Restore failed');
    systemCommand(0xf020);
    await poll(async () => (await app.state(page)).minimized, 'System Minimize failed');
    systemCommand(0xf120);
    await poll(async () => !(await app.state(page)).minimized, 'System Restore after minimize failed');
    assert.deepEqual(errors, []);
    const closed = page.waitForEvent('close', { timeout: 10000 });
    systemCommand(0xf060);
    await closed;
    console.log('Verified the native Windows frame, caption and resize hit tests, system menu commands, minimum size, and toolbar input.');
    if (!values['no-pointer']) console.log('Verified native title bar movement and corner resizing with the desktop pointer.');
  } finally {
    if (app) await app.close().catch(() => {});
    if (path.dirname(fs.realpathSync(root)) === fs.realpathSync(os.tmpdir()))
      await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

verify().catch((error) => { console.error(error); process.exitCode = 1; });
