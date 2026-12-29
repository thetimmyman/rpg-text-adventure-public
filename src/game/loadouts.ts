/**
 * Deterministic Milestone 1 loadout factories (Lane 3 L3-3, D-07).
 *
 * Produces five canonical starting/verification states for Act I (internal act 2, age 15; the prologue is act 1):
 *   - above-leaning (lent boon `still-span` from those above, zero pact)
 *   - above-revoked (post-revocation with mortal Severance Echo `unborrowed-poise`)
 *   - below-leaning (lent boon `wither-edge` from those below, zero pact)
 *   - below-revoked (post-revocation with mortal Severance Echo `ash-sober-eye`)
 *   - independent-martial (mortal techniques only, zero patron allegiance)
 *
 * Pure module: zero I/O, zero React/DB/model imports.
 */
import { blankState, seedFrom } from './engine';
import { DEFAULT_PROTAGONIST, type Protagonist } from './protagonist';
import type { AbilityEntry, CampaignState } from './schema';
import { ensureDefaultThreads } from './timeline';

export type LoadoutKind =
  | 'above-leaning'
  | 'above-revoked'
  | 'below-leaning'
  | 'below-revoked'
  | 'independent-martial';

export const MILESTONE_LOADOUTS: readonly LoadoutKind[] = [
  'above-leaning',
  'above-revoked',
  'below-leaning',
  'below-revoked',
  'independent-martial',
];

/** Canonical permanent mortal techniques shared across Lanes 1-4 (D-07). */
export const BASE_MORTAL_TECHNIQUES: readonly AbilityEntry[] = [
  { who: 'boy', id: 'lantern-sight', source: 'mortal', kind: 'technique', revocable: false, rank: 1 },
  { who: 'boy', id: 'brace-and-pin', source: 'mortal', kind: 'technique', revocable: false, rank: 1 },
  { who: 'boy', id: 'line-and-grapple', source: 'mortal', kind: 'technique', revocable: false, rank: 1 },
  { who: 'boy', id: 'plain-terms', source: 'mortal', kind: 'technique', revocable: false, rank: 1 },
  { who: 'boy', id: 'hold-the-measure', source: 'mortal', kind: 'technique', revocable: false, rank: 1 },
];

export function createLoadoutState(
  kind: LoadoutKind,
  opts: { protagonist?: Protagonist; seed?: number } = {},
): CampaignState {
  const state = blankState(opts.seed ?? seedFrom(`loadout:${kind}`), opts.protagonist ?? DEFAULT_PROTAGONIST);
  state.timeline = { act: 2, startAge: 12, elapsedYears: 3, season: 'spring' };
  ensureDefaultThreads(state);
  state.abilities = BASE_MORTAL_TECHNIQUES.map((a) => ({ ...a }));
  state.growth = { severanceMarks: [], interActChoices: ['mending-and-craft'] };

  if (kind === 'above-leaning') {
    state.abilities.push({
      who: 'boy',
      id: 'still-span',
      source: 'host',
      kind: 'boon',
      revocable: true,
      usesRemaining: 1,
    });
    state.factions.host = { standing: 1, attention: 1, pact: false, hostile: false, gifts: ['still-span'] };
  } else if (kind === 'above-revoked') {
    state.abilities.push({
      who: 'boy',
      id: 'unborrowed-poise',
      source: 'mortal',
      kind: 'technique',
      revocable: false,
      rank: 1,
    });
    state.factions.host = { standing: -1, attention: 1, pact: false, hostile: false, gifts: [], revoked: true, ruptures: 1 };
    state.growth.severanceMarks.push('host:renounced');
  } else if (kind === 'below-leaning') {
    state.abilities.push({
      who: 'boy',
      id: 'wither-edge',
      source: 'hollow',
      kind: 'boon',
      revocable: true,
      usesRemaining: 1,
    });
    state.factions.hollow = { standing: 1, attention: 1, pact: false, hostile: false, gifts: ['wither-edge'] };
  } else if (kind === 'below-revoked') {
    state.abilities.push({
      who: 'boy',
      id: 'ash-sober-eye',
      source: 'mortal',
      kind: 'technique',
      revocable: false,
      rank: 1,
    });
    state.factions.hollow = { standing: -1, attention: 1, pact: false, hostile: false, gifts: [], revoked: true, ruptures: 1 };
    state.growth.severanceMarks.push('hollow:renounced');
  }

  return state;
}

/** Permanent mortal techniques carried across chapters (never revocable). */
export function carriedTechniques(state: CampaignState): string[] {
  return state.abilities
    .filter((a) => a.source === 'mortal' && a.revocable !== true)
    .map((a) => a.id)
    .sort();
}

/** Durable regional standing summaries carried forward between chapters (separate from factions & deeds). */
export function carriedRegionalReputation(state: CampaignState): { region: string; standing: number; tags: string[] }[] {
  return Object.entries(state.reputation ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([region, r]) => ({ region, standing: r.standing, tags: [...r.tags] }));
}
