import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { builtinVars, MarkerFilter, missingParamsError, randomTag, SecretMasker, type ActionDef } from '@shared/actions'
import { ClixmlFilter, remotingLauncherArgs, remotingMarkers, remotingRequest } from '@shared/remoting'
import type { Result } from '@shared/types'
import { t } from '@shared/i18n'
import { expandHome } from '../ssh/SshManager'
import { readActionFiles } from './ActionRunner'

/** Sign-in for PowerShell Remoting */
export interface RemotingLogin {
  /** Empty: the Windows account that runs LinTerm */
  username: string
  password: string
  /** Called once the session to the host is open (e.g. to save an entered password) */
  onSuccess?: () => void
}

export interface RemotingRunnerDeps {
  /** Path of the PowerShell of this computer; null if actions over PowerShell Remoting are not possible here */
  powershell(): string | null
  /** Tests only: run the script on this computer instead of over a PSSession */
  local?: boolean
  output(paneId: string, data: string): void
  onExit(paneId: string, code: number | null, signal?: string): void
}

export interface RemotingRunRequest {
  paneId: string
  action: ActionDef
  params: Record<string, string>
  secrets?: Record<string, string>
  folder?: readonly string[]
  session: { id: string; name: string; host: string }
  /** Resolves the sign-in (may ask the user); called after the checks that need no input */
  login(signal: AbortSignal): Promise<Result<RemotingLogin>>
}

/** Port of PowerShell Remoting over HTTP; HTTPS is not offered yet */
export const WINRM_HTTP_PORT = 5985

/** Runs Windows actions over PowerShell Remoting with the PowerShell of this computer (see shared/remoting.ts). */
export class RemotingRunner {
  private readonly runs = new Map<string, { ctrl: AbortController; proc: ChildProcessWithoutNullStreams | null }>()

  constructor(private readonly deps: RemotingRunnerDeps) {}

  has(paneId: string): boolean {
    return this.runs.has(paneId)
  }

  /** Stop the run in this pane (tab closed, or Ctrl+C) */
  cancel(paneId: string): void {
    const run = this.runs.get(paneId)
    if (!run) return
    run.ctrl.abort()
    run.proc?.kill()
  }

  /** Input in the pane: only Ctrl+C is used (the script runs without input) */
  write(paneId: string, data: string): void {
    if (data.includes('\x03')) this.cancel(paneId)
  }

  async run(req: RemotingRunRequest): Promise<Result> {
    const { paneId, action } = req
    this.cancel(paneId)
    const exe = this.deps.powershell()
    if (!exe) return { ok: false, error: t('Windows actions run over PowerShell Remoting, which LinTerm can only use on Windows. Copy the action to the remote desktop instead.') }
    const files = await readActionFiles(action, false)
    if (!files.ok) return files
    const secretValues: string[] = []
    for (const p of action.params) {
      if (!p.secret) continue
      const v = req.secrets?.[p.name]
      if (v === undefined) return { ok: false, error: t('No value is available for the secret parameter “{name}”. Run the action again from the menu and enter the value.', { name: p.label || p.name }) }
      secretValues.push(v)
    }
    const missing = missingParamsError(action.params, req.params)
    if (missing) return { ok: false, error: missing }

    const ctrl = new AbortController()
    const run: { ctrl: AbortController; proc: ChildProcessWithoutNullStreams | null } = { ctrl, proc: null }
    this.runs.set(paneId, run)
    const login = await req.login(ctrl.signal)
    if (this.runs.get(paneId) !== run || ctrl.signal.aborted) return { ok: false, error: t('Cancelled') }
    if (!login.ok) {
      this.runs.delete(paneId)
      return login
    }

    const vars: Record<string, string> = builtinVars({
      session: req.session.name,
      sessionId: req.session.id,
      folder: req.folder ?? [],
      protocol: 'winrm',
      host: req.session.host,
      port: WINRM_HTTP_PORT,
      user: login.value.username,
      action: action.name,
      // Not known before the run; the script runs inside it, so it is the current directory
      workdir: '.'
    })
    for (const p of action.params) vars[p.name] = p.secret ? req.secrets![p.name]! : (req.params[p.name] ?? p.default)
    const tag = randomTag()
    const request = remotingRequest({
      host: req.session.host,
      port: WINRM_HTTP_PORT,
      useSsl: false,
      username: login.value.username,
      password: login.value.password,
      script: action.script,
      files: action.files.map((f) => expandHome(f)),
      vars,
      tag,
      messages: {
        connectFailed: t(
          'The PowerShell Remoting connection to {host} could not be opened. Verify that remoting is enabled on the host (Enable-PSRemoting) and that port 5985 is reachable. Outside a domain, the host must also be listed in TrustedHosts on this computer.',
          { host: req.session.host }
        )
      },
      ...(this.deps.local ? { local: true } : {})
    })

    let proc: ChildProcessWithoutNullStreams
    try {
      proc = spawn(exe, remotingLauncherArgs(), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    } catch (err) {
      this.runs.delete(paneId)
      return { ok: false, error: t('PowerShell could not be started: {msg}', { msg: (err as Error).message }) }
    }
    run.proc = proc

    const masker = new SecretMasker([...secretValues, login.value.password], (text) => this.deps.output(paneId, text))
    const markers = remotingMarkers(tag)
    const filter = new MarkerFilter({ [`${markers.connected}\r\n`]: () => login.value.onSuccess?.() }, (text) => masker.push(text))
    // xterm needs CR LF; PowerShell writes LF (or CR LF) depending on the platform
    const toTerminal = (s: string): string => s.replace(/\r?\n/g, '\r\n')
    const out = new StringDecoder('utf8')
    const err = new StringDecoder('utf8')
    proc.stdout.on('data', (d: Buffer) => filter.push(toTerminal(out.write(d))))
    // Progress records of PowerShell itself are no output of the action
    const clixml = new ClixmlFilter((text) => filter.push(toTerminal(text)))
    proc.stderr.on('data', (d: Buffer) => clixml.push(err.write(d)))

    return new Promise<Result>((resolve) => {
      let started = false
      proc.on('error', (e) => {
        if (this.runs.get(paneId) === run) this.runs.delete(paneId)
        if (!started) resolve({ ok: false, error: t('PowerShell could not be started: {msg}', { msg: e.message }) })
      })
      proc.on('spawn', () => {
        started = true
        proc.stdin.on('error', () => {
          /* The process ended before reading its input; the exit code reports it */
        })
        proc.stdin.end(JSON.stringify(request))
        resolve({ ok: true, value: undefined })
      })
      proc.on('close', (code, signal) => {
        filter.push(toTerminal(out.end()))
        clixml.push(err.end())
        clixml.flush()
        filter.flush()
        masker.flush()
        if (this.runs.get(paneId) === run) this.runs.delete(paneId)
        if (started) this.deps.onExit(paneId, ctrl.signal.aborted ? null : code, signal ?? undefined)
      })
    })
  }
}
