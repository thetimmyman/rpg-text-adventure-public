/**
 * Bounded chapter validation. Static checks catch broken references; a
 * bounded breadth-first search over resolved turns checks that every reached
 * state can still reach a continuing terminal, that required keys and clues
 * are obtainable, that exclusive gifts never coexist, and which authored
 * actions are reachable at all. The search deduplicates states on the parts of
 * state that some condition actually reads, so once-only flavour actions
 * collapse into "waiting"; that is the bound, and the report says so.
 */
import {
  allAffordances,
  availableAffordances,
  blankState,
  enterChapter,
  evaluate,
  isAvailable,
  isFreeAction,
  seedFrom,
  resolveActions,
  type AllegianceRules,
} from './engine';
import type { AffordanceDef, CampaignState, ChapterPlan, Condition, Effect } from './schema';
import { leftoverTokens, type AttrName, type Attributes, type Sex } from './protagonist';
import { playerTextProblems } from './powers';
import { wrongPronounFor } from './pronouns';
import { RESERVED_FACT_IDS, timelineOf } from './timeline';
import { suggestions } from './view';
import { loadTravelGraph } from './content';

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  path?: string[];
}

export interface ValidationReport {
  ok: boolean;
  issues: ValidationIssue[];
  explored: number;
  truncated: boolean;
  terminalsReached: string[];
  unreachedAffordances: string[];
  /** Slice mode: the phases outside the slice that the search reached (the slice's exits). */
  sliceExits?: string[];
  /** States reached, by the phase they are in. */
  perPhase?: Record<string, number>;
  /** Across builds: one entry per protagonist tried. */
  perBuild?: { label: string; explored: number; truncated: boolean; perPhase: Record<string, number> }[];
  /** States visited by the revocation / coverage search (the stripped graph), when it ran. */
  strippedExplored?: number;
}

// ---------------------------------------------------------------------------
// Static checks
// ---------------------------------------------------------------------------
function walkEffects(effects: Effect[], fn: (e: Effect) => void) {
  for (const e of effects) {
    fn(e);
    if ('if' in e) {
      walkEffects(e.then, fn);
      if (e.else) walkEffects(e.else, fn);
    }
  }
}

function walkCondition(c: Condition | undefined, fn: (c: Condition) => void) {
  if (!c) return;
  fn(c);
  if ('all' in c) c.all.forEach((x) => walkCondition(x, fn));
  else if ('any' in c) c.any.forEach((x) => walkCondition(x, fn));
  else if ('not' in c) walkCondition(c.not, fn);
}

function allEffectLists(plan: ChapterPlan): Effect[][] {
  const lists: Effect[][] = [plan.setup];
  for (const a of plan.affordances) {
    lists.push(a.effects);
    if (a.check) lists.push(a.check.failEffects);
  }
  for (const p of plan.phases) if (p.clock) lists.push(p.clock.onZero);
  return lists;
}

/** Conditions that gate behaviour (not text variants). */
function gatingConditions(plan: ChapterPlan): Condition[] {
  const out: Condition[] = [];
  for (const a of plan.affordances) {
    if (a.when) out.push(a.when);
    if (a.requires) out.push(a.requires);
  }
  for (const l of plan.locations) for (const x of l.exits) {
    if (x.when) out.push(x.when);
    if (x.requires) out.push(x.requires);
  }
  for (const f of plan.features) if (f.when) out.push(f.when);
  for (const t of plan.terminals) out.push(t.when);
  for (const list of allEffectLists(plan)) walkEffects(list, (e) => { if ('if' in e) out.push(e.if); });
  return out;
}

export function staticCheck(plan: ChapterPlan, prior?: CampaignState): ValidationIssue[] {
  const issues: ValidationIssue[] = [...freeActionLints(plan)];
  const err = (code: string, message: string) => issues.push({ severity: 'error', code, message });
  const warn = (code: string, message: string) => issues.push({ severity: 'warning', code, message });
  const isPostSeal = Boolean(prior?.finaleSeal || prior?.epilogue?.active || /^epilogue(?:-|:|$)/i.test(plan.id));
  const locs = new Set(plan.locations.map((l) => l.id));
  const feats = new Set(plan.features.map((f) => f.id));
  const items = new Set(plan.items.map((i) => i.id));
  const chars = new Set([...plan.characters.map((c) => c.id), ...Object.keys(prior?.characters ?? {})]);
  const phases = new Set(plan.phases.map((p) => p.id));
  const ids = new Set<string>();

  if (!phases.has(plan.start.phase)) err('start-phase', `Start phase ${plan.start.phase} does not exist`);
  for (const [actor, loc] of Object.entries(plan.start.locations)) {
    if (actor === plan.phases.find((p) => p.id === plan.start.phase)?.control && !locs.has(loc)) err('start-location', `Start location ${loc} for ${actor} does not exist`);
  }
  for (const l of plan.locations) for (const x of l.exits) if (!locs.has(x.to)) err('exit', `Exit from ${l.id} leads to unknown ${x.to}`);
  for (const f of plan.features) if (!locs.has(f.location)) err('feature-location', `Feature ${f.id} is in unknown location ${f.location}`);
  for (const a of plan.affordances) {
    if (ids.has(a.id)) err('duplicate-id', `Duplicate affordance id ${a.id}`);
    ids.add(a.id);
    if (a.location && a.location !== 'any' && !locs.has(a.location)) err('affordance-location', `${a.id} is in unknown location ${a.location}`);
    if (a.hidden && !a.revealedBy) err('hidden-without-reveal', `${a.id} is hidden but nothing can reveal it`);
    if (a.revealedBy?.startsWith('seen:') && !feats.has(a.revealedBy.slice(5))) err('reveal', `${a.id} is revealed by unknown feature ${a.revealedBy}`);
    if (!a.label.trim()) err('label', `${a.id} has no label`);
    // A visible suggestion must not name a hidden feature before it is revealed.
    if (!a.hidden && a.suggest) {
      for (const f of plan.features.filter((x) => x.hidden)) {
        const words = [f.name.replace(/^the /i, ''), ...f.aliases].map((w) => w.toLowerCase());
        const mentions = words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(a.label.toLowerCase()));
        const gatedOnSeen = JSON.stringify(a.when ?? {}).includes(`seen:${f.id}`);
        if (mentions && !gatedOnSeen) warn('label-leak', `${a.id} label "${a.label}" names hidden feature ${f.id}`);
      }
    }
    // L4-2: hostile or agreed-duel transitions on challenge/intimidate should ask for confirmation.
    if (a.verb === 'intimidate' || a.verb === 'challenge') {
      let escalates = false;
      walkEffects(a.effects, (e) => {
        if ('relation' in e && (e.relation.stance === 'hostile' || e.relation.stance === 'duel-agreed')) escalates = true;
      });
      if (escalates && !a.confirm) warn('hostile-confirm', `${a.id} (${a.verb}) escalates stance without a confirm prompt`);
    }
  }
  for (const list of allEffectLists(plan)) {
    walkEffects(list, (e) => {
      if ('give' in e && !items.has(e.give.item)) err('item', `Effect gives unknown item ${e.give.item}`);
      if ('take' in e && !items.has(e.take.item) && !(prior && Object.values(prior.inventory).flat().includes(e.take.item))) err('item', `Effect takes unknown item ${e.take.item}`);
      if ('phase' in e && !phases.has(e.phase)) err('phase', `Effect enters unknown phase ${e.phase}`);
      if ('move' in e && !locs.has(e.move)) err('move', `Effect moves to unknown location ${e.move}`);
      if ('reveal' in e && !feats.has(e.reveal)) err('reveal', `Effect reveals unknown feature ${e.reveal}`);
      if ('character' in e && !chars.has(e.character.id)) err('character', `Effect references unknown character ${e.character.id}`);
      if ('learn' in e && !chars.has(e.learn.who)) err('character', `Knowledge for unknown character ${e.learn.who}`);
      if ('relation' in e && !chars.has(e.relation.who)) err('character', `Relation effect references unknown character ${e.relation.who}`);
      if ('grievance' in e && !chars.has(e.grievance.who)) err('character', `Grievance effect references unknown character ${e.grievance.who}`);
      if ('project' in e) {
        if (!chars.has(e.project.who)) err('character', `Project effect references unknown character ${e.project.who}`);
        if (RESERVED_FACT_IDS.has(e.project.id)) err('reserved-fact', `Project effect mutates reserved canon id "${e.project.id}"`);
      }
      if ('ability' in e) {
        if (e.ability.kind === 'technique' && (e.ability.source !== 'mortal' || e.ability.revocable === true)) {
          warn('ability-kind', `Technique "${e.ability.id}" must have source="mortal" and revocable=false`);
        }
        if ((e.ability.kind === 'boon' || e.ability.kind === 'covenant') && e.ability.revocable === false) {
          warn('ability-kind', `Patron ${e.ability.kind} "${e.ability.id}" cannot be marked revocable=false`);
        }
      }
      if ('thread' in e) {
        if (RESERVED_FACT_IDS.has(e.thread.id) && (e.thread.status === 'resolved' || e.thread.status === 'sealed')) {
          err('reserved-fact', `Thread effect cannot resolve or seal reserved canon thread "${e.thread.id}"`);
        }
        if (e.thread.resolvesWhen !== undefined && (RESERVED_FACT_IDS.has(e.thread.id) || e.thread.locked)) {
          err('reserved-fact', `Locked or reserved thread "${e.thread.id}" cannot carry a resolvesWhen condition`);
        }
      }
      if ('event' in e && e.event.factId && !e.event.reserved && RESERVED_FACT_IDS.has(e.event.factId)) {
        err('reserved-fact', `Event effect cannot mutate reserved canon fact "${e.event.factId}"`);
      }
      if ('fact' in e && !e.fact.reserved && RESERVED_FACT_IDS.has(e.fact.id)) {
        err('reserved-fact', `Fact effect cannot mutate reserved canon fact "${e.fact.id}"`);
      }
      if ('agenda' in e) {
        if (!chars.has(e.agenda.who)) err('character', `Agenda effect references unknown character ${e.agenda.who}`);
        if (RESERVED_FACT_IDS.has(e.agenda.id)) err('reserved-fact', `Agenda effect cannot target reserved canon id "${e.agenda.id}"`);
        for (const step of e.agenda.steps) {
          if (step.factId && RESERVED_FACT_IDS.has(step.factId)) {
            err('reserved-fact', `Agenda step "${step.id}" cannot mutate reserved canon fact "${step.factId}"`);
          }
        }
      }
      if ('npcPlan' in e) {
        const np = e.npcPlan;
        if (!chars.has(np.who)) err('character', `NPC plan effect references unknown character ${np.who}`);
        const ids = [np.nextAction?.id, np.nextAction?.factId, np.nextCommitment?.id].filter((x): x is string => Boolean(x));
        for (const id of ids) {
          if (RESERVED_FACT_IDS.has(id)) err('reserved-fact', `NPC plan for ${np.who} cannot target reserved canon id "${id}"`);
        }
      }
      if ('settlement' in e) {
        const texts = [e.settlement.addNotice?.text, e.settlement.facility?.note].filter((t): t is string => Boolean(t));
        for (const text of texts) {
          const pw = playerTextProblems({ id: plan.id, text } as unknown as { id: string });
          for (const p of pw) err('settlement-text', `Settlement text leaks forbidden wording: ${p}`);
          const bad = wrongPronounFor(text);
          if (bad) err('settlement-text', `Settlement text breaks pronoun canon for ${bad}: "${text}"`);
        }
      }
      // Post-seal / epilogue guard: once FinaleSeal is set (or on an epilogue plan), no effect may mutate
      // finaleSeal, reopen reserved storm/canon facts, or grant a new patron pact/covenant.
      if (isPostSeal) {
        if ('sealFinale' in e) {
          err('post-seal-finale', 'Post-seal or epilogue plan cannot rewrite or re-seal finaleSeal');
        }
        if (
          ('set' in e && /^finale[-_]?seal$/i.test(e.set)) ||
          ('unset' in e && /^finale[-_]?seal$/i.test(e.unset)) ||
          ('fact' in e && /^finale[-_]?seal$/i.test(e.fact.id)) ||
          ('thread' in e && /^finale[-_]?seal$/i.test(e.thread.id))
        ) {
          err('post-seal-finale', 'Post-seal or epilogue plan cannot mutate finaleSeal');
        }
        if ('faction' in e && e.faction.pact === true) {
          err('post-seal-pact', `Post-seal or epilogue plan cannot grant a new patron pact with "${e.faction.id}"`);
        }
        if ('ability' in e && e.ability.kind === 'covenant') {
          err('post-seal-pact', `Post-seal or epilogue plan cannot grant a new patron covenant "${e.ability.id}"`);
        }
        if ('fact' in e && RESERVED_FACT_IDS.has(e.fact.id)) {
          err('post-seal-reserved', `Post-seal or epilogue plan cannot reopen reserved canon fact "${e.fact.id}"`);
        }
        if ('event' in e && e.event.factId && RESERVED_FACT_IDS.has(e.event.factId)) {
          err('post-seal-reserved', `Post-seal or epilogue plan cannot reopen reserved canon fact "${e.event.factId}"`);
        }
        if ('thread' in e && RESERVED_FACT_IDS.has(e.thread.id) && (e.thread.locked === false || e.thread.status === 'resolved' || e.thread.status === 'sealed')) {
          err('post-seal-reserved', `Post-seal or epilogue plan cannot unlock or resolve reserved canon thread "${e.thread.id}"`);
        }
      }
    });
  }
  for (const c of gatingConditions(plan)) {
    walkCondition(c, (x) => {
      if ('has' in x && !items.has(x.has.item) && !(prior && Object.values(prior.inventory).flat().includes(x.has.item))) err('key', `Condition needs item ${x.has.item}, which this chapter never defines`);
      if ('phase' in x) for (const p of [x.phase].flat()) if (!phases.has(p)) err('phase', `Condition names unknown phase ${p}`);
    });
  }
  for (const group of plan.exclusive) if (group.length < 2) warn('exclusive', `Exclusive group ${group.join(',')} has fewer than two members`);
  if (plan.closing) {
    if (!plan.terminals.some((t) => !t.continues)) err('terminal', 'A closing chapter needs a non-continuing terminal');
    if (plan.terminals.some((t) => t.continues)) err('terminal', 'A closing chapter cannot continue to another chapter');
  } else if (!plan.terminals.some((t) => t.continues)) {
    err('terminal', 'No terminal continues the campaign');
  }
  return issues;
}

const CORVAN_RESOLVED_TEXT = /\bCorvan\b[^.!?]*\b(?:is|was|found|returned|confirmed|proved)\s+(?:alive|dead|safe|home|killed|drowned|perished|survived|escaped)\b|\bCorvan\s+(?:died|drowned|perished|survived|escaped|returned)\b/i;

/**
 * Slice-5 canon check: verifies a chapter plan keeps `corvan-fate` an open locked question that nothing resolves.
 * Returns human-readable problem descriptions (empty array when clean).
 */
export function corvanOpenInvariantProblems(plan: ChapterPlan): string[] {
  const problems: string[] = [];
  for (const list of allEffectLists(plan)) {
    walkEffects(list, (e) => {
      if ('thread' in e && e.thread.id === 'corvan-fate') {
        if (e.thread.status === 'resolved' || e.thread.status === 'sealed') {
          problems.push(`Plan "${plan.id}" resolves/seals reserved thread "corvan-fate"`);
        }
        if (e.thread.locked === false) {
          problems.push(`Plan "${plan.id}" unlocks reserved thread "corvan-fate"`);
        }
        if (e.thread.resolvesWhen !== undefined) {
          problems.push(`Plan "${plan.id}" attaches resolvesWhen to reserved thread "corvan-fate"`);
        }
      }
      if ('fact' in e && e.fact.id === 'corvan-fate') {
        problems.push(`Plan "${plan.id}" mutates reserved fact "corvan-fate"`);
      }
      if ('event' in e && e.event.factId === 'corvan-fate' && !e.event.reserved) {
        problems.push(`Plan "${plan.id}" emits unreserved event for "corvan-fate"`);
      }
      if ('project' in e && e.project.id === 'corvan-fate') {
        problems.push(`Plan "${plan.id}" targets "corvan-fate" in a project effect`);
      }
      if ('agenda' in e && (e.agenda.id === 'corvan-fate' || e.agenda.steps.some((s) => s.factId === 'corvan-fate'))) {
        problems.push(`Plan "${plan.id}" mutates "corvan-fate" in an agenda`);
      }
    });
  }
  for (const t of plan.terminals) {
    walkCondition(t.when, (x) => {
      if ('thread' in x && x.thread.id === 'corvan-fate' && (x.thread.status === 'resolved' || x.thread.status === 'sealed')) {
        problems.push(`Terminal "${t.id}" in "${plan.id}" requires corvan-fate to be ${x.thread.status}`);
      }
    });
  }
  return problems;
}

/**
 * Slice-5 spine check: verifies anchors milestones never resolve or gate on resolving `corvan-fate`.
 */
export function spineCorvanProblems(anchors: {
  milestones: { id: string; summary: string; allowedOutcomes: string[]; when?: Condition }[];
}): string[] {
  const problems: string[] = [];
  for (const m of anchors.milestones) {
    if (m.id === 'corvan-fate') {
      problems.push('Spine milestone cannot use reserved id "corvan-fate"');
    }
    if (m.when) {
      walkCondition(m.when, (x) => {
        if ('thread' in x && x.thread.id === 'corvan-fate' && (x.thread.status === 'resolved' || x.thread.status === 'sealed')) {
          problems.push(`Spine milestone "${m.id}" gates on corvan-fate=${x.thread.status}`);
        }
        if ('fact' in x && x.fact.id === 'corvan-fate') {
          problems.push(`Spine milestone "${m.id}" reads reserved fact "corvan-fate"`);
        }
      });
    }
    if (CORVAN_RESOLVED_TEXT.test(m.summary)) {
      problems.push(`Spine milestone "${m.id}" summary appears to resolve Corvan's fate`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Lints. The free-action lints (soundness of saturation) always run inside
// staticCheck; the authored-chapter lints run when SearchOptions.lint is on.
// ---------------------------------------------------------------------------
const FREE_ALLOWED_EFFECTS = new Set(['reveal', 'learn', 'set', 'event', 'if']);

function effectKey(e: Effect): string {
  return Object.keys(e)[0] ?? '';
}

/** Walk a condition, telling `fn` whether each clause sits under an odd number of `not`s. */
function walkPolar(c: Condition | undefined, negated: boolean, fn: (c: Condition, negated: boolean) => void) {
  if (!c) return;
  fn(c, negated);
  if ('all' in c) c.all.forEach((x) => walkPolar(x, negated, fn));
  else if ('any' in c) c.any.forEach((x) => walkPolar(x, negated, fn));
  else if ('not' in c) walkPolar(c.not, !negated, fn);
}

/** What free actions write: the flags (with their values), facts and done-marks that saturation sets early. */
function freeWrites(free: AffordanceDef[]) {
  const flags = new Map<string, Set<unknown>>();
  const knows = new Set<string>();
  const done = new Set<string>(free.map((a) => a.id));
  const setFlag = (k: string, v: unknown) => flags.set(k, (flags.get(k) ?? new Set()).add(v));
  for (const a of free) {
    walkEffects(a.effects, (e) => {
      if ('set' in e) setFlag(e.set, e.value ?? true);
      else if ('reveal' in e) setFlag(`seen:${e.reveal}`, true);
      else if ('learn' in e) knows.add(`${e.learn.who}:${e.learn.fact}`);
    });
  }
  return { flags, knows, done };
}

/**
 * Soundness lints for E1 saturation. A free action may only reveal, learn, set,
 * event and `if` over those, and never roll. And no gating condition may negate
 * (or compare unequal to) what a free action writes, because saturation applies
 * free actions early and the validator never branches on them.
 */
export function freeActionLints(plan: ChapterPlan): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (code: string, message: string) => issues.push({ severity: 'error', code, message });
  const free = plan.affordances.filter((a) => isFreeAction(a));
  for (const a of free) {
    if (a.check) err('free-check', `Free action ${a.id} has a check; free actions are never branched on`);
    walkEffects(a.effects, (e) => {
      const k = effectKey(e);
      if (!FREE_ALLOWED_EFFECTS.has(k)) err('free-effects', `Free action ${a.id} has a "${k}" effect; free actions may only reveal, learn, set, event and if`);
    });
  }
  if (!free.length) return issues;
  const w = freeWrites(free);
  const seen = new Set<string>();
  const bad = (message: string) => {
    if (!seen.has(message)) { seen.add(message); err('negated-free-flag', message); }
  };
  for (const c of gatingConditions(plan)) {
    walkPolar(c, false, (x, negated) => {
      if ('flag' in x && w.flags.has(x.flag)) {
        const values = w.flags.get(x.flag)!;
        const positive = !negated && (x.eq === undefined ? [...values].every((v) => Boolean(v)) : [...values].every((v) => v === x.eq));
        if (!positive) bad(`A condition negates or compares flag "${x.flag}", which a free action sets; saturation would be unsound`);
      }
      if ('knows' in x && negated && w.knows.has(`${x.knows.who}:${x.knows.fact}`)) bad(`A condition negates knowledge "${x.knows.fact}", which a free action teaches`);
      if ('done' in x && negated && w.done.has(x.done)) bad(`A condition negates done:${x.done}, a free action`);
    });
  }
  return issues;
}

/** Characters that setup creates (plus any carried in from earlier chapters). */
function createdCharacters(plan: ChapterPlan, prior?: CampaignState): Set<string> {
  const made = new Set<string>(Object.keys(prior?.characters ?? {}));
  walkEffects(plan.setup, (e) => { if ('character' in e) made.add(e.character.id); });
  return made;
}

/** Scan every object in the plan (conditions inside text variants included). */
function scanPlan(value: unknown, fn: (o: Record<string, unknown>) => void) {
  if (Array.isArray(value)) value.forEach((v) => scanPlan(v, fn));
  else if (value && typeof value === 'object') {
    fn(value as Record<string, unknown>);
    Object.values(value).forEach((v) => scanPlan(v, fn));
  }
}

export interface LintOptions {
  /** Promise ids a later chapter reads from state.promises (chapter2.ts V2_PROMISE_READERS): they count as read. */
  promiseReaders?: readonly string[];
}

/**
 * Promise payoff (a warning for now): a promise made with status `made` needs a reader, that is a promise
 * condition anywhere in the plan (text variants included) or a later chapter that reads it, or a `payoff`
 * marker on every effect that makes it (`carries`: a later chapter takes it up; `dropped`: deliberately unpaid).
 * A `dropped` marker on a promise something does read is a contradiction and is reported too.
 */
export function promisePayoffLints(plan: ChapterPlan, opts: LintOptions = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const read = new Set(opts.promiseReaders ?? []);
  // A promise condition is { promise: { id, status } }; a promise effect also names who made it.
  scanPlan(plan, (o) => {
    const pr = o.promise as { id?: string; by?: string } | undefined;
    if (Object.keys(o).length === 1 && pr && typeof pr.id === 'string' && pr.by === undefined) read.add(pr.id);
  });
  const unmarked = new Set<string>();
  const dropped = new Set<string>();
  for (const list of allEffectLists(plan)) walkEffects(list, (e) => {
    if (!('promise' in e) || e.promise.status !== 'made') return;
    if (e.promise.payoff === 'dropped') dropped.add(e.promise.id);
    if (!e.promise.payoff) unmarked.add(e.promise.id);
  });
  for (const id of [...unmarked].sort()) {
    if (!read.has(id)) issues.push({ severity: 'warning', code: 'promise-payoff', message: `Promise ${id} is made but nothing reads it: add a promise condition or a later-chapter reader, or mark it payoff carries or dropped` });
  }
  for (const id of [...dropped].sort()) {
    if (read.has(id)) issues.push({ severity: 'warning', code: 'promise-payoff', message: `Promise ${id} is marked payoff dropped, but something reads it` });
  }
  return issues;
}

/**
 * Lints for authored chapters:
 * - E2: every `clock gte N` condition needs a warning with `at >= N+1` on that clock's phase.
 * - every learn, character, status, knows and disposition target is created by setup.
 * - promise payoff (warnings, promisePayoffLints).
 */
export function authoredLints(plan: ChapterPlan, prior?: CampaignState, opts: LintOptions = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (code: string, message: string) => issues.push({ severity: 'error', code, message });
  const warnings = new Map<string, number[]>();
  for (const p of plan.phases) if (p.clock) warnings.set(p.clock.id, (p.clock.warnings ?? []).map((w) => w.at));
  const seenGte = new Set<string>();
  scanPlan(plan, (o) => {
    const c = o.clock as { id?: string; gte?: number } | undefined;
    if (Object.keys(o).length === 1 && c && typeof c.id === 'string' && typeof c.gte === 'number') {
      const key = `${c.id}:${c.gte}`;
      if (seenGte.has(key)) return;
      seenGte.add(key);
      if (!warnings.has(c.id)) { err('clock-warning', `A condition reads clock ${c.id} (gte ${c.gte}) but no phase defines that clock`); return; }
      if (!warnings.get(c.id)!.some((at) => at >= c.gte! + 1)) err('clock-warning', `Clock ${c.id} is read at gte ${c.gte} but has no warning with at >= ${c.gte + 1}`);
    }
  });
  const made = createdCharacters(plan, prior);
  const missing = new Set<string>();
  const need = (id: string, where: string) => { if (!made.has(id)) missing.add(`${id} (${where})`); };
  for (const list of allEffectLists(plan)) walkEffects(list, (e) => {
    if ('learn' in e) need(e.learn.who, 'learn');
    if ('character' in e && list !== plan.setup) need(e.character.id, 'character effect');
  });
  scanPlan(plan, (o) => {
    const st = o.status as { who?: string } | undefined;
    if (Object.keys(o).length === 1 && st && typeof st.who === 'string') need(st.who, 'status condition');
    const kn = o.knows as { who?: string } | undefined;
    if (Object.keys(o).length === 1 && kn && typeof kn.who === 'string') need(kn.who, 'knows condition');
    const dp = o.disposition as { who?: string } | undefined;
    if (Object.keys(o).length === 1 && dp && typeof dp.who === 'string') need(dp.who, 'disposition condition');
  });
  for (const m of missing) err('target-not-created', `${m} is not created by a setup character effect`);
  issues.push(...promisePayoffLints(plan, opts));
  return issues;
}

/** Attribute-gated approaches: the attribute thresholds an affordance's condition needs. */
function attributeGates(a: AffordanceDef): { name: AttrName; gte: number }[] {
  const out: { name: AttrName; gte: number }[] = [];
  for (const c of [a.when, a.requires]) walkPolar(c, false, (x, negated) => {
    if ('attr' in x && !negated) out.push({ name: x.attr.name, gte: x.attr.gte });
  });
  return out;
}

/**
 * The attribute-coverage lint (beats 4 to 7). Each listed phase needs approaches
 * gated on at least three distinct attributes at threshold 2, and every build
 * must have at least one of them within reach.
 */
export function attributeCoverage(plan: ChapterPlan, phases: string[], builds: Attributes[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (message: string) => issues.push({ severity: 'error', code: 'attribute-coverage', message });
  for (const phase of phases) {
    const gated = plan.affordances
      .filter((a) => (phaseScope(a.when) ?? []).includes(phase))
      .flatMap((a) => attributeGates(a).map((g) => ({ id: a.id, ...g })));
    const distinct = new Set(gated.filter((g) => g.gte <= 2).map((g) => g.name));
    if (distinct.size < 3) err(`Phase ${phase} has attribute-gated approaches on ${distinct.size} distinct attributes at threshold 2 (needs 3): ${[...distinct].join(', ') || 'none'}`);
    for (const b of builds) {
      if (!gated.some((g) => b[g.name] >= g.gte)) err(`Phase ${phase}: build ${b.grit}/${b.wits}/${b.heart}/${b.nimbleness} (grit/wits/heart/nimbleness) has no attribute-gated approach it can use`);
    }
  }
  for (const b of builds) {
    const high = Object.values(b).filter((v) => v >= 2).length;
    if (high < 2) err(`Build ${b.grit}/${b.wits}/${b.heart}/${b.nimbleness} has fewer than two attributes at 2 or more, so the pigeonhole argument fails`);
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Bounded search
// ---------------------------------------------------------------------------
interface Relevance {
  flags: Set<string>;
  knows: Set<string>;
  knowsDetail: Set<string>;
  statuses: Set<string>;
  promises: Set<string>;
  done: Set<string>;
  items: Set<string>;
  hasProperties: Set<string>;
  /** Factions whose standing some condition reads (or whose adviser flag is read). */
  standing: Set<string>;
  /** Abilities (who:id) some condition reads. */
  abilities: Set<string>;
  abilityDetail: Set<string>;
  /** Some condition reads a faction's pact, hostile, revoked or reconciled mark. */
  factionMarks: boolean;
  /** Characters whose disposition some condition reads. */
  dispositions: Set<string>;
  /** Factions whose attention some condition reads. */
  attention: Set<string>;
  // Wave A gating slices (stay empty on chapters that don't read them, preserving state budgets)
  entityStates: Set<string>;
  worldMarks: Set<string>;
  encounters: Set<string>;
  reputations: Set<string>;
  axes: Set<string>;
  grievances: Set<string>;
  obligations: Set<string>;
  stances: Set<string>;
  periods: boolean;
  projects: Set<string>;
  settlements: Set<string>;
  communityProjects: Set<string>;
  acts: boolean;
  threads: Set<string>;
  finaleSealed: boolean;
  facts: Set<string>;
  owners: Set<string>;
}

function emptyRelevance(): Relevance {
  return {
    flags: new Set(), knows: new Set(), knowsDetail: new Set(), statuses: new Set(), promises: new Set(), done: new Set(), items: new Set(),
    hasProperties: new Set(), standing: new Set(), abilities: new Set(), abilityDetail: new Set(), factionMarks: false, dispositions: new Set(), attention: new Set(),
    entityStates: new Set(), worldMarks: new Set(), encounters: new Set(), reputations: new Set(), axes: new Set(),
    grievances: new Set(), obligations: new Set(), stances: new Set(), periods: false, projects: new Set(),
    settlements: new Set(), communityProjects: new Set(), acts: false, threads: new Set(), finaleSealed: false,
    facts: new Set(), owners: new Set(),
  };
}

function addCondition(r: Relevance, c: Condition | undefined) {
  walkCondition(c, (x) => {
    if ('flag' in x) {
      r.flags.add(x.flag);
      if (x.flag.startsWith('adviser:')) r.standing.add(x.flag.slice('adviser:'.length));
    }
    if ('knows' in x) {
      const key = `${x.knows.who}:${x.knows.fact}`;
      r.knows.add(key);
      if (x.knows.kind !== undefined || x.knows.certainty !== undefined || x.knows.beliefState !== undefined || x.knows.corroborated !== undefined) {
        r.knowsDetail.add(key);
      }
    }
    if ('status' in x) r.statuses.add(x.status.who);
    if ('promise' in x) r.promises.add(x.promise.id);
    if ('done' in x) r.done.add(x.done);
    if ('has' in x) r.items.add(`${x.has.who}:${x.has.item}`);
    if ('hasProperty' in x) r.hasProperties.add(`${x.hasProperty.who}:${x.hasProperty.property}`);
    if ('faction' in x && x.faction.standingGte !== undefined) r.standing.add(x.faction.id);
    if ('faction' in x && (x.faction.pact !== undefined || x.faction.hostile !== undefined || x.faction.revoked !== undefined || x.faction.reconciled !== undefined)) r.factionMarks = true;
    if ('ability' in x) {
      const key = `${x.ability.who}:${x.ability.id}`;
      r.abilities.add(key);
      if (x.ability.kind !== undefined || x.ability.minRank !== undefined || x.ability.hasUses !== undefined) {
        r.abilityDetail.add(key);
      }
    }
    if ('faction' in x && (x.faction.attentionGte !== undefined || x.faction.attentionLte !== undefined)) r.attention.add(x.faction.id);
    if ('disposition' in x) r.dispositions.add(x.disposition.who);
    if ('entityState' in x) r.entityStates.add(`${x.entityState.id}:${x.entityState.key}`);
    if ('worldMark' in x) r.worldMarks.add(x.worldMark);
    if ('encounter' in x) r.encounters.add(x.encounter.id);
    if ('reputation' in x) r.reputations.add(x.reputation.region);
    if ('trust' in x) r.axes.add(x.trust.who);
    if ('respect' in x) r.axes.add(x.respect.who);
    if ('grievance' in x) r.grievances.add(x.grievance.who);
    if ('obligation' in x) r.obligations.add(x.obligation.id);
    if ('stance' in x) r.stances.add(x.stance.who);
    if ('period' in x) r.periods = true;
    if ('project' in x) r.projects.add(`${x.project.who}:${x.project.id}`);
    if ('settlement' in x) r.settlements.add(x.settlement.id);
    if ('communityProject' in x) r.communityProjects.add(x.communityProject.id);
    if ('act' in x) r.acts = true;
    if ('thread' in x) r.threads.add(x.thread.id);
    if ('finaleSealed' in x) r.finaleSealed = true;
    if ('fact' in x) r.facts.add(x.fact.id);
    if ('owner' in x) r.owners.add(x.owner.target);
  });
}

/** Phases a condition is restricted to, or undefined when it applies anywhere. */
function phaseScope(c: Condition | undefined): string[] | undefined {
  if (!c) return undefined;
  if ('phase' in c) return [c.phase].flat();
  if ('all' in c) {
    for (const x of c.all) {
      const s = phaseScope(x);
      if (s) return s;
    }
  }
  return undefined;
}

/**
 * Per-phase relevance (the signature rule of 5.9): a piece of state matters in
 * phase P only if some gating condition that can still be evaluated in P or a
 * later phase reads it. Only gating conditions are scanned: affordance
 * `when`/`requires` (exits too, through their go: actions), feature `when`,
 * effect `if`s, clocks and terminals. A `once` action's own done mark is deliberately not part of the signature:
 * whether it has been done changes only whether that one action is still offered, and everything it does to the world
 * is already in the signature through the flags, items, knowledge and statuses a gate reads, so a done and a not-done
 * state have the same futures; the only difference is a presentation one. Text variants, objectives, hints and
 * warnings are never read here, so a flag they alone read stays out of the
 * signature and cannot split states.
 */
function relevanceByPhase(plan: ChapterPlan): Map<string, Relevance> {
  const phaseIds = plan.phases.map((p) => p.id);
  const scoped: { scope: string[]; add: (r: Relevance) => void }[] = [];
  const next = new Map<string, Set<string>>(phaseIds.map((p) => [p, new Set<string>()]));
  const scopeOr = (s: string[] | undefined) => s ?? phaseIds;

  const effectConds = (effects: Effect[], scope: string[]) => {
    walkEffects(effects, (e) => {
      if ('if' in e) scoped.push({ scope, add: (r) => addCondition(r, e.if) });
      if ('phase' in e) for (const p of scope) next.get(p)?.add(e.phase);
    });
  };
  for (const a of allAffordances(plan)) {
    const scope = scopeOr(phaseScope(a.when));
    scoped.push({ scope, add: (r) => { addCondition(r, a.when); addCondition(r, a.requires); if (a.revealedBy) r.flags.add(a.revealedBy); } });
    effectConds(a.effects, scope);
    if (a.check) effectConds(a.check.failEffects, scope);
  }
  for (const f of plan.features) {
    const scope = scopeOr(phaseScope(f.when));
    scoped.push({ scope, add: (r) => { addCondition(r, f.when); if (f.hidden) r.flags.add(`seen:${f.id}`); } });
  }
  for (const p of plan.phases) {
    if (!p.clock) continue;
    const clock = p.clock;
    scoped.push({ scope: [p.id], add: (r) => r.flags.add(`clock:${clock.id}:fired`) });
    effectConds(clock.onZero, [p.id]);
  }
  for (const t of plan.terminals) scoped.push({ scope: phaseIds, add: (r) => addCondition(r, t.when) });

  const out = new Map<string, Relevance>();
  for (const p of phaseIds) {
    const future = new Set([p]);
    const stack = [p];
    while (stack.length) for (const q of next.get(stack.pop()!) ?? []) if (!future.has(q)) { future.add(q); stack.push(q); }
    const r = emptyRelevance();
    for (const s of scoped) if (s.scope.some((x) => future.has(x))) s.add(r);
    out.set(p, r);
  }
  return out;
}

function signature(s: CampaignState, plan: ChapterPlan, byPhase: Map<string, Relevance>): string {
  const r = byPhase.get(s.phase) ?? emptyRelevance();
  const clock = plan.phases.find((p) => p.id === s.phase)?.clock;
  const extra: unknown[] = [];
  if (r.hasProperties.size) {
    extra.push([...r.hasProperties].sort().map((k) => {
      const [who, property] = k.split(':') as ['boy' | 'veteran', NonNullable<ChapterPlan['items'][number]['properties']>[number]];
      return evaluate({ hasProperty: { who, property } }, s, plan);
    }));
  }
  if (r.entityStates.size) {
    extra.push([...r.entityStates].sort().map((k) => {
      const idx = k.lastIndexOf(':');
      return s.entityStates?.[k.slice(0, idx)]?.[k.slice(idx + 1)] ?? null;
    }));
  }
  if (r.worldMarks.size) extra.push([...r.worldMarks].sort().map((m) => (s.worldMarks ?? []).includes(m)));
  if (r.encounters.size) {
    extra.push([...r.encounters].sort().map((id) => {
      const enc = s.encounters?.[id];
      return enc ? [enc.initiation ?? null, enc.outcome ?? null, enc.resolutionKind ?? null, Boolean(enc.engaged), [...enc.arenaDamageFlags].sort()] : null;
    }));
  }
  if (r.reputations.size) {
    extra.push([...r.reputations].sort().map((reg) => {
      const rep = s.reputation?.[reg];
      return rep ? [rep.standing, [...rep.tags].sort()] : [0, []];
    }));
  }
  if (r.axes.size) extra.push([...r.axes].sort().map((w) => [s.characters[w]?.axes?.trust ?? 0, s.characters[w]?.axes?.respect ?? 0]));
  if (r.grievances.size) {
    extra.push([...r.grievances].sort().map((w) => (s.characters[w]?.grievances ?? []).map((g) => `${g.id}:${g.severity}:${g.settled}`).sort()));
  }
  if (r.obligations.size) {
    extra.push([...r.obligations].sort().map((id) => {
      for (const c of Object.values(s.characters)) {
        const o = c.obligations?.find((x) => x.id === id);
        if (o) return o.status;
      }
      return null;
    }));
  }
  if (r.stances.size) extra.push([...r.stances].sort().map((w) => s.characters[w]?.stance ?? 'peaceful'));
  if (r.periods) extra.push(s.worldTime?.period ?? 'day');
  if (r.projects.size) {
    extra.push([...r.projects].sort().map((k) => {
      const [who, id] = k.split(':');
      const p = s.characters[who!]?.project;
      return p && p.id === id ? p.stage : null;
    }));
  }
  if (r.settlements.size) {
    extra.push([...r.settlements].sort().map((id) => {
      const st = s.settlements?.[id];
      return st ? [st.localStanding, st.tradeLink, Object.entries(st.facilities).map(([fid, f]) => `${fid}:${f.status}`).sort()] : null;
    }));
  }
  if (r.communityProjects.size) {
    extra.push([...r.communityProjects].sort().map((id) => {
      const cp = s.communityProjects?.[id];
      return cp ? [cp.stage, cp.status] : null;
    }));
  }
  if (r.acts) extra.push(timelineOf(s).act);
  if (r.threads.size) extra.push([...r.threads].sort().map((id) => s.threads?.[id]?.status ?? 'open'));
  if (r.finaleSealed) extra.push(Boolean(s.finaleSeal));
  if (r.facts.size) extra.push([...r.facts].sort().map((id) => s.facts?.[id]?.value ?? null));
  if (r.owners.size) extra.push([...r.owners].sort().map((t) => s.owners?.[t] ?? null));

  return JSON.stringify([
    s.phase,
    s.control,
    s.locations[s.control],
    // The actor not in control matters once a later phase or a control effect hands them the scene.
    s.locations[s.control === 'boy' ? 'veteran' : 'boy'],
    [...r.flags].map((f) => s.flags[f] ?? null),
    [...r.knows].map((k) => {
      const [who, fact] = k.split(':');
      const hit = (s.characters[who!]?.knowledge ?? []).find((x) => x.fact === fact);
      if (!r.knowsDetail.has(k)) return Boolean(hit);
      return hit ? `${hit.kind}:${hit.certainty ?? ''}:${hit.beliefState ?? 'holds'}:${Boolean(hit.corroborated)}` : null;
    }),
    [...r.statuses].map((w) => s.characters[w]?.status ?? null),
    [...r.promises].map((p) => s.promises.find((x) => x.id === p)?.status ?? null),
    [...r.done].map((d) => s.done.includes(d)),
    [...r.items].map((k) => {
      const [who, item] = k.split(':') as ['boy' | 'veteran', string];
      return (s.inventory[who] ?? []).includes(item);
    }),
    // Only what a gating condition can read: an ability or a pact nobody asks about cannot split states.
    [...r.abilities].sort().map((k) => {
      const [who, id] = k.split(':');
      const a = s.abilities.find((x) => x.who === who && x.id === id);
      if (!r.abilityDetail.has(k)) return Boolean(a);
      return a ? [a.kind ?? '', a.rank ?? 1, a.usesRemaining === undefined ? -1 : a.usesRemaining] : null;
    }),
    // Gifts in an exclusive group always count: two of them held together is a finding, and a merged state would hide the second.
    plan.exclusive.flat().map((x) => s.abilities.some((a) => a.id === x) || s.factions.host.gifts.includes(x) || s.factions.hollow.gifts.includes(x)),
    r.factionMarks ? [s.factions.host.pact, s.factions.host.hostile, Boolean(s.factions.host.revoked), Boolean(s.factions.host.reconciled), s.factions.hollow.pact, s.factions.hollow.hostile, Boolean(s.factions.hollow.revoked), Boolean(s.factions.hollow.reconciled)] : null,
    [...r.standing].map((f) => s.factions[f as 'host' | 'hollow']?.standing ?? null),
    [...r.attention].sort().map((f) => s.factions[f as 'host' | 'hollow']?.attention ?? null),
    [...r.dispositions].sort().map((w) => s.characters[w]?.disposition ?? null),
    clock ? s.clocks[clock.id] ?? null : null,
    s.completed,
    ...(extra.length ? [extra] : []),
  ]);
}

/**
 * The version of the engine, schema and validator logic. A chapter's recorded proof (content/chapters/<id>.validated.json)
 * is trusted only for the version it was written under. Bump it whenever engine.ts, validate.ts or schema.ts change behaviour;
 * tests/validator-version.test.ts fails until you do, and check-content --write-validated must then be run again.
 */
export const VALIDATOR_VERSION = 13;

export interface SearchOptions {
  maxStates?: number;
  rules?: AllegianceRules;
  /** Start the search from this state instead of entering the chapter (slice testing). */
  from?: CampaignState;
  /**
   * Slice mode: entering any phase outside this set counts as reaching the goal,
   * so a single beat can be proved on its own. Hidden-clue errors become warnings.
   */
  slicePhases?: string[];
  /** Also run the authored-chapter lints (E2 clock warnings, targets created by setup, promise payoff). */
  lint?: boolean;
  /** For the promise-payoff lint: promise ids a later chapter reads (see LintOptions). */
  promiseReaders?: readonly string[];
  /**
   * E5 revocation probe: every reachable state that holds a non-mortal ability,
   * a gift, a pact or a covenant is also searched with those stripped and no
   * renewal, and a dead-end there means a mandatory route needs a gift.
   */
  revocation?: boolean;
  /** The coverage lint, run in the stripped graph (turns the stripped search on). */
  coverage?: boolean;
  /** Companion-refusal probe (L4-1): prove reachability still holds if active companions refuse to assist. */
  companionRefusal?: boolean;
}

// ---------------------------------------------------------------------------
// E1 saturation: free actions are applied, never branched on
// ---------------------------------------------------------------------------
interface FreeInfo {
  /** Free affordances whose application can matter: they have effects, or something reads their done mark. */
  free: AffordanceDef[];
}

const freeCache = new WeakMap<ChapterPlan, FreeInfo>();

function freeInfo(plan: ChapterPlan): FreeInfo {
  const cached = freeCache.get(plan);
  if (cached) return cached;
  const doneRead = new Set<string>();
  scanPlan(plan, (o) => { if (Object.keys(o).length === 1 && typeof o.done === 'string') doneRead.add(o.done); });
  const free = allAffordances(plan).filter((a) => isFreeAction(a) && (a.effects.length > 0 || doneRead.has(a.id)));
  const info = { free };
  freeCache.set(plan, info);
  return info;
}

/**
 * Apply every available free action (once each) until nothing changes. Free
 * actions never tick the clock, so this adds no time; the freeActionLints make
 * applying them early equivalent to the player doing so whenever they like.
 */
function saturate(plan: ChapterPlan, state: CampaignState, rules: AllegianceRules | undefined): { state: CampaignState; applied: string[] } {
  const { free } = freeInfo(plan);
  if (!free.length) return { state, applied: [] };
  let cur = state;
  const applied: string[] = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const a of free) {
      if (cur.done.includes(a.id) || !isAvailable(plan, cur, a) || !evaluate(a.requires, cur, plan)) continue;
      cur = resolveActions(plan, cur, [a.id], { forceRoll: 'success', rules, travelGraph: loadTravelGraph() }).state;
      applied.push(a.id);
      changed = true;
    }
  }
  return { state: cur, applied };
}

// ---------------------------------------------------------------------------
// E5 stripping: the same chapter with every revocable patron gift taken away
// while preserving permanent mortal techniques (L3-2).
// ---------------------------------------------------------------------------
const GIFT_FLAGS = new Set(['gift', 'covenant']);

function isRevocablePatronAbility(a: CampaignState['abilities'][number]): boolean {
  if (a.revocable === true) return true;
  if (a.kind === 'boon' || a.kind === 'covenant') return true;
  return a.source !== 'mortal';
}

function holdsGift(s: CampaignState): boolean {
  return (
    s.abilities.some(isRevocablePatronAbility) ||
    [s.factions.host, s.factions.hollow].some((f) => f.gifts.length > 0 || f.pact) ||
    [...GIFT_FLAGS].some((f) => s.flags[f] !== undefined)
  );
}

function stripState(s: CampaignState): CampaignState {
  const out = structuredClone(s);
  out.abilities = out.abilities.filter((a) => !isRevocablePatronAbility(a));
  for (const f of [out.factions.host, out.factions.hollow]) {
    f.gifts = [];
    f.pact = false;
  }
  for (const k of GIFT_FLAGS) delete out.flags[k];
  return out;
}

function stripEffects(effects: Effect[]): Effect[] {
  const out: Effect[] = [];
  for (const e of effects) {
    if ('if' in e) out.push({ ...e, then: stripEffects(e.then), ...(e.else ? { else: stripEffects(e.else) } : {}) });
    else if ('ability' in e) {
      if (e.ability.source === 'mortal' && e.ability.revocable !== true && e.ability.kind !== 'boon' && e.ability.kind !== 'covenant') {
        out.push(e);
      }
    } else if ('revokePatron' in e) {
      // Strip echoAbility grants in the stripped graph so no chapter can lean on a severance echo as a crutch (L3-2).
      const { echoAbility: _echo, ...rest } = e.revokePatron;
      void _echo;
      out.push({ revokePatron: rest });
    } else if ('set' in e) { if (!GIFT_FLAGS.has(e.set)) out.push(e); }
    else if ('faction' in e) {
      const { gift: _gift, pact: _pact, ...rest } = e.faction;
      void _gift;
      void _pact;
      out.push({ faction: rest });
    } else out.push(e);
  }
  return out;
}

/** Companion-refusal probe helpers (L4-1): mark active companions as refusing and prevent re-enabling them. */
function hasActiveCompanion(s: CampaignState): boolean {
  return Object.values(s.characters).some((c) => c.companion?.active && !c.companion.refusing);
}

function refuseCompanionsState(s: CampaignState): CampaignState {
  const out = structuredClone(s);
  for (const c of Object.values(out.characters)) {
    if (c.companion?.active) {
      c.companion = { active: false, refusing: 'probe-refusal' };
    }
  }
  return out;
}

function stripCompanionRestore(effects: Effect[]): Effect[] {
  return effects.map((e) => {
    if ('if' in e) return { ...e, then: stripCompanionRestore(e.then), ...(e.else ? { else: stripCompanionRestore(e.else) } : {}) };
    if ('relation' in e && (e.relation.companionActive === true || e.relation.refusing === null)) {
      const { companionActive: _a, refusing: _r, ...rest } = e.relation;
      void _a;
      void _r;
      return { relation: rest };
    }
    return e;
  });
}

function stripCompanions(plan: ChapterPlan): ChapterPlan {
  return {
    ...plan,
    setup: stripCompanionRestore(plan.setup),
    affordances: plan.affordances.map((a) => ({
      ...a,
      effects: stripCompanionRestore(a.effects),
      ...(a.check ? { check: { ...a.check, failEffects: stripCompanionRestore(a.check.failEffects) } } : {}),
    })),
    phases: plan.phases.map((p) => (p.clock ? { ...p, clock: { ...p.clock, onZero: stripCompanionRestore(p.clock.onZero) } } : p)),
  };
}

/** The plan with no way to gain a gift, a pact or a covenant: no renewal either. */
export function stripGifts(plan: ChapterPlan): ChapterPlan {
  return {
    ...plan,
    setup: stripEffects(plan.setup),
    affordances: plan.affordances.map((a) => ({
      ...a,
      effects: stripEffects(a.effects),
      ...(a.check ? { check: { ...a.check, failEffects: stripEffects(a.check.failEffects) } } : {}),
    })),
    phases: plan.phases.map((p) => (p.clock ? { ...p, clock: { ...p.clock, onZero: stripEffects(p.clock.onZero) } } : p)),
  };
}

// ---------------------------------------------------------------------------
// The search itself
// ---------------------------------------------------------------------------
type Node = { state: CampaignState; path: string[]; terminal: boolean };

interface Graph {
  nodes: Map<string, Node>;
  edges: Map<string, Set<string>>;
  reverse: Map<string, Set<string>>;
  /** Per expanded state: the signatures each committed action leads to. */
  byAction: Map<string, Map<string, string[]>>;
  truncated: boolean;
  starts: string[];
  reachedAffordances: Set<string>;
  reachedEncounterOutcomes: Set<string>;
  terminalsReached: Set<string>;
  revealed: Set<string>;
  exclusiveViolations: string[];
  sliceExits: Set<string>;
}

function explore(plan: ChapterPlan, starts: { state: CampaignState; path: string[] }[], opts: SearchOptions, maxStates: number): Graph {
  const travelGraph = loadTravelGraph();
  const rel = relevanceByPhase(plan);
  const slice = opts.slicePhases ? new Set(opts.slicePhases) : undefined;
  const g: Graph = {
    nodes: new Map(), edges: new Map(), reverse: new Map(), byAction: new Map(), truncated: false, starts: [],
    reachedAffordances: new Set(), reachedEncounterOutcomes: new Set(), terminalsReached: new Set(), revealed: new Set(), exclusiveViolations: [], sliceExits: new Set(),
  };
  const queue: string[] = [];

  const add = (raw: CampaignState, path: string[]) => {
    const sat = saturate(plan, raw, opts.rules);
    const s = sat.state;
    if (sat.applied.length) {
      path = [...path, ...sat.applied];
      for (const id of sat.applied) g.reachedAffordances.add(id);
    }
    if (s.encounters) {
      for (const [eid, rec] of Object.entries(s.encounters)) {
        if (rec.outcome) g.reachedEncounterOutcomes.add(`${eid}:${rec.outcome}`);
      }
    }
    // Checked on every state reached, not only the first of each signature class, because abilities nobody reads are not in the signature.
    for (const group of plan.exclusive) {
      const held = group.filter((x) => s.abilities.some((a) => a.id === x) || s.factions.host.gifts.includes(x) || s.factions.hollow.gifts.includes(x));
      if (held.length > 1 && g.exclusiveViolations.length < 20) g.exclusiveViolations.push(`${held.join(' + ')} after ${path.join(' > ')}`);
    }
    const sig = signature(s, plan, rel);
    if (!g.nodes.has(sig)) {
      const leftSlice = slice !== undefined && !slice.has(s.phase);
      if (leftSlice) g.sliceExits.add(s.phase);
      const terminal = leftSlice || plan.terminals.some((t) => (plan.closing ? !t.continues : t.continues) && s.completed.includes(t.id));
      g.nodes.set(sig, { state: s, path, terminal });
      for (const t of plan.terminals) if (s.completed.includes(t.id)) g.terminalsReached.add(t.id);
      for (const k of Object.keys(s.flags)) if (k.startsWith('seen:')) g.revealed.add(k.slice(5));
      if (!terminal) queue.push(sig);
    }
    return sig;
  };

  for (const st of starts) g.starts.push(add(st.state, st.path));
  while (queue.length) {
    if (g.nodes.size >= maxStates) {
      g.truncated = true;
      break;
    }
    const sig = queue.shift()!;
    const node = g.nodes.get(sig)!;
    const out = new Set<string>();
    const acts = new Map<string, string[]>();
    for (const a of availableAffordances(plan, node.state)) {
      g.reachedAffordances.add(a.id);
      // Free actions are applied by saturation, never branched on; one that is available here is still reachable.
      if (isFreeAction(a)) continue;
      const branches: ('success' | 'failure' | undefined)[] = a.check ? ['success', 'failure'] : [undefined];
      for (const forceRoll of branches) {
        const next = resolveActions(plan, node.state, [a.id], { forceRoll, rules: opts.rules, travelGraph }).state;
        const nsig = add(next, [...node.path, a.id]);
        if (nsig !== sig) {
          out.add(nsig);
          acts.set(a.id, [...(acts.get(a.id) ?? []), nsig]);
          if (!g.reverse.has(nsig)) g.reverse.set(nsig, new Set());
          g.reverse.get(nsig)!.add(sig);
        }
      }
    }
    g.edges.set(sig, out);
    g.byAction.set(sig, acts);
  }
  return g;
}

/** States that can reach a continuing terminal (reverse reachability). */
function canFinish(g: Graph): Set<string> {
  const good = new Set<string>();
  const stack = [...g.nodes.entries()].filter(([, n]) => n.terminal).map(([k]) => k);
  for (const k of stack) good.add(k);
  while (stack.length) {
    const k = stack.pop()!;
    for (const p of g.reverse.get(k) ?? []) if (!good.has(p)) {
      good.add(p);
      stack.push(p);
    }
  }
  return good;
}

/** Fewest committed actions to a terminal, by reverse breadth-first search. */
function distanceToTerminal(g: Graph): Map<string, number> {
  const dist = new Map<string, number>();
  let frontier = [...g.nodes.entries()].filter(([, n]) => n.terminal).map(([k]) => k);
  for (const k of frontier) dist.set(k, 0);
  for (let d = 1; frontier.length; d++) {
    const nextFrontier: string[] = [];
    for (const k of frontier) for (const p of g.reverse.get(k) ?? []) if (!dist.has(p)) {
      dist.set(p, d);
      nextFrontier.push(p);
    }
    frontier = nextFrontier;
  }
  return dist;
}

export function validateChapter(plan: ChapterPlan, prior: CampaignState, opts: SearchOptions = {}): ValidationReport {
  const issues = [...staticCheck(plan, prior), ...tokenIssues(plan), ...(opts.lint ? authoredLints(plan, prior, { promiseReaders: opts.promiseReaders }) : [])];
  if (issues.some((i) => i.severity === 'error')) {
    return { ok: false, issues, explored: 0, truncated: false, terminalsReached: [], unreachedAffordances: [] };
  }
  const maxStates = opts.maxStates ?? 40000;
  const slice = opts.slicePhases ? new Set(opts.slicePhases) : undefined;
  const start = opts.from ?? enterChapter(prior, plan).state;

  const g = explore(plan, [{ state: start, path: [] }], opts, maxStates);
  const { nodes, edges, truncated } = g;
  const good = canFinish(g);
  const startSig = g.starts[0]!;
  if (!truncated) {
    const dead = [...nodes.entries()].filter(([k]) => !good.has(k) && edges.has(k));
    for (const [, n] of dead.slice(0, 5)) {
      issues.push({ severity: 'error', code: 'dead-end', message: `No continuation is reachable after: ${n.path.join(' > ') || '(chapter start)'}`, path: n.path });
    }
    if (dead.length > 5) issues.push({ severity: 'error', code: 'dead-end', message: `${dead.length - 5} more dead-end states` });
  }
  if (!good.has(startSig) && !truncated) {
    issues.push({
      severity: 'error',
      code: 'no-continuation',
      message: plan.closing ? 'The closing chapter start cannot reach its ending terminal' : 'The chapter start cannot reach any continuing terminal',
    });
  }
  for (const v of g.exclusiveViolations.slice(0, 3)) issues.push({ severity: 'error', code: 'exclusive', message: `Mutually exclusive gifts held together: ${v}` });
  for (const f of plan.features.filter((x) => x.hidden)) {
    if (!g.revealed.has(f.id)) issues.push({ severity: truncated || slice ? 'warning' : 'error', code: 'clue', message: `Hidden feature ${f.id} is never revealed` });
  }
  const unreached = plan.affordances.map((a) => a.id).filter((id) => !g.reachedAffordances.has(id));
  for (const id of unreached) issues.push({ severity: 'warning', code: 'unreachable', message: `Action ${id} is never available` });
  if (!truncated && !slice) {
    const declaredOutcomes = new Set<string>();
    for (const a of plan.affordances) {
      walkEffects(a.effects, (e) => {
        if ('encounter' in e && e.encounter.outcome) declaredOutcomes.add(`${e.encounter.id}:${e.encounter.outcome}`);
      });
      if (a.check) {
        walkEffects(a.check.failEffects, (e) => {
          if ('encounter' in e && e.encounter.outcome) declaredOutcomes.add(`${e.encounter.id}:${e.encounter.outcome}`);
        });
      }
    }
    for (const key of [...declaredOutcomes].sort()) {
      if (!g.reachedEncounterOutcomes.has(key)) {
        const [encId, outcome] = key.split(':');
        issues.push({
          severity: 'error',
          code: 'unreachable-encounter-outcome',
          message: `Encounter "${encId}" declares outcome "${outcome}" which is never reachable`,
        });
      }
    }
  }
  if (truncated) issues.push({ severity: 'warning', code: 'truncated', message: `Search stopped at ${maxStates} states; dead-end checks are partial` });

  // E5 and the coverage lint share one search of the stripped (mortal-only) graph.
  let strippedExplored: number | undefined;
  if ((opts.revocation || opts.coverage) && !truncated) {
    const stripped = stripGifts(plan);
    const seeds: { state: CampaignState; path: string[] }[] = [{ state: stripState(start), path: ['(stripped)'] }];
    if (opts.revocation) for (const n of nodes.values()) if (holdsGift(n.state)) seeds.push({ state: stripState(n.state), path: n.path });
    const sg = explore(stripped, seeds, { ...opts, revocation: false, coverage: false }, maxStates);
    strippedExplored = sg.nodes.size;
    if (sg.truncated) {
      issues.push({ severity: 'warning', code: 'truncated', message: `The stripped (revocation) search stopped at ${maxStates} states; its checks are partial` });
    } else {
      const sgood = canFinish(sg);
      const seen = new Set<string>();
      let lost = 0;
      for (const sig of sg.starts) {
        if (sgood.has(sig) || seen.has(sig)) continue;
        seen.add(sig);
        lost++;
        if (lost <= 5) issues.push({ severity: 'error', code: 'dead-end', message: `A mandatory route needs a gift: with every gift stripped, no continuation is reachable after: ${sg.nodes.get(sig)!.path.join(' > ')}`, path: sg.nodes.get(sig)!.path });
      }
      if (lost > 5) issues.push({ severity: 'error', code: 'dead-end', message: `${lost - 5} more states lose every route once gifts are stripped` });
      if (opts.coverage) {
        const dist = distanceToTerminal(sg);
        const hidden: string[] = [];
        for (const [sig, node] of sg.nodes) {
          const d = dist.get(sig);
          if (d === undefined || d === 0 || !sg.edges.has(sig)) continue;
          const acts = sg.byAction.get(sig)!;
          const shown = suggestions(stripped, node.state).map((s) => s.id);
          // "Toward the end" allows a detour of one step: a careful choice (more guard, a person saved) can cost one more beat than the reckless one, and must not read as a dead suggestion.
          const progresses = shown.some((id) => (acts.get(id) ?? []).some((n) => (dist.get(n) ?? Infinity) <= d));
          if (!progresses) hidden.push(node.path.join(' > ') || '(start)');
        }
        for (const p of hidden.slice(0, 5)) issues.push({ severity: 'error', code: 'coverage', message: `None of the first four suggestions moves toward the end after: ${p}` });
        if (hidden.length > 5) issues.push({ severity: 'error', code: 'coverage', message: `${hidden.length - 5} more states show no progressing suggestion` });
      }
    }
  }

  // L4-1 companion-refusal probe: verify no mandatory route depends on an active companion agreeing.
  if (opts.companionRefusal && !truncated) {
    const refusedPlan = stripCompanions(plan);
    const cSeeds: { state: CampaignState; path: string[] }[] = [];
    for (const n of nodes.values()) if (hasActiveCompanion(n.state)) cSeeds.push({ state: refuseCompanionsState(n.state), path: n.path });
    if (cSeeds.length > 0) {
      const cg = explore(refusedPlan, cSeeds, { ...opts, revocation: false, coverage: false, companionRefusal: false }, maxStates);
      if (cg.truncated) {
        issues.push({ severity: 'warning', code: 'truncated', message: `The companion-refusal search stopped at ${maxStates} states; its checks are partial` });
      } else {
        const cgood = canFinish(cg);
        const seen = new Set<string>();
        let lost = 0;
        for (const sig of cg.starts) {
          if (cgood.has(sig) || seen.has(sig)) continue;
          seen.add(sig);
          lost++;
          if (lost <= 5) issues.push({ severity: 'error', code: 'companion-softlock', message: `A mandatory route needs a willing companion: with companions refusing, no continuation is reachable after: ${cg.nodes.get(sig)!.path.join(' > ')}`, path: cg.nodes.get(sig)!.path });
        }
        if (lost > 5) issues.push({ severity: 'error', code: 'companion-softlock', message: `${lost - 5} more states lose every route if companions refuse` });
      }
    }
  }

  const perPhase: Record<string, number> = {};
  for (const n of nodes.values()) perPhase[n.state.phase] = (perPhase[n.state.phase] ?? 0) + 1;

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    issues,
    explored: nodes.size,
    truncated,
    terminalsReached: [...g.terminalsReached],
    unreachedAffordances: unreached,
    perPhase,
    ...(strippedExplored !== undefined ? { strippedExplored } : {}),
    ...(slice ? { sliceExits: [...g.sliceExits] } : {}),
  };
}

/**
 * Slice mode: prove one beat on its own. The search starts at `entry` (build it
 * with tests/support/entry.ts) and treats entering any phase outside `phases`
 * as the goal, so every state in the slice must be able to leave it.
 */
export function validateSlice(plan: ChapterPlan, entry: CampaignState, phases: string[], opts: SearchOptions = {}): ValidationReport {
  return validateChapter(plan, entry, { ...opts, from: entry, slicePhases: phases });
}

/** Aren tokens ({he}, {boy}, ...) left in a plan mean it was never rendered for a protagonist. */
export function tokenIssues(plan: ChapterPlan): ValidationIssue[] {
  const found = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') for (const t of leftoverTokens(v)) found.add(t);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(plan);
  return found.size ? [{ severity: 'error', code: 'token', message: `Unrendered Aren tokens: ${[...found].join(', ')}` }] : [];
}

/** Does any condition in the plan depend on Aren's sex? Then each sex needs its own proof. */
export function dependsOnSex(plan: ChapterPlan): boolean {
  return JSON.stringify(plan).includes('"protagonist":{"sex"');
}

/**
 * Prove a plan for several protagonists (attribute builds, and both sexes
 * when a condition depends on sex). `render` turns the plan into the one a
 * campaign with that protagonist plays. The merged report is ok only if every
 * build is; an action counts as unreachable only if no build reaches it.
 */
export function validateAcrossBuilds(
  render: (sex: Sex) => ChapterPlan,
  prior: CampaignState,
  builds: Attributes[],
  opts: SearchOptions & { sexes?: Sex[] } = {},
): ValidationReport & { builds: number } {
  return runAcrossBuilds(render, prior, builds, opts.sexes, (plan, state) => validateChapter(plan, state, opts));
}

/**
 * validateSlice across the attribute builds (and both sexes when a condition
 * depends on sex). `entry` builds the slice's entry state for a rendered plan
 * and the protagonist being tried, for example with tests/support/entry.ts.
 */
export function validateSliceAcrossBuilds(
  render: (sex: Sex) => ChapterPlan,
  entry: (plan: ChapterPlan, protagonist: CampaignState['protagonist']) => CampaignState,
  phases: string[],
  builds: Attributes[],
  opts: SearchOptions & { sexes?: Sex[] } = {},
): ValidationReport & { builds: number } {
  const prior = blankState(seedFrom('slice'));
  return runAcrossBuilds(render, prior, builds, opts.sexes, (plan, state) => {
    const from = entry(plan, state.protagonist);
    return validateSlice(plan, from, phases, opts);
  });
}

function runAcrossBuilds(
  render: (sex: Sex) => ChapterPlan,
  prior: CampaignState,
  builds: Attributes[],
  sexesOpt: Sex[] | undefined,
  run: (plan: ChapterPlan, state: CampaignState) => ValidationReport,
): ValidationReport & { builds: number } {
  const sexes = sexesOpt ?? (dependsOnSex(render('boy')) ? (['boy', 'girl'] as Sex[]) : (['boy'] as Sex[]));
  const reports: { label: string; r: ValidationReport }[] = [];
  for (const sex of sexes) {
    const plan = render(sex);
    for (const attributes of builds) {
      const state: CampaignState = { ...prior, protagonist: { ...prior.protagonist, sex, attributes } };
      const label = `${sex} ${attributes.grit}/${attributes.wits}/${attributes.heart}/${attributes.nimbleness}`;
      reports.push({ label, r: run(plan, state) });
    }
  }
  const unreached = reports.reduce<string[] | null>((acc, { r }) => (acc ? acc.filter((id) => r.unreachedAffordances.includes(id)) : [...r.unreachedAffordances]), null) ?? [];
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const { label, r } of reports) {
    for (const i of r.issues) {
      if (i.code === 'unreachable') continue;
      const key = `${i.severity}:${i.code}:${i.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      issues.push(reports.length > 1 && i.severity === 'error' ? { ...i, message: `[${label}] ${i.message}` } : i);
    }
  }
  for (const id of unreached) issues.push({ severity: 'warning', code: 'unreachable', message: `Action ${id} is never available with any build` });
  return {
    ok: reports.every(({ r }) => r.ok),
    issues,
    explored: reports.reduce((n, { r }) => n + r.explored, 0),
    truncated: reports.some(({ r }) => r.truncated),
    terminalsReached: [...new Set(reports.flatMap(({ r }) => r.terminalsReached))],
    unreachedAffordances: unreached,
    perPhase: reports.reduce<Record<string, number>>((acc, { r }) => {
      for (const [p, n] of Object.entries(r.perPhase ?? {})) acc[p] = Math.max(acc[p] ?? 0, n);
      return acc;
    }, {}),
    perBuild: reports.map(({ label, r }) => ({ label, explored: r.explored, truncated: r.truncated, perPhase: r.perPhase ?? {} })),
    ...(reports.some(({ r }) => r.sliceExits) ? { sliceExits: [...new Set(reports.flatMap(({ r }) => r.sliceExits ?? []))] } : {}),
    ...(reports.some(({ r }) => r.strippedExplored !== undefined) ? { strippedExplored: reports.reduce((n, { r }) => n + (r.strippedExplored ?? 0), 0) } : {}),
    builds: reports.length,
  };
}
