/**
 * Campaign timeline, derived aging, locked story-thread guards, and immutable
 * FinaleSeal enforcement.
 *
 * Pure module: zero I/O, zero wall-clock reads, zero React/DB/model imports.
 */
import type { CampaignState, FinaleSeal, Season, StoryThread, TimelineState } from './schema';
import type { StoryPhase } from './predicaments/schema';

export type AgeStage = 'child' | 'mid-teen' | 'young-adult' | 'adult';

/** Derives a canonical narrative/portrait age stage from a numeric age. */
export function ageStageOf(age: number): AgeStage {
  if (age <= 13) return 'child';
  if (age <= 16) return 'mid-teen';
  if (age <= 19) return 'young-adult';
  return 'adult';
}

export type CastAgeInfo =
  | { ageless: true; age: null; stage: 'ageless' }
  | { ageless: false; age: number; stage: AgeStage };

/**
 * Author-only aging classification (never exposes species/kind words to player text).
 * Ageless figures (constructs/immortals such as the Brass Waykeeper / Canto Nine) do not age across skips.
 */
const AGELESS_CAST_IDS: ReadonlySet<string> = new Set([
  'waykeeper',
  'brass-waykeeper',
  'canto-nine',
  'stormcrowned',
]);

/**
 * Mortal cast baseline offsets relative to Aren's age, so the cast keeps the same relative ages in every act
 * (prologue: Aren 12; Act I: Aren 15, when content/canon/characters.md gives Mara 48, Tovin 22 and Iri Fen 41).
 */
const MORTAL_CAST_OFFSETS: Readonly<Record<string, number>> = {
  boy: 0,
  aren: 0,
  // A tinker's girl minding her mother's cart (content/canon/characters.md): a child of about eleven, a year under Aren.
  dace: -1,
  wren: 1,
  liss: 4,
  tovin: 7,
  'tovin-rook': 7,
  kettle: 10,
  pell: 12,
  iri: 26,
  'iri-fen': 26,
  neris: 20,
  sella: 22,
  ilyra: 24,
  talan: 26,
  'talan-voss': 26,
  hobb: 30,
  orrin: 32,
  mara: 33,
  'mara-vell': 33,
  ambrose: 36,
  'brother-ambrose': 36,
  hester: 40,
};

export interface ActTransitionFocus {
  id: string;
  label: string;
  detail: string;
}

export interface ActTransitionSpec {
  id: 'act-1-to-2' | 'act-2-to-3';
  fromAct: 1 | 2;
  toAct: 2 | 3;
  fromPhase: StoryPhase;
  toPhase: StoryPhase;
  addYears: number;
  nextSeason: Season;
  elapsedLabel: string;
  heading: string;
  summary: string;
  focuses: readonly ActTransitionFocus[];
}

/**
 * The campaign's parts, by internal act number (CampaignState.timeline.act, content `act` conditions and
 * event `act` fields, all unchanged): act 1 is the prologue (the tutorial: The Last Lantern, chapter two
 * and the early road), act 2 is Act I and act 3 is Act II. Owner decision 2026-12-17, which supersedes the
 * 2026-11-26 "Act I 12 -> Act II 15 -> Act III 18" naming: what was Act I is the prologue, Aren is 12 in
 * it, and three years pass between every part and the next (prologue 12, Act I 15, Act II 18, and 21 in
 * an Act III should one be added). Each gap is told in the story by its transition below.
 */
export const PROLOGUE_ACT = 1;
/** Years that pass between one part of the campaign and the next (prologue -> Act I, and every act after). */
export const YEARS_BETWEEN_ACTS = 3;

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

/** What the player calls an internal act: 1 -> "Prologue", 2 -> "Act I", 3 -> "Act II", and on. */
export function actLabel(act: number): string {
  if (act <= PROLOGUE_ACT) return 'Prologue';
  const n = act - PROLOGUE_ACT;
  return `Act ${ROMAN[n] ?? String(n)}`;
}

/** Years an act's transition adds: three into every act after the prologue. */
export function yearsIntoAct(act: number): number {
  return act <= PROLOGUE_ACT ? 0 : YEARS_BETWEEN_ACTS;
}

/** Aren's age when an internal act opens, from the campaign's start age (12, 15, 18 for acts 1, 2, 3). */
export function ageAtAct(startAge: number, act: number): number {
  let age = startAge;
  for (let a = PROLOGUE_ACT + 1; a <= act; a += 1) age += yearsIntoAct(a);
  return age;
}

/**
 * Authored time skips at campaign phase boundaries (content/predicaments/campaign.json phases
 * early -> middle -> late): prologue -> Act I (+3 years, 12 -> 15), Act I -> Act II (+3 years, 15 -> 18).
 * Ids keep their internal act numbers (`act-1-to-2` is the prologue into Act I). Each summary tells what
 * the three years held, from what the part before left behind; the focus the player picks says how Aren
 * spent them.
 */
export const ACT_TRANSITIONS: readonly ActTransitionSpec[] = [
  {
    id: 'act-1-to-2',
    fromAct: 1,
    toAct: 2,
    fromPhase: 'early',
    toPhase: 'middle',
    addYears: yearsIntoAct(2),
    nextSeason: 'spring',
    elapsedLabel: 'Three years pass along the road',
    heading: `Three years later · ${actLabel(2)}`,
    summary:
      'Highcairn is three winters behind you, a dark shoulder of mountain with the storm still standing far off in the east. ' +
      'The people who came down the valley road with you scatter along the Lowland Road, a family taken in at a farm here, a cooper hired at a ford there, ' +
      'and you learn the road by its weather and its mud. ' +
      'Those who travel beside you live through the same years, and every coat goes short in the sleeve. ' +
      'Each winter somebody tells a new story of Corvan\'s last night at the gate, and no two of them agree. ' +
      'You are fifteen when the thaw comes and the road turns west again.',
    focuses: [
      {
        id: 'mending-and-craft',
        label: 'Mending and craft',
        detail: 'Keep lanterns, roofs, and wagon-iron in order along the way.',
      },
      {
        id: 'road-watch',
        label: 'Keeping watch on the road',
        detail: 'Learn the crossings, weather signs, and quieter tracks between towns.',
      },
      {
        id: 'quiet-study',
        label: 'Reading and listening',
        detail: 'Collect ledgers, way-marks, and old stories wherever people share them.',
      },
      {
        id: 'tending-company',
        label: 'Tending the company',
        detail: 'Share the daily work of keeping those who travel beside you fed and steady.',
      },
    ],
  },
  {
    id: 'act-2-to-3',
    fromAct: 2,
    toAct: 3,
    fromPhase: 'middle',
    toPhase: 'late',
    addYears: yearsIntoAct(3),
    nextSeason: 'autumn',
    elapsedLabel: 'Three more years pass along the road',
    heading: `Three years later · ${actLabel(3)}`,
    summary:
      'Three more years go by on the Lowland Road, between Varrow\'s quay and the Grace Table. ' +
      'What you mended stays mended, or comes back to you to mend again, and people at the crossings know your face before they know your name. ' +
      'Those who travel beside you live through the same years, and nobody\'s boots fit for long. ' +
      'The storm never leaves the eastern range, and the High Passage stays shut. ' +
      'You are eighteen the autumn the road turns back toward the mountains.',
    focuses: [
      {
        id: 'steading-work',
        label: 'Holding a steading',
        detail: 'Take a steady hand in the repair and upkeep of the places that took you in.',
      },
      {
        id: 'wayfaring-guide',
        label: 'Guiding travellers',
        detail: 'Lead carts and stragglers across the flooded flats and high passes.',
      },
      {
        id: 'archive-and-record',
        label: 'Keeping the record',
        detail: 'Write down what places lost and who stood by their word.',
      },
      {
        id: 'mortal-craft',
        label: 'Working without borrowed aid',
        detail: 'Rely on plain tools, patience, and what your own hands can finish.',
      },
    ],
  },
];

export class InvalidActTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidActTransitionError';
  }
}

/**
 * Canon facts locked against non-canon or offscreen autonomy mutation (D-05, D-12).
 * Corvan's fate, storm cause, Waykeeper maker, and hidden power names stay open
 * until an explicit owner-authored canon directive resolves them.
 */
export const RESERVED_FACT_IDS: ReadonlySet<string> = new Set([
  'corvan-fate',
  'storm-cause',
  'waykeeper-maker',
  'powers-true-names',
]);

export const DEFAULT_TIMELINE: TimelineState = {
  act: 1,
  startAge: 12,
  elapsedYears: 0,
  season: 'autumn',
};

export class ReservedFactError extends Error {
  constructor(readonly factId: string, context?: string) {
    super(`Reserved canon fact "${factId}" cannot be mutated${context ? ` (${context})` : ''}.`);
    this.name = 'ReservedFactError';
  }
}

export class ImmutableFinaleError extends Error {
  constructor(message = 'FinaleSeal is immutable once sealed and cannot be overwritten.') {
    super(message);
    this.name = 'ImmutableFinaleError';
  }
}

/** Throws if a fact or thread id is reserved against mutation. */
export function assertNotReserved(factId: string, context?: string): void {
  if (RESERVED_FACT_IDS.has(factId)) throw new ReservedFactError(factId, context);
}

/**
 * Throws if a story thread is reserved or locked and a caller attempts to resolve, seal, unlock, or attach
 * auto-resolution (`resolvesWhen`) to it.
 */
export function assertThreadMutable(
  state: CampaignState,
  id: string,
  nextStatus?: StoryThread['status'],
  opts?: { nextLocked?: boolean; hasResolvesWhen?: boolean },
): void {
  const existing = state.threads?.[id];
  const resolving = nextStatus === 'resolved' || nextStatus === 'sealed';
  const unlocking = opts?.nextLocked === false;
  const isReserved = id === 'corvan-fate' || RESERVED_FACT_IDS.has(id);
  if (isReserved && resolving) {
    throw new ReservedFactError(id, id === 'corvan-fate' ? 'Corvan fate stays open by canon invariant D-05' : 'reserved canon thread cannot be resolved');
  }
  if (isReserved && unlocking) {
    throw new ReservedFactError(id, 'reserved canon thread cannot be unlocked');
  }
  if (isReserved && opts?.hasResolvesWhen) {
    throw new ReservedFactError(id, 'reserved canon thread cannot carry resolvesWhen');
  }
  if (existing?.locked && resolving) {
    throw new ReservedFactError(id, 'locked story thread cannot be resolved');
  }
  if (existing?.locked && unlocking) {
    throw new ReservedFactError(id, 'locked story thread cannot be unlocked');
  }
  if ((existing?.locked || opts?.nextLocked === true) && opts?.hasResolvesWhen) {
    throw new ReservedFactError(id, 'locked story thread cannot carry resolvesWhen');
  }
}

export function timelineOf(state: CampaignState): TimelineState {
  return state.timeline ?? DEFAULT_TIMELINE;
}

/** Age is always derived from startAge + elapsedYears, never stored as an independent number. */
export function derivedAge(state: CampaignState): number {
  const t = timelineOf(state);
  return t.startAge + Math.floor(t.elapsedYears);
}

/** Derived ages of core recurring cast relative to Aren (prologue: Aren 12, Liss 16, Wren 13, Mara 45 -> Act I: 15, 19, 16, 48 -> Act II: 18, 22, 19, 51). */
export function derivedCastAges(state: CampaignState): { aren: number; liss: number; wren: number; mara: number; tovin: number } {
  const aren = derivedAge(state);
  return {
    aren,
    liss: aren + 4,
    wren: aren + 1,
    mara: aren + 33,
    tovin: aren + 7,
  };
}

/**
 * Species-appropriate derived age for one cast member.
 * Mortal recurring cast age with CampaignState.timeline; ageless entities (e.g. Brass Waykeeper / Canto Nine)
 * stay ageless across time skips; minor local NPCs without authored baseline ages return null.
 */
export function derivedCastMemberAge(state: CampaignState, characterId: string): CastAgeInfo | null {
  const norm = characterId.trim().toLowerCase();
  const displayName = state.characters[characterId]?.name ?? '';
  if (AGELESS_CAST_IDS.has(norm) || /\b(?:brass\s+)?waykeeper\b|\bcanto\s+nine\b|\bstormcrowned\b/i.test(displayName)) {
    return { ageless: true, age: null, stage: 'ageless' };
  }
  const offset = MORTAL_CAST_OFFSETS[norm];
  if (offset === undefined) return null;
  const age = derivedAge(state) + offset;
  return { ageless: false, age, stage: ageStageOf(age) };
}

/** Derived species-appropriate aging records for Aren and all known cast present in CampaignState.characters. */
export function derivedCastAgingSummary(state: CampaignState): Record<string, CastAgeInfo> {
  const out: Record<string, CastAgeInfo> = {
    aren: { ageless: false, age: derivedAge(state), stage: ageStageOf(derivedAge(state)) },
  };
  for (const id of Object.keys(state.characters)) {
    const info = derivedCastMemberAge(state, id);
    if (info) out[id] = info;
  }
  return out;
}

/**
 * Returns the authored act transition at a campaign phase boundary (`early -> middle` or `middle -> late`),
 * or undefined when not at a boundary, already in or past the target act, or after a sealed finale.
 */
export function actTransitionForBoundary(
  fromPhase: StoryPhase | undefined,
  toPhase: StoryPhase | undefined,
  state: CampaignState,
): ActTransitionSpec | undefined {
  if (!fromPhase || !toPhase || fromPhase === toPhase) return undefined;
  if (state.finaleSeal || state.epilogue?.active) return undefined;
  const spec = ACT_TRANSITIONS.find((t) => t.fromPhase === fromPhase && t.toPhase === toPhase);
  if (!spec) return undefined;
  return timelineOf(state).act < spec.toAct ? spec : undefined;
}

export interface OpenTimeSensitivePromise {
  id: string;
  to: string;
  toName: string;
  summary: string;
}

/**
 * True when an open promise belongs to Aren's own mortal road commitments
 * (never Corvan's tutorial oaths, binding patron debts/covenants, dropped beats, or reserved facts).
 */
export function isReleasableInterActPromise(p: CampaignState['promises'][number]): boolean {
  if (p.status !== 'made') return false;
  if (p.by !== 'boy') return false;
  if (RESERVED_FACT_IDS.has(p.id)) return false;
  if (p.to.startsWith('envoy-') || p.to === 'host' || p.to === 'hollow') return false;
  return true;
}

/** Open ('made') mortal promises made by Aren that may be carried forward or released before an act skip. */
export function openTimeSensitivePromises(state: CampaignState): OpenTimeSensitivePromise[] {
  return state.promises
    .filter(isReleasableInterActPromise)
    .map((p) => ({
      id: p.id,
      to: p.to,
      toName: state.characters[p.to]?.name ?? p.to,
      summary: p.summary,
    }));
}

export interface AppliedActTransition {
  state: CampaignState;
  spec: ActTransitionSpec;
  focus: ActTransitionFocus;
  ageBefore: number;
  ageAfter: number;
  ageStageAfter: AgeStage;
  released: OpenTimeSensitivePromise[];
  carried: OpenTimeSensitivePromise[];
  summaryLine: string;
}

/**
 * Explicitly advances CampaignState across an authored act boundary:
 *   1. Validates the player's focus choice (or uses the first focus when omitted by automated callers).
 *   2. Resolves/carries/releases time-sensitive open promises BEFORE advancing time (never inventing kept/broken decisions).
 *   3. Advances CampaignState.timeline explicitly and records the focus in growth.interActChoices.
 *   4. Leaves RESERVED_FACT_IDS and FinaleSeal untouched.
 */
export function applyActTransition(
  state: CampaignState,
  spec: ActTransitionSpec,
  choice?: { focusId?: string; releasePromiseIds?: readonly string[] },
): AppliedActTransition {
  if (state.finaleSeal) {
    throw new ImmutableFinaleError('Cannot apply an act transition after the finale has been sealed.');
  }
  const currentTimeline = timelineOf(state);
  if (currentTimeline.act >= spec.toAct) {
    throw new InvalidActTransitionError(`${actLabel(spec.toAct)} has already been reached.`);
  }
  const requestedFocus = choice?.focusId?.trim();
  const focus = requestedFocus
    ? spec.focuses.find((f) => f.id === requestedFocus)
    : spec.focuses[0];
  if (!focus) {
    throw new InvalidActTransitionError(`Unknown inter-act focus "${requestedFocus}" for ${spec.id}.`);
  }
  const next = structuredClone(state);
  const ageBefore = derivedAge(next);
  const openBefore = openTimeSensitivePromises(next);
  const openIds = new Set(openBefore.map((p) => p.id));
  const releaseSet = new Set(
    (choice?.releasePromiseIds ?? []).filter((id) => openIds.has(id)),
  );
  const released: OpenTimeSensitivePromise[] = [];
  const carried: OpenTimeSensitivePromise[] = [];
  for (const p of next.promises) {
    if (!isReleasableInterActPromise(p)) continue;
    const item = {
      id: p.id,
      to: p.to,
      toName: next.characters[p.to]?.name ?? p.to,
      summary: p.summary,
    };
    if (releaseSet.has(p.id)) {
      p.status = 'released';
      released.push(item);
    } else {
      carried.push(item);
    }
  }
  next.timeline = advanceTimeline(next.timeline, {
    act: spec.toAct,
    addYears: spec.addYears,
    season: spec.nextSeason,
  });
  const growth = (next.growth ??= { severanceMarks: [], interActChoices: [] });
  if (!growth.interActChoices.includes(focus.id)) {
    growth.interActChoices.push(focus.id);
  }
  const ageAfter = derivedAge(next);
  const ageStageAfter = ageStageOf(ageAfter);
  const releasedNote = released.length
    ? ` Before the ${spec.addYears === 1 ? 'year' : 'years'} turned, ${released.length === 1 ? 'an open promise was released' : `${released.length} open promises were released`}.`
    : '';
  const summaryLine = `${spec.elapsedLabel}. ${actLabel(spec.toAct)} opens in ${spec.nextSeason}; you spent the ${spec.addYears === 1 ? 'year' : 'years'} on ${focus.label.toLowerCase()}.${releasedNote}`;
  return {
    state: next,
    spec,
    focus,
    ageBefore,
    ageAfter,
    ageStageAfter,
    released,
    carried,
    summaryLine,
  };
}

const AGE_WORDS: Record<number, string> = {
  10: 'ten', 11: 'eleven', 12: 'twelve', 13: 'thirteen', 14: 'fourteen',
  15: 'fifteen', 16: 'sixteen', 17: 'seventeen', 18: 'eighteen', 19: 'nineteen',
  20: 'twenty', 21: 'twenty-one', 22: 'twenty-two', 23: 'twenty-three', 24: 'twenty-four', 25: 'twenty-five',
};

export function ageWord(age: number): string {
  return AGE_WORDS[age] ?? String(age);
}

/** Seeds default locked Corvan thread and inner-potential clue spine without overwriting existing threads. */
export function ensureDefaultThreads(state: CampaignState): Record<string, StoryThread> {
  const threads = (state.threads ??= {});
  if (!threads['corvan-fate']) {
    threads['corvan-fate'] = {
      id: 'corvan-fate',
      kind: 'question',
      status: 'open',
      locked: true,
      opens: 'prologue',
      evidenceEvents: [],
      summary: 'Corvan was separated at Highcairn gate; three rumours disagree.',
    };
  } else {
    if (!threads['corvan-fate'].kind) threads['corvan-fate'].kind = 'question';
    threads['corvan-fate'].locked = true;
    if (!threads['corvan-fate'].opens) threads['corvan-fate'].opens = 'prologue';
  }
  if (!threads['inner-potential']) {
    threads['inner-potential'] = {
      id: 'inner-potential',
      kind: 'clue-arc',
      status: 'open',
      opens: 'prologue',
      evidenceEvents: [],
      summary: 'Observed moments proving Aren can act with unborrowed steadiness.',
    };
  } else {
    if (!threads['inner-potential'].kind) threads['inner-potential'].kind = 'clue-arc';
    if (!threads['inner-potential'].opens) threads['inner-potential'].opens = 'prologue';
  }
  return threads;
}

/** Pure helper for advancing acts/years/season (e.g., prologue age 12 -> Act I age 15). */
export function advanceTimeline(
  prev: TimelineState | undefined,
  change: { act?: number; startAge?: number; addYears?: number; season?: Season },
): TimelineState {
  const cur = prev ?? { ...DEFAULT_TIMELINE };
  return {
    act: change.act ?? cur.act,
    startAge: change.startAge ?? cur.startAge,
    elapsedYears: cur.elapsedYears + (change.addYears ?? 0),
    season: change.season ?? cur.season,
  };
}

/** Seals the finale immutably; attempting to overwrite an existing FinaleSeal throws ImmutableFinaleError. */
export function sealFinaleImmutable(state: CampaignState, seal: FinaleSeal): CampaignState {
  if (state.finaleSeal) throw new ImmutableFinaleError();
  const next = structuredClone(state);
  next.finaleSeal = structuredClone(seal);
  return next;
}
