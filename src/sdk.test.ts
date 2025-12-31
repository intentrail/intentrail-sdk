import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createIntent,
  createIntentWithExpiry,
  summarizeIntent,
  enforceConstraints,
  calculateSlippage,
} from "./index.js";
import type { CreateIntentInput, IntentManifest } from "@intentrail/core";
import { SOL_MINT } from "@intentrail/core";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const validInput: CreateIntentInput = {
  expires_at: "2024-12-31T23:59:59.000Z",
  network: "mainnet-beta",
  action: "swap",
  actor: {
    wallet_pubkey: "7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV",
  },
  constraints: {
    max_spend: [{ mint: SOL_MINT, amount: "1000000000" }],
    min_receive: [{ mint: USDC_MINT, amount: "95000000" }],
    allowed_programs: [],
    forbidden_accounts: [],
  },
  preconditions: {
    required_accounts: [],
    token_accounts: [],
    blockhash_ttl_seconds: 60,
  },
  metadata: {
    dapp: {
      name: "Test dApp",
      url: "https://example.com",
    },
    human_summary: "Swap 1 SOL for at least 95 USDC",
  },
};

describe("createIntent", () => {
  it("should create a valid intent manifest", () => {
    const intent = createIntent(validInput);

    expect(intent.intent_version).toBe("1.0");
    expect(intent.chain).toBe("solana");
    expect(intent.network).toBe("mainnet-beta");
    expect(intent.action).toBe("swap");
    expect(intent.signatures).toEqual([]);
    expect(intent.intent_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
  });

  it("should use provided intent_id if given", () => {
    const customId = "550e8400-e29b-41d4-a716-446655440000";
    const intent = createIntent({ ...validInput, intent_id: customId });
    expect(intent.intent_id).toBe(customId);
  });

  it("should use provided created_at if given", () => {
    const customTime = "2024-01-01T00:00:00.000Z";
    const intent = createIntent({ ...validInput, created_at: customTime });
    expect(intent.created_at).toBe(customTime);
  });

  it("should throw ValidationError for invalid input", () => {
    const invalidInput = { ...validInput, network: "invalid" as const };
    expect(() => createIntent(invalidInput as CreateIntentInput)).toThrow();
  });
});

describe("createIntentWithExpiry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should auto-generate expires_at", () => {
    vi.setSystemTime(new Date("2024-01-15T10:00:00.000Z"));
    const { expires_at, ...inputWithoutExpiry } = validInput;
    const intent = createIntentWithExpiry(inputWithoutExpiry);
    expect(intent.expires_at).toBe("2024-01-15T10:15:00.000Z");
  });

  it("should use custom expiry duration", () => {
    vi.setSystemTime(new Date("2024-01-15T10:00:00.000Z"));
    const { expires_at, ...inputWithoutExpiry } = validInput;
    const intent = createIntentWithExpiry(inputWithoutExpiry, 60 * 60 * 1000); // 1 hour
    expect(intent.expires_at).toBe("2024-01-15T11:00:00.000Z");
  });
});

describe("summarizeIntent", () => {
  it("should generate a summary with title and bullets", () => {
    const intent = createIntent(validInput);
    const summary = summarizeIntent(intent);

    expect(summary.title).toContain("Swap");
    expect(summary.title).toContain("Test dApp");
    expect(summary.action).toBe("Swap 1 SOL for at least 95 USDC");
    expect(summary.bullets.length).toBeGreaterThan(0);
  });

  it("should format known token amounts", () => {
    const intent = createIntent(validInput);
    const summary = summarizeIntent(intent);

    expect(summary.bullets.some((b) => b.includes("1 SOL"))).toBe(true);
    expect(summary.bullets.some((b) => b.includes("95 USDC"))).toBe(true);
  });

  it("should detect unsigned intent", () => {
    const intent = createIntent(validInput);
    const summary = summarizeIntent(intent);

    expect(summary.riskFlags.some((f) => f.message.includes("Unsigned"))).toBe(true);
  });

  it("should detect expired intent", () => {
    const intent = createIntent({
      ...validInput,
      expires_at: "2020-01-01T00:00:00.000Z",
    });
    const summary = summarizeIntent(intent);

    expect(summary.isExpired).toBe(true);
    expect(summary.riskFlags.some((f) => f.level === "danger")).toBe(true);
  });
});

describe("enforceConstraints", () => {
  it("should pass when constraints are satisfied", () => {
    const intent = createIntent(validInput);

    const result = enforceConstraints(intent, {
      balancesBefore: [
        { mint: SOL_MINT, balance: "2000000000" },
        { mint: USDC_MINT, balance: "0" },
      ],
      balancesAfter: [
        { mint: SOL_MINT, balance: "1000000000" },
        { mint: USDC_MINT, balance: "100000000" },
      ],
      accounts: [],
    });

    expect(result.ok).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  it("should fail when max_spend is exceeded", () => {
    const intent = createIntent(validInput);

    const result = enforceConstraints(intent, {
      balancesBefore: [{ mint: SOL_MINT, balance: "2000000000" }],
      balancesAfter: [{ mint: SOL_MINT, balance: "500000000" }], // Spent 1.5 SOL
      accounts: [],
    });

    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].constraint).toContain("max_spend");
  });

  it("should fail when min_receive is not met", () => {
    const intent = createIntent(validInput);

    const result = enforceConstraints(intent, {
      balancesBefore: [
        { mint: SOL_MINT, balance: "2000000000" },
        { mint: USDC_MINT, balance: "0" },
      ],
      balancesAfter: [
        { mint: SOL_MINT, balance: "1000000000" },
        { mint: USDC_MINT, balance: "50000000" }, // Only got 50 USDC
      ],
      accounts: [],
    });

    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.constraint.includes("min_receive"))).toBe(true);
  });
});

describe("calculateSlippage", () => {
  it("should calculate slippage correctly", () => {
    expect(calculateSlippage("100", "98")).toBeCloseTo(0.02);
    expect(calculateSlippage("100", "100")).toBe(0);
    expect(calculateSlippage("100", "95")).toBeCloseTo(0.05);
  });

  it("should handle zero expected", () => {
    expect(calculateSlippage("0", "100")).toBe(0);
  });
});

