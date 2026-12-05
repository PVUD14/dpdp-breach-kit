import { describe, expect, it } from "vitest";
import { emptyPrivacyWorkspace } from "../src/privacy/model";
import { newAssessment } from "../src/privacy/assessment";
import { decryptWorkspace, encryptWorkspace } from "../src/privacy/workspaceEncryption";

const phrase = "test-only four unrelated words";
describe("encrypted workspace backups", () => {
  it("round trips the complete workspace with fresh salts and nonces", async () => {
    const workspace = { ...emptyPrivacyWorkspace(), assessments: [newAssessment("test", "2026-12-05")] };
    workspace.assessments[0]!.profile.organisation = "Confidential fictional company";
    const first = await encryptWorkspace(workspace, phrase), second = await encryptWorkspace(workspace, phrase);
    expect(first).not.toContain("Confidential fictional company"); expect(first).not.toBe(second);
    expect(await decryptWorkspace(first, phrase)).toEqual(workspace);
  });
  it("rejects wrong passwords, tampering and unsupported derivation parameters", async () => {
    const text = await encryptWorkspace(emptyPrivacyWorkspace(), phrase), raw = JSON.parse(text) as Record<string, unknown>;
    await expect(decryptWorkspace(text, "a different long passphrase")).rejects.toThrow("Could not unlock");
    const ciphertext = String(raw["ciphertext"]);
    await expect(decryptWorkspace(JSON.stringify({ ...raw, ciphertext: (ciphertext[0] === "A" ? "B" : "A") + ciphertext.slice(1) }), phrase)).rejects.toThrow("Could not unlock");
    for (const patch of [{ iterations: 1 }, { iterations: 10_000_000 }, { iv: "bad" }, { salt: "AAAA" }, { extra: "field" }]) await expect(decryptWorkspace(JSON.stringify({ ...raw, ...patch }), phrase)).rejects.toThrow();
    await expect(encryptWorkspace(emptyPrivacyWorkspace(), "short")).rejects.toThrow("at least 12");
  });
});
