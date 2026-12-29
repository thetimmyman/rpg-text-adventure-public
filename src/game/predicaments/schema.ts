/**
 * Moral predicaments: the contracts.
 *
 * A predicament concept is a curated, reviewed catalog entry (content/predicaments).
 * Each generated level after the tutorial carries one central predicament, chosen
 * from the catalog, never invented at run time. The concept fixes the structure
 * (who is affected, what can be learned, the approaches and their consequences);
 * a realization (the model's, or the concept's own fixture) only names the place
 * and the people and describes them.
 *
 * Pure: no database, model or React imports.
 */
import { z } from 'zod';
import { AffordanceDef, Condition, FeatureDef, ItemDef } from '../schema';

const Id = z.string().min(1).max(60).regex(/^[a-z0-9][a-z0-9-]*$/, 'ids are lowercase kebab');
const RoleId = z.string().min(1).max(30).regex(/^[a-z][a-z0-9-]*$/);

// ---------------------------------------------------------------------------
// Vocabularies. The structural signature is built from these, never from names
// or scenery, so two concepts that differ only in dressing collide.
// ---------------------------------------------------------------------------
export const Region = z.enum(['river', 'farmland', 'wood', 'marsh', 'highland', 'town']);
export type Region = z.infer<typeof Region>;
export const StoryPhase = z.enum(['early', 'middle', 'late']);
export type StoryPhase = z.infer<typeof StoryPhase>;

/** Learning goals, in CASEL-style vocabulary. Design language only, never a measure of the child. */
export const LearningFocus = z.enum(['perspective-taking', 'empathy', 'self-management', 'thoughtful-decisions', 'responsibility', 'repair']);
export type LearningFocus = z.infer<typeof LearningFocus>;

/** The core pull of the dilemma. */
export const Tension = z.enum([
  'force-vs-consent',
  'fame-vs-confidence',
  'present-need-vs-future-need',
  'rules-vs-the-unheard',
  'shared-plan-vs-shared-risk',
  'immediate-safety-vs-lasting-harm',
  'trust-vs-past-failure',
  'appearance-vs-evidence',
  'strength-vs-fair-share',
  'comfort-vs-respect',
  'winning-vs-fair-play',
  'more-vs-enough',
  'protection-vs-freedom',
  // The tutorial's own motifs (also usable by concepts).
  'honesty-vs-blame',
  'help-vs-its-price',
  'one-vs-many',
  'promise-vs-convenience',
  'approval-vs-safety',
  // Smaller, side-path pulls (secondary concepts).
  'pride-vs-yielding',
  'spite-vs-sharing',
  'quarrel-vs-unity',
  // Heavier pulls from the sources beyond Aesop (2026-11-23).
  'mercy-vs-debt-to-the-dead',
  'own-cost-vs-a-willing-substitute',
  'vow-vs-bad-faith',
  'letter-vs-spirit',
  'mercy-received-then-withheld',
  'advantage-vs-candour',
  'gratitude-vs-greed',
]);
/** The shape of the choice the player faces. */
export const DecisionShape = z.enum([
  'compel-deceive-or-negotiate',
  'disclose-or-protect',
  'share-keep-or-repair',
  'vouch-at-a-cost-or-stand-aside',
  'volunteer-assign-or-redesign',
  'take-now-or-preserve',
  'believe-dismiss-or-verify',
  'judge-by-look-or-test',
  'divide-take-or-arbitrate',
  'criticise-flatter-or-understand',
  'sabotage-ignore-or-help',
  'grab-or-hold',
  'invite-a-ruler-or-govern-together',
  'admit-blame-or-explain',
  'accept-or-refuse-a-costly-gift',
  'choose-whom-to-save',
  'defend-or-join-the-accusers',
  'keep-or-break-a-promise',
  'accept-or-decline-a-dare',
  'stand-firm-or-give-way',
  'withhold-or-release',
  'quarrel-or-combine',
  // From the sources beyond Aesop (2026-11-23).
  'spare-punish-or-settle',
  'enforce-renegotiate-or-witness',
]);
/** What investigation uncovers. */
export const RevealShape = z.enum([
  'hidden-cause-of-hostility',
  'hidden-danger-of-exposure',
  'hidden-repair-option',
  'testimony-holds-the-key',
  'omitted-risk-bearer',
  'forecast-improves-with-observation',
  'false-alarms-have-a-reason',
  'disguise-under-the-uniform',
  'hidden-contribution-of-the-weak',
  'home-has-hidden-strengths',
  'rival-has-a-reason',
  'reflection-is-an-illusion',
  'patron-has-its-own-aims',
  'mistake-comes-to-light',
  'the-price-is-named',
  'accused-is-innocent',
  'promises-are-recorded',
  'the-dare-is-riskier-than-it-looks',
  'rigid-thing-has-a-weakness',
  'withheld-thing-is-unused',
  'strength-in-combination',
]);
/** How the consequences run. */
export const ConsequenceShape = z.enum([
  'negotiated-limited-access',
  'protected-helper-or-endangered-helper',
  'scarcity-reduced-not-removed',
  'returned-kindness-later',
  'risk-shared-or-shifted',
  'harm-deferred-to-the-future',
  'trust-slowly-rebuilt',
  'deceiver-unmasked-by-deeds',
  'fair-share-remembered',
  'friendship-across-difference',
  'race-honour-remembered',
  'loss-from-grasping',
  'patronage-with-strings',
  'honesty-remembered',
  'debt-to-a-power',
  'choice-cannot-be-undone',
  'promise-kept-or-broken',
  'standing-among-friends',
  'storm-weathered-or-not',
  'access-shared-or-denied',
  'unity-lasts-or-frays',
]);
export const Mechanism = z.enum([
  'investigate', 'negotiate', 'ask-for-help', 'set-a-boundary', 'refuse', 'withdraw', 'repair',
  'observe', 'test', 'vouch', 'share', 'craft', 'keep-a-confidence', 'apologise', 'redesign',
]);
export const PartyKind = z.enum([
  'aren', 'companions', 'travellers', 'locals', 'outsider', 'official', 'spirit', 'living-place',
  'helper', 'chronicler', 'the-powers', 'rival', 'host', 'future-people', 'children',
]);
export const Imbalance = z.enum([
  'none', 'aren-holds-power', 'institution-over-individual', 'crowd-over-one', 'strong-over-weak',
  'powers-over-mortals', 'knowledge-gap', 'adult-over-child',
]);

/** Primary cost axis carried by the dilemma (Lane 6 L6-2 novelty weighting). */
export const CostShape = z.enum(['material', 'reputation', 'trust', 'autonomy', 'time', 'safety', 'compromise']);
export type CostShape = z.infer<typeof CostShape>;

/** Scene categories; only 'dilemma' touches predicament_ledger (Decision D-11). */
export const SceneKind = z.enum(['dilemma', 'interlude', 'quiet', 'community', 'finale', 'epilogue-visit']);
export type SceneKind = z.infer<typeof SceneKind>;

export function usesPredicamentLedger(kind: SceneKind): boolean {
  return kind === 'dilemma';
}

/** The fields a structural signature is computed from. */
export const Structure = z.object({
  tension: Tension,
  decision: DecisionShape,
  reveal: RevealShape,
  consequence: ConsequenceShape,
  imbalance: Imbalance,
  costShape: CostShape.optional(),
  mechanisms: z.array(Mechanism).min(3),
  parties: z.array(PartyKind).min(2),
}).strict();
export type Structure = z.infer<typeof Structure>;

/** Which way a response leans. A path is a way to play, not a moral grade. */
export const ApproachPath = z.enum(['above', 'below', 'own', 'decline']);
export type ApproachPath = z.infer<typeof ApproachPath>;

export const Approach = z.object({
  id: Id,
  path: ApproachPath,
  /** What the player does, in a line, for reviewers and the developer preview. */
  summary: z.string().min(10),
  /** The affordance ids (blueprint-local) that carry this approach. */
  actions: z.array(z.string().min(1)).min(1),
  /** What it needs: clues found, effort, a resource given up. Empty for a shortcut the powers offer. */
  needs: z.array(z.string().min(3)).default([]),
  /** Who carries the cost. */
  cost: z.string().min(3),
  /** Plain, pronoun-free, second-person-safe cost clause for the campaign ending (power offers). */
  endingCost: z.string().min(10).optional(),
}).strict();
export type Approach = z.infer<typeof Approach>;

// ---------------------------------------------------------------------------
// The blueprint: plan fragments with placeholders. Every id is blueprint-local
// and is prefixed with the concept id when compiled ("ferry-tribunal:sponsor").
// Placeholders in player-visible strings: [[site]], [[<role>]] (the role's
// name), [[<Role>]] (capitalised), [[onward]] (where the level goes next).
// ---------------------------------------------------------------------------
export const BlueprintRole = z.object({
  id: RoleId,
  kind: PartyKind,
  /** How narration may refer to the role besides its name. */
  aliases: z.array(z.string()).default([]),
  /** The role's own pronoun, fixed by the catalog: realizations must use it. */
  pronoun: z.enum(['he', 'she', 'it', 'they']),
  /** Default description; a realization may replace it. */
  description: z.string().min(10),
  /** The role's function in the story, for the realization prompt. */
  brief: z.string().min(10),
}).strict();
export type BlueprintRole = z.infer<typeof BlueprintRole>;

/** A follow-up in the next level: a callback to this encounter, never a new dilemma. */
export const Callback = z.object({
  id: Id,
  /** When the callback appears (conditions on this concept's flags, written with the local prefix "pm:"). */
  when: Condition,
  /** Plain account of the link, recorded in the ledger as a consequence reference. */
  summary: z.string().min(10),
  affordance: z.unknown(),
}).strict();
export type Callback = z.infer<typeof Callback>;

export const Blueprint = z.object({
  site: z.object({ aliases: z.array(z.string()).min(1) }).strict(),
  roles: z.array(BlueprintRole).min(1),
  /** Plan-shaped fragments, checked after compilation by the ordinary plan schema and validator. */
  features: z.array(z.unknown()).min(1),
  items: z.array(z.unknown()).default([]),
  /** Effects applied when the level begins (an item Aren is handed on the road, say). */
  setup: z.array(z.unknown()).default([]),
  affordances: z.array(z.unknown()).min(4),
  /** Blueprint-local flag (without the "pm:<id>:" prefix) that any resolution, including declining, sets. */
  passageFlag: z.string().default('passage'),
  /** Blueprint-local flag set when the player has seen the consequences (the reflection waits on it). */
  resolvedFlag: z.string().default('resolved'),
  /** Next-level callbacks. */
  callbacks: z.array(Callback).default([]),
}).strict();
export type Blueprint = z.infer<typeof Blueprint>;

export const Reflection = z.object({
  /** The in-world question, asked once, after the consequences show. Silence is always allowed. */
  question: z.string().min(10),
  /** Who asks it when present, in order; with nobody present it is Aren's own thought. */
  askers: z.array(z.enum(['wren', 'liss', 'hobb', 'waykeeper'])).default(['wren', 'liss']),
  /**
   * A question for an outcome, where the choice just made changes what the question means: the outcome value the concept
   * sets (`pm:outcome`) to the question asked after it. Any outcome not listed is asked `question`.
   */
  byOutcome: z.record(z.string().min(1), z.string().min(10)).optional(),
}).strict();

export const Eligibility = z.object({
  regions: z.array(Region).min(1),
  phases: z.array(StoryPhase).min(1),
  /** Committed world state the concept needs at selection time (a plan condition). Coverage treats it as false. */
  requires: Condition.optional(),
  /** Canon characters the concept needs present (status present, safe or wounded). */
  characters: z.array(z.string()).default([]),
  /** Abilities Aren must hold. */
  abilities: z.array(z.string()).default([]),
}).strict();

export const Realization = z.object({
  site: z.object({ name: z.string().min(3).max(60), description: z.string().min(40).max(700) }).strict(),
  roles: z.record(z.string(), z.object({ name: z.string().min(2).max(50), description: z.string().min(20).max(400) }).strict()),
  /** A short paragraph on arriving at the site: the situation as Aren first meets it. */
  arrival: z.string().min(60).max(900),
}).strict();
export type Realization = z.infer<typeof Realization>;

/** What kind of story a source is. Shared by a concept's `source` and the source atlas. */
export const SourceKind = z.enum(['fable', 'folktale', 'fairy-tale', 'myth', 'legend', 'parable', 'wisdom-tale', 'epic', 'novel', 'short-story', 'play', 'poem', 'philosophy', 'device']);
export type SourceKind = z.infer<typeof SourceKind>;

/** What a source may feed in the game. */
export const SourceUse = z.enum(['predicament', 'arc-device', 'character-arc', 'ending-echo', 'lore']);
export type SourceUse = z.infer<typeof SourceUse>;

/**
 * One reviewed source in content/predicaments/sources.json. Concepts cite an entry with `source.atlas`.
 * Exactly one of `existingGroup` (a group already in the catalog) and `proposedGroup` (a new one) is set.
 */
export const SourceEntry = z.object({
  id: Id,
  title: z.string().min(2),
  tradition: z.string().min(2),
  kind: SourceKind,
  origin: z.string().min(2),
  /** Why the source is in the public domain (traditional, or first published before 1929). */
  publicDomain: z.string().min(2),
  reference: z.string().url().nullable(),
  summary: z.string().min(10),
  tension: z.string().min(10),
  complexity: z.number().int().min(1).max(3),
  uses: z.array(SourceUse).min(1),
  fitsGame: z.string().min(5),
  existingGroup: z.string().min(1).nullable(),
  proposedGroup: Id.nullable(),
  intensity: z.number().int().min(1).max(3),
  learning: z.array(LearningFocus),
  sourceMarkers: z.array(z.string().min(3)),
  sensitivity: z.string().min(1).nullable(),
  status: z.enum(['candidate', 'used', 'set-aside']).default('candidate'),
  notes: z.string().optional(),
}).strict();
export type SourceEntry = z.infer<typeof SourceEntry>;

export const SourceAtlas = z.object({
  version: z.literal(1),
  sources: z.array(SourceEntry),
}).strict();
export type SourceAtlas = z.infer<typeof SourceAtlas>;

export const Concept = z.object({
  id: Id,
  version: z.number().int().min(1),
  kind: z.enum(['central', 'secondary']).default('central'),
  family: Id,
  group: Id,
  /**
   * `fable` is the source story's title (whatever its kind; the name predates other traditions). `tradition`, `kind`
   * and `atlas` (an id in content/predicaments/sources.json) are optional so older concepts stay valid.
   */
  source: z.object({
    fable: z.string().min(3),
    reference: z.string().url(),
    tradition: z.string().min(2).optional(),
    kind: SourceKind.optional(),
    atlas: z.string().min(1).optional(),
    /** Multi-tradition atlas identifier alias. */
    atlasId: z.string().min(1).optional(),
  }).strict(),
  aliases: z.array(Id).default([]),
  /** Words whose cluster would mark a retelling of the source fable rather than an original story. */
  sourceMarkers: z.array(z.string().min(3)).min(2),

  tension: z.string().min(20),
  shortcut: z.string().min(20),
  parties: z.array(z.string().min(3)).min(2),
  imbalance: z.string().min(10),
  information: z.string().min(20),
  premise: z.string().min(40),
  decisionStructure: z.string().min(20),
  revealStructure: z.string().min(20),
  solutions: z.array(z.string().min(10)).min(2),
  consequencePattern: z.string().min(20),
  structure: Structure,

  learning: z.array(LearningFocus).min(1).max(3),
  intensity: z.number().int().min(1).max(3),
  complexity: z.number().int().min(1).max(3),
  eligibility: Eligibility,

  approaches: z.array(Approach).min(3),
  repair: z.array(z.string().min(10)).min(1),
  reflection: Reflection,
  /** Concept ids that may never share a playthrough with this one, beyond the equivalence group. */
  nearDuplicates: z.array(Id).default([]),
  blueprint: Blueprint,
  /** The reviewed realization: the fallback when the model's fails, and the fixture in tests. */
  fixture: Realization,
  review: z.object({ by: z.string().min(2), on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), notes: z.string().default('') }).strict(),
}).strict();
export type Concept = z.infer<typeof Concept>;

/** The registry is the list of every id ever published. Ids are never removed or reused; retired ones keep resolving. */
export const Registry = z.object({
  catalogVersion: z.number().int().min(1),
  concepts: z.array(z.object({
    id: Id,
    status: z.enum(['published', 'retired']),
    family: Id,
    group: Id,
    version: z.number().int().min(1),
    file: z.string().regex(/^concepts\/[a-z0-9-]+\.json$/),
    aliases: z.array(Id).default([]),
  }).strict()),
}).strict();
export type Registry = z.infer<typeof Registry>;

/** Motifs the tutorial already taught. They enter every lantern playthrough's ledger as exposed. */
export const TutorialMotifs = z.object({
  tutorial: z.string(),
  motifs: z.array(z.object({
    id: Id,
    family: Id,
    group: Id,
    summary: z.string().min(10),
    structure: Structure,
    /** Only when this holds at the end of the tutorial (route-specific motifs). */
    when: Condition.optional(),
  }).strict()),
}).strict();
export type TutorialMotifs = z.infer<typeof TutorialMotifs>;

/** The campaign's level slots: which region and story phase each generated level is set in. */
export const CampaignShape = z.object({
  levels: z.array(z.object({ ordinal: z.number().int().min(1), region: Region, phase: StoryPhase, secondary: z.boolean().default(false) }).strict()).min(1),
  /** Unused, eligible concepts that must remain after the planned levels, for fallbacks. */
  reserve: z.number().int().min(0),
  /** The default number of generated levels after the tutorial (RPG_CAMPAIGN_LEVELS overrides it). */
  defaultLevels: z.number().int().min(1),
}).strict();
export type CampaignShape = z.infer<typeof CampaignShape>;

// ---------------------------------------------------------------------------
// The exposure ledger, as the pure planner sees it.
// ---------------------------------------------------------------------------
export const LedgerState = z.enum(['reserved', 'exposed', 'released']);
export type LedgerState = z.infer<typeof LedgerState>;
export const LedgerSource = z.enum(['play', 'tutorial-motif', 'migration', 'import']);

export const LedgerEntry = z.object({
  conceptId: z.string(),
  family: z.string(),
  group: z.string(),
  signature: z.string(),
  kind: z.enum(['central', 'secondary']),
  state: LedgerState,
  source: LedgerSource,
  levelOrdinal: z.number().int().nullable().default(null),
  chapterId: z.string().nullable().default(null),
  campaignId: z.string().nullable().default(null),
  catalogVersion: z.number().int().nullable().default(null),
  conceptVersion: z.number().int().nullable().default(null),
  /** Links to what this exposure caused later: callbacks, repairs, returning people. */
  consequences: z.array(z.object({ ref: z.string(), summary: z.string() }).strict()).default([]),
  note: z.string().nullable().default(null),
}).strict();
export type LedgerEntry = z.infer<typeof LedgerEntry>;

/** The encounter a level build carries: which concept, under which reservation, realized how. */
export const EncounterRecord = z.object({
  conceptId: z.string(),
  conceptVersion: z.number().int(),
  catalogVersion: z.number().int(),
  kind: z.enum(['central', 'secondary']),
  reservationId: z.string(),
  requestKey: z.string(),
  seed: z.number().int(),
  realizedBy: z.enum(['model', 'fixture']),
  attempts: z.number().int().min(0),
  rejected: z.array(z.object({ conceptId: z.string(), reason: z.string() }).strict()).default([]),
  realization: Realization,
}).strict();
export type EncounterRecord = z.infer<typeof EncounterRecord>;

export type FragmentParts = {
  features: FeatureDef[];
  items: ItemDef[];
  affordances: AffordanceDef[];
};
