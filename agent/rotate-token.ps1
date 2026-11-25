# Ротація або первинне збереження токена VADE Agent у DPAPI LocalMachine.
# Запускати з правами адміністратора (або через rotate-token.bat).
[CmdletBinding()]
param(
    [string]$Root = 'C:\VadeAgent',
    [string]$ConfigPath = '',
    [string]$PcId = '',
    [string]$Token = '',
    [string]$MasterSecret = '',
    [switch]$RestartAgent
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $Root) -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'agent.config.psd1'))) {
    $Root = $PSScriptRoot
}
if (-not $ConfigPath) {
    $ConfigPath = Join-Path $Root 'agent.config.psd1'
}

function Test-SafeNoReparsePoint([string]$Path) {
    if (-not $Path) { return $false }
    try { $cur = [System.IO.Path]::GetFullPath($Path) } catch { return $false }
    if ($cur.Length -gt 3) { $cur = $cur.TrimEnd('\') }
    while ($cur) {
        if (Test-Path -LiteralPath $cur) {
            try {
                if ([System.IO.File]::GetAttributes($cur) -band [System.IO.FileAttributes]::ReparsePoint) { return $false }
            } catch { return $false }
        }
        $parent = [System.IO.Path]::GetDirectoryName($cur)
        if (-not $parent -or $parent -eq $cur) { break }
        $cur = $parent
    }
    return $true
}

function ConvertFrom-SecureToPlain([Security.SecureString]$Sec) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function New-DerivedPcToken([string]$Master, [string]$ResolvedPcId) {
    $hmac = New-Object System.Security.Cryptography.HMACSHA256
    try {
        $hmac.Key = [System.Text.Encoding]::UTF8.GetBytes($Master)
        $msg = [System.Text.Encoding]::UTF8.GetBytes("vade-pc-v1:$ResolvedPcId")
        $hash = $hmac.ComputeHash($msg)
        return ([System.BitConverter]::ToString($hash)).Replace('-', '').ToLowerInvariant()
    } finally {
        $hmac.Dispose()
    }
}

if (-not (Test-Path -LiteralPath $ConfigPath)) {
    throw "Не знайдено конфігурацію агента: $ConfigPath"
}
$cfg = Import-PowerShellDataFile -LiteralPath $ConfigPath

if (-not $PcId) {
    $PcId = if ($cfg.PcId) { [string]$cfg.PcId } else { $env:COMPUTERNAME }
}
$PcId = ($PcId -replace '[^A-Za-z0-9_-]', '-')
if ($PcId.Length -gt 32) { $PcId = $PcId.Substring(0, 32) }
if (-not $PcId) { throw 'Не вдалося визначити PcId.' }

$dpapiRel = if ($cfg.TokenDpapiPath) { [string]$cfg.TokenDpapiPath } else { 'secrets\agent-token.dpapi' }
$dpapiPath = if ([System.IO.Path]::IsPathRooted($dpapiRel)) { $dpapiRel } else { Join-Path $Root $dpapiRel }
$secretsDir = Split-Path -Path $dpapiPath -Parent

$plainToken = ''
if ($MasterSecret) {
    $plainToken = New-DerivedPcToken $MasterSecret.Trim() $PcId
    Write-Host "Розраховано per-PC токен для '$PcId' з MasterSecret (HMAC-SHA256)." -ForegroundColor Cyan
} elseif ($Token) {
    $plainToken = $Token.Trim()
} else {
    Write-Host "Ротація токена для ПК: $PcId" -ForegroundColor Cyan
    $mode = Read-Host 'Оберіть режим: [T] Ввести готовий токен ПК або [M] Розрахувати з MasterSecret? (T/M)'
    $sec = Read-Host 'Введіть секрет (ввід приховано)' -AsSecureString
    $raw = (ConvertFrom-SecureToPlain $sec).Trim()
    if (-not $raw) { throw 'Секрет не може бути порожнім.' }
    if ($mode -match '^[Mm]') {
        $plainToken = New-DerivedPcToken $raw $PcId
        Write-Host "Per-PC токен для '$PcId' обчислено з MasterSecret." -ForegroundColor Cyan
    } else {
        $plainToken = $raw
    }
}

if (-not $plainToken -or $plainToken -eq 'CHANGE_ME') {
    throw 'Неприпустимий токен (порожній або CHANGE_ME).'
}

if (-not (Test-SafeNoReparsePoint $secretsDir)) {
    throw "Виявлено небезпечний ReparsePoint на шляху: $secretsDir"
}
if (-not (Test-Path -LiteralPath $secretsDir)) {
    New-Item -ItemType Directory -Path $secretsDir -Force | Out-Null
}
if (-not (Test-SafeNoReparsePoint $secretsDir) -or -not (Test-SafeNoReparsePoint $dpapiPath)) {
    throw "Виявлено небезпечний ReparsePoint у папці секретів: $dpapiPath"
}

# Закриваємо ACL папки секретів: ЛИШЕ SYSTEM і Administrators (без Users)
& icacls.exe "$secretsDir" /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /T /C /Q | Out-Null
& icacls.exe "$secretsDir" /remove '*S-1-5-32-545' /T /C /Q 2>&1 | Out-Null

Add-Type -AssemblyName System.Security
$bytes = [System.Text.Encoding]::UTF8.GetBytes($plainToken)
try {
    $protected = [System.Security.Cryptography.ProtectedData]::Protect(
        $bytes,
        $null,
        [System.Security.Cryptography.DataProtectionScope]::LocalMachine
    )
    [System.IO.File]::WriteAllBytes($dpapiPath, $protected)
} finally {
    [Array]::Clear($bytes, 0, $bytes.Length)
    $plainToken = ''
}
Write-Host "Токен зашифровано DPAPI LocalMachine -> $dpapiPath" -ForegroundColor Green

# Очистити legacy plaintext Token у конфігу, якщо він там лишився
$rawCfg = [System.IO.File]::ReadAllText($ConfigPath, [System.Text.Encoding]::UTF8)
$updatedCfg = [regex]::Replace($rawCfg, "(?m)^(\s*Token\s*=\s*)(?:'[^']*'|`"[^`"]*`")", '${1}''CHANGE_ME''')
if ($updatedCfg -ne $rawCfg) {
    [System.IO.File]::WriteAllText($ConfigPath, $updatedCfg, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "Legacy-поле Token у $ConfigPath скинуто на 'CHANGE_ME'." -ForegroundColor Yellow
}

if ($RestartAgent) {
    try {
        Stop-ScheduledTask -TaskPath '\VADE\' -TaskName 'Agent' -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
        Start-ScheduledTask -TaskPath '\VADE\' -TaskName 'Agent' -ErrorAction Stop
        Write-Host 'Завдання \VADE\Agent перезапущено.' -ForegroundColor Green
    } catch {
        Write-Host "Не вдалося перезапустити \VADE\Agent (агент підхопить новий файл автоматично): $_" -ForegroundColor Yellow
    }
} else {
    Write-Host 'Агент автоматично підхопить оновлений DPAPI-токен при наступному звіті.'
}
