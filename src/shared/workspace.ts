import { z } from 'zod'
import { paneIds, removePane, type PaneLayout } from './layout'
import { ConnectOverrideSchema, PROTOCOLS } from './types'

/** Open tabs and recently used sessions (workspace.json) */

/** Which tabs are opened again at startup */
export const RESTORE_TABS = ['all', 'pinned', 'off'] as const
export type RestoreTabs = (typeof RESTORE_TABS)[number]

export const TAB_NAME_MAX = 100
export const RECENT_MAX = 5
export const BOOKMARKS_MAX = 50
export const LOCAL_BOOKMARKS = 'local'

const IdSchema = z.string().min(1).max(200)
const TabBase = {
  pinned: z.boolean().catch(false),
  /** Name given by the user; missing: name of the session or shell */
  name: z.string().max(TAB_NAME_MAX).optional().catch(undefined)
}

export const SavedTabSchema = z.discriminatedUnion('kind', [
  z.object({
    ...TabBase,
    kind: z.literal('session'),
    sessionId: IdSchema,
    /** Tabs with the same value share one SSH connection */
    conn: IdSchema,
    /** "Connect as …": username, login method and key file, never a password */
    override: ConnectOverrideSchema.optional().catch(undefined),
    /** Shown while the session is not available, e.g. when a shared session file cannot be reached */
    label: z.string().max(500).catch(''),
    protocol: z.enum(PROTOCOLS).catch('ssh'),
    /** The tab shows the files of an SSH session instead of a terminal */
    files: z.boolean().optional().catch(undefined)
  }),
  z.object({ ...TabBase, kind: z.literal('local'), shell: z.string().max(1000).optional().catch(undefined) })
])
export type SavedTab = z.infer<typeof SavedTabSchema>

const LayoutSchema: z.ZodType<PaneLayout> = z.lazy(() =>
  z.union([
    z.object({ type: z.literal('pane'), id: IdSchema }),
    z.object({ type: z.literal('split'), id: IdSchema, direction: z.enum(['horizontal', 'vertical']), children: z.tuple([LayoutSchema, LayoutSchema]) })
  ])
)

const SavedTabsSchema = z.object({
  layout: LayoutSchema,
  groups: z
    .array(z.object({ id: IdSchema, tabs: z.array(SavedTabSchema).min(1).max(500), active: z.number().int().min(0) }))
    .min(1)
    .max(100),
  activeGroup: IdSchema.nullable()
})
export type SavedTabs = z.infer<typeof SavedTabsSchema>

export const WorkspaceFileSchema = z.object({
  version: z.literal(1),
  tabs: SavedTabsSchema.nullable().catch(null),
  /** IDs of the sessions opened last, newest first */
  recent: z.array(IdSchema).max(50).catch([]),
  /** When these sessions were opened last (milliseconds since 1970) */
  recentAt: z.record(IdSchema, z.number().int().min(0)).optional().catch(undefined),
  /** Bookmarked folders in file tabs: per session on the server, and LOCAL_BOOKMARKS for this computer */
  bookmarks: z.record(IdSchema, z.array(z.string().min(1).max(4096)).max(BOOKMARKS_MAX)).optional().catch(undefined)
})
export type WorkspaceFile = z.infer<typeof WorkspaceFileSchema>

export const DEFAULT_WORKSPACE_FILE: WorkspaceFile = { version: 1, tabs: null, recent: [] }

/** Puts a session at the start of the recently used ones */
export function addRecent(recent: readonly string[], sessionId: string): string[] {
  // More than are shown, so that the list stays filled when sessions are deleted
  return [sessionId, ...recent.filter((id) => id !== sessionId)].slice(0, RECENT_MAX * 4)
}

/**
 * The part of the saved tabs that is opened again: groups without remaining tabs disappear from the
 * layout. Returns null when nothing remains.
 */
export function tabsToRestore(saved: SavedTabs | null, mode: RestoreTabs, available: (tab: SavedTab) => boolean): SavedTabs | null {
  if (!saved || mode === 'off') return null
  const inLayout = paneIds(saved.layout)
  if (new Set(inLayout).size !== inLayout.length) return null
  const groups: SavedTabs['groups'] = []
  let layout: PaneLayout | null = saved.layout
  for (const id of inLayout) {
    const group = saved.groups.find((g) => g.id === id)
    const kept = (group?.tabs ?? []).filter((tab) => (mode === 'all' || tab.pinned) && available(tab))
    if (!group || kept.length === 0) {
      layout = layout && removePane(layout, id)
      continue
    }
    const active = group.tabs[group.active]
    groups.push({ id, tabs: kept, active: Math.max(0, active ? kept.indexOf(active) : 0) })
  }
  if (!layout || groups.length === 0) return null
  return { layout, groups, activeGroup: groups.some((g) => g.id === saved.activeGroup) ? saved.activeGroup : groups[0]!.id }
}
