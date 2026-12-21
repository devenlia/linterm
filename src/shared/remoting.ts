import { z } from 'zod'
import { baseName, REMOTE_NAME } from './actions'

/**
 * Windows actions over PowerShell Remoting (WinRM).
 *
 * LinTerm does not speak WinRM itself: on Windows clients it starts the Windows PowerShell of
 * this computer with a fixed launcher (REMOTING_LAUNCHER, passed with -EncodedCommand) and sends
 * the request as JSON over the standard input. Passwords, scripts and parameter values never
 * appear on a command line or in a local file.
 *
 * The launcher:
 * 1. opens a PSSession to the host (Negotiate: Kerberos in a domain, otherwise NTLM),
 * 2. creates a temporary working folder there and copies the attached files into it (Copy-Item -ToSession),
 * 3. writes the script into it and runs it in a separate Windows PowerShell process
 *    (-ExecutionPolicy Bypass, UTF-8 output), with the variables in its environment,
 * 4. passes the output on as it arrives, removes the folder and exits with the exit code of the script.
 *
 * Once the session is open, the launcher prints a marker with a random tag (like the markers of the SSH runner).
 */

/** File name of the script in the working folder on the host */
export const REMOTING_SCRIPT_FILE = 'linterm-action.ps1'

/** Fixed messages the launcher prints (translated by the main process) */
export interface RemotingMessages {
  /** Printed after the error when the connection could not be opened */
  connectFailed: string
}

export const RemotingRequestSchema = z.object({
  host: z.string(),
  port: z.number().int().min(0).max(65535),
  useSsl: z.boolean(),
  /** Empty: the Windows account of the user who runs LinTerm (single sign-on in a domain) */
  username: z.string(),
  password: z.string(),
  script: z.string(),
  /** Local file paths and their names in the working folder */
  files: z.array(z.object({ path: z.string(), name: z.string().regex(REMOTE_NAME) })),
  vars: z.record(z.string(), z.string()),
  tag: z.string().regex(/^[A-Za-z0-9]+$/),
  messages: z.object({ connectFailed: z.string() }),
  /** Tests only: run everything on this computer instead of a PSSession */
  local: z.boolean().optional()
})
export type RemotingRequest = z.infer<typeof RemotingRequestSchema>

/** Markers in the output of the launcher */
export function remotingMarkers(tag: string): { connected: string } {
  return { connected: `[[linterm-connected:${tag}]]` }
}

/** Builds the request; attached files keep their file name in the working folder. */
export function remotingRequest(r: Omit<RemotingRequest, 'files'> & { files: readonly string[] }): RemotingRequest {
  return { ...r, files: r.files.map((path) => ({ path, name: baseName(path) })) }
}

/**
 * PowerShell code that runs before the script (in the launcher and in the desktop copy). Expects the script
 * path in $__ltFile and the names of the variables in $__ltNames, whose values are in the environment.
 * Makes every variable available as a PowerShell variable too ($Server as well as $env:Server), and collects
 * in $__ltArgs the values for parameters that the script declares in its param() block, to be passed with
 * splatting (& $__ltFile @__ltArgs). Switch and Boolean parameters and empty values keep the default of the
 * script. Must not contain quotes: the launcher puts it into a single-quoted string.
 */
export const SCRIPT_VARIABLES_SETUP = [
  'foreach ($__ltName in $__ltNames) { try { Set-Variable -Name $__ltName -Value ([Environment]::GetEnvironmentVariable($__ltName)) -Scope Global -ErrorAction Stop } catch { } }',
  '$__ltArgs = @{}',
  'try { $__ltParams = (Get-Command -Name $__ltFile -ErrorAction Stop).Parameters } catch { $__ltParams = $null }',
  'if ($__ltParams) { foreach ($__ltName in $__ltNames) { $__ltValue = [Environment]::GetEnvironmentVariable($__ltName); $__ltParam = $__ltParams[$__ltName]; ' +
    'if ($__ltParam -and $__ltValue -and -not $__ltParam.SwitchParameter -and $__ltParam.ParameterType -ne [bool]) { $__ltArgs[$__ltParam.Name] = $__ltValue } } }',
  'Remove-Variable -Name __ltName, __ltValue, __ltParam, __ltParams -ErrorAction SilentlyContinue'
].join('; ')

/**
 * The launcher (PowerShell 5.1 and 7). Reads the request from the standard input.
 * Exit codes: that of the script; 1 if the script could not be started; 255 if the connection failed.
 */
export const REMOTING_LAUNCHER = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
# Read the request as UTF-8 bytes (the console input encoding of Windows PowerShell is the OEM code page)
$stdin = [Console]::OpenStandardInput()
$buffer = New-Object System.IO.MemoryStream
$stdin.CopyTo($buffer)
$req = [System.Text.Encoding]::UTF8.GetString($buffer.ToArray()) | ConvertFrom-Json
$tag = [string]$req.tag
$vars = @{}
foreach ($p in $req.vars.PSObject.Properties) { $vars[$p.Name] = [string]$p.Value }

function Write-Item($item) {
  if ($item -is [System.Management.Automation.ErrorRecord]) { [Console]::Error.WriteLine($item.ToString()) }
  elseif ($null -ne $item) { [Console]::Out.WriteLine([string]$item) }
}

$prepare = {
  param($tag)
  $ErrorActionPreference = 'Stop'
  $dir = Join-Path ([System.IO.Path]::GetTempPath()) ('linterm-action.' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $dir | Out-Null
  [string]$dir
  [string][System.IO.Path]::DirectorySeparatorChar
}

$run = {
  param($dir, $script, $vars, $scriptName)
  $file = Join-Path $dir $scriptName
  [System.IO.File]::WriteAllText($file, $script, (New-Object System.Text.UTF8Encoding($true)))
  foreach ($k in $vars.Keys) { [Environment]::SetEnvironmentVariable($k, [string]$vars[$k], 'Process') }
  Set-Location -LiteralPath $dir
  if ($PSVersionTable.PSEdition -eq 'Core') {
    $exe = Join-Path $PSHOME $(if ($IsWindows) { 'pwsh.exe' } else { 'pwsh' })
  } else {
    $exe = Join-Path $PSHOME 'powershell.exe'
  }
  # The script runs in its own process that writes UTF-8 (read back as UTF-8, whatever the code page of
  # the host). All its streams go to the standard output, formatted as in a console.
  # The variables are also PowerShell variables and parameters of the script (see SCRIPT_VARIABLES_SETUP)
  $names = (@($vars.Keys) | ForEach-Object { "'" + ([string]$_).Replace("'", "''") + "'" }) -join ','
  $inner = 'try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }; ' +
    '$__ltFile = ''' + $file.Replace("'", "''") + '''; $__ltNames = @(' + $names + '); ' +
    '${SCRIPT_VARIABLES_SETUP}; ' +
    '$global:LASTEXITCODE = 0; try { & $__ltFile @__ltArgs 2>&1 | Out-String -Stream -Width 300 } ' +
    'catch { $_ | Out-String -Stream -Width 300; exit 1 }; exit $LASTEXITCODE'
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exe
  $psi.Arguments = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($inner))
  $psi.WorkingDirectory = $dir
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
  # Everything the script writes is in the standard output; the error output only carries progress
  # records of PowerShell itself, which are read and dropped
  $psi.RedirectStandardError = $true
  $proc = [System.Diagnostics.Process]::Start($psi)
  $null = $proc.StandardError.ReadToEndAsync()
  while ($null -ne ($line = $proc.StandardOutput.ReadLine())) { $line }
  $proc.WaitForExit()
  [string]$proc.ExitCode
}

$cleanup = {
  param($dir)
  Set-Location -LiteralPath ([System.IO.Path]::GetTempPath())
  Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
}

$session = $null
if (-not $req.local) {
  try {
    $options = @{ ComputerName = [string]$req.host; ErrorAction = 'Stop' }
    if ($req.port -gt 0) { $options.Port = [int]$req.port }
    if ($req.useSsl) { $options.UseSSL = $true }
    if ([string]$req.username) {
      $secure = ConvertTo-SecureString ([string]$req.password) -AsPlainText -Force
      $options.Credential = New-Object System.Management.Automation.PSCredential([string]$req.username, $secure)
    }
    $session = New-PSSession @options
  } catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    [Console]::Error.WriteLine([string]$req.messages.connectFailed)
    exit 255
  }
}
[Console]::Out.WriteLine("[[linterm-connected:$tag]]")

function Invoke-Step($block, $arguments) {
  if ($session) { Invoke-Command -Session $session -ScriptBlock $block -ArgumentList $arguments }
  else { & $block @arguments }
}

$code = 1
$dir = $null
try {
  $prepared = @(Invoke-Step $prepare @($tag))
  $dir = [string]$prepared[0]
  $sep = [string]$prepared[1]
  foreach ($f in $req.files) {
    $target = $dir + $sep + [string]$f.name
    if ($session) { Copy-Item -LiteralPath ([string]$f.path) -Destination $target -ToSession $session }
    else { Copy-Item -LiteralPath ([string]$f.path) -Destination $target }
  }
  $last = $null
  Invoke-Step $run @($dir, [string]$req.script, $vars, '${REMOTING_SCRIPT_FILE}') | ForEach-Object {
    if ($null -ne $last) { Write-Item $last }
    $last = $_
  }
  $parsed = 0
  if ($null -ne $last -and $last -isnot [System.Management.Automation.ErrorRecord] -and [int]::TryParse([string]$last, [ref]$parsed)) { $code = $parsed }
  else { Write-Item $last }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  $code = 1
} finally {
  if ($dir) { try { Invoke-Step $cleanup @($dir) | Out-Null } catch { } }
  if ($session) { Remove-PSSession $session -ErrorAction SilentlyContinue }
}
exit $code
`

/** Value for powershell.exe -EncodedCommand (Base64 of UTF-16LE) */
export function encodePowerShell(source: string): string {
  const bytes = new Uint8Array(source.length * 2)
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i)
    bytes[i * 2] = c & 0xff
    bytes[i * 2 + 1] = c >> 8
  }
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** Arguments for the PowerShell of this computer that runs the launcher */
export function remotingLauncherArgs(): string[] {
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShell(REMOTING_LAUNCHER)]
}

/* ------------------------------------------------------------------ */
/* Fallback: copy the action to the remote desktop                    */
/* ------------------------------------------------------------------ */

/** Starter that runs the action when double-clicked on the remote desktop */
export const DESKTOP_START_FILE = 'run.cmd'
export const DESKTOP_RUN_FILE = 'run.ps1'

/** PowerShell string literal in single quotes */
export function psQuote(s: string): string {
  return `'${s.replace(/['‘’‚‛]/g, (c) => c + c)}'`
}

/** Folder name for the copied action: its name with only safe characters */
export function desktopFolderName(actionName: string): string {
  const safe = actionName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60)
  return `LinTerm-${safe || 'action'}`
}

/** A secret parameter that the copied action asks for when it starts on the remote desktop */
export interface DesktopSecret {
  name: string
  /** Text before the hidden input, e.g. "Cmk secret ($CMK_SECRET)" */
  prompt: string
  required: boolean
}

/** Fixed texts of the secret prompt (translated by the main process) */
export interface DesktopSecretMessages {
  /** Printed once before the first prompt */
  intro: string
  /** Printed when a required value was left empty; the prompt is repeated */
  required: string
  /** Printed when the script runs without a console, so no value can be entered; the script then stops */
  noConsole: string
}

/**
 * Asks for the secret values with hidden input and sets them in the environment of this process only.
 * The values are never written to a file.
 */
function secretPrompts(secrets: readonly DesktopSecret[], m: DesktopSecretMessages): string[] {
  if (secrets.length === 0) return []
  return [
    `if (-not [Environment]::UserInteractive -or [Console]::IsInputRedirected) { [Console]::Error.WriteLine(${psQuote(m.noConsole)}); exit 1 }`,
    `Write-Host ${psQuote(m.intro)} -ForegroundColor Yellow`,
    'function __ltReadSecret([string]$Prompt, [bool]$Required) {',
    '  while ($true) {',
    '    $secure = Read-Host -AsSecureString -Prompt $Prompt',
    '    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)',
    '    try { $value = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }',
    '    if ($value -or -not $Required) { return [string]$value }',
    `    Write-Host ${psQuote(m.required)} -ForegroundColor Red`,
    '  }',
    '}',
    ...secrets.map((s) => `[Environment]::SetEnvironmentVariable(${psQuote(s.name)}, (__ltReadSecret ${psQuote(s.prompt)} $${s.required ? 'true' : 'false'}), 'Process')`)
  ]
}

/**
 * Generated files of the copied action (next to the attached files): the script, a wrapper that sets the
 * variables and runs it, and a starter for double-clicking. Secret parameter values are never part of them:
 * the wrapper asks for them when it starts.
 */
export function desktopFiles(
  script: string,
  vars: Record<string, string>,
  secrets: readonly DesktopSecret[] = [],
  messages?: DesktopSecretMessages
): { name: string; text: string }[] {
  if (secrets.length > 0 && !messages) throw new Error('Messages for the secret prompt are missing')
  const run = [
    '# Generated by LinTerm: sets the variables of the action and runs its script.',
    'Set-Location -LiteralPath $PSScriptRoot',
    ...(messages ? secretPrompts(secrets, messages) : []),
    ...Object.entries(vars).map(([k, v]) => `[Environment]::SetEnvironmentVariable(${psQuote(k)}, ${psQuote(v)}, 'Process')`),
    `$__ltFile = Join-Path $PSScriptRoot ${psQuote(REMOTING_SCRIPT_FILE)}`,
    `$__ltNames = @(${[...Object.keys(vars), ...secrets.map((s) => s.name)].map(psQuote).join(', ')})`,
    SCRIPT_VARIABLES_SETUP,
    '& $__ltFile @__ltArgs',
    'exit $LASTEXITCODE',
    ''
  ].join('\r\n')
  const start = [
    '@echo off',
    'rem Generated by LinTerm: runs the action with Windows PowerShell.',
    `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0${DESKTOP_RUN_FILE}"`,
    'echo.',
    'echo Exit code: %ERRORLEVEL%',
    'pause',
    ''
  ].join('\r\n')
  return [
    { name: DESKTOP_START_FILE, text: start },
    { name: DESKTOP_RUN_FILE, text: '﻿' + run },
    { name: REMOTING_SCRIPT_FILE, text: '﻿' + script.replace(/\r?\n/g, '\r\n') }
  ]
}

/**
 * Removes serialized progress records from the error output of Windows PowerShell. With redirected output,
 * powershell.exe writes them as "#< CLIXML" followed by an <Objs …>…</Objs> block (e.g. "Preparing
 * modules for first use"). Text can arrive in pieces, so a possible start of such a block is held back.
 */
export class ClixmlFilter {
  private pending = ''

  constructor(private readonly emit: (text: string) => void) {}

  push(data: string): void {
    let s = this.pending + data
    this.pending = ''
    let out = ''
    for (;;) {
      const header = s.indexOf('#< CLIXML')
      const objs = s.indexOf('<Objs')
      const start = [header, objs].filter((i) => i !== -1).sort((a, b) => a - b)[0]
      if (start === undefined) break
      out += s.slice(0, start)
      s = s.slice(start)
      if (s.startsWith('#< CLIXML')) {
        const nl = s.indexOf('\n')
        if (nl === -1) {
          this.pending = s
          s = ''
          break
        }
        s = s.slice(nl + 1)
        continue
      }
      const end = s.indexOf('</Objs>')
      if (end === -1) {
        this.pending = s
        s = ''
        break
      }
      s = s.slice(end + '</Objs>'.length)
    }
    // A possible start of a marker at the end
    for (const m of ['#< CLIXML', '<Objs']) {
      for (let n = Math.min(m.length - 1, s.length); n > 0; n--) {
        if (s.endsWith(m.slice(0, n))) {
          this.pending = s.slice(s.length - n) + this.pending
          s = s.slice(0, s.length - n)
          break
        }
      }
    }
    out += s
    if (out) this.emit(out)
  }

  /** Emits what was held back (an unfinished block is dropped) */
  flush(): void {
    const p = this.pending
    this.pending = ''
    if (p && !p.startsWith('#< CLIXML') && !p.startsWith('<Objs')) this.emit(p)
  }
}
