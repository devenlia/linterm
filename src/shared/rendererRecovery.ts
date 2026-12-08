/**
 * Decides whether a terminal may switch back to the GPU (WebGL) renderer after the
 * GPU context was lost, e.g. after the system resumed from sleep or the GPU process
 * restarted. Repeated losses in a short time mean the GPU is not usable, so the
 * terminal then stays on the slower but reliable DOM renderer.
 */
export class RendererRecovery {
  private losses: number[] = []

  constructor(
    /** Losses allowed within the window before the GPU renderer is given up */
    private readonly maxLosses = 3,
    private readonly windowMs = 60_000
  ) {}

  /** Records a context loss. Returns true if the GPU renderer should be created again. */
  lost(now: number): boolean {
    this.losses = this.losses.filter((t) => now - t < this.windowMs)
    this.losses.push(now)
    return this.losses.length < this.maxLosses
  }
}
