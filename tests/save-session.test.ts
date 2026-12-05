import { describe, expect, it } from "vitest";
import { SaveSession } from "../shared/save-session";
import { emptyPrivacyWorkspace } from "../src/privacy/model";

describe("shared form saving", () => {
  it("serialises saves and preserves edits made while a revision is in flight", async () => {
    const calls: { revision: number; resolve: (r: { revision: number }) => void }[] = [];
    const session = new SaveSession("id", 1, emptyPrivacyWorkspace(), (_id, revision) => new Promise(resolve => calls.push({ revision, resolve })), () => {});
    session.update({ ...emptyPrivacyWorkspace(), assessments: [] }); const flush = session.flush();
    await Promise.resolve(); expect(calls[0]!.revision).toBe(1);
    session.update({ ...emptyPrivacyWorkspace(), rightsCases: [] }); void session.flush();
    calls[0]!.resolve({ revision: 2 }); await Promise.resolve(); await Promise.resolve();
    expect(calls).toHaveLength(2); expect(calls[1]!.revision).toBe(2);
    calls[1]!.resolve({ revision: 3 }); await flush;
    expect(session.revision).toBe(3); expect(session.dirty).toBe(false); expect(session.data.rightsCases).toEqual([]);
  });
  it("retains a draft after conflict and never silently retries an obsolete revision", async () => {
    let writes = 0;
    const session = new SaveSession("id", 1, emptyPrivacyWorkspace(), async () => { writes++; throw Object.assign(Error("Conflict"), { status: 409 }); }, () => {});
    session.update({ ...emptyPrivacyWorkspace(), assessments: [] }); await session.flush(); await session.flush();
    expect(writes).toBe(1); expect(session.conflict).toBe(true); expect(session.dirty).toBe(true); expect(session.data.assessments).toEqual([]);
    expect(() => session.update(emptyPrivacyWorkspace())).toThrow("Reload");
  });
  it("keeps failures recoverable and ignores completion from an abandoned workspace", async () => {
    let fail = true;
    const retry = new SaveSession("id", 1, emptyPrivacyWorkspace(), async () => { if (fail) throw Error("Offline"); return { revision: 2 }; }, () => {});
    retry.update(emptyPrivacyWorkspace()); await retry.flush(); expect(retry.dirty).toBe(true); expect(retry.conflict).toBe(false);
    fail = false; await retry.flush(); expect(retry.dirty).toBe(false);
    let finish!: (r: { revision: number }) => void;
    const old = new SaveSession("old", 1, emptyPrivacyWorkspace(), () => new Promise(r => { finish = r; }), () => {});
    old.update(emptyPrivacyWorkspace()); const pending = old.flush(); await Promise.resolve(); old.retire(); finish({ revision: 2 }); await pending;
    expect(old.revision).toBe(1);
  });
});
