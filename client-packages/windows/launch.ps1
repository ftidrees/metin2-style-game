# Three Kingdoms launcher: opens the game as an app window (Edge/Chrome --app).
$cfg = Join-Path $PSScriptRoot 'config.txt'
$url = 'http://127.0.0.1:8080'
if (Test-Path $cfg) {
  foreach ($line in Get-Content $cfg) {
    if ($line -match '^\s*SERVER_URL\s*=\s*(\S+)') { $url = $Matches[1] }
  }
}
$browsers = @(
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
)
$browser = $browsers | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($browser) {
  Start-Process $browser -ArgumentList "--app=$url", "--window-size=1280,800"
} else {
  Start-Process $url
}
