/**
 * Intent Fetching
 *
 * Load and validate intent manifests from remote URLs.
 */

import {
  type IntentManifest,
  validateManifest,
  TransportError,
  SerializationError,
  ValidationError,
} from "@intentrail/core";

/**
 * Fetch options.
 */
export interface FetchIntentOptions {
  /** Request timeout in milliseconds */
  timeout?: number;
  /** Custom headers to include */
  headers?: Record<string, string>;
  /** Skip validation after fetching */
  skipValidation?: boolean;
  /** Custom fetch implementation */
  fetch?: typeof globalThis.fetch;
}

/**
 * Fetch and validate an intent manifest from a URL.
 *
 * @param url - URL to fetch the intent from
 * @param options - Fetch options
 * @returns Validated intent manifest
 * @throws TransportError if network request fails
 * @throws SerializationError if response is not valid JSON
 * @throws ValidationError if response fails schema validation
 *
 * @example
 * ```typescript
 * const intent = await fetchIntent("https://example.com/intent/abc123");
 * ```
 */
export async function fetchIntent(
  url: string,
  options: FetchIntentOptions = {}
): Promise<IntentManifest> {
  const {
    timeout = 30000,
    headers = {},
    skipValidation = false,
    fetch: customFetch = globalThis.fetch,
  } = options;

  // Create abort controller for timeout
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await customFetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        ...headers,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new TransportError(
        `HTTP ${response.status}: ${response.statusText}`
      );
    }

    const contentType = response.headers.get("content-type");
    if (contentType && !contentType.includes("application/json")) {
      throw new SerializationError(
        `Expected application/json, got ${contentType}`
      );
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch (error) {
      throw new SerializationError(
        "Failed to parse response as JSON",
        error instanceof Error ? error : undefined
      );
    }

    if (skipValidation) {
      return data as IntentManifest;
    }

    try {
      return validateManifest(data);
    } catch (error) {
      if (error instanceof ValidationError) {
        throw error;
      }
      // Re-wrap zod errors
      throw new ValidationError([
        { path: "root", message: String(error) },
      ]);
    }
  } catch (error) {
    if (error instanceof TransportError ||
        error instanceof SerializationError ||
        error instanceof ValidationError) {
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

/**
 * Fetch multiple intents in parallel.
 *
 * @param urls - URLs to fetch
 * @param options - Fetch options
 * @returns Array of results (either intent or error for each URL)
 */
export async function fetchIntents(
  urls: string[],
  options: FetchIntentOptions = {}
): Promise<Array<{ url: string; intent?: IntentManifest; error?: Error }>> {
  const results = await Promise.allSettled(
    urls.map((url) => fetchIntent(url, options))
  );

  return results.map((result, index) => {
    if (result.status === "fulfilled") {
      return { url: urls[index], intent: result.value };
    }
    return { url: urls[index], error: result.reason as Error };
  });
}

/**
 * Check if an intent URL is reachable.
 */
export async function checkIntentUrl(
  url: string,
  options: FetchIntentOptions = {}
): Promise<boolean> {
  try {
    await fetchIntent(url, { ...options, skipValidation: true });
    return true;
  } catch {
    return false;
  }
}

