import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ActionDefSchema,
  actionPlatform,
  detectPowerShellVars,
  undefinedScriptVars,
  validateAction,
  windowsSystemInfoTemplate,
  WINDOWS_RESERVED_NAMES,
  type ActionDef
} from '@shared/actions'
import {
  ClixmlFilter,
  desktopFiles,
  desktopFolderName,
  encodePowerShell,
  psQuote,
  REMOTING_LAUNCHER,
  REMOTING_SCRIPT_FILE,
  DESKTOP_RUN_FILE,
  DESKTOP_START_FILE
} from '@shared/remoting'
import { sessionStatuses } from '@shared/connStatus'
import { RemotingRunner } from '../../src/main/actions/RemotingRunner'
import { isWindows, onPath } from '../support/platform'

describe('Windows actions: definition', () => {
  it('loads actions from older files as Unix actions and keeps the platform of Windows actions', () => {
    const old = ActionDefSchema.parse({ id: 'a', name: 'A', script: 'echo', files: [], params: [], sudo: false })
    expect(old.platform).toBeUndefined()
    expect(actionPlatform(old)).toBe('unix')
    expect(actionPlatform(ActionDefSchema.parse({ ...old, platform: 'windows' }))).toBe('windows')
    // Unknown values do not drop the action
    expect(actionPlatform(ActionDefSchema.parse({ ...old, platform: 'amiga' }))).toBe('unix')
  })

  it('reserves the names of the files that LinTerm adds, case-insensitively', () => {
    expect([...WINDOWS_RESERVED_NAMES].sort()).toEqual([DESKTOP_RUN_FILE, DESKTOP_START_FILE, REMOTING_SCRIPT_FILE].sort())
    const base = { name: 'x', script: 'Get-Date', files: [] as string[], params: [], platform: 'windows' as const }
    expect(validateAction({ ...base, files: ['C:\\Temp\\Run.cmd'] })).toMatch(/reserved/)
    expect(validateAction({ ...base, files: ['C:\\a\\Setup.msi', 'C:\\b\\setup.msi'] })).toMatch(/Two files/)
    // On Unix hosts the names are different files and not reserved
    expect(validateAction({ ...base, platform: undefined, files: ['/a/run.cmd', '/b/Run.cmd'] })).toBeNull()
    expect(validateAction(windowsSystemInfoTemplate('x'))).toBeNull()
  })

  it('detects environment variables that a PowerShell script reads but does not set', () => {
    const script = [
      '<# $env:IN_BLOCK_COMMENT #>',
      '# $env:IN_COMMENT',
      '$env:SET_HERE = 1',
      'Write-Output $env:TARGET_VERSION ${env:SHARE_PATH} $env:SET_HERE $env:COMPUTERNAME $env:LINTERM_HOST $env:lower',
      'if ($env:TARGET_VERSION -eq $env:MODE) { }'
    ].join('\n')
    expect(detectPowerShellVars(script).map((v) => v.name)).toEqual(['TARGET_VERSION', 'SHARE_PATH', 'lower', 'MODE'])
    const action: Pick<ActionDef, 'script' | 'params' | 'platform'> = { script, params: [{ name: 'MODE', label: '', default: '' }], platform: 'windows' }
    expect(undefinedScriptVars(action).map((v) => v.name)).toEqual(['TARGET_VERSION', 'SHARE_PATH', 'lower'])
  })

  it('detects param() parameters and PowerShell variables that the script reads but does not set', () => {
    const script = [
      '[CmdletBinding()]',
      'param(',
      '  [Parameter(Mandatory = $true)][string]$Server,',
      "  [string]$Site = 'main',",
      '  [int]$Port = 8000,',
      '  [switch]$Force',
      ')',
      '# $InComment',
      "Write-Output 'single $InSingleQuotes'",
      'if (-not $AgentUser) { $AgentUser = Read-Host "User" }',
      '$out = Join-Path $env:TEMP "agent-$Server.log"',
      'foreach ($item in $Items) { Write-Output "$item $_ $PSScriptRoot $true" }',
      'function Test-It($arg) { param() ; $arg }',
      '$sb = { param($inner) $inner + $Outer }',
      '$count++',
      'Write-Output "$Server $Site $Port $out $LINTERM_HOST $ErrorActionPreference $Count"'
    ].join('\n')
    expect(detectPowerShellVars(script)).toEqual([
      { name: 'Server' },
      { name: 'Site', default: 'main' },
      { name: 'Port', default: '8000' },
      { name: 'Force' },
      { name: 'AgentUser' },
      { name: 'Items' },
      { name: 'Outer' }
    ])
  })

  it('does not show a session as connected because of a Windows action tab', () => {
    const statuses = sessionStatuses([{ kind: 'remoting', sessionId: 's1', status: 'ready' }])
    expect(statuses.has('s1')).toBe(false)
  })
})

describe('Windows actions: launcher and desktop copy', () => {
  it('drops progress records that Windows PowerShell writes as CLIXML, also when split', () => {
    const progress = '#< CLIXML\r\n<Objs Version="1.1.0.1"><Obj S="progress"><AV>Preparing modules for first use.</AV></Obj></Objs>'
    const text = `before\r\n${progress}error: access denied\r\n<Obje is no block`
    for (const size of [1, 3, 7, 1000]) {
      let out = ''
      const f = new ClixmlFilter((t) => (out += t))
      for (let i = 0; i < text.length; i += size) f.push(text.slice(i, i + size))
      f.flush()
      expect(out).toBe('before\r\nerror: access denied\r\n<Obje is no block')
    }
  })

  it('encodes PowerShell for -EncodedCommand as Base64 of UTF-16LE', () => {
    const src = "Write-Output 'ä €'"
    expect(Buffer.from(encodePowerShell(src), 'base64').toString('utf16le')).toBe(src)
  })

  it('quotes PowerShell strings', () => {
    expect(psQuote("it's")).toBe("'it''s'")
    expect(psQuote('a\u2019b')).toBe("'a\u2019\u2019b'")
    expect(psQuote('$x `y "z"')).toBe('\'$x `y "z"\'')
  })

  it('names the copied folder after the action with safe characters only', () => {
    expect(desktopFolderName('Install updates: “all”')).toBe('LinTerm-Install-updates-all')
    expect(desktopFolderName('../..')).toBe('LinTerm-action')
    expect(desktopFolderName('Überprüfung')).toBe('LinTerm-Uberprufung')
  })

  it('writes the variables into the wrapper as quoted literals and adds a starter', () => {
    const files = desktopFiles('Write-Output $env:MODE\nexit 3', { MODE: "a'b $(Get-Date)", LINTERM_HOST: 'host.example.com' })
    expect(files.map((f) => f.name)).toEqual([DESKTOP_START_FILE, DESKTOP_RUN_FILE, REMOTING_SCRIPT_FILE])
    const run = files.find((f) => f.name === DESKTOP_RUN_FILE)!.text
    expect(run).toContain("[Environment]::SetEnvironmentVariable('MODE', 'a''b $(Get-Date)', 'Process')")
    expect(run).toContain(`$__ltFile = Join-Path $PSScriptRoot '${REMOTING_SCRIPT_FILE}'`)
    expect(run).toContain("$__ltNames = @('MODE', 'LINTERM_HOST')")
    expect(run).toContain('& $__ltFile @__ltArgs')
    expect(files.find((f) => f.name === REMOTING_SCRIPT_FILE)!.text).toBe('\uFEFFWrite-Output $env:MODE\r\nexit 3')
    expect(files.find((f) => f.name === DESKTOP_START_FILE)!.text).toContain(`-File "%~dp0${DESKTOP_RUN_FILE}"`)
  })

  it('asks for secret values on the remote desktop instead of copying them', () => {
    const files = desktopFiles('Write-Output $env:TOKEN', { MODE: 'a' }, [{ name: 'TOKEN', prompt: "Token ($TOKEN) it's", required: true }], desktopMessages)
    const run = files.find((f) => f.name === DESKTOP_RUN_FILE)!.text
    expect(run).toContain('Read-Host -AsSecureString')
    expect(run).toContain("[Environment]::SetEnvironmentVariable('TOKEN', (__ltReadSecret 'Token ($TOKEN) it''s' $true), 'Process')")
    expect(run).toContain("$__ltNames = @('MODE', 'TOKEN')")
    // The prompt comes before the script runs
    expect(run.indexOf('__ltReadSecret')).toBeLessThan(run.indexOf('& $__ltFile'))
    expect(() => desktopFiles('x', {}, [{ name: 'TOKEN', prompt: 'T', required: true }])).toThrow()
  })
})

const desktopMessages = { intro: 'Enter the secret values.', required: 'A value is required.', noConsole: 'No console window.' }

/** PowerShell to run the launcher with: Windows PowerShell on Windows, otherwise PowerShell 7 if installed */
const powershell = isWindows
  ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  : onPath('pwsh')
    ? 'pwsh'
    : null

/** The run without a PSSession (tests only), which runs the same launcher steps on this computer */
describe.skipIf(!powershell)('Windows actions: launcher with a real PowerShell', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'linterm-remoting-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  async function runAction(action: ActionDef, opts: { params?: Record<string, string>; secrets?: Record<string, string>; password?: string } = {}) {
    let output = ''
    let onSuccess = 0
    const exit = new Promise<number | null>((resolve) => {
      const runner = new RemotingRunner({
        powershell: () => powershell,
        local: true,
        output: (_pane, data) => (output += data),
        onExit: (_pane, code) => resolve(code)
      })
      void runner
        .run({
          paneId: 'p1',
          action,
          params: opts.params ?? {},
          secrets: opts.secrets,
          folder: ['Customers', 'Web'],
          session: { id: 's1', name: 'win-01', host: 'win-01.example.com' },
          login: async () => ({ ok: true, value: { username: 'EXAMPLE\\alice', password: opts.password ?? '', onSuccess: () => onSuccess++ } })
        })
        .then((r) => {
          if (!r.ok) resolve(-1)
        })
    })
    const code = await exit
    return { code, output, onSuccess }
  }

  const tempFolders = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith('linterm-action.'))

  it('runs the script with attached files, parameters and variables and returns its exit code', async () => {
    const attached = join(dir, 'data.txt')
    writeFileSync(attached, 'attached content\n')
    const before = tempFolders()
    const action: ActionDef = {
      id: 'a1',
      name: 'Check',
      description: '',
      script: [
        'Write-Output "mode=$env:MODE"',
        'Write-Output "host=$env:LINTERM_HOST folder=$env:LINTERM_FOLDER user=$env:LINTERM_USER"',
        'Write-Output (Get-Content ./data.txt)',
        'Write-Output "token=$env:TOKEN"',
        'Write-Output "umlaut=äöü"',
        'exit 7'
      ].join('\n'),
      files: [attached],
      params: [
        { name: 'MODE', label: 'Mode', default: 'fast' },
        { name: 'TOKEN', label: 'Token', default: '', secret: true }
      ],
      sudo: false,
      platform: 'windows'
    }
    const r = await runAction(action, { params: { MODE: `it's "x" $(no)` }, secrets: { TOKEN: 'top-secret-value' }, password: 'pw-12345' })
    expect(r.code).toBe(7)
    expect(r.output).toContain(`mode=it's "x" $(no)`)
    expect(r.output).toContain('host=win-01.example.com folder=Customers/Web user=EXAMPLE\\alice')
    expect(r.output).toContain('attached content')
    expect(r.output).toContain('umlaut=äöü')
    // Secret values are masked, the marker is removed, lines end with CR LF for the terminal
    expect(r.output).toContain('token=***')
    expect(r.output).not.toContain('top-secret-value')
    expect(r.output).not.toContain('linterm-connected')
    expect(r.output).not.toMatch(/[^\r]\n/)
    expect(r.onSuccess).toBe(1)
    // The working folder is removed again
    expect(tempFolders().filter((n) => !before.includes(n))).toEqual([])
  }, 60_000)

  it('passes parameters as param() arguments and as PowerShell variables', async () => {
    const action: ActionDef = {
      id: 'a4',
      name: 'Params',
      description: '',
      script: [
        "param([string]$Server = 'default.example.com', [int]$Port = 1, [string]$Mode = 'keep', [switch]$Force)",
        'Write-Output "server=$Server port=$($Port + 1) mode=$Mode force=$Force site=$Site env=$env:Site host=$LINTERM_HOST"'
      ].join('\n'),
      files: [],
      params: [
        { name: 'Server', label: 'Server', default: '' },
        { name: 'Port', label: 'Port', default: '' },
        { name: 'Mode', label: 'Mode', default: '' },
        { name: 'Force', label: 'Force', default: '' },
        { name: 'Site', label: 'Site', default: '' }
      ],
      sudo: false,
      platform: 'windows'
    }
    const r = await runAction(action, { params: { Server: "srv'01.example.com", Port: '8080', Mode: '', Force: 'yes', Site: 'main' } })
    expect(r.code).toBe(0)
    expect(r.output).toContain("server=srv'01.example.com port=8081 mode=keep force=False site=main env=main host=win-01.example.com")
  }, 60_000)

  it('does not run without a value for a required parameter', async () => {
    const action: ActionDef = {
      id: 'a5',
      name: 'Required',
      description: '',
      script: 'Write-Output "server=$Server"',
      files: [],
      params: [{ name: 'Server', label: 'Server', default: '', required: true }],
      sudo: false,
      platform: 'windows'
    }
    expect((await runAction(action, { params: { Server: '' } })).code).toBe(-1)
  }, 60_000)

  it('shows errors of the script and returns 0 when it ends normally', async () => {
    const action: ActionDef = {
      id: 'a2',
      name: 'Errors',
      description: '',
      script: "Write-Error 'something failed'\nWrite-Output 'after'",
      files: [],
      params: [],
      sudo: false,
      platform: 'windows'
    }
    const r = await runAction(action)
    expect(r.code).toBe(0)
    expect(r.output).toContain('something failed')
    expect(r.output).toContain('after')
  }, 60_000)

  it('reports a missing attached file before starting PowerShell', async () => {
    const action: ActionDef = { id: 'a3', name: 'Missing', description: '', script: 'Get-Date', files: [join(dir, 'nope.msi')], params: [], sudo: false, platform: 'windows' }
    const runner = new RemotingRunner({ powershell: () => powershell, local: true, output: () => undefined, onExit: () => undefined })
    const r = await runner.run({ paneId: 'p', action, params: {}, session: { id: 's', name: 'n', host: 'h' }, login: async () => ({ ok: true, value: { username: '', password: '' } }) })
    expect(r.ok).toBe(false)
  })
})

describe('Windows actions: without PowerShell Remoting', () => {
  it('explains that PowerShell Remoting needs Windows', async () => {
    const runner = new RemotingRunner({ powershell: () => null, output: () => undefined, onExit: () => undefined })
    const action = windowsSystemInfoTemplate('x')
    const r = await runner.run({ paneId: 'p', action, params: {}, session: { id: 's', name: 'n', host: 'h' }, login: async () => ({ ok: true, value: { username: '', password: '' } }) })
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/only use on Windows/) })
  })

  it('stops the copied action before the script runs when secret values cannot be entered', () => {
    if (!powershell) return
    const files = desktopFiles('Write-Output "script ran"', { MODE: 'a' }, [{ name: 'TOKEN', prompt: 'Token', required: true }], desktopMessages)
    const dir = mkdtempSync(join(tmpdir(), 'linterm-desktop-'))
    for (const f of files) writeFileSync(join(dir, f.name), f.text)
    // Redirected input stands for a run without a console window
    let code = 0
    let out: string
    try {
      out = execFileSync(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(dir, DESKTOP_RUN_FILE)], { input: 'secret\n', stdio: 'pipe', env: { ...process.env, POWERSHELL_TELEMETRY_OPTOUT: '1' } }).toString()
    } catch (err) {
      const e = err as { status: number; stdout: Buffer; stderr: Buffer }
      code = e.status
      out = e.stdout.toString() + e.stderr.toString()
    }
    rmSync(dir, { recursive: true, force: true })
    expect(code).toBe(1)
    expect(out).toContain('No console window.')
    expect(out).not.toContain('script ran')
  })

  it('has a launcher that the installed PowerShell can parse', () => {
    if (!powershell) return
    const out = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', '$null = [ScriptBlock]::Create([Console]::In.ReadToEnd()); "ok"'], {
      input: REMOTING_LAUNCHER
    }).toString()
    expect(out.trim()).toBe('ok')
  })
})
