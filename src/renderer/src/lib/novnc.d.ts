/** The part of noVNC that LinTerm uses; the package has no type declarations */
declare module '@novnc/novnc' {
  export interface RfbOptions {
    shared?: boolean
    wsProtocols?: string[]
  }
  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, url: string, options?: RfbOptions)
    viewOnly: boolean
    scaleViewport: boolean
    showDotCursor: boolean
    background: string
    disconnect(): void
    focus(options?: FocusOptions): void
    sendCtrlAltDel(): void
    clipboardPasteFrom(text: string): void
  }
}
