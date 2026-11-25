import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const agentDir = path.join(repoRoot, 'agent');

const readAgentFile = (name) => fs.readFileSync(path.join(agentDir, name), 'utf8');

function extractFunctionBody(source, fnName) {
  const re = new RegExp(`function\\s+${fnName}\\b[\\s\\S]*?\\n\\}`, 'm');
  const match = source.match(re);
  assert.ok(match, `Функцію ${fnName} не знайдено`);
  return match[0];
}

function hasPowerShell() {
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], {
      stdio: 'pipe',
      timeout: 5000,
    });
    return true;
  } catch {
    return false;
  }
}

test('agent.config.psd1 містить DPAPI-шлях, поля SHA-256 і не містить реального токена', () => {
  const cfg = readAgentFile('agent.config.psd1');
  assert.match(cfg, /TokenDpapiPath\s*=\s*'secrets\\agent-token\.dpapi'/);
  assert.match(cfg, /Token\s*=\s*'CHANGE_ME'/);
  assert.match(cfg, /SteamCmdZipSha256\s*=\s*''/);
  assert.match(cfg, /SteamCmdExeSha256\s*=\s*''/);

  const tokenMatches = [...cfg.matchAll(/^\s*Token\s*=\s*'([^']*)'/gm)];
  assert.equal(tokenMatches.length, 1);
  assert.equal(tokenMatches[0][1], 'CHANGE_ME');
});

test('C1: DPAPI LocalMachine та суворий ACL без Users на secrets', () => {
  const install = readAgentFile('install.ps1');
  const agent = readAgentFile('vade-agent.ps1');
  const rotate = readAgentFile('rotate-token.ps1');
  const rotateBat = readAgentFile('rotate-token.bat');

  assert.ok(rotateBat.includes('rotate-token.ps1'));

  for (const [name, src] of [
    ['install.ps1', install],
    ['vade-agent.ps1', agent],
    ['rotate-token.ps1', rotate],
  ]) {
    assert.match(src, /ProtectedData\]::Protect/, `${name}: очікується ProtectedData::Protect`);
    assert.match(src, /DataProtectionScope\]::LocalMachine/, `${name}: очікується DataProtectionScope::LocalMachine`);
    assert.match(src, /\/inheritance:r/, `${name}: очікується icacls /inheritance:r`);
    assert.match(src, /\*S-1-5-18:\(OI\)\(CI\)F/, `${name}: очікується доступ SYSTEM`);
    assert.match(src, /\*S-1-5-32-544:\(OI\)\(CI\)F/, `${name}: очікується доступ Administrators`);
    assert.match(src, /\/remove\s+'\*S-1-5-32-545'/, `${name}: очікується видалення прав Users на secrets`);
  }

  assert.match(agent, /ProtectedData\]::Unprotect/, 'vade-agent.ps1 має розшифровувати токен через Unprotect');
  assert.match(install, /\[string\]\$MasterSecret\s*=\s*''/, 'install.ps1 має підтримувати параметр -MasterSecret');
  assert.match(install, /vade-pc-v1:/, 'install.ps1 має деривувати токен із префіксом vade-pc-v1:');
  assert.match(rotate, /vade-pc-v1:/, 'rotate-token.ps1 має деривувати токен із префіксом vade-pc-v1:');

  // У install.ps1 Lock-SecretFolder має викликатися ПІСЛЯ Lock-Folder $Dest, щоб Users не успадкували RX
  const lockDestIdx = install.indexOf('Lock-Folder $Dest');
  const lockSecretsIdx = install.indexOf('Lock-SecretFolder $secretsDir');
  assert.ok(lockDestIdx !== -1 && lockSecretsIdx !== -1 && lockSecretsIdx > lockDestIdx);
});

test('C1: у vade-agent.ps1 -Probe відпрацьовує ПЕРШИМ до Import-AgentConfig', () => {
  const agent = readAgentFile('vade-agent.ps1');
  const tryIdx = agent.lastIndexOf('try {');
  assert.ok(tryIdx !== -1);
  const dispatch = agent.slice(tryIdx);

  const probeIdx = dispatch.indexOf('if ($Probe) { Invoke-Probe; return }');
  const serviceIdx = dispatch.indexOf('if ($Service) { Invoke-Service; return }');
  const importIdx = dispatch.indexOf('Import-AgentConfig');

  assert.ok(probeIdx !== -1, 'не знайдено гілку -Probe');
  assert.ok(serviceIdx !== -1, 'не знайдено гілку -Service');
  assert.ok(importIdx !== -1, 'не знайдено виклик Import-AgentConfig');
  assert.ok(probeIdx < serviceIdx && probeIdx < importIdx, '-Probe має йти до -Service та Import-AgentConfig');

  const invokeProbe = extractFunctionBody(agent, 'Invoke-Probe');
  assert.doesNotMatch(invokeProbe, /Import-AgentConfig|Get-AgentToken|agent-token\.dpapi/);
});

test('H2: верифікація SteamCMD (HTTPS URL, Authenticode Valve Corp., SHA-256)', () => {
  const install = readAgentFile('install.ps1');
  const agent = readAgentFile('vade-agent.ps1');
  const expectedUrl = 'https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip';

  for (const [name, src] of [
    ['install.ps1', install],
    ['vade-agent.ps1', agent],
  ]) {
    assert.ok(src.includes(expectedUrl), `${name}: має завантажувати SteamCMD по ${expectedUrl}`);
    assert.doesNotMatch(src, /http:\/\/steamcdn/i, `${name}: заборонено HTTP для SteamCMD`);
    assert.match(src, /Get-AuthenticodeSignature/, `${name}: обов'язкова перевірка Get-AuthenticodeSignature`);
    assert.match(src, /Valve Corp/, `${name}: перевірка видавця Valve Corp`);
    assert.match(src, /Get-FileHash\b[\s\S]*-Algorithm\s+SHA256/, `${name}: перевірка SHA-256`);
    assert.match(src, /SteamCmdZipSha256/, `${name}: підтримка SteamCmdZipSha256`);
    assert.match(src, /SteamCmdExeSha256/, `${name}: підтримка SteamCmdExeSha256`);
    assert.match(src, /Remove-Item\b[\s\S]*-Force/, `${name}: видалення невалідного бінарника`);
  }
});

test('H3 та N1: Test-SafeNoReparsePoint і валідація probe-*.json', () => {
  const agent = readAgentFile('vade-agent.ps1');

  const reparseFn = extractFunctionBody(agent, 'Test-SafeNoReparsePoint');
  assert.match(reparseFn, /ReparsePoint/);
  assert.match(reparseFn, /GetDirectoryName/);

  const probeFn = extractFunctionBody(agent, 'Get-ProbeInfo');
  assert.match(probeFn, /Test-SafeNoReparsePoint/);
  assert.match(probeFn, /4096/);
  assert.match(probeFn, /\^\[A-Za-z0-9_-\]\{1,32\}\$/);
  assert.match(probeFn, /TryParse/);
  assert.match(probeFn, /Clear-ControlChars[\s\S]*user/);
  assert.match(probeFn, /Clear-ControlChars[\s\S]*session/);
  assert.match(probeFn, /Clear-ControlChars[\s\S]*type/);

  const clearTempFn = extractFunctionBody(agent, 'Clear-Temp');
  assert.match(clearTempFn, /Test-SafeNoReparsePoint/);

  const clearSteamFn = extractFunctionBody(agent, 'Clear-SteamCache');
  assert.match(clearSteamFn, /Test-SafeNoReparsePoint/);

  const warmupFn = extractFunctionBody(agent, 'Update-ViaWarmup');
  assert.match(warmupFn, /Test-SafeNoReparsePoint/);

  // AGENT-01: перевірки ReparsePoint у Remove-PathSafe, INI/VDF/TextReplace та FileStream у Get-ProbeInfo
  const removePathFn = extractFunctionBody(agent, 'Remove-PathSafe');
  assert.match(removePathFn, /Test-SafeNoReparsePoint\s+\$parent/);
  assert.match(removePathFn, /Remove-TreeSafe/);

  const removeIniFn = extractFunctionBody(agent, 'Remove-IniSections');
  assert.match(removeIniFn, /Test-SafeNoReparsePoint\s+\$File/);

  const removeVdfFn = extractFunctionBody(agent, 'Remove-VdfBlocks');
  assert.match(removeVdfFn, /Test-SafeNoReparsePoint\s+\$File/);

  const clearLauncherFn = extractFunctionBody(agent, 'Clear-LauncherLogin');
  assert.match(clearLauncherFn, /Test-SafeNoReparsePoint\s+\$p/);

  assert.match(probeFn, /IO\.File\]::Open/);
});

test('H4 & AGENT-02: мінімізація привілеїв \\VADE\\Update, RemoteSigned у probe.vbs і secrets у .gitignore', () => {
  const install = readAgentFile('install.ps1');
  const readme = readAgentFile('README.md');
  const probeVbs = readAgentFile('probe.vbs');
  const agent = readAgentFile('vade-agent.ps1');
  const gitignore = fs.readFileSync(path.join(repoRoot, '.gitignore'), 'utf8');

  assert.match(install, /\[string\]\$UpdateUser\s*=\s*''/);
  assert.match(install, /\[switch\]\$AllowSystemUpdate/);
  assert.match(install, /if \(\$AllowSystemUpdate\)/);
  assert.match(install, /\[string\]\$ExecutionPolicy\s*=\s*'RemoteSigned'/);
  assert.match(install, /-RunLevel\s+Limited/);
  assert.doesNotMatch(probeVbs, /-ExecutionPolicy\s+Bypass/i);
  assert.doesNotMatch(extractFunctionBody(agent, 'Clear-UserCredentials'), /-ExecutionPolicy\s+Bypass/i);
  assert.match(gitignore, /agent\/secrets\//);
  const updateBlockMatch = install.match(/Register-ScheduledTask\s+-TaskPath\s+\$TaskPath\s+-TaskName\s+'Update'[\s\S]*?Out-Null/);
  assert.ok(updateBlockMatch, 'Не знайдено реєстрацію \\VADE\\Update');
  assert.doesNotMatch(
    updateBlockMatch[0],
    /-RunLevel\s+Highest/,
    'Реєстрація \\VADE\\Update для користувача не повинна містити -RunLevel Highest',
  );

  assert.match(readme, /DPAPI/i);
  assert.match(readme, /rotate-token/);
  assert.match(readme, /-UpdateUser/);
  assert.match(readme, /SteamCmdExeSha256/);
});

test('PowerShell 5.1 синтаксис усіх .ps1 та .psd1 файлів валідний', { skip: !hasPowerShell() }, () => {
  const targets = [
    path.join(agentDir, 'install.ps1'),
    path.join(agentDir, 'vade-agent.ps1'),
    path.join(agentDir, 'rotate-token.ps1'),
    path.join(agentDir, 'agent.config.psd1'),
  ];

  const psScript = `
    $ErrorActionPreference = 'Stop'
    $files = @(${targets.map((f) => `'${f.replace(/'/g, "''")}'`).join(', ')})
    foreach ($f in $files) {
      $tokens = $null
      $errors = $null
      [void][System.Management.Automation.Language.Parser]::ParseFile($f, [ref]$tokens, [ref]$errors)
      if ($errors -and $errors.Count -gt 0) {
        $msg = ($errors | ForEach-Object { "$($f):$($_.Extent.StartLineNumber): $($_.Message)" }) -join "; "
        throw $msg
      }
    }
    [void](Import-PowerShellDataFile -LiteralPath '${path.join(agentDir, 'agent.config.psd1').replace(/'/g, "''")}')
    Write-Output 'PARSE_OK'
  `;

  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], {
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.match(out, /PARSE_OK/);
});
