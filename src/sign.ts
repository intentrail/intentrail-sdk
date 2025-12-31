/**
 * Intent Signing
 *
 * Functions for signing intent manifests.
 */

import {
  type IntentManifest,
  type IntentSignature,
  hashManifest,
  hexToBuffer,
  InvalidSignatureError,
  SerializationError,
} from "@intentrail/core";

/**
 * Callback function for signing a message.
 * Compatible with Solana wallet adapters.
 */
export type SignerFunction = (message: Uint8Array) => Promise<Uint8Array>;

/**
 * Signer interface with public key and sign function.
 */
export interface Signer {
  /** Base58-encoded public key */
  publicKey: string;
  /** Sign function */
  sign: SignerFunction;
}

/**
 * Sign an intent manifest.
 *
 * @param intent - The intent to sign
 * @param signer - Signer object with publicKey and sign function
 * @returns Intent with signature attached
 *
 * @example
 * ```typescript
 * const signedIntent = await signIntent(intent, {
 *   publicKey: wallet.publicKey.toBase58(),
 *   sign: (msg) => wallet.signMessage(msg),
 * });
 * ```
 */
export async function signIntent(
  intent: IntentManifest,
  signer: Signer
): Promise<IntentManifest> {
  try {
    // Get the hash of the manifest (excludes signatures)
    const hash = await hashManifest(intent);
    const hashBytes = hexToBuffer(hash);

    // Sign the hash
    const signatureBytes = await signer.sign(hashBytes);

    // Encode signature as base58
    const signature = bytesToBase58(signatureBytes);

    // Create signature entry
    const sigEntry: IntentSignature = {
      signer: signer.publicKey,
      signature,
    };

    // Return new intent with signature appended
    return {
      ...intent,
      signatures: [...intent.signatures, sigEntry],
    };
  } catch (error) {
    if (error instanceof Error) {
      throw new SerializationError(`Failed to sign intent: ${error.message}`, error);
    }
    throw new SerializationError("Failed to sign intent");
  }
}

/**
 * Sign an intent with a raw sign function.
 *
 * @param intent - The intent to sign
 * @param publicKey - Base58-encoded public key
 * @param signFn - Sign function that takes bytes and returns signature bytes
 * @returns Intent with signature attached
 */
export async function signIntentWithFn(
  intent: IntentManifest,
  publicKey: string,
  signFn: SignerFunction
): Promise<IntentManifest> {
  return signIntent(intent, { publicKey, sign: signFn });
}

/**
 * Check if an intent has a signature from a specific signer.
 */
export function hasSignatureFrom(intent: IntentManifest, signer: string): boolean {
  return intent.signatures.some((sig) => sig.signer === signer);
}

/**
 * Check if the intent is signed by the actor.
 */
export function isSignedByActor(intent: IntentManifest): boolean {
  return hasSignatureFrom(intent, intent.actor.wallet_pubkey);
}

/**
 * Get all signers from an intent.
 */
export function getSigners(intent: IntentManifest): string[] {
  return intent.signatures.map((sig) => sig.signer);
}

// Base58 alphabet (Bitcoin style)
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * Encode bytes to base58 string.
 */
export function bytesToBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";

  // Count leading zeros
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) {
    zeros++;
  }

  // Allocate enough space for base58 encoding
  const size = Math.ceil(bytes.length * 138 / 100) + 1;
  const b58 = new Uint8Array(size);

  // Process the bytes
  let length = 0;
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i];
    let j = 0;

    for (let k = size - 1; (carry !== 0 || j < length) && k >= 0; k--, j++) {
      carry += 256 * b58[k];
      b58[k] = carry % 58;
      carry = Math.floor(carry / 58);
    }

    length = j;
  }

  // Skip leading zeros in base58 result
  let i = size - length;
  while (i < size && b58[i] === 0) {
    i++;
  }

  // Build result string
  let result = "1".repeat(zeros);
  for (; i < size; i++) {
    result += BASE58_ALPHABET[b58[i]];
  }

  return result;
}

/**
 * Decode base58 string to bytes.
 */
export function base58ToBytes(str: string): Uint8Array {
  if (str.length === 0) return new Uint8Array(0);

  // Count leading ones (zeros in output)
  let zeros = 0;
  while (zeros < str.length && str[zeros] === "1") {
    zeros++;
  }

  // Allocate enough space
  const size = Math.ceil(str.length * 733 / 1000) + 1;
  const b256 = new Uint8Array(size);

  // Process characters
  let length = 0;
  for (let i = zeros; i < str.length; i++) {
    const ch = str[i];
    let carry = BASE58_ALPHABET.indexOf(ch);
    if (carry === -1) {
      throw new InvalidSignatureError(`Invalid base58 character: ${ch}`);
    }

    let j = 0;
    for (let k = size - 1; (carry !== 0 || j < length) && k >= 0; k--, j++) {
      carry += 58 * b256[k];
      b256[k] = carry % 256;
      carry = Math.floor(carry / 256);
    }

    length = j;
  }

  // Skip leading zeros in result
  let i = size - length;
  while (i < size && b256[i] === 0) {
    i++;
  }

  // Build result
  const result = new Uint8Array(zeros + (size - i));
  result.fill(0, 0, zeros);
  let j = zeros;
  while (i < size) {
    result[j++] = b256[i++];
  }

  return result;
}

