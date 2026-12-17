export class ExplicitTitle {
  private named = false;
  private pending = 0;
  private started = 0;

  get active(): boolean {
    return this.named || this.pending > 0;
  }

  /** Whether a client rename is in flight. */
  get changing(): boolean {
    return this.pending > 0;
  }

  /** Whether a client named the session and no rename is in flight: a title
   *  stored since by someone else (a `/rename`) may still be adopted. */
  get settledByClient(): boolean {
    return this.named && this.pending === 0;
  }

  get renames(): number {
    return this.started;
  }

  reset(): void {
    this.named = false;
  }

  async apply(persist: () => Promise<boolean>): Promise<void> {
    this.pending++;
    this.started++;
    try {
      if (await persist()) this.named = true;
    } finally {
      this.pending--;
    }
  }
}
