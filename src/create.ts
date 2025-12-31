/**
 * Intent Creation
 *
 * Functions for creating new intent manifests.
 */

import {
  type IntentManifest,
  type CreateIntentInput,
  CreateIntentInputSchema,
  INTENT_VERSION,
  generateUUID,
  nowISO,
  ValidationError,
} from "@intentrail/core";

/**
 * Create a new unsigned intent manifest.
 *
 * @param input - Intent creation parameters
 * @returns Unsigned intent manifest
 * @throws ValidationError if input is invalid
 *
 * @example
 * ```typescript
 * const intent = createIntent({
 *   expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
 *   network: "mainnet-beta",
 *   action: "swap",
 *   actor: { wallet_pubkey: "7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV" },
 *   constraints: {
 *     max_spend: [{ mint: SOL_MINT, amount: "1000000000" }],
 *     min_receive: [{ mint: USDC_MINT, amount: "95000000" }],
 *     allowed_programs: [],
 *     forbidden_accounts: [],
 *   },
 *   preconditions: {
 *     required_accounts: [],
 *     token_accounts: [],
 *     blockhash_ttl_seconds: 60,
 *   },
 *   metadata: {
 *     dapp: { name: "My App", url: "https://myapp.com" },
 *     human_summary: "Swap 1 SOL for at least 95 USDC",
 *   },
 * });
 * ```
 */
export function createIntent(input: CreateIntentInput): IntentManifest {
  // Validate input
  const result = CreateIntentInputSchema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(
      result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      }))
    );
  }

  const validated = result.data;

  // Build the manifest with auto-generated fields
  const manifest: IntentManifest = {
    intent_version: INTENT_VERSION,
    intent_id: validated.intent_id ?? generateUUID(),
    created_at: validated.created_at ?? nowISO(),
    expires_at: validated.expires_at,
    chain: "solana",
    network: validated.network,
    action: validated.action,
    actor: validated.actor,
    constraints: validated.constraints,
    preconditions: validated.preconditions,
    execution_hints: validated.execution_hints ?? {},
    metadata: validated.metadata,
    signatures: [],
  };

  return manifest;
}

/**
 * Create an intent with automatic expiration.
 *
 * @param input - Intent creation parameters (expires_at optional)
 * @param expiresInMs - Expiration duration in milliseconds (default: 15 minutes)
 * @returns Unsigned intent manifest
 */
export function createIntentWithExpiry(
  input: Omit<CreateIntentInput, "expires_at"> & { expires_at?: string },
  expiresInMs = 15 * 60 * 1000
): IntentManifest {
  const expires_at = input.expires_at ?? new Date(Date.now() + expiresInMs).toISOString();
  return createIntent({ ...input, expires_at });
}

