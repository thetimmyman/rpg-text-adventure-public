/**
 * The rules engine. Pure functions over (ChapterPlan, CampaignState): no I/O,
 * no wall clock, no model. The game core alone commits state changes; everything
 * else proposes intents and narrates resolved outcomes.
 */
import {
  type Actor,
  type AffordanceDef,
  type CampaignState,
  type ChapterPlan,
  type CharacterDef,
  type CharacterState,
  type Condition,
  type Description,
  type Effect,
  type FactionId,
  type GameEvent,
  type ResolvedOutcome,
  type Roll,
  SCHEMA_VERSION,
} from './schema';
import { attrBonus, DEFAULT_PROTAGONIST, type Protagonist } from './protagonist';
import { POWER_NAME } from './powers';
import { postOffscreenNotices } from './settlements';
import { advanceWorldClock, DEFAULT_WORLD_CLOCK, stepWorld, type AutonomyOptions, type AutonomyResult, type TravelGraph } from './autonomy';
import { advanceTimeline, assertNotReserved, assertThreadMutable, ensureDefaultThreads, ImmutableFinaleError, RESERVED_FACT_IDS, timelineOf } from './timeline';
import { composeEnding } from './endings';

// ---------------------------------------------------------------------------
// Deterministic RNG (mulberry32). The state lives in the save; a seed alone
// is not enough to reproduce a campaign, so every roll is also recorded.
// ---------------------------------------------------------------------------
export function nextRandom(rng: number): { value: number; rng: number } {
  const nextState = (rng + 0x6d2b79f5) | 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, rng: nextState };
}

export function seedFrom(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h | 0;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------
export function controlledLocation(state: CampaignState): string {
  return state.locations[state.control] ?? '';
}

export function evaluate(cond: Condition | undefined, state: CampaignState, plan?: ChapterPlan): boolean {
  if (!cond) return true;
  if ('all' in cond) return cond.all.every((c) => evaluate(c, state, plan));
  if ('any' in cond) return cond.any.some((c) => evaluate(c, state, plan));
  if ('not' in cond) return !evaluate(cond.not, state, plan);
  if ('flag' in cond) {
    const v = state.flags[cond.flag];
    return cond.eq === undefined ? Boolean(v) : v === cond.eq;
  }
  if ('has' in cond) return (state.inventory[cond.has.who] ?? []).includes(cond.has.item);
  if ('hasProperty' in cond) {
    const held = state.inventory[cond.hasProperty.who] ?? [];
    if (!plan) return false;
    return held.some((id) => plan.items.find((i) => i.id === id)?.properties?.includes(cond.hasProperty.property));
  }
  if ('at' in cond) return controlledLocation(state) === cond.at;
  if ('phase' in cond) return Array.isArray(cond.phase) ? cond.phase.includes(state.phase) : state.phase === cond.phase;
  if ('knows' in cond) {
    const entries = state.characters[cond.knows.who]?.knowledge ?? [];
    return entries.some((k) => {
      if (k.fact !== cond.knows.fact) return false;
      if (cond.knows.kind !== undefined && k.kind !== cond.knows.kind) return false;
      if (cond.knows.certainty !== undefined && k.certainty !== cond.knows.certainty) return false;
      if (cond.knows.beliefState !== undefined && (k.beliefState ?? 'holds') !== cond.knows.beliefState) return false;
      if (cond.knows.corroborated !== undefined && Boolean(k.corroborated) !== cond.knows.corroborated) return false;
      return true;
    });
  }
  if ('clock' in cond) {
    const v = state.clocks[cond.clock.id];
    if (v === undefined) return false;
    if (cond.clock.lte !== undefined && !(v <= cond.clock.lte)) return false;
    if (cond.clock.gte !== undefined && !(v >= cond.clock.gte)) return false;
    return true;
  }
  if ('status' in cond) {
    const s = state.characters[cond.status.who]?.status;
    if (!s) return false;
    return Array.isArray(cond.status.is) ? cond.status.is.includes(s) : s === cond.status.is;
  }
  if ('faction' in cond) {
    const f = state.factions[cond.faction.id];
    if (!f) return false;
    if (cond.faction.pact !== undefined && f.pact !== cond.faction.pact) return false;
    if (cond.faction.hostile !== undefined && f.hostile !== cond.faction.hostile) return false;
    if (cond.faction.standingGte !== undefined && f.standing < cond.faction.standingGte) return false;
    if (cond.faction.attentionGte !== undefined && f.attention < cond.faction.attentionGte) return false;
    if (cond.faction.attentionLte !== undefined && f.attention > cond.faction.attentionLte) return false;
    if (cond.faction.revoked !== undefined && Boolean(f.revoked) !== cond.faction.revoked) return false;
    if (cond.faction.reconciled !== undefined && Boolean(f.reconciled) !== cond.faction.reconciled) return false;
    return true;
  }
  if ('disposition' in cond) {
    const c = state.characters[cond.disposition.who];
    if (!c) return false;
    if (cond.disposition.gte !== undefined && c.disposition < cond.disposition.gte) return false;
    if (cond.disposition.lte !== undefined && c.disposition > cond.disposition.lte) return false;
    return true;
  }
  if ('ability' in cond) {
    return state.abilities.some((a) => {
      if (a.who !== cond.ability.who || a.id !== cond.ability.id) return false;
      if (cond.ability.kind !== undefined && (a.kind ?? (a.source === 'mortal' ? 'technique' : 'boon')) !== cond.ability.kind) return false;
      if (cond.ability.minRank !== undefined && (a.rank ?? 1) < cond.ability.minRank) return false;
      if (cond.ability.hasUses && a.usesRemaining !== undefined && a.usesRemaining <= 0) return false;
      return true;
    });
  }
  if ('promise' in cond) return state.promises.some((p) => p.id === cond.promise.id && p.status === cond.promise.status);
  if ('done' in cond) return state.done.includes(cond.done);
  if ('attr' in cond) return state.protagonist.attributes[cond.attr.name] >= cond.attr.gte;
  if ('protagonist' in cond) return state.protagonist.sex === cond.protagonist.sex;
  if ('entityState' in cond) {
    const val = state.entityStates?.[cond.entityState.id]?.[cond.entityState.key];
    if (cond.entityState.exists !== undefined) return (val !== undefined) === cond.entityState.exists;
    return cond.entityState.eq === undefined ? val !== undefined : val === cond.entityState.eq;
  }
  if ('worldMark' in cond) return (state.worldMarks ?? []).includes(cond.worldMark);
  if ('encounter' in cond) {
    const rec = state.encounters?.[cond.encounter.id];
    if (!rec) return false;
    if (cond.encounter.outcome !== undefined && rec.outcome !== cond.encounter.outcome) return false;
    if (cond.encounter.initiation !== undefined && rec.initiation !== cond.encounter.initiation) return false;
    if (cond.encounter.resolutionKind !== undefined && rec.resolutionKind !== cond.encounter.resolutionKind) return false;
    if (cond.encounter.engaged !== undefined && Boolean(rec.engaged) !== cond.encounter.engaged) return false;
    if (cond.encounter.damageFlag !== undefined && !rec.arenaDamageFlags.includes(cond.encounter.damageFlag)) return false;
    return true;
  }
  if ('reputation' in cond) {
    const rep = state.reputation?.[cond.reputation.region];
    const standing = rep?.standing ?? 0;
    if (cond.reputation.gte !== undefined && standing < cond.reputation.gte) return false;
    if (cond.reputation.lte !== undefined && standing > cond.reputation.lte) return false;
    if (cond.reputation.tag !== undefined && !(rep?.tags ?? []).includes(cond.reputation.tag)) return false;
    return true;
  }
  if ('trust' in cond) {
    const c = state.characters[cond.trust.who];
    if (!c) return false;
    const trust = c.axes?.trust ?? 0;
    if (cond.trust.gte !== undefined && trust < cond.trust.gte) return false;
    if (cond.trust.lte !== undefined && trust > cond.trust.lte) return false;
    return true;
  }
  if ('respect' in cond) {
    const c = state.characters[cond.respect.who];
    if (!c) return false;
    const respect = c.axes?.respect ?? 0;
    if (cond.respect.gte !== undefined && respect < cond.respect.gte) return false;
    if (cond.respect.lte !== undefined && respect > cond.respect.lte) return false;
    return true;
  }
  if ('grievance' in cond) {
    const list = state.characters[cond.grievance.who]?.grievances ?? [];
    return list.some((g) => {
      if (cond.grievance.id !== undefined && g.id !== cond.grievance.id) return false;
      if (cond.grievance.unsettled !== undefined && (!g.settled) !== cond.grievance.unsettled) return false;
      if (cond.grievance.severity !== undefined && g.severity !== cond.grievance.severity) return false;
      return true;
    });
  }
  if ('obligation' in cond) {
    for (const c of Object.values(state.characters)) {
      if ((c.obligations ?? []).some((o) => o.id === cond.obligation.id && o.status === cond.obligation.status)) return true;
    }
    return false;
  }
  if ('stance' in cond) {
    const st = state.characters[cond.stance.who]?.stance ?? 'peaceful';
    return Array.isArray(cond.stance.is) ? cond.stance.is.includes(st) : st === cond.stance.is;
  }
  if ('period' in cond) {
    const p = (state.worldTime ?? DEFAULT_WORLD_CLOCK).period;
    return Array.isArray(cond.period) ? cond.period.includes(p) : p === cond.period;
  }
  if ('project' in cond) {
    const proj = state.characters[cond.project.who]?.project;
    if (!proj || proj.id !== cond.project.id) return false;
    if (cond.project.stageGte !== undefined && proj.stage < cond.project.stageGte) return false;
    return true;
  }
  if ('settlement' in cond) {
    const s = state.settlements?.[cond.settlement.id];
    if (!s) return false;
    if (cond.settlement.localStanding !== undefined && s.localStanding !== cond.settlement.localStanding) return false;
    if (cond.settlement.tradeLink !== undefined && s.tradeLink !== cond.settlement.tradeLink) return false;
    if (cond.settlement.facility !== undefined) {
      const f = s.facilities[cond.settlement.facility];
      if (!f) return false;
      if (cond.settlement.facilityStatus !== undefined && f.status !== cond.settlement.facilityStatus) return false;
    }
    return true;
  }
  if ('communityProject' in cond) {
    const p = state.communityProjects?.[cond.communityProject.id];
    if (!p) return false;
    if (cond.communityProject.stageGte !== undefined && p.stage < cond.communityProject.stageGte) return false;
    if (cond.communityProject.status !== undefined && p.status !== cond.communityProject.status) return false;
    return true;
  }
  if ('act' in cond) {
    const act = timelineOf(state).act;
    if (cond.act.eq !== undefined && act !== cond.act.eq) return false;
    if (cond.act.gte !== undefined && act < cond.act.gte) return false;
    if (cond.act.lte !== undefined && act > cond.act.lte) return false;
    return true;
  }
  if ('thread' in cond) {
    const th = state.threads?.[cond.thread.id];
    return th ? th.status === cond.thread.status : cond.thread.status === 'open';
  }
  if ('finaleSealed' in cond) {
    return Boolean(state.finaleSeal) === cond.finaleSealed;
  }
  if ('fact' in cond) {
    const f = state.facts?.[cond.fact.id];
    if (cond.fact.exists !== undefined) return (f !== undefined) === cond.fact.exists;
    return cond.fact.eq === undefined ? f !== undefined : f?.value === cond.fact.eq;
  }
  if ('owner' in cond) {
    return state.owners?.[cond.owner.target] === cond.owner.party;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Effective affordances: authored ones plus generated movement and examination
// ---------------------------------------------------------------------------
const planCache = new WeakMap<ChapterPlan, AffordanceDef[]>();

export function allAffordances(plan: ChapterPlan): AffordanceDef[] {
  const cached = planCache.get(plan);
  if (cached) return cached;
  const out: AffordanceDef[] = [...plan.affordances];
  const authoredIds = new Set(plan.affordances.map((a) => a.id));
  for (const loc of plan.locations) {
    for (const exit of loc.exits) {
      const dest = plan.locations.find((l) => l.id === exit.to);
      out.push({
        id: `go:${loc.id}:${exit.to}`,
        actor: exit.actor,
        verb: 'go',
        target: exit.to,
        label: exit.label,
        aliases: dest ? [dest.name] : [],
        location: loc.id,
        when: exit.when,
        hidden: false,
        requires: exit.requires,
        blocked: exit.blocked,
        once: false,
        effects: [{ move: exit.to }],
        text: exit.text ?? `You make your way to ${dest?.name ?? exit.to}.`,
        major: false,
        priority: -1,
        suggest: true,
        facts: [],
      });
    }
  }
  for (const f of plan.features) {
    if (authoredIds.has(`examine:${f.id}`)) continue;
    out.push({
      id: `examine:${f.id}`,
      verb: 'examine',
      target: f.id,
      label: `Examine the ${f.name.replace(/^the /i, '')}`,
      aliases: [],
      location: f.location,
      when: f.when,
      hidden: f.hidden,
      revealedBy: f.hidden ? `seen:${f.id}` : undefined,
      once: false,
      effects: [],
      text: '$feature',
      major: false,
      priority: -2,
      suggest: true,
      facts: [],
    });
  }
  // Every location can be looked at again for free.
  for (const loc of plan.locations) {
    out.push({
      id: `look:${loc.id}`,
      verb: 'examine',
      target: loc.id,
      label: 'Look around',
      aliases: ['look around', 'surroundings', 'where am i'],
      location: loc.id,
      hidden: false,
      once: false,
      effects: [],
      text: '$location',
      major: false,
      priority: -2,
      suggest: false,
      facts: [],
    });
  }
  // Clocked phases always offer a way to let time pass, so no state can stall.
  for (const ph of plan.phases) {
    if (!ph.clock) continue;
    const wait = ph.wait ?? [{ text: 'You wait, watching, and the moment passes.' }];
    out.push({
      id: `wait:${ph.id}`,
      verb: 'wait',
      target: 'time',
      label: 'Wait and watch',
      aliases: ['wait', 'hold', 'watch', 'do nothing', 'stay'],
      when: { phase: ph.id },
      hidden: false,
      once: false,
      effects: [],
      text: wait[wait.length - 1]!.text,
      ...(wait.length > 1 ? { variants: wait.slice(0, -1) } : {}),
      major: false,
      priority: -3,
      suggest: false,
      facts: [],
    });
  }
  planCache.set(plan, out);
  return out;
}

/** A free action advances the turn and marks done, but never ticks a clock: looking, or an authored `free` action. */
export function isFreeAction(a: Pick<AffordanceDef, 'id' | 'free'>): boolean {
  return a.free === true || a.id.startsWith('examine:') || a.id.startsWith('look:');
}

export function findAffordance(plan: ChapterPlan, id: string): AffordanceDef | undefined {
  return allAffordances(plan).find((a) => a.id === id);
}

/** Visible to the controlled actor right now (requirements may still fail). */
export function isAvailable(plan: ChapterPlan, state: CampaignState, a: AffordanceDef): boolean {
  if (a.actor && a.actor !== state.control) return false;
  if (a.location && a.location !== 'any' && a.location !== controlledLocation(state)) return false;
  if (a.once && state.done.includes(a.id)) return false;
  if (a.hidden && !(a.revealedBy && state.flags[a.revealedBy])) return false;
  if (!evaluate(a.when, state, plan)) return false;
  // A feature-bound affordance disappears with its feature.
  const feature = plan.features.find((f) => f.id === a.target);
  if (feature && !featureVisible(feature, state, plan)) return false;
  return true;
}

export function featureVisible(f: ChapterPlan['features'][number], state: CampaignState, plan?: ChapterPlan): boolean {
  if (f.hidden && !state.flags[`seen:${f.id}`]) return false;
  return evaluate(f.when, state, plan);
}

export function availableAffordances(plan: ChapterPlan, state: CampaignState): AffordanceDef[] {
  return allAffordances(plan).filter((a) => isAvailable(plan, state, a));
}

export function pickVariant(variants: { when?: Condition; text: string }[], state: CampaignState, plan?: ChapterPlan): string {
  return (variants.find((v) => evaluate(v.when, state, plan)) ?? variants[variants.length - 1])?.text ?? '';
}

/** A place or feature as it reads now: the first description whose condition holds (the last is the fallback), its parts composed. */
export function currentDescription(descriptions: Description[], state: CampaignState, plan?: ChapterPlan): string {
  const d = descriptions.find((v) => evaluate(v.when, state, plan)) ?? descriptions[descriptions.length - 1];
  if (!d) return '';
  if ('text' in d) return d.text;
  return d.parts
    .flatMap((p) => {
      if ('one' in p) {
        const hit = p.one.find((x) => evaluate(x.when, state, plan));
        return hit ? [hit.text] : [];
      }
      return evaluate(p.when, state, plan) ? [p.text] : [];
    })
    .join('\n\n');
}

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------
function clone(state: CampaignState): CampaignState {
  return structuredClone(state);
}

export type WorldStepper = (
  prev: CampaignState,
  plan: ChapterPlan,
  from: NonNullable<CampaignState['worldTime']>,
  to: NonNullable<CampaignState['worldTime']>,
  opts?: AutonomyOptions,
) => AutonomyResult;

export interface EffectContext {
  plan: ChapterPlan;
  state: CampaignState;
  events: GameEvent[];
  changes: string[];
  phaseIntros: { text: string; phase: string; fade?: { caption?: string } }[];
  /**
   * The character who is acting, fixed when an action starts. Events and deeds
   * read it, so a `control` or `phase` effect later in the same action cannot
   * misattribute what came before it. Absent outside an action (setup, a clock
   * running out, the chapter beginning).
   */
  actor?: Actor;
  /** Optional travel graph for deterministic autonomy ticks inside advanceTime / advancePeriod. */
  travelGraph?: TravelGraph;
  /** Optional stepWorld override (used in fault-injection tests to verify a thrown stepWorld still commits the turn). */
  stepWorld?: WorldStepper;
  /** Executing affordance id for causal `because` attribution on Wave A events. */
  because?: string;
}

type EventMeta = Partial<Pick<GameEvent, 'id' | 'location' | 'participants' | 'witnesses' | 'because' | 'factId' | 'reserved' | 'act' | 'encounterId'>>;

function itemName(plan: ChapterPlan, id: string) {
  return plan.items.find((i) => i.id === id)?.name ?? id;
}
function charName(plan: ChapterPlan, state: CampaignState, id: string) {
  return state.characters[id]?.name ?? plan.characters.find((c) => c.id === id)?.name ?? id;
}

function coLocatedWitnesses(state: CampaignState, location: string): string[] {
  const out = new Set<string>();
  if (state.locations[state.control] === location) out.add(state.control);
  for (const ch of Object.values(state.characters)) {
    if (ch.location === location && (ch.status === 'present' || ch.status === 'safe')) out.add(ch.id);
  }
  return [...out].sort();
}

function pushEvent(
  ctx: EffectContext,
  kind: GameEvent['kind'],
  summary: string,
  pivotal: boolean,
  isPublic: boolean,
  meta?: EventMeta,
) {
  const actMeta = meta?.act === undefined && ctx.state.timeline ? { act: ctx.state.timeline.act } : undefined;
  ctx.events.push({
    turn: ctx.state.turn,
    seq: ctx.events.length,
    kind,
    summary,
    pivotal,
    public: isPublic,
    ...(ctx.actor ? { actor: ctx.actor } : {}),
    ...(actMeta ?? {}),
    ...(meta ?? {}),
  });
}

function runWorldTimeAdvance(ctx: EffectContext, periods: number, runAutonomy: boolean): void {
  const { state, plan } = ctx;
  const from = state.worldTime ?? DEFAULT_WORLD_CLOCK;
  const to = advanceWorldClock(from, periods);
  if (!runAutonomy) {
    state.worldTime = to;
    return;
  }
  try {
    const runner = ctx.stepWorld ?? stepWorld;
    const auto = runner(state, plan, from, to, {
      travelGraph: ctx.travelGraph,
      evaluate: (c, s, p) => evaluate(c, s, p),
    });
    // Copy autonomy deltas cleanly onto ctx.state inside the same turn commit.
    state.worldTime = auto.state.worldTime;
    state.characters = auto.state.characters;
    state.rng = auto.state.rng;
    if (auto.state.entityStates) state.entityStates = auto.state.entityStates;
    if (auto.state.agendas) state.agendas = auto.state.agendas;
    if (auto.state.facts) state.facts = auto.state.facts;
    if (auto.state.deferredCatchup) state.deferredCatchup = true;
    else delete state.deferredCatchup;
    postOffscreenNotices(state);
    for (const ev of auto.events) {
      ctx.events.push({ ...ev, seq: ctx.events.length });
    }
  } catch {
    // a thrown stepWorld must never fail the player's turn.
    state.worldTime = to;
    state.deferredCatchup = true;
    pushEvent(ctx, 'note', 'Offscreen catch-up deferred after a stepWorld fault.', false, false);
  }
}

/** Copies a character definition's starting plan state onto a character who has none yet (old saves and carried-over cast included). */
function seedPlanState(ch: CharacterState, def: CharacterDef | undefined): void {
  if (!def) return;
  if (def.need !== undefined && ch.need === undefined) ch.need = def.need;
  if (def.resources && ch.resources === undefined) ch.resources = { ...def.resources };
  if (def.capabilities && ch.capabilities === undefined) ch.capabilities = [...def.capabilities];
  // Private motives start hidden: a secret nobody has revealed, held only by its owner, until its revealWhen is met.
  for (const sec of def.secrets ?? []) {
    if (ch.knowledge.some((k) => k.fact === sec.fact)) continue;
    ch.knowledge.push({ fact: sec.fact, kind: 'private', summary: sec.summary, turn: 0, certainty: 'sure', beliefState: 'holds', secret: true, revealed: false });
  }
}

/** Offscreen records kept back because they served a secret come out with it. */
function revealSupported(state: CampaignState, fact: string): void {
  for (const other of Object.values(state.characters)) {
    for (const k of other.knowledge) if (k.secret && !k.revealed && k.supports?.includes(fact)) k.revealed = true;
  }
}

/** Reveals every seeded secret whose `revealWhen` now holds. Never reveals one earlier, and never hides one again. */
function revealDueSecrets(ctx: EffectContext): void {
  const { plan, state } = ctx;
  for (const def of plan.characters) {
    if (!def.secrets?.length) continue;
    const ch = state.characters[def.id];
    if (!ch) continue;
    for (const sec of def.secrets) {
      const entry = ch.knowledge.find((k) => k.fact === sec.fact);
      if (!entry?.secret || entry.revealed) continue;
      if (!evaluate(sec.revealWhen, state, plan)) continue;
      entry.revealed = true;
      // Offscreen records kept back because they served this secret come out with it.
      revealSupported(state, sec.fact);
      pushEvent(ctx, 'knowledge', `${ch.name}'s secret comes out: ${sec.summary}`, false, false, { participants: [ch.id] });
    }
  }
}

type NpcPlanEffect = Extract<Effect, { npcPlan: unknown }>['npcPlan'];

/** Applies an `npcPlan` effect. Plans never name a reserved canon id: the engine refuses it, as the validator does. */
function applyNpcPlan(ch: CharacterState, p: NpcPlanEffect): void {
  if (p.need !== undefined) {
    if (p.need === null) delete ch.need;
    else ch.need = p.need;
  }
  if (p.resources) {
    const res = (ch.resources ??= {});
    for (const [k, v] of Object.entries(p.resources)) {
      if (v <= 0) delete res[k];
      else res[k] = v;
    }
    if (Object.keys(res).length === 0) delete ch.resources;
  }
  if (p.capabilities) ch.capabilities = [...new Set(p.capabilities)];
  if (p.nextAction !== undefined) {
    if (p.nextAction === null) delete ch.nextAction;
    else {
      assertNotReserved(p.nextAction.id, 'NPC next action');
      if (p.nextAction.factId) assertNotReserved(p.nextAction.factId, 'NPC next action');
      ch.nextAction = { ...p.nextAction };
    }
  }
  if (p.nextCommitment !== undefined) {
    if (p.nextCommitment === null) delete ch.nextCommitment;
    else {
      assertNotReserved(p.nextCommitment.id, 'NPC next commitment');
      ch.nextCommitment = { ...p.nextCommitment };
    }
  }
}

export function applyEffect(ctx: EffectContext, e: Effect): void {
  const { state, plan } = ctx;
  if ('if' in e) {
    const branch = evaluate(e.if, state, plan) ? e.then : (e.else ?? []);
    for (const inner of branch) applyEffect(ctx, inner);
    return;
  }
  if ('set' in e) {
    state.flags[e.set] = e.value ?? true;
  } else if ('unset' in e) {
    delete state.flags[e.unset];
  } else if ('give' in e) {
    const inv = (state.inventory[e.give.who] ??= []);
    if (!inv.includes(e.give.item)) {
      inv.push(e.give.item);
      ctx.changes.push(`Gained: ${itemName(plan, e.give.item)}`);
      pushEvent(ctx, 'item', `${charName(plan, state, e.give.who)} gained ${itemName(plan, e.give.item)}`, false, true);
    }
  } else if ('take' in e) {
    const inv = state.inventory[e.take.who] ?? [];
    if (inv.includes(e.take.item)) {
      state.inventory[e.take.who] = inv.filter((i) => i !== e.take.item);
      ctx.changes.push(`Lost: ${itemName(plan, e.take.item)}`);
      pushEvent(ctx, 'item', `${charName(plan, state, e.take.who)} lost ${itemName(plan, e.take.item)}`, false, true);
    }
  } else if ('move' in e) {
    state.locations[state.control] = e.move;
  } else if ('place' in e) {
    state.locations[e.place.who] = e.place.location;
  } else if ('learn' in e) {
    const ch = state.characters[e.learn.who];
    if (ch) {
      const existing = ch.knowledge.find((k) => k.fact === e.learn.fact);
      if (!existing) {
        ch.knowledge.push({
          fact: e.learn.fact, kind: e.learn.kind, summary: e.learn.summary, turn: state.turn,
          ...(e.learn.source !== undefined ? { source: e.learn.source } : {}),
          ...(e.learn.certainty !== undefined ? { certainty: e.learn.certainty } : {}),
          ...(e.learn.view !== undefined ? { view: e.learn.view } : {}),
          ...(e.learn.beliefState !== undefined ? { beliefState: e.learn.beliefState } : {}),
          ...(e.learn.secret !== undefined ? { secret: e.learn.secret } : {}),
          ...(e.learn.revealed !== undefined ? { revealed: e.learn.revealed } : {}),
          ...(e.learn.aboutEventId !== undefined ? { aboutEventId: e.learn.aboutEventId } : {}),
          ...(e.learn.corroborated !== undefined ? { corroborated: e.learn.corroborated } : {}),
          ...(e.learn.supports !== undefined ? { supports: e.learn.supports } : {}),
          ...(e.learn.context !== undefined ? { context: e.learn.context } : {}),
        });
        const isActor = e.learn.who === 'boy' || e.learn.who === 'veteran';
        pushEvent(ctx, 'knowledge', `${ch.name} ${e.learn.kind === 'witnessed' ? 'witnessed' : e.learn.kind === 'hearsay' ? 'heard' : 'privately knows'}: ${e.learn.summary}`, false, isActor && !e.learn.secret);
      } else {
        // Allow upgrading hearsay -> witnessed or updating epistemic beliefState/corroborated cleanly.
        if (existing.kind === 'hearsay' && e.learn.kind === 'witnessed') {
          existing.kind = 'witnessed';
          existing.summary = e.learn.summary;
          existing.turn = state.turn;
        }
        if (e.learn.certainty !== undefined) existing.certainty = e.learn.certainty;
        if (e.learn.beliefState !== undefined) existing.beliefState = e.learn.beliefState;
        if (e.learn.corroborated !== undefined) existing.corroborated = e.learn.corroborated;
        if (e.learn.revealed !== undefined) existing.revealed = e.learn.revealed;
        if (e.learn.view !== undefined) existing.view = e.learn.view;
      }
    }
  } else if ('faction' in e) {
    const f = state.factions[e.faction.id];
    const name = POWER_NAME[e.faction.id];
    if (e.faction.standing) f.standing += e.faction.standing;
    if (e.faction.attention) {
      const before = f.attention;
      f.attention += e.faction.attention;
      if (before < 1 && f.attention >= 1) ctx.changes.push(`Noticed by ${name}`);
    }
    if (e.faction.pact !== undefined && e.faction.pact !== f.pact) {
      f.pact = e.faction.pact;
      ctx.changes.push(f.pact ? `Bargain struck with ${name}` : `Bargain with ${name} broken`);
      pushEvent(ctx, 'faction', f.pact ? `A bargain was struck with ${name}` : `The bargain with ${name} was broken`, true, true);
    }
    if (e.faction.hostile !== undefined && e.faction.hostile !== f.hostile) {
      f.hostile = e.faction.hostile;
      ctx.changes.push(f.hostile ? `Hostile: ${name}` : `No longer hostile: ${name}`);
      pushEvent(ctx, 'faction', f.hostile ? `Hostility from ${name}` : `Hostility from ${name} set aside`, true, true);
    }
    if (e.faction.gift && !f.gifts.includes(e.faction.gift)) f.gifts.push(e.faction.gift);
    if (e.faction.revokeGift) f.gifts = f.gifts.filter((g) => g !== e.faction.revokeGift);
    if (e.faction.reconciled !== undefined) f.reconciled = e.faction.reconciled;
  } else if ('deed' in e) {
    const because = e.deed.because ?? ctx.because;
    state.deeds.push({
      kind: e.deed.kind,
      summary: e.deed.summary,
      turn: state.turn,
      actor: ctx.actor ?? state.control,
      ...(because ? { because } : {}),
    });
    pushEvent(ctx, 'deed', `${cap(e.deed.kind)}: ${e.deed.summary}`, true, true, because ? { because } : undefined);
  } else if ('character' in e) {
    const c = e.character;
    let ch = state.characters[c.id];
    if (!ch) {
      // Introducing a character is not a status change; no event.
      const def = plan.characters.find((d) => d.id === c.id);
      ch = state.characters[c.id] = { id: c.id, name: def?.name ?? c.id, status: c.status ?? 'present', disposition: 0, knowledge: [] };
      seedPlanState(ch, def);
    } else if (c.status && c.status !== ch.status) {
      // Meeting someone the story kept offstage ("unknown" to "present") is an introduction too, not a change of fate.
      const met = ch.status === 'unknown' && c.status === 'present';
      ch.status = c.status;
      if (!met) {
        ctx.changes.push(`${ch.name}: ${statusWord(c.status)}`);
        pushEvent(ctx, 'character', `${ch.name} is ${statusWord(c.status)}`, ['lost', 'missing', 'separated', 'bound'].includes(c.status), true);
      }
    }
    if (c.location !== undefined) ch.location = c.location;
    if (c.disposition) ch.disposition += c.disposition;
  } else if ('clock' in e) {
    const cur = state.clocks[e.clock.id] ?? 0;
    state.clocks[e.clock.id] = e.clock.set !== undefined ? e.clock.set : cur + (e.clock.delta ?? 0);
    if (e.clock.delta && e.clock.delta > 0) pushEvent(ctx, 'clock', `Time bought on ${e.clock.id} (+${e.clock.delta})`, false, false);
  } else if ('phase' in e) {
    enterPhase(ctx, e.phase);
  } else if ('control' in e) {
    state.control = e.control;
  } else if ('ability' in e) {
    const existing = state.abilities.find((a) => a.who === e.ability.who && a.id === e.ability.id);
    if (!existing) {
      const hasMeta =
        e.ability.kind !== undefined ||
        e.ability.revocable !== undefined ||
        e.ability.usesRemaining !== undefined ||
        e.ability.expiresAfterChapter !== undefined ||
        e.ability.rank !== undefined ||
        e.ability.learnedFrom !== undefined;
      state.abilities.push({
        ...e.ability,
        ...(hasMeta ? { acquiredTurn: state.turn } : {}),
      });
      ctx.changes.push(`Ability: ${abilityName(e.ability.id)}`);
      pushEvent(ctx, 'ability', `${charName(plan, state, e.ability.who)} gained ${abilityName(e.ability.id)} (${e.ability.source})`, true, true);
    } else if (e.ability.rank !== undefined && e.ability.rank > (existing.rank ?? 1)) {
      existing.rank = e.ability.rank;
      ctx.changes.push(`Mastery: ${abilityName(e.ability.id)} (Rank ${e.ability.rank})`);
    }
  } else if ('loseAbility' in e) {
    const before = state.abilities.length;
    state.abilities = state.abilities.filter((a) => !(a.who === e.loseAbility.who && a.id === e.loseAbility.id));
    if (state.abilities.length !== before) ctx.changes.push(`Lost ability: ${abilityName(e.loseAbility.id)}`);
  } else if ('spendAbility' in e) {
    const a = state.abilities.find((x) => x.who === e.spendAbility.who && x.id === e.spendAbility.id);
    if (a && a.usesRemaining !== undefined) {
      a.usesRemaining = Math.max(0, a.usesRemaining - (e.spendAbility.amount ?? 1));
    }
  } else if ('revokePatron' in e) {
    const { id, reason, echoAbility } = e.revokePatron;
    const who = e.revokePatron.who ?? 'boy';
    const f = state.factions[id];
    const name = POWER_NAME[id];
    f.revoked = true;
    f.ruptures = (f.ruptures ?? 0) + 1;
    f.pact = false;
    f.gifts = [];
    // Strip every revocable/non-mortal ability granted by this patron while preserving 100% of mortal techniques.
    state.abilities = state.abilities.filter((a) => {
      if (a.source !== id) return true;
      return a.kind === 'technique' && a.revocable === false;
    });
    const growth = (state.growth ??= { severanceMarks: [], interActChoices: [] });
    const mark = `${id}:${reason}`;
    if (!growth.severanceMarks.includes(mark)) growth.severanceMarks.push(mark);
    ctx.changes.push(`Patron withdrawn: ${name}`);
    pushEvent(
      ctx,
      'faction',
      `What ${name} lent was withdrawn (${reason})`,
      true,
      true,
      { ...(ctx.because ? { because: ctx.because } : {}), factId: `revoked:${id}` },
    );
    if (echoAbility && !state.abilities.some((a) => a.who === who && a.id === echoAbility)) {
      state.abilities.push({
        who,
        id: echoAbility,
        source: 'mortal',
        kind: 'technique',
        revocable: false,
        acquiredTurn: state.turn,
      });
      ctx.changes.push(`Ability: ${abilityName(echoAbility)}`);
      pushEvent(ctx, 'ability', `${charName(plan, state, who)} kept mortal steadiness: ${abilityName(echoAbility)}`, true, true);
    }
  } else if ('reputation' in e) {
    const repMap = (state.reputation ??= {});
    const rep = (repMap[e.reputation.region] ??= { standing: 0, tags: [] });
    if (e.reputation.delta) rep.standing = clamp(rep.standing + e.reputation.delta, -3, 3);
    if (e.reputation.addTag && !rep.tags.includes(e.reputation.addTag)) rep.tags.push(e.reputation.addTag);
    if (e.reputation.removeTag) rep.tags = rep.tags.filter((t) => t !== e.reputation.removeTag);
  } else if ('promise' in e) {
    const p = e.promise;
    const because = p.because ?? ctx.because;
    const existing = state.promises.find((x) => x.id === p.id);
    if (existing) {
      if (existing.status !== p.status) {
        existing.status = p.status;
        if (because) existing.because = because;
        if (!p.quiet) ctx.changes.push(`Promise ${p.status}: ${existing.summary}`);
        pushEvent(ctx, 'promise', `Promise ${p.status}: ${existing.summary}`, true, true, because ? { because } : undefined);
      }
    } else {
      // Only the record's own fields: quiet and payoff describe the effect, not the promise.
      state.promises.push({
        id: p.id,
        by: p.by,
        to: p.to,
        summary: p.summary,
        status: p.status,
        turn: state.turn,
        ...(because ? { because } : {}),
      });
      if (!p.quiet) ctx.changes.push(p.status === 'made' ? `Promise made: ${p.summary}` : `Promise ${p.status}: ${p.summary}`);
      pushEvent(ctx, 'promise', `Promise ${p.status} to ${charName(plan, state, p.to)}: ${p.summary}`, true, true, because ? { because } : undefined);
    }
  } else if ('reveal' in e) {
    state.flags[`seen:${e.reveal}`] = true;
  } else if ('checkpoint' in e) {
    if (!state.checkpoints.includes(e.checkpoint)) state.checkpoints.push(e.checkpoint);
  } else if ('event' in e) {
    if (e.event.factId && !e.event.reserved) assertNotReserved(e.event.factId, 'event effect');
    const loc = e.event.location;
    const witnesses = e.event.witnesses ?? (loc ? coLocatedWitnesses(state, loc) : undefined);
    const because = e.event.because ?? ctx.because;
    const meta: EventMeta = {
      ...(because ? { because } : {}),
      ...(e.event.factId ? { factId: e.event.factId } : {}),
      ...(e.event.reserved !== undefined ? { reserved: e.event.reserved } : {}),
      ...(loc ? { location: loc } : {}),
      ...(e.event.participants ? { participants: e.event.participants } : {}),
      ...(witnesses ? { witnesses } : {}),
      ...(e.event.encounterId ? { encounterId: e.event.encounterId } : {}),
    };
    pushEvent(ctx, 'note', e.event.summary, e.event.pivotal ?? false, true, Object.keys(meta).length ? meta : undefined);
  } else if ('entityState' in e) {
    const map = (state.entityStates ??= {});
    const ent = (map[e.entityState.id] ??= {});
    if (e.entityState.value === null) delete ent[e.entityState.key];
    else ent[e.entityState.key] = e.entityState.value;
  } else if ('worldMark' in e) {
    const marks = (state.worldMarks ??= []);
    if (e.worldMark.remove) {
      state.worldMarks = marks.filter((m) => m !== e.worldMark.id);
    } else if (!marks.includes(e.worldMark.id)) {
      marks.push(e.worldMark.id);
    }
  } else if ('owner' in e) {
    const owners = (state.owners ??= {});
    if (e.owner.party === null) delete owners[e.owner.target];
    else owners[e.owner.target] = e.owner.party;
  } else if ('encounter' in e) {
    const encs = (state.encounters ??= {});
    const cur = (encs[e.encounter.id] ??= { id: e.encounter.id, manner: [], arenaDamageFlags: [], turn: state.turn });
    if (e.encounter.initiation !== undefined) cur.initiation = e.encounter.initiation;
    if (e.encounter.outcome !== undefined) cur.outcome = e.encounter.outcome;
    if (e.encounter.resolutionKind !== undefined) cur.resolutionKind = e.encounter.resolutionKind;
    if (e.encounter.engaged !== undefined) cur.engaged = e.encounter.engaged;
    if (e.encounter.manner) {
      for (const m of e.encounter.manner) if (!cur.manner.includes(m)) cur.manner.push(m);
    }
    if (e.encounter.addDamageFlag && !cur.arenaDamageFlags.includes(e.encounter.addDamageFlag)) {
      cur.arenaDamageFlags.push(e.encounter.addDamageFlag);
    }
    cur.turn = state.turn;
    if (e.encounter.outcome) {
      pushEvent(
        ctx,
        'note',
        `Encounter ${e.encounter.id} resolved (${e.encounter.outcome})`,
        true,
        true,
        { encounterId: e.encounter.id, location: controlledLocation(state), witnesses: coLocatedWitnesses(state, controlledLocation(state)) },
      );
    }
  } else if ('relation' in e) {
    const ch = state.characters[e.relation.who];
    if (ch) {
      if (e.relation.trust !== undefined || e.relation.respect !== undefined) {
        const axes = (ch.axes ??= { trust: 0, respect: 0 });
        if (e.relation.trust !== undefined) axes.trust = clamp(axes.trust + e.relation.trust, -5, 5);
        if (e.relation.respect !== undefined) axes.respect = clamp(axes.respect + e.relation.respect, -5, 5);
      }
      if (e.relation.stance !== undefined) ch.stance = e.relation.stance;
      if (e.relation.companionActive !== undefined || e.relation.refusing !== undefined) {
        const comp = (ch.companion ??= { active: true });
        if (e.relation.companionActive !== undefined) comp.active = e.relation.companionActive;
        if (e.relation.refusing === null) delete comp.refusing;
        else if (e.relation.refusing !== undefined) comp.refusing = e.relation.refusing;
      }
    }
  } else if ('grievance' in e) {
    const ch = state.characters[e.grievance.who];
    if (ch) {
      const list = (ch.grievances ??= []);
      const existing = list.find((g) => g.id === e.grievance.id);
      if (existing) {
        if (e.grievance.settle) existing.settled = true;
        if (e.grievance.summary) existing.summary = e.grievance.summary;
      } else if (!e.grievance.settle) {
        list.push({
          id: e.grievance.id,
          summary: e.grievance.summary ?? e.grievance.id,
          severity: e.grievance.severity ?? 'minor',
          settled: false,
          turn: state.turn,
          ...(e.grievance.hidden ? { hidden: true } : {}),
          ...(e.grievance.secretFact ? { secretFact: e.grievance.secretFact } : {}),
        });
      }
    }
  } else if ('obligation' in e) {
    const holder = state.characters[e.obligation.creditor] ?? state.characters[e.obligation.debtor];
    if (holder) {
      const list = (holder.obligations ??= []);
      const existing = list.find((o) => o.id === e.obligation.id);
      if (existing) existing.status = e.obligation.status;
      else list.push({ ...e.obligation, turn: state.turn });
    }
  } else if ('project' in e) {
    const ch = state.characters[e.project.who];
    if (ch) {
      assertNotReserved(e.project.id, 'project effect');
      const cur = (ch.project ??= { id: e.project.id, stage: 0, maxStage: e.project.maxStage ?? 2 });
      cur.id = e.project.id;
      if (e.project.label !== undefined) cur.label = e.project.label;
      if (e.project.maxStage !== undefined) cur.maxStage = e.project.maxStage;
      if (e.project.setStage !== undefined) cur.stage = clamp(e.project.setStage, 0, cur.maxStage);
      else if (e.project.delta !== undefined) cur.stage = clamp(cur.stage + e.project.delta, 0, cur.maxStage);
      if (e.project.blockedBy !== undefined) cur.blockedBy = e.project.blockedBy;
      if (e.project.hidden !== undefined) cur.hidden = e.project.hidden;
      if (e.project.secretFact !== undefined) cur.secretFact = e.project.secretFact;
    }
  } else if ('npcPlan' in e) {
    const ch = state.characters[e.npcPlan.who];
    if (ch) applyNpcPlan(ch, e.npcPlan);
  } else if ('revealSecret' in e) {
    const ch = state.characters[e.revealSecret.who];
    const entry = ch?.knowledge.find((k) => k.fact === e.revealSecret.fact);
    if (entry) {
      entry.revealed = true;
      revealSupported(state, entry.fact);
    }
  } else if ('advancePeriod' in e) {
    runWorldTimeAdvance(ctx, e.advancePeriod.steps ?? 1, e.advancePeriod.runAutonomy !== false);
  } else if ('advanceTime' in e) {
    runWorldTimeAdvance(ctx, e.advanceTime.periods, e.advanceTime.runAutonomy !== false);
  } else if ('fact' in e) {
    if (!e.fact.reserved) assertNotReserved(e.fact.id, 'fact effect');
    const facts = (state.facts ??= {});
    if (e.fact.value === null) {
      delete facts[e.fact.id];
    } else {
      facts[e.fact.id] = {
        value: e.fact.value,
        tier: 'world',
        since: { revisionTurn: state.turn },
        eventSeq: ctx.events.length,
      };
    }
  } else if ('agenda' in e) {
    assertNotReserved(e.agenda.id, 'agenda effect');
    for (const step of e.agenda.steps) {
      if (step.factId) assertNotReserved(step.factId, `agenda step ${step.id}`);
    }
    const agendas = (state.agendas ??= {});
    if (e.agenda.reset || !agendas[e.agenda.who]) {
      agendas[e.agenda.who] = {
        id: e.agenda.id,
        cursor: 0,
        steps: structuredClone(e.agenda.steps),
        status: 'active',
        thwartedSteps: [],
      };
    }
  } else if ('settlement' in e) {
    const map = (state.settlements ??= {});
    const s = (map[e.settlement.id] ??= {
      id: e.settlement.id,
      name: e.settlement.name ?? e.settlement.id,
      localStanding: 'steady',
      tradeLink: 'foot-only',
      facilities: {},
      notices: [],
      upkeepQueue: [],
    });
    if (e.settlement.name !== undefined) s.name = e.settlement.name;
    if (e.settlement.localStanding !== undefined) s.localStanding = e.settlement.localStanding;
    if (e.settlement.tradeLink !== undefined) s.tradeLink = e.settlement.tradeLink;
    if (e.settlement.menuTag !== undefined) s.menuTag = e.settlement.menuTag;
    if (e.settlement.facility) {
      const f = e.settlement.facility;
      s.facilities[f.id] = {
        id: f.id,
        name: f.name ?? s.facilities[f.id]?.name ?? f.id,
        status: f.status,
        ...(f.note !== undefined ? { note: f.note } : {}),
      };
      pushEvent(
        ctx,
        'note',
        `${s.name}: ${s.facilities[f.id]!.name} is now ${f.status}`,
        false,
        true,
        { location: s.id, ...(ctx.because ? { because: ctx.because } : {}) },
      );
    }
    if (e.settlement.addNotice) {
      const n = e.settlement.addNotice;
      s.notices = [...s.notices.filter((x) => x.id !== n.id), { ...n, turn: state.turn }];
    }
    if (e.settlement.removeNotice) {
      s.notices = s.notices.filter((x) => x.id !== e.settlement.removeNotice);
    }
    if (e.settlement.queueUpkeep) {
      const u = e.settlement.queueUpkeep;
      if (!s.upkeepQueue.some((x) => x.id === u.id)) s.upkeepQueue.push({ id: u.id, label: u.label, done: false });
    }
    if (e.settlement.completeUpkeep) {
      const item = s.upkeepQueue.find((x) => x.id === e.settlement.completeUpkeep);
      if (item) item.done = true;
    }
  } else if ('communityProject' in e) {
    const map = (state.communityProjects ??= {});
    const p = (map[e.communityProject.id] ??= {
      id: e.communityProject.id,
      settlementId: e.communityProject.settlementId,
      stage: 0,
      maxStage: e.communityProject.maxStage ?? 2,
      status: 'active',
    });
    if (e.communityProject.maxStage !== undefined) p.maxStage = e.communityProject.maxStage;
    if (e.communityProject.setStage !== undefined) p.stage = clamp(e.communityProject.setStage, 0, p.maxStage);
    else if (e.communityProject.delta !== undefined) p.stage = clamp(p.stage + e.communityProject.delta, 0, p.maxStage);
    if (e.communityProject.status !== undefined) p.status = e.communityProject.status;
    else if (p.stage >= p.maxStage) p.status = 'complete';
    if (e.communityProject.note !== undefined) p.note = e.communityProject.note;
    pushEvent(
      ctx,
      'note',
      `Community project ${p.id} at ${p.settlementId}: ${p.status} (${p.stage}/${p.maxStage})`,
      p.status === 'complete',
      true,
      { location: p.settlementId, ...(ctx.because ? { because: ctx.because } : {}) },
    );
  } else if ('timeline' in e) {
    state.timeline = advanceTimeline(state.timeline, e.timeline);
    if (e.timeline.interActChoice) {
      const growth = (state.growth ??= { severanceMarks: [], interActChoices: [] });
      if (!growth.interActChoices.includes(e.timeline.interActChoice)) {
        growth.interActChoices.push(e.timeline.interActChoice);
      }
    }
  } else if ('thread' in e) {
    assertThreadMutable(state, e.thread.id, e.thread.status, {
      nextLocked: e.thread.locked,
      hasResolvesWhen: e.thread.resolvesWhen !== undefined,
    });
    const map = (state.threads ??= {});
    const cur = (map[e.thread.id] ??= {
      id: e.thread.id,
      status: 'open',
      ...(RESERVED_FACT_IDS.has(e.thread.id) ? { locked: true } : {}),
      evidenceEvents: [],
    });
    if (e.thread.kind !== undefined) cur.kind = e.thread.kind;
    if (e.thread.status !== undefined) cur.status = e.thread.status;
    if (e.thread.locked !== undefined) cur.locked = e.thread.locked;
    if (e.thread.opens !== undefined) cur.opens = e.thread.opens;
    if (e.thread.resolvesWhen !== undefined) cur.resolvesWhen = e.thread.resolvesWhen;
    if (e.thread.summary !== undefined) cur.summary = e.thread.summary;
    if (e.thread.addEvidence && !cur.evidenceEvents.includes(e.thread.addEvidence)) {
      cur.evidenceEvents.push(e.thread.addEvidence);
    }
  } else if ('sealFinale' in e) {
    if (state.finaleSeal) throw new ImmutableFinaleError();
    const composed = composeEnding(state, e.sealFinale);
    state.finaleSeal = structuredClone(composed.seal);
    ensureDefaultThreads(state);
    if (state.threads?.['corvan-fate']) {
      state.threads['corvan-fate'] = { ...state.threads['corvan-fate'], status: 'open', locked: true };
    }
    ctx.changes.push(`Finale sealed: ${composed.title}`);
    pushEvent(
      ctx,
      'chapter',
      `Finale sealed: ${composed.title} — ${composed.summary}`,
      true,
      true,
      ctx.because ? { because: ctx.because } : undefined,
    );
  } else if ('queueCallback' in e) {
    const q = (state.pendingCallbacks ??= []);
    if (!q.some((c) => c.id === e.queueCallback.id)) {
      q.push({
        id: e.queueCallback.id,
        sourceChapterId: state.chapterId,
        ...(e.queueCallback.factId ? { factId: e.queueCallback.factId } : {}),
        ...(e.queueCallback.promiseId ? { promiseId: e.queueCallback.promiseId } : {}),
        summary: e.queueCallback.summary,
        ...(e.queueCallback.triggerAct !== undefined ? { triggerAct: e.queueCallback.triggerAct } : {}),
        ...(e.queueCallback.expiresAfterAct !== undefined ? { expiresAfterAct: e.queueCallback.expiresAfterAct } : {}),
        priority: e.queueCallback.priority ?? 0,
        delivered: false,
      });
    }
  } else if ('deliverCallback' in e) {
    const item = state.pendingCallbacks?.find((c) => c.id === e.deliverCallback.id);
    if (item) item.delivered = true;
  }
}

/**
 * One action that hands an item from one character to another reads "Gained: X; Lost: X", which tells the
 * player nothing about who holds it. Such a pair becomes a single "Passed on: X" line.
 */
export function tidyChanges(changes: string[]): string[] {
  const lost = new Set(changes.filter((c) => c.startsWith('Lost: ')).map((c) => c.slice(6)));
  const passed = new Set(changes.filter((c) => c.startsWith('Gained: ') && lost.has(c.slice(8))).map((c) => c.slice(8)));
  if (passed.size === 0) return changes;
  const out: string[] = [];
  for (const c of changes) {
    const item = c.startsWith('Gained: ') ? c.slice(8) : c.startsWith('Lost: ') ? c.slice(6) : undefined;
    if (item === undefined || !passed.has(item)) out.push(c);
    else if (c.startsWith('Gained: ')) out.push(`Passed on: ${item}`);
  }
  return out;
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
export function statusWord(s: string): string {
  return ({ present: 'present', safe: 'safe', wounded: 'wounded', lost: 'lost', missing: 'missing', separated: 'separated', bound: 'bound to the lantern-bearer', unknown: 'fate unknown' } as Record<string, string>)[s] ?? s;
}
export function abilityName(id: string): string {
  return id.split('-').map(cap).join(' ');
}

export function enterPhase(ctx: EffectContext, phaseId: string): void {
  const phase = ctx.plan.phases.find((p) => p.id === phaseId);
  if (!phase) throw new Error(`Unknown phase ${phaseId}`);
  ctx.state.phase = phase.id;
  ctx.state.control = phase.control;
  if (phase.clock) ctx.state.clocks[phase.clock.id] = phase.clock.start;
  const marker = `phase:${phase.id}`;
  if (!ctx.state.checkpoints.includes(marker)) ctx.state.checkpoints.push(marker);
  ctx.phaseIntros.push({ text: phase.intro, phase: phase.id, ...(phase.fade ? { fade: phase.fade } : {}) });
  pushEvent(ctx, 'phase', `Phase: ${phase.title}`, true, true);
}

// ---------------------------------------------------------------------------
// Chapter entry and the blank campaign
// ---------------------------------------------------------------------------
export function blankState(seed: number, protagonist: Protagonist = DEFAULT_PROTAGONIST): CampaignState {
  return {
    schemaVersion: SCHEMA_VERSION,
    protagonist: structuredClone(protagonist),
    art: {},
    chapterId: '',
    phase: '',
    control: 'boy',
    locations: {},
    flags: {},
    inventory: { boy: [], veteran: [] },
    abilities: [],
    characters: {},
    factions: {
      host: { standing: 0, attention: 0, pact: false, hostile: false, gifts: [] },
      hollow: { standing: 0, attention: 0, pact: false, hostile: false, gifts: [] },
    },
    deeds: [],
    promises: [],
    clocks: {},
    done: [],
    turn: 0,
    rng: seed,
    rolls: [],
    completed: [],
    checkpoints: [],
    history: [],
  };
}

export interface Resolution {
  state: CampaignState;
  outcomes: ResolvedOutcome[];
  events: GameEvent[];
}

// ---------------------------------------------------------------------------
// The scene on screen: the player sees a place's description only in the
// transcript, so whatever part of it is new after a turn is shown as its own
// outcome (affordanceId `scene:<location>`). A new phase, a new place or a new
// controlled actor shows the whole description; otherwise only the paragraphs
// that changed. Paragraphs this turn's outcomes already said are not repeated.
// ---------------------------------------------------------------------------
const paragraphs = (text: string): string[] => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

export function sceneOutcome(plan: ChapterPlan, prev: CampaignState | undefined, state: CampaignState, outcomes: ResolvedOutcome[]): ResolvedOutcome | undefined {
  if (reachedTerminal(plan, state)) return undefined;
  const locId = controlledLocation(state);
  const loc = plan.locations.find((l) => l.id === locId);
  if (!loc) return undefined;
  const fresh = !prev || prev.phase !== state.phase || prev.control !== state.control || controlledLocation(prev) !== locId;
  const before = new Set(fresh ? [] : paragraphs(currentDescription(loc.descriptions, prev!, plan)));
  const said = new Set(outcomes.flatMap((o) => paragraphs(o.text)));
  const shown = paragraphs(currentDescription(loc.descriptions, state, plan)).filter((p) => !before.has(p) && !said.has(p));
  if (shown.length === 0) return undefined;
  return { affordanceId: `scene:${locId}`, status: 'success', text: shown.join('\n\n'), major: false, facts: [], changes: [] };
}

/** True for outcomes that are authored scene-setting rather than the result of an action: phase intros and scene text. */
export const isSceneSetting = (o: { affordanceId: string }): boolean => o.affordanceId.startsWith('phase:') || o.affordanceId.startsWith('scene:');

export function enterChapter(prev: CampaignState, plan: ChapterPlan, rules: AllegianceRules = DEFAULT_RULES): Resolution {
  const state = clone(prev);
  state.chapterId = plan.id;
  state.locations = { ...state.locations, ...plan.start.locations };
  state.done = [];
  state.clocks = {};
  ensureDefaultThreads(state);
  // Clear chapter-scoped lent boons and refresh active covenant charges on chapter entry (D-07, D-07a).
  state.abilities = state.abilities
    .filter((a) => !a.expiresAfterChapter)
    .map((a) =>
      a.kind === 'covenant' && a.usesRemaining !== undefined
        ? { ...a, usesRemaining: rules.revocation?.covenantChargesPerChapter ?? 1 }
        : a,
    );
  const ctx: EffectContext = { plan, state, events: [], changes: [], phaseIntros: [] };
  // Characters carried over from an earlier chapter or save get the plan state this chapter's definitions start with; new ones are seeded as they are introduced.
  for (const def of plan.characters) {
    const ch = state.characters[def.id];
    if (ch) seedPlanState(ch, def);
  }
  for (const e of plan.setup) applyEffect(ctx, e);
  revealDueSecrets(ctx);
  pushEvent(ctx, 'chapter', `Chapter begins: ${plan.title}`, true, true);
  enterPhase(ctx, plan.start.phase);
  const outcomes: ResolvedOutcome[] = ctx.phaseIntros.map((i) => ({
    affordanceId: `phase:${i.phase}`, status: 'success', text: i.text, major: true, facts: [], changes: [], ...(i.fade ? { fade: i.fade } : {}),
  }));
  const scene = sceneOutcome(plan, undefined, state, outcomes);
  if (scene) outcomes.push(scene);
  return { state, outcomes, events: ctx.events };
}

// ---------------------------------------------------------------------------
// Turn resolution
// ---------------------------------------------------------------------------
export function renderText(plan: ChapterPlan, state: CampaignState, a: AffordanceDef, text: string): string {
  if (text === '$feature') {
    const f = plan.features.find((x) => x.id === a.target);
    return f ? currentDescription(f.descriptions, state, plan) : 'You see nothing remarkable.';
  }
  if (text === '$location') {
    const l = plan.locations.find((x) => x.id === a.target);
    return l ? currentDescription(l.descriptions, state, plan) : 'You look around.';
  }
  return text;
}

/** The authored modifier, plus Aren's attribute bonus when Aren makes the check. */
export function checkModifier(state: CampaignState, check: NonNullable<AffordanceDef['check']>): number {
  const bonus = check.attr && state.control === 'boy' ? attrBonus(state.protagonist.attributes[check.attr]) : 0;
  return check.modifier + bonus;
}

export interface ResolveOptions {
  /** Validation only: explore a check's success and failure branches. */
  forceRoll?: 'success' | 'failure';
  rules?: AllegianceRules;
  travelGraph?: TravelGraph;
  /** Optional stepWorld override (used for fault-injection tests). */
  stepWorld?: WorldStepper;
}

export function resolveActions(
  plan: ChapterPlan,
  prev: CampaignState,
  actionIds: string[],
  opts: ResolveOptions = {},
): Resolution {
  const state = clone(prev);
  state.turn += 1;
  const ctx: EffectContext = { plan, state, events: [], changes: [], phaseIntros: [], travelGraph: opts.travelGraph, stepWorld: opts.stepWorld };
  const outcomes: ResolvedOutcome[] = [];
  const phaseAtStart = state.phase;
  let spentTime = false;

  const clockAtStart = plan.phases.find((p) => p.id === phaseAtStart)?.clock;
  const clockBefore = clockAtStart ? state.clocks[clockAtStart.id] : undefined;

  for (const id of actionIds) {
    const actor = state.control;
    ctx.actor = actor;
    ctx.because = id;
    const a = findAffordance(plan, id);
    if (!a || !isAvailable(plan, state, a)) {
      outcomes.push({ affordanceId: id, status: 'blocked', text: 'That is not possible here and now.', major: false, facts: [], changes: [] });
      pushEvent(ctx, 'blocked', `Unavailable action ${id}`, false, false);
      continue;
    }
    if (!evaluate(a.requires, state, plan)) {
      outcomes.push({
        affordanceId: a.id, status: 'blocked', text: a.blocked ?? 'You try, but it does not work.', major: false,
        facts: [], changes: [], npc: a.npc,
      });
      pushEvent(ctx, 'blocked', `Attempted ${a.id} without its prerequisites`, false, false);
      continue;
    }
    ctx.changes = [];
    let status: ResolvedOutcome['status'] = 'success';
    let text = renderText(plan, state, a, a.variants?.length ? pickVariant([...a.variants, { text: a.text }], state, plan) : a.text);
    let roll: Roll | undefined;
    if (a.check) {
      const r = nextRandom(state.rng);
      state.rng = r.rng;
      const value = opts.forceRoll === 'success' ? 20 : opts.forceRoll === 'failure' ? 1 : 1 + Math.floor(r.value * 20);
      const modifier = checkModifier(state, a.check);
      const success = value + modifier >= a.check.dc;
      roll = { turn: state.turn, label: a.check.label, value, modifier, dc: a.check.dc, success };
      state.rolls.push(roll);
      pushEvent(ctx, 'roll', `${a.check.label}: ${value}${modifier >= 0 ? '+' : ''}${modifier} vs ${a.check.dc} — ${success ? 'success' : 'failure'}`, false, false);
      if (!success) {
        status = 'failed';
        text = a.check.failText;
        for (const e of a.check.failEffects) applyEffect(ctx, e);
      }
    }
    // A failed check still commits the action's core consequences only when
    // the author listed them under failEffects; success applies effects.
    if (status === 'success') for (const e of a.effects) applyEffect(ctx, e);
    // Arriving somewhere shows it, as it stands after the move.
    if (status === 'success' && a.verb === 'go' && a.id.startsWith('go:')) {
      const dest = plan.locations.find((l) => l.id === a.target);
      if (dest && controlledLocation(state) === dest.id) text = `${text}\n\n${currentDescription(dest.descriptions, state, plan)}`;
    }
    if (!state.done.includes(a.id)) state.done.push(a.id);
    if (!isFreeAction(a)) spentTime = true;
    pushEvent(ctx, 'action', `${state.characters[actor]?.name ?? actor}: ${a.label}${status === 'failed' ? ' (failed)' : ''}`, false, true);
    outcomes.push({
      affordanceId: a.id, status, text, major: a.major, facts: a.facts, changes: tidyChanges(ctx.changes), npc: a.npc, roll, ...(a.secretFact ? { secretFact: a.secretFact } : {}),
    });
    for (const intro of ctx.phaseIntros.splice(0)) {
      outcomes.push({ affordanceId: `phase:${intro.phase}`, status: 'success', text: intro.text, major: true, facts: [], changes: [], ...(intro.fade ? { fade: intro.fade } : {}) });
    }
    if (state.phase !== phaseAtStart) break; // a phase change ends the turn
  }

  // Phase clocks tick once per turn that spent time (not for blocked attempts
  // or free looks), and never on the turn a phase begins.
  // What follows is not any one actor's action.
  ctx.actor = undefined;
  ctx.because = undefined;
  if (state.phase === phaseAtStart && spentTime) tickClock(ctx, outcomes);
  if (state.phase === phaseAtStart && clockAtStart && clockBefore !== undefined) fireWarnings(ctx, clockAtStart, clockBefore, outcomes);
  applyAllegiance(ctx, opts.rules ?? DEFAULT_RULES, outcomes);
  revealDueSecrets(ctx);
  evaluateThreadResolutions(ctx);
  checkTerminals(ctx);
  const scene = sceneOutcome(plan, prev, state, outcomes);
  if (scene) outcomes.push(scene);
  return { state, outcomes, events: ctx.events };
}

// ---------------------------------------------------------------------------
// Allegiance: provisional, configurable thresholds (content/anchors/rules.json
// mirrors these defaults). Repeated acceptance raises standing; standing earns
// a conditional gift and then an adviser; a pact makes the other side hostile.
// ---------------------------------------------------------------------------
export interface AllegianceRules {
  adviserAtStanding: number;
  opposingHostileOnPact: boolean;
  advisers: Record<FactionId, { id: string; name: string }>;
  revocation?: {
    covenantChargesPerChapter: number;
    allowOneTimeReconciliation: boolean;
  };
}

export const DEFAULT_RULES: AllegianceRules = {
  adviserAtStanding: 4,
  opposingHostileOnPact: true,
  advisers: {
    host: { id: 'adviser-host', name: 'the silver stranger' },
    hollow: { id: 'adviser-hollow', name: 'the lantern-bearer' },
  },
};

function applyAllegiance(ctx: EffectContext, rules: AllegianceRules, outcomes: ResolvedOutcome[]) {
  const { state } = ctx;
  for (const id of ['host', 'hollow'] as FactionId[]) {
    const f = state.factions[id];
    const other = state.factions[id === 'host' ? 'hollow' : 'host'];
    const before = ctx.changes.length;
    if (rules.opposingHostileOnPact && f.pact && !other.hostile) {
      applyEffect(ctx, { faction: { id: id === 'host' ? 'hollow' : 'host', hostile: true } });
    }
    const flag = `adviser:${id}`;
    if (f.standing >= rules.adviserAtStanding && !state.flags[flag]) {
      state.flags[flag] = true;
      const adv = rules.advisers[id];
      pushEvent(ctx, 'faction', `An adviser sent by ${POWER_NAME[id]}: ${adv.name}`, true, true);
      ctx.changes.push(`Adviser: ${adv.name} (${POWER_NAME[id]})`);
    }
    const added = ctx.changes.slice(before);
    if (added.length) {
      const last = outcomes[outcomes.length - 1];
      if (last) last.changes.push(...added);
    }
  }
}

function tickClock(ctx: EffectContext, outcomes: ResolvedOutcome[]) {
  const { plan, state } = ctx;
  const phase = plan.phases.find((p) => p.id === state.phase);
  if (!phase?.clock) return;
  const firedFlag = `clock:${phase.clock.id}:fired`;
  if (state.flags[firedFlag]) return;
  const v = (state.clocks[phase.clock.id] ?? phase.clock.start) - 1;
  state.clocks[phase.clock.id] = v;
  if (v > 0) return;
  state.flags[firedFlag] = true;
  ctx.changes = [];
  pushEvent(ctx, 'clock', `${phase.title}: time ran out`, true, true);
  for (const e of phase.clock.onZero) applyEffect(ctx, e);
  outcomes.push({ affordanceId: `clock:${phase.clock.id}`, status: 'success', text: phase.clock.zeroText, major: true, facts: [], changes: [...ctx.changes] });
  for (const intro of ctx.phaseIntros.splice(0)) {
    outcomes.push({ affordanceId: `phase:${intro.phase}`, status: 'success', text: intro.text, major: true, facts: [], changes: [], ...(intro.fade ? { fade: intro.fade } : {}) });
  }
}

/**
 * Clock warnings are judged over the whole turn: the clock's value when the turn
 * began against its value now, after every `clock` effect and the tick. Each
 * warning the clock crossed (before > at >= after) fires, highest first, so a
 * multi-tick action cannot jump over one. A clock that has run out has already
 * shown its zero text, so nothing else is said.
 */
function fireWarnings(ctx: EffectContext, clock: NonNullable<ChapterPlan['phases'][number]['clock']>, before: number, outcomes: ResolvedOutcome[]) {
  const { state } = ctx;
  if (!clock.warnings?.length || state.flags[`clock:${clock.id}:fired`]) return;
  const after = state.clocks[clock.id];
  if (after === undefined || after <= 0) return;
  const crossed = clock.warnings.filter((w) => before > w.at && w.at >= after).sort((x, y) => y.at - x.at);
  for (const w of crossed) {
    outcomes.push({ affordanceId: `clock:${clock.id}:warning:${w.at}`, status: 'success', text: w.text, major: true, facts: [], changes: [] });
  }
}

function evaluateThreadResolutions(ctx: EffectContext) {
  const threads = ctx.state.threads;
  if (!threads) return;
  for (const th of Object.values(threads)) {
    if (th.status !== 'open' || th.locked || th.id === 'corvan-fate' || RESERVED_FACT_IDS.has(th.id)) continue;
    if (th.resolvesWhen && evaluate(th.resolvesWhen, ctx.state, ctx.plan)) {
      th.status = 'resolved';
      pushEvent(ctx, 'note', `Thread resolved: ${th.summary ?? th.id}`, true, true, { factId: th.id });
    }
  }
}

function checkTerminals(ctx: EffectContext) {
  for (const t of ctx.plan.terminals) {
    if (ctx.state.completed.includes(t.id)) continue;
    if (evaluate(t.when, ctx.state, ctx.plan)) {
      ctx.state.completed.push(t.id);
      pushEvent(ctx, 'chapter', `Outcome reached: ${t.summary}`, true, true);
    }
  }
}

export function reachedTerminal(plan: ChapterPlan, state: CampaignState) {
  return plan.terminals.find((t) => state.completed.includes(t.id));
}

export function actorName(state: CampaignState, who: Actor) {
  return state.characters[who]?.name ?? who;
}
