/**
 * Formats a campaign's public transcript, deeds, promises, Act/Age life
 * chronicle, and sealed finale into structured data and a readable Markdown
 * chronicle for the player to keep or share.
 */
import { POWER_NAME } from './powers';
import type { CampaignState, ChapterSummary, FinaleSeal, GameEvent } from './schema';
import { actLabel, ageAtAct, derivedAge, RESERVED_FACT_IDS, timelineOf } from './timeline';

/** Client-safe lookup for the six ending-space.md working titles (no node:crypto dependency). */
export const CHRONICLE_ENDING_TITLES: Readonly<Record<string, string>> = {
  'above-grand': 'The Seat Above',
  'above-humble': 'The Open Sanctuary',
  'below-grand': 'The Patient Court',
  'below-humble': 'The Plain Bargain',
  'own-grand': 'The Warden of the Gate',
  'own-humble': 'The Lamp-mender',
};

export function endingTitleFor(endingId: string): string | undefined {
  return CHRONICLE_ENDING_TITLES[endingId];
}

export interface ChronicleEntryView {
  summary: string;
  kind: string;
  because?: string[];
}

export interface ChronicleActGroup {
  act: number;
  age: number;
  season: string;
  entries: ChronicleEntryView[];
}

export interface LifeChronicle {
  acts: ChronicleActGroup[];
  finale?: FinaleSeal;
}

/**
 * Filters a causal `because` string before exposing it in player-facing chronicle or view records.
 * Drops any cause that is empty, starts with `private:` or `reserved:`, equals or contains any
 * reserved canon id (`corvan-fate`, `storm-cause`, `waykeeper-maker`, `powers-true-names`), or
 * leaks internal working power names.
 */
export function playerSafeCause(cause?: string): string | undefined {
  const trimmed = cause?.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('private:') || lower.startsWith('reserved:')) return undefined;
  // A cause that is a single machine token (an affordance id such as `help-cistern`, or a tag such as
  // `promise:carry-the-roll`) is not prose a player can read; only authored sentences are shown.
  if (!/\s/.test(trimmed)) return undefined;
  for (const id of RESERVED_FACT_IDS) {
    if (lower === id || lower.includes(id)) return undefined;
  }
  if (/\b(?:host|hollow|holy|unholy|celestial|infernal|angel|demon|heaven|hell)\b/i.test(trimmed)) return undefined;
  return trimmed;
}

const pushCause = (entry: ChronicleEntryView, cause?: string) => {
  const safe = playerSafeCause(cause);
  if (!safe) return;
  if (!entry.because) entry.because = [safe];
  else if (!entry.because.includes(safe)) entry.because.push(safe);
};

const normSummary = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Pure structured Life Chronicle builder grouping recorded public events,
 * chapter milestones, deeds, promises, and causal `because` links by Act/Age
 * without ever exposing secret, private, or reserved records.
 */
export function chronicleOf(
  state: CampaignState,
  events: readonly GameEvent[] = [],
  history: readonly ChapterSummary[] = state.history,
): LifeChronicle {
  const tl = timelineOf(state);
  const age = derivedAge(state);
  const groups = new Map<number, ChronicleActGroup>();
  const ensureGroup = (act: number): ChronicleActGroup => {
    let g = groups.get(act);
    if (!g) {
      const estAge = act === tl.act ? age : Math.min(age, ageAtAct(tl.startAge, act));
      g = { act, age: estAge, season: act === tl.act ? tl.season : 'autumn', entries: [] };
      groups.set(act, g);
    }
    return g;
  };

  // Seed prior chapter history entries into Act 1..current Act cleanly.
  history.forEach((h, i) => {
    const act = Math.min(tl.act, i === 0 ? 1 : Math.min(tl.act, i + 1));
    const g = ensureGroup(act);
    g.entries.push({ summary: `${h.title} — ${h.summary}`, kind: 'chapter' });
  });

  // Group public, non-reserved events by their recorded act (defaulting to current act).
  for (const e of events) {
    if (!e.public || e.reserved) continue;
    if (e.factId && RESERVED_FACT_IDS.has(e.factId)) continue;
    const g = ensureGroup(e.act ?? tl.act);
    const safeCause = playerSafeCause(e.because);
    g.entries.push({
      summary: e.summary,
      kind: e.kind,
      ...(safeCause ? { because: [safeCause] } : {}),
    });
  }

  // Always include deeds and promises with their causal `because` links even when events.length > 0.
  // Merge into matching deed/promise event entries ONLY on exact normalized summary match so distinct shorter deeds/promises are never dropped.
  const allEntries = () => [...groups.values()].flatMap((g) => g.entries);
  const cur = ensureGroup(tl.act);

  for (const d of state.deeds) {
    const dSum = normSummary(d.summary);
    const dPrefixed = normSummary(`${d.kind}: ${d.summary}`);
    const existing = allEntries().find((x) => {
      if (x.kind !== 'deed') return false;
      const xSum = normSummary(x.summary);
      return xSum === dSum || xSum === dPrefixed;
    });
    if (existing) {
      pushCause(existing, d.because);
    } else {
      const safeCause = playerSafeCause(d.because);
      cur.entries.push({
        summary: d.summary,
        kind: d.kind,
        ...(safeCause ? { because: [safeCause] } : {}),
      });
    }
  }

  for (const p of state.promises) {
    const pSum = normSummary(p.summary);
    const pStatus = p.status.toLowerCase();
    const pDirect = normSummary(`Promise ${pStatus}: ${p.summary}`);
    const pParen = normSummary(`Promise (${pStatus}): ${p.summary}`);
    const pToPrefix = `promise ${pStatus} to `;
    const existing = allEntries().find((x) => {
      if (x.kind !== 'promise') return false;
      const xSum = normSummary(x.summary);
      if (xSum === pDirect || xSum === pParen) return true;
      if (xSum.startsWith(pToPrefix)) {
        const colonIdx = xSum.indexOf(': ');
        if (colonIdx > pToPrefix.length && xSum.slice(colonIdx + 2) === pSum) return true;
      }
      return false;
    });
    if (existing) {
      pushCause(existing, p.because);
    } else {
      const safeCause = playerSafeCause(p.because);
      cur.entries.push({
        summary: `Promise (${p.status}): ${p.summary}`,
        kind: 'promise',
        ...(safeCause ? { because: [safeCause] } : {}),
      });
    }
  }

  const acts = [...groups.values()]
    .filter((g) => g.entries.length > 0)
    .sort((a, b) => a.act - b.act);

  return {
    acts,
    ...(state.finaleSeal ? { finale: structuredClone(state.finaleSeal) } : {}),
  };
}

export function chronicleFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'grace-unbound'}-chronicle.md`;
}
