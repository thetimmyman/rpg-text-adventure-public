/**
 * Deterministic bounded offscreen autonomy & world-clock catch-up
 *
 * Guarantees:
 *  - Pure & deterministic: zero I/O, zero wall-clock reads, zero LLM/network calls;
 *    any deterministic variation draws solely from `state.rng` (mulberry32).
 *  - Bounded: evaluates at most MAX_AUTONOMOUS_NPCS (4) active NPCs per tick and
 *    at most maxSteps total operations; exceeding the cap sets `deferredCatchup`
 *    instead of failing or blocking a committed turn.
 *  - Long-skip safe: skips longer than a full day (4 periods) coalesce into one
 *    bounded final-day cycle landing cleanly on the destination `worldTime`.
 *  - Thwarted-step safe: an agenda step, blocked project, or storm-blocked move
 *    whose precondition fails is explicitly recorded as `thwarted` with the NPC
 *    listed in `witnesses` — never silently dropped.
 *  - Canon-safe: enforces RESERVED_FACT_IDS firewall so offscreen ticks can never
 *    resolve Corvan's fate or other locked canon invariants.
 *  - Epistemic-safe: never reads `state.facts` directly into NPC knowledge;
 *    propagates only non-secret, public knowledge between co-located characters
 *    as uncorroborated `hearsay` with explicit `source`.
 */
import { z } from 'zod';
import type { CampaignState, ChapterPlan, Condition, GameEvent, WorldClock, WorldPeriod } from './schema';
import { isConcealed } from './concealment';
import { assertNotReserved, RESERVED_FACT_IDS } from './timeline';

export const WORLD_PERIODS: readonly WorldPeriod[] = ['dawn', 'day', 'evening', 'night'];
export const MAX_AUTONOMOUS_NPCS = 4;
export const DEFAULT_MAX_STEPS = 16;

/** Fact ids stepWorld records on a character for what they did, planned or were stopped from doing offscreen. */
export const OFFSCREEN_FACT = /^(?:thwarted:|agenda:|action:|kept:commitment:|missed:commitment:)/;

export const TravelNode = z.object({
  id: z.string(),
  name: z.string(),
  region: z.string(),
}).strict();

export const TravelEdge = z.object({
  from: z.string(),
  to: z.string(),
  days: z.number().int().min(1),
  exposedToStorm: z.boolean().default(false),
  cartPassable: z.boolean().default(true),
}).strict();

export const TravelGraph = z.object({
  version: z.number().int().min(1),
  source: z.string().optional(),
  nodes: z.array(TravelNode),
  edges: z.array(TravelEdge),
}).strict();
export type TravelGraph = z.infer<typeof TravelGraph>;

export const DEFAULT_WORLD_CLOCK: WorldClock = { day: 1, period: 'day' };

/** Monotonic period index for deterministic world-clock arithmetic. */
export function clockIndex(clock: WorldClock): number {
  return (clock.day - 1) * WORLD_PERIODS.length + WORLD_PERIODS.indexOf(clock.period);
}

/** Number of coarse world periods between `from` and `to` (clamped at 0). */
export function periodsBetween(from: WorldClock, to: WorldClock): number {
  return Math.max(0, clockIndex(to) - clockIndex(from));
}

/** Advance a coarse world clock by `steps` periods without ever touching wall-clock time. */
export function advanceWorldClock(prev: WorldClock | undefined, steps = 1): WorldClock {
  const cur = prev ?? DEFAULT_WORLD_CLOCK;
  const count = Math.max(0, Math.floor(steps));
  const startIdx = WORLD_PERIODS.indexOf(cur.period);
  const total = startIdx + count;
  return {
    day: cur.day + Math.floor(total / WORLD_PERIODS.length),
    period: WORLD_PERIODS[total % WORLD_PERIODS.length]!,
  };
}

/** Shortest travel days between two settlements in the travel graph, or undefined if blocked/unreachable. */
export function travelDaysBetween(
  graph: TravelGraph,
  from: string,
  to: string,
  opts: { stormActive?: boolean; needsCart?: boolean } = {},
): number | undefined {
  if (from === to) return 0;
  const dist = new Map<string, number>([[from, 0]]);
  const queue: string[] = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    const d = dist.get(cur)!;
    for (const edge of graph.edges) {
      if (opts.stormActive && edge.exposedToStorm) continue;
      if (opts.needsCart && !edge.cartPassable) continue;
      const next = edge.from === cur ? edge.to : edge.to === cur ? edge.from : undefined;
      if (!next) continue;
      const nd = d + edge.days;
      if (nd < (dist.get(next) ?? Infinity)) {
        dist.set(next, nd);
        queue.push(next);
      }
    }
  }
  return dist.get(to);
}

export interface AutonomyOptions {
  /** Number of coarse world periods to step (default 1 when not using from/to). */
  steps?: number;
  /** Optional regional travel graph for storm/distance checks. */
  travelGraph?: TravelGraph;
  /** Hard step cap protecting turn commit latency (Lane 8). */
  maxSteps?: number;
  /** Optional list of explicit reserved facts to guard beyond RESERVED_FACT_IDS. */
  reservedFacts?: ReadonlySet<string>;
  /** Optional full condition evaluator supplied by engine.ts (avoids circular imports). */
  evaluate?: (cond: Condition | undefined, state: CampaignState, plan?: ChapterPlan) => boolean;
}

export interface AutonomyResult {
  state: CampaignState;
  events: GameEvent[];
  deferred: boolean;
  coalesced: boolean;
  stepsExecuted: number;
}

const ACTIVE_STATUS = new Set(['present', 'safe']);

/** Pure mulberry32 PRNG step matching engine.ts `nextRandom` so stepWorld stays cycle-free. */
function stepRng(rng: number): { value: number; rng: number } {
  const nextState = (rng + 0x6d2b79f5) | 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, rng: nextState };
}

/** Fallback evaluator when stepWorld is invoked standalone without engine.ts's `evaluate`. */
function evalBasic(cond: Condition | undefined, state: CampaignState, plan?: ChapterPlan): boolean {
  if (!cond) return true;
  if ('all' in cond) return cond.all.every((c) => evalBasic(c, state, plan));
  if ('any' in cond) return cond.any.some((c) => evalBasic(c, state, plan));
  if ('not' in cond) return !evalBasic(cond.not, state, plan);
  if ('flag' in cond) {
    const v = state.flags[cond.flag];
    return cond.eq === undefined ? Boolean(v) : v === cond.eq;
  }
  if ('has' in cond) return (state.inventory[cond.has.who] ?? []).includes(cond.has.item);
  if ('entityState' in cond) {
    const val = state.entityStates?.[cond.entityState.id]?.[cond.entityState.key];
    if (cond.entityState.exists !== undefined) return (val !== undefined) === cond.entityState.exists;
    return cond.entityState.eq === undefined ? val !== undefined : val === cond.entityState.eq;
  }
  if ('owner' in cond) return state.owners?.[cond.owner.target] === cond.owner.party;
  if ('worldMark' in cond) return (state.worldMarks ?? []).includes(cond.worldMark);
  if ('fact' in cond) {
    const f = state.facts?.[cond.fact.id];
    if (cond.fact.exists !== undefined) return (f !== undefined) === cond.fact.exists;
    return cond.fact.eq === undefined ? f !== undefined : f?.value === cond.fact.eq;
  }
  if ('period' in cond) {
    const p = (state.worldTime ?? DEFAULT_WORLD_CLOCK).period;
    return Array.isArray(cond.period) ? cond.period.includes(p) : p === cond.period;
  }
  if ('status' in cond) {
    const s = state.characters[cond.status.who]?.status;
    if (!s) return false;
    return Array.isArray(cond.status.is) ? cond.status.is.includes(s) : s === cond.status.is;
  }
  return false;
}

function isWorldClock(x: unknown): x is WorldClock {
  return Boolean(
    x &&
    typeof x === 'object' &&
    'day' in x &&
    'period' in x &&
    typeof (x as WorldClock).day === 'number' &&
    WORLD_PERIODS.includes((x as WorldClock).period),
  );
}

function runAutonomy(
  prev: CampaignState,
  plan: ChapterPlan,
  startClock: WorldClock,
  periods: number,
  opts: AutonomyOptions,
): AutonomyResult {
  const state = structuredClone(prev);
  const events: GameEvent[] = [];
  const maxSteps = Math.max(1, opts.maxSteps ?? DEFAULT_MAX_STEPS);
  const evalCond = opts.evaluate ?? evalBasic;
  const stormActive = Boolean(state.flags['storm-active']);
  let stepsExecuted = 0;
  let deferred = false;
  const targetClock = advanceWorldClock(startClock, periods);

  const checkReserved = (id: string, context: string) => {
    assertNotReserved(id, context);
    if (opts.reservedFacts?.has(id)) {
      throw new Error(`Reserved fact "${id}" cannot be mutated by ${context}.`);
    }
  };

  // Validate no active project or agenda step attempts to mutate a reserved fact.
  for (const ch of Object.values(state.characters)) {
    if (ch.project) checkReserved(ch.project.id, `NPC project on ${ch.id}`);
    if (ch.nextAction) {
      checkReserved(ch.nextAction.id, `NPC next action on ${ch.id}`);
      if (ch.nextAction.factId) checkReserved(ch.nextAction.factId, `NPC next action on ${ch.id}`);
    }
    if (ch.nextCommitment) checkReserved(ch.nextCommitment.id, `NPC next commitment on ${ch.id}`);
  }
  for (const [npcId, agenda] of Object.entries(state.agendas ?? {})) {
    checkReserved(agenda.id, `NPC agenda on ${npcId}`);
    for (const step of agenda.steps) {
      if (step.factId) checkReserved(step.factId, `NPC agenda step ${step.id} on ${npcId}`);
    }
  }

  if (periods <= 0) {
    state.worldTime = targetClock;
    if (state.deferredCatchup) delete state.deferredCatchup;
    return { state, events, deferred: false, coalesced: false, stepsExecuted: 0 };
  }

  const pushAutoEvent = (
    summary: string,
    meta: { location?: string; participants?: string[]; witnesses?: string[]; factId?: string } = {},
  ) => {
    if (meta.factId) checkReserved(meta.factId, 'stepWorld');
    events.push({
      turn: state.turn,
      seq: events.length,
      kind: 'note',
      summary,
      pivotal: false,
      public: false,
      ...(meta.location ? { location: meta.location } : {}),
      ...(meta.participants?.length ? { participants: meta.participants } : {}),
      ...(meta.witnesses?.length ? { witnesses: meta.witnesses } : {}),
      ...(meta.factId ? { factId: meta.factId } : {}),
    });
  };

  const recordWitnessed = (npcId: string, fact: string, summary: string, conceal?: { hidden?: boolean; secretFact?: string }) => {
    const ch = state.characters[npcId];
    if (!ch || ch.knowledge.some((k) => k.fact === fact)) return;
    // A step that is hidden, or serves an unrevealed secret, is the character's own secret record: never public, never shared.
    const concealed = isConcealed(state, conceal);
    ch.knowledge.push({
      fact,
      kind: concealed ? 'private' : 'witnessed',
      ...(concealed ? { secret: true, revealed: false, ...(conceal?.secretFact ? { supports: [conceal.secretFact] } : {}) } : {}),
      summary,
      turn: state.turn,
      certainty: 'sure',
      corroborated: true,
      beliefState: 'holds',
    });
  };

  // Coalesce skips longer than one full day (4 periods) into the final 4-period cycle landing cleanly on targetClock.
  const coalesced = periods > WORLD_PERIODS.length;
  const simulatedClocks: WorldClock[] = [];
  if (coalesced) {
    const skipStart = Math.max(1, periods - WORLD_PERIODS.length + 1);
    for (let step = skipStart; step <= periods; step++) {
      simulatedClocks.push(advanceWorldClock(startClock, step));
    }
    pushAutoEvent(
      `Coalesced ${periods} periods of world time into ${simulatedClocks.length} catch-up passes.`,
    );
  } else {
    for (let step = 1; step <= periods; step++) {
      simulatedClocks.push(advanceWorldClock(startClock, step));
    }
  }

  for (const tickClock of simulatedClocks) {
    state.worldTime = tickClock;
    const period = tickClock.period;

    // Select up to MAX_AUTONOMOUS_NPCS active non-protagonist, non-envoy characters in deterministic order.
    // Priority is: active agenda, this chapter's cast, project holders, carried-over cast. When more are
    // eligible than may act, each priority group is rotated by the clock, so the turn passes around within
    // a group and no member of it stays frozen offscreen for good. A lower group still waits for a free slot.
    const planCharIds = new Set(plan.characters.map((c) => c.id));
    const rankNpc = (id: string) => {
      if (state.agendas?.[id]?.status === 'active') return 0;
      if (planCharIds.has(id)) return 1;
      if (state.characters[id]?.project) return 2;
      return 3;
    };
    const eligibleIds = Object.keys(state.characters)
      .filter((id) => {
        if (id === 'boy' || id === 'veteran' || id.startsWith('envoy') || id === 'champion') return false;
        const c = state.characters[id]!;
        return ACTIVE_STATUS.has(c.status);
      })
      .sort((a, b) => rankNpc(a) - rankNpc(b) || a.localeCompare(b));
    const tickIndex = tickClock.day * WORLD_PERIODS.length + WORLD_PERIODS.indexOf(tickClock.period);
    const rotate = (ids: string[]) => {
      if (ids.length <= 1) return ids;
      const k = tickIndex % ids.length;
      return [...ids.slice(k), ...ids.slice(0, k)];
    };
    const activeIds =
      eligibleIds.length <= MAX_AUTONOMOUS_NPCS
        ? eligibleIds
        : [0, 1, 2, 3]
            .flatMap((rank) => rotate(eligibleIds.filter((id) => rankNpc(id) === rank)))
            .slice(0, MAX_AUTONOMOUS_NPCS);

    for (const id of activeIds) {
      if (stepsExecuted >= maxSteps) {
        deferred = true;
        break;
      }
      const ch = state.characters[id]!;
      const def = plan.characters.find((d) => d.id === id);
      stepsExecuted++;
      // Advance state.rng deterministically for each bounded NPC evaluation tick.
      const draw = stepRng(state.rng);
      state.rng = draw.rng;

      // 1. Routine movement (honors storm lockouts via travelGraph when moving across exposed links).
      const slot = def?.routine?.[period];
      if (slot && slot.location && slot.location !== ch.location) {
        let canTravel = true;
        if (opts.travelGraph && ch.location) {
          const fromInGraph = opts.travelGraph.nodes.some((n) => n.id === ch.location);
          const toInGraph = opts.travelGraph.nodes.some((n) => n.id === slot.location);
          if (fromInGraph && toInGraph) {
            // A routine slot is one period long: a journey of a day or more is a next action, never a routine hop.
            const days = travelDaysBetween(opts.travelGraph, ch.location, slot.location, { stormActive });
            canTravel = days !== undefined && days < 1;
          }
        } else if (stormActive && slot.availability !== 'private') {
          canTravel = false;
        }
        if (canTravel) {
          ch.location = slot.location;
          pushAutoEvent(`${ch.name} moved to ${slot.location} (${slot.activity}).`, {
            location: slot.location,
            participants: [id],
            witnesses: [id],
          });
        } else {
          const thwartFact = `thwarted:travel:${id}:${slot.location}`;
          if (!ch.knowledge.some((k) => k.fact === thwartFact)) {
            const summary = `${ch.name}'s trip to ${slot.location} was thwarted by the storm.`;
            recordWitnessed(id, thwartFact, summary);
            pushAutoEvent(summary, { location: ch.location, participants: [id], witnesses: [id] });
          }
        }
      }

      // 1b. Planned next action: gated on route, permission, capability and resources; multi-day trips take
      // the graph's days (PERIODS_PER_DAY coarse periods each) and arrive only when the whole journey is done.
      const act = ch.nextAction;
      if (act) {
        const thwart = (reason: string, text: string) => {
          delete ch.nextAction;
          const thwartFact = `thwarted:action:${id}:${act.id}:${reason}`;
          if (!ch.knowledge.some((k) => k.fact === thwartFact)) {
            const summary = `${ch.name}'s plan (${act.label}) was thwarted: ${text}.`;
            recordWitnessed(id, thwartFact, summary, act);
            pushAutoEvent(summary, { location: ch.location, participants: [id], witnesses: [id] });
          }
        };
        const held = (key: string) => ch.resources?.[key] ?? 0;
        const missing = Object.entries(act.consumes ?? {}).find(([key, n]) => held(key) < n);
        if (act.requires && !evalCond(act.requires, state, plan)) thwart('requires', 'a condition for it no longer holds');
        else if (act.requiresOwner && state.owners?.[act.requiresOwner.target] !== act.requiresOwner.party) thwart('permission', `no permission over ${act.requiresOwner.target}`);
        else if (act.capability && !(ch.capabilities ?? []).includes(act.capability)) thwart('capability', `${ch.name} lacks the ${act.capability} skill`);
        else if (missing) thwart('resources', `not enough ${missing[0]}`);
        else {
          let arrived = true;
          if (act.location && act.location !== ch.location) {
            const graph = opts.travelGraph;
            const known = graph && ch.location && graph.nodes.some((n) => n.id === ch.location) && graph.nodes.some((n) => n.id === act.location);
            let needed = 1;
            let blocked = false;
            if (known) {
              const days = travelDaysBetween(graph, ch.location!, act.location, { stormActive });
              if (days === undefined) blocked = true;
              else needed = Math.max(1, days * WORLD_PERIODS.length);
            } else if (stormActive) blocked = true;
            if (blocked) {
              thwart('route', stormActive ? 'the storm closed the road' : 'there is no road');
              arrived = false;
            } else {
              // Time on the road is the clock's, not the number of turns this character was picked to act:
              // the journey ends when the clock has moved on by its days since they set out.
              act.startedAt ??= { day: startClock.day, period: startClock.period };
              if (clockIndex(tickClock) - clockIndex(act.startedAt) < needed) {
                if (!ch.knowledge.some((k) => k.fact === `departed:${act.id}`)) {
                  recordWitnessed(id, `departed:${act.id}`, `${ch.name} set out for ${act.location} (${act.label}).`, act);
                  pushAutoEvent(`${ch.name} set out for ${act.location} (${act.label}).`, { location: ch.location, participants: [id], witnesses: [id] });
                }
                arrived = false;
              } else {
                ch.location = act.location;
              }
            }
          }
          if (arrived && ch.nextAction) {
            const res = (ch.resources ??= {});
            for (const [key, n] of Object.entries(act.consumes ?? {})) {
              res[key] = held(key) - n;
              if (res[key] === 0) delete res[key];
            }
            for (const [key, n] of Object.entries(act.yields ?? {})) res[key] = (res[key] ?? 0) + n;
            if (Object.keys(res).length === 0) delete ch.resources;
            if (act.factId && act.factValue !== undefined) {
              checkReserved(act.factId, `NPC next action ${act.id}`);
              (state.facts ??= {})[act.factId] = { value: act.factValue, tier: 'world', since: { revisionTurn: state.turn }, eventSeq: events.length };
            }
            delete ch.nextAction;
            const summary = act.summary ?? `${ch.name} finished: ${act.label}.`;
            recordWitnessed(id, `action:${act.id}`, summary, act);
            pushAutoEvent(summary, { location: ch.location, participants: [id], witnesses: [id], factId: act.factId });
          }
        }
      }

      // 1c. A dated commitment is kept if the character is where it says by the due period, and missed otherwise.
      const commitment = ch.nextCommitment;
      if (commitment && clockIndex(tickClock) >= clockIndex(commitment.due)) {
        delete ch.nextCommitment;
        const kept = !commitment.location || ch.location === commitment.location;
        const summary = kept ? `${ch.name} kept their word: ${commitment.summary}.` : `${ch.name} missed an appointment: ${commitment.summary}.`;
        recordWitnessed(id, `${kept ? 'kept' : 'missed'}:commitment:${commitment.id}`, summary);
        pushAutoEvent(summary, { location: ch.location, participants: [id], witnesses: [id] });
      }

      // 2. Stored NPC agenda step execution (records `thwarted` explicitly when preconditions fail).
      const agenda = state.agendas?.[id];
      if (agenda && agenda.status === 'active' && agenda.cursor < agenda.steps.length) {
        const step = agenda.steps[agenda.cursor]!;
        let ok = true;
        if (step.requires && !evalCond(step.requires, state, plan)) ok = false;
        if (ok && step.requiresOwner && state.owners?.[step.requiresOwner.target] !== step.requiresOwner.party) ok = false;
        if (ok && stormActive && step.location && step.location !== ch.location) ok = false;

        if (ok) {
          if (step.location) ch.location = step.location;
          if (step.entityState) {
            const map = (state.entityStates ??= {});
            const ent = (map[step.entityState.id] ??= {});
            if (step.entityState.value === null) delete ent[step.entityState.key];
            else ent[step.entityState.key] = step.entityState.value;
          }
          if (step.factId && step.factValue !== undefined) {
            checkReserved(step.factId, `agenda step ${step.id}`);
            const facts = (state.facts ??= {});
            facts[step.factId] = {
              value: step.factValue,
              tier: 'world',
              since: { revisionTurn: state.turn },
              eventSeq: events.length,
            };
          }
          agenda.cursor += 1;
          if (agenda.cursor >= agenda.steps.length) agenda.status = 'complete';
          const summary = step.summary ?? `${ch.name} carried out ${step.label}.`;
          recordWitnessed(id, `agenda:${agenda.id}:${step.id}`, summary, step);
          pushAutoEvent(summary, {
            location: ch.location,
            participants: [id],
            witnesses: [id],
            factId: step.factId,
          });
        } else {
          if (!agenda.thwartedSteps.includes(step.id)) agenda.thwartedSteps.push(step.id);
          agenda.cursor += 1;
          agenda.status = agenda.cursor >= agenda.steps.length ? 'thwarted' : 'active';
          const summary = `${ch.name}'s plan (${step.label}) was thwarted.`;
          recordWitnessed(id, `thwarted:${agenda.id}:${step.id}`, summary, step);
          pushAutoEvent(summary, {
            location: ch.location,
            participants: [id],
            witnesses: [id],
          });
        }
      }

      // 3. Plausible independent project advancement (never advances when blockedBy is unmet or during storm).
      if (ch.project && ch.project.stage < ch.project.maxStage) {
        const blocked = Boolean(ch.project.blockedBy);
        const blockerCleared = ch.project.blockedBy ? Boolean(state.flags[`cleared:${ch.project.blockedBy}`]) : true;
        if ((!blocked || blockerCleared) && !stormActive) {
          ch.project.blockedBy = null;
          ch.project.stage += 1;
          pushAutoEvent(
            `${ch.name} advanced ${ch.project.label ?? ch.project.id} to stage ${ch.project.stage}/${ch.project.maxStage}.`,
            {
              location: ch.location,
              participants: [id],
              witnesses: [id],
              factId: ch.project.id,
            },
          );
        } else {
          const reason = stormActive ? 'storm' : (ch.project.blockedBy ?? 'blocker');
          const thwartFact = `thwarted:project:${ch.project.id}:${reason}`;
          if (!ch.knowledge.some((k) => k.fact === thwartFact)) {
            const summary = `${ch.name}'s work on ${ch.project.label ?? ch.project.id} was thwarted (${reason}).`;
            recordWitnessed(id, thwartFact, summary, ch.project);
            pushAutoEvent(summary, { location: ch.location, participants: [id], witnesses: [id] });
          }
        }
      }
    }

    if (deferred) break;

    // 4. Co-located hearsay carrier propagation (strict epistemic rule: never reads state.facts; never leaks secrets).
    const byLoc = new Map<string, string[]>();
    for (const id of activeIds) {
      const loc = state.characters[id]?.location;
      if (!loc) continue;
      const list = byLoc.get(loc) ?? [];
      list.push(id);
      byLoc.set(loc, list);
    }

    for (const [loc, group] of byLoc) {
      if (group.length < 2) continue;
      for (const carrierId of group) {
        const carrier = state.characters[carrierId]!;
        const shareable = carrier.knowledge.filter(
          (k) => k.kind !== 'private' && !(k.secret && !k.revealed) && !RESERVED_FACT_IDS.has(k.fact),
        );
        if (shareable.length === 0) continue;
        for (const listenerId of group) {
          if (listenerId === carrierId) continue;
          const listener = state.characters[listenerId]!;
          for (const k of shareable) {
            if (listener.knowledge.some((x) => x.fact === k.fact)) continue;
            if (stepsExecuted >= maxSteps) {
              deferred = true;
              break;
            }
            stepsExecuted++;
            listener.knowledge.push({
              fact: k.fact,
              kind: 'hearsay',
              summary: k.summary,
              turn: state.turn,
              source: carrierId,
              certainty: k.kind === 'witnessed' ? 'likely' : 'rumour',
              corroborated: false,
              beliefState: 'holds',
              ...(k.aboutEventId ? { aboutEventId: k.aboutEventId } : {}),
            });
            pushAutoEvent(`${listener.name} heard from ${carrier.name}: ${k.summary}`, {
              location: loc,
              participants: [carrierId, listenerId],
              witnesses: [carrierId, listenerId],
            });
          }
          if (deferred) break;
        }
        if (deferred) break;
      }
      if (deferred) break;
    }
    if (deferred) break;
  }

  // Always land worldTime cleanly on targetClock even if catch-up work was deferred.
  state.worldTime = targetClock;
  if (deferred) state.deferredCatchup = true;
  else if (state.deferredCatchup) delete state.deferredCatchup;

  return { state, events, deferred, coalesced, stepsExecuted };
}

/**
 * Pure deterministic offscreen autonomy step (Wave A 3-arg signature).
 */
export function stepAutonomy(
  prev: CampaignState,
  plan: ChapterPlan,
  opts: AutonomyOptions = {},
): AutonomyResult {
  const startClock = prev.worldTime ?? DEFAULT_WORLD_CLOCK;
  const periods = Math.max(0, Math.floor(opts.steps ?? 1));
  return runAutonomy(prev, plan, startClock, periods, opts);
}

/**
 * Lane 8 deterministic world catch-up inside committed turns.
 * Accepts either `(state, plan, from, to, opts?)` or the 3-arg `(state, plan, opts?)` form.
 */
export function stepWorld(
  prev: CampaignState,
  plan: ChapterPlan,
  from: WorldClock,
  to: WorldClock,
  opts?: AutonomyOptions,
): AutonomyResult;
export function stepWorld(
  prev: CampaignState,
  plan: ChapterPlan,
  opts?: AutonomyOptions,
): AutonomyResult;
export function stepWorld(
  prev: CampaignState,
  plan: ChapterPlan,
  fromOrOpts?: WorldClock | AutonomyOptions,
  to?: WorldClock,
  opts?: AutonomyOptions,
): AutonomyResult {
  if (isWorldClock(fromOrOpts) && isWorldClock(to)) {
    return runAutonomy(prev, plan, fromOrOpts, periodsBetween(fromOrOpts, to), opts ?? {});
  }
  return stepAutonomy(prev, plan, (fromOrOpts as AutonomyOptions | undefined) ?? {});
}
