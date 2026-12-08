import type { PrivacyWorkspace } from "../src/privacy/model";

import { compareWorkspaces } from "./workspace-merge";

export class SaveSession {
  private baseline: PrivacyWorkspace;
  data: PrivacyWorkspace;
  revision: number;
  private version = 0;
  private saved = 0;
  private running: Promise<void> | null = null;
  error = "";
  conflict = false;
  active = true;
  constructor(readonly id: string, revision: number, data: PrivacyWorkspace,
    private readonly save: (id: string, revision: number, data: PrivacyWorkspace) => Promise<{ revision: number }>,
    private readonly changed: () => void) { this.data = data; this.baseline = structuredClone(data); this.revision = revision; }
  get dirty() { return this.version !== this.saved; }
  get busy() { return this.running !== null; }
  update(data: PrivacyWorkspace) {
    if (!this.active || this.conflict) throw Error("Reload and reconcile this workspace before saving more changes.");
    this.data = data; this.version++; this.changed();
  }
  async flush(): Promise<void> {
    if (this.running) return this.running;
    if (!this.active || this.conflict || !this.dirty) return;
    this.error = "";
    const work = async () => {
      while (this.active && this.dirty && !this.conflict) {
        const version = this.version, snapshot = structuredClone(this.data);
        try {
          const result = await this.save(this.id, this.revision, snapshot);
          if (!this.active) return;
          this.baseline = snapshot; this.revision = result.revision; this.saved = version; this.changed();
        } catch (error) {
          if (!this.active) return;
          this.conflict = Boolean(error && typeof error === "object" && "status" in error && error.status === 409);
          this.error = error instanceof Error ? error.message : "Saving failed. Keep this page open and export a backup.";
          this.changed(); return;
        }
      }
    };
    // Defer the worker so synchronous failures cannot run before running is assigned.
    this.running = Promise.resolve().then(work); this.changed();
    try { await this.running; } finally { this.running = null; this.changed(); }
  }
  compare(latest: PrivacyWorkspace) {
    if (!this.active || !this.conflict || this.busy) throw Error("Open a conflicted workspace first.");
    return compareWorkspaces(this.baseline,this.data,latest);
  }
  acceptComparison(latest: PrivacyWorkspace, revision: number) {
    if (!Number.isSafeInteger(revision) || revision < this.revision) throw Error("Reload the latest saved revision.");
    const comparison = this.compare(latest);
    if (!comparison.merged) throw Error(comparison.reason);
    this.baseline = structuredClone(latest);
    this.data = comparison.merged; this.revision = revision;
    this.conflict = false; this.error = ""; this.version++;
    if (JSON.stringify(this.data) === JSON.stringify(latest)) this.saved = this.version;
    this.changed();
  }
  retire() { this.active = false; }
}
