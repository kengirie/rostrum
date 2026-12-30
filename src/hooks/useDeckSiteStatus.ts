import { useQuery, useQueryClient } from '@tanstack/react-query';

const CHECK_INTERVAL_MS = 15_000;
/** ~10 minutes, matching the delay the success page tells users to expect. */
const MAX_CHECKS = 40;

export type DeckSiteStatus = 'checking' | 'live' | 'unreachable';

/**
 * Poll a freshly published share URL until the gateway serves THIS version of
 * the deck. The page has the signed deck event baked in, so looking for its id
 * tells a new publish apart from a previous version of the same deck.
 */
export function useDeckSiteStatus(url: string | undefined, deckEventId: string): DeckSiteStatus {
  const queryClient = useQueryClient();
  const queryKey = ['deck-site-status', url, deckEventId];

  const { data } = useQuery<{ status: DeckSiteStatus; checks: number }>({
    queryKey,
    enabled: Boolean(url),
    queryFn: async ({ signal }) => {
      const previous = queryClient.getQueryData<{ checks: number }>(queryKey);
      const checks = (previous?.checks ?? 0) + 1;
      try {
        const response = await fetch(url!, {
          cache: 'no-store',
          signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        });
        if (response.ok && (await response.text()).includes(deckEventId)) {
          return { status: 'live', checks };
        }
      } catch {
        // Gateway unreachable — counts as a failed check
      }
      return { status: checks >= MAX_CHECKS ? 'unreachable' : 'checking', checks };
    },
    refetchInterval: ({ state }) =>
      !state.data || state.data.status === 'checking' ? CHECK_INTERVAL_MS : false,
  });

  return data?.status ?? 'checking';
}
