# Встановлення VADE Agent на один ПК. Запускається з install.bat (з правами адміністратора).
param(
    [string]$Source = $PSScriptRoot,
    [string]$MasterSecret = '',
    [string]$Token = '',
    [string]$UpdateUser = '',
    [switch]$AllowSystemUpdate,
    # За замовчуванням RemoteSigned (працює з локальними/підписаними скриптами).
    # Можна передати -ExecutionPolicy AllSigned (з локальним сертифікатом) або Bypass як fallback.
    [ValidateSet('RemoteSigned', 'AllSigned', 'Bypass', 'Unrestricted')]
    [string]$ExecutionPolicy = 'RemoteSigned'
)

$ErrorActionPreference = 'Stop'
$Dest = 'C:\VadeAgent'
$TaskPath = '\VADE\'

function Step([string]$Text) { Write-Host ''; Write-Host $Text -ForegroundColor Cyan }
function Fail([string]$Text) { Write-Host $Text -ForegroundColor Red; Read-Host 'Enter — закрити'; exit 1 }

# Доступ: SYSTEM і адміністратори — повний, звичайні користувачі — лише читати й запускати.
# Інакше гравець міг би підмінити скрипт, який працює від SYSTEM.
function Lock-Folder([string]$Path) {
    & icacls.exe "$Path" /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' /T /C /Q | Out-Null
}

# Суворий ACL для папки секретів: ЛИШЕ SYSTEM і Administrators (без будь-яких прав для Users).
function Lock-SecretFolder([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { New-Item -ItemType Directory -Path $Path -Force | Out-Null }
    & icacls.exe "$Path" /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /T /C /Q | Out-Null
    & icacls.exe "$Path" /remove '*S-1-5-32-545' /T /C /Q 2>&1 | Out-Null
}

function Get-ResolvedPcId($Cfg) {
    $id = if ($Cfg.PcId) { [string]$Cfg.PcId } else { $env:COMPUTERNAME }
    $id = ($id -replace '[^A-Za-z0-9_-]', '-')
    if ($id.Length -gt 32) { $id = $id.Substring(0, 32) }
    return $id
}

function New-DerivedPcToken([string]$Master, [string]$PcId) {
    $hmac = New-Object System.Security.Cryptography.HMACSHA256
    try {
        $hmac.Key = [System.Text.Encoding]::UTF8.GetBytes($Master)
        $msg = [System.Text.Encoding]::UTF8.GetBytes("vade-pc-v1:$PcId")
        $hash = $hmac.ComputeHash($msg)
        return ([System.BitConverter]::ToString($hash)).Replace('-', '').ToLowerInvariant()
    } finally {
        $hmac.Dispose()
    }
}

function ConvertFrom-SecureToPlain([Security.SecureString]$Sec) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Protect-TokenToDpapi([string]$PlainToken, [string]$DpapiPath) {
    Add-Type -AssemblyName System.Security
    $dir = Split-Path -Path $DpapiPath -Parent
    Lock-SecretFolder $dir
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($PlainToken)
    try {
        $protected = [System.Security.Cryptography.ProtectedData]::Protect(
            $bytes,
            $null,
            [System.Security.Cryptography.DataProtectionScope]::LocalMachine
        )
        [System.IO.File]::WriteAllBytes($DpapiPath, $protected)
    } finally {
        [Array]::Clear($bytes, 0, $bytes.Length)
    }
}

function Reset-PlaintextTokenInConfig([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    $updated = [regex]::Replace($raw, "(?m)^(\s*Token\s*=\s*)(?:'[^']*'|`"[^`"]*`")", '${1}''CHANGE_ME''')
    if ($updated -ne $raw) {
        [System.IO.File]::WriteAllText($Path, $updated, (New-Object System.Text.UTF8Encoding($false)))
    }
}

function Get-SteamHashSetting($Cfg, [string]$Key) {
    if ($Cfg.Steam -and $Cfg.Steam.ContainsKey($Key) -and $Cfg.Steam[$Key]) {
        return ([string]$Cfg.Steam[$Key]).Trim().ToLowerInvariant()
    }
    if ($Cfg.ContainsKey($Key) -and $Cfg[$Key]) {
        return ([string]$Cfg[$Key]).Trim().ToLowerInvariant()
    }
    return ''
}

function Assert-SteamCmdVerified([string]$ExePath, [string]$ExpectedExeSha256) {
    if (-not (Test-Path -LiteralPath $ExePath)) { Fail "Не знайдено $ExePath після розпакування." }
    $sig = Get-AuthenticodeSignature -LiteralPath $ExePath
    $subj = if ($sig.SignerCertificate) { [string]$sig.SignerCertificate.Subject } else { '' }
    if ($sig.Status -ne 'Valid' -or $subj -notlike '*Valve Corp*') {
        Remove-Item -LiteralPath $ExePath -Force -ErrorAction SilentlyContinue
        Fail "Відхилено steamcmd.exe: невалідний цифровий підпис (Status=$($sig.Status), Subject='$subj'). Файл видалено."
    }
    $actualSha = (Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($ExpectedExeSha256) {
        if ($actualSha -ne $ExpectedExeSha256) {
            Remove-Item -LiteralPath $ExePath -Force -ErrorAction SilentlyContinue
            Fail "SHA-256 steamcmd.exe не збігається! Очікувано: $ExpectedExeSha256, фактично: $actualSha"
        }
        Write-Host "      SteamCMD exe перевірено (Valve Corp., SHA-256 збігся)."
    } else {
        Write-Host "      SteamCMD exe підпис: Valid (Valve Corp.) | SHA-256: $actualSha"
    }
}

Write-Host '=============================================' -ForegroundColor Cyan
Write-Host '   VADE Agent — встановлення на цей ПК' -ForegroundColor Cyan
Write-Host '=============================================' -ForegroundColor Cyan
Write-Host "Режим ExecutionPolicy: $ExecutionPolicy"

$cfgFile = Join-Path $Source 'agent.config.psd1'
if (-not (Test-Path -LiteralPath $cfgFile)) { Fail "Немає $cfgFile" }
try { $cfg = Import-PowerShellDataFile -LiteralPath $cfgFile } catch { Fail "Помилка в agent.config.psd1: $_" }

$pcId = Get-ResolvedPcId $cfg
$dpapiRel = if ($cfg.TokenDpapiPath) { [string]$cfg.TokenDpapiPath } else { 'secrets\agent-token.dpapi' }
$dpapiDest = if ([System.IO.Path]::IsPathRooted($dpapiRel)) { $dpapiRel } else { Join-Path $Dest $dpapiRel }
$secretsDir = Split-Path -Path $dpapiDest -Parent

$plainToken = ''
$legacyToken = if ($cfg.Token) { ([string]$cfg.Token).Trim() } else { '' }
if ($MasterSecret) {
    $plainToken = New-DerivedPcToken $MasterSecret.Trim() $pcId
    Write-Host "Токен для '$pcId' розраховано з MasterSecret (HMAC-SHA256)." -ForegroundColor Green
} elseif ($Token) {
    $plainToken = $Token.Trim()
} elseif ($legacyToken -and $legacyToken -ne 'CHANGE_ME') {
    Write-Host 'УВАГА: у agent.config.psd1 вказано відкритий Token — буде перенесено в DPAPI і очищено у копії конфігу.' -ForegroundColor Yellow
    $plainToken = $legacyToken
} elseif (-not (Test-Path -LiteralPath $dpapiDest)) {
    Write-Host "Секрет для ПК '$pcId' ще не збережено в DPAPI ($dpapiDest)." -ForegroundColor Yellow
    $mode = Read-Host 'Ввести [T]окен ПК вручну чи [M]asterSecret для розрахунку? (T/M)'
    $secInput = Read-Host 'Введіть секрет (ввід приховано)' -AsSecureString
    $rawInput = (ConvertFrom-SecureToPlain $secInput).Trim()
    if (-not $rawInput) { Fail 'Секрет не введено. Встановлення перервано.' }
    if ($mode -match '^[Mm]') {
        $plainToken = New-DerivedPcToken $rawInput $pcId
        Write-Host "Per-PC токен для '$pcId' обчислено з MasterSecret." -ForegroundColor Green
    } else {
        $plainToken = $rawInput
    }
}

$steam = if ($cfg.Steam) { $cfg.Steam } else { @{} }
$steamDir = if ($steam.SteamCmdDir) { [string]$steam.SteamCmdDir } else { 'C:\steamcmd' }
$steamUser = [string]$steam.User

# ---------------------------------------------------------------------
Step '[1/7] Зупиняю попередню версію (якщо є)'
foreach ($t in @('Agent', 'Probe', 'Update')) { try { Stop-ScheduledTask -TaskPath $TaskPath -TaskName $t -ErrorAction Stop } catch { } }
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*vade-agent.ps1*' -and $_.ProcessId -ne $PID } |
    ForEach-Object { & taskkill.exe /PID $_.ProcessId /T /F 2>&1 | Out-Null }

# ---------------------------------------------------------------------
Step "[2/7] Копіюю файли в $Dest та ізолюю секрет (DPAPI)"
New-Item -ItemType Directory -Path $Dest, "$Dest\state", "$Dest\state\probe", "$Dest\logs", $secretsDir -Force | Out-Null
$files = @('vade-agent.ps1', 'agent.config.psd1', 'install.ps1', 'rotate-token.ps1', 'probe.vbs', 'README.md') + @(Get-ChildItem -LiteralPath $Source -Filter *.bat | ForEach-Object { $_.Name })
if ((Resolve-Path $Source).Path.TrimEnd('\') -ne $Dest) {
    foreach ($f in $files) {
        $src = Join-Path $Source $f
        if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $Dest -Force }
    }
    # Ознаки Senet з іншого ПК (learn.bat) — можна покласти поруч з install.bat
    if (Test-Path -LiteralPath (Join-Path $Source 'senet-learned.psd1')) {
        Copy-Item -LiteralPath (Join-Path $Source 'senet-learned.psd1') -Destination "$Dest\state" -Force
        Write-Host '      Ознаки Senet скопійовано (senet-learned.psd1).'
    }
    # Збережені клубні входи лаунчерів (save-club-login.bat) — теж можна принести з іншого ПК
    if (Test-Path -LiteralPath (Join-Path $Source 'club-logins')) {
        Copy-Item -LiteralPath (Join-Path $Source 'club-logins') -Destination $Dest -Recurse -Force
        Write-Host '      Клубні входи лаунчерів скопійовано.'
    }
}
Lock-Folder $Dest
# Помічник у сесії гравця пише сюди час без миші/клавіатури
& icacls.exe "$Dest\state\probe" /grant '*S-1-5-32-545:(OI)(CI)M' /Q | Out-Null
if (Test-Path -LiteralPath "$Dest\club-logins") {
    & icacls.exe "$Dest\club-logins" /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /T /Q | Out-Null
}
# Папка secrets\ закрита ВІД УСІХ звичайних користувачів (лише SYSTEM і Administrators)
Lock-SecretFolder $secretsDir
if ($plainToken) {
    Protect-TokenToDpapi $plainToken $dpapiDest
    $plainToken = ''
    Write-Host "      Секрет зашифровано DPAPI LocalMachine -> $dpapiDest"
} else {
    Write-Host "      Використано існуючий DPAPI-секрет -> $dpapiDest"
}
Reset-PlaintextTokenInConfig (Join-Path $Dest 'agent.config.psd1')
if ($legacyToken -and $legacyToken -ne 'CHANGE_ME' -and ((Resolve-Path $Source).Path.TrimEnd('\') -ne $Dest)) {
    Write-Host "      НАГАДУВАННЯ: приберіть відкритий Token із вихідного $cfgFile на флешці!" -ForegroundColor Yellow
}

# ---------------------------------------------------------------------
Step "[3/7] SteamCMD ($steamDir)"
New-Item -ItemType Directory -Path $steamDir -Force | Out-Null
$steamcmd = Join-Path $steamDir 'steamcmd.exe'
$expectedZipSha = Get-SteamHashSetting $cfg 'SteamCmdZipSha256'
$expectedExeSha = Get-SteamHashSetting $cfg 'SteamCmdExeSha256'
if (-not (Test-Path -LiteralPath $steamcmd)) {
    Write-Host '      Завантажую SteamCMD по HTTPS…'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $zip = Join-Path $steamDir 'steamcmd.zip'
    # Завантажувати ТІЛЬКИ по HTTPS з офіційного CDN Valve
    Invoke-WebRequest 'https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip' -OutFile $zip -UseBasicParsing
    $zipSha = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($expectedZipSha) {
        if ($zipSha -ne $expectedZipSha) {
            Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
            Fail "SHA-256 steamcmd.zip не збігається! Очікувано: $expectedZipSha, фактично: $zipSha"
        }
        Write-Host "      SteamCMD zip SHA-256 перевірено."
    } else {
        Write-Host "      SteamCMD zip SHA-256 (аудит): $zipSha"
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $steamDir -Force
    Remove-Item -LiteralPath $zip -Force
}
Assert-SteamCmdVerified $steamcmd $expectedExeSha
Lock-Folder $steamDir
$hasSteamUpdate = @($cfg.Launchers | Where-Object { $_.Enabled -and $_.Update -eq 'steamcmd' }).Count -gt 0
if ($hasSteamUpdate -and $steamUser) {
    $ans = Read-Host "      Увійти в SteamCMD акаунтом '$steamUser' зараз? Потрібно при першому встановленні. (Y/N)"
    if ($ans -match '^[YyТт]') {
        Write-Host '      Введіть пароль Steam, потім код Steam Guard. Пароль при введенні не видно — це нормально.'
        & $steamcmd +login $steamUser +quit
    }
}

# ---------------------------------------------------------------------
Step '[4/7] Дозволяю ПК прокидатися для завдань'
& powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP RTCWAKE 1 2>&1 | Out-Null
& powercfg /setdcvalueindex SCHEME_CURRENT SUB_SLEEP RTCWAKE 1 2>&1 | Out-Null
& powercfg /setactive SCHEME_CURRENT 2>&1 | Out-Null

# ---------------------------------------------------------------------
Step '[5/7] Прибираю старе нічне завдання (club_night.bat) — агент робить його роботу'
foreach ($old in @('Club Night', 'Steam Night Update')) {
    if (Get-ScheduledTask -TaskName $old -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $old -Confirm:$false
        Write-Host "      Видалено завдання '$old'."
    }
}

# ---------------------------------------------------------------------
Step '[6/7] Створюю завдання Windows'
$ps = 'powershell.exe'
$script = "$Dest\vade-agent.ps1"
$forever = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew

# Агент: від SYSTEM, з увімкненням ПК, без обмеження часу, перезапуск при збої
$a = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -ExecutionPolicy $ExecutionPolicy -WindowStyle Hidden -File `"$script`" -Service" -WorkingDirectory $Dest
$p = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskPath $TaskPath -TaskName 'Agent' -Action $a -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $p -Settings $forever -Force | Out-Null
Write-Host "      \VADE\Agent — готово (SYSTEM, ExecutionPolicy=$ExecutionPolicy, з увімкненням ПК)"

# Помічник: у сесії будь-якого користувача, що увійшов у Windows, без прав адміністратора
$usersGroup = (New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-545').Translate([Security.Principal.NTAccount]).Value
$a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$Dest\probe.vbs`"" -WorkingDirectory $Dest
$p = New-ScheduledTaskPrincipal -GroupId $usersGroup -RunLevel Limited
Register-ScheduledTask -TaskPath $TaskPath -TaskName 'Probe' -Action $a -Trigger (New-ScheduledTaskTrigger -AtLogOn) -Principal $p -Settings $forever -Force | Out-Null
Write-Host '      \VADE\Probe — готово (при вході в Windows, RunLevel=Limited)'

# Оновлення: мінімізація привілеїв — бажано окремий непривілейований акаунт -UpdateUser, без RunLevel Highest
$a = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -ExecutionPolicy $ExecutionPolicy -WindowStyle Hidden -File `"$script`" -Update" -WorkingDirectory $Dest
$upd = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -WakeToRun -ExecutionTimeLimit (New-TimeSpan -Hours 8) -MultipleInstances IgnoreNew
$targetUpdateUser = if ($UpdateUser) {
    if ($UpdateUser -match '\\') { $UpdateUser } else { "$env:COMPUTERNAME\$UpdateUser" }
} else {
    "$env:USERDOMAIN\$env:USERNAME"
}
$ok = $false
for ($i = 1; ($i -le 3) -and (-not $ok); $i++) {
    $cred = Get-Credential -UserName $targetUpdateUser -Message "Пароль Windows для $targetUpdateUser. Під ним працюватиме оновлення ігор (без прав адміністратора)."
    if (-not $cred) { break }
    try {
        # Мінімальні права запису для Update-акаунта: лише логи, state і SteamCMD (без доступу до secrets\)
        if ($UpdateUser) {
            foreach ($wDir in @("$Dest\logs", "$Dest\state", $steamDir)) {
                if (Test-Path -LiteralPath $wDir) {
                    & icacls.exe "$wDir" /grant "${targetUpdateUser}:(OI)(CI)M" /Q 2>&1 | Out-Null
                }
            }
        }
        Register-ScheduledTask -TaskPath $TaskPath -TaskName 'Update' -Action $a -Settings $upd -User $cred.UserName `
            -Password $cred.GetNetworkCredential().Password -RunLevel Limited -Force -ErrorAction Stop | Out-Null
        $ok = $true
        Write-Host "      \VADE\Update — готово (користувач=$($cred.UserName), RunLevel=Limited, ExecutionPolicy=$ExecutionPolicy)"
    } catch { Write-Host '      Неправильний пароль або в облікового запису немає пароля. Ще раз.' -ForegroundColor Yellow }
}
if (-not $ok) {
    if ($AllowSystemUpdate) {
        $p = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
        Register-ScheduledTask -TaskPath $TaskPath -TaskName 'Update' -Action $a -Principal $p -Settings $upd -Force | Out-Null
        Write-Host "      \VADE\Update — увімкнено від SYSTEM (-AllowSystemUpdate, ExecutionPolicy=$ExecutionPolicy)." -ForegroundColor Yellow
    } else {
        Write-Host '      \VADE\Update — НЕ зареєстровано (немає пароля непривілейованого акаунта; мовчазний fallback на SYSTEM вимкнено).' -ForegroundColor Yellow
        Write-Host '      Створіть стандартного користувача (напр. VadeUpdater) і запустіть: install.ps1 -UpdateUser VadeUpdater' -ForegroundColor Yellow
        Write-Host '      Або для режиму з Warmup від SYSTEM явно передайте -AllowSystemUpdate.' -ForegroundColor Yellow
    }
}

# ---------------------------------------------------------------------
Step '[7/7] Запуск і перевірка'
Start-ScheduledTask -TaskPath $TaskPath -TaskName 'Agent'
Start-Process wscript.exe -ArgumentList "`"$Dest\probe.vbs`""
Start-Sleep -Seconds 8
& $ps -NoProfile -ExecutionPolicy $ExecutionPolicy -File $script -TestReport
Write-Host ''
& $ps -NoProfile -ExecutionPolicy $ExecutionPolicy -File $script -Status

Write-Host ''
Write-Host 'ГОТОВО. Агент працює і стартує сам з увімкненням ПК.' -ForegroundColor Green
Write-Host "Журнали: $Dest\logs   |   Стан зараз: status.bat"
if (-not (Test-Path -LiteralPath "$Dest\state\senet-learned.psd1") -and -not @($cfg.Senet.BusyProcesses + $cfg.Senet.FreeProcesses + $cfg.Senet.BusyWindows + $cfg.Senet.FreeWindows).Where({ $_ }).Count) {
    Write-Host ''
    Write-Host 'Наступний крок: запустіть learn.bat — агент навчиться розпізнавати сесію Senet.' -ForegroundColor Yellow
    Write-Host 'До того він вважає ПК зайнятим, коли запущена гра або хтось рухав мишею останні 10 хвилин.' -ForegroundColor Yellow
}
Read-Host 'Enter — закрити'
