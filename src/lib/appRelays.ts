import type { NostrFilter } from '@nostrify/nostrify';
import type { RelayMetadata } from '@/contexts/AppContext';

/**
 * The app's fixed relay set, for logged-out and logged-in users alike.
 *
 * The invariant is "every relay we read is also written", so a published deck
 * is always visible to a viewer. Reads are deliberately NOT overridden by a
 * user's NIP-65 list (10002): that once hid decks from logged-out viewers.
 * Writing to MORE relays than we read is safe, and needed: nsite gateways
 * resolve share URLs from their own relays, so a manifest must reach those too.
 *
 * nostr.mom is excluded on purpose: it only retains events for 30 days.
 */
export const APP_RELAYS: RelayMetadata = {
  relays: [
    { url: 'wss://nos.lol/', read: true, write: true },
    { url: 'wss://relay.ditto.pub/', read: true, write: true },
    { url: 'wss://relay.dreamith.to/', read: true, write: true },
    // Write-only: nwb.tf (GATEWAY_DOMAIN) looks up site manifests here.
    { url: 'wss://relay.primal.net/', read: false, write: true },
    { url: 'wss://relay.damus.io/', read: false, write: true },
  ],
  updatedAt: 0,
};

/** Read-only aggregators of per-user metadata; they hold no decks. */
export const PROFILE_RELAYS = ['wss://purplepag.es/'];

/** Profile, contacts, NIP-65 relay list, BUD-03 Blossom server list. */
const PROFILE_KINDS = new Set([0, 3, 10002, 10063]);

/**
 * Route filters to the read relays, adding PROFILE_RELAYS only for filters that
 * ask purely for profile kinds. The pool cuts slower relays off shortly after
 * the first EOSE, so asking a relay that can't hold decks for decks would let
 * its instant "nothing here" truncate the real answers.
 */
export function routeFilters(filters: NostrFilter[], readRelays: string[]): Map<string, NostrFilter[]> {
  const routes = new Map(readRelays.map((url) => [url, filters]));
  const profileFilters = filters.filter(
    ({ kinds }) => kinds?.length && kinds.every((kind) => PROFILE_KINDS.has(kind)),
  );
  if (profileFilters.length > 0) {
    for (const url of PROFILE_RELAYS) {
      if (!routes.has(url)) routes.set(url, profileFilters);
    }
  }
  return routes;
}
