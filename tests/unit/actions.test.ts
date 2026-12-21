import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ActionsFileSchema,
  baseName,
  BUILTIN_VARS,
  builtinVars,
  cleanupCommand,
  detectScriptVars,
  missingParams,
  moveTarget,
  expandBuiltins,
  hasBuiltinRef,
  isRequired,
  runVars,
  missingParamsError,
  isShellScript,
  labelFromName,
  undefinedScriptVars,
  syncParams,
  unusedParams,
  varLines,
  scriptLanguage,
  envFile,
  interpreterOf,
  launcherScript,
  MarkerFilter,
  runCommand,
  systemUpdatesTemplate,
  uploadCommand,
  validateAction,
  WORKDIR_COMMAND,
  WORKDIR_PATTERN
} from '@shared/actions'

describe('Aktionen: Bausteine', () => {
  it('liest den Interpreter aus der Shebang-Zeile', () => {
    expect(interpreterOf('#!/usr/bin/env bash\necho hi')).toEqual(['/usr/bin/env', 'bash'])
    expect(interpreterOf('#!/bin/sh -e\n')).toEqual(['/bin/sh', '-e'])
    expect(interpreterOf('\uFEFF#!/bin/bash\n')).toEqual(['/bin/bash'])
    expect(interpreterOf('echo ohne shebang')).toEqual(['sh'])
    expect(interpreterOf('#!\n')).toEqual(['sh'])
  })

  it('Dateinamen ohne Ordner (Linux und Windows)', () => {
    expect(baseName('/home/x/bootstrap-salt.sh')).toBe('bootstrap-salt.sh')
    expect(baseName('C:\\Users\\x\\minion.conf')).toBe('minion.conf')
  })

  it('prüft Namen, Dateien und Parameter', () => {
    const base = { name: 'A', script: 'echo', files: [] as string[], params: [] as { name: string; label: string; default: string }[] }
    expect(validateAction(base)).toBeNull()
    expect(validateAction({ ...base, name: ' ' })).toMatch(/name/)
    expect(validateAction({ ...base, script: '  ' })).toMatch(/empty/)
    expect(validateAction({ ...base, files: ['/a/mit leerzeichen.sh'] })).toMatch(/not possible/)
    expect(validateAction({ ...base, files: ['/a/.versteckt'] })).toMatch(/not possible/)
    expect(validateAction({ ...base, files: ['/a/x.sh', '/b/x.sh'] })).toMatch(/Two files/)
    expect(validateAction({ ...base, params: [{ name: '1X', label: '', default: '' }] })).toMatch(/invalid/)
    expect(validateAction({ ...base, params: [{ name: 'LINTERM_HOST', label: '', default: '' }] })).toMatch(/reserved/)
    expect(validateAction({ ...base, params: [{ name: 'A', label: '', default: '' }, { name: 'A', label: '', default: '' }] })).toMatch(/twice/)
    expect(validateAction(systemUpdatesTemplate('x'))).toBeNull()
  })

  it('the system updates template is valid sh syntax', () => {
    const dir = mkdtempSync(join(tmpdir(), 'linterm-tpl-'))
    try {
      const file = join(dir, 'script.sh')
      writeFileSync(file, systemUpdatesTemplate('x').script)
      expect(() => execFileSync('sh', ['-n', file])).not.toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('Befehlszeilen enthalten nie Zeichen, die eine Login-Shell anders verstehen könnte', () => {
    const dir = '/tmp/linterm-action.AbC123'
    const cmds = [WORKDIR_COMMAND, uploadCommand(dir, 'bootstrap-salt.sh'), cleanupCommand(dir), runCommand(dir, null), runCommand(dir, '[[linterm-sudo:abc]]')]
    for (const c of cmds) {
      expect(c.startsWith("sh -c '")).toBe(true)
      expect(c.endsWith("'")).toBe(true)
      const inner = c.slice(7, -1)
      expect(inner).not.toMatch(/['\\\n\r]/)
    }
  })

  it('lehnt unsichere Ordner, Dateinamen und Markierungen ab', () => {
    expect(() => uploadCommand('/tmp/x; rm -rf /', 'a')).toThrow()
    expect(() => uploadCommand('/tmp/linterm-action.abc', '../etc/passwd')).toThrow()
    expect(() => uploadCommand('/tmp/linterm-action.abc', 'a b')).toThrow()
    expect(() => runCommand('/tmp/linterm-action.abc', 'a"b')).toThrow()
    expect(WORKDIR_PATTERN.test('/tmp/linterm-action.Xy12')).toBe(true)
    expect(WORKDIR_PATTERN.test('/tmp/my dir/linterm-action.Xy12')).toBe(false)
  })

  it('Aktionsdatei: kaputte Felder fallen auf Standardwerte zurück', () => {
    const parsed = ActionsFileSchema.parse({ version: 1, actions: [{ id: 'a', name: 'A', script: 'x', files: 'kaputt', sudo: 'ja' }] })
    expect(parsed.actions[0]).toMatchObject({ files: [], params: [], sudo: false, description: '' })
  })
})

describe('Aktionen: Variablen und Starter (echte sh)', () => {
  let dir: string
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('Werte mit Sonderzeichen kommen unverändert im Skript an', () => {
    dir = mkdtempSync(join(tmpdir(), 'linterm-env-'))
    const tricky = `a'b"c$HOME\\n\`id\` ü 🚀\nzweite Zeile $(echo x)`
    writeFileSync(join(dir, 'env'), envFile({ WERT: tricky, LEER: '' }))
    const out = execFileSync('sh', ['-c', '. ./env; printf "%s|%s" "$WERT" "$LEER"'], { cwd: dir }).toString()
    expect(out).toBe(`${tricky}|`)
    // für Bash genauso
    expect(execFileSync('bash', ['-c', '. ./env; printf "%s" "$WERT"'], { cwd: dir }).toString()).toBe(tricky)
  })

  it('lehnt ungültige Variablennamen ab', () => {
    dir = mkdtempSync(join(tmpdir(), 'linterm-env-'))
    expect(() => envFile({ 'A B': 'x' })).toThrow()
  })

  it('Starter: liest Variablen, nutzt den Interpreter, gibt den Exit-Code weiter und räumt auf', () => {
    dir = mkdtempSync(join(tmpdir(), 'linterm-launch-'))
    const work = join(dir, 'linterm-action.test')
    execFileSync('mkdir', [work])
    writeFileSync(join(work, '.linterm-env'), envFile({ GRUSS: 'hallo welt' }))
    writeFileSync(join(work, '.linterm-run'), 'echo "$GRUSS aus $(basename "$PWD")"; exit 7\n')
    writeFileSync(join(work, '.linterm-launch'), launcherScript(['bash'], '[[gestartet]]'))
    let out: string
    let code = 0
    try {
      out = execFileSync('sh', [join(work, '.linterm-launch')], { cwd: dir }).toString()
    } catch (err) {
      const e = err as { status: number; stdout: Buffer }
      code = e.status
      out = e.stdout.toString()
    }
    expect(code).toBe(7)
    expect(out).toBe('[[gestartet]]hallo welt aus linterm-action.test\n')
    expect(() => execFileSync('test', ['-e', work])).toThrow() // Ordner ist weg
  })
})

describe('MarkerFilter', () => {
  it('entfernt Markierungen, auch wenn sie auf mehrere Pakete verteilt sind', () => {
    vi.useFakeTimers()
    try {
      const out: string[] = []
      const hits: string[] = []
      const f = new MarkerFilter({ '[[sudo:1]]': () => hits.push('sudo'), '[[ok:1]]': () => hits.push('ok') }, (t) => out.push(t))
      f.push('Hallo [[su')
      expect(out.join('')).toBe('Hallo ')
      f.push('do:1]]Passwort?')
      expect(hits).toEqual(['sudo'])
      f.push('[[ok:1]]Los gehts\r\n[')
      expect(hits).toEqual(['sudo', 'ok'])
      expect(out.join('')).toBe('Hallo Passwort?Los gehts\r\n')
      // Zurückgehaltenes „[“ erscheint nach kurzer Zeit
      vi.advanceTimersByTime(100)
      expect(out.join('')).toBe('Hallo Passwort?Los gehts\r\n[')
      f.push('[[ok:1')
      f.flush()
      expect(out.join('')).toBe('Hallo Passwort?Los gehts\r\n[[[ok:1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('erkennt Markierungen in der richtigen Reihenfolge innerhalb eines Pakets', () => {
    const hits: string[] = []
    const out: string[] = []
    const f = new MarkerFilter({ B: () => hits.push('B'), A: () => hits.push('A') }, (t) => out.push(t), 0)
    f.push('xAyBzA')
    f.flush()
    expect(hits).toEqual(['A', 'B', 'A'])
    expect(out.join('')).toBe('xyz')
  })
})

describe('Actions: built-in variables', () => {
  it('builds every built-in variable from the run context', () => {
    const vars = builtinVars({
      session: 'web-01',
      sessionId: 's1',
      folder: ['Customers', 'Web'],
      protocol: 'ssh',
      host: '192.0.2.10',
      port: 2222,
      user: 'alice',
      action: 'Deploy',
      workdir: '/tmp/linterm-action.abc'
    })
    expect(Object.keys(vars).sort()).toEqual([...BUILTIN_VARS].sort())
    expect(vars).toMatchObject({ LINTERM_FOLDER: 'Customers/Web', LINTERM_PORT: '2222', LINTERM_USER: 'alice', LINTERM_ACTION: 'Deploy' })
    expect(builtinVars({ ...base(), folder: [] }).LINTERM_FOLDER).toBe('')
    // every name is a valid and reserved variable name
    for (const n of BUILTIN_VARS) expect(validateAction({ name: 'A', script: 'x', files: [], params: [{ name: n, label: '', default: '' }] })).toMatch(/reserved/)
  })

  it('replaces references to built-in variables in parameter values', () => {
    const b = builtinVars({ ...base(), session: 'web-01', sessionId: 's1', host: '192.0.2.10' })
    expect(expandBuiltins('$LINTERM_SESSION', b)).toBe('web-01')
    expect(expandBuiltins('${LINTERM_HOST}', b)).toBe('192.0.2.10')
    expect(expandBuiltins('agent-${LINTERM_SESSION}.example.com:$LINTERM_PORT', b)).toBe('agent-web-01.example.com:22')
    // the longest name wins; unknown names, other variables and a single $ stay as they are
    expect(expandBuiltins('$LINTERM_SESSION_ID', b)).toBe('s1')
    expect(expandBuiltins('$LINTERM_SESSIONX ${LINTERM_NOPE} $HOME $ 5$', b)).toBe('$LINTERM_SESSIONX ${LINTERM_NOPE} $HOME $ 5$')
    // values are not expanded again
    expect(expandBuiltins('$LINTERM_SESSION', { ...b, LINTERM_SESSION: '$LINTERM_HOST' })).toBe('$LINTERM_HOST')
    expect(hasBuiltinRef('x-${LINTERM_HOST}')).toBe(true)
    expect(hasBuiltinRef('$LINTERM_NOPE $HOME')).toBe(false)
  })

  it('builds the environment of a run from parameters, defaults and built-in variables', () => {
    const b = builtinVars({ ...base(), session: 'web-01', host: '192.0.2.10' })
    const params = [
      { name: 'NAME', label: '', default: '${LINTERM_SESSION}' },
      { name: 'URL', label: '', default: 'https://example.com' },
      { name: 'TOKEN', label: '', default: '', secret: true },
      { name: 'PROXY_PW', label: '', default: '', secret: true, required: false }
    ]
    const vars = runVars(params, b, { URL: 'https://$LINTERM_HOST/x' }, { TOKEN: '$LINTERM_HOST' })
    expect(vars).toMatchObject({ NAME: 'web-01', URL: 'https://192.0.2.10/x', TOKEN: '$LINTERM_HOST', PROXY_PW: '', LINTERM_HOST: '192.0.2.10' })
  })

  const base = () => ({ session: '', sessionId: '', folder: [], protocol: 'ssh', host: '', port: 22, user: '', action: '', workdir: '' })
})

describe('Actions: order', () => {
  it('moves an action past the next one of the same platform, because the list is grouped by platform', () => {
    const list = [{ id: 'u1' }, { id: 'w1', platform: 'windows' as const }, { id: 'u2', platform: 'unix' as const }, { id: 'w2', platform: 'windows' as const }]
    expect(moveTarget(list, 'u1', 1)).toBe(2)
    expect(moveTarget(list, 'u2', -1)).toBe(0)
    expect(moveTarget(list, 'w1', 1)).toBe(3)
    expect(moveTarget(list, 'w1', -1)).toBe(-1)
    expect(moveTarget(list, 'u2', 1)).toBe(-1)
    expect(moveTarget(list, 'missing', 1)).toBe(-1)
  })
})

describe('Actions: detecting script variables', () => {
  const names = (script: string): string[] => detectScriptVars(script).map((v) => v.name)

  it('finds $NAME and ${NAME} in the order of first use', () => {
    expect(names('#!/bin/sh\necho "$TARGET to ${VERSION}"\ncp $TARGET /opt')).toEqual(['TARGET', 'VERSION'])
  })

  it('takes literal defaults from ${NAME:-value} and ${NAME-value}', () => {
    expect(detectScriptVars('echo ${PORT:-8080} ${MODE-fast} ${OTHER:-$HOME} ${X:-"q"}')).toEqual([
      { name: 'PORT', default: '8080' },
      { name: 'MODE', default: 'fast' },
      { name: 'OTHER' },
      { name: 'X' }
    ])
    expect(detectScriptVars('echo ${#LIST} ${COUNT:?required}')).toEqual([{ name: 'LIST' }, { name: 'COUNT' }])
  })

  it('leaves out variables that the script assigns', () => {
    const script = [
      'set -e',
      'OUT=/tmp/x',
      'export MODE=prod',
      'LIST+=(a)',
      'read -r ANSWER OTHER',
      'for HOST in a b; do echo "$HOST"; done',
      'local LOCALVAR',
      'while getopts "ab" OPT; do :; done',
      'echo "$OUT $MODE ${LIST[0]} $ANSWER $OTHER $LOCALVAR $OPT $KEEP"'
    ].join('\n')
    expect(names(script)).toEqual(['KEEP'])
  })

  it('keeps assigned names that the script expects from outside', () => {
    const script = [
      '#!/bin/bash',
      'SERVER="${SERVER:-example.com}"',
      'PORT=${PORT:-22}',
      ': "${MODE:=fast}"',
      ': "${TOKEN:?TOKEN is required}"',
      'if [ -z "$NAME" ]; then',
      '  read -r -p "Name: " NAME',
      'fi',
      '[ -n "$ZONE" ] || ZONE=eu',
      'OUT=/tmp/out',
      'echo "${OUT:-none}"',
      'while read -r line; do [ -z "$line" ] && continue; done < "$OUT"',
      'echo "$SERVER $PORT $MODE $TOKEN $NAME $ZONE"'
    ].join('\n')
    expect(detectScriptVars(script)).toEqual([
      { name: 'SERVER', default: 'example.com' },
      { name: 'PORT', default: '22' },
      { name: 'MODE', default: 'fast' },
      { name: 'TOKEN' },
      { name: 'NAME' },
      { name: 'ZONE' }
    ])
  })

  it('keeps names whose first assignment reads the name itself', () => {
    const script = [
      '#!/bin/bash',
      'CMK_SECRET="$CMK_SECRET"',
      'PLAIN=$PLAIN',
      'BRACED="${BRACED}"',
      'export EXPORTED="$EXPORTED"',
      'PATH_LIKE="$PATH_LIKE:/opt/bin"',
      'LATE=1',
      'LATE="$LATE x"',
      'echo "$CMK_SECRET $PLAIN $BRACED $EXPORTED $PATH_LIKE $LATE"'
    ].join('\n')
    expect(names(script)).toEqual(['CMK_SECRET', 'PLAIN', 'BRACED', 'EXPORTED', 'PATH_LIKE'])
  })

  it('finds required parameters without a value', () => {
    const params = [
      { name: 'TARGET', label: 'Target', default: '', required: true },
      { name: 'PORT', label: 'Port', default: '22', required: true },
      { name: 'MODE', label: 'Mode', default: '' },
      { name: 'TOKEN', label: 'Token', default: '', secret: true }
    ]
    expect(missingParams(params, {}).map((p) => p.name)).toEqual(['TARGET'])
    expect(missingParams(params, { TARGET: 'web', PORT: '' }).map((p) => p.name)).toEqual(['PORT'])
    expect(missingParams(params, { TARGET: 'web' })).toEqual([])
    expect(missingParamsError(params, {})).toBe('Enter a value for the required parameter “Target”.')
  })

  it('treats secret parameters as required unless they are marked optional', () => {
    expect(isRequired({ name: 'A', label: '', default: '' })).toBe(false)
    expect(isRequired({ name: 'A', label: '', default: '', required: true })).toBe(true)
    expect(isRequired({ name: 'S', label: '', default: '', secret: true })).toBe(true)
    expect(isRequired({ name: 'S', label: '', default: '', secret: true, required: false })).toBe(false)
  })

  it('keeps a required parameter that the script no longer reads', () => {
    const a = { params: [{ name: 'TARGET', label: 'Target', default: '', required: true }], platform: undefined }
    expect(syncParams('echo $TARGET', 'echo done', a)).toEqual(a.params)
  })

  it('does not take a shift in arithmetic for a here-document', () => {
    expect(names('echo $(( 1 << 2 ))\necho $AFTER')).toEqual(['AFTER'])
  })

  it('leaves out built-ins, system variables and special parameters', () => {
    expect(names('echo $LINTERM_HOST $HOME $PATH $USER $LC_ALL $SSH_CLIENT $http_proxy $1 $@ $? $$ $# $_')).toEqual([])
  })

  it('finds lower-case and mixed-case names that the script does not set', () => {
    expect(names('server=x\nfor f in *; do echo "$f"; done\necho $server $site $Mixed')).toEqual(['site', 'Mixed'])
  })

  it('ignores single quotes, comments, escapes and quoted here-documents', () => {
    const script = [
      "awk '{ print $1, $NOT_A }'",
      '# uses $IN_COMMENT',
      'echo "price: \\$NOT_B" \\$NOT_C',
      "printf $'tab\\t$NOT_D'",
      "cat <<'EOF'",
      'literal $NOT_E',
      'EOF',
      'cat <<-END',
      '\tit\'s $IN_HEREDOC',
      '\tEND',
      'echo "#$REAL"'
    ].join('\n')
    expect(names(script)).toEqual(['IN_HEREDOC', 'REAL'])
  })

  it('handles CRLF line endings', () => {
    expect(names('echo $ONE\r\n# $TWO\r\necho $THREE\r\n')).toEqual(['ONE', 'THREE'])
  })

  it('only looks at shell scripts', () => {
    expect(isShellScript('echo')).toBe(true)
    expect(isShellScript('#!/usr/bin/env bash\n')).toBe(true)
    expect(isShellScript('#!/usr/bin/env -S bash -e\n')).toBe(true)
    expect(isShellScript('#!/bin/zsh\n')).toBe(true)
    expect(names('#!/usr/bin/env python3\nprint("$NOT")')).toEqual([])
    expect(names('#!/usr/bin/perl\nprint $NOT;')).toEqual([])
  })

  it('reports only variables that are not parameters yet, with a readable label', () => {
    expect(undefinedScriptVars({ script: 'echo $A_B $TARGET_VERSION', params: [{ name: 'A_B', label: '', default: '' }] }).map((v) => v.name)).toEqual([
      'TARGET_VERSION'
    ])
    expect(labelFromName('TARGET_VERSION')).toBe('Target version')
    expect(labelFromName('_X')).toBe('X')
    expect(labelFromName('AgentUser')).toBe('Agent user')
  })

  it('finds the parameter of the system updates template', () => {
    expect(names(systemUpdatesTemplate('x').script)).toEqual(['REBOOT'])
  })
})

describe('Actions: parameters follow the script', () => {
  const p = (name: string, extra: Partial<{ label: string; default: string; secret: boolean }> = {}) => ({ name, label: labelFromName(name), default: '', ...extra })

  it('creates a parameter for every variable, with label and script default', () => {
    expect(syncParams('', '#!/bin/bash\necho "$CMK_SERVER ${CMK_SITE:-main}"', { params: [] })).toEqual([
      p('CMK_SERVER'),
      p('CMK_SITE', { default: 'main' })
    ])
  })

  it('drops parameters of half-typed names but keeps changed ones', () => {
    let params = syncParams('', 'echo $CMK_S', { params: [] })
    params = syncParams('echo $CMK_S', 'echo $CMK_SERVER', { params })
    expect(params).toEqual([p('CMK_SERVER')])
    const changed = [{ ...params[0]!, label: 'Checkmk server' }]
    expect(syncParams('echo $CMK_SERVER', 'echo $SERVER', { params: changed })).toEqual([p('SERVER'), changed[0]])
    const secret = [p('PW', { secret: true })]
    expect(syncParams('echo $PW', 'echo', { params: secret })).toEqual(secret)
  })

  it('keeps an edited default but follows changes of the script default', () => {
    const before = [p('SITE', { default: 'main' })]
    expect(syncParams('echo ${SITE:-main}', 'echo ${SITE:-prod}', { params: before })).toEqual([p('SITE', { default: 'prod' })])
    const edited = [p('SITE', { default: 'custom' })]
    expect(syncParams('echo ${SITE:-main}', 'echo ${SITE:-prod}', { params: edited })).toEqual(edited)
  })

  it('leaves out ignored variables and scripts of other interpreters', () => {
    expect(syncParams('', '. /etc/os-release\necho $ID $TARGET', { params: [], ignoredVars: ['ID'] })).toEqual([p('TARGET')])
    const manual = [p('TOKEN')]
    expect(syncParams('', '#!/usr/bin/env python3\nprint(1)', { params: manual })).toBe(manual)
  })

  it('keeps old parameters that the script does not use and reports them as unused', () => {
    const old = [p('OLD', { default: 'x' })]
    expect(syncParams('echo $NEW', 'echo $NEW', { params: old })).toEqual([p('NEW'), old[0]])
    expect(unusedParams({ script: 'echo $NEW', params: [p('NEW'), old[0]!] })).toEqual(new Set(['OLD']))
    expect(unusedParams({ script: '#!/usr/bin/python3\n', params: old })).toEqual(new Set())
  })

  it('detects $env:NAME in Windows actions', () => {
    const a = { params: [], platform: 'windows' as const }
    expect(syncParams('', 'Write-Output $env:SHARE ${env:Mode} $env:COMPUTERNAME $env:LINTERM_HOST', a)).toEqual([p('SHARE'), p('Mode')])
    expect(varLines('$x = 1\nWrite-Output ${env:SHARE}', 'SHARE', 'windows')).toEqual([2])
    expect(scriptLanguage('Write-Output 1', 'windows')).toBe('powershell')
  })

  it('finds the lines that read a variable', () => {
    expect(varLines('echo $A\necho ${A:-x} $AB\necho $AB\necho ${#A}', 'A')).toEqual([1, 2, 4])
  })

  it('picks the highlighting language from the first line', () => {
    expect(scriptLanguage('echo')).toBe('shell')
    expect(scriptLanguage('#!/usr/bin/env bash\n')).toBe('shell')
    expect(scriptLanguage('#!/usr/bin/env pwsh\n')).toBe('powershell')
    expect(scriptLanguage('#!C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\n')).toBe('powershell')
    expect(scriptLanguage('#!/usr/bin/python3.12\n')).toBe('python')
    expect(scriptLanguage('#!/usr/bin/perl -w\n')).toBe('perl')
    expect(scriptLanguage('#!/usr/bin/ruby\n')).toBe('plain')
  })
})
