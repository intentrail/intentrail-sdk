/**
 * Intent Summarization
 *
 * Generate wallet-friendly summaries of intent manifests.
 */

import {
  type IntentManifest,
  type IntentSummary,
  isExpired,
  shortenPubkey,
  formatAmount,
  SOL_MINT,
} from "@intentrail/core";

/** Known token metadata for display */
const KNOWN_TOKENS: Record<string, { symbol: string; decimals: number }> = {
  [SOL_MINT]: { symbol: "SOL", decimals: 9 },
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: "USDC", decimals: 6 },
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: "USDT", decimals: 6 },
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: { symbol: "mSOL", decimals: 9 },
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { symbol: "BONK", decimals: 5 },
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { symbol: "JUP", decimals: 6 },
};

/**
 * Generate a wallet-friendly summary of an intent.
 *
 * @param intent - The intent to summarize
 * @returns Structured summary for display
 *
 * @example
 * ```typescript
 * const summary = summarizeIntent(intent);
 * console.log(summary.title);     // "Swap via Jupiter Exchange"
 * console.log(summary.bullets);   // ["Spend up to 1 SOL", "Receive at least 95 USDC"]
 * console.log(summary.riskFlags); // [{ level: "warning", message: "..." }]
 * ```
 */
export function summarizeIntent(intent: IntentManifest): IntentSummary {
  const bullets: string[] = [];
  const riskFlags: IntentSummary["riskFlags"] = [];

  // Build action title
  const actionTitles: Record<string, string> = {
    swap: "Swap",
    transfer: "Transfer",
    mint: "Mint",
    custom: "Custom Action",
  };
  const title = `${actionTitles[intent.action] || "Action"} via ${intent.metadata.dapp.name}`;

  // Spending constraints
  for (const spend of intent.constraints.max_spend) {
    const token = KNOWN_TOKENS[spend.mint];
    if (token) {
      bullets.push(`Spend up to ${formatAmount(spend.amount, token.decimals, token.symbol)}`);
    } else {
      bullets.push(`Spend up to ${spend.amount} of ${shortenPubkey(spend.mint)}`);
    }
  }

  // Receiving constraints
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

  // Network info
  bullets.push(`Network: ${intent.network}`);

  // Check for risk flags
  const expired = isExpired(intent.expires_at);
  if (expired) {
    riskFlags.push({
      level: "danger",
      message: "This intent has expired",
    });
  }

  // Check expiration window
  const expiresAt = new Date(intent.expires_at);
  const now = new Date();
  const minutesUntilExpiry = (expiresAt.getTime() - now.getTime()) / (1000 * 60);

  if (!expired && minutesUntilExpiry < 5) {
    riskFlags.push({
      level: "warning",
      message: `Expires in ${Math.ceil(minutesUntilExpiry)} minute(s)`,
    });
  }

  // Check for forbidden accounts (indicates extra caution)
  if (intent.constraints.forbidden_accounts.length > 0) {
    riskFlags.push({
      level: "info",
      message: `${intent.constraints.forbidden_accounts.length} account(s) blocked from interaction`,
    });
  }

  // Check for custom action type
  if (intent.action === "custom") {
    riskFlags.push({
      level: "warning",
      message: "Custom action type - review carefully",
    });
  }

  // Check if not signed by actor
  const signedByActor = intent.signatures.some(
    (s) => s.signer === intent.actor.wallet_pubkey
  );
  if (intent.signatures.length > 0 && !signedByActor) {
    riskFlags.push({
      level: "warning",
      message: "Not signed by the acting wallet",
    });
  }

  // No signatures
  if (intent.signatures.length === 0) {
    riskFlags.push({
      level: "info",
      message: "Unsigned intent - will require signature",
    });
  }

  // Allowed programs info
  if (intent.constraints.allowed_programs.length > 0) {
    bullets.push(
      `Allowed programs: ${intent.constraints.allowed_programs.length}`
    );
  }

  // Slot range constraint
  if (intent.preconditions.slot_range) {
    const { min, max } = intent.preconditions.slot_range;
    if (min !== undefined && max !== undefined) {
      bullets.push(`Valid for slots ${min.toLocaleString()} - ${max.toLocaleString()}`);
    } else if (min !== undefined) {
      bullets.push(`Valid from slot ${min.toLocaleString()}`);
    } else if (max !== undefined) {
      bullets.push(`Valid until slot ${max.toLocaleString()}`);
    }
  }

  return {
    title,
    action: intent.metadata.human_summary,
    bullets,
    riskFlags,
    expiresAt: intent.expires_at,
    isExpired: expired,
  };
}

/**
 * Format a summary as plain text.
 */
export function formatSummaryText(summary: IntentSummary): string {
  const lines: string[] = [];

  lines.push(`📋 ${summary.title}`);
  lines.push(`   ${summary.action}`);
  lines.push("");

  for (const bullet of summary.bullets) {
    lines.push(`  • ${bullet}`);
  }

  if (summary.riskFlags.length > 0) {
    lines.push("");
    for (const flag of summary.riskFlags) {
      const icon = flag.level === "danger" ? "🚨" : flag.level === "warning" ? "⚠️" : "ℹ️";
      lines.push(`  ${icon} ${flag.message}`);
    }
  }

  lines.push("");
  lines.push(`  ⏰ Expires: ${new Date(summary.expiresAt).toLocaleString()}`);

  return lines.join("\n");
}

