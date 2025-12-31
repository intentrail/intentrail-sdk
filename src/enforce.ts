/**
 * Constraint Enforcement
 *
 * Verify that observed on-chain state satisfies intent constraints.
 */

import {
  type IntentManifest,
  type TokenAmount,
  ConstraintViolationError,
  PreconditionsFailedError,
  compareAmounts,
} from "@intentrail/core";

/**
 * Observed token balance state.
 */
export interface ObservedTokenBalance {
  /** Token mint address */
  mint: string;
  /** Observed balance in base units */
  balance: string;
}

/**
 * Observed account state.
 */
export interface ObservedAccount {
  /** Account pubkey */
  pubkey: string;
  /** Whether the account exists */
  exists: boolean;
  /** Account owner (if exists) */
  owner?: string;
  /** Data hash (if exists and requested) */
  dataHash?: string;
}

/**
 * Observed state for constraint enforcement.
 */
export interface ObservedState {
  /** Token balances before transaction */
  balancesBefore: ObservedTokenBalance[];
  /** Token balances after transaction */
  balancesAfter: ObservedTokenBalance[];
  /** Account states */
  accounts: ObservedAccount[];
  /** Current slot */
  slot?: number;
}

/**
 * Enforcement result.
 */
export interface EnforcementResult {
  /** Whether all constraints are satisfied */
  ok: boolean;
  /** List of violations */
  violations: Array<{
    constraint: string;
    expected: string;
    actual: string;
    message: string;
  }>;
}

/**
 * Enforce intent constraints against observed state.
 *
 * @param intent - The intent to enforce
 * @param observed - Observed on-chain state
 * @returns Enforcement result
 * @throws ConstraintViolationError if throwOnViolation is true
 *
 * @example
 * ```typescript
 * const result = enforceConstraints(intent, {
 *   balancesBefore: [{ mint: SOL_MINT, balance: "2000000000" }],
 *   balancesAfter: [{ mint: SOL_MINT, balance: "1000000000" }],
 *   accounts: [],
 * });
 *
 * if (!result.ok) {
 *   console.error("Constraint violations:", result.violations);
 * }
 * ```
 */
export function enforceConstraints(
  intent: IntentManifest,
  observed: ObservedState
): EnforcementResult {
  const violations: EnforcementResult["violations"] = [];

  // Check max_spend constraints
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
          message: `Spent ${spent.toString()} but max allowed is ${maxSpend.amount}`,
        });
      }
    }
  }

  // Check min_receive constraints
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
        message: `Received ${received.toString()} but minimum required is ${minReceive.amount}`,
      });
    }
  }

  // Check slot range
  if (intent.preconditions.slot_range && observed.slot !== undefined) {
    const { min, max } = intent.preconditions.slot_range;

    if (min !== undefined && observed.slot < min) {
      violations.push({
        constraint: "slot_range.min",
        expected: `>= ${min}`,
        actual: observed.slot.toString(),
        message: `Current slot ${observed.slot} is below minimum ${min}`,
      });
    }

    if (max !== undefined && observed.slot > max) {
      violations.push({
        constraint: "slot_range.max",
        expected: `<= ${max}`,
        actual: observed.slot.toString(),
        message: `Current slot ${observed.slot} is above maximum ${max}`,
      });
    }
  }

  // Check required accounts
  for (const required of intent.preconditions.required_accounts) {
    const account = observed.accounts.find((a) => a.pubkey === required.pubkey);

    if (required.must_exist) {
      if (!account || !account.exists) {
        violations.push({
          constraint: `required_accounts[${required.pubkey}]`,
          expected: "exists",
          actual: "not found",
          message: `Required account ${required.pubkey} does not exist`,
        });
        continue;
      }

      // Check owner if specified
      if (required.owner && account.owner !== required.owner) {
        violations.push({
          constraint: `required_accounts[${required.pubkey}].owner`,
          expected: required.owner,
          actual: account.owner || "unknown",
          message: `Account ${required.pubkey} has wrong owner`,
        });
      }

      // Check data hash if specified
      if (required.data_hash && account.dataHash !== required.data_hash) {
        violations.push({
          constraint: `required_accounts[${required.pubkey}].data_hash`,
          expected: required.data_hash,
          actual: account.dataHash || "unknown",
          message: `Account ${required.pubkey} data hash mismatch`,
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

/**
 * Enforce constraints and throw on violation.
 */
export function enforceConstraintsStrict(
  intent: IntentManifest,
  observed: ObservedState
): void {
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

/**
 * Calculate slippage from a swap.
 *
 * @param expectedReceive - Expected tokens to receive
 * @param actualReceive - Actual tokens received
 * @returns Slippage as a decimal (e.g., 0.02 for 2%)
 */
export function calculateSlippage(
  expectedReceive: string,
  actualReceive: string
): number {
  const expected = BigInt(expectedReceive);
  const actual = BigInt(actualReceive);

  if (expected === 0n) return 0;

  // Calculate as (expected - actual) / expected
  const diff = expected - actual;
  // Use fixed-point arithmetic for precision
  const slippage = Number(diff * 10000n / expected) / 10000;

  return slippage;
}

/**
 * Check if slippage exceeds threshold.
 */
export function isSlippageExceeded(
  expectedReceive: string,
  actualReceive: string,
  maxSlippage: number
): boolean {
  const slippage = calculateSlippage(expectedReceive, actualReceive);
  return slippage > maxSlippage;
}

