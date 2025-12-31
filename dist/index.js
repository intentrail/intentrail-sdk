// src/index.ts
export * from "@intentrail/core";

// src/create.ts
import {
  CreateIntentInputSchema,
  INTENT_VERSION,
  generateUUID,
  nowISO,
  ValidationError
} from "@intentrail/core";
function createIntent(input) {
  const result = CreateIntentInputSchema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(
      result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message
      }))
    );
  }
  const validated = result.data;
  const manifest = {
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
    signatures: []
  };
  return manifest;
}
function createIntentWithExpiry(input, expiresInMs = 15 * 60 * 1e3) {
  const expires_at = input.expires_at ?? new Date(Date.now() + expiresInMs).toISOString();
  return createIntent({ ...input, expires_at });
}

// src/sign.ts
import {
  hashManifest,
  hexToBuffer,
  InvalidSignatureError,
  SerializationError
} from "@intentrail/core";
async function signIntent(intent, signer) {
  try {
    const hash = await hashManifest(intent);
    const hashBytes = hexToBuffer(hash);
    const signatureBytes = await signer.sign(hashBytes);
    const signature = bytesToBase58(signatureBytes);
    const sigEntry = {
      signer: signer.publicKey,
      signature
    };
    return {
      ...intent,
      signatures: [...intent.signatures, sigEntry]
    };
  } catch (error) {
    if (error instanceof Error) {
      throw new SerializationError(`Failed to sign intent: ${error.message}`, error);
    }
    throw new SerializationError("Failed to sign intent");
  }
}
async function signIntentWithFn(intent, publicKey, signFn) {
  return signIntent(intent, { publicKey, sign: signFn });
}
function hasSignatureFrom(intent, signer) {
  return intent.signatures.some((sig) => sig.signer === signer);
}
function isSignedByActor(intent) {
  return hasSignatureFrom(intent, intent.actor.wallet_pubkey);
}
function getSigners(intent) {
  return intent.signatures.map((sig) => sig.signer);
}
var BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function bytesToBase58(bytes) {
  if (bytes.length === 0) return "";
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) {
    zeros++;
  }
  const size = Math.ceil(bytes.length * 138 / 100) + 1;
  const b58 = new Uint8Array(size);
  let length = 0;
  for (let i2 = zeros; i2 < bytes.length; i2++) {
    let carry = bytes[i2];
    let j = 0;
    for (let k = size - 1; (carry !== 0 || j < length) && k >= 0; k--, j++) {
      carry += 256 * b58[k];
      b58[k] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    length = j;
  }
  let i = size - length;
  while (i < size && b58[i] === 0) {
    i++;
  }
  let result = "1".repeat(zeros);
  for (; i < size; i++) {
    result += BASE58_ALPHABET[b58[i]];
  }
  return result;
}
function base58ToBytes(str) {
  if (str.length === 0) return new Uint8Array(0);
  let zeros = 0;
  while (zeros < str.length && str[zeros] === "1") {
    zeros++;
  }
  const size = Math.ceil(str.length * 733 / 1e3) + 1;
  const b256 = new Uint8Array(size);
  let length = 0;
  for (let i2 = zeros; i2 < str.length; i2++) {
    const ch = str[i2];
    let carry = BASE58_ALPHABET.indexOf(ch);
    if (carry === -1) {
      throw new InvalidSignatureError(`Invalid base58 character: ${ch}`);
    }
    let j2 = 0;
    for (let k = size - 1; (carry !== 0 || j2 < length) && k >= 0; k--, j2++) {
      carry += 58 * b256[k];
      b256[k] = carry % 256;
      carry = Math.floor(carry / 256);
    }
    length = j2;
  }
  let i = size - length;
  while (i < size && b256[i] === 0) {
    i++;
  }
  const result = new Uint8Array(zeros + (size - i));
  result.fill(0, 0, zeros);
  let j = zeros;
  while (i < size) {
    result[j++] = b256[i++];
  }
  return result;
}

// src/verify.ts
import * as ed25519 from "@noble/ed25519";
import {
  hashManifest as hashManifest2,
  hexToBuffer as hexToBuffer2,
  safeValidateManifest,
  isExpired,
  SUPPORTED_VERSIONS
} from "@intentrail/core";
if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.subtle) {
  ed25519.etc.sha512Async = async (message) => {
    const hashBuffer = await globalThis.crypto.subtle.digest("SHA-512", message);
    return new Uint8Array(hashBuffer);
  };
}
async function verifyIntent(intent, options = {}) {
  const errors = [];
  const schemaResult = safeValidateManifest(intent);
  if (!schemaResult.success) {
    return {
      ok: false,
      errors: schemaResult.errors.map((e) => ({
        code: "VALIDATION_ERROR",
        message: e.message,
        field: e.path
      }))
    };
  }
  if (!SUPPORTED_VERSIONS.includes(intent.intent_version)) {
    errors.push({
      code: "UNSUPPORTED_VERSION",
      message: `Unsupported version: ${intent.intent_version}`,
      field: "intent_version"
    });
  }
  if (!options.skipExpiry) {
    const currentTime = options.currentTime ? new Date(options.currentTime).toISOString() : (/* @__PURE__ */ new Date()).toISOString();
    if (isExpired(intent.expires_at)) {
      errors.push({
        code: "INTENT_EXPIRED",
        message: `Intent expired at ${intent.expires_at}`,
        field: "expires_at"
      });
    }
  }
  if (options.expectedNetwork && intent.network !== options.expectedNetwork) {
    errors.push({
      code: "NETWORK_MISMATCH",
      message: `Expected network ${options.expectedNetwork}, got ${intent.network}`,
      field: "network"
    });
  }
  if (!options.skipSignatures && intent.signatures.length > 0) {
    const hash = await hashManifest2(intent);
    const hashBytes = hexToBuffer2(hash);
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
            field: `signatures[${sig.signer}]`
          });
        }
      } catch (error) {
        errors.push({
          code: "INVALID_SIGNATURE",
          message: `Failed to verify signature from ${sig.signer}: ${error instanceof Error ? error.message : "Unknown error"}`,
          field: `signatures[${sig.signer}]`
        });
      }
    }
  }
  if (options.requiredSigners) {
    const signers = new Set(intent.signatures.map((s) => s.signer));
    for (const required of options.requiredSigners) {
      if (!signers.has(required)) {
        errors.push({
          code: "INVALID_SIGNATURE",
          message: `Missing required signature from ${required}`,
          field: "signatures"
        });
      }
    }
  }
  return {
    ok: errors.length === 0,
    errors
  };
}
async function isValidIntent(intent) {
  const result = await verifyIntent(intent, { skipSignatures: true });
  return result.ok;
}
async function verifySignature(intent, signer) {
  const sig = intent.signatures.find((s) => s.signer === signer);
  if (!sig) return false;
  try {
    const hash = await hashManifest2(intent);
    const hashBytes = hexToBuffer2(hash);
    const publicKeyBytes = base58ToBytes(signer);
    const signatureBytes = base58ToBytes(sig.signature);
    return await ed25519.verifyAsync(signatureBytes, hashBytes, publicKeyBytes);
  } catch {
    return false;
  }
}

// src/summarize.ts
import {
  isExpired as isExpired2,
  shortenPubkey,
  formatAmount,
  SOL_MINT
} from "@intentrail/core";
var KNOWN_TOKENS = {
  [SOL_MINT]: { symbol: "SOL", decimals: 9 },
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: "USDC", decimals: 6 },
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: "USDT", decimals: 6 },
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: { symbol: "mSOL", decimals: 9 },
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { symbol: "BONK", decimals: 5 },
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { symbol: "JUP", decimals: 6 }
};
function summarizeIntent(intent) {
  const bullets = [];
  const riskFlags = [];
  const actionTitles = {
    swap: "Swap",
    transfer: "Transfer",
    mint: "Mint",
    custom: "Custom Action"
  };
  const title = `${actionTitles[intent.action] || "Action"} via ${intent.metadata.dapp.name}`;
  for (const spend of intent.constraints.max_spend) {
    const token = KNOWN_TOKENS[spend.mint];
    if (token) {
      bullets.push(`Spend up to ${formatAmount(spend.amount, token.decimals, token.symbol)}`);
    } else {
      bullets.push(`Spend up to ${spend.amount} of ${shortenPubkey(spend.mint)}`);
    }
  }
  for (const receive of intent.constraints.min_receive) {
    const token = KNOWN_TOKENS[receive.mint];
    if (token) {
      bullets.push(
        `Receive at least ${formatAmount(receive.amount, token.decimals, token.symbol)}`
      );
    } else {
      bullets.push(`Receive at least ${receive.amount} of ${shortenPubkey(receive.mint)}`);
    }
  }
  bullets.push(`Network: ${intent.network}`);
  const expired = isExpired2(intent.expires_at);
  if (expired) {
    riskFlags.push({
      level: "danger",
      message: "This intent has expired"
    });
  }
  const expiresAt = new Date(intent.expires_at);
  const now = /* @__PURE__ */ new Date();
  const minutesUntilExpiry = (expiresAt.getTime() - now.getTime()) / (1e3 * 60);
  if (!expired && minutesUntilExpiry < 5) {
    riskFlags.push({
      level: "warning",
      message: `Expires in ${Math.ceil(minutesUntilExpiry)} minute(s)`
    });
  }
  if (intent.constraints.forbidden_accounts.length > 0) {
    riskFlags.push({
      level: "info",
      message: `${intent.constraints.forbidden_accounts.length} account(s) blocked from interaction`
    });
  }
  if (intent.action === "custom") {
    riskFlags.push({
      level: "warning",
      message: "Custom action type - review carefully"
    });
  }
  const signedByActor = intent.signatures.some(
    (s) => s.signer === intent.actor.wallet_pubkey
  );
  if (intent.signatures.length > 0 && !signedByActor) {
    riskFlags.push({
      level: "warning",
      message: "Not signed by the acting wallet"
    });
  }
  if (intent.signatures.length === 0) {
    riskFlags.push({
      level: "info",
      message: "Unsigned intent - will require signature"
    });
  }
  if (intent.constraints.allowed_programs.length > 0) {
    bullets.push(
      `Allowed programs: ${intent.constraints.allowed_programs.length}`
    );
  }
  if (intent.preconditions.slot_range) {
    const { min, max } = intent.preconditions.slot_range;
    if (min !== void 0 && max !== void 0) {
      bullets.push(`Valid for slots ${min.toLocaleString()} - ${max.toLocaleString()}`);
    } else if (min !== void 0) {
      bullets.push(`Valid from slot ${min.toLocaleString()}`);
    } else if (max !== void 0) {
      bullets.push(`Valid until slot ${max.toLocaleString()}`);
    }
  }
  return {
    title,
    action: intent.metadata.human_summary,
    bullets,
    riskFlags,
    expiresAt: intent.expires_at,
    isExpired: expired
  };
}
function formatSummaryText(summary) {
  const lines = [];
  lines.push(`\u{1F4CB} ${summary.title}`);
  lines.push(`   ${summary.action}`);
  lines.push("");
  for (const bullet of summary.bullets) {
    lines.push(`  \u2022 ${bullet}`);
  }
  if (summary.riskFlags.length > 0) {
    lines.push("");
    for (const flag of summary.riskFlags) {
      const icon = flag.level === "danger" ? "\u{1F6A8}" : flag.level === "warning" ? "\u26A0\uFE0F" : "\u2139\uFE0F";
      lines.push(`  ${icon} ${flag.message}`);
    }
  }
  lines.push("");
  lines.push(`  \u23F0 Expires: ${new Date(summary.expiresAt).toLocaleString()}`);
  return lines.join("\n");
}

// src/enforce.ts
import {
  ConstraintViolationError
} from "@intentrail/core";
function enforceConstraints(intent, observed) {
  const violations = [];
  for (const maxSpend of intent.constraints.max_spend) {
    const before = observed.balancesBefore.find((b) => b.mint === maxSpend.mint);
    const after = observed.balancesAfter.find((b) => b.mint === maxSpend.mint);
    if (before && after) {
      const spent = BigInt(before.balance) - BigInt(after.balance);
      const maxAllowed = BigInt(maxSpend.amount);
      if (spent > maxAllowed) {
        violations.push({
          constraint: `max_spend[${maxSpend.mint}]`,
          expected: `<= ${maxSpend.amount}`,
          actual: spent.toString(),
          message: `Spent ${spent.toString()} but max allowed is ${maxSpend.amount}`
        });
      }
    }
  }
  for (const minReceive of intent.constraints.min_receive) {
    const before = observed.balancesBefore.find((b) => b.mint === minReceive.mint);
    const after = observed.balancesAfter.find((b) => b.mint === minReceive.mint);
    const beforeBalance = before ? BigInt(before.balance) : 0n;
    const afterBalance = after ? BigInt(after.balance) : 0n;
    const received = afterBalance - beforeBalance;
    const minRequired = BigInt(minReceive.amount);
    if (received < minRequired) {
      violations.push({
        constraint: `min_receive[${minReceive.mint}]`,
        expected: `>= ${minReceive.amount}`,
        actual: received.toString(),
        message: `Received ${received.toString()} but minimum required is ${minReceive.amount}`
      });
    }
  }
  if (intent.preconditions.slot_range && observed.slot !== void 0) {
    const { min, max } = intent.preconditions.slot_range;
    if (min !== void 0 && observed.slot < min) {
      violations.push({
        constraint: "slot_range.min",
        expected: `>= ${min}`,
        actual: observed.slot.toString(),
        message: `Current slot ${observed.slot} is below minimum ${min}`
      });
    }
    if (max !== void 0 && observed.slot > max) {
      violations.push({
        constraint: "slot_range.max",
        expected: `<= ${max}`,
        actual: observed.slot.toString(),
        message: `Current slot ${observed.slot} is above maximum ${max}`
      });
    }
  }
  for (const required of intent.preconditions.required_accounts) {
    const account = observed.accounts.find((a) => a.pubkey === required.pubkey);
    if (required.must_exist) {
      if (!account || !account.exists) {
        violations.push({
          constraint: `required_accounts[${required.pubkey}]`,
          expected: "exists",
          actual: "not found",
          message: `Required account ${required.pubkey} does not exist`
        });
        continue;
      }
      if (required.owner && account.owner !== required.owner) {
        violations.push({
          constraint: `required_accounts[${required.pubkey}].owner`,
          expected: required.owner,
          actual: account.owner || "unknown",
          message: `Account ${required.pubkey} has wrong owner`
        });
      }
      if (required.data_hash && account.dataHash !== required.data_hash) {
        violations.push({
          constraint: `required_accounts[${required.pubkey}].data_hash`,
          expected: required.data_hash,
          actual: account.dataHash || "unknown",
          message: `Account ${required.pubkey} data hash mismatch`
        });
      }
    }
  }
  return {
    ok: violations.length === 0,
    violations
  };
}
function enforceConstraintsStrict(intent, observed) {
  const result = enforceConstraints(intent, observed);
  if (!result.ok) {
    const first = result.violations[0];
    throw new ConstraintViolationError(
      first.constraint,
      first.expected,
      first.actual,
      first.message
    );
  }
}
function calculateSlippage(expectedReceive, actualReceive) {
  const expected = BigInt(expectedReceive);
  const actual = BigInt(actualReceive);
  if (expected === 0n) return 0;
  const diff = expected - actual;
  const slippage = Number(diff * 10000n / expected) / 1e4;
  return slippage;
}
function isSlippageExceeded(expectedReceive, actualReceive, maxSlippage) {
  const slippage = calculateSlippage(expectedReceive, actualReceive);
  return slippage > maxSlippage;
}

// src/fetch.ts
import {
  validateManifest,
  TransportError,
  SerializationError as SerializationError2,
  ValidationError as ValidationError2
} from "@intentrail/core";
async function fetchIntent(url, options = {}) {
  const {
    timeout = 3e4,
    headers = {},
    skipValidation = false,
    fetch: customFetch = globalThis.fetch
  } = options;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await customFetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        ...headers
      },
      signal: controller.signal
    });
    if (!response.ok) {
      throw new TransportError(
        `HTTP ${response.status}: ${response.statusText}`
      );
    }
    const contentType = response.headers.get("content-type");
    if (contentType && !contentType.includes("application/json")) {
      throw new SerializationError2(
        `Expected application/json, got ${contentType}`
      );
    }
    let data;
    try {
      data = await response.json();
    } catch (error) {
      throw new SerializationError2(
        "Failed to parse response as JSON",
        error instanceof Error ? error : void 0
      );
    }
    if (skipValidation) {
      return data;
    }
    try {
      return validateManifest(data);
    } catch (error) {
      if (error instanceof ValidationError2) {
        throw error;
      }
      throw new ValidationError2([
        { path: "root", message: String(error) }
      ]);
    }
  } catch (error) {
    if (error instanceof TransportError || error instanceof SerializationError2 || error instanceof ValidationError2) {
      throw error;
    }
    if (error instanceof Error) {
      if (error.name === "AbortError") {
        throw new TransportError(`Request timeout after ${timeout}ms`);
      }
      throw new TransportError(error.message, error);
    }
    throw new TransportError("Unknown fetch error");
  } finally {
    clearTimeout(timeoutId);
  }
}
async function fetchIntents(urls, options = {}) {
  const results = await Promise.allSettled(
    urls.map((url) => fetchIntent(url, options))
  );
  return results.map((result, index) => {
    if (result.status === "fulfilled") {
      return { url: urls[index], intent: result.value };
    }
    return { url: urls[index], error: result.reason };
  });
}
async function checkIntentUrl(url, options = {}) {
  try {
    await fetchIntent(url, { ...options, skipValidation: true });
    return true;
  } catch {
    return false;
  }
}
export {
  base58ToBytes,
  bytesToBase58,
  calculateSlippage,
  checkIntentUrl,
  createIntent,
  createIntentWithExpiry,
  enforceConstraints,
  enforceConstraintsStrict,
  fetchIntent,
  fetchIntents,
  formatSummaryText,
  getSigners,
  hasSignatureFrom,
  isSignedByActor,
  isSlippageExceeded,
  isValidIntent,
  signIntent,
  signIntentWithFn,
  summarizeIntent,
  verifyIntent,
  verifySignature
};
//# sourceMappingURL=index.js.map