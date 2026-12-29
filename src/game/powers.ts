/**
 * What the player hears the two powers called.
 *
 * "host" and "hollow" are the authors' working ids. The owner has not chosen
 * public names and may never do so (content/canon/world.md, "Names"), so play
 * speaks of the powers obliquely. Every player-facing mention goes through
 * POWER_NAME, so giving them names later is a one-line change.
 *
 * Phrases here must read with or without a capital and must not need a verb
 * that agrees with them: write "Noticed by those above", not "Those above has".
 */
import type { FactionId } from './schema';

export const POWER_NAME: Record<FactionId, string> = { host: 'those above', hollow: 'those below' };

/** The working names, which must never reach the player. The noun's capital matters: "the hollow" is ordinary English. */
const WORKING_NAME = { host: /\b[Tt]he Host\b/, hollow: /\b[Tt]he Hollow\b/ } as const;

/**
 * The working names that a piece of generated text uses. A place whose name
 * contains "Hollow" (the chapter-two camp is Thornwick Hollow) makes "the
 * Hollow" ambiguous, so it is only reported when no such place exists.
 */
export function workingNamesIn(text: string, placeNames: readonly string[] = []): string[] {
  const hollowPlace = placeNames.some((n) => /hollow/i.test(n));
  const out: string[] = [];
  if (WORKING_NAME.host.test(text)) out.push('the Host');
  if (!hollowPlace && WORKING_NAME.hollow.test(text)) out.push('the Hollow');
  return out;
}

// ---------------------------------------------------------------------------
// Naming a gift. "Sanctuary" and "Wither" are also ordinary words ("the old
// sanctuary bell", "the flowers wither"), so a gift is named only as the proper
// noun or when it is being called on.
// ---------------------------------------------------------------------------
const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const titleCase = (w: string) => w.replace(/(^|\s)(\S)/g, (_, sp: string, c: string) => sp + c.toUpperCase());
const INVOCATION = '(?:use|invoke|call on|call upon|cast|borrow|channel|ask for)';
const OBJECT_WORD = '(?:it|them|that|this|him|her|the|my|his|its|everything|everyone|me)';

/**
 * Whether `text` names the gift `id` (an ability id such as `sanctuary`).
 *
 * It does when the name is a capitalised proper noun in mid-sentence ("accept
 * Sanctuary"), follows "gift of", follows an invocation verb ("use wither",
 * "ask for sanctuary"), or begins a clause as the command ("Wither it"). It does
 * not when the word is only an ordinary noun or verb: "the flowers wither", "the
 * old sanctuary bell", "take sanctuary in the cistern". Pass the raw text, not a
 * lower-cased copy: the capital is the evidence.
 */
export function giftNamed(text: string, id: string): boolean {
  const name = id.replace(/-/g, ' ').toLowerCase();
  const words = escapeRe(name).replace(/ /g, '\\s+');
  const proper = new RegExp(`\\b${escapeRe(titleCase(name)).replace(/ /g, '\\s+')}\\b`, 'g');
  for (const m of text.matchAll(proper)) {
    const before = text.slice(0, m.index).trimEnd();
    if (before && !/[.!?:"“”\n]$/.test(before)) return true;
  }
  if (new RegExp(`\\bgift of (?:the )?${words}\\b`, 'i').test(text)) return true;
  if (new RegExp(`\\b${INVOCATION}\\s+(?:my\\s+)?(?:gift of\\s+)?${words}\\b`, 'i').test(text)) return true;
  return new RegExp(`(?:^|[,;.!?]\\s*|\\b(?:and|then)\\s+)(?:please\\s+)?${words}\\s+${OBJECT_WORD}\\b`, 'i').test(text);
}

/** Gift ids that are also ordinary English words, so they need the proper-noun rule. A coined name ("dawnward") is matched wherever it appears. */
export const ORDINARY_WORD_GIFTS: ReadonlySet<string> = new Set(['sanctuary', 'wither']);

/** Whether `text` names the gift `id`: by the proper-noun rule for an ordinary word, anywhere for a coined name. Use this, not a plain word search. */
export function giftMentioned(text: string, id: string): boolean {
  if (ORDINARY_WORD_GIFTS.has(id)) return giftNamed(text, id);
  const words = escapeRe(id.replace(/-/g, ' ').toLowerCase()).replace(/ /g, '\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${words}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

// ---------------------------------------------------------------------------
// Player-visible text lint. Beyond the working names, the player never reads
// the powers' loaded names: play says "those above" and "those below", or
// shows an envoy. This checks strings a player can read (names, labels, texts,
// descriptions), never ids, flag names or conditions.
// ---------------------------------------------------------------------------
const LOADED_WORDS = /\b(celestial|infernal|holy|unholy|angels?|demons?|demonic|heavens?|hell)\b/i;

/** Plans written before this rule. The frozen v1 prologue says "angel" in its prose, and old saves depend on it byte for byte. */
export const LEGACY_PLAN_IDS: ReadonlySet<string> = new Set(['prologue']);

/** Keys whose string value is read by the player (or by the narrator, which then retells it). */
const PLAYER_KEYS = new Set(['name', 'label', 'text', 'description', 'intro', 'title', 'zeroText', 'failText', 'blocked', 'summary', 'confirm', 'view', 'caption', 'atmosphere']);

/** Keys whose subtree is rules, not prose: conditions, aliases and bookkeeping. */
const RULE_KEYS = new Set(['when', 'requires', 'aliases', 'provenance', 'prebuild', 'start', 'exclusive']);

/** The loaded words (and the working names) that player-visible strings of the plan use, as `path: word`. Empty for a legacy plan. */
export function playerTextProblems(plan: { id: string }): string[] {
  if (LEGACY_PLAN_IDS.has(plan.id)) return [];
  const placeNames = ((plan as { locations?: { name: string }[] }).locations ?? []).map((l) => l.name);
  const out: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[${i}]`));
    if (!v || typeof v !== 'object') return;
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (RULE_KEYS.has(k)) continue;
      const here = path ? `${path}.${k}` : k;
      if (typeof val === 'string') {
        if (!PLAYER_KEYS.has(k)) continue;
        const loaded = LOADED_WORDS.exec(val)?.[0];
        if (loaded) out.push(`${here}: "${loaded.toLowerCase()}"`);
        for (const w of workingNamesIn(val, placeNames)) out.push(`${here}: "${w}"`);
      } else walk(val, here);
    }
  };
  walk(plan, '');
  return out;
}
