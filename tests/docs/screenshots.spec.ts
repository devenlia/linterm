/**
 * Takes the screenshots in docs/screenshots with example data and the test servers.
 *
 *   npm run docs:screenshots                  all screenshots
 *   npm run docs:screenshots -- -g palette    only those whose title contains "palette"
 *
 * Needs Linux with openssl, nano and script (util-linux). The picture of a remote desktop needs a real
 * RDP server and is skipped without LINTERM_DOCS_RDP=<host>:<port>:<username>:<password>, the picture of a
 * VNC screen without LINTERM_DOCS_VNC=<host>:<port>:<VNC password>. The serial port is only taken by a user
 * who can create /dev/ttyUSB0, for example in a container.
 */
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { selfSignedCert, startFakeRdp } from '../support/fakeRdp'
import { startSerialDevice } from '../support/serialDevice'
import { startTestServer, type TestServer, type TestServerOptions } from '../support/testServer'
import { expect, expectTerminalFocus, launch, tempUserData, terminalText, test } from '../e2e/helpers'

test.skip(process.platform !== 'linux', 'the screenshots are taken on Linux')

const OUT = process.env.LINTERM_SHOTS ?? resolve('docs/screenshots')
const PASSWORD = 'example-password'

/* Example data */

const ssh = { protocol: 'ssh', port: 22, username: 'demo', auth: 'password' }
const rdp = { protocol: 'rdp', port: 3389, username: 'demo', auth: 'password', rdpResolution: 'dynamic', rdpClipboard: true }

type Node = Record<string, unknown>
const session = (name: string, config: Node = {}, base: Node = ssh): Node => ({
  id: name.replace(/\W/g, '-'),
  kind: 'session',
  name,
  config: { ...base, host: `${name.toLowerCase().replace(/\W+/g, '-').replace(/-$/, '')}.example.com`, ...config }
})
const folder = (name: string, ...children: Node[]): Node => ({ id: `folder-${name.replace(/\W/g, '-')}`, kind: 'folder', name, children })

const TREE = [
  folder('Production', session('web-01', { color: 'green' }), session('web-02', { color: 'green' }), session('db-primary', { color: 'red' })),
  folder('Staging', session('staging-app', { color: 'orange' }), session('Website files', { protocol: 'sftp', color: 'orange', startDir: '/var/www' })),
  folder('Remote desktops', session('Desktop', {}, rdp), session('Desktop (2FA)', { rdpToken: 'on' }, rdp))
]

const MONITORING = {
  id: 'monitoring',
  name: 'Install monitoring agent',
  description: 'Installs the agent and registers the host with the monitoring server.',
  script: `#!/bin/bash
# Install the agent and register the host
set -eu

dpkg -i ./monitoring-agent.deb

monitoring-agent register \\
  --hostname "$AGENT_NAME" \\
  --server "$SERVER" \\
  --site "\${SITE:-main}" \\
  --token "$TOKEN"

echo "Registered $AGENT_NAME with $SERVER"
`,
  files: [] as string[],
  params: [
    { name: 'AGENT_NAME', label: 'Host name in monitoring', default: '${LINTERM_SESSION}' },
    { name: 'SERVER', label: 'Monitoring server', default: 'monitor.example.com', required: true },
    { name: 'SITE', label: 'Site', default: 'main' },
    { name: 'TOKEN', label: 'Registration token', default: '', secret: true, required: true }
  ],
  sudo: true
}
const ACTIONS = [
  MONITORING,
  { id: 'updates', name: 'Install system updates', description: '', script: 'apt-get update && apt-get -y upgrade\n', files: [], params: [], sudo: true },
  { id: 'nginx', name: 'Restart nginx', description: '', script: 'nginx -t && systemctl restart nginx\n', files: [], params: [], sudo: true },
  { id: 'spooler', name: 'Restart print spooler', description: '', script: 'Restart-Service Spooler\n', files: [], params: [], sudo: false, platform: 'windows' }
]

const NGINX_CONF = `user www-data;
worker_processes auto;

events {
    worker_connections 768;
}

http {
    sendfile on;
    server {
        listen 80;
        server_name example.com;
        root /var/www/html;
    }
}
`

const REMOTE_FILES: Record<string, string | number> = {
  'var/www/assets/logo.svg': 2400,
  'var/www/css/site.css': 9200,
  'var/www/index.html': 4300,
  'var/www/contact.html': 2900,
  'var/www/robots.txt': 68,
  'var/www/sitemap.xml': 1900,
  'var/www/deploy.sh': 740,
  'var/www/release-2.4.tar.gz': 1_840_000,
  'etc/nginx/nginx.conf': NGINX_CONF,
  'etc/nginx/mime.types': 5300,
  'etc/nginx/sites-enabled/default': 1200,
  'etc/ssl/private/example.com.key': 1700
}
const LOCAL_FILES: Record<string, string | number> = {
  'website/assets/logo.svg': 2400,
  'website/css/site.css': 9600,
  'website/index.html': 4500,
  'website/contact.html': 2900,
  'website/imprint.html': 1800,
  'website/sitemap.xml': 2100,
  'website/deploy.sh': 740
}

/** Creates files with the given text or size and with modification times that do not depend on the day of the run */
function createFiles(root: string, files: Record<string, string | number>): void {
  Object.entries(files).forEach(([name, content], i) => {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, typeof content === 'string' ? content : 'x'.repeat(content))
    const time = new Date(2026, 10, 3 + ((i * 5) % 25), 9 + (i % 8), (i * 17) % 60)
    utimesSync(path, time, time)
    for (let dir = dirname(path); dir !== root; dir = dirname(dir)) utimesSync(dir, time, time)
  })
}

const SHELL = {
  welcome: 'Last login: Mon Nov 30 08:14 from 192.0.2.40',
  prompt: '\x1b[1;32mdemo@web-01\x1b[0m:\x1b[1;34m~\x1b[0m$ ',
  outputs: {
    'systemctl status nginx': `\x1b[1;32m●\x1b[0m nginx.service - A high performance web server
     Loaded: loaded (/usr/lib/systemd/system/nginx.service; \x1b[1;32menabled\x1b[0m)
     Active: \x1b[1;32mactive (running)\x1b[0m since Mon 2026-11-30 06:12:40 UTC
   Main PID: 812 (nginx)
      Tasks: 5
     Memory: 11.4M`,
    'df -h /': `Filesystem      Size  Used Avail Use% Mounted on
/dev/sda1        95G   38G   57G  40% /`,
    uptime: ' 08:14:21 up 1 day, 2:03, 1 user, load: 0.52',
    'tail -n 5 access.log': `192.0.2.14    GET /              200  4300
192.0.2.14    GET /css/site.css  200  9200
198.51.100.7  GET /contact.html  200  2900
192.0.2.23    GET /sitemap.xml   200  1900
198.51.100.7  GET /robots.txt    200    68`
  }
}

/* Helpers */

/**
 * Connections to *.example.com go to a server on this computer. The app shows the example names,
 * and no request leaves the computer.
 */
async function redirect(app: ElectronApplication, port: number, host = '127.0.0.1'): Promise<void> {
  await app.evaluate(
    (_electron, to) => {
      const net = process.getBuiltinModule('node:net')
      type Connect = (this: unknown, ...args: unknown[]) => unknown
      const proto = net.Socket.prototype as unknown as { connect: Connect }
      const connect = proto.connect
      proto.connect = function (...args) {
        // net.connect() passes its normalized arguments as one array
        const first = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0]
        const target = first as { host?: string; port?: number }
        if (typeof target?.host === 'string' && target.host.endsWith('.example.com')) Object.assign(target, to)
        return connect.apply(this, args)
      }
    },
    { host, port }
  )
}

interface Options {
  tree?: Node[]
  settings?: Node
  files?: Record<string, unknown>
  width?: number
  height?: number
  env?: Record<string, string>
}

async function start(opts: Options = {}): Promise<{ app: ElectronApplication; page: Page; ud: string }> {
  const ud = tempUserData({ updateCheck: 'off', theme: 'light', ...opts.settings })
  const tree = opts.tree ?? TREE
  const openFolders = tree.filter((n) => n.kind === 'folder').map((n) => n.id)
  const files = { 'sessions.json': { version: 1, tree, openFolders }, ...opts.files }
  for (const [name, content] of Object.entries(files)) writeFileSync(join(ud, name), JSON.stringify(content))
  // An empty home folder, so that nothing of the user who takes the screenshots is visible
  const home = '/tmp/home/demo'
  createFiles(home, LOCAL_FILES)
  writeFileSync(join(home, '.bashrc'), 'PS1="demo@workstation:\\w$ "\n')
  const env = { HOME: home, SHELL: '/bin/bash', SSH_AUTH_SOCK: '', LC_ALL: 'C.UTF-8', ...opts.env }
  // Twice the resolution, so that the pictures are sharp on every screen
  const { app, page } = await launch(ud, env, ['--force-device-scale-factor=2', '--ozone-override-screen-size=3200,2000'])
  const size = { width: opts.width ?? 1280, height: opts.height ?? 800 }
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setContentSize(s.width, s.height), size)
  await expect.poll(() => page.evaluate('[innerWidth, innerHeight, devicePixelRatio]')).toEqual([size.width, size.height, 2])
  await expect(page.getByTestId('sidebar')).toBeVisible()
  return { app, page, ud }
}

/** Takes the picture once animations have ended and the pointer is where it opens no tooltip */
async function shot(page: Page, name: string, opts: { keepPointer?: boolean; clip?: { x: number; y: number; width: number; height: number } } = {}): Promise<void> {
  if (!opts.keepPointer) await page.mouse.move(700, 640)
  await page.waitForTimeout(700)
  await page.screenshot({ path: join(OUT, `${name}.png`), clip: opts.clip })
}

async function demoServer(opts: Partial<TestServerOptions> = {}): Promise<TestServer> {
  const root = opts.root ?? mkdtempSync(join(tmpdir(), 'linterm-remote-'))
  createFiles(root, REMOTE_FILES)
  return startTestServer({ username: 'demo', password: PASSWORD, shell: SHELL, ...opts, root })
}

async function login(page: Page, name: string, firstContact = true): Promise<void> {
  await page.getByTestId(`tree-item-${name}`).dblclick()
  if (firstContact) await page.getByTestId('hostkey-accept').click()
  await page.getByTestId('prompt-password').fill(PASSWORD)
  await page.getByTestId('prompt-submit').click()
  await expect(page.getByTestId('login-form')).toHaveCount(0)
}

async function connect(page: Page, name: string, pane = 0, firstContact = true): Promise<void> {
  await login(page, name, firstContact)
  await expect.poll(() => terminalText(page, pane)).toContain('Last login')
  await expectTerminalFocus(page, pane)
}

async function run(page: Page, command: string): Promise<void> {
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}

async function openSettings(page: Page, section: string): Promise<void> {
  await page.keyboard.press('Control+Comma')
  await page.getByTestId(`settings-nav-${section}`).click()
}

/* Screenshots */

test('split-sftp', async () => {
  const server = await demoServer()
  const { app, page } = await start({ width: 1440, height: 900 })
  await redirect(app, server.port)
  await connect(page, 'web-01')
  await run(page, 'uptime')
  await run(page, 'df -h /')
  await page.keyboard.press('Control+Shift+D')
  await expect.poll(() => terminalText(page, 1)).toContain('Last login')
  await expectTerminalFocus(page, 1)
  await run(page, 'tail -n 5 access.log')
  await page.getByTestId('toggle-sftp').click()
  await page.getByTestId('sftp-entry-var').dblclick()
  await page.getByTestId('sftp-entry-www').dblclick()
  await expect(page.getByTestId('sftp-entry-index.html')).toBeVisible()
  // The status bar needs two measurements
  await page.waitForTimeout(4000)
  await shot(page, 'split-sftp')
})

test('start-page', async () => {
  const minute = 60_000
  const recent = ['web-01', 'db-primary', 'Desktop', 'Website-files']
  const recentAt = Object.fromEntries(recent.map((id, i) => [id, Date.now() - [5, 42, 180, 1500][i]! * minute]))
  const { page } = await start({ files: { 'workspace.json': { version: 1, tabs: [], recent, recentAt } } })
  await shot(page, 'start-page')
})

test('ssh-hostkey and login', async () => {
  const server = await demoServer()
  const { app, page } = await start()
  await redirect(app, server.port)
  await page.getByTestId('tree-item-db-primary').dblclick()
  await expect(page.getByTestId('hostkey-accept')).toBeVisible()
  await shot(page, 'ssh-hostkey')
  await page.getByTestId('hostkey-accept').click()
  await page.getByTestId('prompt-password').fill(PASSWORD)
  await shot(page, 'login')
})

test('dark, palette and settings-terminal', async () => {
  const server = await demoServer()
  const { app, page } = await start({ settings: { theme: 'dark' } })
  await redirect(app, server.port)
  await connect(page, 'web-01')
  await run(page, 'systemctl status nginx')
  await run(page, 'df -h /')
  await page.waitForTimeout(4000)
  await shot(page, 'dark')
  await page.keyboard.press('Control+Shift+P')
  await page.getByTestId('palette-input').fill('prod')
  await shot(page, 'palette')
  await page.keyboard.press('Escape')
  await openSettings(page, 'terminal')
  await shot(page, 'settings-terminal')
})

test('settings-search', async () => {
  const { page } = await start()
  await page.keyboard.press('Control+Comma')
  await page.getByTestId('settings-search').fill('pass')
  await shot(page, 'settings-search')
})

test('ssh-editor', async () => {
  const { page } = await start()
  await page.getByTestId('new-menu').click()
  await page.getByTestId('new-session').click()
  await page.getByTestId('session-host').fill('build.example.com')
  await page.getByTestId('session-username').fill('deploy')
  await page.getByTestId('session-name').fill('build-runner')
  await shot(page, 'ssh-editor')
})

test('session-menu', async () => {
  const { page } = await start({ height: 700 })
  await page.getByTestId('new-menu').click()
  await expect(page.getByTestId('import-sessions')).toBeVisible()
  await shot(page, 'session-menu')
})

test('session-import', async () => {
  const { app, page, ud } = await start({ height: 700 })
  const moba = join(ud, 'Datacenter.mxtsessions')
  const entry = (name: string, host: string): string => `${name}=#109#0%${host}%22%demo%%-1%-1%%%%%0%0%0%%%-1%0%0%0%%1080%%0%0%1#MobaFont%10#0# #-1`
  writeFileSync(
    moba,
    [
      '[Bookmarks]', 'SubRep=', 'ImgNum=42', entry('web-01', 'web-01.example.com'),
      '[Bookmarks_1]', 'SubRep=Monitoring', 'ImgNum=41', entry('monitor', 'monitor.example.com'), entry('logs', 'logs.example.com'),
      '[Bookmarks_2]', 'SubRep=Network', 'ImgNum=41', entry('jump', 'jump.example.com'), 'switch=#98#1%switch.example.com%23%%%2%%%%%0%0%%1080%#MobaFont%10#0# #-1',
      ''
    ].join('\r\n')
  )
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as unknown as typeof dialog.showOpenDialog
  }, moba)
  await page.getByTestId('new-menu').click()
  await page.getByTestId('import-sessions').click()
  await expect(page.getByTestId('import-dialog')).toBeVisible()
  await shot(page, 'session-import')
})

test('session-sections', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'linterm-shared-'))
  const shared = (name: string, tree: Node[]): Node => {
    const path = join(dir, `${name}.linterm-sessions.json`)
    writeFileSync(path, JSON.stringify({ format: 'linterm-sessions', version: 1, tree }))
    return { id: name.replace(/\W/g, '-'), path, name }
  }
  const { page } = await start({
    tree: [session('my-vps', { color: 'purple' }), session('test-vm'), folder('Home lab', session('nas', { color: 'blue' }), session('pi-hole'))],
    settings: {
      sharedSources: [
        shared('Team Linux', [
          session('bastion', { color: 'green' }),
          folder('Production', session('web-01', { color: 'red' }), session('web-02', { color: 'red' })),
          folder('Staging', session('staging-app', { color: 'orange' }))
        ]),
        shared('Windows servers', [session('dc-01', {}, rdp), session('file-01', {}, rdp)])
      ]
    }
  })
  await expect(page.getByTestId('tree-item-dc-01')).toBeVisible()
  await page.getByTestId('tree-item-Production').dblclick()
  await expect(page.getByTestId('tree-item-web-02')).toBeVisible()
  const sidebar = (await page.getByTestId('sidebar').boundingBox())!
  const last = (await page.getByTestId('tree-item-file-01').boundingBox())!
  await shot(page, 'session-sections', { clip: { x: 0, y: 0, width: sidebar.width, height: last.y + last.height + 16 } })
})

test('local-shells', async () => {
  const shells = join(mkdtempSync(join(tmpdir(), 'linterm-shells-')), 'shells')
  writeFileSync(shells, '/bin/sh\n/bin/bash\n')
  const { page } = await start({ env: { LINTERM_SHELLS_FILE: shells } })
  await page.getByTestId('open-local').click()
  await expect.poll(() => terminalText(page)).toContain('demo@workstation')
  await page.getByTestId('new-tab').click()
  await page.getByTestId('local-shell-submenu').focus()
  await page.getByTestId('local-shell-submenu').press('ArrowRight')
  await expect(page.getByTestId('local-shell-bash')).toBeVisible()
  await shot(page, 'local-shells', { keepPointer: true })
})

test('actions', async () => {
  const deb = join(mkdtempSync(join(tmpdir(), 'linterm-files-')), 'monitoring-agent.deb')
  writeFileSync(deb, 'x'.repeat(48_000))
  const { page } = await start({ files: { 'actions.json': { version: 1, actions: ACTIONS.map((a) => (a === MONITORING ? { ...a, files: [deb] } : a)) } } })
  await page.getByTestId('tree-item-Production').click({ button: 'right' })
  await page.getByTestId('action-submenu').click()
  await expect(page.getByTestId('run-action-Install monitoring agent')).toBeVisible()
  await shot(page, 'actions-menu', { keepPointer: true })
  await page.getByTestId('run-action-Install monitoring agent').click()
  await page.getByLabel('Registration token').fill(PASSWORD)
  await shot(page, 'actions-run')
  await page.keyboard.press('Escape')
  await openSettings(page, 'actions')
  await page.getByTestId('settings-action').filter({ hasText: 'Install monitoring agent' }).click()
  await expect(page.getByTestId('action-title')).toHaveText('Install monitoring agent')
  await shot(page, 'actions-manager')
})

test('master-password', async () => {
  const server = await demoServer()
  const { app, page } = await start()
  await redirect(app, server.port)
  await page.getByTestId('tree-item-web-01').dblclick()
  await page.getByTestId('hostkey-accept').click()
  await page.getByTestId('prompt-password').fill(PASSWORD)
  await page.getByText('Save password').click()
  await page.getByTestId('prompt-submit').click()
  await page.getByTestId('master-new').fill(PASSWORD)
  await page.getByTestId('master-repeat').fill(PASSWORD)
  await shot(page, 'master-password-setup')
  await page.getByTestId('master-setup-submit').click()
  await expect(page.getByTestId('master-new')).toHaveCount(0)
  await openSettings(page, 'security')
  await expect(page.getByTestId('vault-state')).toBeVisible()
  await shot(page, 'master-password-settings')
})

test('sftp-sidebar', async () => {
  const server = await demoServer()
  const { app, page } = await start({ settings: { sftpPosition: 'sidebar' } })
  await redirect(app, server.port)
  await connect(page, 'web-01')
  await run(page, 'systemctl status nginx')
  await page.getByTestId('toggle-sftp').click()
  await page.getByTestId('sftp-entry-var').dblclick()
  await page.getByTestId('sftp-entry-www').dblclick()
  await expect(page.getByTestId('sftp-entry-index.html')).toBeVisible()
  await page.waitForTimeout(4000)
  await shot(page, 'sftp-sidebar')
})

test('file-tab', async () => {
  const server = await demoServer()
  const { app, page } = await start()
  await redirect(app, server.port)
  await login(page, 'Website files')
  await expect(page.getByTestId('remote-entry-index.html')).toBeVisible()
  await page.getByTestId('local-entry-website').dblclick()
  await page.getByTestId('local-entry-index.html').click()
  await page.getByTestId('local-entry-sitemap.xml').click({ modifiers: ['Control'] })
  await shot(page, 'file-tab')
})

test('sudo', async () => {
  // The emulated sudo works with real paths
  const root = '/tmp/web-01'
  mkdirSync(root, { recursive: true })
  const server = await demoServer({ root, realPaths: true, protectedPaths: [join(root, 'etc/ssl/private')], sudoPassword: PASSWORD })
  const { app, page } = await start({ settings: { sudoWarning: false } })
  await redirect(app, server.port)
  await connect(page, 'web-01')
  await page.getByTestId('toggle-sftp').click()
  for (const name of ['etc', 'ssl', 'private']) await page.getByTestId(`sftp-entry-${name}`).dblclick()
  await page.getByTestId('sudo-password').fill(PASSWORD)
  await page.getByTestId('sudo-submit').click()
  await expect(page.getByTestId('sftp-entry-example.com.key')).toBeVisible()
  await page.waitForTimeout(4000)
  await shot(page, 'sudo')
})

test('terminal-editor', async () => {
  const root = '/tmp/web-02'
  // Lock files of nano from an interrupted run
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  // The test server has no terminal of its own: nano runs in one that "script" provides
  const shell = join(mkdtempSync(join(tmpdir(), 'linterm-shell-')), 'shell')
  writeFileSync(
    shell,
    `#!/bin/sh
case "$2" in
  # The app sends the command hex encoded; this is "nginx.conf"
  *6e67696e782e636f6e66*) export TERM=xterm-256color COMMAND="stty rows 32 cols 82; $2"; exec script -qfec 'sh -c "$COMMAND"' /dev/null ;;
  *) exec sh -c "$2" ;;
esac
`
  )
  chmodSync(shell, 0o755)
  const server = await demoServer({ root, realPaths: true, realExec: { shell: [shell] } })
  const { app, page } = await start({ settings: { theme: 'dark' } })
  await redirect(app, server.port)
  await connect(page, 'web-02')
  await page.getByTestId('toggle-sftp').click()
  for (const name of ['etc', 'nginx', 'nginx.conf']) await page.getByTestId(`sftp-entry-${name}`).dblclick()
  await expect.poll(() => terminalText(page, 1)).toContain('worker_processes')
  await shot(page, 'terminal-editor')
  await expectTerminalFocus(page, 1)
  await page.keyboard.press('Control+X')
  await expect(page.getByTestId('tab-1')).toHaveCount(0)
})

test('rdp-token-prompt and rdp-certificate', async () => {
  const { key, cert } = selfSignedCert('desktop-2fa.example.com')
  const server = await startFakeRdp({ protocol: 2, key, cert })
  const { app, page } = await start()
  await redirect(app, server.port)
  await page.getByTestId('tree-item-Desktop (2FA)').dblclick()
  await page.getByTestId('prompt-password').fill(PASSWORD)
  await page.getByTestId('prompt-token').fill('482913')
  await shot(page, 'rdp-token-prompt')
  await page.getByTestId('prompt-submit').click()
  await expect(page.getByText('Unknown certificate')).toBeVisible({ timeout: 15_000 })
  await shot(page, 'rdp-certificate')
})

test('rdp-editor', async () => {
  const { page } = await start()
  await page.getByTestId('tree-item-Desktop (2FA)').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit …' }).click()
  // The group is open because the session has its own setting
  await page.getByTestId('session-options-token').scrollIntoViewIfNeeded()
  await shot(page, 'rdp-editor')
})

const NETWORK = [
  folder(
    'Network',
    session('core-switch', { protocol: 'telnet', host: '192.0.2.20', port: 23, username: '' }),
    session('firewall'),
    session('Workstation', { protocol: 'vnc', port: 5900, username: '' })
  ),
  folder('Tools', session('Web container', { protocol: 'command', host: 'localhost', command: 'docker exec -it web sh', commandImported: true }))
]

test('telnet-editor and command-editor', async () => {
  const { page } = await start({ tree: NETWORK })
  await page.getByTestId('new-menu').click()
  await page.getByTestId('new-session').click()
  await page.getByTestId('session-protocol').selectOption('telnet')
  await page.getByTestId('session-host').fill('192.0.2.21')
  await page.getByTestId('session-name').fill('access-switch')
  await shot(page, 'telnet-editor')
  await page.getByTestId('session-protocol').selectOption('command')
  await page.getByTestId('session-command').fill('docker exec -it web sh')
  await page.getByTestId('session-name').fill('Web container')
  await shot(page, 'command-editor')
})

test('command-prompt', async () => {
  const { page } = await start({ tree: NETWORK })
  await page.getByTestId('tree-item-Web container').dblclick()
  await expect(page.getByTestId('local-command-text')).toBeVisible()
  await shot(page, 'command-prompt')
  await page.getByTestId('local-command-cancel').click()
})

test('serial and serial-editor', async () => {
  const path = '/dev/ttyUSB0'
  test.skip(existsSync(path) || !writable('/dev'), 'needs a user who can create /dev/ttyUSB0')
  const list = join(mkdtempSync(join(tmpdir(), 'linterm-ports-')), 'ports.json')
  writeFileSync(list, JSON.stringify([{ path, pnpId: 'usb-Example_USB_Serial_X1-if00-port0', serialNumber: 'X1', vendorId: '0403', productId: '6001' }]))
  const { page } = await start({ tree: NETWORK, env: { LINTERM_SERIAL_PORTS_FILE: list } })
  const device = await startSerialDevice()
  symlinkSync(device.path, path)
  try {
    await page.getByTestId('sidebar-serial-ttyUSB0').click()
    await page.getByTestId('serial-dialog-submit').click()
    await expect(page.getByTestId('serial-open')).toBeVisible()
    device.send(
      [
        'Press RETURN to get started.', '', 'core-switch>show version', 'Switch software, version 15.2', 'Uptime is 41 weeks, 3 days, 2 hours', '',
        '24 Gigabit Ethernet interfaces', '512K bytes of flash memory', '', 'core-switch>'
      ].join('\r\n')
    )
    await expect.poll(() => terminalText(page)).toContain('flash memory')
    await shot(page, 'serial')
    await page.getByTestId('sidebar-serial-ttyUSB0').click({ button: 'right' })
    await page.getByTestId('serial-save-session').click()
    await page.getByTestId('session-name').fill('core-switch console')
    await shot(page, 'serial-editor')
  } finally {
    rmSync(path, { force: true })
    device.unplug()
  }
})

function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

test('vnc', async () => {
  const target = process.env.LINTERM_DOCS_VNC
  test.skip(!target, 'needs a VNC server in LINTERM_DOCS_VNC')
  const [host = '', port = '', password = ''] = target!.split(':')
  const { app, page } = await start({ tree: NETWORK })
  await redirect(app, Number(port), host)
  await page.getByTestId('tree-item-Workstation').dblclick()
  await page.getByTestId('prompt-password').fill(password)
  await page.getByTestId('prompt-submit').click()
  await expect(page.getByTestId('tab-type-vnc')).toBeVisible()
  await expect(page.getByTestId('vnc-overlay')).toHaveCount(0)
  await page.waitForTimeout(1500)
  await shot(page, 'vnc')
})

test('rdp-desktop', async () => {
  const target = process.env.LINTERM_DOCS_RDP
  test.skip(!target, 'needs an RDP server in LINTERM_DOCS_RDP')
  const [host = '', port = '', username = '', password = ''] = target!.split(':')
  const tree = TREE.map((f) => (f.name === 'Remote desktops' ? folder('Remote desktops', session('Desktop', { username, rdpServerLogon: false }, rdp)) : f))
  const { app, page } = await start({ tree })
  await redirect(app, Number(port), host)
  await page.getByTestId('tree-item-Desktop').dblclick()
  await page.getByTestId('prompt-password').fill(password)
  await page.getByTestId('prompt-submit').click()
  await page.getByTestId('hostkey-accept').click({ timeout: 15_000 })
  await expect(page.getByTestId('rdp-overlay')).toHaveCount(0, { timeout: 30_000 })
  // Made for xrdp with autorun and stored credentials: its logon window only asks for the session type
  await page.waitForTimeout(2000)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(12_000)
  await shot(page, 'rdp-desktop')
})

test('ssh-keygen', async () => {
  const { page } = await start()
  await openSettings(page, 'ssh')
  await page.getByTestId('keygen-open').click()
  await page.getByTestId('keygen-comment').fill('demo@workstation')
  await page.getByTestId('keygen-passphrase').fill(PASSWORD)
  await page.getByTestId('keygen-repeat').fill(PASSWORD)
  await shot(page, 'ssh-keygen')
})
