import { isVaultProvider, VAULT_PROVIDERS } from "./keyVault.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("Fish Audio is a first-class vault provider", () => {
  assert(
    VAULT_PROVIDERS.includes("fish"),
    "Fish Audio should be in the vault provider list.",
  );
  assert(
    isVaultProvider("fish"),
    "The admin guard should accept Fish Audio keys.",
  );
  assert(isVaultProvider("gemini"), "Existing providers must keep working.");
  assert(
    !isVaultProvider("openai"),
    "Unknown providers must still be rejected.",
  );
});
