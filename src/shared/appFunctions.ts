/**
 * Functions that depend on what surrounds the windows. The desktop app provides all of them. An environment without
 * one of them names it in `LinTermApi.missing`, and the windows leave out its controls, shortcuts and settings
 * instead of showing something that cannot work. This is not a restriction by an administrator; for those see policy.ts.
 */
export const APP_FUNCTIONS = [
  /** A shell on this computer */
  'localTerminal',
  'serialPorts',
  /** Sessions of the user, in addition to shared ones: create, import, export, connect once */
  'personalSessions',
  'sharedFiles',
  /** Master password, saved passwords and credentials */
  'savedPasswords',
  /** SSH agent and key files that are loaded for all sessions */
  'sshKeys',
  'actions',
  /** The files of this computer next to those of a host */
  'localFiles',
  /** Editing a file of a host, in a program on this computer or in a terminal */
  'fileEditors',
  'sudoMode',
  /** Session logs and application logs in a folder */
  'logs',
  'hostStats',
  /** Tabs from the last start */
  'restoreTabs',
  'updates',
  /** The window belongs to the app: every shortcut reaches it, it can take over system keys and ask before it closes */
  'ownWindow'
] as const
export type AppFunction = (typeof APP_FUNCTIONS)[number]
