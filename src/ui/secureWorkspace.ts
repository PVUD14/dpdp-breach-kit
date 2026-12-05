import { action, field, node } from "./privacyWorkspace";
import { decryptWorkspace, encryptWorkspace, maxEncryptedWorkspaceBytes } from "../privacy/workspaceEncryption";
import type { PrivacyWorkspace } from "../privacy/model";

export function secureWorkspaceControls(host: HTMLElement, api: {
  read(): PrivacyWorkspace; version(): number; hasDraft(): boolean; replace(workspace: PrivacyWorkspace): boolean;
  say(text: string): void; download(name: string, text: string, mime: string): void;
}) {
  const details = node("details"); details.className = "secure-workspace";
  details.append(node("summary", "Save or restore an encrypted workspace"), node("p", "Keep a password-protected copy on your device. Use a long, unique passphrase and keep it separately; the application cannot recover it. Save the current form before making a backup."));
  const form = node("div"), password = field(form, "Backup passphrase") as HTMLInputElement; form.className = "secure-workspace-fields";
  password.type = "password"; password.id = "workspace-passphrase"; password.autocomplete = "off"; password.minLength = 12; password.maxLength = 1024;
  const confirmation = field(form, "Repeat passphrase when saving") as HTMLInputElement;
  confirmation.type = "password"; confirmation.id = "workspace-passphrase-confirm"; confirmation.autocomplete = "off"; confirmation.maxLength = 1024;
  const picker = field(form, "Encrypted workspace to restore") as HTMLInputElement;
  picker.type = "file"; picker.id = "workspace-encrypted-file"; picker.accept = ".json,application/json";
  let busy = false;
  async function run(operation: "save" | "restore") {
    if (busy) return;
    if (api.hasDraft()) { api.say("Save the assessment form before backing up or restoring the workspace."); return; }
    if (operation === "save" && password.value !== confirmation.value) { api.say("The passphrases do not match."); return; }
    const file = picker.files?.[0], passphrase = password.value, revision = api.version();
    if (operation === "restore" && (!file || file.size > maxEncryptedWorkspaceBytes)) { api.say("Choose an encrypted workspace file no larger than 1.4 MB."); return; }
    busy = true; save.disabled = restore.disabled = true; api.say(operation === "save" ? "Encrypting workspace…" : "Unlocking workspace…");
    try {
      if (operation === "save") {
        const result = await encryptWorkspace(structuredClone(api.read()), passphrase);
        api.download("privacy-workspace.encrypted.json", result, "application/json");
        api.say(revision === api.version() && !api.hasDraft() ? "Encrypted backup download requested. Confirm it was saved before closing." : "An earlier saved snapshot was downloaded. Save your newer edits and make another backup.");
      } else {
        const workspace = await decryptWorkspace(await file!.text(), passphrase);
        if (revision !== api.version() || api.hasDraft()) { api.say("The workspace changed while unlocking. Restore the file again after saving your edits."); return; }
        if (api.replace(workspace)) api.say("Encrypted workspace restored.");
      }
    } catch (error) { api.say(error instanceof Error ? error.message : "The encrypted backup operation failed."); }
    finally { password.value = confirmation.value = ""; picker.value = ""; busy = false; save.disabled = restore.disabled = false; }
  }
  const save = action("Download encrypted backup", () => { void run("save"); }), restore = action("Restore encrypted backup", () => { void run("restore"); });
  form.append(save, restore); details.append(form); host.append(details);
  details.addEventListener("toggle", () => { if (!details.open) password.value = confirmation.value = ""; });
}
