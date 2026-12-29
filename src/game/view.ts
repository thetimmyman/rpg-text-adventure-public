/**
 * The player payload. Everything here is safe to send to the browser: no
 * hidden features, unrevealed affordances, NPC private knowledge, raw flags,
 * RNG state or unreached chapter content. The author view is separate.
 */
import {
  actorName,
  availableAffordances,
  controlledLocation,
  currentDescription,
  evaluate,
  featureVisible,
  reachedTerminal,
  statusWord,
  abilityName,
  isFreeAction,
  resolveActions,
} from './engine';
import type {
  Actor,
  CampaignState,
  ChapterPlan,
  CharStatus,
  Condition,
  GameEvent,
  StagedHintStage,
  WorldClock,
} from './schema';
import { POWER_NAME, playerTextProblems } from './powers';
import { wrongPronounFor } from './pronouns';
import { renderDeep } from './protagonist';
import { chronicleOf, endingTitleFor, playerSafeCause, type ChronicleActGroup } from './chronicle';
import { roadEpilogueViewFor, type RoadEpilogueView } from './road-epilogue';
import { OFFSCREEN_FACT } from './autonomy';
import { companionOnTheRoad, withAren } from './talk';
import { ageStageOf, derivedAge, timelineOf, type AgeStage } from './timeline';
import { loadTravelGraph } from './content';

export interface Suggestion {
  id: string;
  label: string;
  /** False for a free action (it costs no time); true when taking it spends a turn of the clock. */
  commits: boolean;
  /**
   * What taking it costs while a clock is running, as the rules would apply it now: nothing, one step, or more than
   * one. Absent when no clock is running.
   */
  time?: 'none' | 'moment' | 'long';
  /** True when choosing it asks first, because it cannot be taken back. */
  confirms: boolean;
  /** What it asks first, word for word: its authored confirm, which names its price. Only on a choice that asks first. */
  confirm?: string;
}

/** Where things stand, for someone coming back: only what the player has already been shown. */
export interface Recap {
  place: string;
  /** Who is with the controlled character here, by name. */
  with: string[];
  objective?: string;
  /** Promises still open, with who holds them. */
  promises: { summary: string; to: string }[];
  /** The newest few things known, kept apart by how they are known. A thing told is never restated as a thing seen. */
  saw: string[];
  told: string[];
  /** Optional active working hypotheses from D-14/L1-5, kept separate from witnessed facts and testimony (Lane 9 O11). */
  suspected?: string[];
}

/** One progression-layer capability comparison shown when play hands back from Corvan to Aren. */
export interface HandBackCapability {
  layer: string;
  text: string;
}

/** Reopenable hand-back summary when control returns from Corvan to the young protagonist. */
export interface HandBackView {
  heading: string;
  who: string;
  where: string;
  carrying: string[];
  company: string[];
  promises: { summary: string; to: string }[];
  capabilities: HandBackCapability[];
}

/** Non-judgemental chapter-end summary of what the player's choices changed and what stays open. */
export interface ChapterEndView {
  heading: string;
  chapterTitle: string;
  changed: string[];
  stillOpen: string[];
  stoppingNote: string;
}

export interface PlayerView {
  chapter: { id: string; title: string; kind: 'authored' | 'generated'; opportunity?: string };
  phase: { id: string; title: string };
  control: { id: Actor; name: string };
  location: { id: string; name: string; description: string };
  suggestions: Suggestion[];
  /** What the player is trying to do in this phase, when the phase says (first matching line). */
  objective?: string;
  /** A nudge for now, when the phase has one (first matching stage). Also given by "help" and "?". */
  hint?: string;
  /** Progressive zero-penalty staged hint when available (first matching stage, D-15). */
  stagedHint?: { stage: StagedHintStage; text: string };
  /** All currently applicable progressive hint stages in order for the Nudge control (D-15 / Lane 9 O6). */
  stagedHints?: { stage: StagedHintStage; text: string }[];
  clock?: { label: string; remaining: number; start: number };
  inventory: { who: string; items: { id: string; name: string; description: string }[] }[];
  abilities: {
    who: string;
    name: string;
    source: string;
    kind?: 'technique' | 'boon' | 'covenant';
    revocable?: boolean;
    rank?: number;
    learnedFrom?: string;
    usesRemaining?: number;
  }[];
  people: { id: string; name: string; status: string; kind?: 'person' | 'group'; note?: string }[];
  factions: { id: string; name: string; standing: number; notice: string; pact: boolean; hostile: boolean; hostileBecause?: 'pact'; adviser: boolean }[];
  deeds: { kind: string; summary: string; who: string; because?: string }[];
  promises: { summary: string; status: string; to: string; because?: string }[];
  notes: { who: string; kind: string; summary: string; certainty?: string }[];
  /** Optional player working hypotheses, kept visually and epistemically distinct from committed facts (L1-5). */
  hypotheses?: { id: string; text: string; status: string }[];
  /** Optional qualitative settlement views (zero numeric prosperity bars — Lane 5). */
  places?: {
    id: string;
    name: string;
    localStanding: string;
    tradeLink: string;
    menuTag?: string;
    facilities: { id: string; name: string; status: string; note?: string }[];
    notices: { id: string; author?: string; text: string }[];
  }[];
  /** Optional qualitative regional impressions orthogonal to patron factions & deeds (Lane 3). */
  reputation?: { region: string; impression: string; tags: string[] }[];
  worldTime?: WorldClock;
  /** What people the player knows did, or could not do, while the player was elsewhere (their own non-secret record). */
  offscreen?: { who: string; summary: string }[];
  timeline?: { act: number; age: number; ageStage: AgeStage; season: string };
  /** Structured Act/Age life chronicle when timeline or finale is active. */
  chronicle?: ChronicleActGroup[];
  /** Immutable sealed finale summary (zero internal hash/mechanics clutter). */
  finale?: {
    endingId: string;
    title?: string;
    source: 'above' | 'below' | 'own';
    scale: 'grand' | 'humble';
    lanternHome: string;
    mannerSummary: string;
    innerPotentialPayoff: string;
    namedBonds: string[];
    sealedTurn: number;
  };
  /** Active calm epilogue summary (L5-5 / L6-5). */
  epilogue?: { homeLocationId: string; seasonsElapsed: number; completedProjects: string[] };
  /** Authored post-road closing epilogue summary shown once the closing terminal is reached. */
  roadEpilogue?: RoadEpilogueView;
  /** Reopenable hand-back card when play passes from Corvan back to Aren. */
  handBack?: HandBackView;
  /** Chapter-end summary of what changed and what stays open. */
  chapterEnd?: ChapterEndView;
  ended?: { summary: string; continues: boolean };
}

const MAX_SUGGESTIONS = 4;

/** Where someone is: the two playable characters are placed by the state's own record, everyone else by theirs. */
export function placeOf(state: CampaignState, id: string): string | undefined {
  return id === 'boy' || id === 'veteran' ? state.locations[id] : state.characters[id]?.location;
}

/**
 * Whether someone is with the controlled character right now: here in body (present, safe or wounded) and either in the
 * same place or a companion who walks with Aren by `travelsWith` (a road level, or one who has joined on the way; in
 * chapter two Liss stays at the camp, Wren walks once Wren has joined, the Waykeeper once the river is crossed). The one
 * answer for "who is here with me", the recap and the Ledger's "with you".
 */
export function withYou(plan: ChapterPlan, state: CampaignState, id: string): boolean {
  const c = state.characters[id];
  if (!c || id === state.control) return false;
  if (c.status !== 'present' && c.status !== 'safe' && c.status !== 'wounded') return false;
  return placeOf(state, id) === controlledLocation(state) || companionOnTheRoad(plan, state, id);
}

/** People the player has met who stand with the controlled character right now, by name. */
export function companyHere(plan: ChapterPlan, state: CampaignState): string[] {
  return Object.values(state.characters)
    .filter((c) => visiblePerson(plan, state, c.id) && withYou(plan, state, c.id))
    .map((c) => c.name);
}

/** True for a place the controlled character has stood in during this chapter. */
function beenTo(plan: ChapterPlan, state: CampaignState, id: string): boolean {
  return plan.start.locations[state.control] === id || state.done.some((d) => d.startsWith('go:') && d.endsWith(`:${id}`));
}

/** Up to four suggestions: highest priority first, one per target. */
export function suggestions(plan: ChapterPlan, state: CampaignState): Suggestion[] {
  if (reachedTerminal(plan, state)) return [];
  const avail = availableAffordances(plan, state)
    .filter((a) => a.suggest)
    // An action whose requirement fails right now would only answer "not yet" and spend no time; it is typeable, not suggested.
    .filter((a) => !a.requires || evaluate(a.requires, state))
    // Something already looked at stays available to type, but isn't suggested again.
    .filter((a) => !(isFreeAction(a) && state.done.includes(a.id)))
    .map((a, i) => ({ a, i }))
    // Among ways of equal weight, the one to a place not yet stood in comes before the way back.
    .sort((x, y) => y.a.priority - x.a.priority || Number(isWayBack(plan, state, x.a)) - Number(isWayBack(plan, state, y.a)) || x.i - y.i);
  const out: Suggestion[] = [];
  const targets = new Set<string>();
  // A confirm the rules derived for a typed major way (its own label asked back, then its cost) meets only typed words, so the
  // choice carries no "asks first" mark of its own: only an authored confirm does.
  const derivedConfirm = (a: (typeof avail)[number]['a']) => a.confirm?.startsWith(`${a.label.replace(/[.!?:;,\s]+$/, '')}? `) ?? false;
  const one = (a: (typeof avail)[number]['a']): Suggestion => {
    const confirms = a.confirm !== undefined && !derivedConfirm(a);
    return { id: a.id, label: a.label, commits: !isFreeAction(a), confirms, ...(confirms ? { confirm: a.confirm } : {}) };
  };
  for (const { a } of avail) {
    if (targets.has(a.target)) continue;
    targets.add(a.target);
    out.push(one(a));
    if (out.length === MAX_SUGGESTIONS) break;
  }
  // The level's walk-past has the lowest priority, so the scene's own choices crowd it out; keep the last slot for it
  // while it is on offer.
  const declines = new Set((plan.predicaments?.encounters ?? []).map((e) => `${e.conceptId}:decline`));
  if (!out.some((s) => declines.has(s.id))) {
    const walkPast = avail.find(({ a }) => declines.has(a.id))?.a;
    if (walkPast) out.splice(Math.min(out.length, MAX_SUGGESTIONS - 1), out.length >= MAX_SUGGESTIONS ? 1 : 0, one(walkPast));
  }
  const clock = runningClock(plan, state);
  if (!clock) return out;
  const before = state.clocks[clock.id] ?? clock.start;
  return out.map((s) => ({ ...s, time: timeCost(plan, state, s.id, clock.id, before) }));
}

function isWayBack(plan: ChapterPlan, state: CampaignState, a: { id: string; target: string }): boolean {
  return a.id.startsWith('go:') && beenTo(plan, state, a.target);
}

/** The current phase's clock while it is still counting. */
function runningClock(plan: ChapterPlan, state: CampaignState): { id: string; start: number } | undefined {
  const clock = plan.phases.find((p) => p.id === state.phase)?.clock;
  if (!clock || state.flags[`clock:${clock.id}:fired`] || reachedTerminal(plan, state)) return undefined;
  return clock;
}

/**
 * What an action would take off the clock, found by resolving it against a copy of the state (nothing is committed).
 * An action that ends the phase, or runs the clock out, counts as one step: the scene is over either way.
 */
function timeCost(plan: ChapterPlan, state: CampaignState, id: string, clockId: string, before: number): 'none' | 'moment' | 'long' {
  const after = resolveActions(plan, state, [id], { travelGraph: loadTravelGraph() }).state;
  if (after.phase !== state.phase || after.flags[`clock:${clockId}:fired`]) return 'moment';
  const spent = before - (after.clocks[clockId] ?? before);
  return spent <= 0 ? 'none' : spent === 1 ? 'moment' : 'long';
}

/** The first line whose condition holds, or nothing: unlike currentDescription and pickVariant there is no fallback. */
function firstMatch(lines: { when?: Condition; text: string }[] | undefined, state: CampaignState): string | undefined {
  return lines?.find((l) => evaluate(l.when, state))?.text;
}

export function objectiveFor(plan: ChapterPlan, state: CampaignState): string | undefined {
  return firstMatch(plan.phases.find((p) => p.id === state.phase)?.objective, state);
}

export interface StagedHintEntry {
  stage: StagedHintStage;
  text: string;
}

export { NUDGE_STAGE_LABEL } from './hint-labels';

const HINT_STAGE_ORDER: readonly StagedHintStage[] = [
  'observation_cue',
  'relevant_rule',
  'suggested_experiment',
  'explicit_help',
];

function formatHintList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function normHintText(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

function pushUniqueHint(out: StagedHintEntry[], seen: Set<string>, stage: StagedHintStage, text: string | undefined): void {
  const trimmed = text?.trim();
  if (!trimmed) return;
  const key = normHintText(trimmed);
  if (seen.has(key)) return;
  seen.add(key);
  out.push({ stage, text: trimmed });
}

/**
 * All currently applicable progressive hint stages in order.
 * Pure and zero-penalty: never ticks clocks, mutates state, or names anything not yet on screen.
 * Phases with authored `stagedHints` return each matching stage in order; phases with only `hints`
 * (including the prologue and legacy saves) derive safe Notice / Recall / Try stages from visible
 * scene state and place the authored direct nudge at `explicit_help`.
 */
export function stagedHintsFor(
  plan: ChapterPlan,
  state: CampaignState,
): StagedHintEntry[] {
  if (reachedTerminal(plan, state)) return [];
  const phase = plan.phases.find((p) => p.id === state.phase);
  if (!phase) return [];
  const authoredDirect = firstMatch(phase.hints, state);

  if (phase.stagedHints?.length) {
    const out: StagedHintEntry[] = [];
    const seen = new Set<string>();
    for (const s of HINT_STAGE_ORDER) {
      const match = phase.stagedHints.find((h) => h.stage === s && evaluate(h.when, state, plan));
      if (match) pushUniqueHint(out, seen, match.stage, match.text);
    }
    if (!out.some((h) => h.stage === 'explicit_help') && authoredDirect) {
      pushUniqueHint(out, seen, 'explicit_help', authoredDirect);
    }
    return out;
  }

  const objective = objectiveFor(plan, state);
  const sugs = suggestions(plan, state);
  if (!authoredDirect && !objective) return [];

  const hereId = controlledLocation(state);
  const hereLoc = plan.locations.find((l) => l.id === hereId);
  const hereName = (hereLoc?.name ?? hereId).replace(/^The /, 'the ');
  const visibleFeatures = plan.features.filter((f) => f.location === hereId && featureVisible(f, state, plan));
  const freshFeatures = visibleFeatures.filter((f) => !state.done.includes(`examine:${f.id}`));
  const noticeFeatures = (freshFeatures.length ? freshFeatures : visibleFeatures).slice(0, 3).map((f) => f.name);
  const company = companyHere(plan, state);
  const avail = availableAffordances(plan, state);
  const openWays = [
    ...new Set(
      avail
        .filter((a) => a.id.startsWith('go:') && (!a.requires || evaluate(a.requires, state, plan)))
        .map((a) => plan.locations.find((l) => l.id === a.target)?.name)
        .filter((n): n is string => Boolean(n))
        .map((n) => n.replace(/^The /, 'the ')),
    ),
  ];

  // Reserve the direct answer text first so earlier derived stages never repeat it verbatim.
  const directKey = authoredDirect ? normHintText(authoredDirect) : '';
  const out: StagedHintEntry[] = [];
  const seen = new Set<string>(directKey ? [directKey] : []);

  let noticeText: string | undefined;
  if (noticeFeatures.length) {
    noticeText = `Look closely at ${formatHintList(noticeFeatures)}.`;
  } else if (company.length) {
    noticeText = `${formatHintList(company)} ${company.length === 1 ? 'is' : 'are'} here at ${hereName}.`;
  } else if (openWays.length) {
    noticeText = `From ${hereName} you can reach ${formatHintList(openWays)}.`;
  } else {
    noticeText = objective;
  }
  pushUniqueHint(out, seen, 'observation_cue', noticeText);

  const clocked = Boolean(runningClock(plan, state));
  const hasBlockedVisible = avail.some((a) => !a.hidden && a.requires && !evaluate(a.requires, state, plan));
  let ruleText: string | undefined;
  if (clocked) {
    ruleText = 'Looking closely takes no time; acting or moving spends the clock.';
  } else if (hasBlockedVisible) {
    ruleText = 'Something here is not ready yet; look around or speak with someone here before forcing it.';
  } else if (openWays.length && noticeFeatures.length) {
    ruleText = `From ${hereName} the open ways lead to ${formatHintList(openWays)}.`;
  } else if (company.length && noticeFeatures.length) {
    ruleText = `${formatHintList(company)} ${company.length === 1 ? 'is' : 'are'} here with you and may help.`;
  }
  pushUniqueHint(out, seen, 'relevant_rule', ruleText);

  const tryCandidates = sugs.slice(0, 2).map((s) => s.label);
  const tryText =
    tryCandidates.length === 1
      ? `You could try: ${tryCandidates[0]}.`
      : tryCandidates.length >= 2
        ? `You could try: ${tryCandidates[0]}, or ${tryCandidates[1]}.`
        : undefined;
  pushUniqueHint(out, seen, 'suggested_experiment', tryText);

  const explicitText = authoredDirect ?? (sugs[0] ? `${sugs[0].label}.` : objective);
  if (explicitText) {
    out.push({ stage: 'explicit_help', text: explicitText.trim() });
  }
  return out;
}

export function hintFor(plan: ChapterPlan, state: CampaignState): string | undefined {
  if (reachedTerminal(plan, state)) return undefined;
  const phase = plan.phases.find((p) => p.id === state.phase);
  if (phase?.stagedHints?.length) return stagedHintsFor(plan, state)[0]?.text;
  return firstMatch(phase?.hints, state) ?? stagedHintsFor(plan, state)[0]?.text;
}

/** State-aware progressive 4-stage hint lookup (D-15). Pure and zero-penalty: never ticks clocks or mutates state. */
export function stagedHintFor(
  plan: ChapterPlan,
  state: CampaignState,
  stage?: StagedHintStage,
): StagedHintEntry | undefined {
  const stages = stagedHintsFor(plan, state);
  if (!stages.length) return undefined;
  if (stage) {
    const match = stages.find((h) => h.stage === stage);
    if (match) return match;
  }
  return stages[0];
}

/** A person the player has met and may see listed (the ledger's people, the map's "who is there"). */
export function visiblePerson(plan: ChapterPlan, state: CampaignState, id: string): boolean {
  const def = plan.characters.find((c) => c.id === id);
  const st = state.characters[id];
  if (!st) return false;
  // A recurring character is listed from the moment it is met; one the story has not introduced yet is not.
  if (st.status === 'unknown') return false;
  // This level's predicament cast waits at its site: they are listed while the party stands there, once the party has
  // been there this level (the walk in is in `done`, which each level starts empty) or done anything there (any flag
  // of the scene is set: nothing sets one before arrival), and once the matter is behind them. Never from the level's
  // first screen.
  const enc = plan.predicaments?.encounters.find((e) => id.startsWith(`${e.conceptId}:`));
  if (enc && !state.flags[enc.passageFlag] && controlledLocation(state) !== (st.location ?? enc.site)) {
    const where = st.location ?? enc.site;
    const walkedIn = plan.locations.some((l) => l.exits.some((x) => x.to === where && state.done.includes(`go:${l.id}:${where}`)));
    const scene = [`pm:${enc.conceptId}:`, `seen:${enc.conceptId}:`];
    if (!walkedIn && !Object.entries(state.flags).some(([k, v]) => v && scene.some((p) => k.startsWith(p)))) return false;
  }
  // The cast of a concept this level does not hold is carried for callbacks: they are met only if the concept was played
  // (some flag of its scene is set) or they stand where Aren stands. An unplayed side encounter's people are strangers.
  const concept = /^([^:]+):/.exec(id)?.[1];
  let played = false;
  if (concept && !plan.predicaments?.encounters.some((e) => e.conceptId === concept) && controlledLocation(state) !== st.location) {
    played = Object.entries(state.flags).some(([k, v]) => v && (k.startsWith(`pm:${concept}:`) || k.startsWith(`seen:${concept}:`)));
    if (!played) return false;
  }
  if (def?.recurring) return true;
  // Someone met on an earlier level stays listed once the current plan no longer carries them (no def of their own): a
  // named person by `met:`, an unnamed group (never marked met) by their scene having been played.
  if (!def && (state.flags[`met:${id}`] || (concept && played))) return true;
  // Supporting cast appears once their fate has been decided on screen.
  return (['safe', 'lost', 'missing', 'bound', 'separated', 'wounded'] as CharStatus[]).includes(st.status);
}

/**
 * A person the Ledger and the map may list by name: one the player has met, and, for a scene's person with a name of
 * their own, only once the narration has shown that name (`met:<id>`, set when a turn's text names them), so a name the
 * scene turns on, such as a secret helper's, is not given away. The parser still knows them by name and role (through
 * `visiblePerson`), so a line to someone standing there reaches them however the player calls them.
 */
export function shownPerson(plan: ChapterPlan, state: CampaignState, id: string): boolean {
  if (!visiblePerson(plan, state, id)) return false;
  const name = state.characters[id]?.name ?? '';
  return !(id.includes(':') && /^[A-Z]/.test(name) && !state.flags[`met:${id}`]);
}

/**
 * The word the people panel gives someone. "Present" and its kin mean they are with Aren, so someone who is somewhere
 * else is not called that: on the road they stayed a level behind; elsewhere they are where they were left ("at the
 * camp, left behind" for a person Aren has since walked away from). Once a scene is settled, its non-companion cast at
 * that site read "met here" rather than "present", since an outcome may already have sent them home.
 */
function standingWord(plan: ChapterPlan, state: CampaignState, id: string, status: CharStatus): string {
  const word = statusWord(status);
  const onTheRoad = plan.locations.some((l) => /^journey-\d+:arrival$/.test(l.id));
  const here = status === 'present' || status === 'safe' || status === 'wounded';
  if (here && ['liss', 'wren', 'waykeeper'].includes(id) && withYou(plan, state, id)) return 'with you';
  const concept = /^([^:]+):/.exec(id)?.[1];
  const enc = concept ? plan.predicaments?.encounters.find((e) => e.conceptId === concept) : undefined;
  const settledAtSite = Boolean(
    concept
    && placeOf(state, id) === (enc?.site ?? `${concept}:site`)
    && (state.flags[`pm:${concept}:resolved`] || state.flags[`pm:${concept}:passage`] || (enc && state.flags[enc.passageFlag])),
  );
  if (!here || id === 'boy' || id === 'veteran' || withYou(plan, state, id)) {
    return status === 'present' && settledAtSite && withYou(plan, state, id) ? 'met here' : word;
  }
  if (onTheRoad) return status === 'present' ? 'left behind' : `${word}, left behind`;
  // Off the road only "present" is a claim that they are here; "safe" and "wounded" may be a place the story left behind,
  // except in chapter two where a companion who stayed at the camp is there.
  if (status !== 'present') {
    if (['liss', 'wren', 'waykeeper'].includes(id) && state.characters[id]?.location === 'camp' && plan.locations.some((l) => l.id === 'camp')) {
      return `${word}, at the camp`;
    }
    return word;
  }
  const at = state.characters[id]?.location;
  const place = at ? plan.locations.find((l) => l.id === at) : undefined;
  if (!place) return word;
  return `at ${place.name}${beenTo(plan, state, place.id) ? ', left behind' : ''}`;
}

const VERDICT_WORDS = /\b(correct|right answer|wrong answer|should you have|were you right|good person|bad person|you failed|evil|wicked|righteous|virtuous|score|points|karma|alignment|morality)\b/i;
const CORVAN_DECIDED = /\bCorvan\b[^.]*\b(dead|died|alive|found|returned|safe|killed|drowned|perished|survived|escaped)\b/i;

function capFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function cleanSentence(raw: string, sex: CampaignState['protagonist']['sex']): string {
  const rendered = renderDeep(raw, sex).replace(/\s+/g, ' ').trim();
  if (!rendered) return '';
  return /[.!?]$/.test(rendered) ? rendered : `${rendered}.`;
}

function safePlayerLine(text: string, state: CampaignState): boolean {
  if (!text) return false;
  if (VERDICT_WORDS.test(text) || CORVAN_DECIDED.test(text)) return false;
  if (playerTextProblems({ id: 'view-line', text } as unknown as { id: string }).length > 0) return false;
  const frozen = state.chapterId === 'prologue' || state.history[0]?.chapterId === 'prologue';
  if (wrongPronounFor(text, frozen, state.protagonist.sex)) return false;
  return true;
}

/**
 * Pure, state-safe hand-back card built when control passes from Corvan back to the young protagonist.
 * Draws 2–3 capability-layer contrasts from mortal techniques/knowledge, company/attributes, and lent/unborrowed gifts
 * without mutating state or deciding Corvan's fate.
 */
export function handBackFor(plan: ChapterPlan, state: CampaignState): HandBackView | undefined {
  if (state.control !== 'boy' || reachedTerminal(plan, state)) return undefined;
  const veteranPhaseIdx = plan.phases.findIndex((p) => p.control === 'veteran');
  if (veteranPhaseIdx < 0) return undefined;
  const currentPhaseIdx = plan.phases.findIndex((p) => p.id === state.phase);
  const passedVeteran =
    plan.phases.some((p) => p.control === 'veteran' && state.checkpoints.includes(`phase:${p.id}`)) ||
    currentPhaseIdx > veteranPhaseIdx;
  if (!passedVeteran) return undefined;

  const who = actorName(state, 'boy');
  const locId = controlledLocation(state);
  const where = plan.locations.find((l) => l.id === locId)?.name ?? locId;
  const carrying = (state.inventory.boy ?? []).map((id) => plan.items.find((i) => i.id === id)?.name ?? id);
  const company = companyHere(plan, state);
  const promises = state.promises
    .filter((p) => p.status === 'made')
    .map((p) => ({ summary: p.summary, to: state.characters[p.to]?.name ?? p.to }));

  const capabilities: HandBackCapability[] = [];

  // Layer 1: Learned mortal craft / rules vs Corvan's heavy soldiering.
  const mortalSkills = state.abilities
    .filter((a) => a.who === 'boy' && a.source === 'mortal' && a.revocable !== true)
    .map((a) => abilityName(a.id));
  const knowsLanternRule = state.characters.boy?.knowledge.some((k) => k.fact === 'lantern-lesson' || k.fact === 'lamp-rule');
  if (mortalSkills.length > 0) {
    capabilities.push({
      layer: 'Learned craft',
      text: `You do not carry Corvan's heavy sword-arm or gate rank, but your own permanent skills stay with you (${mortalSkills.join(', ')})—letting you work mechanisms, footing, and plain terms he could not.`,
    });
  } else if (knowsLanternRule) {
    capabilities.push({
      layer: 'Mortal craft',
      text: "You cannot match Corvan's heavy blade or lift a fallen beam alone, but you hold the lamp-mender's rule—support the weight before releasing the latch—and can reach tight spaces and mend what he had to force.",
    });
  } else {
    capabilities.push({
      layer: 'Mortal craft',
      text: "You do not have Corvan's heavy blade or soldier's reach to pry beams and hold a gate alone; you rely on quick hands, smaller spaces, and tools.",
    });
  }

  // Layer 4 / Protagonist strengths: Company & persuasion vs soldier's command.
  const standout = (['wits', 'heart', 'nimbleness', 'grit'] as const).filter((k) => state.protagonist.attributes[k] >= 3);
  if (company.length > 0) {
    const traitNote = standout.length ? ` Leaning on your ${formatHintList(standout)}, you` : ' You';
    capabilities.push({
      layer: 'Company & persuasion',
      text: `Corvan gave orders on the watch; with ${formatHintList(company)} beside you,${traitNote.toLowerCase()} work by asking, listening, and keeping word rather than commanding a guard.`,
    });
  } else if (standout.length > 0) {
    capabilities.push({
      layer: 'Strengths & limits',
      text: `Where Corvan answered danger with iron and command, your own footing leans on ${formatHintList(standout)}—finding ways around weight instead of meeting it head-on.`,
    });
  } else {
    capabilities.push({
      layer: 'Persuasion & footing',
      text: 'Where Corvan answered trouble with command and weight, you get further by asking, noticing details, and finding ways a grown soldier would overlook.',
    });
  }

  // Layers 2–3: Lent boons / bargains vs unborrowed mortal footing (strictly player-safe power names).
  const boyPatronAbilities = state.abilities.filter((a) => a.who === 'boy' && (a.source === 'host' || a.source === 'hollow'));
  const hostActive = state.factions.host.pact || state.factions.host.standing > 0 || state.factions.host.gifts.length > 0;
  const hollowActive = state.factions.hollow.pact || state.factions.hollow.standing > 0 || state.factions.hollow.gifts.length > 0;
  if (boyPatronAbilities.length > 0) {
    const first = boyPatronAbilities[0]!;
    const src = first.source as 'host' | 'hollow';
    const names = boyPatronAbilities.map((a) => abilityName(a.id));
    capabilities.push({
      layer: `Lent from ${POWER_NAME[src]}`,
      text: `You carry ${formatHintList(names)} from ${POWER_NAME[src]}—an edge Corvan never kept, though lent gifts can be spent or withdrawn and carry their own price.`,
    });
  } else if (hostActive || hollowActive) {
    const noticed: string[] = [];
    if (hostActive) noticed.push(POWER_NAME.host);
    if (hollowActive) noticed.push(POWER_NAME.hollow);
    capabilities.push({
      layer: 'Standing with the powers',
      text: `${capFirst(formatHintList(noticed))} have taken notice of your choices—an avenue open to you that Corvan did not lean on, though every favour keeps an account.`,
    });
  } else {
    capabilities.push({
      layer: 'Unborrowed footing',
      text: `You carry no lent gift from ${POWER_NAME.host} or ${POWER_NAME.hollow}—every way forward rests on your own mortal craft, gear, and the people beside you.`,
    });
  }

  return {
    heading: `You are ${who} again.`,
    who,
    where,
    carrying,
    company,
    promises,
    capabilities: capabilities.filter((c) => safePlayerLine(c.text, state)),
  };
}

function tradeLinkPhrase(tradeLink: string): string {
  switch (tradeLink) {
    case 'carts-open':
      return 'carts can cross the road';
    case 'foot-only':
      return 'only foot travellers can pass';
    case 'disrupted':
      return 'road traffic is disrupted';
    default:
      return tradeLink;
  }
}

/**
 * Pure, non-judgemental chapter-end summary built strictly from what the player has already been shown.
 * Omits scores, tallies, and moral verdicts, and keeps Corvan's fate open (D-05).
 */
export function chapterEndFor(
  plan: ChapterPlan,
  state: CampaignState,
  events: readonly GameEvent[] = [],
): ChapterEndView | undefined {
  const terminal = reachedTerminal(plan, state);
  if (!terminal || (plan.closing && !terminal.continues)) return undefined;

  // Scope events/deeds/promises to this chapter when the full event stream is available.
  let chapterStartIdx = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.kind === 'chapter' && e.summary.startsWith('Chapter begins:')) {
      chapterStartIdx = i;
      break;
    }
  }
  const chapterEvents = chapterStartIdx >= 0 ? events.slice(chapterStartIdx + 1) : events;
  const chapterStartTurn = chapterStartIdx >= 0 ? (events[chapterStartIdx]?.turn ?? 0) : state.history.length === 0 ? 0 : -1;

  const changed: string[] = [];
  const seen = new Set<string>();
  const addChanged = (raw: string | undefined) => {
    if (!raw || changed.length >= 5) return;
    const line = cleanSentence(raw, state.protagonist.sex);
    const key = line.toLowerCase();
    if (!line || seen.has(key) || !safePlayerLine(line, state)) return;
    seen.add(key);
    changed.push(line);
  };

  // 1. Plain-language deeds from this chapter (no kind/verdict label like "Mercy:" or "Cruelty:").
  const chapterDeeds =
    chapterStartTurn >= 0
      ? state.deeds.filter((d) => d.turn >= chapterStartTurn)
      : state.deeds.slice(-3);
  for (const d of chapterDeeds) addChanged(d.summary);

  // 2. Settled promises (kept, broken, or released) in this chapter.
  const chapterPromises =
    chapterStartTurn >= 0
      ? state.promises.filter((p) => p.status !== 'made' && p.turn >= chapterStartTurn)
      : state.promises.filter((p) => p.status !== 'made').slice(-2);
  for (const p of chapterPromises) {
    const to = state.characters[p.to]?.name ?? p.to;
    const lead =
      p.status === 'kept'
        ? `Kept your word to ${to}`
        : p.status === 'broken'
          ? `Did not keep the promise to ${to}`
          : `Set down the promise to ${to}`;
    addChanged(`${lead}: ${p.summary}`);
  }

  // 3. Observable settlement outcomes (standing, built/closed facilities, road status).
  for (const s of Object.values(state.settlements ?? {})) {
    const facilities = Object.values(s.facilities)
      .filter((f) => f.status === 'established' || f.status === 'closed' || f.status === 'damaged')
      .map((f) => `${f.name} is ${f.status}`);
    const parts = [
      `${s.name} stands ${s.localStanding}`,
      ...facilities,
      tradeLinkPhrase(s.tradeLink),
    ];
    addChanged(`${parts[0]}: ${parts.slice(1).join(', ')}`);
  }

  // 4. Permanent mortal skills learned in this chapter.
  const learnedThisChapter = state.abilities.filter(
    (a) =>
      a.source === 'mortal' &&
      a.revocable !== true &&
      a.learnedFrom &&
      (chapterStartTurn < 0 || (a.acquiredTurn ?? state.turn) >= chapterStartTurn),
  );
  for (const a of learnedThisChapter) {
    const mentor = a.learnedFrom ? (state.characters[a.learnedFrom]?.name ?? a.learnedFrom) : undefined;
    addChanged(mentor ? `Learned ${abilityName(a.id)} from ${mentor}` : `Learned ${abilityName(a.id)}`);
  }

  // 5. Public pivotal notes, faction shifts, and clock expiries from this chapter's shown events.
  for (const e of chapterEvents) {
    if (!e.public || e.reserved || !e.pivotal) continue;
    if (e.kind === 'note' || e.kind === 'faction' || e.kind === 'clock') {
      addChanged(e.summary);
    }
  }

  // Still open: open promises, chapter's onward lead, and Corvan's open fate when relevant.
  const stillOpen: string[] = [];
  const openSeen = new Set<string>([cleanSentence(terminal.summary, state.protagonist.sex).toLowerCase(), ...seen]);
  const addOpen = (raw: string | undefined) => {
    if (!raw || stillOpen.length >= 3) return;
    const line = cleanSentence(raw, state.protagonist.sex);
    const key = line.toLowerCase();
    if (!line || openSeen.has(key) || !safePlayerLine(line, state)) return;
    openSeen.add(key);
    stillOpen.push(line);
  };

  for (const p of state.promises) {
    if (p.status !== 'made') continue;
    const to = state.characters[p.to]?.name ?? p.to;
    addOpen(`${p.summary.replace(/[.!?]+$/, '')} (promised to ${to})`);
  }
  if (plan.opportunity) addOpen(plan.opportunity);
  if (
    state.characters.veteran?.status === 'separated' ||
    state.threads?.['corvan-fate']?.status === 'open'
  ) {
    addOpen("Corvan's fate remains unknown.");
  }

  return {
    heading: cleanSentence(terminal.summary, state.protagonist.sex) || 'This chapter is complete.',
    chapterTitle: plan.title,
    changed,
    stillOpen,
    stoppingNote: 'Everything is saved. This is a good place to stop.',
  };
}

/** Authored prologue and Act I collective character IDs (prologue.json is frozen by SHA-256). */
const AUTHORED_GROUP_IDS = new Set(['lower-ward', 'hearth-row', 'crew']);

const COLLECTIVE_GROUP_NOUN = /\b(?:famil(?:y|ies)|households?|neighbours|neighbors|villagers|folk|crew|band|elders|hands|burners|cutters|drovers|travellers|travelers|siblings|children|fellows|herders|swineherds|carters|shielings|mothers|mourners|townsfolk|team|crowd|committee|queue|stragglers|people|men|women|lanes|guards|kin|camp|party)\b/i;

const SINGLE_TITLE_FALLBACK = /\b(?:master|keeper|reeve|warden|clerk|elder|miller|baker|smith|drover|ferryman|ferryhand|carrier|guard|captain|judge|steward|forester|porter|surveyor|lookout|apprentice|chronicler|widow|boatwoman|boatman|pedlar|headman|headwoman|herder|fisher|crofter|minder|carter|lad|child|helper|newcomer|borrower|claimant|landowner|salvager|remembrancer|raider|runner|seller|writer|guest|host|mother|father|niece|son|daughter|boy|girl|man|woman|wisp|flame|presence|copse|pool|spark)\b/i;

/**
 * Whether a character entry represents a household, crew, or collective group rather than a single individual.
 * Uses authored group IDs and compiled `pronounKey` ('they' vs singular) first, with a deterministic fallback
 * for legacy/earlier-level saves that handles paired names ("Ansel and Maudie Thorne") and possessive collectives
 * ("the lock-keeper's family") without misclassifying singular titled roles ("the bank-master", "the widow")
 * or capitalized surnames ("Mary Fellows").
 */
export function isGroupCharacter(
  plan: ChapterPlan,
  ch: { id: string; name: string },
): boolean {
  if (AUTHORED_GROUP_IDS.has(ch.id)) return true;
  const def = plan.characters.find((d) => d.id === ch.id);
  if (def?.pronounKey !== undefined) return def.pronounKey === 'they';
  const trimmed = ch.name.trim();
  if (!ch.id.includes(':') || !trimmed) return false;
  if (/^[A-Z][^,]*\s+and\s+[A-Z]/.test(trimmed)) return true;
  if (!/^[A-Z]/.test(trimmed) || /^The\b/.test(trimmed)) {
    if (COLLECTIVE_GROUP_NOUN.test(trimmed)) return true;
    return !SINGLE_TITLE_FALLBACK.test(trimmed);
  }
  return false;
}

export function buildPlayerView(plan: ChapterPlan, state: CampaignState, events: readonly GameEvent[] = []): PlayerView {
  const locId = controlledLocation(state);
  const loc = plan.locations.find((l) => l.id === locId);
  const phase = plan.phases.find((p) => p.id === state.phase);
  const terminal = reachedTerminal(plan, state);
  const itemDef = (id: string) => plan.items.find((i) => i.id === id);

  const actors: Actor[] = ['boy', 'veteran'];
  const inventory = actors
    .filter((a) => (state.inventory[a] ?? []).length > 0)
    .map((a) => ({
      who: actorName(state, a),
      items: (state.inventory[a] ?? []).map((id) => ({
        id,
        name: itemDef(id)?.name ?? id,
        description: itemDef(id)?.description ?? '',
      })),
    }));

  const people = Object.values(state.characters)
    .filter((c) => shownPerson(plan, state, c.id))
    .map((c) => ({
      id: c.id,
      name: c.name,
      status: standingWord(plan, state, c.id, c.status),
      kind: (isGroupCharacter(plan, c) ? 'group' : 'person') as 'person' | 'group',
    }));

  const factions = (['host', 'hollow'] as const)
    .filter((id) => {
      const f = state.factions[id];
      return f.attention > 0 || f.pact || f.hostile || f.standing !== 0;
    })
    .map((id) => {
      const f = state.factions[id];
      const notice = f.attention >= 4 ? 'watching closely' : f.attention >= 2 ? 'interested' : f.attention >= 1 ? 'took notice' : 'indifferent';
      const other = state.factions[id === 'host' ? 'hollow' : 'host'];
      return { id, name: POWER_NAME[id].replace(/^./, (c) => c.toUpperCase()), standing: f.standing, notice, pact: f.pact, hostile: f.hostile, ...(f.hostile && other.pact ? { hostileBecause: 'pact' as const } : {}), adviser: Boolean(state.flags[`adviser:${id}`]) };
    });

  // A thing both of them saw is one note, under the first to learn it: Aren's own line, then Corvan's.
  // Secret unrevealed knowledge never leaks into the public PlayerView (L4-1).
  const told = new Set<string>();
  const notes = actors
    .flatMap((a) =>
      (state.characters[a]?.knowledge ?? [])
        .filter((k) => !(k.secret && !k.revealed))
        .map((k) => ({
          who: actorName(state, a),
          kind: k.kind,
          summary: k.summary,
          ...(k.certainty ? { certainty: k.certainty } : {}),
        })),
    )
    .filter((n) => (told.has(n.summary) ? false : Boolean(told.add(n.summary))));

  const places = state.settlements && Object.keys(state.settlements).length > 0
    ? Object.values(state.settlements).map((s) => ({
        id: s.id,
        name: s.name,
        localStanding: s.localStanding,
        tradeLink: s.tradeLink,
        ...(s.menuTag ? { menuTag: s.menuTag } : {}),
        facilities: Object.values(s.facilities).map((f) => ({ id: f.id, name: f.name, status: f.status, ...(f.note ? { note: f.note } : {}) })),
        notices: s.notices.map((n) => ({ id: n.id, ...(n.author ? { author: n.author } : {}), text: n.text })),
      }))
    : undefined;

  const offscreen = Object.values(state.characters)
    .filter((c) => c.id !== 'boy' && c.id !== 'veteran' && shownPerson(plan, state, c.id))
    .flatMap((c) =>
      c.knowledge
        .filter((k) => (k.kind === 'witnessed' || Boolean(k.secret && k.revealed)) && (!k.secret || k.revealed) && OFFSCREEN_FACT.test(k.fact))
        .map((k) => ({ who: c.name, summary: k.summary, turn: k.turn, fact: k.fact })),
    )
    .sort((a, b) => b.turn - a.turn || a.fact.localeCompare(b.fact))
    .slice(0, 8)
    .map(({ who, summary }) => ({ who, summary }));

  const impressionWord = (n: number) => (n >= 2 ? 'trusted' : n >= 1 ? 'steady' : n <= -2 ? 'strained' : n <= -1 ? 'wary' : 'unsettled');
  const reputation = state.reputation && Object.keys(state.reputation).length > 0
    ? Object.entries(state.reputation).map(([region, r]) => ({ region, impression: impressionWord(r.standing), tags: [...r.tags] }))
    : undefined;

  const timeline = state.timeline
    ? { act: timelineOf(state).act, age: derivedAge(state), ageStage: ageStageOf(derivedAge(state)), season: timelineOf(state).season }
    : undefined;

  const stagedHints = terminal ? [] : stagedHintsFor(plan, state);
  const stagedHint = stagedHints[0];
  const hypotheses = state.hypotheses?.length
    ? state.hypotheses.map((h) => ({ id: h.id, text: h.text, status: h.status }))
    : undefined;
  const hasChronicleSignal = Boolean(
    state.timeline ||
    state.finaleSeal ||
    state.history.length > 0 ||
    events.some((e) => e.public && !e.reserved && Boolean(playerSafeCause(e.because))) ||
    state.deeds.some((d) => Boolean(playerSafeCause(d.because))) ||
    state.promises.some((p) => Boolean(playerSafeCause(p.because))),
  );
  const lifeChronicle = hasChronicleSignal ? chronicleOf(state, events, state.history) : undefined;
  const finale = state.finaleSeal
    ? {
        endingId: state.finaleSeal.endingId,
        ...(endingTitleFor(state.finaleSeal.endingId) ? { title: endingTitleFor(state.finaleSeal.endingId) } : {}),
        source: state.finaleSeal.source,
        scale: state.finaleSeal.scale,
        lanternHome: state.finaleSeal.lanternHome,
        mannerSummary: state.finaleSeal.mannerSummary,
        innerPotentialPayoff: state.finaleSeal.innerPotentialPayoff,
        namedBonds: [...state.finaleSeal.namedBonds],
        sealedTurn: state.finaleSeal.sealedTurn,
      }
    : undefined;
  const epilogue = state.epilogue?.active
    ? {
        homeLocationId: state.epilogue.homeLocationId,
        seasonsElapsed: state.epilogue.seasonsElapsed,
        completedProjects: [...state.epilogue.completedProjects],
      }
    : undefined;
  const roadEpilogue = plan.closing && terminal && !terminal.continues ? roadEpilogueViewFor(state) : undefined;
  const handBack = handBackFor(plan, state);
  const chapterEnd = roadEpilogue ? undefined : chapterEndFor(plan, state, events);

  return {
    chapter: { id: plan.id, title: plan.title, kind: plan.kind, opportunity: plan.opportunity },
    phase: { id: state.phase, title: phase?.title ?? '' },
    control: { id: state.control, name: actorName(state, state.control) },
    location: { id: locId, name: loc?.name ?? locId, description: loc ? currentDescription(loc.descriptions, state, plan) : '' },
    suggestions: suggestions(plan, state),
    objective: terminal ? undefined : objectiveFor(plan, state),
    hint: hintFor(plan, state),
    ...(stagedHint ? { stagedHint } : {}),
    ...(stagedHints.length ? { stagedHints } : {}),
    clock:
      phase?.clock && !state.flags[`clock:${phase.clock.id}:fired`] && !terminal
        ? { label: phase.clock.label ?? 'Time', remaining: state.clocks[phase.clock.id] ?? phase.clock.start, start: phase.clock.start }
        : undefined,
    inventory,
    abilities: state.abilities.map((a) => ({
      who: actorName(state, a.who),
      name: abilityName(a.id),
      source: a.source,
      ...(a.kind ? { kind: a.kind } : {}),
      ...(a.revocable !== undefined ? { revocable: a.revocable } : {}),
      ...(a.rank !== undefined ? { rank: a.rank } : {}),
      ...(a.learnedFrom ? { learnedFrom: state.characters[a.learnedFrom]?.name ?? a.learnedFrom } : {}),
      ...(a.usesRemaining !== undefined ? { usesRemaining: a.usesRemaining } : {}),
    })),
    people,
    factions,
    deeds: state.deeds.map((d) => {
      const safeCause = playerSafeCause(d.because);
      return { kind: d.kind, summary: d.summary, who: actorName(state, d.actor), ...(safeCause ? { because: safeCause } : {}) };
    }),
    promises: state.promises.map((p) => {
      const safeCause = playerSafeCause(p.because);
      return { summary: p.summary, status: p.status, to: state.characters[p.to]?.name ?? p.to, ...(safeCause ? { because: safeCause } : {}) };
    }),
    notes,
    ...(hypotheses ? { hypotheses } : {}),
    ...(places ? { places } : {}),
    ...(offscreen.length ? { offscreen } : {}),
    ...(reputation ? { reputation } : {}),
    ...(state.worldTime ? { worldTime: state.worldTime } : {}),
    ...(timeline ? { timeline } : {}),
    ...(lifeChronicle?.acts.length ? { chronicle: lifeChronicle.acts } : {}),
    ...(finale ? { finale } : {}),
    ...(epilogue ? { epilogue } : {}),
    ...(roadEpilogue ? { roadEpilogue } : {}),
    ...(handBack ? { handBack } : {}),
    ...(chapterEnd ? { chapterEnd } : {}),
    ended: terminal ? { summary: terminal.summary, continues: terminal.continues } : undefined,
  };
}

const RECAP_LINES = 3;

/**
 * A reminder for a player coming back. It is built by the rules from what the player view already holds, so it can
 * say nothing the player has not been shown, and it keeps what was seen apart from what was told.
 */
export function recapFor(plan: ChapterPlan, state: CampaignState): Recap {
  const v = buildPlayerView(plan, state);
  const company = companyHere(plan, state);
  const newest = (kind: string) => v.notes.filter((n) => n.kind === kind).slice(-RECAP_LINES).reverse().map((n) => n.summary);
  const suspected = (v.hypotheses ?? [])
    .filter((h) => h.status === 'open')
    .slice(-RECAP_LINES)
    .reverse()
    .map((h) => h.text);
  return {
    place: v.location.name,
    with: company,
    objective: v.objective,
    promises: v.promises.filter((p) => p.status === 'made').map((p) => ({ summary: p.summary, to: p.to })),
    saw: newest('witnessed'),
    told: newest('hearsay'),
    ...(suspected.length ? { suspected } : {}),
  };
}

/** True when a condition holds; exported for author tooling and tests. */
export const holds = evaluate;
