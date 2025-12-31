/**
 * Intent Verification
 *
 * Functions for verifying intent manifests and signatures.
 */

import * as ed25519 from "@noble/ed25519";
import {
  type IntentManifest,
  type VerificationResult,
  hashManifest,
  hexToBuffer,
  safeValidateManifest,
  isExpired,
  SUPPORTED_VERSIONS,
} from "@intentrail/core";
import { base58ToBytes } from "./sign.js";

// Configure ed25519 to use Web Crypto
if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.subtle) {
  ed25519.etc.sha512Async = async (message: Uint8Array) => {
    const hashBuffer = await globalThis.crypto.subtle.digest("SHA-512", message);
    return new Uint8Array(hashBuffer);
  };
}

/**
 * Verification options.
 */
export interface VerifyOptions {
  /** Skip expiration check */
  skipExpiry?: boolean;
  /** Skip signature verification */
  skipSignatures?: boolean;
  /** Current time for expiration check (ISO string or Date) */
  currentTime?: string | Date;
  /** Required signers (must have signatures from all) */
  requiredSigners?: string[];
  /** Expected network */
  expectedNetwork?: "mainnet-beta" | "devnet";
}

/**
 * Verify an intent manifest.
 *
 * Checks:
 * - Schema validation
 * - Version compatibility
 * - Expiration
 * - Signature validity (ed25519)
 * - Required signers (if specified)
 * - Network match (if specified)
 *
 * @param intent - The intent to verify
 * @param options - Verification options
 * @returns Verification result with ok flag and errors
 *
 * @example
 * ```typescript
 * const result = await verifyIntent(intent);
 * if (result.ok) {
 *   console.log("Intent is valid");
 * } else {
 *   console.error("Verification failed:", result.errors);
 * }
 * ```
 */
export async function verifyIntent(
  intent: IntentManifest,
  options: VerifyOptions = {}
): Promise<VerificationResult> {
  const errors: VerificationResult["errors"] = [];

  // 1. Schema validation
  const schemaResult = safeValidateManifest(intent);
  if (!schemaResult.success) {
    return {
      ok: false,
      errors: schemaResult.errors!.map((e) => ({
        code: "VALIDATION_ERROR",
        message: e.message,
        field: e.path,
      })),
    };
  }

  // 2. Version check
  if (!SUPPORTED_VERSIONS.includes(intent.intent_version as "1.0")) {
    errors.push({
      code: "UNSUPPORTED_VERSION",
      message: `Unsupported version: ${intent.intent_version}`,
      field: "intent_version",
    });
  }

  // 3. Expiration check
  if (!options.skipExpiry) {
    const currentTime = options.currentTime
      ? new Date(options.currentTime).toISOString()
      : new Date().toISOString();

    if (isExpired(intent.expires_at)) {
      errors.push({
        code: "INTENT_EXPIRED",
        message: `Intent expired at ${intent.expires_at}`,
        field: "expires_at",
      });
    }
  }

  // 4. Network check
  if (options.expectedNetwork && intent.network !== options.expectedNetwork) {
    errors.push({
      code: "NETWORK_MISMATCH",
      message: `Expected network ${options.expectedNetwork}, got ${intent.network}`,
      field: "network",
    });
  }

  // 5. Signature verification
  if (!options.skipSignatures && intent.signatures.length > 0) {
    const hash = await hashManifest(intent);
    const hashBytes = hexToBuffer(hash);

    for (const sig of intent.signatures) {
      try {
        const publicKeyBytes = base58ToBytes(sig.signer);
        const signatureBytes = base58ToBytes(sig.signature);

        const isValid = await ed25519.verifyAsync(
          signatureBytes,
          hashBytes,
          publicKeyBytes
        );

        if (!isValid) {
          errors.push({
            code: "INVALID_SIGNATURE",
            message: `Invalid signature from ${sig.signer}`,
            field: `signatures[${sig.signer}]`,
          });
        }
      } catch (error) {
        errors.push({
          code: "INVALID_SIGNATURE",
          message: `Failed to verify signature from ${sig.signer}: ${error instanceof Error ? error.message : "Unknown error"}`,
          field: `signatures[${sig.signer}]`,
        });
      }
    }
  }

  // 6. Required signers check
  if (options.requiredSigners) {
    const signers = new Set(intent.signatures.map((s) => s.signer));
    for (const required of options.requiredSigners) {
      if (!signers.has(required)) {
        errors.push({
          code: "INVALID_SIGNATURE",
          message: `Missing required signature from ${required}`,
          field: "signatures",
        });
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}

/**
 * Quick check if an intent is valid (schema + not expired).
 * Does not verify signatures.
 */
export async function isValidIntent(intent: IntentManifest): Promise<boolean> {
  const result = await verifyIntent(intent, { skipSignatures: true });
  return result.ok;
}

/**
 * Verify a single signature against an intent.
 */
export async function verifySignature(
  intent: IntentManifest,
  signer: string
): Promise<boolean> {
  const sig = intent.signatures.find((s) => s.signer === signer);
  if (!sig) return false;

  try {
    const hash = await hashManifest(intent);
    const hashBytes = hexToBuffer(hash);
    const publicKeyBytes = base58ToBytes(signer);
    const signatureBytes = base58ToBytes(sig.signature);

    return await ed25519.verifyAsync(signatureBytes, hashBytes, publicKeyBytes);
  } catch {
    return false;
  }
}

