/**
 * @intentrail/sdk
 *
 * TypeScript SDK for creating, signing, and verifying IntentRail manifests.
 */

// Re-export everything from core
export * from "@intentrail/core";

// Creation
export { createIntent, createIntentWithExpiry } from "./create.js";

// Signing
export {
  signIntent,
  signIntentWithFn,
  hasSignatureFrom,
  isSignedByActor,
  getSigners,
  bytesToBase58,
  base58ToBytes,
} from "./sign.js";
export type { SignerFunction, Signer } from "./sign.js";

// Verification
export {
  verifyIntent,
  isValidIntent,
  verifySignature,
} from "./verify.js";
export type { VerifyOptions } from "./verify.js";

// Summarization
export { summarizeIntent, formatSummaryText } from "./summarize.js";

// Constraint enforcement
export {
  enforceConstraints,
  enforceConstraintsStrict,
  calculateSlippage,
  isSlippageExceeded,
} from "./enforce.js";
export type {
  ObservedTokenBalance,
  ObservedAccount,
  ObservedState,
  EnforcementResult,
} from "./enforce.js";

// Fetching
export { fetchIntent, fetchIntents, checkIntentUrl } from "./fetch.js";
export type { FetchIntentOptions } from "./fetch.js";

