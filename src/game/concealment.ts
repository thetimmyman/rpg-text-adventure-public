/**
 * What a character's plans and motives keep from the player and the narrator.
 *
 * A plan step, project, grievance or outcome is concealed when it is marked `hidden`, or while the secret it names
 * (`secretFact`, a knowledge entry id) is still unrevealed. This is structural: nothing here compares words.
 */
import type { CampaignState } from './schema';

export interface Concealable {
  hidden?: boolean;
  secretFact?: string;
}

/** True while some character still holds the named secret unrevealed. */
export function secretStillHidden(state: CampaignState, fact: string): boolean {
  return Object.values(state.characters).some((c) => c.knowledge.some((k) => k.fact === fact && k.secret && !k.revealed));
}

export function isConcealed(state: CampaignState, item: Concealable | undefined): boolean {
  if (!item) return false;
  if (item.hidden) return true;
  return item.secretFact !== undefined && secretStillHidden(state, item.secretFact);
}
