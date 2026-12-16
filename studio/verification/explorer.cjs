// Confirm the project's folder action reached Explorer with the exported launcher selected.
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {shell} = require('./tauri.cjs');
async function assertSelected(file) {
  const command = [
    "$ErrorActionPreference='Stop'",
    "$shellApp=New-Object -ComObject Shell.Application",
    "$deadline=[DateTime]::UtcNow.AddSeconds(12)",
    "do { foreach($window in $shellApp.Windows()) {",
    "  try { $selected=@($window.Document.SelectedItems() | ForEach-Object { $_.Path })",
    "    if($selected -contains $env:STUDIO_EXPECTED_LAUNCHER){$window.Quit();exit 0} } catch {}",
    "}; Start-Sleep -Milliseconds 150 } while([DateTime]::UtcNow -lt $deadline)",
    "throw 'Explorer did not select the exported launcher.'"
  ].join('\n');
  await promisify(execFile)(shell,['-NoProfile','-NonInteractive','-Command',command],
    {env:{...process.env,STUDIO_EXPECTED_LAUNCHER:file},windowsHide:true,timeout:16000});
}
module.exports={assertSelected};
