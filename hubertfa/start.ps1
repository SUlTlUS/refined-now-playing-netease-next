$root = (Resolve-Path "$PSScriptRoot\..\..\HubertFA").Path
if (Get-NetTCPConnection -LocalPort 19764 -State Listen -ErrorAction SilentlyContinue) { return }
Start-Process -FilePath "$root\.venv\Scripts\python.exe" -ArgumentList '-X utf8 server.py' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardError "$root\rnp.log"
