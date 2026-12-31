import type { NostrEvent, NPool } from '@nostrify/nostrify';
import type { RelayMetadata } from '@/contexts/AppContext';
import { PROFILE_RELAYS } from './appRelays';

/** NIP-65 relay list metadata. */
const RELAY_LIST_KIND = 10002;
/** NIP-65 advises small lists; cap it so an oversized one can't fan out. */
const MAX_AUTHOR_RELAYS = 8;

type RelayPool = Pick<NPool, 'relay'>;

export interface RelayResult {
  url: string;
  ok: boolean;
  error?: string;
}

/**
 * Send an event to every relay and report each outcome. Unlike `NPool.event()`,
 * which resolves on the first acceptance, partial failures stay visible.
 */
export async function publishToRelays(
  nostr: RelayPool,
  event: NostrEvent,
  urls: string[],
  timeoutMs = 5000,
): Promise<RelayResult[]> {
  const signal = AbortSignal.timeout(timeoutMs);
  return Promise.all(
    [...new Set(urls)].map(async (url): Promise<RelayResult> => {
      try {
        await nostr.relay(url).event(event, { signal });
        return { url, ok: true };
      } catch (err) {
        return { url, ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }),
  );
}

/** Throw unless at least one of `urls` accepted the event. */
export function assertAccepted(results: RelayResult[], urls: string[]): void {
  const relevant = results.filter(({ url }) => urls.includes(url));
  if (relevant.some(({ ok }) => ok)) return;
  const reasons = relevant.map(({ url, error }) => `${url}: ${error || 'rejected'}`);
  throw new Error(`No relay accepted the event (${reasons.join('; ')})`);
}

export function readRelayUrls(metadata: RelayMetadata): string[] {
  return metadata.relays.filter((r) => r.read).map((r) => r.url);
}

export function writeRelayUrls(metadata: RelayMetadata): string[] {
  return metadata.relays.filter((r) => r.write).map((r) => r.url);
}

/** Write relays of a NIP-65 list: `r` tags marked "write" or unmarked, wss only. */
export function parseWriteRelays(event: NostrEvent): string[] {
  const urls = new Set<string>();
  for (const [name, value, marker] of event.tags) {
    if (name !== 'r' || !value || (marker && marker !== 'write')) continue;
    try {
      const url = new URL(value);
      if (url.protocol === 'wss:') urls.add(url.href);
    } catch {
      // Skip malformed entries
    }
  }
  return [...urls].slice(0, MAX_AUTHOR_RELAYS);
}

/**
 * Newest copy of a user's replaceable event across `urls`. Asks each relay
 * directly, since a pool query cuts slow relays off after the first EOSE.
 */
export async function fetchLatestReplaceable(
  nostr: RelayPool,
  kind: number,
  pubkey: string,
  urls: string[],
): Promise<NostrEvent | undefined> {
  const signal = AbortSignal.timeout(3000);
  const answers = await Promise.allSettled(
    [...new Set(urls)].map((url) =>
      nostr.relay(url).query([{ kinds: [kind], authors: [pubkey], limit: 1 }], { signal }),
    ),
  );
  const [latest] = answers
    .flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : []))
    .filter((event) => event.kind === kind && event.pubkey === pubkey)
    .sort((a, b) => b.created_at - a.created_at);
  return latest;
}

/**
 * The author's own NIP-65 write relays, where outbox-aware gateways (nsite.lol)
 * look for site manifests. Best-effort: empty when no list can be found.
 */
export async function fetchAuthorWriteRelays(
  nostr: RelayPool,
  pubkey: string,
  readRelays: string[],
): Promise<string[]> {
  const latest = await fetchLatestReplaceable(nostr, RELAY_LIST_KIND, pubkey, [
    ...readRelays,
    ...PROFILE_RELAYS,
  ]);
  return latest ? parseWriteRelays(latest) : [];
}
