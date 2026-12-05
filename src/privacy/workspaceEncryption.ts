import { maxWorkspaceBytes, objectWithKeys, parsePrivacyWorkspace, validatePrivacyWorkspace, type PrivacyWorkspace } from "./model";

const iterations = 600_000;
const context = new TextEncoder().encode("dpdp-encrypted-workspace:1:PBKDF2-SHA256:600000:AES-256-GCM");
export const maxEncryptedWorkspaceBytes = 1_400_000;
const encode = (bytes: Uint8Array) => { let text = ""; for (const b of bytes) text += String.fromCharCode(b); return btoa(text); };
const decode = (value: unknown, size?: number) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4) throw Error("Invalid encrypted workspace encoding.");
  const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
  if (size !== undefined && bytes.length !== size || encode(bytes) !== value) throw Error("Invalid encrypted workspace encoding.");
  return bytes;
};
async function key(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  if (passphrase.length < 12 || passphrase.length > 1024 || passphrase.trim().length < 12) throw Error("Use a passphrase of at least 12 characters, preferably several unrelated words.");
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function encryptWorkspace(workspace: PrivacyWorkspace, passphrase: string): Promise<string> {
  const issue = validatePrivacyWorkspace(workspace); if (issue) throw Error(issue);
  const bytes = new TextEncoder().encode(JSON.stringify(workspace));
  if (bytes.length > maxWorkspaceBytes) throw Error("The workspace exceeds the 1 MB backup limit.");
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: context, tagLength: 128 }, await key(passphrase, salt), bytes);
  return JSON.stringify({ format: "dpdp-encrypted-workspace", version: 1, kdf: "PBKDF2-SHA256", iterations, cipher: "AES-256-GCM", salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) });
}
export async function decryptWorkspace(text: string, passphrase: string): Promise<PrivacyWorkspace> {
  if (new TextEncoder().encode(text).length > maxEncryptedWorkspaceBytes) throw Error("The encrypted workspace is too large.");
  let raw: unknown; try { raw = JSON.parse(text); } catch { throw Error("Choose a valid encrypted workspace file."); }
  if (!objectWithKeys(raw, ["format", "version", "kdf", "iterations", "cipher", "salt", "iv", "ciphertext"]) || raw["format"] !== "dpdp-encrypted-workspace" || raw["version"] !== 1 || raw["kdf"] !== "PBKDF2-SHA256" || raw["iterations"] !== iterations || raw["cipher"] !== "AES-256-GCM") throw Error("Unsupported encrypted workspace format.");
  const salt = decode(raw["salt"], 16), iv = decode(raw["iv"], 12), ciphertext = decode(raw["ciphertext"]);
  if (ciphertext.length < 16 || ciphertext.length > maxWorkspaceBytes + 16) throw Error("Invalid encrypted workspace size.");
  const derived = await key(passphrase, salt);
  let plaintext: ArrayBuffer;
  try { plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: context, tagLength: 128 }, derived, ciphertext); }
  catch { throw Error("Could not unlock this file. Check the passphrase and that the file is intact."); }
  return parsePrivacyWorkspace(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
}
