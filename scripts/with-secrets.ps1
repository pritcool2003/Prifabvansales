<#
  Runs a command with secrets loaded from the user's secret store (M4.2.2). Nothing is printed.
  Store: %USERPROFILE%\.vansales-secrets\<NAME>.dpapi  (Windows DPAPI: readable only by this Windows user on this machine).
  Usage:  powershell -File scripts\with-secrets.ps1 npm run dev
          powershell -File scripts\with-secrets.ps1 npm run server        (the supported API launch; see server/launchGuard.js)
  Each <NAME>.dpapi becomes the environment variable NAME for the child process only. Variables already set are not overridden.
  Add a secret (value typed or piped, never on the command line):
          Read-Host -AsSecureString "JWT_SECRET" | ConvertFrom-SecureString | Set-Content "$env:USERPROFILE\.vansales-secrets\JWT_SECRET.dpapi"
#>
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Command)
$store = Join-Path $env:USERPROFILE '.vansales-secrets'
if (-not (Test-Path $store)) { Write-Error "Secret store $store not found"; exit 2 }
foreach ($f in Get-ChildItem $store -Filter '*.dpapi') {
  $name = [IO.Path]::GetFileNameWithoutExtension($f.Name)
  if ([Environment]::GetEnvironmentVariable($name)) { continue }
  $secure = (Get-Content $f.FullName -Raw).Trim() | ConvertTo-SecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { [Environment]::SetEnvironmentVariable($name, [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr), 'Process') }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}
if (-not $Command -or $Command.Count -eq 0) { Write-Error 'No command given'; exit 2 }
& $Command[0] @($Command | Select-Object -Skip 1)
exit $LASTEXITCODE
