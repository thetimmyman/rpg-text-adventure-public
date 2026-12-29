/**
 * Versioned game contracts. The game core owns these; the server, AI layer and
 * UI consume them. Nothing here imports React, database or provider code.
 *
 * Bump SCHEMA_VERSION when a stored shape breaks older saves and add a step to
 * src/game/migrate.ts. All Wave A additions across Lanes 1-8 are optional
 * additive fields so SCHEMA_VERSION = 2 Format 1-3 saves remain compatible.
 */
import { z } from 'zod';
import { AttrName, Protagonist, Sex } from './protagonist';

/** 4: recurring-cast plan state: optional need, resources, capabilities, nextAction and nextCommitment on CharacterState. Additive, so schema-1..3 saves upgrade with the fields absent. 3: state contract step 3 — world time, entity states, owners, encounters, agendas, committed world facts, and causal/witness event fields. All new fields are optional additive so schema-1 and schema-2 saves upgrade cleanly. */
export const SCHEMA_VERSION = 4 as const;

export const Actor = z.enum(['boy', 'veteran']);
export type Actor = z.infer<typeof Actor>;

export const FactionId = z.enum(['host', 'hollow']);
export type FactionId = z.infer<typeof FactionId>;

export const CharStatus = z.enum([
  'present', // with the party / at their post
  'safe',
  'wounded',
  'lost', // dead
  'missing', // fate unknown to everyone
  'separated', // alive as far as anyone knows, but apart
  'bound', // soul bound to the lantern-bearer's masters (the hollow power)
  'unknown',
]);
export type CharStatus = z.infer<typeof CharStatus>;

export const KnowledgeKind = z.enum(['witnessed', 'hearsay', 'private']);
export type KnowledgeKind = z.infer<typeof KnowledgeKind>;

/** How sure a character is of something they know (optional; absent means unstated). */
export const Certainty = z.enum(['sure', 'likely', 'rumour']);
export type Certainty = z.infer<typeof Certainty>;

/** Epistemic belief lifecycle on an NPC's knowledge record (D-14). */
export const BeliefState = z.enum(['holds', 'confirmed', 'refuted']);
export type BeliefState = z.infer<typeof BeliefState>;

/**
 * Moral deeds are recorded, never netted against one another. A "choice" is the neutral record a road level makes of the
 * way Aren took through a predicament (no verdict); it is not a moral deed and the story's facts leave it out.
 */
export const DeedKind = z.enum(['mercy', 'cruelty', 'courage', 'honesty', 'deceit', 'choice']);
export type DeedKind = z.infer<typeof DeedKind>;

export const AbilitySource = z.enum(['host', 'hollow', 'mortal']);
export type AbilitySource = z.infer<typeof AbilitySource>;

/** Five-layer capability taxonomy (D-07): permanent mortal techniques vs revocable boons and conditional covenants. */
export const AbilityKind = z.enum(['technique', 'boon', 'covenant']);
export type AbilityKind = z.infer<typeof AbilityKind>;

/** Discrete entity properties shared across exploration, puzzles, and combat (D-13). */
export const EntityProperty = z.enum(['movable', 'anchored', 'fragile', 'load-bearing', 'reflective', 'audible', 'owned']);
export type EntityProperty = z.infer<typeof EntityProperty>;

/** Coarse deterministic world-clock period; never wall-clock driven (D-08). */
export const WorldPeriod = z.enum(['dawn', 'day', 'evening', 'night']);
export type WorldPeriod = z.infer<typeof WorldPeriod>;

/**
 * Concealment of a plan, project, grievance or fact from every player-facing and narrator-facing path.
 * `hidden` conceals it for good; `secretFact` conceals it until that secret (a knowledge entry id) is revealed.
 */
export const concealment = { hidden: z.boolean().optional(), secretFact: z.string().optional() } as const;

export const Season = z.enum(['spring', 'summer', 'autumn', 'winter']);
export type Season = z.infer<typeof Season>;

export const WorldClock = z.object({
  day: z.number().int().min(1),
  period: WorldPeriod,
}).strict();
export type WorldClock = z.infer<typeof WorldClock>;

export const StagedHintStage = z.enum(['observation_cue', 'relevant_rule', 'suggested_experiment', 'explicit_help']);
export type StagedHintStage = z.infer<typeof StagedHintStage>;

export const EncounterInitiation = z.enum(['agreed_duel', 'assault']);
export type EncounterInitiation = z.infer<typeof EncounterInitiation>;

export const CombatOutcome = z.enum(['noncombat', 'win', 'yield', 'ceasefire', 'flee', 'lose']);
export type CombatOutcome = z.infer<typeof CombatOutcome>;

export const ResolutionKind = z.enum(['full', 'partial', 'changed_goal', 'retreat', 'failure']);
export type ResolutionKind = z.infer<typeof ResolutionKind>;

export const NpcStance = z.enum(['peaceful', 'guarded', 'duel-agreed', 'hostile', 'truce']);
export type NpcStance = z.infer<typeof NpcStance>;

export const ObligationStatus = z.enum(['open', 'fulfilled', 'waived', 'broken']);
export type ObligationStatus = z.infer<typeof ObligationStatus>;

export const FacilityStatus = z.enum(['planned', 'partial', 'established', 'damaged', 'closed']);
export type FacilityStatus = z.infer<typeof FacilityStatus>;

export const TradeLinkState = z.enum(['carts-open', 'foot-only', 'disrupted']);
export type TradeLinkState = z.infer<typeof TradeLinkState>;

export const LocalStanding = z.enum(['welcoming', 'steady', 'cautious', 'strained']);
export type LocalStanding = z.infer<typeof LocalStanding>;

export const MenuTag = z.enum(['hearty', 'plain', 'scarce']);
export type MenuTag = z.infer<typeof MenuTag>;

export const ProjectStatus = z.enum(['planned', 'active', 'complete', 'stalled', 'abandoned']);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

export const ThreadStatus = z.enum(['open', 'advancing', 'resolved', 'sealed']);
export type ThreadStatus = z.infer<typeof ThreadStatus>;

export const Verb = z.enum([
  'go', 'examine', 'take', 'use', 'talk', 'ask', 'tell', 'accept', 'refuse',
  'command', 'attack', 'defend', 'wait', 'give', 'promise', 'comfort', 'lead', 'ring',
  // Lane 1 shared encounter verbs (D-13)
  'anchor', 'redirect', 'repair', 'interrupt', 'protect', 'cooperate', 'withdraw',
  // Lane 4 validated social verbs (L4-2)
  'offer', 'help', 'challenge', 'negotiate', 'intimidate',
]);
export type Verb = z.infer<typeof Verb>;

/** released: the one owed let the promise go; it is neither kept nor broken. */
export const PromiseStatus = z.enum(['made', 'kept', 'broken', 'released']);
/**
 * Where a promise nothing in its own chapter reads is paid off: `carries` means a later
 * chapter takes it up; `dropped` means it is deliberately left unpaid. Checked by the
 * promise-payoff lint (validate.ts).
 */
export const PromisePayoff = z.enum(['carries', 'dropped']);
const FlagValue = z.union([z.boolean(), z.number(), z.string()]);
const Id = z.string().min(1).max(80).regex(/^[a-z0-9][a-z0-9:_-]*$/, 'ids are lowercase kebab/colon');

// ---------------------------------------------------------------------------
// Conditions (a deliberately small vocabulary the validator can reason about)
// ---------------------------------------------------------------------------
export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { flag: string; eq?: string | number | boolean }
  | { has: { who: Actor; item: string } }
  | { hasProperty: { who: Actor; property: EntityProperty } }
  | { at: string }
  | { phase: string | string[] }
  | { knows: { who: string; fact: string; kind?: KnowledgeKind; certainty?: Certainty; beliefState?: BeliefState; corroborated?: boolean } }
  | { clock: { id: string; lte?: number; gte?: number } }
  | { status: { who: string; is: CharStatus | CharStatus[] } }
  | { faction: { id: FactionId; pact?: boolean; hostile?: boolean; standingGte?: number; attentionGte?: number; attentionLte?: number; revoked?: boolean; reconciled?: boolean } }
  /** A character's disposition toward Aren is within the bounds. False when the character is unknown. */
  | { disposition: { who: string; gte?: number; lte?: number } }
  | { ability: { who: Actor; id: string; kind?: AbilityKind; minRank?: number; hasUses?: boolean } }
  | { promise: { id: string; status: z.infer<typeof PromiseStatus> } }
  | { done: string }
  /** Aren's attribute is at least `gte` (character creation). */
  | { attr: { name: AttrName; gte: number } }
  | { protagonist: { sex: Sex } }
  // Wave A additive conditions across Lanes 1-6
  | { entityState: { id: string; key: string; eq?: string; exists?: boolean } }
  | { worldMark: string }
  | { encounter: { id: string; outcome?: CombatOutcome; initiation?: EncounterInitiation; resolutionKind?: ResolutionKind; engaged?: boolean; damageFlag?: string } }
  | { reputation: { region: string; gte?: number; lte?: number; tag?: string } }
  | { trust: { who: string; gte?: number; lte?: number } }
  | { respect: { who: string; gte?: number; lte?: number } }
  | { grievance: { who: string; id?: string; unsettled?: boolean; severity?: 'minor' | 'major' } }
  | { obligation: { id: string; status: ObligationStatus } }
  | { stance: { who: string; is: NpcStance | NpcStance[] } }
  | { period: WorldPeriod | WorldPeriod[] }
  | { project: { who: string; id: string; stageGte?: number } }
  | { settlement: { id: string; facility?: string; facilityStatus?: FacilityStatus; localStanding?: LocalStanding; tradeLink?: TradeLinkState } }
  | { communityProject: { id: string; stageGte?: number; status?: ProjectStatus } }
  | { act: { eq?: number; gte?: number; lte?: number } }
  | { thread: { id: string; status: ThreadStatus } }
  | { finaleSealed: boolean }
  | { fact: { id: string; eq?: string; exists?: boolean } }
  | { owner: { target: string; party: string } };

export const Condition: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(Condition) }).strict(),
    z.object({ any: z.array(Condition) }).strict(),
    z.object({ not: Condition }).strict(),
    z.object({ flag: z.string(), eq: FlagValue.optional() }).strict(),
    z.object({ has: z.object({ who: Actor, item: z.string() }).strict() }).strict(),
    z.object({ hasProperty: z.object({ who: Actor, property: EntityProperty }).strict() }).strict(),
    z.object({ at: z.string() }).strict(),
    z.object({ phase: z.union([z.string(), z.array(z.string())]) }).strict(),
    z.object({
      knows: z.object({
        who: z.string(),
        fact: z.string(),
        kind: KnowledgeKind.optional(),
        certainty: Certainty.optional(),
        beliefState: BeliefState.optional(),
        corroborated: z.boolean().optional(),
      }).strict(),
    }).strict(),
    z.object({ clock: z.object({ id: z.string(), lte: z.number().optional(), gte: z.number().optional() }).strict() }).strict(),
    z.object({ status: z.object({ who: z.string(), is: z.union([CharStatus, z.array(CharStatus)]) }).strict() }).strict(),
    z.object({
      faction: z.object({
        id: FactionId,
        pact: z.boolean().optional(),
        hostile: z.boolean().optional(),
        standingGte: z.number().optional(),
        attentionGte: z.number().optional(),
        attentionLte: z.number().optional(),
        revoked: z.boolean().optional(),
        reconciled: z.boolean().optional(),
      }).strict(),
    }).strict(),
    z.object({ disposition: z.object({ who: z.string(), gte: z.number().optional(), lte: z.number().optional() }).strict() }).strict(),
    z.object({
      ability: z.object({
        who: Actor,
        id: z.string(),
        kind: AbilityKind.optional(),
        minRank: z.number().int().min(1).optional(),
        hasUses: z.boolean().optional(),
      }).strict(),
    }).strict(),
    z.object({ promise: z.object({ id: z.string(), status: PromiseStatus }).strict() }).strict(),
    z.object({ done: z.string() }).strict(),
    z.object({ attr: z.object({ name: AttrName, gte: z.number().int().min(1).max(3) }).strict() }).strict(),
    z.object({ protagonist: z.object({ sex: Sex }).strict() }).strict(),
    z.object({ entityState: z.object({ id: z.string(), key: z.string(), eq: z.string().optional(), exists: z.boolean().optional() }).strict() }).strict(),
    z.object({ worldMark: z.string() }).strict(),
    z.object({
      encounter: z.object({
        id: z.string(),
        outcome: CombatOutcome.optional(),
        initiation: EncounterInitiation.optional(),
        resolutionKind: ResolutionKind.optional(),
        engaged: z.boolean().optional(),
        damageFlag: z.string().optional(),
      }).strict(),
    }).strict(),
    z.object({ reputation: z.object({ region: z.string(), gte: z.number().optional(), lte: z.number().optional(), tag: z.string().optional() }).strict() }).strict(),
    z.object({ trust: z.object({ who: z.string(), gte: z.number().optional(), lte: z.number().optional() }).strict() }).strict(),
    z.object({ respect: z.object({ who: z.string(), gte: z.number().optional(), lte: z.number().optional() }).strict() }).strict(),
    z.object({ grievance: z.object({ who: z.string(), id: z.string().optional(), unsettled: z.boolean().optional(), severity: z.enum(['minor', 'major']).optional() }).strict() }).strict(),
    z.object({ obligation: z.object({ id: z.string(), status: ObligationStatus }).strict() }).strict(),
    z.object({ stance: z.object({ who: z.string(), is: z.union([NpcStance, z.array(NpcStance)]) }).strict() }).strict(),
    z.object({ period: z.union([WorldPeriod, z.array(WorldPeriod)]) }).strict(),
    z.object({ project: z.object({ who: z.string(), id: z.string(), stageGte: z.number().int().optional() }).strict() }).strict(),
    z.object({
      settlement: z.object({
        id: z.string(),
        facility: z.string().optional(),
        facilityStatus: FacilityStatus.optional(),
        localStanding: LocalStanding.optional(),
        tradeLink: TradeLinkState.optional(),
      }).strict(),
    }).strict(),
    z.object({ communityProject: z.object({ id: z.string(), stageGte: z.number().int().optional(), status: ProjectStatus.optional() }).strict() }).strict(),
    z.object({ act: z.object({ eq: z.number().int().optional(), gte: z.number().int().optional(), lte: z.number().int().optional() }).strict() }).strict(),
    z.object({ thread: z.object({ id: z.string(), status: ThreadStatus }).strict() }).strict(),
    z.object({ finaleSealed: z.boolean() }).strict(),
    z.object({ fact: z.object({ id: z.string(), eq: z.string().optional(), exists: z.boolean().optional() }).strict() }).strict(),
    z.object({ owner: z.object({ target: z.string(), party: z.string() }).strict() }).strict(),
  ]),
);

/** One planned step of a stored offscreen NPC agenda executed by stepWorld. */
export const AgendaStep = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  location: z.string().optional(),
  requires: Condition.optional(),
  requiresOwner: z.object({ target: z.string(), party: z.string() }).strict().optional(),
  entityState: z.object({ id: z.string(), key: z.string(), value: z.string().nullable() }).strict().optional(),
  factId: z.string().optional(),
  factValue: z.string().optional(),
  summary: z.string().optional(),
  ...concealment,
}).strict();
export type AgendaStep = z.infer<typeof AgendaStep>;

/** Stored offscreen agenda cursor for one NPC (Lane 4 / Lane 8 §3.1). */
export const AgendaState = z.object({
  id: z.string().min(1),
  cursor: z.number().int().min(0).default(0),
  steps: z.array(AgendaStep).default([]),
  status: z.enum(['active', 'complete', 'thwarted']).default('active'),
  thwartedSteps: z.array(z.string()).default([]),
}).strict();
export type AgendaState = z.infer<typeof AgendaState>;

/** What an offscreen character will try next. Applied by stepWorld only when every gate passes. */
export const NpcNextAction = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  /** Destination. Travel takes the graph's days, one coarse period at a time. */
  location: z.string().optional(),
  /** Resources spent when the action completes; the character must hold at least this much first. */
  consumes: z.record(z.string(), z.number().int().min(1)).optional(),
  /** Resources gained when the action completes. */
  yields: z.record(z.string(), z.number().int().min(1)).optional(),
  /** Permission: someone must own or have granted this target to the party. */
  requiresOwner: z.object({ target: z.string(), party: z.string() }).strict().optional(),
  /** Capability: the character must list this in `capabilities`. */
  capability: z.string().optional(),
  requires: Condition.optional(),
  factId: z.string().optional(),
  factValue: z.string().optional(),
  summary: z.string().optional(),
  /** When the character set out, written by stepWorld; a journey is done when the clock has moved on by its days. */
  startedAt: z.object({ day: z.number().int().min(1), period: WorldPeriod }).strict().optional(),
  ...concealment,
}).strict();
export type NpcNextAction = z.infer<typeof NpcNextAction>;

/** A dated appointment an offscreen character keeps or misses. */
export const NpcCommitment = z.object({
  id: z.string().min(1),
  summary: z.string().min(1),
  due: z.object({ day: z.number().int().min(1), period: WorldPeriod }).strict(),
  location: z.string().optional(),
}).strict();
export type NpcCommitment = z.infer<typeof NpcCommitment>;

/** Committed world-tier truth record (D-14 / Lane 8 §3.1). NPCs never read this directly. */
export const WorldFact = z.object({
  value: z.string(),
  tier: z.literal('world').default('world'),
  since: z.object({ revisionTurn: z.number().int() }).strict(),
  eventSeq: z.number().int(),
}).strict();
export type WorldFact = z.infer<typeof WorldFact>;

// ---------------------------------------------------------------------------
// Effects (the only way state changes; the game core applies them)
// ---------------------------------------------------------------------------
const BaseEffect = z.union([
  z.object({ set: z.string(), value: FlagValue.optional() }).strict(),
  z.object({ unset: z.string() }).strict(),
  z.object({ give: z.object({ who: Actor, item: z.string() }).strict() }).strict(),
  z.object({ take: z.object({ who: Actor, item: z.string() }).strict() }).strict(),
  z.object({ move: z.string() }).strict(),
  z.object({ place: z.object({ who: Actor, location: z.string() }).strict() }).strict(),
  z.object({
    learn: z.object({
      who: z.string(),
      fact: z.string(),
      kind: KnowledgeKind,
      summary: z.string(),
      /** Where the knowledge came from: an actor or character id. */
      source: z.string().optional(),
      certainty: Certainty.optional(),
      /** The character's own take on the fact, for narration. */
      view: z.string().optional(),
      beliefState: BeliefState.optional(),
      secret: z.boolean().optional(),
      revealed: z.boolean().optional(),
      aboutEventId: z.string().optional(),
      corroborated: z.boolean().optional(),
      supports: z.array(z.string()).optional(),
      context: z.string().optional(),
    }).strict(),
  }).strict(),
  z.object({
    faction: z.object({
      id: FactionId,
      standing: z.number().optional(),
      attention: z.number().optional(),
      pact: z.boolean().optional(),
      hostile: z.boolean().optional(),
      gift: z.string().optional(),
      revokeGift: z.string().optional(),
      reconciled: z.boolean().optional(),
    }).strict(),
  }).strict(),
  z.object({ deed: z.object({ kind: DeedKind, summary: z.string(), because: z.string().optional() }).strict() }).strict(),
  z.object({
    character: z.object({
      id: z.string(), status: CharStatus.optional(), location: z.string().optional(), disposition: z.number().optional(),
    }).strict(),
  }).strict(),
  z.object({ clock: z.object({ id: z.string(), delta: z.number().optional(), set: z.number().optional() }).strict() }).strict(),
  z.object({ phase: z.string() }).strict(),
  z.object({ control: Actor }).strict(),
  z.object({
    ability: z.object({
      who: Actor,
      id: z.string(),
      source: AbilitySource,
      kind: AbilityKind.optional(),
      revocable: z.boolean().optional(),
      usesRemaining: z.number().int().min(0).optional(),
      expiresAfterChapter: z.boolean().optional(),
      rank: z.number().int().min(1).optional(),
      learnedFrom: z.string().optional(),
    }).strict(),
  }).strict(),
  z.object({ loseAbility: z.object({ who: Actor, id: z.string() }).strict() }).strict(),
  z.object({ spendAbility: z.object({ who: Actor, id: z.string(), amount: z.number().int().min(1).optional() }).strict() }).strict(),
  z.object({
    revokePatron: z.object({
      id: FactionId,
      reason: z.enum(['renounced', 'violated', 'withdrawn']),
      echoAbility: z.string().optional(),
      who: Actor.optional(),
    }).strict(),
  }).strict(),
  z.object({
    reputation: z.object({
      region: z.string(),
      delta: z.number().optional(),
      addTag: z.string().optional(),
      removeTag: z.string().optional(),
    }).strict(),
  }).strict(),
  z.object({
    /**
     * quiet: the state changes but the outcome does not announce it (the promise resolves out of the player's sight).
     * payoff: authoring metadata only, never copied into state (see PromisePayoff).
     */
    promise: z.object({
      id: z.string(), by: Actor, to: z.string(), summary: z.string(), status: PromiseStatus, quiet: z.boolean().optional(), payoff: PromisePayoff.optional(), because: z.string().optional(),
    }).strict(),
  }).strict(),
  z.object({ reveal: z.string() }).strict(),
  z.object({ checkpoint: z.string() }).strict(),
  z.object({
    event: z.object({
      summary: z.string(),
      pivotal: z.boolean().optional(),
      because: z.string().optional(),
      factId: z.string().optional(),
      reserved: z.boolean().optional(),
      location: z.string().optional(),
      participants: z.array(z.string()).optional(),
      witnesses: z.array(z.string()).optional(),
      encounterId: z.string().optional(),
    }).strict(),
  }).strict(),
  // Wave A additive effects across Lanes 1-6 + Lane 8
  z.object({ entityState: z.object({ id: z.string(), key: z.string(), value: z.string().nullable() }).strict() }).strict(),
  z.object({ worldMark: z.object({ id: z.string(), remove: z.boolean().optional() }).strict() }).strict(),
  z.object({ owner: z.object({ target: z.string(), party: z.string().nullable() }).strict() }).strict(),
  z.object({
    encounter: z.object({
      id: z.string(),
      initiation: EncounterInitiation.optional(),
      outcome: CombatOutcome.optional(),
      resolutionKind: ResolutionKind.optional(),
      manner: z.array(z.string()).optional(),
      addDamageFlag: z.string().optional(),
      engaged: z.boolean().optional(),
    }).strict(),
  }).strict(),
  z.object({
    relation: z.object({
      who: z.string(),
      trust: z.number().optional(),
      respect: z.number().optional(),
      stance: NpcStance.optional(),
      companionActive: z.boolean().optional(),
      refusing: z.string().nullable().optional(),
    }).strict(),
  }).strict(),
  z.object({
    grievance: z.object({
      who: z.string(),
      id: z.string(),
      summary: z.string().optional(),
      severity: z.enum(['minor', 'major']).optional(),
      settle: z.boolean().optional(),
      ...concealment,
    }).strict(),
  }).strict(),
  z.object({
    obligation: z.object({
      id: z.string(),
      debtor: z.string(),
      creditor: z.string(),
      summary: z.string(),
      status: ObligationStatus,
      promiseId: z.string().optional(),
    }).strict(),
  }).strict(),
  z.object({
    project: z.object({
      who: z.string(),
      id: z.string(),
      label: z.string().optional(),
      delta: z.number().int().optional(),
      setStage: z.number().int().min(0).optional(),
      maxStage: z.number().int().min(1).optional(),
      blockedBy: z.string().nullable().optional(),
      ...concealment,
    }).strict(),
  }).strict(),
  z.object({
    npcPlan: z.object({
      who: z.string(),
      need: z.string().nullable().optional(),
      /** Set resources to these amounts (0 removes the key). */
      resources: z.record(z.string(), z.number().int().min(0)).optional(),
      capabilities: z.array(z.string()).optional(),
      nextAction: NpcNextAction.nullable().optional(),
      nextCommitment: NpcCommitment.nullable().optional(),
    }).strict(),
  }).strict(),
  z.object({ revealSecret: z.object({ who: z.string(), fact: z.string() }).strict() }).strict(),
  z.object({ advancePeriod: z.object({ steps: z.number().int().min(1).optional(), runAutonomy: z.boolean().optional() }).strict() }).strict(),
  z.object({ advanceTime: z.object({ periods: z.number().int().min(1), runAutonomy: z.boolean().optional() }).strict() }).strict(),
  z.object({ fact: z.object({ id: z.string(), value: z.string().nullable(), reserved: z.boolean().optional() }).strict() }).strict(),
  z.object({ agenda: z.object({ who: z.string(), id: z.string(), steps: z.array(AgendaStep), reset: z.boolean().optional() }).strict() }).strict(),
  z.object({
    settlement: z.object({
      id: z.string(),
      name: z.string().optional(),
      localStanding: LocalStanding.optional(),
      tradeLink: TradeLinkState.optional(),
      menuTag: MenuTag.optional(),
      facility: z.object({ id: z.string(), name: z.string().optional(), status: FacilityStatus, note: z.string().optional() }).strict().optional(),
      addNotice: z.object({ id: z.string(), author: z.string().optional(), text: z.string().min(1) }).strict().optional(),
      removeNotice: z.string().optional(),
      queueUpkeep: z.object({ id: z.string(), label: z.string().min(1) }).strict().optional(),
      completeUpkeep: z.string().optional(),
    }).strict(),
  }).strict(),
  z.object({
    communityProject: z.object({
      id: z.string(),
      settlementId: z.string(),
      delta: z.number().int().optional(),
      setStage: z.number().int().min(0).optional(),
      maxStage: z.number().int().min(1).optional(),
      status: ProjectStatus.optional(),
      note: z.string().optional(),
    }).strict(),
  }).strict(),
  z.object({
    timeline: z.object({
      act: z.number().int().min(1).optional(),
      startAge: z.number().int().min(1).optional(),
      addYears: z.number().min(0).optional(),
      season: Season.optional(),
      interActChoice: z.string().optional(),
    }).strict(),
  }).strict(),
  z.object({
    thread: z.object({
      id: z.string(),
      kind: z.enum(['question', 'goal', 'milestone', 'clue-arc']).optional(),
      status: ThreadStatus.optional(),
      locked: z.boolean().optional(),
      opens: z.string().optional(),
      resolvesWhen: Condition.optional(),
      addEvidence: z.string().optional(),
      summary: z.string().optional(),
    }).strict(),
  }).strict(),
  z.object({
    sealFinale: z.object({
      source: z.enum(['above', 'below', 'own']),
      scale: z.enum(['grand', 'humble']),
      lanternHome: z.string().optional(),
      allowUnqualified: z.boolean().optional(),
    }).strict(),
  }).strict(),
  z.object({
    queueCallback: z.object({
      id: z.string(),
      factId: z.string().optional(),
      promiseId: z.string().optional(),
      summary: z.string().min(1),
      triggerAct: z.number().int().min(1).optional(),
      expiresAfterAct: z.number().int().min(1).optional(),
      priority: z.number().optional(),
    }).strict(),
  }).strict(),
  z.object({ deliverCallback: z.object({ id: z.string() }).strict() }).strict(),
]);
export type BaseEffect = z.infer<typeof BaseEffect>;
/** Conditional effects let one action consequence depend on who saw it, etc. */
export type Effect = BaseEffect | { if: Condition; then: Effect[]; else?: Effect[] };
export const Effect: z.ZodType<Effect> = z.lazy(() =>
  z.union([
    BaseEffect,
    z.object({ if: Condition, then: z.array(Effect), else: z.array(Effect).optional() }).strict(),
  ]),
);

// ---------------------------------------------------------------------------
// Chapter plans (authored prologue and generated chapters share this shape)
// ---------------------------------------------------------------------------
export const Variant = z.object({ when: Condition.optional(), text: z.string().min(1) }).strict();

export const StagedHint = z.object({
  stage: StagedHintStage,
  when: Condition.optional(),
  text: z.string().min(1),
}).strict();
export type StagedHint = z.infer<typeof StagedHint>;

/** One paragraph of a composed description: shown when its condition holds, or always without one. */
export const Paragraph = z.object({ when: Condition.optional(), text: z.string().min(1) }).strict();
/** One slot of a composed description: the first paragraph whose condition holds, or nothing. */
export const ParagraphChoice = z.object({ one: z.array(Paragraph).min(1) }).strict();
/**
 * A place or feature description: a single text, or `parts` shown in order and joined by blank
 * lines. Composing keeps a paragraph that does not change written once, instead of copied into
 * every combination of the paragraphs that do (the engine shows only the paragraphs that change).
 */
export const Description = z.union([
  Variant,
  z.object({ when: Condition.optional(), parts: z.array(z.union([Paragraph, ParagraphChoice])).min(1) }).strict(),
]);
export type Description = z.infer<typeof Description>;

/** Every paragraph a description can show, for checks that read all player text. */
export function descriptionTexts(d: Description): string[] {
  if ('text' in d) return [d.text];
  return d.parts.flatMap((p) => ('one' in p ? p.one.map((x) => x.text) : [p.text]));
}

export const ExitDef = z.object({
  to: Id,
  label: z.string().min(1),
  when: Condition.optional(),
  requires: Condition.optional(),
  blocked: z.string().optional(),
  actor: Actor.optional(),
  /** The outcome when the player takes this exit; the default is "You make your way to <name>." */
  text: z.string().min(1).optional(),
}).strict();

export const LocationDef = z.object({
  id: Id,
  name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  descriptions: z.array(Description).min(1),
  exits: z.array(ExitDef),
}).strict();
export type LocationDef = z.infer<typeof LocationDef>;

export const FeatureDef = z.object({
  id: Id,
  name: z.string().min(1),
  location: Id,
  aliases: z.array(z.string()).default([]),
  descriptions: z.array(Description).min(1),
  /** Hidden features exist only once a `seen:<id>` flag is set by a reveal. */
  hidden: z.boolean().default(false),
  when: Condition.optional(),
  /** Discrete modeled properties shared across puzzle & combat rules (D-13). */
  properties: z.array(EntityProperty).optional(),
  owner: z.string().optional(),
}).strict();
export type FeatureDef = z.infer<typeof FeatureDef>;

export const ItemDef = z.object({
  id: Id,
  name: z.string().min(1),
  description: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  properties: z.array(EntityProperty).optional(),
  owner: z.string().optional(),
}).strict();
export type ItemDef = z.infer<typeof ItemDef>;

export const RoutineSlot = z.object({
  location: z.string(),
  activity: z.string(),
  availability: z.enum(['open', 'busy', 'private']),
}).strict();

export const CharacterDef = z.object({
  id: Id,
  name: z.string().min(1),
  role: z.string().min(1),
  description: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  voice: z.string().optional(),
  recurring: z.boolean().default(false),
  pronounKey: z.string().optional(),
  values: z.array(z.string()).optional(),
  boundaries: z.array(z.object({ id: z.string(), summary: z.string(), onCross: z.enum(['refuse', 'expel', 'hostile']) }).strict()).optional(),
  routine: z.partialRecord(WorldPeriod, RoutineSlot).optional(),
  secrets: z.array(z.object({ fact: z.string(), summary: z.string(), revealWhen: Condition }).strict()).optional(),
  /** Starting plan state for a recurring character; copied into CharacterState when first introduced. */
  need: z.string().optional(),
  resources: z.record(z.string(), z.number().int().min(0)).optional(),
  capabilities: z.array(z.string()).optional(),
  ambientReplies: z.array(Variant).optional(),
}).strict();
export type CharacterDef = z.infer<typeof CharacterDef>;

export const CheckDef = z.object({
  label: z.string(),
  modifier: z.number().int(),
  /** When Aren makes the check, this attribute adds attrBonus() to the roll. */
  attr: AttrName.optional(),
  dc: z.number().int().min(2).max(30),
  failText: z.string(),
  failEffects: z.array(Effect).default([]),
}).strict();

export const AffordanceDef = z.object({
  id: Id,
  actor: Actor.optional(),
  verb: Verb,
  target: z.string().min(1),
  object: z.string().optional(),
  /** Player-facing suggestion label. Must not disclose hidden solutions. */
  label: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  location: z.string().optional(),
  when: Condition.optional(),
  hidden: z.boolean().default(false),
  revealedBy: z.string().optional(),
  requires: Condition.optional(),
  blocked: z.string().optional(),
  once: z.boolean().default(true),
  effects: z.array(Effect).default([]),
  /** Rule-derived narration: the fallback that is always true to state. */
  text: z.string().min(1),
  major: z.boolean().default(false),
  priority: z.number().default(0),
  suggest: z.boolean().default(true),
  check: CheckDef.optional(),
  /** Facts the narrator may reveal with this outcome. */
  facts: z.array(z.string()).default([]),
  /** The facts above reach the narrator only once this secret (a knowledge entry id) is revealed. */
  secretFact: z.string().optional(),
  /** NPC who speaks in this outcome; their knowledge bounds the narration. */
  npc: z.string().optional(),
  /** Free: advances the turn and marks done, but never ticks the clock. */
  free: z.boolean().optional(),
  /** Outcome variants: first match wins, `text` is the fallback. */
  variants: z.array(Variant).optional(),
  /** Question put to the player before a typed or model-matched input commits this action. */
  confirm: z.string().min(1).optional(),
}).strict();
export type AffordanceDef = z.infer<typeof AffordanceDef>;

/** A scene break drawn before a phase's prose: a dark card with an optional caption. */
export const Fade = z.object({ caption: z.string().min(1).optional() }).strict();
export type Fade = z.infer<typeof Fade>;

export const PhaseDef = z.object({
  id: Id,
  title: z.string().min(1),
  control: Actor,
  intro: z.string().min(1),
  /** Scene break (fade to black, with a caption) shown before the intro. */
  fade: Fade.optional(),
  /** Weather and sense detail for the narrator model only; never shown to the player. */
  atmosphere: z.string().min(1).optional(),
  /**
   * What letting time pass reads like in this clocked phase (the built-in "Wait and watch"
   * action): the first line whose condition holds, the last is the fallback.
   */
  wait: z.array(Variant).min(1).optional(),
  /** Conditional objective lines (first match wins). */
  objective: z.array(Variant).optional(),
  /** Conditional hints (first match wins). */
  hints: z.array(Variant).optional(),
  /** Progressive 4-stage hints (D-15), evaluated without spending clocks or altering standing/deeds. */
  stagedHints: z.array(StagedHint).optional(),
  clock: z.object({
    id: Id,
    /** Player-facing name of the pressure, e.g. "Blows the gate can take". */
    label: z.string().optional(),
    start: z.number().int().min(1),
    onZero: z.array(Effect),
    zeroText: z.string(),
    /** Text shown once when the clock falls to `at` or below. */
    warnings: z.array(z.object({ at: z.number().int().min(1), text: z.string().min(1) }).strict()).optional(),
  }).strict().optional(),
}).strict();
export type PhaseDef = z.infer<typeof PhaseDef>;

export const TerminalDef = z.object({
  id: Id,
  when: Condition,
  summary: z.string(),
  /** True when reaching this terminal hands off to the next chapter. */
  continues: z.boolean().default(true),
}).strict();

export const Provenance = z.object({
  source: z.enum(['authored', 'fixture', 'model']),
  model: z.string().optional(),
  attempts: z.number().int().optional(),
  repairs: z.array(z.string()).optional(),
  latencyMs: z.number().optional(),
  generatedAt: z.string().optional(),
}).strict();
export type Provenance = z.infer<typeof Provenance>;

/** A catalog predicament a generated level carries (src/game/predicaments): recorded in the plan so a reopened level, a save and the ledger agree. */
export const PlanPredicament = z.object({
  conceptId: z.string().min(1),
  conceptVersion: z.number().int().min(1),
  catalogVersion: z.number().int().min(1),
  kind: z.enum(['central', 'secondary']),
  site: Id,
  passageFlag: z.string().min(1),
  resolvedFlag: z.string().min(1),
  realizedBy: z.enum(['model', 'fixture']),
  /** The names and descriptions the level was built with (validated before use). */
  realization: z.unknown(),
  /** The ledger reservation the level was built against. */
  reservationId: z.string().optional(),
}).strict();
export type PlanPredicament = z.infer<typeof PlanPredicament>;

export const PlanPredicaments = z.object({
  encounters: z.array(PlanPredicament),
  /** Follow-ups to earlier encounters: consequences and repairs, never new dilemmas. */
  callbacks: z.array(z.object({ conceptId: z.string().min(1), ref: z.string().min(1), summary: z.string() }).strict()).default([]),
}).strict();
export type PlanPredicaments = z.infer<typeof PlanPredicaments>;

export const EncounterMeta = z.object({
  family: z.string().min(1),
  reasoningPatternId: z.string().optional(),
  moralConceptId: z.string().optional(),
  dilemmaKind: z.enum(['satisfiable', 'scarcity', 'social', 'mixed']).optional(),
  localResetFlags: z.array(z.string()).optional(),
}).strict();
export type EncounterMeta = z.infer<typeof EncounterMeta>;

export const ChapterPlan = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: Id,
  title: z.string().min(1),
  kind: z.enum(['authored', 'generated']),
  premise: z.string().min(1),
  start: z.object({ phase: Id, locations: z.partialRecord(Actor, Id) }).strict(),
  /** Effects applied once when the chapter begins (cast, inventory, flags). */
  setup: z.array(Effect).default([]),
  phases: z.array(PhaseDef).min(1),
  locations: z.array(LocationDef).min(1),
  features: z.array(FeatureDef),
  items: z.array(ItemDef),
  characters: z.array(CharacterDef),
  affordances: z.array(AffordanceDef),
  terminals: z.array(TerminalDef).min(1),
  /** Groups of abilities/gifts no single campaign may hold together. */
  exclusive: z.array(z.array(z.string())).default([]),
  /** Player-facing summary of the opportunity this chapter offers (generated chapters). */
  opportunity: z.string().optional(),
  /** Once this holds, the next level may start building in the background (it is finalized when the chapter ends). */
  prebuild: Condition.optional(),
  /** Generated levels after the tutorial: the catalog predicaments this level carries. */
  predicaments: PlanPredicaments.optional(),
  /** Optional shared puzzle/encounter classification & dual novelty metadata (D-16). */
  encounterMeta: EncounterMeta.optional(),
  /**
   * True for a scripted closing chapter (such as the post-road epilogue) whose intended finish is
   * a non-continuing terminal (`continues: false`) rather than a hand-off to another level.
   */
  closing: z.boolean().optional(),
  provenance: Provenance,
}).strict();
export type ChapterPlan = z.infer<typeof ChapterPlan>;

// ---------------------------------------------------------------------------
// Campaign state (authoritative; only the game core changes it)
// ---------------------------------------------------------------------------
export const KnowledgeEntry = z.object({
  fact: z.string(),
  kind: KnowledgeKind,
  summary: z.string(),
  turn: z.number().int(),
  source: z.string().optional(),
  certainty: Certainty.optional(),
  view: z.string().optional(),
  beliefState: BeliefState.optional(),
  secret: z.boolean().optional(),
  revealed: z.boolean().optional(),
  aboutEventId: z.string().optional(),
  corroborated: z.boolean().optional(),
  supports: z.array(z.string()).optional(),
  context: z.string().optional(),
}).strict();
export type KnowledgeEntry = z.infer<typeof KnowledgeEntry>;

export const Grievance = z.object({
  id: z.string(),
  summary: z.string(),
  severity: z.enum(['minor', 'major']),
  settled: z.boolean().default(false),
  turn: z.number().int(),
  ...concealment,
}).strict();
export type Grievance = z.infer<typeof Grievance>;

export const Obligation = z.object({
  id: z.string(),
  debtor: z.string(),
  creditor: z.string(),
  summary: z.string(),
  status: ObligationStatus,
  promiseId: z.string().optional(),
  turn: z.number().int(),
}).strict();
export type Obligation = z.infer<typeof Obligation>;

export const NpcProjectState = z.object({
  id: z.string(),
  label: z.string().optional(),
  stage: z.number().int().min(0),
  maxStage: z.number().int().min(1),
  blockedBy: z.string().nullable().optional(),
  ...concealment,
}).strict();
export type NpcProjectState = z.infer<typeof NpcProjectState>;

export const CharacterState = z.object({
  id: z.string(),
  name: z.string(),
  status: CharStatus,
  location: z.string().optional(),
  disposition: z.number().default(0),
  knowledge: z.array(KnowledgeEntry).default([]),
  axes: z.object({ trust: z.number().min(-5).max(5), respect: z.number().min(-5).max(5) }).strict().optional(),
  grievances: z.array(Grievance).optional(),
  obligations: z.array(Obligation).optional(),
  project: NpcProjectState.optional(),
  need: z.string().optional(),
  resources: z.record(z.string(), z.number().int().min(0)).optional(),
  capabilities: z.array(z.string()).optional(),
  nextAction: NpcNextAction.optional(),
  nextCommitment: NpcCommitment.optional(),
  stance: NpcStance.optional(),
  companion: z.object({ active: z.boolean(), refusing: z.string().optional() }).strict().optional(),
  recentTopics: z.array(z.string()).max(8).optional(),
}).strict();
export type CharacterState = z.infer<typeof CharacterState>;

export const FactionState = z.object({
  standing: z.number().default(0),
  attention: z.number().default(0),
  pact: z.boolean().default(false),
  hostile: z.boolean().default(false),
  gifts: z.array(z.string()).default([]),
  revoked: z.boolean().optional(),
  ruptures: z.number().int().min(0).optional(),
  reconciled: z.boolean().optional(),
}).strict();
export type FactionState = z.infer<typeof FactionState>;

export const AbilityEntry = z.object({
  who: Actor,
  id: z.string(),
  source: AbilitySource,
  kind: AbilityKind.optional(),
  revocable: z.boolean().optional(),
  usesRemaining: z.number().int().min(0).optional(),
  expiresAfterChapter: z.boolean().optional(),
  rank: z.number().int().min(1).optional(),
  learnedFrom: z.string().optional(),
  acquiredTurn: z.number().int().optional(),
}).strict();
export type AbilityEntry = z.infer<typeof AbilityEntry>;

export const Deed = z.object({
  kind: DeedKind, summary: z.string(), turn: z.number().int(), actor: Actor, because: z.string().optional(),
}).strict();
export type Deed = z.infer<typeof Deed>;
export const PromiseRec = z.object({
  id: z.string(), by: Actor, to: z.string(), summary: z.string(), status: PromiseStatus, turn: z.number().int(), because: z.string().optional(),
}).strict();
export type PromiseRec = z.infer<typeof PromiseRec>;

export const Roll = z.object({
  turn: z.number().int(),
  label: z.string(),
  value: z.number().int().min(1).max(20),
  modifier: z.number().int(),
  dc: z.number().int(),
  success: z.boolean(),
}).strict();
export type Roll = z.infer<typeof Roll>;

export const ChapterSummary = z.object({
  chapterId: z.string(),
  title: z.string(),
  terminal: z.string(),
  summary: z.string(),
}).strict();
export type ChapterSummary = z.infer<typeof ChapterSummary>;

export const HypothesisEntry = z.object({
  id: z.string(),
  text: z.string().min(1),
  status: z.enum(['open', 'confirmed', 'refuted']).default('open'),
  supports: z.array(z.string()).default([]),
  updatedTurn: z.number().int(),
}).strict();
export type HypothesisEntry = z.infer<typeof HypothesisEntry>;

export const EncounterRecord = z.object({
  id: z.string(),
  initiation: EncounterInitiation.optional(),
  outcome: CombatOutcome.optional(),
  resolutionKind: ResolutionKind.optional(),
  manner: z.array(z.string()).default([]),
  arenaDamageFlags: z.array(z.string()).default([]),
  engaged: z.boolean().optional(),
  turn: z.number().int(),
}).strict();
export type EncounterRecord = z.infer<typeof EncounterRecord>;

export const RegionReputation = z.object({
  standing: z.number().min(-3).max(3).default(0),
  tags: z.array(z.string()).default([]),
}).strict();
export type RegionReputation = z.infer<typeof RegionReputation>;

export const GrowthState = z.object({
  severanceMarks: z.array(z.string()).default([]),
  interActChoices: z.array(z.string()).default([]),
}).strict();
export type GrowthState = z.infer<typeof GrowthState>;

export const FacilityState = z.object({
  id: z.string(),
  name: z.string(),
  status: FacilityStatus,
  note: z.string().optional(),
}).strict();
export type FacilityState = z.infer<typeof FacilityState>;

export const PostedNotice = z.object({
  id: z.string(),
  author: z.string().optional(),
  text: z.string().min(1),
  turn: z.number().int(),
}).strict();
export type PostedNotice = z.infer<typeof PostedNotice>;

export const UpkeepItem = z.object({
  id: z.string(),
  label: z.string().min(1),
  done: z.boolean().default(false),
}).strict();
export type UpkeepItem = z.infer<typeof UpkeepItem>;

/** Qualitative settlement state: zero numeric prosperity scores (Lane 5). */
export const SettlementState = z.object({
  id: z.string(),
  name: z.string(),
  localStanding: LocalStanding.default('steady'),
  tradeLink: TradeLinkState.default('foot-only'),
  menuTag: MenuTag.optional(),
  facilities: z.record(z.string(), FacilityState).default({}),
  notices: z.array(PostedNotice).default([]),
  upkeepQueue: z.array(UpkeepItem).default([]),
}).strict();
export type SettlementState = z.infer<typeof SettlementState>;

export const CommunityProjectState = z.object({
  id: z.string(),
  settlementId: z.string(),
  stage: z.number().int().min(0).default(0),
  maxStage: z.number().int().min(1).default(2),
  status: ProjectStatus.default('planned'),
  note: z.string().optional(),
}).strict();
export type CommunityProjectState = z.infer<typeof CommunityProjectState>;

export const TimelineState = z.object({
  act: z.number().int().min(1).default(1),
  startAge: z.number().int().min(1).default(12),
  elapsedYears: z.number().min(0).default(0),
  season: Season.default('autumn'),
}).strict();
export type TimelineState = z.infer<typeof TimelineState>;

export const StoryThreadKind = z.enum(['question', 'goal', 'milestone', 'clue-arc']);
export type StoryThreadKind = z.infer<typeof StoryThreadKind>;

export const StoryThread = z.object({
  id: z.string(),
  kind: StoryThreadKind.optional(),
  status: ThreadStatus.default('open'),
  locked: z.boolean().optional(),
  opens: z.string().optional(),
  resolvesWhen: Condition.optional(),
  evidenceEvents: z.array(z.string()).default([]),
  summary: z.string().optional(),
}).strict();
export type StoryThread = z.infer<typeof StoryThread>;

export const PendingCallback = z.object({
  id: z.string(),
  sourceChapterId: z.string(),
  factId: z.string().optional(),
  promiseId: z.string().optional(),
  summary: z.string().min(1),
  triggerAct: z.number().int().min(1).optional(),
  expiresAfterAct: z.number().int().min(1).optional(),
  priority: z.number().default(0),
  delivered: z.boolean().default(false),
}).strict();
export type PendingCallback = z.infer<typeof PendingCallback>;

export const FinaleSeal = z.object({
  endingId: z.string(),
  source: z.enum(['above', 'below', 'own']),
  scale: z.enum(['grand', 'humble']),
  lanternHome: z.string(),
  mannerSummary: z.string(),
  innerPotentialPayoff: z.string(),
  namedBonds: z.array(z.string()),
  namedActs: z.array(z.string()),
  sealedTurn: z.number().int(),
  sealHash: z.string().min(16),
}).strict();
export type FinaleSeal = z.infer<typeof FinaleSeal>;

export const EpilogueState = z.object({
  active: z.boolean().default(false),
  homeLocationId: z.string(),
  seasonsElapsed: z.number().int().min(0).default(0),
  completedProjects: z.array(z.string()).default([]),
}).strict();
export type EpilogueState = z.infer<typeof EpilogueState>;

export const CampaignState = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  /** Aren as the player made them. Fixed for the whole campaign. */
  protagonist: Protagonist,
  /** Art pins: asset id -> version id, fixed when each level was created (src/art). */
  art: z.record(z.string(), z.string()),
  chapterId: z.string(),
  phase: z.string(),
  control: Actor,
  locations: z.partialRecord(Actor, z.string()),
  flags: z.record(z.string(), FlagValue),
  inventory: z.record(Actor, z.array(z.string())),
  abilities: z.array(AbilityEntry),
  characters: z.record(z.string(), CharacterState),
  factions: z.record(FactionId, FactionState),
  deeds: z.array(Deed),
  promises: z.array(PromiseRec),
  clocks: z.record(z.string(), z.number()),
  done: z.array(z.string()),
  turn: z.number().int(),
  rng: z.number().int(),
  rolls: z.array(Roll),
  completed: z.array(z.string()),
  checkpoints: z.array(z.string()),
  history: z.array(ChapterSummary),
  // Optional additive state slices (Lanes 1-8; absent on legacy saves)
  worldTime: WorldClock.optional(),
  entityStates: z.record(z.string(), z.record(z.string(), z.string())).optional(),
  owners: z.record(z.string(), z.string()).optional(),
  worldMarks: z.array(z.string()).optional(),
  hypotheses: z.array(HypothesisEntry).optional(),
  encounters: z.record(z.string(), EncounterRecord).optional(),
  agendas: z.record(z.string(), AgendaState).optional(),
  facts: z.record(z.string(), WorldFact).optional(),
  reputation: z.record(z.string(), RegionReputation).optional(),
  growth: GrowthState.optional(),
  settlements: z.record(z.string(), SettlementState).optional(),
  communityProjects: z.record(z.string(), CommunityProjectState).optional(),
  timeline: TimelineState.optional(),
  threads: z.record(z.string(), StoryThread).optional(),
  pendingCallbacks: z.array(PendingCallback).optional(),
  finaleSeal: FinaleSeal.optional(),
  epilogue: EpilogueState.optional(),
  deferredCatchup: z.boolean().optional(),
}).strict();
export type CampaignState = z.infer<typeof CampaignState>;

// ---------------------------------------------------------------------------
// Turns
// ---------------------------------------------------------------------------
export const PlayerInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('choice'), actionId: z.string().min(1).max(120) }).strict(),
  z.object({ kind: z.literal('free'), text: z.string().trim().min(1).max(600) }).strict(),
  z.object({ kind: z.literal('continue') }).strict(),
]);
export type PlayerInput = z.infer<typeof PlayerInput>;

export const ActionIntent = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('act'),
    actions: z.array(z.string()).min(1).max(2),
    manner: z.string().max(200).optional(),
    source: z.enum(['choice', 'parser', 'model']),
  }).strict(),
  z.object({
    kind: z.literal('clarify'),
    question: z.string(),
    options: z.array(z.object({ id: z.string(), label: z.string() }).strict()).max(4),
    source: z.enum(['parser', 'model']),
  }).strict(),
  z.object({
    kind: z.literal('reject'),
    reason: z.enum(['invented-power', 'missing-item', 'automatic-victory', 'unsupported', 'unavailable']),
    message: z.string(),
    source: z.enum(['parser', 'model', 'rules']),
  }).strict(),
  z.object({ kind: z.literal('continue') }).strict(),
]);
export type ActionIntent = z.infer<typeof ActionIntent>;

export const GameEvent = z.object({
  turn: z.number().int(),
  seq: z.number().int(),
  kind: z.enum(['action', 'blocked', 'phase', 'clock', 'roll', 'deed', 'faction', 'character', 'promise', 'item', 'ability', 'knowledge', 'chapter', 'note']),
  summary: z.string(),
  pivotal: z.boolean(),
  /** Public events may appear in the player's journal; private ones only in author tools. */
  public: z.boolean(),
  /** The actor who was acting when the event happened. */
  actor: Actor.optional(),
  // Optional causal/epistemic extensions (D-06, Lanes 1-8)
  id: z.string().optional(),
  location: z.string().optional(),
  participants: z.array(z.string()).optional(),
  witnesses: z.array(z.string()).optional(),
  because: z.string().optional(),
  factId: z.string().optional(),
  reserved: z.boolean().optional(),
  act: z.number().int().optional(),
  encounterId: z.string().optional(),
}).strict();
export type GameEvent = z.infer<typeof GameEvent>;

export const ResolvedOutcome = z.object({
  affordanceId: z.string(),
  status: z.enum(['success', 'blocked', 'failed']),
  text: z.string(),
  major: z.boolean(),
  facts: z.array(z.string()),
  changes: z.array(z.string()),
  npc: z.string().optional(),
  roll: Roll.optional(),
  /** The outcome's facts are withheld from the narrator until this secret is revealed. */
  secretFact: z.string().optional(),
  /** On a phase-intro outcome: the entered phase's scene break. */
  fade: Fade.optional(),
}).strict();
export type ResolvedOutcome = z.infer<typeof ResolvedOutcome>;

export const NarrationEntry = z.object({
  kind: z.enum(['player', 'narration', 'phase', 'system', 'chapter']),
  text: z.string(),
  speaker: z.string().optional(),
  source: z.enum(['player', 'model', 'fixture', 'rules']),
  model: z.string().optional(),
  latencyMs: z.number().optional(),
  fallbackReason: z.string().optional(),
  /** Public mechanical consequences shown beside the prose (from the rules). */
  changes: z.array(z.string()).optional(),
  /** Set on a phase entry whose phase fades from black: the UI draws a scene-break card first. */
  fade: Fade.optional(),
}).strict();
export type NarrationEntry = z.infer<typeof NarrationEntry>;

export const TurnResult = z.object({
  turnId: z.string(),
  revisionBefore: z.number().int(),
  revisionAfter: z.number().int(),
  intent: ActionIntent,
  outcomes: z.array(ResolvedOutcome),
  events: z.array(GameEvent),
  entries: z.array(NarrationEntry),
}).strict();
export type TurnResult = z.infer<typeof TurnResult>;
