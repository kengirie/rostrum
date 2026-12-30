import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';

export type EventTemplate = Pick<NostrEvent, 'kind' | 'content'> &
  Partial<Pick<NostrEvent, 'tags' | 'created_at'>>;

/** Sign an event, tagging it with the app name. */
export function signAppEvent(signer: NostrSigner, t: EventTemplate): Promise<NostrEvent> {
  const tags = [...(t.tags ?? [])];

  // Tag events with the app name ("via rostrum") rather than the
  // deploy host, so likes/comments read the same on GitHub Pages or nsite.
  if (location.protocol === 'https:' && !tags.some(([name]) => name === 'client')) {
    tags.push(['client', 'rostrum']);
  }

  return signer.signEvent({
    kind: t.kind,
    content: t.content ?? '',
    tags,
    created_at: t.created_at ?? Math.floor(Date.now() / 1000),
  });
}
