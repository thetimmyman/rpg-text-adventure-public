/**
 * Pure orthogonal 6-ending composer and immutable FinaleSeal verifier
 *
 * Orthogonal axes (content/drafts/ending-space.md):
 *   - Source: 'above' | 'below' | 'own'  ('own' is ALWAYS reachable, including post-revocation)
 *   - Scale:  'grand' | 'humble'
 *   - Bonds:  specific people who stand with Aren, paired with causal "because ..." clauses
 *   - Manner: Aren's own acts (actor === 'boy'), contrasting grace unbound against binding
 *             terms or coercion without summing any numeric score
 *
 * Strictly player-safe: zero forbidden power words (src/game/powers.ts), zero
 * pronouns for Wren, zero resolution of Corvan's open fate, zero numeric
 * morality scores, and deterministic SHA-256 sealHash verification.
 */
import { createHash } from 'node:crypto';
import { POWER_NAME } from './powers';
import type { CampaignState, CharacterState, FinaleSeal } from './schema';
import { derivedAge, sealFinaleImmutable } from './timeline';

export type EndingSource = 'above' | 'below' | 'own';
export type EndingScale = 'grand' | 'humble';
export type EndingId = `${EndingSource}-${EndingScale}`;

export const ALL_ENDING_SOURCES: readonly EndingSource[] = ['above', 'below', 'own'];
export const ALL_ENDING_SCALES: readonly EndingScale[] = ['grand', 'humble'];

/** Six working titles from content/drafts/ending-space.md (source × scale). */
export const ENDING_TITLES: Record<EndingId, string> = {
  'above-grand': 'The Seat Above',
  'above-humble': 'The Open Sanctuary',
  'below-grand': 'The Patient Court',
  'below-humble': 'The Plain Bargain',
  'own-grand': 'The Warden of the Gate',
  'own-humble': 'The Lamp-mender',
};

export interface ComposedEnding {
  title: string;
  summary: string;
  seal: FinaleSeal;
}

type MannerProfile = {
  kind: 'grace-unbound' | 'binding' | 'mixed' | 'plain';
  summary: string;
};

/** Permanent mortal techniques carried across chapters (kept local to keep endings.ts free of circular imports). */
function mortalTechniques(state: CampaignState): string[] {
  return state.abilities
    .filter((a) => a.source === 'mortal' && a.revocable !== true)
    .map((a) => a.id)
    .sort();
}

/** Replaces authors' internal power names if any appeared in a recorded summary, and trims trailing punctuation. */
function cleanPlayerClause(raw: string): string {
  return raw
    .replace(/\bthe\s+Host\b/gi, POWER_NAME.host)
    .replace(/\bthe\s+Hollow\b/gi, POWER_NAME.hollow)
    .replace(/\bHost\b/g, POWER_NAME.host)
    .replace(/\bHollow\b/g, POWER_NAME.hollow)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '');
}

/** Lowercases an initial plain word unless it starts with a proper noun or "I". */
function lowerClauseStart(s: string): string {
  if (!s) return s;
  if (/^(?:Aren|Liss|Wren|Corvan|Mara|Tovin|Iri|Hobb|Maren|Varrow|Highcairn|Ashford|Waykeeper|Wayroll|I)\b/.test(s)) {
    return s;
  }
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/** Which ending sources are currently reachable. 'own' is ALWAYS open regardless of patron status or revocation. */
export function eligibleEndingSources(state: CampaignState): EndingSource[] {
  const out: EndingSource[] = ['own'];
  if (!state.factions.host.hostile && !state.factions.host.revoked && (state.factions.host.pact || state.factions.host.standing >= 2)) {
    out.push('above');
  }
  if (!state.factions.hollow.hostile && !state.factions.hollow.revoked && (state.factions.hollow.pact || state.factions.hollow.standing >= 2)) {
    out.push('below');
  }
  return out;
}

/** Deterministic SHA-256 hash over every semantic field of FinaleSeal (excluding sealHash itself). */
export function computeFinaleSealHash(seal: Omit<FinaleSeal, 'sealHash'>): string {
  const payload = JSON.stringify({
    endingId: seal.endingId,
    source: seal.source,
    scale: seal.scale,
    lanternHome: seal.lanternHome,
    mannerSummary: seal.mannerSummary,
    innerPotentialPayoff: seal.innerPotentialPayoff,
    namedBonds: seal.namedBonds,
    namedActs: seal.namedActs,
    sealedTurn: seal.sealedTurn,
  });
  return createHash('sha256').update(payload).digest('hex');
}

/** True iff `seal.sealHash` matches the canonical digest of its fields. */
export function verifyFinaleSeal(seal: FinaleSeal): boolean {
  const { sealHash, ...rest } = seal;
  return sealHash === computeFinaleSealHash(rest);
}

/**
 * Reads Aren's own recorded acts (strictly `actor === 'boy'`, excluding Corvan's `actor: 'veteran'` tutorial deeds),
 * promises, repairs, encounters, and unsettled grievances. Never sums a numeric morality score; instead names specific
 * acts and contrasts *grace unbound* (help given without strings) against binding debts or coercion.
 */
function analyzeManner(state: CampaignState): MannerProfile {
  const age = derivedAge(state);
  const arenDeeds = state.deeds.filter((d) => d.actor === 'boy');
  const openHandDeeds = arenDeeds.filter((d) => d.kind === 'mercy' || d.kind === 'courage' || d.kind === 'honesty');
  const bindingDeeds = arenDeeds.filter((d) => d.kind === 'cruelty' || d.kind === 'deceit');
  const arenPromises = state.promises.filter((p) => p.by === 'boy');
  const keptPromises = arenPromises.filter((p) => p.status === 'kept' || p.status === 'released');
  const brokenPromises = arenPromises.filter((p) => p.status === 'broken');
  const encounters = Object.values(state.encounters ?? {});
  const hadAssault = encounters.some((e) => e.initiation === 'assault');
  const hadPlainTerms = encounters.some((e) => e.outcome === 'ceasefire' || e.outcome === 'yield' || e.initiation === 'agreed_duel');
  const unsettledGrievances = Object.values(state.characters)
    .flatMap((c) => (c.grievances ?? []).filter((g) => !g.settled));
  const completedProjects = Object.values(state.communityProjects ?? {}).filter((p) => p.status === 'complete' || p.stage >= p.maxStage);
  const severances = state.growth?.severanceMarks ?? [];

  const graceExamples: string[] = [];
  for (const d of openHandDeeds.slice(0, 2)) {
    const clean = cleanPlayerClause(d.summary);
    if (clean) graceExamples.push(clean);
  }
  if (keptPromises.length > 0 && graceExamples.length < 2) {
    const p = keptPromises[0]!;
    graceExamples.push(`kept the word to ${lowerClauseStart(cleanPlayerClause(p.summary))}`);
  }
  if (completedProjects.length > 0 && graceExamples.length < 3) {
    graceExamples.push(`finished shared repairs at ${completedProjects[0]!.settlementId}`);
  }
  if (hadPlainTerms && !hadAssault && graceExamples.length < 2) {
    graceExamples.push('settled hard crossings on plain terms rather than ambush');
  }
  if (severances.length > 0 && graceExamples.length < 3) {
    graceExamples.push('laid down lent gifts rather than stay bound');
  }

  const bindingExamples: string[] = [];
  for (const d of bindingDeeds.slice(0, 2)) {
    const clean = cleanPlayerClause(d.summary);
    if (clean) bindingExamples.push(clean);
  }
  if (brokenPromises.length > 0 && bindingExamples.length < 2) {
    const p = brokenPromises[0]!;
    bindingExamples.push(`broke the promise to ${lowerClauseStart(cleanPlayerClause(p.summary))}`);
  }
  if (unsettledGrievances.length > 0 && bindingExamples.length < 2) {
    bindingExamples.push(cleanPlayerClause(unsettledGrievances[0]!.summary));
  }
  if (hadAssault && bindingExamples.length < 2) {
    bindingExamples.push('struck without offering terms at a crossing');
  }

  const hasGrace = graceExamples.length > 0;
  const hasBinding = bindingExamples.length > 0;

  if (hasGrace && !hasBinding) {
    return {
      kind: 'grace-unbound',
      summary: `By age ${age}, Aren carried grace unbound — help given without strings (${graceExamples.join('; ')}).`,
    };
  }
  if (hasBinding && !hasGrace) {
    return {
      kind: 'binding',
      summary: `By age ${age}, Aren leaned on binding terms and hard force (${bindingExamples.join('; ')}), leaving witnesses to remember the price.`,
    };
  }
  if (hasGrace && hasBinding) {
    return {
      kind: 'mixed',
      summary: `By age ${age}, both hands stayed on the record side by side: freely given help (${graceExamples.join('; ')}) alongside debts and hard turns (${bindingExamples.join('; ')}).`,
    };
  }
  return {
    kind: 'plain',
    summary: `By age ${age}, Aren walked the lowland roads on plain terms, asking no debt of neighbours along the way.`,
  };
}

function summarizeInnerPotential(state: CampaignState, source: EndingSource): string {
  const evidence = state.threads?.['inner-potential']?.evidenceEvents ?? [];
  const techniques = mortalTechniques(state);
  const severances = state.growth?.severanceMarks ?? [];
  const base = evidence.length > 0
    ? `From ${evidence.length} witnessed turning ${evidence.length === 1 ? 'moment' : 'moments'} and ${techniques.length} practiced mortal skills`
    : `Through ${techniques.length} practiced mortal skills carried on iron, rope, and judgement`;

  if (source === 'own') {
    const revNote = severances.length > 0 ? ' even after putting borrowed gifts back down' : '';
    return `${base}, it stands plain at the end${revNote}: the steadiness that carried the lantern was always your own.`;
  }
  const patron = source === 'above' ? POWER_NAME.host : POWER_NAME.hollow;
  return `${base}, you answered the storm beside ${patron} while knowing the craft and courage in your hands remained your own.`;
}

/** Builds a specific causal "because ..." bond line for one standing companion or ally, with zero Wren pronouns. */
function bondReasonFor(state: CampaignState, c: CharacterState): string {
  const promises = state.promises.filter((p) => p.to === c.id);
  const kept = promises.find((p) => p.status === 'kept');
  const released = promises.find((p) => p.status === 'released');
  const made = promises.find((p) => p.status === 'made');
  const broken = promises.find((p) => p.status === 'broken');

  // 1. Named promises to this person (old-bell, carry-the-roll, return-to-waykeeper, Mara/Tovin/Wren promises).
  if (kept) {
    if (kept.id === 'old-bell') return `${c.name} stayed, because you kept the old-bell lantern promise`;
    if (kept.id === 'carry-the-roll') return `${c.name} stayed, because you carried the Wayroll as promised`;
    if (kept.id === 'return-to-waykeeper') return `${c.name} stayed, because you kept your word to return for the records`;
    return `${c.name} stayed, because you kept the promise to ${lowerClauseStart(cleanPlayerClause(kept.summary))}`;
  }
  if (released) {
    return `${c.name} stayed, because the promise to ${lowerClauseStart(cleanPlayerClause(released.summary))} was released on honest terms`;
  }

  // 2. Character-specific witnessed deeds, flags, projects, and repairs.
  const arenDeeds = state.deeds.filter((d) => d.actor === 'boy');
  const nameRe = new RegExp(`\\b(?:${c.id}|${c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'i');
  const matchingDeed = arenDeeds.find((d) => nameRe.test(d.summary) || (d.because && nameRe.test(d.because)));

  if (c.id === 'wren') {
    const cistern = Boolean(
      state.flags['wren-cistern'] ||
      state.flags['went-back-for-wren'] ||
      arenDeeds.some((d) => /cistern/i.test(d.summary) || (d.because && /cistern/i.test(d.because))),
    );
    if (cistern) return 'Wren stayed, because you went back into the cistern';
    const courtyard = Boolean(
      state.flags['wren-courtyard'] ||
      arenDeeds.some((d) => /courtyard/i.test(d.summary) && /wren/i.test(d.summary)),
    );
    if (courtyard) return 'Wren stayed, because you stood beside Wren in the courtyard';
    if (matchingDeed) return `Wren stayed, because ${lowerClauseStart(cleanPlayerClause(matchingDeed.summary))}`;
    if (made) return `Wren stayed, because your promise holds (${cleanPlayerClause(made.summary)})`;
    return 'Wren stayed, because you never left Wren behind on the road';
  }

  if (c.id === 'liss') {
    if (state.flags.lantern === 'mended') {
      return 'Liss stayed, because you mended and carried the family lantern through';
    }
    if (state.flags.account === 'admitted' || state.flags.account === 'explained') {
      return 'Liss stayed, because you spoke plainly over the bent lantern';
    }
    if (matchingDeed) return `Liss stayed, because ${lowerClauseStart(cleanPlayerClause(matchingDeed.summary))}`;
    return 'Liss stayed, because you kept faith with the family workshop and the road';
  }

  if (c.id === 'waykeeper') {
    if (made && (made.id === 'carry-the-roll' || made.id === 'return-to-waykeeper')) {
      return `${c.name} stayed, because you carried the Wayroll and kept your word on the records`;
    }
    if ((state.inventory.boy ?? []).includes('way-carrier') || state.flags.waykeeper === 'bonded' || state.flags.waykeeper === 'grateful') {
      return `${c.name} stayed, because you guarded the Wayroll and honoured its measure`;
    }
    return `${c.name} stayed, because you met its ledgers on steady terms`;
  }

  if (c.id === 'mara') {
    const taught = state.abilities.some((a) => a.learnedFrom === 'mara');
    const paved = (state.communityProjects?.['ashford-dressed-stone']?.stage ?? 0) >= 1;
    if ((c.project && c.project.stage >= 1) || taught || paved) {
      return `${c.name} stayed, because you steadied her bridgehead joinery bench and carried her craft forward`;
    }
  }

  if (c.id === 'tovin') {
    const taught = state.abilities.some((a) => a.learnedFrom === 'tovin');
    if (taught || c.knowledge.some((k) => k.kind === 'witnessed')) {
      return `${c.name} stayed, because you kept his valley charts honest on the road`;
    }
  }

  if (matchingDeed) {
    return `${c.name} stayed, because ${lowerClauseStart(cleanPlayerClause(matchingDeed.summary))}`;
  }
  const taughtBy = state.abilities.find((a) => a.learnedFrom === c.id);
  if (taughtBy) {
    return `${c.name} stayed, because you carried forward the craft learned at the road`;
  }
  if (c.project && c.project.stage >= 1) {
    return `${c.name} stayed, because you helped carry ${c.project.label ? lowerClauseStart(cleanPlayerClause(c.project.label)) : 'the shared work'} forward`;
  }
  if (made) {
    return `${c.name} stayed, because your promise holds (${cleanPlayerClause(made.summary)})`;
  }
  if (broken) {
    return `${c.name} stayed with eyes open, because honest repair followed a broken promise (${cleanPlayerClause(broken.summary)})`;
  }
  return `${c.name} stayed, because your standing held true through the long road`;
}

function collectNamedBonds(state: CampaignState): string[] {
  const skip = new Set(['boy', 'veteran', 'envoy-host', 'envoy-hollow', 'champion']);
  const standingChars = Object.values(state.characters)
    .filter((c) => !skip.has(c.id) && ['present', 'safe', 'wounded'].includes(c.status))
    .filter((c) => {
      const hasUnsettledMajor = (c.grievances ?? []).some((g) => !g.settled && g.severity === 'major');
      if (hasUnsettledMajor || c.disposition < 0) return false;
      const keptPromise = state.promises.some((p) => p.to === c.id && (p.status === 'kept' || p.status === 'released'));
      return (c.axes?.trust ?? 0) >= 1 || c.disposition >= 1 || keptPromise;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return standingChars.map((c) => bondReasonFor(state, c));
}

function collectNamedActs(state: CampaignState): string[] {
  const acts: string[] = [];
  for (const h of state.history) acts.push(`${h.title}: ${cleanPlayerClause(h.summary)}.`);
  for (const s of Object.values(state.settlements ?? {})) {
    acts.push(`${s.name} stands ${s.localStanding} (${s.tradeLink}).`);
  }
  return acts.slice(0, 10);
}

/**
 * Narrates one of the six content/drafts/ending-space.md endings with its light, its shadow, how Aren's manner
 * colours it (grace unbound vs binding terms), and its ending-specific lantern closing ("a flame goes home").
 */
function endingSummary(
  state: CampaignState,
  source: EndingSource,
  scale: EndingScale,
  lanternHome: string,
  mannerKind: MannerProfile['kind'],
): string {
  const oldBellKept = state.promises.some((p) => p.id === 'old-bell' && p.status === 'kept');
  const lanternMended = state.flags.lantern === 'mended';
  const bellNote = oldBellKept
    ? ' With the promise of the old bell kept, '
    : lanternMended
      ? ' With the mended lantern still burning clear, '
      : ' ';
  const grace = mannerKind === 'grace-unbound';
  const binding = mannerKind === 'binding';

  if (source === 'above' && scale === 'grand') {
    const colour = grace
      ? 'Old friends still stand beside the seat unafraid and say no when you are wrong, while you teach those above to notice ordinary suffering without demanding a fresh debt.'
      : binding
        ? 'The seat is high, yet the room grows quieter and farther from the road, and the people who remain stand there as petitioners who owe you.'
        : 'Protection reaches wider than mortal walls can stretch, though distance threatens to turn old companions into petitioners unless every gift stops making a debt.';
    return `You take a place among ${POWER_NAME.host}, holding shelter over a realm no mortal arm could guard alone. ${colour}${bellNote}Liss taught that a flame goes home: the family lantern burns on the high rail above ${lanternHome}, a small mortal light set where the clouds cannot ignore it.`;
  }

  if (source === 'above' && scale === 'humble') {
    const colour = grace
      ? 'Shelter and healing are given freely, one traveller at a time, with no price written behind the door.'
      : binding
        ? 'Travellers find a roof out of the weather, yet every favour is tallied tightly against the day the lender asks for a return.'
        : 'Shelter and healing stay open one traveller at a time, though the power remains lent and the day will come when those above ask what is owed in return.';
    return `Beside ${POWER_NAME.host}, you keep an open road sanctuary that no storm or lord can close. ${colour}${bellNote}Liss taught that a flame goes home: the family lantern hangs lit over the open threshold at ${lanternHome}, welcoming whoever steps in out of the rain.`;
  }

  if (source === 'below' && scale === 'grand') {
    const colour = grace
      ? 'Every cost is spoken aloud before a mark is set, the dead are tended without cruelty, and mercy breaks the old habit of ruling by fear.'
      : binding
        ? 'Debts are collected from people who had no good choice when they made them, and fear keeps the court quiet even when the tally bites deep.'
        : 'Every cost is spoken aloud, every bargain is kept, and the dead are cared for, though collecting debts from desperate folk leaves fear close at hand.';
    return `You take your place in the patient court of ${POWER_NAME.hollow}, keeper of bargains and of the dead. ${colour}${bellNote}Liss taught that a flame goes home: the family lantern rests steady on the stone desk above the ledgers looking toward ${lanternHome}, holding every measure in plain light.`;
  }

  if (source === 'below' && scale === 'humble') {
    const colour = grace
      ? 'People cross with their eyes open, nobody is tricked, and you soften the hardest tolls when a fair price would turn cruel.'
      : binding
        ? 'Every toll is named openly before a foot touches the boards, yet a fair price stays a cruel one for whoever arrives empty-handed.'
        : 'People cross with their eyes open and nobody is tricked, though even an honest price can still fall cruelly on a tired road.';
    return `Keeping a crossing under the plain measure of ${POWER_NAME.hollow}, you name every toll aloud before anyone steps aboard. ${colour}${bellNote}Liss taught that a flame goes home: the family lantern hangs from the crossing post at ${lanternHome}, lighting the boards honestly for every hand that pays or passes.`;
  }

  if (source === 'own' && scale === 'grand') {
    const colour = grace
      ? 'The Wayroll reaches its warden at last, and you share the watch openly so command never hardens into lonely fear.'
      : binding
        ? 'The gate stands on mortal stone that owes nothing above or below, yet strict command leaves the watchtower colder and lonelier than the road outside.'
        : 'Mortal-made safety owes nothing to anyone and the Wayroll reaches its warden at last, though the work is slow and costly and command grows lonely if you let it.';
    return `Asking nothing of ${POWER_NAME.host} or ${POWER_NAME.hollow}, you become the warden the Brass Waykeeper was waiting for. ${colour}${bellNote}Liss taught that a flame goes home: the family lantern hangs on its iron hook in the gatehouse arch at ${lanternHome}, keeping unborrowed watch along the road.`;
  }

  // own-humble: The Lamp-mender
  const colour = grace
    ? 'Small daily mercies fill a crowded bench, while the wider world’s trouble passes to other hands—a fair trade, not a failing.'
    : binding
      ? 'The workshop stays quiet and the table emptier, for a humble road does not bring friends by itself when old debts go unmended.'
      : 'Small daily mercies anchor the trade among the people who matter, while someone else carries the wider world’s trouble—a fair trade, not a failing.';
  return `Setting aside both ${POWER_NAME.host} and ${POWER_NAME.hollow}, you go home to the family trade at ${lanternHome}. ${colour}${bellNote}Liss taught that a flame goes home: the family lantern hangs trim on its brass hook beside the workbench, steady and bright in your own hands.`;
}

/** Compose one of the 6 orthogonal endings (Above/Below/Own × Grand/Humble) with a verified FinaleSeal. */
export function composeEnding(
  state: CampaignState,
  opts: { source: EndingSource; scale: EndingScale; lanternHome?: string; allowUnqualified?: boolean },
): ComposedEnding {
  if (!opts.allowUnqualified && !eligibleEndingSources(state).includes(opts.source)) {
    throw new Error(`Ending source "${opts.source}" is not eligible for the current campaign state.`);
  }
  const endingId: EndingId = `${opts.source}-${opts.scale}`;
  const lanternHome = opts.lanternHome ?? state.settlements?.['grace-table']?.name ?? 'The Grace Table';
  const manner = analyzeManner(state);
  const innerPotentialPayoff = summarizeInnerPotential(state, opts.source);
  const namedBonds = collectNamedBonds(state);
  const namedActs = collectNamedActs(state);

  const unsigned: Omit<FinaleSeal, 'sealHash'> = {
    endingId,
    source: opts.source,
    scale: opts.scale,
    lanternHome,
    mannerSummary: manner.summary,
    innerPotentialPayoff,
    namedBonds,
    namedActs,
    sealedTurn: state.turn,
  };
  const seal: FinaleSeal = {
    ...unsigned,
    sealHash: computeFinaleSealHash(unsigned),
  };
  return {
    title: ENDING_TITLES[endingId],
    summary: endingSummary(state, opts.source, opts.scale, lanternHome, manner.kind),
    seal,
  };
}

/** Seal a composed ending immutably onto CampaignState (throws ImmutableFinaleError if already sealed). */
export function sealEnding(state: CampaignState, composed: ComposedEnding): CampaignState {
  if (!verifyFinaleSeal(composed.seal)) {
    throw new Error('FinaleSeal digest failed verification before sealing.');
  }
  const next = sealFinaleImmutable(state, composed.seal);
  if (next.threads?.['corvan-fate']) {
    next.threads['corvan-fate'] = { ...next.threads['corvan-fate'], status: 'open', locked: true };
  }
  return next;
}
