#!/usr/bin/env node
/**
 * Re-send the site manifests (kind 35128) of existing decks to the relays the
 * nwb.tf gateway reads, so share URLs published before those relays were in the
 * app's write set resolve again. Events are already signed; no key is needed.
 *
 *   node scripts/rebroadcast-manifests.mjs             # dry run: list only
 *   node scripts/rebroadcast-manifests.mjs --publish   # actually send
 *
 * Only manifests that belong to a live deck (same author + `d`, not covered by
 * a NIP-09 deletion request) are sent. Requires Node 22+ (global WebSocket).
 */
import { verifyEvent } from 'nostr-tools';

const DECK_KIND = 35891;
const SITE_KIND = 35128;
const SOURCES = ['wss://relay.ditto.pub/', 'wss://relay.dreamith.to/'];
const TARGETS = ['wss://relay.primal.net/', 'wss://relay.damus.io/'];
const LIMIT = 500;
const publish = process.argv.includes('--publish');

/** Open a socket and hand each message to `onMessage` until it calls `finish`. */
function session(url, onOpen, onMessage) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const settle = (fn, value) => { clearTimeout(timer); ws.close(); fn(value); };
    const timer = setTimeout(() => settle(reject, new Error('timeout')), 15000);
    ws.onopen = () => onOpen((msg) => ws.send(JSON.stringify(msg)));
    ws.onerror = () => settle(reject, new Error('connection failed'));
    ws.onclose = () => settle(reject, new Error('connection closed'));
    ws.onmessage = (e) => onMessage(JSON.parse(e.data), (value) => settle(resolve, value), (err) => settle(reject, err));
  });
}

async function query(filter) {
  const answers = await Promise.all(SOURCES.map((url) => {
    const events = [];
    return session(url, (send) => send(['REQ', 'q', { ...filter, limit: LIMIT }]), (msg, finish, fail) => {
      if (msg[0] === 'EVENT') events.push(msg[2]);
      if (msg[0] === 'EOSE') {
        if (events.length >= LIMIT) console.warn(`${url} hit the ${LIMIT}-event limit; results may be incomplete`);
        finish(events);
      }
      if (msg[0] === 'CLOSED') fail(new Error(`${url} refused the query: ${msg[2]}`));
    });
  }));
  // A source we can't read may hold a deletion request, so failures abort the run.
  return answers.flat().filter((event) => verifyEvent(event));
}

const identifier = (event) => event.tags.find(([name]) => name === 'd')?.[1] ?? '';
const address = (event) => `${event.kind}:${event.pubkey}:${identifier(event)}`;

function latest(events) {
  const map = new Map();
  for (const event of events) {
    const prev = map.get(address(event));
    if (!prev || event.created_at > prev.created_at) map.set(address(event), event);
  }
  return [...map.values()];
}

const decks = latest(await query({ kinds: [DECK_KIND] }));
const authors = [...new Set(decks.map((deck) => deck.pubkey))];
const [sites, deletions] = authors.length === 0 ? [[], []] : await Promise.all([
  query({ kinds: [SITE_KIND], authors }),
  query({ kinds: [5], authors }),
]);

const isDeleted = (event) => deletions.some((deletion) =>
  deletion.pubkey === event.pubkey &&
  deletion.created_at >= event.created_at &&
  deletion.tags.some(([name, value]) =>
    (name === 'a' && value === address(event)) || (name === 'e' && value === event.id)));

const liveDecks = new Set(decks.filter((deck) => !isDeleted(deck)).map((d) => `${d.pubkey}:${identifier(d)}`));
const manifests = latest(sites).filter((site) =>
  liveDecks.has(`${site.pubkey}:${identifier(site)}`) && !isDeleted(site));

console.log(`${decks.length} decks, ${manifests.length} manifests to send`);
for (const event of manifests) {
  console.log(`  ${event.pubkey.slice(0, 8)} ${identifier(event)} ${new Date(event.created_at * 1000).toISOString()}`);
}

if (!publish) {
  console.log('Dry run. Pass --publish to send them to', TARGETS.join(', '));
  process.exit(0);
}

let failures = 0;
await Promise.all(TARGETS.map(async (url) => {
  for (const event of manifests) {
    const outcome = await session(url, (send) => send(['EVENT', event]), (msg, finish) => {
      if (msg[0] === 'OK' && msg[1] === event.id) finish(msg[2] ? 'OK' : `REJECTED ${msg[3]}`);
    }).catch((err) => `FAILED ${err.message}`);
    if (outcome !== 'OK') failures += 1;
    console.log(`${url} ${identifier(event)}: ${outcome}`);
    await new Promise((resolve) => setTimeout(resolve, 500)); // stay under rate limits
  }
}));
process.exit(failures > 0 ? 1 : 0);
