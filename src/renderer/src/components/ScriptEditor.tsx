import { autocompletion, closeCompletion, completionStatus, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, HighlightStyle, indentUnit, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { perl } from '@codemirror/legacy-modes/mode/perl'
import { powerShell } from '@codemirror/legacy-modes/mode/powershell'
import { python } from '@codemirror/legacy-modes/mode/python'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { closeSearchPanel, highlightSelectionMatches, search, searchKeymap, searchPanelOpen } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  MatchDecorator,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { scriptLanguage, type ActionPlatform, type ScriptLanguage } from '@shared/actions'

/** Variables the editor knows: parameters of the action and built-in LINTERM_* variables */
export interface EditorVars {
  params: { name: string; label: string }[]
  builtins: { name: string; description: string }[]
}

export interface ScriptEditorHandle {
  /** Inserts `${NAME}` at the cursor and focuses the editor */
  insertVar(name: string): void
  focus(): void
}

/**
 * Closes the autocompletion or the search panel of the editor that contains `target`, if one is open.
 * Dialogs see Escape before the editor does, so they call this first to let Escape close those.
 */
export function closeEditorPopup(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const dom = target.closest<HTMLElement>('.cm-editor')
  const view = dom ? EditorView.findFromDOM(dom) : null
  if (!view) return false
  if (completionStatus(view.state) !== null) return closeCompletion(view)
  if (searchPanelOpen(view.state)) {
    closeSearchPanel(view)
    view.focus()
    return true
  }
  return false
}

const LANGUAGES: Record<ScriptLanguage, Extension> = {
  shell: StreamLanguage.define(shell),
  powershell: StreamLanguage.define(powerShell),
  python: StreamLanguage.define(python),
  perl: StreamLanguage.define(perl),
  plain: []
}

const highlight = HighlightStyle.define([
  { tag: [tags.comment, tags.meta], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.modifier], color: 'var(--code-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--code-string)' },
  { tag: [tags.number, tags.bool, tags.atom], color: 'var(--code-number)' },
  { tag: [tags.variableName, tags.special(tags.variableName), tags.definition(tags.variableName)], color: 'var(--code-variable)' },
  { tag: [tags.standard(tags.variableName), tags.standard(tags.name), tags.function(tags.variableName)], color: 'var(--code-builtin)' },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: 'var(--text-2)' }
])

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '12.5px', backgroundColor: 'var(--code-bg)', color: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { padding: '8px 0', caretColor: 'var(--accent)' },
  '.cm-gutters': { backgroundColor: 'var(--code-bg)', color: 'var(--text-3)', border: 'none', paddingLeft: '6px' },
  '.cm-lineNumbers .cm-gutterElement': { paddingRight: '12px', minWidth: '28px' },
  '.cm-activeLine': { backgroundColor: 'var(--bg-hover)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-2)' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--bg-selected) !important' },
  '.cm-selectionMatch': { backgroundColor: 'var(--bg-active)' },
  '.cm-matchingBracket': { backgroundColor: 'var(--bg-active)', outline: '1px solid var(--border-strong)' },
  '.cm-var-param, .cm-var-param *': { color: 'var(--accent) !important' },
  '.cm-var-param': { backgroundColor: 'var(--bg-segment)', borderRadius: '3px' },
  '.cm-var-builtin, .cm-var-builtin *': { color: 'var(--code-builtin) !important' },
  '.cm-tooltip': { backgroundColor: 'var(--bg-elevated)', border: 'none', borderRadius: '6px', boxShadow: 'var(--shadow-pop)', color: 'var(--text)' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px', fontFamily: 'var(--font-mono)', fontSize: '12px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' },
  '.cm-completionDetail': { fontFamily: 'var(--font-sans)', marginLeft: '10px', fontStyle: 'normal', opacity: '0.7' },
  '.cm-panels': { backgroundColor: 'var(--bg-window)', color: 'var(--text)', borderColor: 'var(--border)' },
  '.cm-panel.cm-search': { fontFamily: 'var(--font-sans)', fontSize: '12px', padding: '4px 8px' },
  '.cm-panel.cm-search input, .cm-panel.cm-search button': { fontSize: '12px' },
  '.cm-textfield': { backgroundColor: 'var(--bg-input)', border: '1px solid var(--border-strong)', borderRadius: '4px', color: 'var(--text)' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', borderRadius: '4px', color: 'var(--text)' }
})

/** Marks $NAME / ${NAME…} of parameters and built-in variables in the text */
function varMarks(getVars: () => EditorVars): Extension {
  const param = Decoration.mark({ class: 'cm-var-param' })
  const builtin = Decoration.mark({ class: 'cm-var-builtin' })
  const decorator = new MatchDecorator({
    regexp: /\$\{?env:([A-Za-z_][A-Za-z0-9_]*)\}?|\$\{[#!]?([A-Za-z_][A-Za-z0-9_]*)[^}\n]*\}|\$([A-Za-z_][A-Za-z0-9_]*)/gi,
    decoration: (m) => {
      const name = m[1] ?? m[2] ?? m[3] ?? ''
      const vars = getVars()
      if (vars.params.some((p) => p.name === name)) return param
      if (vars.builtins.some((b) => b.name === name)) return builtin
      return null
    }
  })
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = decorator.createDeco(view)
      }
      update(u: ViewUpdate): void {
        // Parameters change with the text; rebuilding the visible range is cheap
        this.decorations = decorator.createDeco(u.view)
      }
    },
    { decorations: (v) => v.decorations }
  )
}

/** Suggests parameters and built-in variables after `$` (and on Ctrl+Space) */
function varCompletions(getVars: () => EditorVars, windows: () => boolean) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const word = ctx.matchBefore(windows() ? /\$(?:env:)?[A-Za-z0-9_]*/i : /\$\{?[A-Za-z0-9_]*/)
    if (!word && !ctx.explicit) return null
    const from = word ? word.from : ctx.pos
    const vars = getVars()
    const ref = (name: string): string => (windows() ? `$env:${name}` : `\${${name}}`)
    return {
      from,
      validFor: windows() ? /^\$(?:env:)?[A-Za-z0-9_]*$/i : /^\$\{?[A-Za-z0-9_]*$/,
      options: [
        ...vars.params.map((p) => ({ label: ref(p.name), detail: p.label, type: 'variable', boost: 1 })),
        ...vars.builtins.map((b) => ({ label: ref(b.name), detail: b.description, type: 'constant' }))
      ]
    }
  }
}

/**
 * Code editor for action scripts (CodeMirror): syntax highlighting by the interpreter in the first line,
 * line numbers, search, undo, and suggestions for parameters and built-in variables.
 */
export const ScriptEditor = forwardRef<
  ScriptEditorHandle,
  {
    value: string
    onChange: (value: string) => void
    vars: EditorVars
    label: string
    /** Windows actions are PowerShell scripts and use $env:NAME */
    platform?: ActionPlatform
    onCursor?: (line: number, col: number) => void
  }
>(function ScriptEditor({ value, onChange, vars, label, platform, onCursor }, ref) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const varsRef = useRef(vars)
  varsRef.current = vars
  const callbacks = useRef({ onChange, onCursor })
  callbacks.current = { onChange, onCursor }
  const platformRef = useRef(platform)
  platformRef.current = platform
  const languageRef = useRef<{ compartment: Compartment; current: ScriptLanguage } | null>(null)

  useEffect(() => {
    const language = new Compartment()
    const lang = { compartment: language, current: scriptLanguage(value, platformRef.current) }
    languageRef.current = lang
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          drawSelection(),
          history(),
          bracketMatching(),
          highlightSelectionMatches(),
          search({ top: true }),
          indentUnit.of('  '),
          EditorState.tabSize.of(2),
          language.of(LANGUAGES[lang.current]),
          syntaxHighlighting(highlight),
          varMarks(() => varsRef.current),
          autocompletion({ override: [varCompletions(() => varsRef.current, () => platformRef.current === 'windows')], icons: false }),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
          theme,
          EditorView.contentAttributes.of({ 'aria-label': label, 'data-testid': 'action-script', spellcheck: 'false' }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              const text = u.state.doc.toString()
              const next = scriptLanguage(text, platformRef.current)
              if (next !== lang.current) {
                lang.current = next
                // Reconfigure after this update has finished
                queueMicrotask(() => v.dispatch({ effects: language.reconfigure(LANGUAGES[next]) }))
              }
              callbacks.current.onChange(text)
            }
            if (u.docChanged || u.selectionSet) {
              const pos = u.state.selection.main.head
              const line = u.state.doc.lineAt(pos)
              callbacks.current.onCursor?.(line.number, pos - line.from + 1)
            }
          })
        ]
      })
    })
    view.current = v
    return () => {
      v.destroy()
      view.current = null
    }
    // The editor is created once per action (the parent remounts it with a key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The platform of the action changed: switch the highlighting
  useEffect(() => {
    const v = view.current
    const lang = languageRef.current
    if (!v || !lang) return
    const next = scriptLanguage(v.state.doc.toString(), platform)
    if (next === lang.current) return
    lang.current = next
    v.dispatch({ effects: lang.compartment.reconfigure(LANGUAGES[next]) })
  }, [platform])

  // Parameter names changed: redraw the marks
  const names = vars.params.map((p) => p.name).join(',')
  useEffect(() => {
    view.current?.dispatch({})
  }, [names])

  useImperativeHandle(ref, () => ({
    insertVar(name) {
      const v = view.current
      if (!v) return
      const text = platformRef.current === 'windows' ? `$env:${name}` : `\${${name}}`
      const { from, to } = v.state.selection.main
      v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true })
      v.focus()
    },
    focus() {
      view.current?.focus()
    }
  }))

  return <div ref={host} className="h-full min-h-0 overflow-hidden" />
})
