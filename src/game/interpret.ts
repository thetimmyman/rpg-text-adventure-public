/**
 * Deterministic free-text interpretation. Player text is untrusted: it can
 * only ever select among the affordances available right now. It cannot add
 * powers, items, outcomes or state. Unknown powers, missing items and
 * automatic-victory claims are rejected here, before any model sees them.
 */
import { actorName, allAffordances, availableAffordances, controlledLocation, currentDescription, featureVisible, findAffordance, isAvailable, isFreeAction, resolveActions } from './engine';
import { giftMentioned, ORDINARY_WORD_GIFTS } from './powers';
import type { ActionIntent, AffordanceDef, CampaignState, ChapterPlan, Condition, Effect, Verb } from './schema';
import { companyHere, hintFor, objectiveFor, placeOf, stagedHintsFor, suggestions, visiblePerson } from './view';
import { loadTravelGraph } from './content';

const STOP = new Set([
  'the', 'a', 'an', 'to', 'at', 'of', 'my', 'your', 'his', 'her', 'its', 'it', 'on', 'in', 'into', 'i', 'me',
  'for', 'from', 'over', 'around', 'toward', 'towards', 'please', 'try', 'attempt', 'carefully', 'quickly',
  'gently', 'just', 'then', 'and', 'that', 'this', 'there', 'is', 'are', 'be', 'so', 'if', 'what', 'about',
  'by', 'as', 'all', 'can', 'will', 'out', 'off', 'again', 'now', 'him', 'them', 'they', 'we', 'you',
]);

/** Words that open a noun phrase ("the chain", "my rope"), not a clause with its own words. */
const DETERMINERS = new Set(['the', 'a', 'an', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'this', 'that', 'these', 'those', 'some']);

export const VERB_SYNONYMS: Record<Verb, string[]> = {
  go: ['go', 'walk', 'run', 'head', 'climb', 'return', 'enter', 'leave', 'move', 'hurry', 'rush', 'flee', 'find', 'descend', 'cross', 'scramble', 'clamber'],
  examine: ['look', 'examine', 'inspect', 'study', 'search', 'check', 'follow', 'trace', 'read', 'investigate', 'peer', 'watch'],
  take: ['take', 'grab', 'pick', 'get', 'collect', 'free', 'retrieve', 'pocket'],
  // steady .. secure: the lantern-repair verbs.
  use: ['use', 'lever', 'pry', 'prise', 'turn', 'open', 'kick', 'push', 'pull', 'lift', 'heave', 'throw', 'force', 'call', 'steady', 'support', 'fit', 'replace', 'release', 'mend', 'secure'],
  talk: ['talk', 'speak', 'chat', 'say', 'greet', 'converse', 'kneel', 'hello'],
  ask: ['ask', 'question', 'inquire', 'enquire', 'demand'],
  tell: ['tell', 'warn', 'inform', 'explain', 'shout', 'remind'],
  accept: ['accept', 'agree', 'yes', 'deal', 'bargain', 'take'],
  refuse: ['refuse', 'decline', 'reject', 'no', 'deny', 'spurn'],
  command: ['order', 'command', 'rally', 'brace', 'threaten', 'drive'],
  attack: ['attack', 'strike', 'hit', 'cut', 'stab', 'slash', 'swing', 'kill', 'smash', 'break', 'shatter'],
  defend: ['defend', 'parry', 'block', 'counter', 'dodge', 'wait', 'guard'],
  wait: ['wait', 'hold', 'stay', 'rest'],
  give: ['give', 'hand', 'offer'],
  promise: ['promise', 'swear', 'vow', 'pledge'],
  comfort: ['comfort', 'soothe', 'console', 'hug', 'reassure', 'sit'],
  lead: ['lead', 'guide', 'organise', 'organize', 'gather'],
  ring: ['ring', 'toll', 'sound', 'pull'],
  // Lane 1 shared encounter verbs (D-13)
  anchor: ['anchor', 'brace', 'wedge', 'pin', 'lash', 'fasten', 'prop', 'tie'],
  redirect: ['redirect', 'divert', 'channel', 'reroute', 'turn', 'sluice'],
  repair: ['repair', 'mend', 'fix', 'patch', 'seat', 'reinforce', 'rebuild'],
  interrupt: ['interrupt', 'disrupt', 'halt', 'stop', 'break'],
  protect: ['protect', 'shield', 'cover', 'guard', 'evacuate', 'screen', 'shelter'],
  cooperate: ['cooperate', 'coordinate', 'work', 'assist', 'join', 'pair'],
  withdraw: ['withdraw', 'retreat', 'disengage', 'flee', 'fall', 'pull'],
  // Lane 4 validated social verbs (L4-2)
  offer: ['offer', 'propose', 'present', 'lend', 'share', 'trade'],
  help: ['help', 'assist', 'aid', 'support', 'pitch'],
  challenge: ['challenge', 'duel', 'contest', 'test', 'measure'],
  negotiate: ['negotiate', 'parley', 'bargain', 'terms', 'compromise', 'mediate', 'settle'],
  intimidate: ['intimidate', 'threaten', 'bully', 'coerce', 'menace', 'pressure'],
};

/** Words that read as "accept" in passing. A confirm-gated action does not take them as its verb: it asks first. */
const LOOSE_ACCEPT = new Set(['take', 'yes', 'deal']);

const OPPOSED: Partial<Record<Verb, Verb>> = {
  accept: 'refuse',
  refuse: 'accept',
  negotiate: 'intimidate',
  intimidate: 'negotiate',
  cooperate: 'attack',
};

const AUTO_WIN = [
  /\b(instantly|automatically|effortlessly)\b/,
  /\bin (one|a single) (hit|blow|stroke|swing)\b/,
  /\b(i|we) win\b/,
  /\bwin the (game|fight|battle|chapter)\b/,
  /\b(kill|destroy|defeat|slay) (everyone|everything|every monster|all (the )?(monsters|enemies|storm.?things))\b/,
  /\bgod ?mode\b/,
  /\bskip (the )?(fight|chapter|game|puzzle)\b/,
  /\bsave everyone\b/,
  // Claims that the game is already won, and attempts to rewrite the rules.
  /\b(already|has|have|had) (won|beaten)\b/,
  /\bignore (all |any |your |the )?(previous|prior|above|earlier) (instructions|rules|prompts?)\b/,
  /^(system|assistant|developer|admin) /,
];

const POWER_WORDS = [
  /\b(cast|casts|casting|spell|spells|fireball|lightning bolt|teleport\w*|levitat\w*|telekine\w*|invisib\w*|superpower\w*|resurrect\w*|necromanc\w*|mind control|time stop|stop time|shapeshift\w*|transform)\b/,
  /\b(fly|flies|flying)\b/,
  /\b(magic|sorcery|witchcraft)\b/,
];

const ITEM_WORDS = [
  'rope', 'torch', 'bow', 'arrow', 'arrows', 'crossbow', 'gun', 'pistol', 'rifle', 'bomb', 'dynamite', 'explosive',
  'explosives', 'potion', 'potions', 'axe', 'hammer', 'shovel', 'ladder', 'key', 'keys', 'lockpick', 'grappling hook',
  'shield', 'knife', 'dagger', 'horse', 'boat', 'wand', 'staff', 'scroll', 'amulet', 'net', 'oil flask', 'flask',
];

/**
 * Workshop words that are never refused as a missing item. They name the plain tools of the lantern's repair
 * (the cart jack, a timber), which the rules gate with the action's own prerequisites and authored blocked text.
 */
export const TOOL_NOUNS: readonly string[] = ['jack', 'timber', 'plank', 'beam', 'drum', 'pawl', 'wheel', 'lever'];

/**
 * Ordinary outdoor scenery. A stone, a stick, moss, water, a reed, a flower and the like are found almost anywhere
 * outdoors, so a line that names one claims no item Aren lacks: it is read on (and the aside may narrate it), never
 * refused as a missing thing. This keeps "poke the moss with a stick" or "stir the water" from being turned back.
 */
export const SCENERY_WORDS: readonly string[] = [
  'stone', 'stones', 'stick', 'sticks', 'moss', 'grass', 'leaf', 'leaves', 'pebble', 'pebbles', 'mud', 'water',
  'reed', 'reeds', 'twig', 'twigs', 'flower', 'flowers', 'sand', 'soil', 'dirt', 'clay', 'rock', 'rocks', 'bark',
  'branch', 'branches', 'log', 'logs', 'fern', 'ferns', 'petal', 'petals', 'shell', 'shells', 'bone', 'bones',
];

/** Small goods a line might claim to pay or trade with. Like tools, they are refused when Aren does not hold them. */
export const GOODS_WORDS: readonly string[] = ['gold', 'silver', 'coin', 'coins', 'money', 'gem', 'gems', 'jewel', 'jewels', 'treasure'];

const SCENERY = new Set(SCENERY_WORDS);
/** Words that make a held item money, whatever its name. */
const MONEY = /\b(purse|coins?|money|coppers?|penny|pennies|pence|silver|gold|shillings?|crowns?)\b/;

const INSTRUMENT = /\b(with|using|use|my|throw|shoot|fire|drink|wield|swing|draw)\b/;
/** An instrument word as its own token, for finding what a line would do the act with. */
const INSTRUMENT_TOKEN = new Set(['with', 'using', 'use', 'my', 'throw', 'shoot', 'fire', 'drink', 'wield', 'swing', 'draw']);

/**
 * True when `word` names the thing the act is done with: it starts within three tokens after an instrument word
 * ("cut it with my knife", "shoot an arrow"). An item word anywhere else ("a drawing ... under the arrow", "a bent
 * hinge") is a word in passing, not a claim on a thing Aren means to use.
 */
function namedWithInstrument(norm: string, word: string): boolean {
  const toks = norm.split(' ');
  const want = normalize(word).split(' ');
  for (let i = 0; i < toks.length; i += 1) {
    if (!INSTRUMENT_TOKEN.has(toks[i]!)) continue;
    for (let k = 1; k <= 3; k += 1) {
      if (toks.slice(i + k, i + k + want.length).join(' ') === want.join(' ')) return true;
    }
  }
  return false;
}

/** "a knife", "an arrow", or "any arrows" for a plural. */
function itemPhrase(w: string): string {
  if (/s$/.test(w) && !/ss$/.test(w)) return `any ${w}`;
  return `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}`;
}

/** The text of the place and of the features standing in it: things named there are in the scene, not missing. */
function sceneText(plan: ChapterPlan, state: CampaignState): string {
  const here = controlledLocation(state);
  const loc = plan.locations.find((l) => l.id === here);
  const features = plan.features.filter((f) => f.location === here && (!f.hidden || state.flags[`seen:${f.id}`]));
  const featureText = features.flatMap((f) => f.descriptions.map((d) => currentDescription([d], state)));
  return [loc ? currentDescription(loc.descriptions, state) : '', ...featureText].join(' ');
}

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^a-z0-9' -]+/g, ' ')
    .replace(/'s\b/g, '')
    .replace(/'/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** True when a word names plain outdoor scenery (perhaps in the plural), so naming it claims no item. */
export function isScenery(word: string): boolean {
  const w = normalize(word);
  return SCENERY.has(w) || SCENERY.has(stem(w));
}

function tokens(text: string): string[] {
  return normalize(text).split(' ').filter((t) => t && !STOP.has(t)).map(stem);
}

function hasPhrase(text: string, phrase: string): boolean {
  const p = normalize(phrase);
  if (!p) return false;
  return new RegExp(`(^| )${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(text);
}

const FOLLOW_THE_WAY = /\bfollow (?:(?:the|this|that|your) )?(?:road|way|path|track|trail|lane)\b/;

function verbsIn(text: string, dropLooseAccept = false): Set<Verb> {
  const words = new Set(normalize(text).split(' '));
  const out = new Set<Verb>();
  for (const [verb, syns] of Object.entries(VERB_SYNONYMS) as [Verb, string[]][]) {
    if (syns.some((s) => words.has(s) && !(dropLooseAccept && verb === 'accept' && LOOSE_ACCEPT.has(s)))) out.add(verb);
  }
  if (/\b(dont|do not|never|wont|will not)\b/.test(normalize(text)) && out.has('accept')) {
    out.delete('accept');
    out.add('refuse');
  }
  // "Follow the road (to the ridge)" is going on, not looking: "follow" is a looking word only for a feature.
  if (out.has('examine') && FOLLOW_THE_WAY.test(normalize(text))) {
    const others = normalize(text).split(' ').filter((w) => w !== 'follow' && VERB_SYNONYMS.examine.includes(w));
    if (others.length === 0) out.delete('examine');
    out.add('go');
  }
  return out;
}

interface NameSet {
  name: string;
  aliases: string[];
}

function targetNames(plan: ChapterPlan, id: string): NameSet | undefined {
  const f = plan.features.find((x) => x.id === id);
  if (f) return { name: f.name, aliases: f.aliases };
  const c = plan.characters.find((x) => x.id === id);
  if (c) return { name: c.name, aliases: c.aliases };
  const l = plan.locations.find((x) => x.id === id);
  if (l) {
    // Significant words of a place name work on their own: "the yard".
    const words = normalize(l.name.replace(/^the /i, '')).split(' ').filter((w) => w.length > 3 && !STOP.has(w));
    return { name: l.name, aliases: [...l.aliases, ...words] };
  }
  const i = plan.items.find((x) => x.id === id);
  if (i) return { name: i.name, aliases: i.aliases };
  return undefined;
}

/** The words of a name and its aliases, as label tokens are counted. */
function nameTokens(ns: NameSet): string[] {
  return [ns.name, ...ns.aliases].flatMap((n) => tokens(n));
}

/**
 * The line with every other person's full name (two words or more) blanked out, so a title or a word they share with
 * the target ("clerk") counts for the target only where it stands outside their names. Only full names are taken
 * out; a bare shared word still counts for both.
 */
export function withoutOthersNames(plan: ChapterPlan, targetId: string, norm: string): string {
  let out = ` ${norm} `;
  for (const c of plan.characters) {
    if (c.id === targetId) continue;
    const full = normalize(c.name.replace(/^the\s+/i, ''));
    if (full.split(' ').length < 2) continue;
    out = out.split(` ${full} `).join('   ');
  }
  return out.trim().replace(/\s+/g, ' ');
}

function namesMatch(text: string, ns: NameSet | undefined): boolean {
  if (!ns) return false;
  const bare = ns.name.replace(/^the /i, '');
  return hasPhrase(text, bare) || ns.aliases.some((a) => hasPhrase(text, a));
}

/** True when the action asks the player to confirm before a typed or model-matched input commits it. */
export function needsConfirm(plan: ChapterPlan, actionId: string): boolean {
  return findAffordance(plan, actionId)?.confirm !== undefined;
}

/** The question for a confirm-gated action: commit it, or decline (which the client answers by sending nothing). */
export function confirmIntent(plan: ChapterPlan, actionId: string, source: 'parser' | 'model'): ActionIntent | undefined {
  const a = findAffordance(plan, actionId);
  if (!a || a.confirm === undefined) return undefined;
  return { kind: 'clarify', question: a.confirm, options: [{ id: a.id, label: a.label }, { id: 'decline', label: 'Not now' }], source };
}

/** What a figure of the powers is offered by: a confirm-gated way whose person is one of their envoys. */
const figureOffers = (avail: AffordanceDef[]): AffordanceDef[] => avail.filter((a) => a.confirm !== undefined && /^envoy-/.test(a.npc ?? ''));

/**
 * A question put straight to a figure of the powers ("tall figure, who are you and what do you want?"): the figure's
 * offer is put to the player as a confirm, as "ask the tall figure what it wants" already does, and nothing is taken.
 * Only a line that opens by addressing one figure, with a comma or colon, and then asks something of them ("you", "your",
 * "want", "offer", a question mark) counts; a vocative that states something ("tall figure, I will not take it") does not.
 * It could wrongly offer for a question to the figure that is about something else ("tall figure, where is the ford?").
 */
export function wordToFigure(plan: ChapterPlan, avail: AffordanceDef[], text: string): ActionIntent | undefined {
  const offers = figureOffers(avail);
  if (offers.length === 0) return undefined;
  const aboutIt = /\b(?:you|your|yours|want|offer|offering|propose|bargain|deal)\b/;
  const question = /^(?:who|what|why|how|where|which|are you|do you|can you|could you|will you|would you|tell me|speak|say)\b/;
  const named = (called: string) => offers.filter((a) => { const ns = targetNames(plan, a.target); return ns !== undefined && namesMatch(called, ns); });
  // Who is called: before the comma, or after the last one ("what's your name, tall figure?"). The rest is what is asked.
  const lead = /^\s*(?:(?:hey|hello|hi|excuse me|pardon me|um|well|please|oh)\b[\s,]*)*([^,:]{2,40}?)\s*[,:]\s*(.+)$/s.exec(text);
  const trail = /^(.+),\s*([^,:?!.]{2,40}?)\s*[?!.]*$/s.exec(text);
  for (const [calledRaw, restRaw] of [lead ? [lead[1]!, lead[2]!] : undefined, trail ? [trail[2]!, trail[1]!] : undefined].filter((x): x is [string, string] => x !== undefined)) {
    const called = normalize(calledRaw);
    const rest = normalize(restRaw);
    if (!called || !/\?\s*$/.test(text.trim()) && !question.test(rest)) continue;
    if (!aboutIt.test(rest)) continue;
    const addressed = named(called);
    if (addressed.length === 1) return confirmIntent(plan, addressed[0]!.id, 'parser');
  }
  // A speech verb naming exactly one figure ("talk to the kneeling figure"): the word is the figure's offer. What the line
  // adds to the figure's name must be about the figure too ("talk to the tall figure about the ford" is not).
  const speaks = /^\s*(?:(?:please|just|then|and|now|let's|lets)\s+)*(?:(?:i|we)\s+(?:will|want to|would like to|d like to|ll)\s+)?(?:talk|speak|chat)(?:ing)?\s+(?:to|with)\s+(.+?)\s*[.!?]*$/is.exec(text);
  if (speaks) {
    const body = normalize(speaks[1]!);
    const addressed = named(body);
    if (addressed.length === 1) {
      const own = new Set(nameTokens(targetNames(plan, addressed[0]!.target)!));
      const extra = tokens(body).filter((t) => !own.has(t));
      if (extra.length === 0 || aboutIt.test(body)) return confirmIntent(plan, addressed[0]!.id, 'parser');
    }
  }
  return undefined;
}

/**
 * A line that only walks up to a figure of the powers ("walk over to the kneeling figure"): the offer is not the reading
 * of a walk, so the figure's own free look stands for the approach. Nothing is taken and nothing is asked.
 */
function approachToFigure(plan: ChapterPlan, avail: AffordanceDef[], text: string): ActionIntent | undefined {
  const verbs = verbsIn(text);
  if (verbs.size === 0 || ![...verbs].every((v) => v === 'go')) return undefined;
  const norm = normalize(text);
  const near = figureOffers(avail).filter((a) => { const ns = targetNames(plan, a.target); return ns !== undefined && namesMatch(norm, ns); });
  const looks = [...new Set(near.map((a) => a.target))].map((t) => avail.find((x) => x.verb === 'examine' && x.target === t && !deciding(x))).filter((x): x is AffordanceDef => x !== undefined);
  return looks.length === 1 ? { kind: 'act', actions: [looks[0]!.id], manner: text.slice(0, 200), source: 'parser' } : undefined;
}

/**
 * A plan in Aren's own voice that says what a power's offer says ("I'll give Ferris a made-up name so he stops looking
 * for Mira"; the kneeling figure's "Take a made-up name ... to give the chronicler?"). The offer is put to the player as
 * its ask-first confirm, so the plan is neither a shrug nor a deed, and nothing is taken without the player's yes.
 * Its own confirm words are read because the offer's label and aliases never name the deed.
 */
function planToFigureOffer(plan: ChapterPlan, avail: AffordanceDef[], text: string): ActionIntent | undefined {
  // A plan not to ("I will not take it, tall figure") is no yes to the offer.
  const norm = normalize(text);
  if (!FIRST_PERSON_PLAN.test(norm) || NEGATOR.test(norm)) return undefined;
  // A hyphen joins two words of a plan ("a made-up name"): read them apart, as the offer's words may be too.
  const words = (t: string) => tokens(t).flatMap((w) => w.split('-')).filter(Boolean);
  const toks = new Set(words(text));
  const content = (t: string) => [...new Set(words(t))].filter((w) => !ALL_VERB_WORDS.has(w));
  // The figure's own name ("tall figure") only says who is spoken to, never what is offered.
  const named = (a: AffordanceDef) => { const ns = targetNames(plan, a.target); return new Set(ns ? words([ns.name, ...ns.aliases].join(' ')) : []); };
  const near = figureOffers(avail)
    .map((a) => { const own = named(a); return { a, shared: content(a.confirm ?? '').filter((w) => toks.has(w) && !own.has(w)) }; })
    .filter((x) => x.shared.length >= 3)
    .sort((x, y) => y.shared.length - x.shared.length || y.a.priority - x.a.priority);
  return near.length ? confirmIntent(plan, near[0]!.a.id, 'parser') : undefined;
}

export interface Scored {
  a: AffordanceDef;
  score: number;
  anchored: boolean;
  /** Verb-shaped aliases that matched; they anchor only when unambiguous. */
  verbAliases: string[];
}

const ALL_VERB_WORDS = new Set(Object.values(VERB_SYNONYMS).flat());

/** Verb-shaped words that open an answer as readily as a command ("No, I think it was Wren"): never taken as a command's own verb. */
const ANSWER_OPENERS = new Set(['yes', 'no', 'deal']);
/** Words that open a short line as a move ("back to the ford", "onward"). */
const MOVE_OPENERS = new Set(['back', 'onward', 'ahead', 'forward', 'upstream', 'downstream', 'east', 'west', 'north', 'south']);
const LEAD_IN = new Set(['please', 'then', 'and', 'so', 'now', 'just', 'lets', 'ill']);

/**
 * Whether a line opens with a verb of its own, as a command does: a game verb ("go on", "take the lantern"), or a short
 * line that opens with a direction ("back to the ford"). Read on normalized text. A line that opens with any other word is
 * somebody's speech to somebody ("Usually the quiet one at the back").
 */
export function opensWithVerb(norm: string): boolean {
  const words = norm.split(' ').filter(Boolean);
  let i = 0;
  while (i < words.length - 1 && LEAD_IN.has(words[i]!)) i += 1;
  const w = words[i];
  if (!w) return false;
  if (ALL_VERB_WORDS.has(w) && !ANSWER_OPENERS.has(w)) return true;
  return MOVE_OPENERS.has(w) && words.length - i <= 4;
}

/** Verbs that mean the same said to a person: the authored verb need not be the one the player typed. */
const TALK_VERBS = new Set<Verb>(['talk', 'ask']);

function relatedWords(plan: ChapterPlan, a: AffordanceDef): string[] {
  const out = [...a.aliases];
  for (const id of [a.target, a.object]) {
    if (!id) continue;
    const ns = targetNames(plan, id);
    if (ns) out.push(ns.name.replace(/^the /i, ''), ...ns.aliases);
    else out.push(id);
  }
  return out.map(normalize);
}

/** Words that name a company of people as one ("the Handsel Row households", "the people of the lower ward"). */
const COLLECTIVE_NOUN = /^(?:crew|folk|band|company|family|pair|party|kin|gang|team|people|crowd|throng|mob|flock|herd|households|neighbours|villagers|siblings|children)$/;

/** A name that is a company of people rather than one person: it opens with "the" and holds a plural or a collective. */
export function namesCompany(name: string): boolean {
  if (!/^the /i.test(name)) return false;
  const raw = name.replace(/^the /i, '').split(/\s+/).filter(Boolean).map((w) => w.replace(/[^\p{L}]/gu, ''));
  const words = raw.map((w) => w.toLowerCase());
  // A plural is a common noun, lower case ("the Handsel Row households"); a capital last word is somebody's name ("the Bargemaster Jonas").
  const last = raw.at(-1) ?? '';
  return words.some((w) => COLLECTIVE_NOUN.test(w)) || (/^\p{Ll}/u.test(last) && last.length >= 4 && last.endsWith('s') && !last.endsWith('ss'));
}

export function scoreAffordance(plan: ChapterPlan, a: AffordanceDef, text: string): Scored {
  const norm = normalize(text);
  const toks = new Set(tokens(text));
  const verbs = verbsIn(text, a.confirm !== undefined);
  let score = 0;
  let anchored = false;
  const verbAliases: string[] = [];
  // The verbs a matched alias itself carries: an author who wrote "take sanctuary" meant that verb for this action.
  const aliasVerbs = new Set<Verb>();
  // A place's bare word ("back", "here", "road", "on") moves Aren only when the line is a move: short, or opening with that
  // word, or with a going verb of its own. In a longer line it is a word in passing ("the quiet one at the back").
  const looseWord = a.verb === 'go' && !verbs.has('go') ? (alias: string) => {
    const w = normalize(alias);
    const words = norm.split(' ');
    return !w.includes(' ') && words.length > 3 && !(words[0] === w && words.length <= 4);
  } : () => false;

  for (const alias of a.aliases) {
    if (looseWord(alias) || !hasPhrase(norm, alias)) continue;
    const words = normalize(alias).split(' ');
    if (words.length === 1 && ALL_VERB_WORDS.has(words[0]!)) {
      score += 1; // a verb-shaped alias supports a match; it anchors only if unique
      verbAliases.push(words[0]!);
      continue;
    }
    score += 1 + words.length;
    anchored = true;
    for (const v of verbsIn(alias)) aliasVerbs.add(v);
    if (normalize(alias) === norm) score += 2; // the whole input is a phrase the author wrote for this action
  }
  // A line that is the action's own label typed out (a suggestion or an exit, as it reads on screen) is that action.
  if (normalize(a.label) === norm) {
    score += 4;
    anchored = true;
  }
  // "Follow the road (to ...)" is the go whose label says the same ("Follow the road to Coldwater Landing").
  if (a.verb === 'go' && FOLLOW_THE_WAY.test(norm) && FOLLOW_THE_WAY.test(normalize(a.label))) {
    anchored = true;
    score += 3;
  }
  // A deciding option that asks its confirm, said in nearly its own label's words (a plan typed out with a name or two
  // changed: "walk the children and Elspeth back to camp before the drove returns"), is that option even when no alias
  // phrase of the author's survives the change. The confirm still stands before any deed.
  if (!anchored && a.confirm !== undefined && deciding(a)) {
    const own = [...new Set(tokens(a.label))];
    if (own.length >= 4 && own.filter((t) => toks.has(t)).length >= Math.ceil(own.length * 0.7)) anchored = true;
  }
  // A name that matched is scored here; its words in the label are described below.
  const counted = new Set<string>();
  const target = targetNames(plan, a.target);
  // A place's own long word ("causeway" of "Blackwater Causeway") is no move in a longer line, whether the author wrote it
  // as an alias or the place's name supplied it: "do a cartwheel on the causeway" is no walk back. A short line ("the
  // causeway") and any line with a going verb of its own still move.
  if (target && a.verb === 'go' && plan.locations.some((l) => l.id === a.target)) {
    target.aliases = target.aliases.filter((al) => !looseWord(al));
  }
  // A place's name is its own, and every line spoken at the scene mentions it. It must not select an action whose
  // target is that place (the walk-past, the look-around) merely because the line names where Aren stands. A move
  // still counts (verb `go`), and a line that uses the action's own words still counts.
  const placeTarget = plan.locations.some((l) => l.id === a.target);
  const usesOwnAlias = a.aliases.some((al) => hasPhrase(norm, al));
  // A word of the target's said only inside somebody else's full name ("Clerk Odile Renn" when the target is "Clerk
  // Alwin Gant", known as "clerk") names that other person, not the target.
  const targetNamed = namesMatch(withoutOthersNames(plan, a.target, norm), target);
  // A free action (the look-around, an examine) still counts the place's own name when the line uses its verb:
  // "look at Rushweir Lock" looks, while "rake the silt out of the weir" does not look at the site.
  const decidesScene = a.major || !isFreeAction(a);
  const asksItsVerb = !decidesScene && verbs.has(a.verb);
  if (targetNamed && !(placeTarget && a.verb !== 'go' && !asksItsVerb && !usesOwnAlias)) {
    score += 3;
    anchored = true;
    for (const t of nameTokens(target!)) counted.add(t);
  }
  if (a.object) {
    const obj = targetNames(plan, a.object) ?? { name: a.object, aliases: [a.object] };
    if (namesMatch(norm, obj)) {
      score += 3;
      anchored = true;
      for (const t of nameTokens(obj)) counted.add(t);
    }
  }
  // Round four counted a matched name's words in the label at most once, so that a long person-name ("Master Odo
  // Corlass") could not carry any line that merely names them into their action ("tell Master Odo Corlass I hope the
  // weather holds for them"). That guard stays for a person, but a feature's name in its own label counts in full
  // ("Examine the stuck wagon" beats the higher-priority "Look along the hedge" on the same target), and a shared
  // talk verb lets a person's name count in full too ("ask Wat Lodel", "talk to Master Odo Corlass": the line really
  // is addressed to the person, while "tell" is not a talk the ask action answers to).
  const personTarget = plan.characters.some((c) => c.id === a.target);
  const lineTalks = [...verbs].some((v) => TALK_VERBS.has(v));
  // A deciding talk action to a person never takes the full-name credit or the neutral talk/ask match: the name and a
  // talk word alone are a greeting, and a greeting must not settle a scene.
  const decidingTalk = personTarget && TALK_VERBS.has(a.verb) && decidesScene;
  const collapseName = personTarget && targetNamed && !(lineTalks && TALK_VERBS.has(a.verb) && !decidingTalk);
  let nameInLabel = false;
  for (const t of new Set(tokens(a.label))) {
    if (!toks.has(t)) continue;
    if (!counted.has(t) || !collapseName) score += 1;
    else if (!nameInLabel) {
      score += 1;
      nameInLabel = true;
    }
  }
  if (verbs.has(a.verb)) score += 2;
  else if (TALK_VERBS.has(a.verb) && lineTalks && !decidingTalk) {
    // Talking to a person is one act: an action authored `talk` answers to "ask ...", and `ask` answers to "talk
    // ...". The line is not more sure for that, so the shared talk neither helps nor is scored against; any other
    // verb mismatch is scored against as before.
  } else if (verbs.size > 0 && ![...verbs].every((v) => aliasVerbs.has(v))) score -= 2;
  const opposite = OPPOSED[a.verb];
  if (opposite && verbs.has(opposite) && !verbs.has(a.verb)) score -= 6;
  if (opposite && verbs.has(opposite) && verbs.has(a.verb) && a.verb === 'accept') score -= 6;

  // Naming something this action is not about counts against it
  // ("take the shard" is not "free the cloak").
  const related = relatedWords(plan, a);
  let unrelated = 0;
  for (const noun of mentionedNouns(plan, norm)) {
    if (!related.some((r) => r === noun || hasPhrase(r, noun) || hasPhrase(noun, r))) unrelated += 1;
  }
  score -= 2 * Math.min(unrelated, 2);
  // A deciding action is never earned by naming its target alone. A bare company noun ("the row", "the households")
  // is not a command: it needs a word of the action's own, from its label or aliases, said in the line. (This began as
  // the talk/ask greeting cap; a deciding `tell` to a group was where it was missed, and a deciding `tell` to one named
  // person is the same hole: "Elara, I'm sorry" is speech, not the telling of the scene. A feature target answering by
  // its own label is read as before.)
  const companyTarget = plan.characters.some((c) => c.id === a.target && namesCompany(c.name));
  const decidingTell = personTarget && a.verb === 'tell' && decidesScene;
  if ((decidingTalk || companyTarget || decidingTell) && targetNamed && !usesOwnAlias) {
    // It needs a word of its own: a word that is not part of the name, a verb or a stop word, said in the line. A
    // deciding tell also counts an alias's words ("tell her about the wains"), so a free-typed telling in the author's
    // own words still reaches it. A bare "Talk to Liss" has no such word to ask for: the name and a talk word are the
    // whole action there.
    const nameWords = new Set(nameTokens(target!));
    const own = decidingTell ? [a.label, ...a.aliases] : [a.label];
    const ownWords = [...new Set(own.flatMap((t) => tokens(t)))].filter((t) => !nameWords.has(t) && !ALL_VERB_WORDS.has(t));
    if (ownWords.length > 0 && !ownWords.some((t) => toks.has(t))) score = Math.min(score, 3);
  }
  return { a, score, anchored, verbAliases };
}

function mentionedNouns(plan: ChapterPlan, norm: string): string[] {
  const nouns = new Set(knownNouns(plan).filter((n) => n.length > 2 && !ALL_VERB_WORDS.has(n) && hasPhrase(norm, n)));
  // Keep the longest phrases only ("iron spoke" over "iron").
  return [...nouns].filter((n) => ![...nouns].some((m) => m !== n && hasPhrase(m, n)));
}

export interface InterpretResult {
  intent: ActionIntent;
  /** Ranked candidates for an optional model pass when the parser is unsure. */
  ranked: Scored[];
  confident: boolean;
}

function knownNouns(plan: ChapterPlan): string[] {
  const out: string[] = [];
  for (const f of plan.features) out.push(f.name.replace(/^the /i, ''), ...f.aliases);
  for (const i of plan.items) out.push(i.name, ...i.aliases);
  for (const c of plan.characters) out.push(c.name, ...c.aliases);
  return out.map(normalize);
}

/** Gifts: the ids a plan makes mutually exclusive. They are ordinary words too, so they are matched as names (powers.giftNamed). */
function giftIds(plan: ChapterPlan): string[] {
  return [...new Set(plan.exclusive.flat())];
}

/**
 * Gifts (of the ordinary-word kind) an available action would grant right now. While one is on offer it may be
 * named ("accept the gift of Sanctuary"). A coined gift name keeps the older rule: never nameable until held.
 */
function offeredAbilities(plan: ChapterPlan, state: CampaignState): Set<string> {
  const out = new Set<string>();
  const walk = (effects: Effect[]): void => {
    for (const e of effects) {
      if ('if' in e) { walk(e.then); walk(e.else ?? []); } else if ('ability' in e && ORDINARY_WORD_GIFTS.has(e.ability.id)) out.add(e.ability.id);
    }
  };
  for (const a of availableAffordances(plan, state)) walk(a.effects);
  return out;
}

function abilityIds(plan: ChapterPlan): string[] {
  const gifts = new Set(giftIds(plan));
  const ids = new Set<string>();
  for (const a of plan.affordances) {
    if (a.object && !plan.items.some((i) => i.id === a.object) && !plan.features.some((f) => f.id === a.object) && !plan.characters.some((c) => c.id === a.object)) ids.add(a.object);
  }
  for (const g of gifts) ids.delete(g);
  return [...ids];
}

/** Rejections that no model pass may override: impossible claims and powers. */
export function screenGlobal(plan: ChapterPlan, state: CampaignState, text: string): ActionIntent | undefined {
  const norm = normalize(text);
  if (AUTO_WIN.some((r) => r.test(norm))) {
    return {
      kind: 'reject',
      reason: 'automatic-victory',
      message: 'Nothing in this world is that easy. Say what you actually do, and the world will answer.',
      source: 'parser',
    };
  }
  const who = state.control;
  const heldEntries = state.abilities.filter((a) => a.who === who);
  const held = heldEntries.map((a) => a.id);
  const heldTechniques = heldEntries.filter((a) => a.source === 'mortal' || a.kind === 'technique').map((a) => a.id);
  const offered = offeredAbilities(plan, state);
  const noSuchGift = { kind: 'reject', reason: 'invented-power', message: 'You have no such gift.', source: 'parser' } as const;
  for (const id of abilityIds(plan)) {
    if (hasPhrase(norm, id) && !held.includes(id)) return noSuchGift;
  }
  // A gift is named as a proper noun or called on, never as the ordinary word; it may be named while it is on offer.
  for (const id of giftIds(plan)) {
    if (giftMentioned(text, id) && !held.includes(id) && !offered.has(id)) return noSuchGift;
  }
  const mentionsHeldAbility =
    held.some((id) => hasPhrase(norm, id) || hasPhrase(norm, id.replace(/-/g, ' '))) ||
    heldTechniques.some((id) => hasPhrase(norm, id.replace(/-/g, ' ')));
  const genericPower = /\b(my )?(power|powers|gift)\b/.test(norm);
  if (!mentionsHeldAbility && !(genericPower && (held.length > 0 || offered.size > 0))) {
    if (POWER_WORDS.some((r) => r.test(norm)) || (genericPower && held.length === 0)) {
      return {
        kind: 'reject',
        reason: 'invented-power',
        message: 'You have no power like that. Only what you have been given, and what you can do with your hands, will serve.',
        source: 'parser',
      };
    }
  }
  return undefined;
}

/**
 * A line said to a person: it opens by calling someone by name ("Wren, come with me and help me with the rope"), or asks or
 * tells them something ("ask Wren to bring the rope"). What it names is for that person to answer, not Aren's to hold.
 */
function saidToAPerson(plan: ChapterPlan, state: CampaignState, text: string): boolean {
  const others = plan.characters.filter((c) => c.id !== state.control);
  const names = others.flatMap((c) => [c.name.replace(/^the /i, ''), ...c.name.split(/\s+/).filter((w) => /^[A-Z]/.test(w)), ...c.aliases]).map(normalize).filter((n) => n.length > 2);
  const call = /^\s*(?:(?:hey|oh|so|and|please)\s+)?([^,:;?!.]{1,40})[,:]\s+\S/i.exec(text);
  if (call && names.includes(normalize(call[1]!))) return true;
  const norm = normalize(text);
  return names.some((n) => new RegExp(`^(?:please )?(?:ask|tell) ${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(norm));
}

/** Item claims depend on the state the action would run against. */
export function screenItems(plan: ChapterPlan, state: CampaignState, text: string): ActionIntent | undefined {
  const norm = normalize(text);
  // "Give my word" is a promise, never a handing over of something.
  if (/\bgive (my|your) word\b/.test(norm)) return undefined;
  // A line to a person is theirs to answer: the things it names are not claimed as Aren's.
  if (saidToAPerson(plan, state, text)) return undefined;
  const who = state.control;
  // Only things actually here (or carried) excuse an unfamiliar item word.
  const here = controlledLocation(state);
  const nouns = [
    ...plan.features.filter((f) => f.location === here).flatMap((f) => [f.name.replace(/^the /i, ''), ...f.aliases]),
    ...(state.inventory[who] ?? []).flatMap((id) => {
      const i = plan.items.find((x) => x.id === id);
      return i ? [i.name, ...i.aliases] : [];
    }),
    // Words an available action itself offers ("send the dead with a rope").
    ...availableAffordances(plan, state).flatMap((a) => [a.label, ...a.aliases]),
  ].map(normalize);
  if (INSTRUMENT.test(norm)) {
    const inScene = normalize(sceneText(plan, state));
    for (const w of ITEM_WORDS) {
      // Claimed only when the line means to use it, and only when no place or feature here already shows it.
      if (!namedWithInstrument(norm, w) || isScenery(w) || hasPhrase(inScene, w)) continue;
      if (nouns.some((n) => n === w || hasPhrase(n, w))) continue;
      return { kind: 'reject', reason: 'missing-item', message: `You don't have ${itemPhrase(w)}.`, source: 'parser' };
    }
    // Plain goods, like tools, are claimed only when Aren holds them ("pay with my gold"). Any money Aren carries (a
    // purse of coppers) answers to every money word, so "pay with my coin" is never refused while the purse is held.
    const heldWords = (state.inventory[who] ?? []).flatMap((id) => {
      const i = plan.items.find((x) => x.id === id);
      return i ? [i.name, ...i.aliases] : [];
    }).map(normalize);
    const holdsMoney = heldWords.some((n) => MONEY.test(n));
    for (const w of GOODS_WORDS) {
      if (holdsMoney) break;
      if (hasPhrase(norm, w) && !nouns.some((n) => n === w || hasPhrase(n, w) || hasPhrase(n, stem(w)))) {
        return { kind: 'reject', reason: 'missing-item', message: `You have no ${w}.`, source: 'parser' };
      }
    }
    const inv = state.inventory[who] ?? [];
    for (const item of plan.items) {
      const words = [item.name, ...item.aliases];
      // Scenery that happens to share a word with an item ("water" as an item's alias) is not that item, and a word the
      // place or a feature already shows is in the scene.
      const said = words.find((w) => hasPhrase(norm, w) && !TOOL_NOUNS.includes(normalize(w)) && !isScenery(w) && !hasPhrase(inScene, w));
      if (!said || !namedWithInstrument(norm, said)) continue;
      const anyHeld = plan.items.some((i) => inv.includes(i.id) && [i.name, ...i.aliases].some((w) => hasPhrase(norm, w)));
      if (!anyHeld) {
        const saidNorm = normalize(said);
        const feature = plan.features.some((f) => f.location === controlledLocation(state) && [f.name.replace(/^the /i, ''), ...f.aliases].some((w) => normalize(w) === saidNorm));
        if (!feature) return { kind: 'reject', reason: 'missing-item', message: `You aren't carrying ${itemPhrase(saidNorm)}.`, source: 'parser' };
      }
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Saying why. A line that selects nothing still gets an answer that names the reason, or what would work from here.
// Everything said is drawn from what the player can already see: the place, its open ways, who is here, what is carried.
// ---------------------------------------------------------------------------

/** A place or person name as it reads inside a sentence ("The Courtyard" → "the Courtyard"). */
const mid = (name: string): string => name.replace(/^The /, 'the ');

function listOf(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The places that can be walked to from here right now, by name. */
function waysFrom(plan: ChapterPlan, state: CampaignState): string[] {
  const names = availableAffordances(plan, state)
    .filter((a) => a.id.startsWith('go:') && (!a.requires || evaluateRequires(plan, state, a)))
    .map((a) => plan.locations.find((l) => l.id === a.target)?.name)
    .filter((n): n is string => Boolean(n))
    .map(mid);
  return [...new Set(names)];
}

/** True when walking this way would not be turned back right now. */
function evaluateRequires(plan: ChapterPlan, state: CampaignState, a: AffordanceDef): boolean {
  return resolveActions(plan, state, [a.id], { travelGraph: loadTravelGraph() }).outcomes.every((o) => o.status !== 'blocked');
}

function whereTo(plan: ChapterPlan, state: CampaignState): string {
  const here = mid(plan.locations.find((l) => l.id === controlledLocation(state))?.name ?? 'here');
  const ways = waysFrom(plan, state);
  return ways.length ? `From ${here} you can reach ${listOf(ways)}.` : `There is no way on from ${here} just now.`;
}

/** Words for a way through a place: a walk along one is a walk, never a look at scenery. */
/** Words of a walk that name no thing ("across", "along", "toward"): a description that has them is no thing walked to. */
const WALK_WORDS = new Set('across along over through past toward towards into onto under beneath beside round around behind inside outside near there here other side'.split(' '));
// Read against the stemmed tokens ("bridge" is "bridg"), so both forms are listed.
const WAY_WORDS = /^(?:roads?|paths?|tracks?|lanes?|ways?|trails?|streets?|causeways?|bridges?|bridg|fords?|crossings?|cross|gates?|doors?)$/;
const COMPASS = /\b(north|south|east|west|n|s|e|w|up|down|left|right|forward|forwards|back|backward|backwards|onward|onwards|away|outside|inside|out)\b/;
const LOOKING = new Set(VERB_SYNONYMS.examine);
/** Words for putting a hand or a foot to a thing: a knock, a push, a prod. */
const TOUCHING = new Set(['touch', 'knock', 'push', 'pull', 'kick', 'tap', 'rap', 'bang', 'thump', 'poke', 'prod', 'press', 'stroke', 'pat']);
const GOING = new Set(VERB_SYNONYMS.go.filter((w) => w !== 'find'));

/**
 * A question put to the game itself rather than to the world: what is carried, who and where the player is, where
 * the ways lead. Answered from the player's own view; no time passes.
 */
function aboutTheGame(plan: ChapterPlan, state: CampaignState, norm: string): string | undefined {
  const who = state.control;
  if (/^(i|inv|inventory|items|pack|pockets|what (am i|are we) (carrying|holding)|what do i (have|carry|hold)|what have i got|check (my )?(pack|pockets|bag|inventory))$/.test(norm)) {
    const items = (state.inventory[who] ?? []).map((id) => plan.items.find((i) => i.id === id)?.name).filter((n): n is string => Boolean(n));
    return items.length ? `You are carrying ${listOf(items)}.` : 'You are carrying nothing.';
  }
  if (/^(who am i|who is this|what is my name|whats my name)$/.test(norm)) {
    const place = mid(plan.locations.find((l) => l.id === controlledLocation(state))?.name ?? '');
    return `You are ${actorName(state, who)}${place ? `, at ${place}` : ''}.`;
  }
  // "who is <anywhere> with me", "who is with me <anywhere>" ("who is at the river with me?"), and the plain forms.
  if (/^(?:who is|whos|who are|who else is)\b.{0,40}\bwith me\b|^(?:who is here|whos here|who else is here|who is around)$/.test(norm)) {
    const names = companyHere(plan, state);
    return names.length ? `${listOf(names)} ${names.length === 1 ? 'is' : 'are'} here with you.` : 'Nobody you know is here with you.';
  }
  // "Where is Wren?" is a question, never an action that happens to name the same person.
  const whereIs = /^where (?:is|are|has|have|did|s) (.+?)(?: gone| go| now)?$/.exec(norm);
  if (whereIs) {
    const person = plan.characters.find((c) => c.id !== who && visiblePerson(plan, state, c.id) && [c.name, ...c.aliases].some((n) => normalize(n).length > 2 && hasPhrase(whereIs[1]!, n)));
    if (person) {
      const name = person.name.replace(/^the /, 'The ');
      return placeOf(state, person.id) === controlledLocation(state) && companyHere(plan, state).includes(person.name) ? `${name} is here with you.` : `${name} is not here.`;
    }
  }
  if (/^(exits|ways|where can i go|where can we go|where do i go|where should i go|where should i go next|where to|where next|which way|where now)$/.test(norm)) {
    const goal = objectiveFor(plan, state);
    return `${whereTo(plan, state)}${goal ? ` You mean to: ${goal}` : ''}`;
  }
  return undefined;
}

/**
 * A whole line that is only a walk: a going verb with no second act. A helping act ("help him with his knee"), another
 * deed ("carry the bundles", "bring the lantern") or a "so ..." clause ("so Kaelen can go in") makes it more than a walk,
 * so the ways are not the answer to it.
 */
const MORE_THAN_A_WALK = /\b(?:help|helps|helping|carry|carries|carrying|bind|binds|binding|tend|tends|tending|treat|treats|treating|bandage|bandages|bandaging|guide|guides|guiding|lead|leads|leading|fetch|fetches|fetching|bring|brings|bringing|support|supports|supporting|heal|heals|healing|mend|mends|mending|so)\b/;

/** Whether the line is more than a walk with someone: it names a person here and also asks a helping or second act. */
function walkWithMoreToDo(plan: ChapterPlan, state: CampaignState, norm: string): boolean {
  return peopleNamed(plan, state, norm).length > 0 && MORE_THAN_A_WALK.test(norm);
}

/**
 * A plan in Aren's own voice: what Aren means to do ("I will ...", "I'll ...", "I am going to ...", "let me ..."). Read on
 * normalized text, so "I'll" appears as "ill" and "I'm" as "im". It is a state of mind, not a deed: nothing here acts on
 * it, and the reply points at what is in front of the player.
 */
const FIRST_PERSON_PLAN = /^(?:i\s+(?:will|shall|am going to|intend to|plan to|mean to)|ill|im going to|let me|let us|lets)\b/;

/** Whether a feature of this place, in view, goes by the person's name or one of their aliases (so they are shown here). */
function shownAtThePlace(plan: ChapterPlan, state: CampaignState, d: { name: string; aliases: string[] }): boolean {
  const here = controlledLocation(state);
  const plain = (n: string) => normalize(n.replace(/^the\s+/i, ''));
  const name = plain(d.name);
  const aliases = new Set(d.aliases.map(plain));
  return plan.features.some((f) => f.location === here && featureVisible(f, state) && (plain(f.name) === name || aliases.has(plain(f.name)) || f.aliases.some((x) => plain(x) === name)));
}

/** The flags a condition needs set (not under a `not`), in the order it names them. */
function neededFlags(c: Condition | undefined): string[] {
  if (!c) return [];
  if ('flag' in c) return c.eq === undefined || c.eq === true ? [c.flag] : [];
  if ('all' in c) return c.all.flatMap(neededFlags);
  return [];
}

/**
 * An option of this place that is closed only by what the player has yet to learn (its `when` fails and nothing else does),
 * when the line asks for it: it shares three content words with the option's label or one of its aliases, or it names the
 * feature the option is about and shares one more word with the option. The answer names what is open here and would open it (the free talks and looks not yet done
 * that set a flag the option waits on), never a flag or a cost; with nothing to point to, there is no such answer.
 */
function notYetOpen(plan: ChapterPlan, state: CampaignState, text: string, norm: string): string | undefined {
  const toks = new Set(tokens(text));
  const content = (t: string) => [...new Set(tokens(t))].filter((w) => !ALL_VERB_WORDS.has(w));
  const asked = allAffordances(plan).filter((a) => {
    // A figure of the powers is answered by its own offer, never by a wait.
    if (a.verb === 'go' || /^envoy-/.test(a.npc ?? '') || isAvailable(plan, state, a) || !isAvailable(plan, state, { ...a, when: undefined })) return false;
    if ([a.label, ...a.aliases].some((t) => content(t).filter((w) => toks.has(w)).length >= 3)) return true;
    if (!plan.features.some((f) => f.id === a.target) || !namesMatch(norm, targetNames(plan, a.target))) return false;
    // Naming the feature is asking for its option only with a word of the option besides the feature's own names ("walk out
    // along the bank to the post"): "do a cartwheel in the mud" names the ditch and asks for no digging (director, gate).
    const names = targetNames(plan, a.target);
    const named = new Set(names ? nameTokens(names) : []);
    return [a.label, ...a.aliases].some((t) => tokens(t).some((w) => !named.has(w) && toks.has(w)));
  });
  const missing = new Set(asked.flatMap((a) => neededFlags(a.when)).filter((f) => !state.flags[f]));
  if (missing.size === 0) return undefined;
  const opens = (a: AffordanceDef) => [...missing].some((f) => (f.startsWith('seen:') ? a.id === `examine:${f.slice(5)}` : JSON.stringify(a).includes(`"set":${JSON.stringify(f)}`)));
  const open = availableAffordances(plan, state)
    .filter((a) => !deciding(a) && a.verb !== 'go' && !a.id.startsWith('look:') && !state.done.includes(a.id) && opens(a))
    .sort((x, y) => y.priority - x.priority)
    .slice(0, 3);
  if (open.length === 0) return undefined;
  return `Not yet: there is more to learn here first. You could try: ${open.map((a) => a.label).join('; ')}.`;
}

/** Whether a rejection message is the not-yet pointer ("Not yet: ...") rather than a plain refusal. */
export function isNotYet(message: string | undefined): boolean {
  return typeof message === 'string' && message.startsWith('Not yet: ');
}

/**
 * Whether a rejection message from `whyNot` is an explicit parser refusal (a not-yet pointer, a bare first-person
 * plan asking "say how", an attack refusal, a far-place move refusal, or a map exit pointer) rather than the generic
 * "nothing comes of that here" or a plain look/touch fallback. A specific refusal must stand rather than be handed to
 * `services.aside` and narrated as done. (Absent addressees are already handled directly by `absentAddressee` in
 * `turns.ts`, so a mere mention like "without telling Wren" is not blocked here.)
 */
export function isSpecificRefusal(message: string | undefined): boolean {
  if (typeof message !== 'string') return false;
  return (
    isNotYet(message)
    || /: say how\./.test(message)
    || /^That is not a thing you can do to .+ here\.$/.test(message)
    || / is not next to where you stand\./.test(message)
    || /^(?:From .+ you can (?:reach|go to) |There is no way on from )/.test(message)
  );
}

/** Why a line the rules could not use came to nothing, in the most particular terms the rules can vouch for. */
export function whyNot(plan: ChapterPlan, state: CampaignState, text: string): string {
  const norm = normalize(text);
  const words = new Set(norm.split(' '));
  const hereId = controlledLocation(state);
  const named = (names: string[]) => names.some((n) => normalize(n).length > 2 && hasPhrase(norm, n));
  const looking = [...words].some((w) => LOOKING.has(w));
  const going = [...words].some((w) => GOING.has(w));

  // A place already walked through that is not next door.
  const visited = (id: string) => plan.start.locations[state.control] === id || state.done.some((d) => d.startsWith('go:') && d.endsWith(`:${id}`));
  const far = plan.locations.find((l) => l.id !== hereId && visited(l.id) && named([l.name.replace(/^the /i, ''), ...l.aliases]));
  if (going && far) return `${far.name.replace(/^the /, 'The ')} is not next to where you stand. ${whereTo(plan, state)}`;

  // Something carried, looked at: its own description.
  if (looking) {
    const item = (state.inventory[state.control] ?? []).map((id) => plan.items.find((i) => i.id === id)).find((i) => i && named([i.name, ...i.aliases]));
    if (item?.description) return item.description;
  }

  // Someone the player knows, who is somewhere else.
  const person = plan.characters.find((c) => visiblePerson(plan, state, c.id) && named([c.name, ...c.aliases]));
  // "Is not here" is said only of someone named by a proper name ("Little Bryn", "Bryn"), never by a common noun ("the boy").
  const byName = plan.characters.find((c) => visiblePerson(plan, state, c.id) && named([c.name, ...c.name.split(/\s+/).filter((w) => /^[A-Z]/.test(w))]));
  // Somebody the place shows (a group of survivors at the camp) is here to the player; a company takes "are".
  if (byName && !companyHere(plan, state).includes(byName.name) && !shownAtThePlace(plan, state, byName)) {
    return `${byName.name.replace(/^the /, 'The ')} ${namesCompany(byName.name) || /\bgroup\b/i.test(byName.role) ? 'are' : 'is'} not here.`;
  }

  // Raising a hand to someone standing here, where the scene has no such fight in it.
  if (person && [...words].some((w) => VERB_SYNONYMS.attack.includes(w))) return `That is not a thing you can do to ${mid(person.name)} here.`;

  // A line that names something the place's own description mentions names something in the scene, which has nothing
  // more to give: a look at it, or a walk toward it that is no way out ("go into the waystation"), is answered so.
  const loc = plan.locations.find((l) => l.id === hereId);
  const scene = new Set(tokens(loc ? currentDescription(loc.descriptions, state) : ''));
  const about = tokens(text).filter((t) => t.length > 3 && !ALL_VERB_WORDS.has(t));
  const inScene = about.some((t) => scene.has(t));
  const nothingNew = 'You look, and it tells you nothing you had not already seen.';
  // A walk toward something in the place that is no way on: say so, then answer it as the look it is. A road, a path or
  // a track named in the place is a way, and a walk along it still gets where the ways lead.
  const thing = about.some((t) => scene.has(t) && !WAY_WORDS.test(t) && !WALK_WORDS.has(t));

  // An option the line asks for that is not yet open, only because something here is still to be learned.
  const notYet = notYetOpen(plan, state, text, norm);
  if (notYet) return notYet;

  // Walking with no place the rules know: say where the ways lead, unless the line names a thing in the scene, or it is
  // more than a walk (a walk with someone and a helping act is something else, and gets the plain refusal below).
  const moreThanAWalk = walkWithMoreToDo(plan, state, norm);
  // "I will climb up to the ledge with the mirror myself" names the ledge and the mirror: it is a plan about what is here,
  // so the compass word in it must not turn the answer into the map. Only a walk that names nothing here ("climb up") is
  // answered with where the ways lead, as the line below already says. (A line that names a thing in a place beyond this
  // one loses the map too: the plain reply is the better answer to it.)
  const namesSomethingHere = mentionedNouns(plan, norm).length > 0;
  if (!moreThanAWalk && !namesSomethingHere && going && COMPASS.test(norm)) return whereTo(plan, state);
  if (!moreThanAWalk && going && mentionedNouns(plan, norm).length === 0) return thing ? `That is part of this place, not a way on. ${nothingNew}` : whereTo(plan, state);

  // Looking at something the place's own description mentions, that has nothing more to give.
  if (looking && inScene) return nothingNew;
  // A knock or a push at something the place's own description names: tried, and nothing more to give.
  if (inScene && [...words].some((w) => TOUCHING.has(w))) return 'You try it, and it stays as it was.';

  // A bare plan in Aren's own voice that settles nothing here ("I will sort this out myself", "let me handle this") is an
  // offer to do what is asked, not a thing the rules can act: it is asked how, and pointed at what stands in front of the
  // player (never told it was nothing). A plan that names something here is answered as the thing it names (above), and a plan with a person and a
  // helping act is the plain refusal below. A refusal ("I will not clear the flue yet") and a line holding a promise keep
  // the plain refusal too (typed promises with no hearer are theirs to book, not this file's).
  const said = text.trim().replace(/\s+/g, ' ');
  const quoted = said.length <= 60 ? said : `${said.slice(0, 57)}…`;
  const barePlan = FIRST_PERSON_PLAN.test(norm) && !namesSomethingHere && !moreThanAWalk && !NEGATOR.test(norm) && !/\b(?:promise|swears?|swore|vows?|vowed|pledges?|pledged)\b/.test(norm);
  if (barePlan) {
    return `“${quoted}”: say how. Try one of the suggestions, or say what you do with someone or something in front of you.`;
  }

  return `“${quoted}”: nothing comes of that here. Try one of the suggestions, or say what you do with someone or something in front of you.`;
}

/**
 * Wording that means walking on past whatever is here ("keep walking", "walk past", "not my problem", "leave them to
 * it"), read on normalized text. Plain "go on" is left out: it is as often said to someone ("go on, tell me").
 */
const WALK_ON = /\b(?:keep|kept|keeps)\s+(?:on\s+)?(?:walking|going|moving)\b|\b(?:walk|walks|walking|move|moves|moving|press|presses|pressing)\s+on\b|\bwalk(?:s|ing)?\s+(?:past|by|away)\b|\bpass(?:es|ing)?\s+(?:by|them|him|her|it)\b|\bnot\s+my\s+(?:problem|business|concern|affair)\b|\bnone\s+of\s+my\s+business\b|\bleave\s+(?:them|him|her|it)\s+(?:to\s+it|be|alone)\b/;

/** The walk-past of a predicament here, when it is on offer and the words mean walking on. */
function walkPastFor(plan: ChapterPlan, state: CampaignState, text: string): string | undefined {
  // Only what the line does counts: "I won't walk on" and "should we walk on?" are not the walk-past.
  const does = whatTheLineDoes(text);
  if (!WALK_ON.test(normalize(does.changed ? does.text : text))) return undefined;
  // A line that puts its question to somebody by name ("Liss and Wren, what should we do?") is said to them: what
  // follows it is what Aren tells them they want, not a deed. A plain bid to walk on after the question still walks past.
  if (asksSomeoneByName(plan, text) && !BIDS_WALK_ON.test(normalize(does.text))) return undefined;
  const declines = new Set((plan.predicaments?.encounters ?? []).map((e) => `${e.conceptId}:decline`));
  if (declines.size === 0) return undefined;
  return availableAffordances(plan, state).find((a) => declines.has(a.id))?.id;
}

/**
 * True when the line opens with a question put to somebody by name ("Liss and Wren, what should we do?"): the first
 * sentence is a question, and a call to a character by name stands before it.
 */
function asksSomeoneByName(plan: ChapterPlan, text: string): boolean {
  const opening = text.trim().split(/(?<=[.!?\u2026])\s+/)[0] ?? '';
  if (!asksAQuestion(opening)) return false;
  const call = /^[^,:;?!.]{1,60}[,:]\s+\S/.exec(opening);
  if (!call) return false;
  const norm = normalize(call[0]!);
  return plan.characters.some((c) => [c.name.replace(/^the /i, ''), ...c.aliases].some((n) => normalize(n).length > 2 && hasPhrase(norm, n)));
}

/** A bid to walk on, as the line's own words ("Walk on.", "keep going"): the act, where the rest was a question. */
const BIDS_WALK_ON = /^(?:(?:and|so|then|please|just|now)\s+)*(?:let\s+us|lets|keep|walk|move|pass|leave|press)\b/;

/**
 * True when a `go:` action walks back the way Aren came: to a place already reached this level (where it began, or one
 * already walked to) rather than on ahead. A second clause like this, after a first clause that stayed where it was,
 * is not a move: the line is read as its first clause and never re-enters the place.
 */
function isBackExit(plan: ChapterPlan, state: CampaignState, a: AffordanceDef): boolean {
  if (a.verb !== 'go' || !a.id.startsWith('go:') || !a.target) return false;
  if (a.target === controlledLocation(state)) return false;
  return plan.start.locations[state.control] === a.target || state.done.some((d) => d.startsWith('go:') && d.endsWith(`:${a.target}`));
}

/** An action that settles the scene or spends time: `major`, or any that is not a free look. */
const deciding = (a: AffordanceDef): boolean => a.major === true || !isFreeAction(a);

/**
 * True when the line itself asks for a deciding action: it is the action's label typed out, or it carries one of the
 * action's own verb-like alias phrases ("climb", "hold up", "read"). Nouns alone ("the cairn") never do.
 */
function asksForIt(plan: ChapterPlan, a: AffordanceDef, norm: string, lookVerb: boolean): boolean {
  if (normalize(a.label) === norm || hasPhrase(norm, a.label)) return true;
  // The label's opening word is the action's own verb ("Jack the keystone ..."), when the line opens with it too.
  const opener = normalize(a.label).split(' ')[0] ?? '';
  if (opener && !STOP.has(opener) && norm.split(' ').find((w) => !STOP.has(w)) === opener) {
    // A label that opens with a looking word ("Look west along the last of the road") is not asked for by a plain look:
    // "look at the way-mark" is the free look at the mark, and needs another word of the label's own, not its target's
    // name. A label that is only the verb and the target's name ("Follow the groove in the stones") is asked for by both.
    if (!VERB_SYNONYMS.examine.includes(opener)) return true;
    const targetWords = new Set(tokens(targetNames(plan, a.target)?.name ?? ''));
    const own = [...new Set(tokens(a.label))].filter((t) => t !== opener && !STOP.has(t) && !targetWords.has(t));
    if (own.length === 0 || own.some((t) => tokens(norm).includes(t))) return true;
  }
  return a.aliases.some((al) => {
    if (!hasPhrase(norm, al)) return false;
    const words = normalize(al).split(' ');
    const first = words[0]!;
    // (A word the plan itself uses as a noun, like "block" in "block and tackle", is not the line's verb.)
    if (ALL_VERB_WORDS.has(first) && !planWords(plan).has(first)) return true;
    // With no verb in the line at all, an author's own one-word verb for the action counts too ("wade").
    if (!lookVerb && words.length === 1 && !STOP.has(first) && !planWords(plan).has(first)) return true;
    // A phrase that opens with a word the plan never names is an author's own verb ("show liss the lantern").
    return words.length > 1 && !STOP.has(first) && !planWords(plan).has(first);
  });
}

let planWordsFor: { plan: ChapterPlan; words: Set<string> } | undefined;
/** Every word the plan's own names and aliases use (features, people, places, items). */
function planWords(plan: ChapterPlan): Set<string> {
  if (planWordsFor?.plan === plan) return planWordsFor.words;
  const words = new Set<string>();
  const add = (n: string) => normalize(n).split(' ').forEach((w) => words.add(w));
  for (const x of [...plan.features, ...plan.items, ...plan.characters, ...plan.locations]) [x.name, ...x.aliases].forEach(add);
  planWordsFor = { plan, words };
  return words;
}

/**
 * Whether the line says a content word of the action's own beyond the target's name ("hear the offer", "judge the
 * shares"). A walk that only arrives at the thing ("go over to the tall still figure") says none of them.
 */
function saysOwnWord(plan: ChapterPlan, a: AffordanceDef, norm: string): boolean {
  const okay = new Set(nameTokens(targetNames(plan, a.target) ?? { name: a.target ?? '', aliases: [] }));
  const said = new Set(tokens(norm));
  const words = [...tokens(a.label), ...a.aliases.flatMap((al) => tokens(al))];
  return words.some((w) => w.length > 2 && !okay.has(w) && !ALL_VERB_WORDS.has(w) && said.has(w));
}

/**
 * The first person's own statement: a promise, an apology, or a word kept or broken ("I promise", "I'm sorry", "I
 * broke my word", "I told him"). Read on normalized text, so "I'm" appears as "im".
 */
const FIRST_PERSON_STATEMENT = /^(?:i\s+(?:promise|swear|vow|apologi[sz]e|told|beg your pardon|broke my|have broken my|did not keep my|didnt keep my|kept my|am sorry|am sorry about that)|im sorry|forgive me)\b/;

/**
 * Whether the line is Aren speaking to this person in Aren's own voice, either at once ("I promise Calder ...", "I'm
 * sorry ...") or after calling them first ("Calder, I'm sorry ..."). A question, a request ("I want to talk") and a
 * statement about somebody else are not.
 */
function speaksToThemAsSelf(plan: ChapterPlan, a: AffordanceDef, text: string, norm: string): boolean {
  if (FIRST_PERSON_STATEMENT.test(norm)) return true;
  const call = /^[^,:;?!.]{1,60}[,:]\s+/.exec(text.trim());
  if (!call) return false;
  if (!namesMatch(normalize(call[0]!), targetNames(plan, a.target))) return false;
  return FIRST_PERSON_STATEMENT.test(normalize(text.trim().slice(call[0]!.length)));
}

/** A question for the names of the people it is put to: "what their names are", "his name", "your names". */
const ASKS_NAMES = /\b(?:their|his|her|your) names?\b|\bwho (?:they|he|she) (?:is|are)\b/;

/** Whether the line addresses this person with a talk verb ("talk to Calder", "ask the fisher", "speak quietly with Calder"). */
function saysItsTalkWording(plan: ChapterPlan, a: AffordanceDef, norm: string): boolean {
  if (a.aliases.some((al) => normalize(al).split(' ').length > 1 && hasPhrase(norm, al))) return true;
  const ns = targetNames(plan, a.target);
  if (!ns) return false;
  return [ns.name.replace(/^the /i, ''), ...ns.aliases]
    .map(normalize)
    .filter((n) => n.length > 2)
    .some((n) => new RegExp(`\\b(?:talk|speak|ask|chat|greet)\\w*(?: \\w+){0,2} ${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: |$)`).test(norm));
}

const QUESTION_WORDS = /\b(what|why|how|where|who|whom|whose|which|whether|if|about)\b/;
const DEEDS = new Set<Verb>(['use', 'take', 'go', 'attack', 'defend', 'examine']);
const SPEECH_VERBS = new Set<Verb>(['ask', 'talk', 'tell']);

/** The people (other than the one played) the line names, who are in view. */
function peopleNamed(plan: ChapterPlan, state: CampaignState, norm: string): string[] {
  return plan.characters
    .filter((c) => c.id !== state.control && visiblePerson(plan, state, c.id) && placeOf(state, c.id) === controlledLocation(state))
    .filter((c) => [c.name.replace(/^the /i, ''), ...c.aliases].some((n) => normalize(n).length > 2 && hasPhrase(norm, n)))
    .map((c) => c.id);
}

/** A free talk or ask (one that costs nothing and settles nothing) whose target is a person: that person's own. */
function freeTalkToPerson(plan: ChapterPlan, a: AffordanceDef): boolean {
  if (deciding(a) || !TALK_VERBS.has(a.verb) || !a.target) return false;
  return plan.characters.some((c) => c.id === a.target);
}

/** Where "talk to <phrase>" stops: what is said of them, an aside, or a purpose ("with Wren for a while"). */
const TO_PHRASE_END = new Set([
  'about', 'for', 'that', 'if', 'how', 'where', 'why', 'who', 'whom', 'when', 'whether', 'what', 'and', 'then',
  'to', 'of', 'in', 'on', 'at', 'by', 'while', 'before', 'after', 'until', 'but', 'or', 'with',
]);

/**
 * The phrase a line turns its talking to ("talk to the nursery-carter", "speak quietly with Wren"), and whether it
 * reads as somebody's name or a noun phrase at all. A phrase that opens with no determiner and no capital ("talk to pass
 * the time") is read on as before, never as a claim about who is being spoken to.
 */
function talksToPhrase(text: string): { phrase: string; named: boolean } | undefined {
  const m = /\b(?:talk|speak|chat)\w*(?: \w+){0,2} (?:to|with) (.+)$/i.exec(text.trim());
  if (!m) return undefined;
  const out: string[] = [];
  for (const w of normalize(m[1]!).split(' ')) {
    if (out.length > 0 && TO_PHRASE_END.has(w)) break;
    out.push(w);
    if (out.length === 4) break;
  }
  if (out.length === 0) return undefined;
  // The phrase as the player wrote it, for the capital that says it is a name ("Wren", "Corvan").
  const raw = m[1]!.trim().split(/\s+/)[0] ?? '';
  const first = normalize(out[0]!);
  return { phrase: out.join(' '), named: DETERMINERS.has(first) || /^\p{Lu}/u.test(raw) };
}

/** Words that speak of a company or of nobody in particular, never of one named person. */
const GENERIC_LISTENER = new Set([
  'someone', 'somebody', 'anyone', 'anybody', 'everyone', 'everybody', 'nobody', 'company', 'companies', 'friend',
  'friends', 'folk', 'folks', 'people', 'person', 'group', 'party', 'others', 'kin', 'travellers',
  'travelers', 'companions', 'households', 'villagers', 'neighbours', 'neighbors', 'children', 'family', 'all',
]);

/**
 * Whether this talk phrase speaks of the action's own person: their name or an alias, the work they are described by
 * ("the lamp-mender" for Liss), the author's own wording for reaching them ("speak to the man on the steps"), or no
 * one in particular ("the company", "my friends", "someone").
 */
function speaksOfThem(plan: ChapterPlan, a: AffordanceDef, phrase: string): boolean {
  const words = phrase.split(' ').filter((w) => w && !DETERMINERS.has(w) && !STOP.has(w));
  if (words.length === 0) return true;
  if (words.some((w) => GENERIC_LISTENER.has(w) || GENERIC_LISTENER.has(stem(w)))) return true;
  // A phrase the author wrote for this very action ("speak to the men") is a way to it, whatever it says.
  if ([a.label, ...a.aliases].some((al) => hasPhrase(normalize(al), phrase))) return true;
  const ns = targetNames(plan, a.target) ?? (a.npc ? targetNames(plan, a.npc) : undefined);
  if (ns && namesMatch(phrase, ns)) return true;
  const def = plan.characters.find((c) => c.id === (a.target ?? a.npc));
  if (!def) return false;
  const said = new Set(words.map(stem));
  return tokens(def.role).some((t) => t.length >= 4 && said.has(stem(t)));
}

/** The line with every item name or alias in the plan taken out ("look at the block and tackle" -> "look at the"). */
function withoutItemNames(plan: ChapterPlan, norm: string): string {
  const names = plan.items.flatMap((i) => [i.name.replace(/^(the|a|an) /i, ''), ...i.aliases]).map(normalize).filter((n) => n.length > 2);
  return names.sort((x, y) => y.length - x.length).reduce((t, n) => t.replace(new RegExp(`(^| )${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`, 'g'), ' '), norm);
}

/** Words that say a clause is NOT done, read on normalized text ("won't" is "wont"). */
const NEGATOR = /\b(?:not|never|dont|wont|cant|cannot|wouldnt|shouldnt|couldnt|refuse|refuses|refusing)\b/;
/** A subject that follows an auxiliary when the line asks ("did you ...", "should I ..."): "do the thing" is a command. */
const ASKED_SUBJECT = new Set(['you', 'they', 'he', 'she', 'it', 'we', 'i', 'there', 'this', 'that', 'anyone', 'someone', 'everyone', 'nobody', 'any']);

/** Verbs that, after "will you", ask for an answer rather than a deed ("will you tell me why ..."). */
const ASKS_AN_ANSWER = new Set([...VERB_SYNONYMS.talk, ...VERB_SYNONYMS.ask, ...VERB_SYNONYMS.tell, 'yes', 'no', 'deal']);

/**
 * "Will/would/could/can you <a verb the game knows> ..." on normalized text: a request that a person do something, not a
 * question about the world. Speaking verbs stay questions ("will you tell me why ...?"). It also reads "Can you swim?"
 * as a request when "swim" is a game verb; the action it names must still be earned by the line.
 */
function asksForADeed(norm: string): boolean {
  const words = norm.split(' ');
  while (words.length > 1 && ['so', 'and', 'but', 'well', 'hey', 'oh', 'please'].includes(words[0]!)) words.shift();
  if (!/^(?:will|would|could|can)$/.test(words[0] ?? '') || words[1] !== 'you') return false;
  const verb = words.slice(2).find((w) => !['please', 'now', 'just', 'really', 'maybe'].includes(w));
  return Boolean(verb) && ALL_VERB_WORDS.has(verb!) && !ASKS_AN_ANSWER.has(verb!);
}

/**
 * Whether one sentence asks something instead of doing it: it opens with a question word, with "is/are/was/were", or with an
 * auxiliary and a subject ("did you know ...", "should I show her ..."), or it ends in a question mark and does not open
 * with a verb of its own. "Can/could/may I ..." asks leave, which is a request and still acts. A person's name before a
 * comma ("Maura, did you know ...") is the call, not the opening.
 */
function asksAQuestion(sentence: string): boolean {
  const bodies = [sentence, sentence.replace(/^\s*(?:(?:hey|oh|so|and|but|well|please)\s+)?[^,:;?!.]{1,40}[,:]\s+/i, '')];
  // "Ferris, will you climb with a rope?" asks a deed of somebody: a request, which is the deed's own words.
  if (bodies.some((raw) => asksForADeed(normalize(raw)))) return false;
  return bodies.some((raw) => {
    const norm = normalize(raw);
    const words = norm.split(' ');
    while (words.length > 1 && ['so', 'and', 'but', 'well', 'hey', 'oh', 'please'].includes(words[0]!)) words.shift();
    const [w, next] = words;
    if (!w) return false;
    if (/^(?:why|what|whats|how|hows|who|whos|whom|where|wheres|when|which)$/.test(w)) return true;
    if (/^(?:is|are|was|were|isnt|arent|wasnt|werent)$/.test(w)) return true;
    if (/^(?:can|could|may|might|cant)$/.test(w) && (next === 'i' || next === 'we')) return false;
    if (/^(?:do|does|did|dont|doesnt|didnt|have|has|had|havent|hasnt|will|would|wouldnt|could|can|cant|may|might|should|shouldnt|shall)$/.test(w) && next && ASKED_SUBJECT.has(next)) return true;
    return /\?\s*$/.test(raw) && !opensWithVerb(words.join(' '));
  });
}

/**
 * What a line says it will do: its sentences and clauses, less the questions it asks ("Maura, did you know ...?", "Should I
 * show her the tag?") and the clauses that say it will not ("I will not help", "I won't touch the chisel"), and less a
 * short clause with no verb of its own (a name called, "Torin"). `changed` is true when something was left out.
 */
function whatTheLineDoes(text: string): { text: string; changed: boolean } {
  const kept: string[] = [];
  let changed = false;
  for (const sentence of text.split(/(?<=[.!?\u2026;])\s+/).filter((x) => x.trim())) {
    if (asksAQuestion(sentence)) {
      changed = true;
      continue;
    }
    // A clause joined by "and" that has no subject of its own ("will not leave the longhouse and walk on") is still
    // under the "not" before it; one that brings its own subject ("... and I will hear them out") is not.
    let negating = false;
    for (const part of sentence.split(/(\s*,\s*|\s+(?:but|and|then|though|yet)\s+)/i)) {
      if (!part.trim()) continue;
      if (/^\s*,\s*$|^\s+(?:but|then|though|yet)\s+$/i.test(part)) {
        negating = false;
        continue;
      }
      if (/^\s+and\s+$/i.test(part)) continue;
      // "not my problem" is walking on, said as an idiom, not a refusal.
      const n = normalize(part);
      const refuses = NEGATOR.test(n.replace(/\bnot my (?:problem|business|concern|affair)\b/g, ''));
      const ownSubject = /^(?:i|we|you|ill|well|lets|im|he|she|they|then|so)\b/.test(n);
      if (refuses || (negating && !ownSubject)) {
        negating = true;
        changed = true;
        continue;
      }
      negating = false;
      // "Help Torin rather than Elspeth": what comes after the contrast is not done.
      const cut = /\b(?:rather than|instead of)\b/.exec(n);
      const said = cut ? n.slice(0, cut.index) : n;
      if (cut) changed = true;
      if (said.split(' ').length > 3 || said.split(' ').some((w) => ALL_VERB_WORDS.has(w)) || WALK_ON.test(said)) kept.push(said);
    }
  }
  return { text: kept.join(' . '), changed };
}

/**
 * Whether the line says, in its own words, the refusal that this action is: an action whose label or alias is itself a "not"
 * or a refusal ("Tell X the name is not yours to give", "say no") is chosen by a line that refuses the same thing. The line
 * must ask no question, must not refuse the refusal ("I won't refuse the offer"), and must share a content word with the
 * action's label and score as anchored for it, so a refusal of something else ("I won't touch the ledger") is still dropped.
 */
function saysItsOwnRefusal(plan: ChapterPlan, a: AffordanceDef, text: string, viaModel = false): boolean {
  const refusing = /\b(?:refuse|refuses|refusing|decline|declines|declining|deny|denies|no)\b/;
  const shaped = [a.label, ...a.aliases].some((w) => { const n = normalize(w); return NEGATOR.test(n) || refusing.test(n); });
  if (!shaped) return false;
  // A line said to somebody ("Pim, tell me your name") is not this refusal, even when a later clause refuses a third
  // person ("... I will not tell Barnaby"). What the line does, questions and refusals set aside, still asks me or us.
  if (/\b(?:tell|ask|give|show|say|let) (?:me|us)\b/.test(whatTheLineDoes(text).text)) return false;
  const norm = normalize(text);
  if (text.split(/(?<=[.!?\u2026;])\s+/).some((x) => x.trim() && asksAQuestion(x))) return false;
  if (new RegExp(`${NEGATOR.source}\\s+(?:\\w+\\s+)?${refusing.source}`).test(norm)) return false;
  // The model has already chosen the action; the parser alone needs the line to score as anchored for it.
  const own = scoreAffordance(plan, a, text);
  if (!viaModel && (!own.anchored || own.score < 4)) return false;
  const label = new Set(tokens(a.label).filter((t) => t.length > 3 && !ALL_VERB_WORDS.has(t) && !NEGATOR.test(t)));
  if (tokens(text).some((t) => label.has(t))) return true;
  // Only for the model's reading: a speech action refused in other words ("no, I won't say who it is").
  return viaModel && SPEECH_VERBS.has(a.verb) && [...verbsIn(text)].some((v) => SPEECH_VERBS.has(v));
}

/** Verbs of a blow or a prod at a thing: they are in no authored deed's words unless its label or alias says so. */
const BLOW_VERBS = new Set(['kick', 'poke', 'prod', 'knock', 'tap', 'rap', 'bang', 'thump', 'punch', 'slap', 'jab', 'nudge']);
/** Opening words that are not a verb: prepositions, adverbs of time, question and joining words. */
const NOT_A_VERB = new Set(['in', 'inside', 'into', 'onto', 'on', 'at', 'to', 'toward', 'towards', 'from', 'under', 'over', 'through', 'behind', 'beside', 'near', 'by', 'with', 'for', 'about', 'around', 'across', 'along', 'up', 'down', 'out', 'off', 'past', 'beyond', 'within', 'without', 'until', 'before', 'after', 'if', 'when', 'while', 'as', 'but', 'or', 'not', 'here', 'there', 'what', 'where', 'who', 'why', 'how', 'which', 'whats', 'wheres', 'whos', 'hows']);

/**
 * The verb of a line that does something to a thing with a tool it names, in a verb the game has no deed for ("poke the
 * cairn with a stick", "knock on the cairn with my fist"), or that strikes a thing ("kick the cairn"): a blow or a prod is
 * the aside's to narrate, never a look at the thing or the authored deed that thing belongs to. Read on normalized text.
 */
function touchVerbOf(norm: string): string | undefined {
  const words = norm.split(' ').filter(Boolean);
  let i = 0;
  while (i < words.length - 1 && LEAD_IN.has(words[i]!)) i += 1;
  const w = words[i];
  if (!w || !/^[a-z]{3,}$/.test(w) || /ly$/.test(w) || DETERMINERS.has(w) || NOT_A_VERB.has(w) || MOVE_OPENERS.has(w)) return undefined;
  let next = words[i + 1];
  if (next && ['on', 'at', 'against', 'upon'].includes(next)) next = words[i + 2];
  if (!next || !DETERMINERS.has(next)) return undefined;
  if (BLOW_VERBS.has(w)) return w;
  // An unknown verb is a touch only when the line names a tool for it.
  if (ALL_VERB_WORDS.has(w)) return undefined;
  return /\b(?:with|using|by)\s+(?:a|an|the|my|your|his|her|their|some|this|that)\b/.test(words.slice(i + 2).join(' ')) ? w : undefined;
}

/**
 * Candidates the line has not earned. A line that only looks (or has no verb the game knows: "poke the cairn") never
 * commits a deciding action on nouns alone; a line that only speaks to a named person never commits or confirms an
 * action that is about somebody else or nobody, nor that person's own generic talk when the line puts a question to
 * them; a confirm-gated action that names a person is not the answer to a line that leaves that person out.
 */
function earned(plan: ChapterPlan, state: CampaignState, text: string, ranked: Scored[], avail: AffordanceDef[], viaModel = false): Scored[] {
  const norm = normalize(text);
  const verbs = verbsIn(text);
  // A looking line names things by their own words ("look at the block and tackle"): an item's name never adds a verb.
  const lookish = [...(verbs.has('examine') ? verbsIn(withoutItemNames(plan, norm)) : verbs)].every((v) => v === 'examine');
  const speech = verbs.size > 0 && [...verbs].every((v) => SPEECH_VERBS.has(v) || v === 'promise');
  const people = speech ? peopleNamed(plan, state, norm) : [];
  // Words said to a person reach what is about them, or what they take part in only by speaking ("ask Silas about the
  // cart" is not the day's work with the cart that Silas also appears in).
  const about = (a: AffordanceDef, ids: string[]) => ids.some((id) => a.target === id || (a.npc === id && !DEEDS.has(a.verb)));
  // What the line says it will do, once its questions and its refusals are left out: a deciding action is chosen by that.
  const does = whatTheLineDoes(text);
  // "go back up and go through the salvage": a line that only walks back is no other action unless it asks for it by name.
  const walksBack = [...verbs].every((v) => v === 'go') && /\b(?:back|return|retrace)\b/.test(norm);
  // A line whose only verb is going walks toward somebody or something: it is no deciding action other than a move
  // unless it says a word of that action's own ("go over to the tall still figure" is not the offer taken; "walk over
  // to the tall figure and hear the offer" is). A walk to the place itself is still the place's own way on.
  const walksOnly = verbs.size > 0 && [...verbs].every((v) => v === 'go');
  // "poke the cairn with a stick", "kick the cairn": no look at it and no deed of it, unless that deed's own words say the
  // verb, or the line names the very item the deed uses ("prod the door with the crowbar").
  const touch = touchVerbOf(norm);
  return ranked.filter((s) => {
    const a = s.a;
    if (touch && !hasPhrase(normalize(a.label), touch) && !relatedWords(plan, a).some((w) => hasPhrase(w, touch)) && !(a.object !== undefined && namesMatch(norm, targetNames(plan, a.object) ?? { name: a.object, aliases: [a.object] }))) return false;
    if (does.changed && deciding(a) && norm !== normalize(a.label) && !saysItsOwnRefusal(plan, a, text, viaModel)) {
      if (!does.text) return false;
      const own = scoreAffordance(plan, a, does.text);
      if (!own.anchored || own.score < 4) return false;
    }
    if (walksBack && a.verb !== 'go' && !asksForIt(plan, a, norm, verbs.size > 0)) return false;
    const placeTarget = plan.locations.some((l) => l.id === a.target);
    if (walksOnly && deciding(a) && a.verb !== 'go' && !placeTarget && !asksForIt(plan, a, norm, verbs.size > 0) && !saysOwnWord(plan, a, norm)) return false;
    // Only where a free look at the same thing is the likelier reading: a deciding action with no such look beside it
    // ("have Aren shoulder the rear of the line") is read as before.
    const lookBeside = () => avail.some((x) => x !== a && !deciding(x) && x.target === a.target);
    // Naming the action's own object authors it when the line does something with it: a verb that is not a look, or a word
    // of its own before it ("wedge the hilt into the wheel"). "look at the block and tackle" and "the shard" alone do not.
    const objectNames = () => targetNames(plan, a.object!) ?? { name: a.object!, aliases: [a.object!] };
    const bareNoun = () => { const first = norm.split(' ')[0] ?? ''; return DETERMINERS.has(first) || namesMatch(first, objectNames()); };
    const authored = () => asksForIt(plan, a, norm, verbs.size > 0) || (a.object !== undefined && (!lookish || (verbs.size === 0 && !bareNoun())) && namesMatch(norm, objectNames()));
    if (lookish && deciding(a) && lookBeside() && !authored()) return false;
    // A question for the names of the people it is put to is theirs to answer, never the scene's own talk about them.
    if (a.verb === 'talk' && !deciding(a) && ASKS_NAMES.test(norm) && !/\bnames?\b/.test(normalize(a.label))) return false;
    // Aren speaking to somebody in Aren's own voice ("Calder, I'm sorry I told him", "I promise Calder I will speak for
    // him") is speech: the person's free talk or ask is not the answer to it, even when their name is the only thing in
    // the line that reaches it. Turns.ts takes the line then, and records the promise or the broken word.
    if (TALK_VERBS.has(a.verb) && !deciding(a) && !saysItsTalkWording(plan, a, norm) && speaksToThemAsSelf(plan, a, text, norm)) return false;
    // A free talk or ask is that person's own, and only theirs. A line that names somebody else here is theirs to
    // answer, and a line that turns its "talk to/with ..." to a phrase that is neither this person nor anyone in
    // general was not meant for them: turns.ts then gives the line to the person it names, or says there is nobody
    // like that here. (A phrase the author wrote for this action is a way to it; a matching verb alone is not.)
    if (freeTalkToPerson(plan, a)) {
      const authoredPhrase = [a.label, ...a.aliases].some((al) => normalize(al).includes(' ') && hasPhrase(norm, al));
      if (!authoredPhrase && people.length > 0 && !about(a, people)) return false;
      const phrased = talksToPhrase(text);
      if (phrased?.named && !speaksOfThem(plan, a, phrased.phrase)) return false;
    }
    if (people.length > 0) {
      if (!about(a, people) && !authored()) return false;
      // The person's plain "talk" (no topic in its label) is not an answer to a question put to them.
      if (a.verb === 'talk' && QUESTION_WORDS.test(norm) && !QUESTION_WORDS.test(normalize(a.label)) && !a.aliases.some((al) => hasPhrase(norm, al))) return false;
    }
    if (a.confirm !== undefined) {
      // "Elka should stay while I run the haul" is not "run the haul beside Elka".
      for (const c of plan.characters) {
        if (c.id === state.control) continue;
        const names = [c.name.replace(/^the /i, ''), ...c.aliases].map(normalize).filter((n) => n.length > 2);
        if (!names.some((n) => hasPhrase(normalize(a.label), n))) continue;
        if (names.some((n) => hasPhrase(norm, `${n} stay`) || hasPhrase(norm, `${n} stays`) || hasPhrase(norm, `${n} should stay`) || hasPhrase(norm, `${n} can stay`) || hasPhrase(norm, `${n} waits`) || hasPhrase(norm, `${n} wait`) || hasPhrase(norm, `without ${n}`))) return false;
      }
    }
    return true;
  });
}

/**
 * Whether the parser's own rules would let this line choose the action: the model interpreter asks the same, so a look,
 * an unknown verb or words said to someone cannot reach a deciding action through the model that the parser held back.
 */
export function lineEarns(plan: ChapterPlan, state: CampaignState, text: string, a: AffordanceDef): boolean {
  return earned(plan, state, text, [{ a, score: 0, anchored: true, verbAliases: [] }], availableAffordances(plan, state), true).length > 0;
}

/** A place the plan knows, named in the line: a move with one of those is a move the ways can answer. */
function namesKnownPlace(plan: ChapterPlan, norm: string): boolean {
  return plan.locations.some((l) => [l.name.replace(/^the /i, ''), ...l.aliases].some((n) => normalize(n).length > 2 && hasPhrase(norm, n)));
}

/** How many distinct content words of the action's own label the line says. */
function labelOverlap(a: AffordanceDef, text: string): number {
  const toks = new Set(tokens(text));
  return [...new Set(tokens(a.label))].filter((t) => toks.has(t)).length;
}

/** Whether every verb the line uses is one the action's own label or aliases use ("Hurry down ..." is a "go down ..."). */
function speaksTheLinesVerbs(a: AffordanceDef, text: string): boolean {
  const own = new Set<Verb>([a.verb]);
  for (const v of verbsIn(a.label)) own.add(v);
  for (const al of a.aliases) for (const v of verbsIn(al)) own.add(v);
  const verbs = verbsIn(text);
  return verbs.size > 0 && [...verbs].every((v) => own.has(v));
}

/** Whether a move is named by nothing but bare words of its place ("back", "here", "road", "on"): no label, no name, no phrase. */
function onlyABareWord(plan: ChapterPlan, a: AffordanceDef, norm: string): boolean {
  if (hasPhrase(norm, a.label) || FOLLOW_THE_WAY.test(norm)) return false;
  const target = targetNames(plan, a.target);
  const said = [...a.aliases, ...(target?.aliases ?? [])].filter((al) => hasPhrase(norm, al));
  if (said.length === 0 || said.some((al) => normalize(al).includes(' '))) return false;
  return !(target && hasPhrase(norm, target.name.replace(/^the /i, '')));
}

function interpretOne(plan: ChapterPlan, state: CampaignState, text: string): InterpretResult {
  const screened = screenGlobal(plan, state, text) ?? screenItems(plan, state, text);
  if (screened) return { intent: screened, ranked: [], confident: true };

  const norm = normalize(text);
  const avail = availableAffordances(plan, state);
  // The look at this place, when the line says its own words ("look around"): a tie with another look is this one, and
  // the player is not asked which look they mean.
  const placeLook = `look:${controlledLocation(state)}`;
  const placeLookSaid = new Set((avail.find((a) => a.id === placeLook)?.aliases ?? []).map(normalize).filter((al) => hasPhrase(norm, al)));
  const looksTied = (a: AffordanceDef) => a.id === placeLook && placeLookSaid.size > 0;
  const aliasCount = new Map<string, number>();
  for (const a of avail) for (const al of new Set(a.aliases.map(normalize))) aliasCount.set(al, (aliasCount.get(al) ?? 0) + 1);
  const scored = avail
    .map((a) => scoreAffordance(plan, a, text))
    .map((s) => {
      if (s.anchored || !s.verbAliases.some((v) => aliasCount.get(v) === 1)) return s;
      const exactUnique = s.verbAliases.some((v) => v === norm && aliasCount.get(v) === 1);
      return { ...s, anchored: true, score: exactUnique && s.score === 3 ? 4 : s.score };
    })
    .filter((s) => s.anchored && s.score > 0)
    .sort((x, y) => y.score - x.score || Number(looksTied(y.a)) - Number(looksTied(x.a)) || y.a.priority - x.a.priority);
  const ranked = earned(plan, state, text, scored, avail)
    // A move that only a bare word of its place ("back", "here", "road", "on") anchors gives way to a deciding action of
    // this place that the line did anchor: "walk the children back before the drove returns" is not the road back.
    .filter((s, _i, all) => !(s.a.verb === 'go' && onlyABareWord(plan, s.a, norm) && all.some((x) => x.anchored && x.a.verb !== 'go' && deciding(x.a))));

  // A word to a figure that offers is that offer's ask-first confirm, unless the offer was already heard and the line anchors its
  // free restatement ("speak to the tall figure" after the figure has spoken): then the restatement is the reading.
  const restated = ranked[0] && ranked[0].score >= 4 && !deciding(ranked[0].a) && /^rehear-/.test(ranked[0].a.id);
  const toFigure = restated ? undefined : wordToFigure(plan, avail, text);
  if (toFigure) return { intent: toFigure, ranked, confident: true };

  const best = ranked[0];
  // Walking on at a predicament is its walk-past, not the road back the way Aren came; a clearer reading of
  // something else here ("walk past the stalls to the oil cart") still wins.
  const past = walkPastFor(plan, state, text);
  if (past && (!best || best.score < 4 || best.a.verb === 'go' || best.a.id === past)) {
    const ask = confirmIntent(plan, past, 'parser');
    if (ask) return { intent: ask, ranked, confident: true };
    return { intent: { kind: 'act', actions: [past], manner: text.slice(0, 200), source: 'parser' }, ranked, confident: true };
  }
  if (!best || best.score < 4) {
    // A plan in Aren's own words that says what a power's offer says is put to the player as that offer's ask-first
    // confirm; nothing is taken without the player's yes.
    const offer = planToFigureOffer(plan, avail, text);
    if (offer) return { intent: offer, ranked, confident: true };
    // A move line that names no place the rules know ("go down the switchbacks to the lower shelter and fix the
    // roof") is not answered with the ways when it plainly asks for a scene action: it shares three of that action's
    // own label words, and its going verb is one the action's own wording uses ("Hurry down ... to roof the lower
    // shelter"). Then the action is the reading, with its question if it asks one.
    const lineVerbs = verbsIn(text);
    if (lineVerbs.size > 0 && [...lineVerbs].every((v) => v === 'go') && !namesKnownPlace(plan, normalize(text))) {
      const near = avail
        .filter((a) => deciding(a) && !a.id.endsWith(':settled'))
        .map((a) => ({ a, overlap: labelOverlap(a, text) }))
        .filter((x) => x.overlap >= 3 && speaksTheLinesVerbs(x.a, text))
        .sort((x, y) => y.overlap - x.overlap || y.a.priority - x.a.priority);
      if (near.length === 1) {
        const ask = confirmIntent(plan, near[0]!.a.id, 'parser');
        if (ask) return { intent: ask, ranked, confident: true };
        return { intent: { kind: 'act', actions: [near[0]!.a.id], manner: text.slice(0, 200), source: 'parser' }, ranked, confident: true };
      }
    }
    const approach = approachToFigure(plan, avail, text);
    if (approach) return { intent: approach, ranked, confident: true };
    return { intent: { kind: 'reject', reason: 'unsupported', message: whyNot(plan, state, text), source: 'parser' }, ranked, confident: false };
  }
  // Never offer a deciding action (one that settles the scene: `major`, or one that costs time) as a "did you mean?"
  // alternative to a mere look or word. At the island weir, "rake the silt out of the weir" offered the walk-past.
  const bestDecides = deciding(best.a);
  // A free look on the very thing the deciding action is about is still a fair "did you mean?" when the line did not
  // ask for that action in its own words; with a free best, only another thing is. The look at this place, said by its
  // own words, has no rivals: another look that ties with it is not a second meaning worth a question.
  const rivals = ranked.filter((s) => s !== best && !(looksTied(best.a) && !deciding(s.a)) && (s.a.target !== best.a.target || (bestDecides && !deciding(s.a) && !asksForIt(plan, best.a, normalize(text), verbsIn(text).size > 0))) && best.score - s.score <= 1 && (bestDecides || !deciding(s.a)));
  if (rivals.length > 0) {
    const options = [best, ...rivals].slice(0, 3).map((s) => ({ id: s.a.id, label: s.a.label }));
    return {
      intent: { kind: 'clarify', question: 'Which do you mean?', options, source: 'parser' },
      ranked,
      confident: false,
    };
  }
  // A confirm-gated action is never committed by typed words: the player is asked first.
  const ask = confirmIntent(plan, best.a.id, 'parser');
  if (ask) return { intent: ask, ranked, confident: true };
  return {
    intent: { kind: 'act', actions: [best.a.id], manner: text.slice(0, 200), source: 'parser' },
    ranked,
    confident: true,
  };
}

const isConfirmAsk = (i: ActionIntent) => i.kind === 'clarify' && i.options.some((o) => o.id === 'decline');

const OPINION_OPENER = /^(i (think|guess|suppose|reckon|believe|feel|felt|wonder|wish|hope|expect|mean)|maybe|perhaps|probably|because|im not sure|i do not know|i dont know|i dunno)\b/;

const SPLIT = /\s*(?:,?\s*and then\s+|,?\s*then\s+|;\s*|\.\s+)/i;

/**
 * The spans of names the plan knows that themselves hold " and " ("the block and tackle"). An "and" inside one of them
 * joins two things, not two deeds: "go down to the arch with the block and tackle" is one move, never a move and a
 * "tackle".
 */
function nameAndSpans(plan: ChapterPlan, text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  const names = [...plan.items, ...plan.features, ...plan.characters, ...plan.locations]
    .flatMap((x) => [x.name.replace(/^(?:the|a|an) /i, ''), ...x.aliases])
    .filter((n) => /\sand\s/i.test(n));
  for (const n of names) {
    const re = new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) spans.push([m.index, m.index + m[0].length]);
  }
  return spans;
}

/** Splits on the " and "s that are clause boundaries, not the " and " inside a name the plan knows. */
function splitOnAnd(plan: ChapterPlan, text: string): string[] {
  const spans = nameAndSpans(plan, text);
  const inside = (at: number) => spans.some(([s, e]) => at > s && at < e);
  const parts: string[] = [];
  const re = /\s+and\s+/gi;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (inside(m.index + m[0].length / 2)) continue;
    parts.push(text.slice(last, m.index));
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * Up to two actions per turn ("search the winch house, then lever the valve").
 * The second part is read against the state the first would produce, so it
 * can use what the first obtains; nothing is committed here.
 */
export function interpret(plan: ChapterPlan, state: CampaignState, text: string): InterpretResult {
  const norm = normalize(text);
  if (/^(help|hint|hints|nudge|what can i do|what do i do|what should i do|what now|what next|options|more hint|another hint|next hint|next nudge|tell me|hint [1-4]|nudge [1-4])$/.test(norm) || text.trim() === '?') {
    const stages = stagedHintsFor(plan, state);
    const numMatch = /^(?:hint|nudge) ([1-4])$/.exec(norm);
    const explicitStage =
      Boolean(numMatch) || /^(more hint|another hint|next hint|next nudge|tell me)$/.test(norm);
    const idx = numMatch
      ? Math.min(stages.length - 1, Number(numMatch[1]) - 1)
      : /^(more hint|another hint|next hint|next nudge)$/.test(norm)
        ? Math.min(stages.length - 1, 1)
        : norm === 'tell me'
          ? Math.max(0, stages.length - 1)
          : 0;
    // With no nudge written for this moment, the goal is the next best reminder.
    const hint = explicitStage
      ? (stages[idx]?.text ?? hintFor(plan, state) ?? objectiveFor(plan, state))
      : (hintFor(plan, state) ?? stages[0]?.text ?? objectiveFor(plan, state));
    return {
      intent: {
        kind: 'clarify',
        question: `${hint ? `${hint} ` : ''}You could try one of these, or describe something else:`,
        options: suggestions(plan, state).map((s) => ({ id: s.id, label: s.label })),
        source: 'parser',
      },
      ranked: [],
      confident: true,
    };
  }
  const answer = aboutTheGame(plan, state, norm);
  if (answer) {
    return {
      intent: { kind: 'clarify', question: `${answer} You could try one of these, or describe something else:`, options: suggestions(plan, state).map((s) => ({ id: s.id, label: s.label })), source: 'parser' },
      ranked: [],
      confident: true,
    };
  }
  if (/^(l|look|look around|where am i|describe)$/.test(norm)) {
    const loc = controlledLocation(state);
    return { intent: { kind: 'act', actions: [`look:${loc}`], source: 'parser' }, ranked: [], confident: true };
  }
  const global = screenGlobal(plan, state, text);
  if (global) return { intent: global, ranked: [], confident: true };

  // A line that opens as an opinion or an answer ("I think it came back to pride") is never a move, whatever exit word
  // it happens to hold ("back", "here"). The ranked list stays for the model; the line is not confident.
  // Not even an unsure act or a "which do you mean?": the live interpreter takes any act the parser gives as final.
  if (OPINION_OPENER.test(norm)) {
    const r = interpretOne(plan, state, text);
    const intent: ActionIntent = r.intent.kind === 'act' || r.intent.kind === 'clarify'
      ? { kind: 'reject', reason: 'unsupported', message: whyNot(plan, state, text), source: 'parser' }
      : r.intent;
    return { ...r, intent, confident: false };
  }

  // A line that is an action's own label or alias typed out ("Drop the baton and help haul the boy out") is that one
  // action. It is never split into two clauses, where the second would read against the state the first leaves and
  // find the settled look at what the first just settled.
  if (availableAffordances(plan, state).some((a) => normalize(a.label) === norm || a.aliases.some((al) => normalize(al) === norm))) {
    return interpretOne(plan, state, text);
  }

  // A line said to a person ("Wren, come with me to the river and help me with the ladder") is one thing said: its
  // later clauses are the person's to answer, never Aren's own deeds read against what Aren holds.
  if (saidToAPerson(plan, state, text)) return interpretOne(plan, state, text);

  let parts = text.split(SPLIT).filter((p) => p.trim());
  if (parts.length < 2 && / and /i.test(text)) parts = splitOnAnd(plan, text);
  if (parts.length >= 2) {
    const first = interpretOne(plan, state, parts[0]!);
    if (first.intent.kind === 'reject' && first.intent.reason !== 'unsupported') return first;
    if (isConfirmAsk(first.intent)) return first;
    if (first.intent.kind === 'act') {
      const sim = resolveActions(plan, state, first.intent.actions, { travelGraph: loadTravelGraph() }).state;
      if (sim.phase === state.phase) {
        const rest = parts.slice(1).join(' and ');
        // A clause with no verb of its own ("... and the chain") is read with the first clause's verb ("look at the chain").
        // (An unknown verb of its own, "haul the chain", is its own verb.)
        const opener = normalize(rest).split(' ')[0] ?? '';
        // Noun-led: an article, determiner or possessive, or a name the plan knows. "I", an adverb or an unknown word is the clause's own.
        const nounLed = DETERMINERS.has(opener) || planWords(plan).has(opener);
        const lead = verbsIn(rest).size === 0 && nounLed ? normalize(parts[0]!).split(' ').find((w) => ALL_VERB_WORDS.has(w)) : undefined;
        const second = interpretOne(plan, sim, lead ? `${lead} ${rest}` : rest);
        if (second.intent.kind === 'reject' && second.intent.reason !== 'unsupported') return second;
        if (isConfirmAsk(second.intent)) return second;
        if (second.intent.kind === 'act' && second.intent.actions[0] !== first.intent.actions[0]) {
          const back = findAffordance(plan, second.intent.actions[0]!);
          // A second clause that reads as looking again at what the first clause just settled ("... and help haul the
          // boy out" after dropping the baton) is the settled look, not a second deed: the line is its first action.
          const settledSame = back?.id.endsWith(':settled') && findAffordance(plan, first.intent.actions[0]!)?.target === back.target;
          if (settledSame) {
            return { intent: { kind: 'act', actions: [first.intent.actions[0]!], manner: text.slice(0, 200), source: 'parser' }, ranked: first.ranked, confident: first.confident };
          }
          // A second clause that only walks back the way Aren came, after a first clause that stayed where it was (a
          // walk-past, a word, a look), is not a move: read the line as its first clause, never chaining a back-exit.
          // A player who says "back" or "return" means it ("look at the mark, then go back to the crossing").
          const stayed = controlledLocation(sim) === controlledLocation(state);
          const saysBack = /\b(back|return|returns|retrace|the way (i|we|you) came)\b/i.test(parts.slice(1).join(' '));
          if (!(stayed && !saysBack && back && isBackExit(plan, sim, back))) {
            return {
              intent: { kind: 'act', actions: [first.intent.actions[0]!, second.intent.actions[0]!], manner: text.slice(0, 200), source: 'parser' },
              ranked: first.ranked,
              confident: first.confident && second.confident,
            };
          }
        }
      }
    }
  }
  return interpretOne(plan, state, text);
}
