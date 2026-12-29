/**
 * Lines said to someone who is there. When no action fits a line the player types to a person standing where Aren
 * stands, or to a companion on the road, that person answers, and nothing changes. This module finds who a line is
 * said to and gives the rules' own answer. The model's answer is written and checked in src/ai/story.ts (reply).
 */
import { controlledLocation, featureVisible } from './engine';
import { OFFSCREEN_FACT } from './autonomy';
import { workingNamesIn } from './powers';
import { wrongPronounFor } from './pronouns';
import { normalize, opensWithVerb, withoutOthersNames } from './interpret';
import { travelsWith } from './journey';
import type { CampaignState, ChapterPlan, CharacterDef, KnowledgeEntry } from './schema';

/** Words that make a line something said to someone, read on normalized text. */
const SPOKEN = /\b(?:ask|asks|asking|tell|tells|telling|talk|talks|talking|speak|speaks|speaking|say|says|saying|said|chat|chats|greet|greets|thank|thanks|thanking|apologi[sz]e|apologi[sz]es|sorry|promise|promises|promising|swear|swears|vow|vows|explain|explains|warn|warns|answer|answers|reply|replies|whisper|whispers|reassure|reassures|comfort|comforts|beg|begs|plead|pleads|hello|hi|hey|goodbye|farewell|question|questions)\b/;

/**
 * A speech verb that only says what Aren does not do first is no speech: "I go off alone, without telling anyone, to the
 * camp", "instead of asking, I walk on", "never saying a word". Read on normalized text.
 */
const SPEECH_DENIED = /\b(?:without|instead of|rather than|before|never|not)\s+(?:(?:even|ever|really|first|once|also|just)\s+)?(?:asking|telling|saying|speaking|talking|chatting|greeting|thanking|warning|answering|replying|whispering|promising|swearing|explaining|apologi[sz]ing|reassuring|comforting|begging|pleading|questioning)\b/g;

/** A line normalized, with the speech verbs it only denies taken out. */
const spokenLine = (text: string): string => normalize(text).replace(SPEECH_DENIED, ' ').replace(/\s+/g, ' ').trim();

/** Titles a person is not called by on their own ("Clerk Bettany" answers to "Bettany", never to "Clerk"). */
const TITLES = new Set(['clerk', 'headman', 'headwoman', 'goodwife', 'goodman', 'mistress', 'master', 'old', 'young', 'brother', 'sister', 'mother', 'father', 'aunt', 'uncle', 'reeve', 'warden', 'captain', 'elder', 'dame', 'sir', 'lady', 'lord', 'and']);

/** Function words: part of a name's spelling, never a name ("The Grateful Crowd" does not answer to "the"). */
const FUNCTION_WORDS = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'and', 'or', 'but', 'his', 'her', 'their', 'our', 'your', 'my', 'its', 'this', 'that', 'these', 'those', 'some']);

const HERE = new Set(['present', 'safe', 'wounded']);

/** Words a scene uses for a company of people as one ("the Marrable siblings", "the haulage crew"). */
/** Plural words that are parts of a person or plain things, never a group: "the three hands" is not who "rub my hands" is said to. */
const NOT_A_GROUP = new Set(['hands', 'heads', 'eyes', 'arms', 'legs', 'feet', 'fingers', 'hearts', 'backs', 'boots', 'things', 'words', 'shoulders', 'knees', 'ears']);
const COLLECTIVE = new Set(['crew', 'folk', 'band', 'company', 'family', 'pair', 'party', 'kin', 'gang', 'team', 'people', 'crowd', 'throng', 'mob', 'flock', 'herd', 'children', 'women', 'men']);

/**
 * The plain word for a group that a name carries: its last word when it is a plural or a collective ("the Marrable
 * siblings" answers to "the siblings"), and the word before "of" ("the people of the lower ward"). A single word is a
 * name, never a group word.
 */
function groupWords(d: CharacterDef): string[] {
  const the = /^the\s+/i.test(d.name);
  const raw = d.name.replace(/^the\s+/i, '').split(/\s+/).map((w) => w.replace(/[^\p{L}'’-]/gu, '')).filter(Boolean);
  const words = raw.map((w) => w.toLowerCase());
  if (words.length < 2) return [];
  // A plural is a group word as a common noun ("the Marrowford cutters") or after "the" ("the Brennick Tanners"); a
  // capitalised last word of a name without "the" is a surname ("Sorrel Binks", "Hob Fennings"), one person.
  const proper = (w: string) => !the && raw.some((r) => r.toLowerCase() === w && /^\p{Lu}/u.test(r));
  const group = (w: string) => !TITLES.has(w) && !NOT_A_GROUP.has(w) && (COLLECTIVE.has(w) || (w.length >= 5 && w.endsWith('s') && !w.endsWith('ss') && !proper(w)));
  const of = words.indexOf('of');
  const out = [words.at(-1)!, ...(of > 0 ? [words[of - 1]!] : [])];
  return [...new Set(out.filter(group))];
}

/** Whether `d` is a company of people rather than one person ("the Marrowford cutters", "the people of the lower ward"). */
export const isGroup = (d: CharacterDef): boolean => groupWords(d).length > 0 || /\bgroup\b/i.test(d.role) || pairNames(d).length === 2;

/** Words that make "X and Y ..." a place or a business, never two people ("Salt and Pepper Inn"). */
const BUSINESS = /\b(?:inn|tavern|arms|mill|smithy|forge|bakery|market|company|co|brothers|sons|trading|ferry|farm|house|hall|stores?|shop|guild|crossing|bridge|ford|gate|wharf)\b/i;

/**
 * The first names of a pair named "A and B Surname" ("Ansel and Maudie Thorne"): two people the plan lists as one. It is a
 * pair only when the role or the description says there are two ("two reed-cutters", "a pair of ...") or both first names
 * are among the aliases, and the name is no business or place. Empty for anything else.
 */
export function pairNames(d: CharacterDef): string[] {
  const m = /^(\p{Lu}[\p{L}'’-]+) and (\p{Lu}[\p{L}'’-]+)(?:\s+\p{Lu}[\p{L}'’-]+)?$/u.exec(d.name.trim());
  if (!m || BUSINESS.test(d.name) || TITLES.has(m[1]!.toLowerCase())) return [];
  const two = /^(?:the\s+)?(?:two|a pair|a couple|a brother and sister|both)\b/i.test(d.role.trim());
  const listed = [m[1]!, m[2]!].every((n) => d.aliases.some((a) => a.trim().toLowerCase() === n.toLowerCase()));
  return two || listed ? [m[1]!, m[2]!] : [];
}

/**
 * Collective or plural role nouns that describe a whole company rather than an individual member ("stallholders",
 * "villagers", "washerwomen", "locals"), so they are never mistaken for personal given names even when capitalised.
 */
const COLLECTIVE_ALIAS = new Set([
  'families', 'travellers', 'travelers', 'queue', 'waiting', 'carters', 'neighbours', 'neighbors', 'townsfolk',
  'stallholders', 'locals', 'market', 'drovers', 'stranded', 'strays', 'youngsters', 'runners', 'villagers',
  'spectators', 'onlookers', 'carts', 'waggoners', 'drivers', 'punters', 'cutters', 'punt', 'siblings', 'kids',
  'workers', 'elders', 'council', 'torches', 'raiders', 'lockfolk', 'bargees', 'cottagers', 'camp', 'tents',
  'households', 'row', 'village', 'fellows', 'scholars', 'residents', 'shielings', 'burners', 'washerwomen',
  'herders', 'swineherds', 'mothers', 'fathers', 'mourners', 'shoppers', 'bakers', 'weavers', 'tanners',
  'peddlers', 'merchants', 'pilgrims', 'beggars', 'strangers', 'sailors', 'soldiers', 'guards', 'sentries',
  'scouts', 'messengers', 'couriers', 'porters', 'bearers', 'farmers', 'shepherds', 'millers', 'smiths',
  'coopers', 'potters', 'masons', 'carpenters', 'joiners', 'tinkers', 'clerks', 'scribes', 'monks', 'nuns',
  'guests', 'tenants', 'debtors', 'witnesses', 'bystanders', 'lads', 'lasses', 'boys', 'girls', 'youths',
  'bereaved', 'small', 'three', 'five', 'two', 'four', 'six',
]);
const COLLECTIVE_COMPOUND_SUFFIX = /(?:women|folk|holders|keepers|makers|cutters|drovers|carters|herders|burners|menders|spinners|weavers|builders|riders|watchers|tenders|haulers|rowers|ferrymen|boatmen|townsmen|woodsmen|herdsmen|kinsmen|watchmen|guardsmen|workmen|fishermen|tradesmen|craftsmen|households)$/i;

/** Whether a candidate alias is a collective/plural role noun rather than a person's given name. */
function isCollectiveRoleAlias(a: string, d: CharacterDef): boolean {
  const lower = a.toLowerCase();
  if (COLLECTIVE.has(lower) || COLLECTIVE_ALIAS.has(lower) || TITLES.has(lower) || NOT_A_GROUP.has(lower) || FUNCTION_WORDS.has(lower)) return true;
  if (COLLECTIVE_COMPOUND_SUFFIX.test(lower)) return true;
  // A common noun written in lowercase inside the character's role or description is never a personal given name.
  const lowerRe = new RegExp(`\\b${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
  return lowerRe.test(d.role) || lowerRe.test(d.description);
}

/**
 * The proper first names of a group's known members, in description order: for a named pair ("Ansel and Maudie Thorne")
 * both pair names; for a collective whose description names its members ("Pim, Wick and Dell", "Gideon and Nora") those
 * member names from its aliases as capitalised mid-sentence in its description (or in a sentence-initial coordinated
 * pair of proper names). Never mistakes sentence-initial collective role aliases ("Stallholders ...", "Villagers ...",
 * "Washerwomen ...") for personal names. Empty for an unnamed group or a single person.
 */
export function groupNamedMembers(d: CharacterDef): string[] {
  if (!isGroup(d)) return [];
  const pair = pairNames(d);
  if (pair.length === 2) return pair;
  const found: { name: string; at: number }[] = [];
  const seen = new Set<string>();
  for (const a of d.aliases) {
    if (!/^[a-z][a-z'’-]{2,}$/i.test(a)) continue;
    if (isCollectiveRoleAlias(a, d)) continue;
    const esc = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${esc}\\b`, 'i').test(d.name)) continue;
    const cap = a.charAt(0).toUpperCase() + a.slice(1).toLowerCase();
    const re = new RegExp(`\\b${cap.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
    let firstAt: number | undefined;
    for (const m of d.description.matchAll(re)) {
      const idx = m.index!;
      const before = d.description.slice(0, idx);
      const sentenceStart = before.trim().length === 0 || /[.!?]["”’']?\s*$/.test(before);
      if (!sentenceStart) {
        firstAt = idx;
        break;
      }
      // Allow a sentence-initial coordinated proper-name list ("Gideon and Nora stand by the cart") while rejecting
      // ordinary sentence-initial role nouns ("Stallholders and shoppers...", "Villagers from both sides...").
      const after = d.description.slice(idx + cap.length);
      // A sentence-initial member the description then speaks of ("Pim is the eldest", "Wick holds the rope", "Dell, the youngest").
      const speaksOfOne = /^(?:\s+(?:is|was|has|holds|stands|sits|waits|keeps|carries|watches|leads|looks|grips|hangs|kneels|crouches|walks|speaks)\b|,?\s+the\s+(?:eldest|oldest|elder|middle|youngest|tallest|smallest|littlest|biggest|shortest)\b)/.test(after);
      if (speaksOfOne || /^(?:,\s+[A-Z][a-z'’-]{2,})*,?\s+and\s+[A-Z][a-z'’-]{2,}\b/.test(after)) {
        firstAt = idx;
        break;
      }
    }
    if (firstAt !== undefined && !seen.has(cap.toLowerCase())) {
      seen.add(cap.toLowerCase());
      found.push({ name: cap, at: firstAt });
    }
  }
  return found.sort((x, y) => x.at - y.at).map((x) => x.name);
}

/** The words a description sets one of a company's members apart by: "Pim the eldest", "Wick the middle one", "Dell, the youngest". */
const MEMBER_ROLE = /\b(\p{Lu}[\p{L}'’-]+),?\s+the\s+(eldest|oldest|elder|middle|youngest|tallest|smallest|littlest|biggest|shortest)\b/gu;

/** A group's members by the role its description gives them: "eldest" -> "Pim". The member is named in the description's own words. */
function memberRoles(d: CharacterDef): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of d.description.matchAll(MEMBER_ROLE)) out.set(m[2] === 'middle' ? 'middle one' : m[2]!.toLowerCase(), m[1]!);
  // A pair's description sets each apart by a look: "Ansel is tall and patient, and Maudie is short" -> "the tall one", "the short one".
  const pair = pairNames(d);
  for (const m of d.description.matchAll(LOOK_OF_ONE)) if (pair.includes(m[1]!)) out.set(`${m[2]!.toLowerCase()} one`, m[1]!);
  return out;
}
/** "Ansel is tall", "Maudie was the shorter": one of a pair, set apart by a look. */
const LOOK_OF_ONE = /\b(\p{Lu}[\p{L}'’-]+)\s+(?:is|was|looks)\s+(?:the\s+)?(tall|short|small|big|young|old)(?:er|est)?\b/gu;

/**
 * The one member of a group a line is said to: by a name among the group's known members ("ask Pim what she thinks",
 * the name as the description writes it), or by the role its description gives ("ask the eldest", for "Pim the eldest
 * and tallest"). Undefined when the line names no member.
 */
export function groupMemberNamed(d: CharacterDef, text: string): string | undefined {
  if (!isGroup(d)) return undefined;
  const byName = groupNamedMembers(d).find((name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text));
  if (byName) return byName;
  const said = normalize(text);
  for (const [role, name] of memberRoles(d)) {
    const look = /^(tall|short|small|big|young|old) one$/.exec(role)?.[1];
    if (new RegExp(look ? `(?:^| )the ${look}(?:er|est)? one(?= |$)` : `(?:^| )the ${role}(?= |$)`).test(said)) return name;
  }
  return undefined;
}

/** Everything a person answers to, normalized: the name without "the", its aliases, each proper word of the name, and a group's plain word. */
function namesOf(d: CharacterDef): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const n = normalize(s.replace(/^the\s+/i, ''));
    if (n.length >= 3 && !FUNCTION_WORDS.has(n)) out.add(n);
  };
  add(d.name);
  for (const a of d.aliases) if (!NOT_A_GROUP.has(a.trim().toLowerCase())) add(a);
  for (const w of d.name.split(/\s+/)) if (/^[A-Z][\p{L}'’-]{2,}$/u.test(w) && !TITLES.has(w.toLowerCase()) && !FUNCTION_WORDS.has(w.toLowerCase())) add(w);
  for (const w of groupWords(d)) add(w);
  // A company is also called by one of them: "net-maker" for the plan's "net-makers", "washerwoman" for "washerwomen".
  if (isGroup(d)) {
    for (const n of [...out]) {
      if (/[a-z]{3,}[^s]s$/.test(n) && !/(?:ss|us|is)$/.test(n)) out.add(n.slice(0, -1));
      else if (/women$/.test(n)) out.add(n.replace(/women$/, 'woman'));
      else if (/men$/.test(n) && n.length > 5) out.add(n.replace(/men$/, 'man'));
    }
    // "the marsh hands" is "a marsh-hand" too, and "the timber-carters" a "timber carter": the spaced and hyphened forms, singular and plural.
    for (const n of [...out]) {
      if (n.includes(' ') && n.split(' ').length === 2) out.add(n.replace(' ', '-'));
      else if (/^[a-z]+-[a-z]+$/.test(n)) out.add(n.replace('-', ' '));
    }
  }
  // A company's members are also called by the role its description gives them ("Pim the eldest"): "the eldest" is one of them.
  if (isGroup(d)) for (const role of memberRoles(d).keys()) add(role);
  // A title and a first name ("Clerk Alwin" of "Clerk Alwin Gant") tells two people of one title apart.
  const parts = d.name.split(/\s+/);
  if (parts.length >= 3 && TITLES.has(parts[0]!.toLowerCase())) add(`${parts[0]} ${parts[1]}`);
  return [...out];
}

/**
 * The run of names a line opens with, in the order named: "liss and wren, do you think ...", "tell Liss, Wren and Hobb that
 * ...". After an optional opener ("tell", "hey") it takes a name of somebody with Aren, then a "," or "and" or "&", and
 * so on, and stops at the first thing that is not a name; whatever follows ("do you think", "can you ask Wren") is not
 * read. Fewer than two names is no run, so a line that only calls one person and mentions another later gives nobody.
 */
export function leadingNames(plan: ChapterPlan, state: CampaignState, text: string, pool?: CharacterDef[]): CharacterDef[] {
  let rest = text.toLowerCase().replace(/[\u2018\u2019']/g, '').replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:please|hey|oh|so|and|um|well) )*(?:(?:tell|ask|say to|shout to|call to|whisper to|speak to|talk to|greet) )?/, '');
  const here = pool?.filter((d) => !isGroup(d)) ?? plan.characters.filter((d) => withAren(plan, state, d) && !isGroup(d));
  const names = here.flatMap((d) => namesOf(d).map((n) => ({ d, n }))).sort((x, y) => y.n.length - x.n.length);
  const picked: CharacterDef[] = [];
  for (;;) {
    const hit = names.find(({ n }) => new RegExp(`^${escapeRe(n)}(?=[\\s,:;!?.\u2014\u2013]|$)`).test(rest));
    if (!hit) break;
    if (!picked.includes(hit.d)) picked.push(hit.d);
    rest = rest.slice(hit.n.length);
    const joined = /^\s*(?:,\s*(?:(?:and|&)\s+)?|(?:and|&)\s+)/.exec(rest);
    if (!joined) break;
    rest = rest.slice(joined[0].length);
  }
  return picked.length >= 2 ? picked : [];
}

/** Whether `text` shows who `d` is: by name, a word of the name, an alias, or one of a group ("a drover" for "the stranded drovers"). */
export function namesPerson(text: string, d: CharacterDef): boolean {
  const said = normalize(text);
  const words = normalize(d.name.replace(/^the\s+/i, '')).split(' ').filter((w) => w.length >= 4 && !FUNCTION_WORDS.has(w)).map((w) => w.replace(/s$/, ''));
  return [...namesOf(d), ...words].some((n) => new RegExp(`(?:^| )${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(said));
}

/** Words before a group's name that make it where Aren goes, not who Aren speaks to: "go off alone to the reed camp". */
const GOING_TO = /\b(?:go|goes|going|went|gone|walk|walks|walking|walked|head|heads|heading|headed|run|runs|running|ran|ride|rides|riding|rode|hurry|hurries|hurrying|hurried|rush|rushing|travel|travelling|traveling|sneak|sneaking|slip|slipping|creep|creeping|wander|wandering|return|returning|come|coming|back|set out|set off)\b(?:\s+\w+){0,6}?\s+(?:to|toward|towards|into|in to|at)\s*(?:the |a )?$/;

/** Whether the words before a name make a group it names a place Aren goes to. */
const isDestination = (before: string): boolean => GOING_TO.test(`${before.trimEnd()} `);

/** Words that end the description before a plain person word: the determiner, a speech verb, a call, a preposition. */
const NP_START = new Set(['the', 'a', 'an', 'that', 'this', 'to', 'at', 'with', 'of', 'for', 'and', 'ask', 'tell', 'hey', 'hi', 'hello', 'oh', 'um', 'so', 'please', 'say', 'speak', 'talk', 'greet', 'call', 'warn', 'answer']);
/** Where a description after a plain person word starts: "the girl WITH the baton". */
const NP_TAIL = /^(?:with|holding|carrying|wearing|in|who|from|by|near|beside|behind|at)\s+(.*)$/;

/**
 * Whether the match of `alias` at `at` in `said` is a bare person word ("girl") that a fuller description sets apart from
 * this person: "the oldest girl", "the girl with the baton", when nothing in who they are says oldest or baton. A word
 * the plan carries for them, in their role, description or other names, does not set them apart ("the girl in the red sash").
 */
function describesAnother(said: string, at: number, alias: string, d: CharacterDef): boolean {
  if (alias.includes(' ') || !isPersonWord(alias) || normalize(d.name.replace(/^the\s+/i, '')) === alias) return false;
  const stem = (w: string) => w.replace(/(?:es|s)$/, '');
  const own = normalize(`${d.role} ${d.description} ${d.aliases.join(' ')} ${d.name}`).split(' ').map(stem);
  const carried = (w: string) => w.length < 4 || FUNCTION_WORDS.has(w) || own.includes(stem(w));
  const before: string[] = [];
  for (const w of said.slice(0, at).trim().split(' ').reverse().slice(0, 3)) {
    if (!w || NP_START.has(w)) break;
    before.push(w);
  }
  const start = said[at] === ' ' ? at + 1 : at;
  const rest = said.slice(start + alias.length).trim();
  const tail = NP_TAIL.exec(NP_END.exec(` ${rest} `) ? ` ${rest} `.slice(0, NP_END.exec(` ${rest} `)!.index).trim() : rest)?.[1] ?? '';
  return [...before, ...tail.split(' ')].some((w) => !carried(w));
}

/** Where in `said` (normalized) a person is first named, and the length of the longest match there. A group named as where Aren goes ("go to the camp") is not named as a listener. */
function firstNamed(said: string, d: CharacterDef): { at: number; len: number } | undefined {
  let best: { at: number; len: number } | undefined;
  const group = isGroup(d);
  for (const n of namesOf(d)) {
    const re = new RegExp(`(?:^| )${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?= |$)`, 'g');
    for (const m of said.matchAll(re)) {
      if (group && isDestination(said.slice(0, m.index))) continue;
      if (!group && describesAnother(said, m.index, n, d)) continue;
      const at = m.index;
      const len = n.length;
      if (!best || at < best.at || (at === best.at && len > best.len)) best = { at, len };
      break;
    }
  }
  return best;
}

/**
 * A companion who walks with Aren through the level's places: `travelsWith` decides (src/game/journey.ts). On a road
 * level every companion still with the party keeps pace to wherever Aren goes, except a Wren who refused and was not won
 * back. In chapter two Wren walks with Aren once Wren has joined (`wren-joins`, though the state may still store Wren
 * back at the camp) and the Waykeeper once the river is crossed.
 */
export const companionOnTheRoad = (plan: ChapterPlan, state: CampaignState, id: string) =>
  travelsWith(state, id, plan.locations.some((l) => /^journey-\d+:arrival$/.test(l.id)));

/** Whether Aren can speak to `d` here: standing in the same place, or a companion on the road; never Aren. */
export function withAren(plan: ChapterPlan, state: CampaignState, d: { id: string }): boolean {
  if (d.id === state.control || d.id === 'boy') return false;
  const s = state.characters[d.id];
  if (!s || !HERE.has(s.status)) return false;
  if (s.location === controlledLocation(state)) return true;
  return companionOnTheRoad(plan, state, d.id);
}

/** The words a pronoun takes the place of a person with: "her", "him", "them". */
const BARE_PRONOUN = /^(?:her|him|them|herself|himself|themselves)$/;
const FEMALE_WORDS = /\b(?:girl|woman|women|lady|mother|sister|aunt|grandmother|daughter|wife|widow|lass|queen|mistress|goodwife|dame|nun|crone|she|her|hers|herself)\b/gi;
const MALE_WORDS = /\b(?:boy|man|men|lord|father|brother|uncle|grandfather|son|husband|lad|king|master|goodman|sir|he|him|his|himself)\b/gi;

/** Which pronoun a person takes, read from the words that describe them (role, what they answer to, then their description). Undefined when the plan does not say. */
function genderOf(d: CharacterDef): 'her' | 'him' | undefined {
  const count = (re: RegExp, t: string) => (t.match(re) ?? []).length;
  for (const t of [`${d.role} ${d.aliases.join(' ')}`, d.description]) {
    const f = count(FEMALE_WORDS, t);
    const m = count(MALE_WORDS, t);
    if (f !== m) return f > m ? 'her' : 'him';
  }
  return undefined;
}

/**
 * Who a bare "her", "him" or "them" is: the person Aren has just been talking with. Each of the last few turns (newest
 * first) names who it was with: the speaker of its last entry, else the people its text names. People who are not with
 * Aren, a group for "her" or "him", and the other gender are left out. The newest turn with anybody left says who; when
 * two are left it is nobody, since an unanswered line is better than a promise made to the wrong person.
 */
function pronounTarget(plan: ChapterPlan, state: CampaignState, pronoun: string, recent: PreviousTurn[]): CharacterDef | undefined {
  const here = plan.characters.filter((d) => withAren(plan, state, d));
  const want = /^(?:her|herself)$/.test(pronoun) ? 'her' : /^(?:him|himself)$/.test(pronoun) ? 'him' : undefined;
  const fits = (d: CharacterDef) => !want || (!isGroup(d) && (genderOf(d) === undefined || genderOf(d) === want));
  for (const turn of recent.slice(0, 3)) {
    const spoke = turn.speaker ? here.find((d) => d.name === turn.speaker) : undefined;
    const seen = normalize(turn.text);
    const people = (spoke ? [spoke] : here.filter((d) => firstNamed(seen, d))).filter(fits);
    if (people.length === 1) return people[0];
    if (people.length > 1) return undefined;
  }
  return undefined;
}

/** What follows a speech verb before the one it is said to: "to", "with", or a second speech word ("say sorry to ..."). */
const FILLER = new RegExp(`^\\s+(?:to|with|at|${SPOKEN.source.replace(/^\\b|\\b$/g, '')})\\b`);

/**
 * Where a spoken line says who it is said to: the words between the speech verb and the start of what is said ("promise
 * HER I will not tell Bramwell ..."), and what comes before the verb ("Liss, sorry I wandered off"). The slot is empty
 * when what is said follows the verb at once ("sorry I wandered off", "ask what Liss thinks").
 */
function addressSlot(said: string): { before: string; slot: string } {
  const verb = SPOKEN.exec(said);
  if (!verb) return { before: '', slot: said };
  // "say sorry to the siblings", "say hello to Wren": a second speech word and "to" are part of the verb.
  let after = said.slice(verb.index + verb[0].length);
  for (let i = 0; i < 3 && FILLER.test(after); i += 1) after = after.replace(FILLER, '');
  const padded = ` ${after} `;
  const cut = NP_END.exec(padded);
  return { before: said.slice(0, verb.index).trim(), slot: (cut ? padded.slice(0, cut.index) : padded).trim() };
}

/** The verbs of going somewhere, and the speech verbs that follow one joined by "and": "go up the hollow and tell the swineherds ...". */
const ERRAND = /\b(?:go|going|walk|walking|run|running|head|heading|hurry|hurrying|climb|climbing|ride|riding|rush|rushing|dash|dashing|hike|hiking|travel|travelling|traveling)\b(?:\s+[\w'\u2019-]+){0,2}?\s+(?:up|down|across|through|along|into|to|toward|towards)\s+(?:the|a|an|my|our)\s+([\w'\u2019-]+(?:\s+[\w'\u2019-]+){0,2}?)\s+(?:and|then|and then)\s+(?:tell|ask|say|speak|talk|warn|explain|shout|call|let|give|bring)\b[^.!?;\n]*/gi;

/**
 * The line with its errands taken out: a speech verb that follows a going verb joined by "and" ("I'll go up the hollow and
 * tell the swineherds that ...") is something Aren means to do, not words said to the swineherds now. A walk to somewhere
 * the scene shows (a person, a thing, a feature: "walk over to the glasshouse and ask Elspeth") is no errand, and neither
 * is "go over and ask the carter", which names no place at all, or a word to a companion who walks with Aren.
 */
function withoutErrands(plan: ChapterPlan, state: CampaignState, text: string): string {
  return text.replace(ERRAND, (whole, where: string) => {
    // A companion with Aren walks wherever Aren goes: "go back to the camp and ask the Waykeeper how the ferry worked" is
    // asked now.
    if (plan.characters.some((d) => (companionOnTheRoad(plan, state, d.id) || ['liss', 'wren', 'waykeeper'].includes(d.id)) && withAren(plan, state, d) && namesPerson(whole, d))) return whole;
    const words = normalize(where).split(' ').filter((w) => w.length >= 4 && !FUNCTION_WORDS.has(w)).map((w) => w.replace(/(?:es|s)$/, ''));
    if (!words.length) return whole;
    const shown = [...plan.characters.map((d) => `${d.name} ${d.aliases.join(' ')}`), ...plan.features.map((f) => f.name), ...plan.items.map((i) => i.name)]
      .flatMap((t) => normalize(t).split(' ')).map((w) => w.replace(/(?:es|s)$/, ''));
    return words.some((w) => shown.includes(w)) ? whole : ' ';
  });
}

/**
 * The person a promise is called to: the sentence that holds the promise verb opens or closes with their name
 * ("Adela, I promise I will bring word back", "I promise I will wait, Adela"), and they are with Aren.
 */
function promiseCall(plan: ChapterPlan, state: CampaignState, text: string): CharacterDef | undefined {
  const sentences = text.trim().split(/(?<=[.!?\u2026])\s+/).map((x) => x.toLowerCase().replace(/[\u2018\u2019']/g, ''));
  const promise = sentences.find((x) => FIRST_PERSON_PROMISE.test(normalize(x)) || LEADING_PROMISE.test(normalize(x)));
  if (!promise) return undefined;
  const here = plan.characters.filter((d) => withAren(plan, state, d));
  for (const d of here) {
    for (const n of namesOf(d)) {
      const e = escapeRe(n);
      if (new RegExp(`^(?:(?:hey|oh|so|and|please) )?${e}\\s*[,:!\u2014\u2013-]\\s*\\S`).test(promise) || new RegExp(`[,:\u2014\u2013-]\\s*${e}\\s*[.!?\u2026]*$`).test(promise)) return d;
    }
  }
  return undefined;
}

/**
 * The person a typed line is said to, when it is said to someone and the first person it names is with Aren. A line
 * that first names someone who is not there ("tell Liss ..." with Liss elsewhere) is said to nobody here. Only the
 * address slot names the listener: a name inside what is said ("promise her I will not tell Bramwell ...") is not who it
 * is said to. A bare "her", "him" or "them" in the slot is the person Aren has just been talking with, read from
 * `recent` (the last few turns, newest first); a line whose pronoun fits nobody or two people is said to nobody.
 */
export function addressedPerson(plan: ChapterPlan, state: CampaignState, text: string, recent: PreviousTurn[] = []): CharacterDef | undefined {
  // A promise called to someone ("Adela, I promise ...", "..., I promise I will, Adela.") is made to the one called, whoever
  // else the line tells something to; an errand Aren plans ("go up the hollow and tell the swineherds ...") tells nobody now.
  const called = promiseCall(plan, state, text);
  if (called) return called;
  const said = spokenLine(withoutErrands(plan, state, text));
  if (!SPOKEN.test(said)) return undefined;
  const { before, slot } = addressSlot(said);
  // With no slot the whole line is read, as before; with one, only the words before the verb and the slot.
  const region = slot ? `${before} ${slot}`.trim() : said;
  let first: { d: CharacterDef; at: number; len: number; here: boolean } | undefined;
  for (const d of plan.characters) {
    // A title said inside somebody else's full name ("Clerk Odile Renn") does not name a clerk who is here.
    const hit = firstNamed(withoutOthersNames(plan, d.id, region), d);
    if (!hit) continue;
    const here = withAren(plan, state, d);
    // The first named wins; named at the same place, the longer name ("Old Tolliver" over "the old man"), then the one
    // who is with Aren (a callback's drovers, not the site's).
    if (!first || hit.at < first.at || (hit.at === first.at && (hit.len > first.len || (hit.len === first.len && here && !first.here)))) first = { d, ...hit, here };
  }
  if (!first && BARE_PRONOUN.test(slot)) return pronounTarget(plan, state, slot, recent);
  return first && first.here ? first.d : undefined;
}

/**
 * Who a spoken line is first said to when that person is not with Aren ("ask Wren ..." with Wren at the camp). Only a proper
 * name counts, never an alias or a group's plain word, and a line that also names someone who is here is said to them. A
 * line that opens by calling someone ("Wren, do you think ...?") is said to them too, with or without a speech verb.
 */
export function absentAddressee(plan: ChapterPlan, state: CampaignState, text: string): CharacterDef | undefined {
  const whole = spokenLine(text);
  if (!SPOKEN.test(whole)) return calledAway(plan, state, text);
  // Who it is said to comes before what it is about: "tell the people in the queue that Mara is in debt" is not said to Mara.
  const said = whole.split(/\s(?:about|that|if|what|how|why|where|whether|who|when)\s/)[0]!;
  const hits = plan.characters
    .filter((d) => d.id !== state.control && d.id !== 'boy')
    .map((d) => ({ d, at: lastCalledFirst(said, d) }))
    .filter((x) => x.at >= 0)
    .sort((x, y) => x.at - y.at);
  if (hits.some((x) => withAren(plan, state, x.d))) return undefined;
  return hits[0]?.d ?? calledAway(plan, state, text);
}

/** The person who is not with Aren, when the line opens by calling them by name: "Wren, ...", "hey Wren: ...". */
function calledAway(plan: ChapterPlan, state: CampaignState, text: string): CharacterDef | undefined {
  const line = text.trim().toLowerCase().replace(/[\u2018\u2019']/g, '');
  const away = plan.characters.filter((d) => d.id !== state.control && d.id !== 'boy' && !withAren(plan, state, d));
  for (const d of away) {
    for (const n of properNames(d)) {
      if (new RegExp(`^(?:(?:hey|oh|so|and|please) )?${escapeRe(n)}\\s*[,:!\u2014\u2013-]\\s*\\S`).test(line)) return d;
    }
  }
  // Two or more of them called together ("Liss and Wren, what should we do?"): the first is who it is said to.
  return leadingNames(plan, state, text, away)[0];
}

/** The plain refusal of a line said to somebody who is not here, naming each of them when the line calls several together. */
export function notHereTogether(plan: ChapterPlan, state: CampaignState, text: string, first: CharacterDef): string {
  const away = plan.characters.filter((d) => d.id !== state.control && d.id !== 'boy' && !withAren(plan, state, d));
  const all = leadingNames(plan, state, text, away);
  if (all.length < 2 || !all.some((d) => d.id === first.id)) return notHere(first);
  const names = all.map((d) => d.name);
  return capitalised(`${names.slice(0, -1).join(', ')} and ${names.at(-1)} are not here.`);
}

/** Where in `said` a person is first called by a proper name, or -1. A group named as where Aren goes does not count. */
function lastCalledFirst(said: string, d: CharacterDef): number {
  let at = -1;
  const group = isGroup(d);
  for (const n of properNames(d)) {
    for (const m of said.matchAll(new RegExp(`(?:^| )${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?= |$)`, 'g'))) {
      if (group && isDestination(said.slice(0, m.index))) continue;
      if (at < 0 || m.index < at) at = m.index;
      break;
    }
  }
  return at;
}

/** The plain refusal of a line said to someone who is not here. */
export const notHere = (d: CharacterDef): string => capitalised(`${d.name} ${isGroup(d) ? 'are' : 'is'} not here.`);
const capitalised = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * Whether somebody the plan keeps away from the scene is shown here all the same, as a feature of the place that goes by
 * their name or one of their aliases ("the tall still figure" is a person in the plan and a thing the landing shows). They
 * are not "not here" to the player, who can see them.
 */
export function shownHere(plan: ChapterPlan, state: CampaignState, d: CharacterDef): boolean {
  const here = controlledLocation(state);
  const plain = (n: string) => normalize(n.replace(/^the\s+/i, ''));
  const name = plain(d.name);
  const aliases = new Set(d.aliases.map(plain));
  // The feature goes by the person's name, or the person's name is one of the feature's: an alias on both is too loose
  // ("figure" is on every figure).
  return plan.features.some((f) => f.location === here && featureVisible(f, state) && (plain(f.name) === name || aliases.has(plain(f.name)) || f.aliases.some((x) => plain(x) === name)));
}

const LISTENER_VERBS = /^(?:and |so |please )?(?:(?:i|we|ill|id|let me|i will|i would like to|i want to) )?(?:ask|tell|talk to|talk with|speak to|speak with|say to|greet|chat with|chat to|call to|shout to|whisper to|explain to|warn|answer)\s+(.+)$/;
/** Where the person a line is said to stops: a question, an aside, what is asked of them ("... her name"), or the start of the line's own speech ("... flats I am sorry"). Read on normalized text, so "i'm"/"we're" appear as "im"/"were". */
const NP_END = /\s(?:what|about|that|if|how|where|why|who|whether|to|for|and|as|when|which|i|we|you|he|she|they|it|im|were|please|my|our)\s|(?<=\S)\s(?:her|his|their|your|its)\s/;
const ANYONE = /^(?:the )?(?:nearest|closest) (?:person|one|stranger)$|^(?:anyone|anybody|someone|somebody|whoever is (?:here|near|nearby)|a person|any one|a stranger|the stranger)(?: (?:nearby|near|here|close))?$/;
const LISTENER_WORDS = /^(?:the|a|an|some|any|those|these|everyone|everybody)\b/;
const PLAIN = new Set(['the', 'a', 'an', 'some', 'any', 'those', 'these', 'selling', 'standing', 'sitting', 'waiting', 'near', 'nearby', 'with', 'from', 'that', 'this', 'there', 'here', 'who']);
/** Words a listener must be described by: a person or a company of people, singular or plural. A noun phrase with none of these is not somebody to answer. */
const PERSON_WORDS = new Set(['man', 'men', 'woman', 'women', 'girl', 'boy', 'child', 'children', 'people', 'person', 'crowd', 'family', 'folk', 'hand', 'hands', 'crew', 'stranger', 'traveller', 'merchant', 'trader', 'pedlar', 'peddler', 'seller', 'farmer', 'keeper', 'guard', 'neighbour', 'villager', 'drover', 'cutter', 'carter', 'herder', 'shepherd', 'worker', 'sailor', 'lad', 'lass', 'mother', 'father', 'widow', 'pilgrim', 'survivor', 'guest', 'cook', 'smith', 'miller', 'clerk', 'healer', 'rider', 'sister', 'brother']);
/** Any word for a trade or a kind of person ends in one of these; singular and plural both count ("the sawyers", "the cutters"). */
const PERSON_SUFFIX = /(?:man|men|woman|women|folk)$/;
/** A trade or a maker ends in -er, -or, -ist or -wright; a plural of one is a company of people. */
const TRADE_SUFFIX = /(?:er|or|ist|wright)s?$/;
/** Words that end like a trade but name a thing, a place or a time, never a person ("the river", "the timber", "the ladder"). */
const NOT_A_TRADE = new Set([
  'river', 'water', 'timber', 'ladder', 'hammer', 'shoulder', 'finger', 'corner', 'border', 'tower', 'anchor', 'feather',
  'powder', 'silver', 'cover', 'letter', 'number', 'order', 'other', 'another', 'under', 'over', 'after', 'winter',
  'summer', 'weather', 'whether', 'together', 'whenever', 'wherever', 'whatever', 'whoever', 'however', 'either',
  'neither', 'leather', 'mirror', 'color', 'colour', 'door', 'floor', 'flower', 'hour', 'meter', 'metre', 'ember',
  'rubber', 'cellar', 'pillar', 'cinder', 'rafter', 'gutter', 'butter', 'paper', 'chamber', 'lantern', 'counter',
  'plaster', 'master', 'error', 'horror', 'terror', 'corridor', 'motor', 'razor', 'rumor', 'rumour', 'armor', 'armour',
  'vapor', 'vapour', 'favor', 'favour', 'odor', 'odour', 'clamor', 'clamour', 'savor', 'savour', 'splendor', 'splendour',
  'tumor', 'tumour', 'mist', 'fist', 'list', 'twist', 'hoist', 'waist', 'moist', 'midst', 'grist', 'wrist', 'assist',
  'consist', 'insist', 'resist', 'persist', 'desist', 'exist',
]);
/** A hand of a trade ("dockhand", "deckhand"): the allowlist keeps "beforehand", "offhand" and "shorthand" out. */
const HAND_COMPOUND = /^(?:dock|farm|deck|stable|field|boat|ferry|mill|yard|barn|ship|quay|wharf|plough|plow|hay|harbou?r|cow|kitchen|stock|lock|gate|bridge|mine|camp|house|ranch|sheep|pot|bar)hands?$/;
/** A boy, girl, wife or maid of a trade or a place, closed ("cowboy", "milkmaid", "midwife"). */
const KIND_COMPOUND = /[a-z]{3,}(?:boy|girl|wife|wives|maid)s?$/;
/** The first part of a hyphened word that is no trade: "first-hand", "under-hand". */
const NOT_A_TRADE_PREFIX = new Set(['first', 'second', 'third', 'under', 'off', 'short', 'long', 'free', 'back', 'fore', 'up', 'over', 'left', 'right', 'hand', 'one', 'two']);
const isPersonWord = (w: string): boolean => PERSON_WORDS.has(w) || PERSON_SUFFIX.test(w) || PERSON_WORDS.has(w.replace(/(?:es|s)$/, ''))
  || (TRADE_SUFFIX.test(w) && !NOT_A_TRADE.has(w.replace(/s$/, '')))
  || HAND_COMPOUND.test(w) || KIND_COMPOUND.test(w)
  // "boat-hand", "stable-boy", "gate-keeper": the last part of a hyphened word says what it is.
  || (w.includes('-') && !NOT_A_TRADE_PREFIX.has(w.split('-')[0]!) && isPersonWord(w.split('-').at(-1)!));

/** Who an unnamed spoken line is said to: someone here the plan lists, or somebody the scene mentions that it does not. */
export type Listener = { person: CharacterDef } | { speaker: string };

/** The opening noun phrase of a role's brief: "the ferry-hand who stood ..." -> "the ferry-hand". */
function roleHead(role: string): string {
  return role.split(/[,;]|\b(?:who|that|which)\b/)[0] ?? role;
}

/** The last meaningful word of a name or role phrase, hyphens read as spaces ("the ferry-hand" -> "hand"). */
function lastWord(name: string): string {
  return normalize(name).replace(/-/g, ' ').split(' ').filter((w) => w && !FUNCTION_WORDS.has(w)).at(-1) ?? '';
}

/**
 * A person with Aren whom a phrase names by their work alone ("the lookout", "the ferry-hand"), when no word of the
 * phrase is an ordinary word for a person. Its head word has to be how the plan calls them: the last word of a name
 * or alias, or of the role they are described by. A group is left to the old reading, and two matches pick nobody.
 */
function roleNamed(plan: ChapterPlan, state: CampaignState, np: string): CharacterDef | undefined {
  const words = np.split(' ').filter((w) => w.length >= 4 && !PLAIN.has(w));
  const head = lastWord(words.at(-1) ?? '');
  if (!head) return undefined;
  const hits = plan.characters.filter((d) => withAren(plan, state, d) && !isGroup(d)
    && [...namesOf(d), roleHead(d.role)].some((n) => lastWord(n) === head));
  return hits.length === 1 ? hits[0] : undefined;
}

/** Words that start what a noun phrase is described by, after its head: "the girl WITH the baton". */
const DESCRIBES = new Set(['with', 'holding', 'carrying', 'wearing', 'in', 'who', 'from', 'by', 'near', 'beside', 'behind', 'at', 'of', 'on', 'under', 'over', 'across', 'between', 'for']);

/**
 * A noun phrase that opens with an article and carries a second sentence of its own ("the boat-hand the reach is high
 * behind one pin"): the phrase stops where a second article starts, unless a preposition leads into it ("the girl with
 * the baton").
 */
function cutAtSecondArticle(np: string): string {
  const w = np.split(' ');
  if (!/^(?:the|a|an)$/.test(w[0]!)) return np;
  for (let i = 2; i < w.length; i += 1) if (/^(?:the|a|an)$/.test(w[i]!) && !DESCRIBES.has(w[i - 1]!)) return w.slice(0, i).join(' ');
  return np;
}

/**
 * A spoken line to somebody who has no name in it ("talk to the nearest person", "ask the woman selling clay pots what the
 * town is like"). "The nearest person" is the one person with Aren, when there is one. Anybody else has to be somebody the
 * scene has just shown the player: a content word of what they are called is in `scene` (the place and what was just read),
 * and it is not a thing the plan lists.
 */
export function unnamedListener(plan: ChapterPlan, state: CampaignState, text: string, scene: string): Listener | undefined {
  const said = spokenLine(text);
  if (!SPOKEN.test(said) || addressedPerson(plan, state, text) || absentAddressee(plan, state, text)) return undefined;
  const m = LISTENER_VERBS.exec(said);
  if (!m) return undefined;
  const rest = m[1]!;
  const cut = NP_END.exec(` ${rest} `);
  const np = cutAtSecondArticle((cut ? ` ${rest} `.slice(0, cut.index) : rest).trim());
  if (!np) return undefined;
  const here = plan.characters.filter((d) => withAren(plan, state, d));
  if (ANYONE.test(np)) {
    const people = here.filter((d) => !isGroup(d));
    const pick = people.find((d) => !companionOnTheRoad(plan, state, d.id)) ?? people[0] ?? here[0];
    return pick ? { person: pick } : undefined;
  }
  if (!LISTENER_WORDS.test(np) || np.split(' ').length > 8) return undefined;
  // Somebody the plan lists, called by an order or a look the plan gives them ("the oldest girl" for "Pim, the eldest").
  const described = describedPeople(plan, state, np, true);
  if (described.length === 1) return { person: described[0]! };
  // Only somebody the phrase calls a person answers; a line to "the broken bridge" or "a question" is nobody's.
  if (!np.split(' ').some(isPersonWord)) {
    // A person the plan knows only by their work ("the lookout", "the ferry-hand") is still somebody to answer.
    const worked = roleNamed(plan, state, np);
    return worked ? { person: worked } : undefined;
  }
  const words = np.split(' ').filter((w) => w.length >= 4 && !PLAIN.has(w));
  if (words.length === 0) return undefined;
  const seen = normalize(scene);
  const stem = (w: string) => w.replace(/(?:es|s)$/, '');
  if (!words.some((w) => new RegExp(`(?:^| )${stem(w)}`).test(seen))) {
    // Somebody here the plan describes by what they do or did ("the diver" for the eel-fisher who "dived three times") is
    // still somebody to answer: the one person whose role shares the word's stem. Two such people, or none, answer nobody.
    const trade = (w: string) => w.replace(/s$/, '').replace(/(?:er|or)$/, (m) => m.slice(0, -1));
    const worked = roleNamed(plan, state, np);
    if (worked) return { person: worked };
    const byDeed = here.filter((d) => !isGroup(d) && words.some((w) => trade(w).length >= 4 && normalize(d.role).split(' ').some((r) => r.startsWith(trade(w)))));
    return byDeed.length === 1 ? { person: byDeed[0]! } : undefined;
  }
  // What she holds or wears describes her; it is not the person asked ("the girl with the baton": the baton is an item).
  const tailAt = np.search(/\s(?:with|holding|carrying|wearing|in|who|from|by|near|beside|behind|at)\s/);
  const headWords = tailAt < 0 ? words : words.filter((w) => np.slice(0, tailAt).split(' ').includes(w));
  const thing = (t: string) => headWords.some((w) => normalize(t).split(' ').some((x) => stem(x) === stem(w)));
  // A feature that is itself a person ("the gatehouse hand who stayed") is somebody to ask, not a thing to refuse.
  const aPerson = (name: string) => isPersonWord(lastWord(roleHead(name)));
  if (plan.items.some((i) => thing(i.name)) || plan.locations.some((l) => thing(l.name)) || plan.features.some((f) => !aPerson(f.name) && thing(f.name))) return undefined;
  return { speaker: np };
}

/**
 * The person who spoke last, for a bare name question ("what is your name?") that nobody here answers: a callback speaker
 * (the gatehouse hands, met on the way back) is on screen by construction though the state keeps them elsewhere. They must
 * still be about (present, safe or wounded), and never Aren.
 */
export function lastSpeaker(plan: ChapterPlan, state: CampaignState, previous: PreviousTurn | undefined): CharacterDef | undefined {
  if (!previous) return undefined;
  if (!previous.speaker) return untaggedSpeaker(plan, state, previous.told ?? previous.text);
  const d = plan.characters.find((x) => x.name === previous.speaker);
  if (!d || d.id === state.control || d.id === 'boy') return undefined;
  const s = state.characters[d.id];
  return s && HERE.has(s.status) ? d : undefined;
}

/**
 * The person whose words the told text quotes when no speaker was tagged (an aside's narration): the last quotation
 * whose attribution, a stretch before it ("The tall figure turns. ... it says") or just after it, names one person of the
 * plan (a company too, when it has just spoken) who is about and with Aren or shown here. Undefined when two are named there, or none.
 */
function untaggedSpeaker(plan: ChapterPlan, state: CampaignState, told: string): CharacterDef | undefined {
  const quotes = [...told.matchAll(/[“"][^”"]*[”"]/g)];
  const about = plan.characters.filter((d) => d.id !== state.control && d.id !== 'boy'
    && HERE.has(state.characters[d.id]?.status ?? '') && (withAren(plan, state, d) || shownHere(plan, state, d)));
  for (const q of quotes.reverse()) {
    const before = normalize(told.slice(Math.max(0, q.index - 160), q.index));
    const after = normalize(told.slice(q.index + q[0].length, q.index + q[0].length + 60));
    const named = about.filter((d) => [...namesOf(d), ...(d.name.startsWith('the ') ? [normalize(d.name)] : [])].some((n) => new RegExp(`(?:^| )${escapeRe(n)}(?= |$)`).test(`${before} ${after}`)));
    if (named.length === 1) return named[0];
    if (named.length > 1) return undefined;
  }
  return undefined;
}

/** A line turned to a stranger by its opening alone: "Excuse me, ...", "Pardon, ...", "Hello, ...". */
const GETS_ATTENTION = /^(?:(?:oh|um+|er|well|so|and) )?(?:excuse me|pardon me|pardon|hello|hey|hi|sorry|good (?:morning|day|evening)|begging your pardon)\b/;
/** The second person: whoever the line is said to. */
const SECOND_PERSON = /\b(?:you|your|youre|yours|yourself)\b/;

/**
 * Who a line with no name in it is said to when only one stranger stands with Aren: it speaks to "you" and asks
 * ("Who gave you that badge?") or opens with "Excuse me". A stranger is anybody with Aren who is not a companion on the
 * road; with two of them, or a group, nobody is picked. Used only when nothing else says who the line is for. It also
 * reaches a thought said aloud with a "you" in it ("you must be joking"); the stranger answering that does no harm.
 */
export function soleStranger(plan: ChapterPlan, state: CampaignState, text: string): CharacterDef | undefined {
  const said = normalize(text);
  if (!SECOND_PERSON.test(said) || !(/\?/.test(text) || GETS_ATTENTION.test(said))) return undefined;
  // A line that names somebody turns to them, or is about them; it is not for the one stranger to take.
  if (plan.characters.some((d) => d.id !== state.control && d.id !== 'boy' && lastCalledFirst(said, d) >= 0)) return undefined;
  const strangers = plan.characters.filter((d) => withAren(plan, state, d) && !companionOnTheRoad(plan, state, d.id));
  return strangers.length === 1 && !isGroup(strangers[0]!) ? strangers[0] : undefined;
}

/** Words that are the same order or size said another way: "the oldest girl" is the one the plan calls "the eldest". */
const SAME_AS: string[][] = [
  ['oldest', 'eldest', 'elder', 'older', 'old'],
  ['youngest', 'smallest', 'littlest', 'younger', 'smaller', 'little', 'small', 'young'],
  ['biggest', 'largest', 'tallest', 'bigger', 'taller', 'big', 'large', 'tall'],
  ['shortest', 'shorter', 'short'],
];
const ORDER_WORDS = new Set(SAME_AS.flat());
/** The order words a plan says of one in a number ("the eldest"); "elder" and "older" are as often a title or a plain adjective. */
const SUPERLATIVES = new Set(['oldest', 'eldest', 'youngest', 'smallest', 'littlest', 'biggest', 'largest', 'tallest', 'shortest']);
/** The order and size words that are no plain adjective: "the eldest", "the smaller" name one of a number, where "old" and "small" only describe. */
const ORDER_HEADS = new Set(SAME_AS.flat().filter((w) => !['old', 'young', 'little', 'small', 'big', 'large', 'tall', 'short'].includes(w)));
/** Plain words for a kind of person, and the pronoun they take. */
const KIND_WORDS = new Map<string, 'her' | 'him' | 'any'>([['girl', 'her'], ['lass', 'her'], ['woman', 'her'], ['lady', 'her'], ['boy', 'him'], ['lad', 'him'], ['man', 'him'], ['child', 'any'], ['kid', 'any'], ['person', 'any'], ['one', 'any'], ['ones', 'any']]);
/** The plain kinds an adult's pronoun is enough for: "the woman" fits the one woman here. A "girl" or a "boy" has to be what the plan calls them. */
const GROWN_KINDS = new Set(['man', 'woman', 'lady', 'person', 'one', 'ones']);
/** The kinds a company of children can be: a plain "girl" or "boy" fits a group of them. */
const CHILD_KINDS = new Set(['girl', 'boy', 'child', 'kid', 'lad', 'lass', 'one', 'ones']);
/** Words of a call that say nothing of who: politeness, a time, and the call of any stranger. */
const GENERIC_CALL = new Set(['sir', 'miss', 'madam', 'madame', 'maam', 'friend', 'mate', 'you', 'there', 'please', 'then', 'again', 'now', 'stranger', 'lady', 'lord', 'good', 'sorry', 'hey', 'hello', 'hi', 'oh', 'pardon', 'excuse', 'me', 'folks', 'everyone', 'everybody', 'someone', 'anyone', 'yourself']);
const DROPPED = new Set(['you', 'your', 'who', 'that', 'this', 'there', 'here', 'over', 'nearest', 'closest']);

/**
 * The people with Aren whom a phrase describes by what the plan says of them: "the girl in the red sash", "the oldest
 * girl", "you with the tally-board". Every word of the phrase has to fit: it is a word of what they are called, their
 * role or their description (with an order or a size said another way), or a plain word for a kind of person that suits
 * them. A word of their own makes the match; a plain "girl" alone fits only when nobody else does. A phrase that fits no
 * one gives an empty list, and two or more of equal fit are all given: the line does not say which.
 */
export function describedPeople(plan: ChapterPlan, state: CampaignState, phrase: string, needsKind = false): CharacterDef[] {
  const stem = (w: string) => w.replace(/(?:es|s)$/, '');
  const words = normalize(phrase).split(' ').filter((w) => w.length >= 3 && !FUNCTION_WORDS.has(w) && !DROPPED.has(w) && !GENERIC_CALL.has(w));
  if (words.length === 0) return [];
  // A line that only says "ask the X" has to call X a kind of person ("the girl"); a name question is for somebody by its nature.
  // An order word ("the eldest") is a head too, when a company of children or somebody its own words call so fits it.
  let orderHead = false;
  if (needsKind) {
    const head = normalize(phrase).split(/\s+(?:with|holding|carrying|wearing|in|who|from|by|near|beside|behind|at|of)\s+/)[0]!.split(' ').at(-1)!;
    orderHead = !KIND_WORDS.has(stem(head)) && ORDER_HEADS.has(head);
    if (!KIND_WORDS.has(stem(head)) && !orderHead) return [];
  }
  const fitted: { d: CharacterDef; hard: number }[] = [];
  for (const d of plan.characters.filter((x) => withAren(plan, state, x))) {
    // What they are called (name and aliases) counts above what is said of them (role and description).
    const called = normalize(`${d.name} ${d.aliases.join(' ')}`).split(' ');
    const tokens = normalize(`${d.name} ${d.role} ${d.description} ${d.aliases.join(' ')}`).split(' ');
    // The parts of a hyphened word ("boat" of "boat-hand") count for a look, never for a kind: "child-minder" is no child.
    const own = new Set(tokens.map(stem));
    const parts = new Set(tokens.flatMap((w) => w.split('-').map(stem)));
    const calledOwn = new Set(called.map(stem));
    const calledParts = new Set(called.flatMap((w) => w.split('-').map(stem)));
    const group = isGroup(d);
    const gender = genderOf(d);
    // A company is "the oldest girl" or "the girl" only when what the plan says of it is children.
    const childish = ['child', 'kid', 'sibling', 'boy', 'girl', 'lad', 'lass', 'young', 'small', 'little', 'youngster'].some((w) => own.has(w));
    let hard = 0;
    let fits = true;
    for (const w of words) {
      const same = SAME_AS.find((g) => g.includes(w)) ?? [w];
      const kind = KIND_WORDS.get(stem(w));
      // The word typed counts most, an order word of the same kind next, a bare adjective ("old", "small") least; being
      // called so counts above being said so. "The eldest" is no more the Waykeeper of "the old fortress" than the children.
      let score = 0;
      for (const x of same) {
        const has = (o: Set<string>, ps: Set<string>) => (kind ? o : ps).has(stem(x)) || o.has(stem(x));
        const inRest = has(own, parts);
        if (!inRest) continue;
        const base = x === w ? 5 : SUPERLATIVES.has(x) ? 3 : 1;
        score = Math.max(score, base + (has(calledOwn, calledParts) ? 1 : 0));
      }
      // A company of children fits an order word, though what the plan says of it names no order: it is the one that has them.
      if (group && childish && ORDER_HEADS.has(w)) score = Math.max(score, 3);
      if (score > 0) { hard += score; continue; }
      const soft = group ? childish && (CHILD_KINDS.has(stem(w)) || ORDER_WORDS.has(w))
        : kind !== undefined && GROWN_KINDS.has(stem(w)) && (kind === 'any' || kind === gender) && !companionOnTheRoad(plan, state, d.id);
      if (!soft) { fits = false; break; }
    }
    if (fits) fitted.push({ d, hard });
  }
  // A bare order word reaches only one a word of its own or a company of children fits; a bare adjective's hit is no head.
  const heads = orderHead ? fitted.filter((x) => x.hard >= 3) : fitted;
  const top = Math.max(0, ...heads.map((x) => x.hard));
  const best = heads.filter((x) => x.hard === top);
  // With nothing of their own to go by, one person beats a company of them.
  const single = top === 0 ? best.filter((x) => !isGroup(x.d)) : [];
  return (single.length === 1 ? single : best).map((x) => x.d);
}

/** The openers a name question may start with before the person it is for is called. */
const CALL_OPENER = /^(?:(?:hey|hello|hi|oh|excuse me|pardon me|pardon|sorry|um+|well|so|and)\s*[,:]?\s+)+/i;

/**
 * A bare name question ("what is your name?", "who are you?") and who it says it is for: a call after it ("..., girl with
 * the slate?"), a call before it ("Girl with the slate, ..."), or a "(to the oldest girl)" beside it; or that it is put to
 * more than one ("what are your names?"). Undefined for any other line, including a name question with a longer question
 * in it ("what is the name of this road, girl?"). A call that is only politeness ("sir", "please", "friend") is no phrase.
 */
export function nameAsk(text: string): { phrase?: string; plural: boolean } | undefined {
  let body = text.trim();
  let phrase: string | undefined;
  const paren = /\(\s*(?:to|for|at)\s+([^)]{1,60}?)\s*\)/i.exec(body);
  if (paren) {
    phrase = paren[1];
    body = `${body.slice(0, paren.index)} ${body.slice(paren.index + paren[0].length)}`.replace(/\s+/g, ' ').trim();
  }
  body = body.replace(CALL_OPENER, '').trim();
  const first = (/^(.*?[?.!])(?=\s|$)/.exec(body)?.[1] ?? body).replace(/[?.!\s]+$/, '');
  const bare = (t: string) => BARE_NAME_QUESTION.test(normalize(t));
  let head = first;
  if (!bare(first)) {
    const lead = /^([^,:]{1,60})[,:]\s*(.+)$/.exec(first);
    const trail = /^(.+?)\s*,\s*([^,]+)$/.exec(first);
    if (lead && bare(lead[2]!)) { head = lead[2]!; phrase ??= lead[1]; }
    else if (trail && bare(trail[1]!)) { head = trail[1]!; phrase ??= trail[2]; }
    else return undefined;
  }
  const plural = /\b(?:names|all called|folk called|yourselves|who are you all)\b/.test(normalize(head));
  const cleaned = phrase ? normalize(phrase.replace(CALL_OPENER, '')).replace(/^you (?=\S)/, '').replace(/^(?:the|a|an) /, '').trim() : '';
  const content = cleaned.split(' ').filter((w) => w && !GENERIC_CALL.has(w) && !FUNCTION_WORDS.has(w));
  return content.length ? { phrase: cleaned, plural } : { plural };
}

/** The feature of the place Aren stands in that a phrase names ("tall figure" for "the tall still figure"): a content word of four letters or more that its name shares. */
function namedFeature(plan: ChapterPlan, state: CampaignState, phrase: string): string | undefined {
  const stem = (w: string) => w.replace(/(?:es|s)$/, '');
  const words = normalize(phrase).split(' ').filter((w) => w.length >= 4 && !FUNCTION_WORDS.has(w) && !GENERIC_CALL.has(w)).map(stem);
  const here = controlledLocation(state);
  return plan.features.find((f) => f.location === here && featureVisible(f, state) && normalize(f.name).split(' ').some((w) => words.includes(stem(w))))?.name;
}

/** Whom a name question goes to: one person, somebody the scene shows who the plan does not list, or the people it might mean. */
export type NameTarget = { person: CharacterDef } | { speaker: string } | { ask: CharacterDef[]; thing?: string };

/** The strangers with Aren: anybody there who is not a companion on the road. */
export function strangersHere(plan: ChapterPlan, state: CampaignState): CharacterDef[] {
  return plan.characters.filter((d) => withAren(plan, state, d) && !companionOnTheRoad(plan, state, d.id));
}

/**
 * How the player may be told of someone: by name once the narration has shown it (`met:<id>`), otherwise by their role
 * ("the lookout", not "Marnie Fothergill"), so asking who is meant gives no name away (director review).
 */
function heardAs(state: CampaignState, d: CharacterDef): string {
  const named = d.id.includes(':') && /^[A-Z]/.test(d.name) && !/^The\b/.test(d.name);
  if (!named || state.flags[`met:${d.id}`]) return d.name;
  const nameWords = new Set(normalize(d.name).split(' '));
  const role = d.aliases.map((x) => normalize(x)).find((x) => x && !x.split(' ').some((w) => nameWords.has(w)));
  return role ? `the ${role.replace(/^the /, '')}` : d.name;
}

/** Asks the player who is meant, naming each one as the player knows them. */
export const askWho = (people: CharacterDef[], state: CampaignState): string => {
  const names = people.map((d) => heardAs(state, d));
  return capitalised(`Who do you ask? ${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]}.`);
};

/**
 * Who a bare name question is for when the line says it: a call, a "(to ...)" or a plural. A phrase goes to the person it
 * describes, then to somebody the scene shows (a "dockhand"), and when it names nobody the player is asked, never the last
 * speaker. A plural goes to the one group or pair with Aren; with two, or none, the player is asked.
 * Undefined for a name question that says nothing of who ("what is your name?"), which is for the stranger or the last speaker.
 */
export function nameAddressee(plan: ChapterPlan, state: CampaignState, text: string, scene: string): NameTarget | undefined {
  const asked = nameAsk(text);
  if (!asked) return undefined;
  const strangers = strangersHere(plan, state);
  if (asked.phrase) {
    const found = describedPeople(plan, state, asked.phrase);
    if (found.length === 1) return { person: found[0]! };
    if (found.length > 1) return { ask: found };
    // The phrase has to call somebody before nobody is the answer: a person word, or a "(to ...)".
    const calls = /\(\s*(?:to|for|at)\s/i.test(text) || normalize(asked.phrase).split(' ').some((w) => isPersonWord(w) || KIND_WORDS.has(w.replace(/s$/, '')));
    if (!calls) {
      // A figure or thing the place shows ("tall figure") is no person of the plan to ask: it gives no name, and the last
      // speaker does not answer for it (an empty list, with the thing it is). Any other call that names nobody asks the player, when several are here.
      const thing = namedFeature(plan, state, asked.phrase);
      if (thing) return { ask: [], thing };
      return strangers.length > 1 ? { ask: strangers } : undefined;
    }
    const seen = unnamedListener(plan, state, `ask the ${asked.phrase} what your name is`, scene);
    if (seen && 'speaker' in seen) return seen;
    if (seen) return { person: seen.person };
    return strangers.length ? { ask: strangers } : undefined;
  }
  if (!asked.plural) return undefined;
  const groups = strangers.filter(isGroup);
  if (groups.length === 1) return { person: groups[0]! };
  return groups.length ? { ask: groups } : undefined;
}

/** What to ask the player when a bare name question could be for any of several strangers and nothing says which. */
export function whoIsMeant(plan: ChapterPlan, state: CampaignState, text: string): string | undefined {
  const asked = nameAsk(text);
  if (!asked || asked.phrase || asked.plural) return undefined;
  const strangers = strangersHere(plan, state);
  return strangers.length >= 2 ? askWho(strangers, state) : undefined;
}

/** A first-person promise: "I promise", "we do swear", "I really vow", "I'll promise", "I will promise" (apostrophes are gone by now: "ill"). "I'd promise" and "I would promise" are conditional, never a promise. */
const FIRST_PERSON_PROMISE = /\b(?:(?:i|we)\s+(?:do\s+|really\s+|solemnly\s+)?(?:promise|swear|vow)s?|(?:(?:i|we)\s+(?:will|shall)|ill)\s+(?:really\s+|solemnly\s+|just\s+)?(?:promise|vow))\b/;
/** A line that begins with the promise verb: "Promise Wren ...", "and promise me ...". */
const LEADING_PROMISE = /^(?:and |so |please )?(?:promise|swear|vow)\b/;
/** A word just before the promise verb that cancels it ("never promise", "not promise"). "I cannot promise" and "I won't
 * promise" never match the first-person pattern at all; a negation in another clause ("I'm not leaving, I promise") is no
 * cancelling one. */
const NEGATION = /\b(?:not|never|cannot|can't|cant|won't|wont|don't|dont|didn't|didnt|couldn't|couldnt|wouldn't|wouldnt|shouldn't|shouldnt)\s+$/;

/** Words that say nothing of a deed: modal verbs, pronouns, and the little words of a promise that points back. */
const NO_DEED = new Set(['will', 'shall', 'would', 'could', 'should', 'that', 'this', 'with', 'have', 'they', 'them', 'your', 'from', 'just', 'really', 'always', 'truly', 'solemnly', 'surely', 'faithfully', 'promise', 'swear', 'vow', 'know', 'then', 'when', 'what', 'does', 'done', 'doing', 'make', 'sure']);

/**
 * The short words that name no deed either: pronouns, articles, auxiliaries, negations and the little joining words. Any
 * other word counts, however short: "I'll not let go of the boy" is a deed of three-letter words.
 */
const SHORT_NO_DEED = new Set(['i', 'ill', 'id', 'ive', 'im', 'me', 'my', 'we', 'us', 'our', 'you', 'he', 'him', 'his', 'she', 'her', 'it', 'its', 'a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'so', 'do', 'did', 'be', 'is', 'am', 'are', 'was', 'can', 'may', 'not', 'no', 'wont', 'dont', 'cant', 'and', 'or', 'but', 'if', 'as', 'ok', 'yes', 'too', 'now', 'all', 'one', 'try', 'oh']);

/** Whether what follows a promise verb names no deed of its own: "I will do it", "that", "so", "I will". */
function pointsBack(body: string, person: CharacterDef): boolean {
  const own = new Set(namesOf(person).flatMap((n) => n.split(' ')));
  return !normalize(body).split(' ').some((w) => w && !NO_DEED.has(w) && !SHORT_NO_DEED.has(w) && !own.has(w));
}

/** The words Aren said before the promise verb, as the deed promised: the last clause, without a call to the person. */
function deedBefore(text: string, person: CharacterDef): string {
  const before = text.trim().replace(/\b(?:i|we)(?:[\u2018\u2019']ll|[\u2018\u2019']d|\s+(?:will|shall|would))?\s+(?:do\s+|really\s+|solemnly\s+)?(?:promise|swear|vow)s?\b.*$/is, '').replace(/^.*?\b(?:promise|swear|vow)s?\b.*$/is, '');
  const clauses = before.split(/(?<=[.!?;])\s+/).map((c) => c.replace(/[\s.!?;,:]+$/, '').replace(/^(?:(?:and|so|but|well|ok|okay|yes)\b[\s,]*)+/i, '').trim()).filter(Boolean);
  const last = clauses.at(-1);
  if (!last) return '';
  // Drop a call to the person that opens the clause: "Briony, I'll climb ...".
  const called = /^([^,:]{2,40})[,:]\s*(.+)$/s.exec(last);
  const deed = called && namesPerson(called[1]!, person) ? called[2]! : last;
  return pointsBack(deed, person) ? '' : deed;
}

/**
 * What follows the verb of a promise, without the words that only address it: "Corin, that I will wait" and "Corin I will
 * wait" are "I will wait". A stretch before an "I"/"we" is a lead-in only if it ends in a comma, a colon or "that", or
 * is the person's own name ("to Corin", "you"); the promise's own clause ("I will carry every sack I can") is never one.
 */
function withoutLeadIn(rest: string, person: CharacterDef): string {
  for (const m of rest.matchAll(/(?:\bthat\s+)?\b(?:i|we)\b/giu)) {
    const lead = rest.slice(0, m.index);
    const bare = lead.replace(/[\s,:;\p{Pd}]+$/u, '');
    const named = !bare.replace(/^[\s,:;]+/, '') || /[,:]\s*$/.test(lead.trimEnd()) || /\bthat$/i.test(bare)
      || !namesOf(person).reduce((t, n) => t.replace(new RegExp(`(?:^| )${escapeRe(n)}(?= |$)`, 'g'), ' '), normalize(bare)).replace(/\b(?:to|the|you|and)\b/g, ' ').trim();
    if (named) return rest.slice(m.index);
  }
  return rest;
}

/** Words that, right after a promise verb, stand for the one spoken to or for no one in particular: no "somebody else". */
const NOT_A_HEARER = /^(?:i|we|ill|id|well|will|shall|would|can|could|should|must|am|is|are|was|were|do|did|you|ya|me|us|him|her|them|it|myself|yourself|all|everyone|everybody|anyone|anybody|nobody|noone|someone|somebody|both|each|that|this|these|those)$/;
/** Words that open a noun phrase naming somebody ("the boat-hand", "my brother"), as opposed to how a promise is sworn ("on my life"). */
const HEARER_LEAD = /^(?:the|a|an|my|our|his|her|their|old|young|little)$/;
/**
 * Who a first-person promise is made to when the line names them right after its verb: "I promise Mina I won't ...", "I'll
 * promise the boat-hand I will tell ...". The slot runs from the verb to the first "I", "we", "that", "to" or mark of
 * punctuation, so a promise with no one named ("I promise to mend", "I promise nobody will hurt him") has none. It is a plan
 * person who is with Aren (`person`), somebody the plan does not list (`unlisted`: a noun phrase or a capitalised name), or
 * nothing. It could take "the" and a noun that is only part of the deed for a hearer when the deed follows the verb with no
 * "to" ("I promise the roof will hold"): that has no "I" or "that" after it, so it is no slot.
 */
function promiseObject(plan: ChapterPlan, state: CampaignState, text: string): { person: CharacterDef } | { unlisted: string } | undefined {
  const verb = /\b(?:promise|vow|swear)s?\b[\s,]*/i.exec(text);
  if (!verb) return undefined;
  const rest = text.slice(verb.index + verb[0].length);
  const cut = /[,:;.!?\u2014]|\s(?:i|we|i[\u2018\u2019']ll|we[\u2018\u2019']ll|i[\u2018\u2019']d|that|to|not)\b/i.exec(rest);
  if (!cut || !cut.index) return undefined;
  const slot = rest.slice(0, cut.index).trim();
  const words = slot.split(/\s+/);
  if (!slot || words.length > 5 || words.some((w) => NOT_A_HEARER.test(w.toLowerCase()))) return undefined;
  const here = plan.characters.filter((d) => withAren(plan, state, d) && namesPerson(slot, d));
  if (here.length === 1) return { person: here[0]! };
  if (here.length || plan.characters.some((d) => namesPerson(slot, d))) return undefined;
  // Somebody the plan does not list is read only where the slot is a noun phrase that the promise's own "I" or "we" follows
  // ("the boat-hand I will tell ..."): "a fair share, I will" or "the roof to be mended" names no hearer.
  const subject = /^\s(?:i|we|i[\u2018\u2019']ll|we[\u2018\u2019']ll|i[\u2018\u2019']d)\b/i.test(cut[0]) && cut[0].trim() !== '';
  return subject && (HEARER_LEAD.test(words[0]!.toLowerCase()) || /^\p{Lu}/u.test(words[0]!)) ? { unlisted: slot } : undefined;
}

/** A promise Aren makes in a typed line to someone who is with them: who it is made to, and what it says. */
export function promiseTo(plan: ChapterPlan, state: CampaignState, text: string, recent: PreviousTurn[] = [], hearer?: CharacterDef): { person: CharacterDef; summary: string } | undefined {
  // Only Aren's words are promises; while Corvan is played, the line is his.
  if (state.control !== 'boy') return undefined;
  const said = normalize(text);
  const leading = LEADING_PROMISE.test(said);
  const firstPerson = FIRST_PERSON_PROMISE.exec(said);
  if (!leading && !firstPerson) return undefined;
  // The one the promise is made to, when the line says it right after the verb ("I'll promise Mina I won't ...", "promise the
  // boat-hand I will ..."): theirs, whoever else the line is said to. Somebody the plan does not list is told, not held to it.
  const object = promiseObject(plan, state, text);
  if (object && 'unlisted' in object) return undefined;
  const person = object?.person ?? addressedPerson(plan, state, text, recent) ?? hearer;
  if (!person) return undefined;
  // A negation right before the promise ("not I promise") makes it no promise at all.
  const verbAt = leading ? 0 : firstPerson!.index;
  if (NEGATION.test(said.slice(0, verbAt))) return undefined;
  const body = withoutLeadIn(text.trim().replace(/^.*?\b(?:promise|swear|vow)s?\b\s*/i, ''), person).replace(/^that\s+/i, '').replace(/[.!\s]+$/, '');
  // "promise liss" names the person and promises nothing: there is no word of Aren's to hold them to (the scene's own
  // promise action, when there is one, records what was promised).
  if (body && !namesOf(person).reduce((t, n) => t.replace(new RegExp(`(?:^| )${escapeRe(n)}(?= |$)`, 'g'), ' '), normalize(body)).replace(/\b(?:to|the|you)\b/g, ' ').trim()) return undefined;
  // "I'll climb the ledge instead of you. I promise I will do it": when what follows the verb only points back ("it",
  // "that", "so", "I will"), the deed is the clause before it.
  const deed = pointsBack(body, person) ? deedBefore(text, person) : '';
  const gist = (deed || body || text.trim()).slice(0, 140).replace(/\s+\S*$/, (m) => (body.length > 140 ? '' : m));
  return { person, summary: `Aren promised ${person.name}: "${gist.replace(/"/g, "'")}".` };
}

/**
 * Who hears a first-person promise that names nobody it is made to ("I promise I'll stay and help carry the sick families up
 * the flood-bank"). In order: the one person or group here, not a companion, that the deed names; the last speaker, if they are
 * here and no companion; the one stranger here. Two groups named, or nobody to take it: `ask`, and the player is asked who is
 * meant. Undefined when the line is no plain promise (a negated one, or a question) or it already names who it is for.
 */
export function promiseListener(plan: ChapterPlan, state: CampaignState, text: string, previous?: PreviousTurn): { person: CharacterDef } | { ask: true } | undefined {
  if (state.control !== 'boy' || /\?/.test(text)) return undefined;
  const said = normalize(text);
  const leading = LEADING_PROMISE.test(said);
  const firstPerson = FIRST_PERSON_PROMISE.exec(said);
  if (!leading && !firstPerson) return undefined;
  if (NEGATION.test(said.slice(0, leading ? 0 : firstPerson!.index))) return undefined;
  // "I promise Mina I will ...": made to the one named after the verb. "I promise the boat-hand I will ...": made to somebody the
  // plan does not list, so a guess from the deed (the families it names), the last speaker or the one stranger here is a wrong
  // hearer; only when nobody here is a candidate at all is the player asked, as before.
  const object = promiseObject(plan, state, text);
  if (object && 'person' in object) return { person: object.person };
  const unlisted = Boolean(object);
  const here = plan.characters.filter((d) => withAren(plan, state, d) && !companionOnTheRoad(plan, state, d.id));
  const named = here.filter((d) => namesPerson(said, d));
  if (named.length === 1) return unlisted ? undefined : { person: named[0]! };
  if (named.length > 1) return { ask: true };
  const spoke = lastSpeaker(plan, state, previous);
  if (spoke && here.some((d) => d.id === spoke.id)) return unlisted ? undefined : { person: spoke };
  return here.length === 1 ? (unlisted ? undefined : { person: here[0]! }) : { ask: true };
}

/** A word that denies the verb after it, read on normalized text (apostrophes gone: "won't" is "wont", "haven't" is "havent"). */
const DENY = /\b(?:not|never|no|wont|cant|dont|didnt|couldnt|wouldnt|shouldnt|havent|hasnt|hadnt|isnt|wasnt|arent|hardly|scarcely|nor)\s+(?:ever\s+)?(?:really\s+|actually\s+)?/;
/** A breach that is denied is no breach: "I didn't break my promise", "I never broke my word". */
const DENIED_BREACH = new RegExp(`${DENY.source}(?:break|broke|broken)\\b`);
/** A keeping that is denied is a breach: "I didn't keep my word", "I never kept my promise", "I forgot to keep it". */
const DENIED_KEEP = new RegExp(`${DENY.source}(?:keep|kept|hold|held|honou?r)\\b|\\b(?:failed|forgot|forgotten)\\s+to\\s+(?:keep|kept|hold|held|honou?r)\\b`);
/** The verbs of keeping a promise. */
const KEPT_VERB = /\b(?:keep|kept|keeps|keeping|held|hold|holds|holding|honou?red|stuck to|stuck by|stood by)\b/;
/** The verbs of breaking one. */
const BROKE_VERB = /\b(?:break|broke|broken|breaks|breaking)\b/;
/** A keeping with no keeping verb: "I did what I promised". */
const DID_PROMISED = /\b(?:did|do|done)\s+(?:what|as|everything|all)\s+(?:i|we)\s+(?:promised|vowed|swore)\b/;
/** A keeping by doing that is denied: "I didn't do what I promised" is a breach, not a keeping. */
const DENIED_DID = new RegExp(`${DENY.source}(?:do|did|done)\\s+(?:what|as|everything|all)\\s+(?:i|we)\\s+(?:promised|vowed|swore)\\b`);
/** The promise the line is about: "my word", "my promise", "my vow", "my oath", "what I promised". */
const PROMISE_REF = /\b(?:my|our|the|a|an)\s+(?:word|promise|vow|oath)s?\b|\bwhat\s+(?:i|we)\s+(?:promised|vowed|swore)\b/;
/**
 * Aren is the one who kept or broke it: "I" or "we" before the verb, with no other person in between ("I hope you keep the
 * promise" is about someone else's keeping, and marks nothing).
 */
const FIRST_PERSON_DEED = /\b(?:i|we)\s+(?:(?!you\b|he\b|she\b|they\b|it\b)\w+\s+){0,3}?(?:break|broke|broken|keep|kept|hold|held|honou?r(?:ed)?|stuck|stood|did|done|failed|forgot)\b/;
/**
 * A keeping or breaking still to come or only meant ("I will keep my promise", "I want to keep it", "I have to keep it",
 * "I am trying to", "I can keep it") is no claim that it is done.
 */
const PROMISE_TO_COME = /\b(?:will|shall|would|must|should|might|may|can|could|ill|going to|gonna|want(?:s|ed|ing)? to|hav(?:e|es|ing) to|had to|tr(?:y|ies|ying|ied) to|hop(?:e|es|ing|ed) to|mean(?:s|t|ing)? to|intend(?:s|ed|ing)? to|plan(?:s|ned|ning)? to|aim(?:s|ed|ing)? to|wish(?:es|ed|ing)? to)\s+(?:\w+\s+){0,2}?(?:keep|kept|hold|held|break|broke|broken|honou?r)\b/;
/** A line that asks rather than states ("did I break my promise", "have I kept it"): it claims nothing Aren did. */
const ASKS = /\b(?:did|do|does|have|has|had|am|is|are|was|were|can|could|will|would|should|shall|may|might)\s+(?:i|we)\b/;

/** An apology that owns a promise Aren holds: "sorry I wandered off, I know I promised". */
const ADMITS_BREACH = /\b(?:sorry|apologi[sz]e[sd]?)\b[^]*?\b(?:i|we)\s+(?:know\s+(?:i|we)\s+|did\s+)?(?:promised|swore|vowed|said\s+(?:i|we)\s+would)\b/;
/** A plain withdrawal of what a promise was about: "I changed my mind". It marks a promise only if it shares a word with it. */
const WITHDRAWS = /\b(?:changed\s+(?:my|our)\s+mind|cant\s+do\s+it\s+after\s+all)\b/;
/** Words too common to show what a withdrawal is about, so they never count as the shared word. */
const STOP_PROMISE = new Set(['that', 'this', 'with', 'from', 'have', 'will', 'would', 'could', 'should', 'been', 'were', 'your', 'they', 'them', 'their', 'then', 'than', 'when', 'where', 'what', 'which', 'while', 'about', 'into', 'onto', 'upon', 'over', 'under', 'back', 'once', 'ever', 'never', 'again', 'still', 'just', 'only', 'also', 'even', 'here', 'there', 'very', 'much', 'many', 'more', 'most', 'some', 'each', 'both', 'other', 'another', 'such', 'same', 'say', 'says', 'said', 'ask', 'asks', 'tell', 'tells', 'keep', 'kept', 'hold', 'held', 'break', 'broke', 'broken', 'promise', 'promised', 'swear', 'swore', 'vow', 'vowed', 'word', 'oath']);

/**
 * Whose promise a line about keeping or breaking one is about, from the person it names and the one it is said to. With
 * several named, the one after "promise to", "word to" or "promised" holds it; else the one who holds a promise that is
 * still made, and the person spoken to ("Liss, ... I broke my promise to Lorcan") only when no other named person does.
 */
function promiseHolder(plan: ChapterPlan, state: CampaignState, said: string, addressee?: string): string | undefined {
  const named = plan.characters.filter((d) => d.id !== state.control && d.id !== 'boy' && namesPerson(said, d));
  if (named.length < 2) return named[0]?.id ?? addressee;
  const at = (d: CharacterDef) => firstNamed(said, d)?.at ?? Number.MAX_SAFE_INTEGER;
  const byText = [...named].sort((x, y) => at(x) - at(y));
  const after = byText.find((d) => new RegExp(`\\b(?:promise|promised|promising|word|oath|vow|vowed|swore)(?: made)?(?: to)? (?:${namesOf(d).map(escapeRe).join('|')})(?= |$)`).test(said));
  if (after) return after.id;
  const holds = (d: CharacterDef) => state.promises.some((p) => p.status === 'made' && p.to === d.id && (p.id.startsWith('said-') || p.by === 'boy' || p.by === 'veteran'));
  return (byText.find((d) => d.id !== addressee && holds(d)) ?? byText[0])?.id;
}

/**
 * A promise the player says they kept or broke, typed to the one who holds it: "I broke my promise", "I didn't keep my
 * word to Liss", "I kept my promise", "I did what I promised". Only a first-person statement about a promise already held
 * (a `said-*` record), and only the most recent one to that person, named in the line or spoken to. An apology that owns
 * the promise ("sorry I wandered off, I know I promised") or a plain withdrawal that names what it was about ("I changed
 * my mind" and a word the promise shares) breaks it too. A breach is never read from an act, so a snuffed lantern leaves
 * its promise "made".
 */
export function promiseStatement(plan: ChapterPlan, state: CampaignState, text: string, addressee?: string): { id: string; status: 'kept' | 'broken' } | undefined {
  // Only Aren's words are his own; while Corvan is played, the line is his.
  if (state.control !== 'boy') return undefined;
  const said = normalize(text);
  if (!/\b(?:i|we)\b/.test(said)) return undefined;
  // A question asks rather than claims: "did I break my promise?" marks nothing.
  if (/\?/.test(text) || ASKS.test(said)) return undefined;
  // An apology that owns the promise breaks it; a withdrawal breaks the promise it shares a word with, and no other.
  const admitted = ADMITS_BREACH.test(said);
  if (admitted || WITHDRAWS.test(said)) {
    const to = promiseHolder(plan, state, said, addressee);
    // A held promise to that person: one Aren typed (`said-*`) or one the story made for Aren or for Corvan. An apology is
    // to the person it is said to; a withdrawal says what it is about, so it needs no addressee to tell it.
    const held = state.promises.filter((p) => p.status === 'made' && (p.id.startsWith('said-') || p.by === 'boy' || p.by === 'veteran')
      && (admitted ? p.to === to : !to || p.to === to));
    const about = (t: string) => normalize(t).split(' ').filter((w) => w.length >= 4 && !STOP_PROMISE.has(w));
    const latest = admitted ? held.at(-1) : held.filter((p) => about(p.summary).some((w) => about(said).includes(w))).at(-1);
    return latest ? { id: latest.id, status: 'broken' } : undefined;
  }
  if (!PROMISE_REF.test(said) && !DID_PROMISED.test(said)) return undefined;
  if (!FIRST_PERSON_DEED.test(said) && !DENIED_DID.test(said)) return undefined;
  if (DENIED_BREACH.test(said) || PROMISE_TO_COME.test(said)) return undefined;
  let status: 'kept' | 'broken';
  if (BROKE_VERB.test(said)) status = 'broken';
  else if (DENIED_DID.test(said) || DENIED_KEEP.test(said)) status = 'broken';
  else if (DID_PROMISED.test(said) || KEPT_VERB.test(said)) status = 'kept';
  else return undefined;
  const to = promiseHolder(plan, state, said, addressee);
  if (!to) return undefined;
  const held = state.promises.filter((p) => p.id.startsWith('said-') && p.status === 'made' && p.to === to);
  const latest = held.at(-1);
  return latest ? { id: latest.id, status } : undefined;
}

// ---------------------------------------------------------------------------
// in-voice answers from what the player has been shown
// ---------------------------------------------------------------------------
/** Loaded power words that must never reach player text (matches src/game/powers.ts). */
const LOADED_POWER_WORDS = /\b(?:celestial|infernal|holy|unholy|angels?|demons?|demonic|heavens?|hell)\b/i;

/** Generic words too broad to serve as a topic match or hidden-feature trigger. */
const STOP_WORDS = new Set([
  'ask', 'asks', 'asking', 'tell', 'tells', 'telling', 'talk', 'talks', 'talking', 'speak', 'speaks', 'speaking',
  'say', 'says', 'saying', 'said', 'chat', 'chats', 'greet', 'greets', 'thank', 'thanks', 'thanking',
  'apologise', 'apologize', 'sorry', 'explain', 'explains', 'warn', 'warns', 'answer', 'answers', 'reply', 'replies',
  'whisper', 'whispers', 'reassure', 'comfort', 'plead', 'hello', 'goodbye', 'farewell', 'question', 'questions',
  'about', 'what', 'when', 'where', 'which', 'whose', 'whom', 'that', 'this', 'these', 'those', 'there', 'here',
  'with', 'from', 'into', 'onto', 'over', 'under', 'through', 'between', 'after', 'before', 'while', 'until',
  'since', 'because', 'though', 'although', 'have', 'been', 'were', 'being', 'does', 'doing', 'done', 'will',
  'would', 'could', 'should', 'might', 'must', 'know', 'knows', 'knew', 'known', 'remember', 'heard', 'seen',
  'think', 'thought', 'really', 'please', 'waiting', 'wait', 'still', 'just', 'more', 'most', 'some', 'many',
  'much', 'very', 'ever', 'never', 'only', 'also', 'then', 'than', 'back', 'down', 'away', 'around', 'along',
  'they', 'them', 'their', 'theirs', 'your', 'yours', 'ours', 'mine', 'myself', 'yourself', 'himself', 'herself',
  'anything', 'something', 'nothing', 'everything', 'someone', 'anyone', 'nobody', 'everybody', 'everyone',
  'people', 'person', 'matter', 'thing', 'things', 'time', 'long', 'good', 'well', 'hope', 'weather', 'holds',
  'aren', 'come', 'comes', 'came', 'going', 'goes', 'went', 'make', 'makes', 'made', 'take', 'takes', 'took',
  'give', 'gives', 'gave', 'look', 'looks', 'looked', 'find', 'found', 'keep', 'keeps', 'kept', 'want', 'wants',
  'need', 'needs', 'like', 'told', 'asked', 'front', 'behind', 'beside', 'near', 'next', 'other', 'another',
  'first', 'last', 'same', 'such', 'both', 'each', 'every', 'either', 'neither', 'again', 'once', 'twice',
]);

/** Short (3-letter) domain nouns specific enough to match a player question cleanly. */
const SHORT_TOPICS = new Set(['map', 'oil', 'pin', 'oar', 'dam', 'axe', 'key', 'hat', 'pie', 'way']);

/** Generic nouns that should not falsely trip hidden-feature filtering when appearing in ordinary facts. */
const GENERIC_FEATURE_WORDS = new Set(['stone', 'water', 'door', 'wall', 'gate', 'road', 'path', 'wood', 'iron', 'arch', 'high', 'low', 'old', 'dark', 'deep', 'dry', 'wet', 'side', 'near', 'far']);

export interface RulesReplyContext {
  plan?: ChapterPlan;
  state?: CampaignState;
}

const hasWord = (text: string, word: string) =>
  word.length >= 2 && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?![\\p{L}\\p{N}])`, 'iu').test(text);
const sentenceName = (name: string) => name.replace(/^[a-z]/, (c) => c.toUpperCase());

// ---------------------------------------------------------------------------
// Companion voices: distinct, canon-safe, prop-free in-voice replies
// ---------------------------------------------------------------------------
interface CompanionVoice {
  /** Replies when the companion has nothing in their shown knowledge covering the player's line. */
  unknown: readonly ((name: string) => string)[];
  /** Framing when answering directly from a matched fact or promise already shown to the player. */
  known: (name: string, line: string) => string;
}

const COMPANION_VOICES: Record<string, CompanionVoice> = {
  liss: {
    unknown: [
      (n) => `${n} shakes her head once. "I don't know the answer to that—only what we have seen for ourselves."`,
      (n) => `${n} pauses with a slight frown. "I haven't heard anything about that, and I will not make up a guess for you."`,
      (n) => `${n} meets your eyes steadily. "Nothing I know answers that, so I won't pretend it does."`,
    ],
    known: (n, line) => `${n} meets your eyes. "What I know of it is plain enough: ${line}"`,
  },
  // Wren takes NO pronoun at all — never he, she, or they.
  wren: {
    unknown: [
      (n) => `${n} gives a quick shrug and taps a knuckle against a thumb. "No idea," ${n} says. "Haven't seen or heard a thing about that."`,
      (n) => `${n} squints sideways and waves a smudged hand. "Can't tell you," ${n} says. "Nothing I have seen covers that."`,
      (n) => `${n} tilts sideways with a crooked grin. "Ask someone who knows," ${n} says. "I don't know a thing about that."`,
    ],
    known: (n, line) => `${n} taps two fingers together. "Here is what I know of that: ${line}"`,
  },
  // The Brass Waykeeper is strictly "it"/"its", never "he" or "she".
  waykeeper: {
    unknown: [
      (n) => `${n} pauses, its hinges still. "No record," it says. "I hold no entry on that matter."`,
      (n) => `${n} clicks once inside its brass casing. "Unknown," it says evenly. "I have no knowledge of that."`,
      (n) => `${n} inclines its tin shade a fraction. "Nothing I keep answers that," it says, "and I will not invent an entry."`,
    ],
    known: (n, line) => `${n} clicks once behind its tin shade. "From what I keep on record: ${line}"`,
  },
  mara: {
    unknown: [
      (n) => `${n} folds her arms and answers plainly. "Can't tell you what I haven't measured myself, and I don't know that."`,
      (n) => `${n} shakes her head once. "Nothing I know answers that—best not to guess when the facts are not in hand."`,
    ],
    known: (n, line) => `${n} answers plainly. "What I can vouch for is this: ${line}"`,
  },
  tovin: {
    unknown: [
      (n) => `${n} lifts a shoulder and admits it straight. "Nothing on my maps covers that—I honestly don't know it."`,
      (n) => `${n} shakes his head with a wry grimace. "Past what I have seen or heard, I'm afraid. I don't know the answer to that."`,
    ],
    known: (n, line) => `${n} answers without bluffing. "What I actually know of that: ${line}"`,
  },
  hobb: {
    unknown: [
      (n) => `${n} squints and shakes his head. "Couldn't tell you. Never crossed my watch, and I won't guess."`,
      (n) => `${n} gives a blunt shrug. "No word on that from me—never heard a thing of it."`,
    ],
    known: (n, line) => `${n} squints and answers straight. "What I know on my watch is this: ${line}"`,
  },
  orrin: {
    unknown: [
      (n) => `${n} shakes his head slowly. "Not a thing I know of, and I'd tell you plain if I did."`,
      (n) => `${n} shrugs under his collar. "Beyond what I know, I'm afraid. I have not heard a word of that."`,
    ],
    known: (n, line) => `${n} gives a slow nod. "What I know of it is plain enough: ${line}"`,
  },
  veteran: {
    unknown: [
      (n) => `${n} gives a short shake of his head. "I do not know it, and guessing helps neither of us."`,
      (n) => `${n} keeps his gaze steady. "Nothing I know answers that."`,
    ],
    known: (n, line) => `${n} answers briefly. "What I know of it is this: ${line}"`,
  },
  maren: {
    unknown: [
      (n) => `${n} shakes her head plainly. "Nothing I have seen or kept track of answers that."`,
      (n) => `${n} glances back toward the bank. "I couldn't tell you—never heard word of that down here."`,
    ],
    known: (n, line) => `${n} answers directly. "What I know of that stands plain: ${line}"`,
  },
  iri: {
    unknown: [
      (n) => `${n} tilts their head with a calm shrug. "Not a thing I know the answer to, and I won't trade you a rumour for a fact."`,
      (n) => `${n} sets both palms flat and answers evenly. "Nothing I have heard covers that—I don't know it."`,
    ],
    known: (n, line) => `${n} answers calmly. "What I know of that is plain enough: ${line}"`,
  },
};
COMPANION_VOICES['iri-fen'] = COMPANION_VOICES.iri!;



function hashKey(id: string, text: string): number {
  let h = 0;
  for (const ch of `${id}|${normalize(text)}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

function topicStem(w: string): string {
  if (w.length >= 5 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length >= 5 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

function topicTokens(text: string, exclude: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const raw of normalize(text).split(' ')) {
    if (!raw || STOP_WORDS.has(raw) || exclude.has(raw)) continue;
    if (raw.length < 4 && !SHORT_TOPICS.has(raw)) continue;
    const s = topicStem(raw);
    if (!STOP_WORDS.has(s) && !exclude.has(s)) out.add(s);
  }
  return out;
}

/** Rewrite a third-person journal summary into natural spoken second-person text that never names Aren. */
function secondPersonSummary(summary: string, person: { id: string; name: string }, control: string): string | undefined {
  let line = summary.trim();
  if (!line) return undefined;
  if (control === 'boy') {
    line = line
      .replace(/\bAren['’]s\b/g, 'your')
      .replace(/\bAren\b/g, 'you')
      .replace(/\byou is\b/gi, 'you are')
      .replace(/\byou was\b/gi, 'you were')
      .replace(/\byou has\b/gi, 'you have')
      .replace(/\byou does\b/gi, 'you do')
      .replace(/\byou carries\b/gi, 'you carry')
      .replace(/\byou takes\b/gi, 'you take')
      .replace(/\byou keeps\b/gi, 'you keep')
      .replace(/\byou knows\b/gi, 'you know')
      .replace(/\byou holds\b/gi, 'you hold')
      .replace(/\byou says\b/gi, 'you say')
      .replace(/\byou sees\b/gi, 'you see')
      .replace(/\byou brings\b/gi, 'you bring');
  } else if (/\bAren\b/.test(line)) {
    return undefined;
  }
  if (/\bAren\b/.test(line)) return undefined;

  // When a speaker other than Wren starts a summary with their own name ("Liss taught you..."), switch to "I".
  if (person.id !== 'wren') {
    const bare = person.name.replace(/^the\s+/i, '');
    const selfLead = new RegExp(`^(?:the\\s+)?${escapeRe(bare)}\\s+`, 'i');
    if (selfLead.test(line)) {
      const rest = line.replace(selfLead, '');
      const fixed = rest
        .replace(/^has\b/, 'have')
        .replace(/^is\b/, 'am')
        .replace(/^demands\b/, 'demand')
        .replace(/^wants\b/, 'want')
        .replace(/^knows\b/, 'know')
        .replace(/^holds\b/, 'hold')
        .replace(/^keeps\b/, 'keep');
      line = `I ${fixed}`;
    }
  }
  line = line.replace(/^[a-z]/, (c) => c.toUpperCase());
  if (!/[.!?]$/.test(line)) line += '.';
  return line;
}

/** Collect terms that must never be leaked into a reply because the player has not been shown them yet. */
function forbiddenReplyTerms(plan: ChapterPlan | undefined, state: CampaignState): string[] {
  const blocked = new Set<string>();
  const addTerm = (t: string, minLen: number, skipGeneric = false) => {
    const n = normalize(t.replace(/^the\s+/i, ''));
    if (n.length >= minLen && (!skipGeneric || !GENERIC_FEATURE_WORDS.has(n))) blocked.add(n);
  };
  if (plan) {
    for (const f of plan.features) {
      if (!f.hidden || featureVisible(f, state, plan)) continue;
      addTerm(f.name, 4);
      for (const a of f.aliases) addTerm(a, 4, true);
      for (const w of normalize(f.name).split(' ')) addTerm(w, 5, true);
    }
    for (const a of plan.affordances) {
      if (a.hidden && !(a.revealedBy && state.flags[a.revealedBy])) addTerm(a.label, 4);
    }
    const held = new Set(Object.values(state.inventory).flatMap((v) => v ?? []));
    for (const item of plan.items) {
      if (held.has(item.id)) continue;
      for (const s of [item.name, ...item.aliases]) {
        addTerm(s, 6);
        for (const w of normalize(s).split(' ')) addTerm(w, 6);
      }
    }
    for (const ch of plan.characters) {
      if (state.characters[ch.id]?.status !== 'unknown') continue;
      for (const n of namesOf(ch)) addTerm(n, 4);
    }
  }
  return [...blocked];
}

function leaksUnshown(text: string, blocked: readonly string[], plan: ChapterPlan | undefined, state: CampaignState): boolean {
  const lower = text.toLowerCase();
  for (const term of blocked) if (hasWord(lower, term)) return true;
  const placeNames = plan?.locations.map((l) => l.name) ?? [];
  if (workingNamesIn(text, placeNames).length > 0) return true;
  if (LOADED_POWER_WORDS.test(text)) return true;
  if (/\bAren\b/.test(text)) return true;
  const frozen = state.chapterId === 'prologue' || state.history[0]?.chapterId === 'prologue';
  if (wrongPronounFor(text.replace(/["“”]/g, ''), frozen, state.protagonist.sex)) return true;
  if (text.length < 30 || text.length > 1400) return true;
  return false;
}

interface Candidate {
  summary: string;
  turn: number;
  extraTokens: readonly string[];
}

function visibleKnowledgeFor(person: { id: string; name: string }, ctx: RulesReplyContext): Candidate[] {
  const state = ctx.state;
  if (!state) return [];
  const player = state.characters[state.control];
  const npc = state.characters[person.id];
  const bare = person.name.replace(/^the\s+/i, '');
  const seenFacts = new Set<string>();
  const out: Candidate[] = [];

  const isPublic = (k: KnowledgeEntry) => (k.kind !== 'private' || Boolean(k.secret && k.revealed)) && !(k.secret && !k.revealed);
  const npcPublic = (npc?.knowledge ?? []).filter(isPublic);
  const npcFacts = new Set(npcPublic.map((k) => k.fact));

  // 1. Facts already shown in the player's own ledger that this person shares, sourced, or is named in.
  for (const k of (player?.knowledge ?? []).filter(isPublic)) {
    if (npcFacts.has(k.fact) || k.source === person.id || hasWord(k.summary, bare)) {
      seenFacts.add(k.fact);
      out.push({ summary: k.summary, turn: k.turn, extraTokens: [] });
    }
  }

  // 2. Moments directly witnessed together with Aren on screen (never private, secret, setup-hidden, or offscreen autonomy).
  for (const k of npcPublic) {
    if (seenFacts.has(k.fact)) continue;
    if (k.kind === 'witnessed' && k.turn > 0 && /\bAren\b/.test(k.summary)) {
      seenFacts.add(k.fact);
      out.push({ summary: k.summary, turn: k.turn, extraTokens: [] });
    }
  }

  // 2b. A secret now revealed, what this person did, planned or was stopped from doing while Aren was elsewhere, and what they were told by someone
  // they met there: their own non-secret record, told only when they are asked. Attributed reports keep their source; a rumour
  // with none is not told.
  for (const k of npcPublic) {
    if (seenFacts.has(k.fact)) continue;
    const offscreen = OFFSCREEN_FACT.test(k.fact) && (k.kind === 'witnessed' || Boolean(k.secret && k.revealed));
    const carried = k.kind === 'hearsay' && Boolean(k.source) && k.corroborated === false && k.turn > 0;
    const revealed = Boolean(k.secret && k.revealed);
    if (!offscreen && !carried && !revealed) continue;
    seenFacts.add(k.fact);
    out.push({ summary: k.summary, turn: k.turn, extraTokens: [] });
  }

  // 3. Promises already shown in the player's ledger that involve this person.
  for (const p of state.promises) {
    if (p.to !== person.id && p.by !== person.id) continue;
    const lead =
      p.status === 'kept'
        ? 'You kept your word on that'
        : p.status === 'broken'
          ? 'That promise went unkept'
          : p.status === 'released'
            ? 'That promise was set down'
            : 'That promise still stands';
    out.push({ summary: `${lead}: ${p.summary}`, turn: p.turn, extraTokens: ['promise', 'word'] });
  }

  return out;
}

/**
 * An in-voice answer grounded strictly in what `person` knows and the player has already been shown, when `text`
 * touches that topic. Returns undefined when nothing shown to the player matches (so the caller can say they do not
 * know, or fall back to an authored ambient line).
 */
export function knownReply(person: { id: string; name: string }, text: string, ctx?: RulesReplyContext): string | undefined {
  const state = ctx?.state;
  if (!state) return undefined;
  const def = ctx?.plan?.characters.find((c) => c.id === person.id);
  const nameWords = new Set<string>();
  for (const n of namesOf(def ?? { id: person.id, name: person.name, role: '', description: '', aliases: [], recurring: false })) {
    for (const w of n.split(' ')) {
      nameWords.add(w);
      nameWords.add(topicStem(w));
    }
  }
  const query = topicTokens(text, nameWords);
  if (query.size === 0) return undefined;

  const blocked = forbiddenReplyTerms(ctx?.plan, state);
  const voice = COMPANION_VOICES[person.id];
  const display = sentenceName(person.name);

  let best: { reply: string; score: number; turn: number } | undefined;
  for (const c of visibleKnowledgeFor(person, ctx)) {
    const tokens = topicTokens(c.summary, nameWords);
    for (const extra of c.extraTokens) tokens.add(topicStem(extra));
    let score = 0;
    for (const q of query) if (tokens.has(q)) score++;
    if (score === 0) continue;

    const line = secondPersonSummary(c.summary, person, state.control);
    if (!line) continue;
    const reply = voice ? voice.known(display, line) : `${display} considers what has passed between you. "${line}"`;
    if (leaksUnshown(reply, blocked, ctx?.plan, state)) continue;
    if (!best || score > best.score || (score === best.score && c.turn > best.turn)) {
      best = { reply, score, turn: c.turn };
    }
  }
  return best?.reply;
}

/** The rules' answer: it names the person and says nothing else of them. Worded so it reads for one person or a group. */
const ANSWERS = [
  (n: string) => `You get a nod from ${n}, and nothing more on that for now.`,
  (n: string) => `That draws no more than a long look from ${n} just now.`,
  (n: string) => `There is no answer from ${n} to that, only a moment's thought, and then the matter is let lie.`,
];

/** The same, for a companion who walks on beside Aren: a look and a few steps, never a stand-off. */
const COMPANION_ANSWERS = [
  (n: string) => `${n} keeps pace beside you, turning it over, and says nothing for now.`,
  (n: string) => `${n} glances your way as you walk, then watches the road ahead again.`,
  (n: string) => `${n} nods and walks on, the words left to settle between you.`,
];

/** The rules' answer to a quiet moment's question: the asker hears the answer out and does not rule on it. */
const HEARD_OUT = [
  (n: string) => `${n} hears you out, and does not say whether you are right.`,
  (n: string) => `${n} listens to all of it, then looks away for a moment, turning it over.`,
  (n: string) => `${n} takes your answer in without a word, and it stays between you for a while.`,
];

/**
 * The rules' answer to a line that asks something, when the model's two answers were refused: short and honest rather than
 * silent. It gives only the name (never a pronoun, so it reads for Wren and for a group alike) and claims to know nothing.
 */
const COULD_NOT_SAY = [
  (n: string) => `“I couldn't say,” comes the answer from ${n}, after a moment's thought.`,
  (n: string) => `A moment's thought from ${n}, and then a plain answer: “I couldn't tell you.”`,
];

/** Whether a line asks something of the person (a question, or "ask/tell X about ..."): what a companion on the road answers in their own voice. */
function asksSomething(text: string): boolean {
  const t = text.trim();
  return /\?\s*["'\u201d\u2019]*\s*$/.test(t) || (/^(?:ask|tell)\b/i.test(t) && /\b(?:about|what|who|where|when|why|how|whether)\b/i.test(t));
}

/**
 * The rules' answer to a line said to `person`; the same line always gets the same answer. `beside`: a companion on the road.
 * `answering`: the line answers a question they asked. A context (the plan and state) in place of `beside` grounds the answer
 * What `person` knows and the player has been shown, else a companion's own voice saying they do not know.
 */
export function rulesReply(person: { id: string; name: string }, text: string, besideOrCtx: boolean | RulesReplyContext = false, answering = false, context?: RulesReplyContext): string {
  const ctx = typeof besideOrCtx === 'object' ? besideOrCtx : context;
  const beside = typeof besideOrCtx === 'boolean' ? besideOrCtx : false;
  let h = 0;
  for (const ch of `${person.id}|${normalize(text)}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  if (ctx && !answering) {
    const grounded = knownReply(person, text, ctx);
    if (grounded) return grounded;
    if (asksSomething(text)) {
      const voice = COMPANION_VOICES[person.id];
      if (voice) return voice.unknown[h % voice.unknown.length]!(sentenceName(person.name));
      if (ctx.state?.characters[person.id]?.companion?.active) {
        const n = sentenceName(person.name);
        return `${n} shakes off the question plainly. "I do not know the answer to that," ${n} says.`;
      }
    }
  }
  // A line that asks something is answered, if only with "I couldn't say": silence reads as being ignored.
  // A quiet-moment answer is heard out even when it ends on a question mark ("... isn't it?"): it is never "I couldn't say".
  const answers = answering ? HEARD_OUT : /\?\s*["'\u201d\u2019]*\s*$/.test(text.trim()) ? COULD_NOT_SAY : beside ? COMPANION_ANSWERS : ANSWERS;
  return answers[h % answers.length]!(person.name);
}

/**
 * The rules' answer to a line that asks a person their name, for when the model's attempts were refused: what they are called,
 * in their own words. A person with a name of their own says it ("I am Mara"); one known only by what they do says what folk
 * call them ("Folk call me the ferry-hand"). `role` is that second kind, the name a plain word with no capital or "the".
 */
export function rulesNameAnswer(name: string): string {
  const role = /^the\s/i.test(name) || name === name.toLowerCase();
  const who = name.charAt(0).toUpperCase() + name.slice(1);
  const bare = role ? (/^the\s/i.test(name) ? name.toLowerCase() : `the ${name}`) : name;
  // A person known by a role says so in one of a few plain ways, the same one for the same person.
  const ways = [`Folk call me ${bare}.`, `I am only ${bare}.`, `I am ${bare}, and that is all the name I have.`];
  const way = ways[[...name].reduce((t, c) => t + c.charCodeAt(0), 0) % ways.length]!;
  return `${who} answers, “${role ? way : `I am ${name}.`}”`;
}

/** What the turn before this one was: the actions it took and what it said, as the turn hook reads it. */
export interface PreviousTurn {
  actions: string[];
  text: string;
  /** What the turn told the player, without the player's own line: the narration a next turn must not tell again. */
  told?: string;
  /** Who spoke the turn's last entry, when it was somebody's answer: the one a bare next line is most likely for. */
  speaker?: string;
}

/** A leading address in a line typed after a quiet moment: "tell Wren: ...", "answer Wren, ...", "Wren, ...". */
const ADDRESS = /^(?:(?:tell|answer|reply to|reply|say to|say|respond to|respond|whisper to|whisper)\s+)?([\p{L}'’ -]{2,40}?)\s*[:,]\s*/u;

/** What a line says once an address to someone is taken off its front ("tell Wren: you ask them first" says "you ask them first"). */
function withoutAddress(text: string): string {
  const m = ADDRESS.exec(text.trim());
  if (m) return normalize(text.trim().slice(m[0].length));
  const plain = normalize(text);
  const verb = /^(?:tell|answer|reply to|say to|respond to|whisper to)\s+\S+\s+/.exec(plain);
  return verb ? plain.slice(verb[0].length) : plain;
}

/** Common material/colour modifiers in a multi-word proper title that are not standalone proper names ("brass hinge" is not the Brass Waykeeper). */
const PROPER_MODIFIERS = new Set(['brass', 'iron', 'silver', 'gold', 'grey', 'gray', 'dark', 'pale', 'tall', 'still', 'kneeling']);

/** The words a companion is called by, and nothing wider: their name and its proper words, never an alias like "keeper" or "people". */
function properNames(d: CharacterDef): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const n = normalize(s.replace(/^the\s+/i, ''));
    if (n.length >= 3 && !FUNCTION_WORDS.has(n)) out.add(n);
  };
  add(d.name);
  const words = d.name.split(/\s+/).filter((w) => /^[A-Z][\p{L}'’-]{2,}$/u.test(w) && !TITLES.has(w.toLowerCase()) && !FUNCTION_WORDS.has(w.toLowerCase()));
  const distinct = words.filter((w) => !PROPER_MODIFIERS.has(w.toLowerCase()));
  for (const w of distinct.length ? distinct : words) add(w);
  return [...out];
}

/** Words a name follows when the person is looked at or spoken to, not the one acting ("drifting from Wren", "says to Wren"). Beside, by and near are left out: "You fall in beside Wren, who is quiet" is Wren. */
const OBJECT_OF = new Set(['to', 'at', 'from', 'toward', 'towards', 'past', 'of', 'for', 'about', 'against', 'than', 'between']);

/** Words a name follows when the person is only stood next to, which an earlier name in the same clause makes the one looked at: "Wren waits beside Liss". */
const NEXT_TO = new Set(['beside', 'by', 'near', 'next']);
/** Leading articles or title words skipped when checking whether a name follows an object preposition ("at the Brass Waykeeper"). */
const SKIP_BEFORE_NAME = new Set(['the', 'a', 'an']);
/** A clause boundary, kept in the text a quiet moment's telling is read from, so a name is read inside its own clause. */
const CLAUSE_BREAK = 'clausebreak';
const withBreaks = (text: string): string => normalize(text.replace(/[,;:.!?\u2014\u2013\u2026]/g, ` ${CLAUSE_BREAK} `));

/**
 * Where in `said` (normalized, with clause breaks) a companion is last called by a proper name, or -1. With `asSubject`, a
 * name that follows a preposition does not count, nor one that follows beside, by or near when a different companion of
 * `others` is already named earlier in the same clause ("Liss is looking off a way, and Wren waits beside Liss": the
 * second Liss is who Wren waits by). "You fall in beside Wren, who is quiet" has nobody earlier, so it is Wren.
 */
function lastCalled(said: string, d: CharacterDef, asSubject = false, others: CharacterDef[] = []): number {
  let at = -1;
  const ownNameWords = new Set(normalize(d.name).split(' ').filter(Boolean));
  for (const n of properNames(d)) {
    for (const m of said.matchAll(new RegExp(`(?:^| )${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?= |$)`, 'g'))) {
      if (asSubject) {
        const before = said.slice(0, m.index!).trim().split(' ').filter(Boolean);
        let idx = before.length - 1;
        while (idx >= 0 && (SKIP_BEFORE_NAME.has(before[idx]!) || ownNameWords.has(before[idx]!))) idx -= 1;
        const prev = idx >= 0 ? before[idx]! : '';
        if (OBJECT_OF.has(prev)) continue;
        if (NEXT_TO.has(prev)) {
          const clause = ` ${before.slice(Math.max(0, before.lastIndexOf(CLAUSE_BREAK) + 1), idx).join(' ')} `;
          if (others.some((o) => o.id !== d.id && properNames(o).some((on) => clause.includes(` ${on} `)))) continue;
        }
      }
      at = Math.max(at, m.index!);
    }
  }
  return at;
}

/** Where the question a quiet moment ends in begins: the last opening quotation mark, curly or straight, or -1. */
function lastQuoteStart(text: string): number {
  const curly = text.lastIndexOf('“');
  const straight: number[] = [];
  for (let i = 0; i < text.length; i += 1) if (text[i] === '"') straight.push(i);
  // An odd number of straight marks leaves the last one open; an even number leaves the second last as the opening.
  const open = straight.length === 0 ? -1 : straight.length % 2 === 1 ? straight.at(-1)! : straight.at(-2)!;
  return Math.max(curly, open);
}

/** What a quiet moment asked: the last quoted line that is a question, else the last question sentence. Undefined when it asked none. */
export function quietQuestion(previous: PreviousTurn | undefined): string | undefined {
  if (!quietKind(previous)) return undefined;
  const text = previous!.told ?? previous!.text;
  const quoted = [...text.matchAll(/[“"]([^”"]*\?)[”"]/g)].map((m) => m[1]!.trim());
  if (quoted.length) return quoted.at(-1);
  const q = text.lastIndexOf('?');
  if (q < 0) return undefined;
  const start = Math.max(text.lastIndexOf('. ', q), text.lastIndexOf(': ', q), text.lastIndexOf('! ', q));
  return text.slice(start < 0 ? 0 : start + 2, q + 1).trim();
}

/**
 * Round twenty-two: what kind of quiet moment the turn before was. The reflection a settled scene offers is one, with or
 * without a question; so is "Talk with <companion> for a while" when the talk ends on a question the companion asked (a
 * talk that asks nothing stays an ordinary turn, and so does one whose question is not a quoted or sentence-final "?").
 */
function quietKind(previous: PreviousTurn | undefined): 'reflect' | 'talk' | undefined {
  if (!previous) return undefined;
  if (previous.actions.some((a) => /:reflect$/.test(a))) return 'reflect';
  if (!previous.actions.some((a) => /:talk-company$/.test(a))) return undefined;
  const text = previous.told ?? previous.text;
  return /\?[”"]?\s*$/.test(text.trim()) ? 'talk' : undefined;
}

/**
 * A line that asks someone their name ("ask the eldest girl her name", "ask Old Bess what his name is"), as the question the
 * person is asked: their own name, put to them. Undefined for any other line, including one that only mentions a name.
 */
export function nameQuestion(text: string): string | undefined {
  const norm = normalize(text);
  if (/^(?:and |so |please )?(?:ask|tell) .+\b(?:(?:her|his|their|its|your) names?|what (?:her|his|their|its|your) names? (?:is|are)|who (?:she|he|they) is|what (?:she|he|they) (?:is|are) called)$/.test(norm) && /^(?:and |so |please )?ask\b/.test(norm)
    && !/\b(?:i|we) (?:like|love|know|hate)\b/.test(norm)) return 'What is your name?';
  // The bare forms, put straight to the one spoken to ("what is your name?", "Briony, who are you?"): the whole line is the question.
  return nameClause(text) ? 'What is your name?' : undefined;
}

/**
 * What a line says besides the name question it opens with ("Ferris, what's your name? and what's the slate for?" -> "and
 * what's the slate for?"), or '' when the name question is the whole line. Undefined when the line opens with no name question.
 */
export function nameQuestionTail(text: string): string | undefined {
  return nameClause(text)?.tail;
}

/** A word that cannot be part of a name called out at the end of a question ("what is your name, carter?" but never "who are you, to judge me?"). */
const NOT_A_CALL = /\b(?:to|and|or|but|so|if|that|when|because|for|i|me|we|us|you|my|your|then|now|again|here|there|why|what|who|how|is|are|do|did|am|can|will)\b/i;

/** Words that open a second question or ask after a name question ("and about the stones", ", then how..."). */
const NAME_TAIL_START = /(?:what|who|whom|whose|why|where|when|how|which|whether|if|do|does|did|is|are|was|were|have|has|can|could|would|will|shall|should|may|might|about|for|tell|show|ask|then|also|please|i|we|ill|id)\b/i;

/** Whether a trailing comma phrase only identifies the person asked ("the one pulling her hood up", "girl with the slate"). */
function isTrailingAppositive(phrase: string): boolean {
  const norm = normalize(phrase);
  const det = /^(?:the|a|an|that|this)\s+/.exec(norm);
  const words = (det ? norm.slice(det[0].length) : norm).split(' ').filter(Boolean);
  if (!words.length || words.length > 10 || (!det && NOT_A_CALL.test(words[0]!))) return false;
  const mod = words.findIndex((w) => /^(?:with|in|on|at|by|near|beside|behind|from|of|who|holding|carrying|wearing|pulling|standing|sitting|waiting)$/.test(w));
  const head = mod >= 0 ? words.slice(0, mod) : words.slice(0, 3);
  const at = head.findIndex((w) => KIND_WORDS.has(w.replace(/(?:es|s)$/, '')) || ORDER_HEADS.has(w) || isPersonWord(w));
  return at >= 0 && head.slice(0, at).every((w) => !NOT_A_CALL.test(w));
}

/** The name question a line opens with, past a leading vocative and before a trailing one or appositive, and whatever follows it. */
function nameClause(text: string): { tail: string } | undefined {
  const called = /^([^,:]{1,40})[,:]\s*(.+)$/.exec(text.trim());
  const line = called && called[1]!.trim().split(/\s+/).length <= 3 && !/\b(?:what|who|how|why|where|names?)\b/i.test(called[1]!) ? called[2]! : text.trim();
  // The first sentence, or the first clause before an "and" / ", then" / ", also" that starts another question or ask.
  const cutRe = new RegExp(`[?.!](?=\\s|$)|(?:\\s*,\\s*|\\s+)and\\s+(?=${NAME_TAIL_START.source})|\\s*,\\s*(?:then|also)\\s+(?=${NAME_TAIL_START.source})`, 'gi');
  const cut = [...line.matchAll(cutRe)].find((m) => /^[?.!]/.test(m[0]) || /\b(?:names?|who|call(?:ed)?)\b/i.test(line.slice(0, m.index)));
  const punct = cut ? /^[?.!]/.test(cut[0]) : false;
  const first = cut ? line.slice(0, cut.index! + (punct ? 1 : 0)) : line;
  const tail = cut ? line.slice(cut.index! + (punct ? 1 : 0)).replace(/^[\s,]+/, '').trim() : '';
  let head = first.replace(/[?.!\s]+$/, '');
  const trailing = /^(.*\S)\s*,\s*([^,]{1,60})$/.exec(head);
  if (trailing && ((trailing[2]!.trim().split(/\s+/).length <= 3 && !NOT_A_CALL.test(trailing[2]!)) || isTrailingAppositive(trailing[2]!))) head = trailing[1]!;
  return BARE_NAME_QUESTION.test(normalize(head)) || ABOUT_A_NAME.test(normalize(head)) ? { tail } : undefined;
}
/** A name asked about the person by a pronoun ("what is his name", "ask Mara what her name is", "ask the guard his name"), read on a normalized clause; it is put to them as the bare question is. */
const ABOUT_A_NAME = /^(?:(?:and|so|please|hey|hi|well) )*(?:ask [a-z' -]{1,40}? )?(?:what (?:is|are) (?:her|his|their|its) (?:first )?names?|whats (?:her|his|their|its) (?:first )?names?|what (?:her|his|their|its) (?:first )?names? (?:is|are)|(?:her|his|their|its) (?:first )?names?|who (?:she|he|they) (?:is|are)|what (?:she|he|they) (?:is|are) called)(?: please)?$/;
/** The forms of a name question with nobody named in them, read on a normalized line. */
const BARE_NAME_QUESTION = /^(?:(?:and|so|please|hi|hello|hey|excuse me|sorry|um|well) )*(?:what is your name|what is your first name|what your name|whats your name|what are you called|what do (?:they|people|folk) call you|what should i call you|who are you|may i ask your name|can i ask your name|could i ask your name|tell me your name|what are your (?:first )?names|what are you all called|what are you folk called|what do you call yourselves|tell me your names|who are you all|do you have a name)(?: please)?$/;

/** Told or answered to someone: "tell Wren: ...", "answer Liss, ...". */
const TELLS_SOMEONE = /^(?:tell|answer|reply|say|respond|whisper)\b/;

/** A question about the game itself, never an answer to a person: it is the parser's to read ("what am I carrying", "help"). */
const ABOUT_THE_GAME = /^(?:so |and |hm+ |well )?(?:help|hint|hints|options|what (?:can|do|should) i do|what now|what next|what am i (?:carrying|holding)|what do i (?:have|carry|hold)|do i have|where am i|who am i)\b/;

/** Words that open a statement, never a command, though one may be followed by "the" or "at" ("Sometimes the quiet one", "Everyone at the back"). */
const STATEMENT_OPENERS = new Set([
  'i', 'we', 'you', 'he', 'she', 'it', 'they', 'everyone', 'everybody', 'nobody', 'someone', 'somebody', 'anyone', 'anybody', 'most', 'many', 'some', 'all', 'each', 'both', 'neither', 'either', 'one', 'none', 'few', 'several',
  'sometimes', 'always', 'never', 'often', 'maybe', 'perhaps', 'still', 'just', 'only', 'also', 'even', 'once', 'now', 'then', 'here', 'there', 'today', 'once', 'because', 'if', 'when', 'while', 'so', 'but', 'and', 'or', 'not', 'no', 'yes', 'yeah',
  'the', 'a', 'an', 'my', 'our', 'his', 'her', 'their', 'its', 'in', 'on', 'at', 'for', 'with', 'from', 'to', 'by', 'of', 'as', 'like', 'after', 'before', 'that', 'this', 'these', 'those', 'whoever', 'whatever', 'what', 'who', 'why', 'how',
]);
/** A line that opens like an order to Aren's own hands: a plain verb, then what it is done to or where ("poke the compost", "wave at them"). */
const ORDER_SHAPE = /^[a-z]+ (?:the|a|an|my|your|some|this|that|those|these|it|them|up|down|out|off|over|with|at|on|in|into|through|along|across|around|to)\b/;

/** Whether a line opens like a command rather than a statement: not a word a statement opens with, not a person's name, not an adverb (-ly) or a plural (-s), and shaped like a verb and its object. */
function ordersLike(plan: ChapterPlan, norm: string): boolean {
  const first = norm.split(' ')[0] ?? '';
  if (!ORDER_SHAPE.test(norm) || STATEMENT_OPENERS.has(first)) return false;
  if (/ly$/.test(first) || (/s$/.test(first) && !/ss$/.test(first))) return false;
  return !plan.characters.some((d) => namesOf(d).some((n) => n.split(' ')[0] === first));
}

/**
 * Whether a line typed right after a quiet moment reads as an answer to it. Whatever word it opens with, it is the
 * companion's to hear, unless it opens with a verb of its own (a game verb, a short "back to the ford", or the shape of
 * an order such as "poke the compost with a stick"): then it is an action, and the parser reads it. A line told to
 * someone ("tell Wren: you ask them first") is read without its address.
 */
function readsAsAnswer(plan: ChapterPlan, text: string): boolean {
  const norm = normalize(text);
  if (!norm || ABOUT_THE_GAME.test(norm)) return false;
  const bare = withoutAddress(text);
  const own = (n: string) => opensWithVerb(n) || ordersLike(plan, n);
  if (TELLS_SOMEONE.test(norm)) return !own(bare);
  return !own(norm) && !own(bare);
}

/** The last sentence of a typed line, as written: the one that turns to whoever is named at its end. */
function lastSentence(text: string): string {
  return text.trim().split(/(?<=[.!?…])\s+/).filter(Boolean).at(-1) ?? '';
}

/**
 * Whether the last sentence turns to `d` by name: a vocative ("Liss, would you…", "… what do you think, Liss?"), or a
 * question that opens with the name. A sentence that only mentions them ("I think Liss was right") does not turn to them.
 * Read on the written sentence, since a comma is gone by normalization.
 */
function lastTurnsTo(text: string, d: CharacterDef): boolean {
  return sentenceTurnsTo(lastSentence(text), d);
}

/** Whether any sentence of a line turns to `d` by name, as the last one does (see `lastTurnsTo`): "Fear makes people quiet, Wren. Were you?" */
function anySentenceTurnsTo(text: string, d: CharacterDef): boolean {
  return text.trim().split(/(?<=[.!?…])\s+/).filter(Boolean).some((s) => sentenceTurnsTo(s, d));
}

function sentenceTurnsTo(sentence: string, d: CharacterDef): boolean {
  const line = sentence.toLowerCase().replace(/[‘’]/g, "'");
  if (!line) return false;
  const letter = /[\p{L}'’-]/u;
  for (const n of namesOf(d)) {
    const re = new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gu');
    for (const m of line.matchAll(re)) {
      const at = m.index!;
      const before = line[at - 1];
      const after = line[at + n.length];
      if ((before && letter.test(before)) || (after && letter.test(after))) continue;
      const commaAfter = /^\s*,/.test(line.slice(at + n.length));
      const commaBefore = /,\s*$/.test(line.slice(0, at));
      // "Liss, would you…" or "…, Liss, would you…": a vocative with a comma after the name.
      if (commaAfter && (at === 0 || commaBefore)) return true;
      // "… what do you think, Liss?": a comma before the name, and only the question's mark after it.
      if (commaBefore && /^[\s?!.,…]*$/.test(line.slice(at + n.length))) return true;
      // "Liss would you have said it?": a question that opens with the name.
      if (at === 0 && /\?/.test(line)) return true;
      break;
    }
  }
  return false;
}

/**
 * Who a line answers, when it names nobody: the companion who has just asked a question in a quiet moment ("Take a quiet
 * moment before going on" ends in a question from the companion who is with Aren). The line has to read as an answer.
 * A line that tells or answers a companion by name is theirs to hear, and a line whose last sentence turns to another
 * companion by name ("... Liss, would you have said it?") is answered by that companion, not the asker.
 */
export function quietAnswerTo(plan: ChapterPlan, state: CampaignState, text: string, previous: PreviousTurn | undefined): CharacterDef | undefined {
  const kind = quietKind(previous);
  if (!kind || !previous) return undefined;
  // Who walks with Aren here: on the road both companions, in chapter two Wren once Wren has joined (never Liss).
  const asked = ['liss', 'wren', 'waykeeper'].filter((id) => companionOnTheRoad(plan, state, id));
  // Told to a companion by name ("tell Wren: ...", "answer Wren: ..."): theirs to hear, whatever its wording.
  const toldTo = addressedPerson(plan, state, text);
  if (toldTo && asked.includes(toldTo.id) && TELLS_SOMEONE.test(normalize(text))) return toldTo;
  // The answer may turn from the asker to another present companion in its last sentence ("... Liss, would you have
  // said it?", "What do you think, Liss?"): that companion hears it, and it is still the quiet moment's answer.
  for (const d of plan.characters) {
    if (!asked.includes(d.id) || !withAren(plan, state, d)) continue;
    if (anySentenceTurnsTo(text, d)) return d;
  }
  // A last sentence that turns by name to somebody else who is here ("... I'm sorry, Pim.") is said to them, not to the asker.
  if (plan.characters.some((d) => !asked.includes(d.id) && withAren(plan, state, d) && lastTurnsTo(text, d))) return undefined;
  if (!readsAsAnswer(plan, text)) return undefined;
  // The question is the last quotation; whoever is named closest before it is the one asking ("Liss looks at Wren ...
  // Wren takes a breath. “...”"). A telling with no quotation is read to its end. Only a proper name counts: "keeper" or
  // "people" in the telling is not the companion who asked.
  const cut = lastQuoteStart(previous.text);
  const said = withBreaks(cut > 0 ? previous.text.slice(0, cut) : previous.text);
  // A name that is only looked at, spoken to or stood beside ("her gaze drifting from Wren", "says to Wren") is not the one
  // who speaks; the asker is the nearest name that is not the object of a preposition, and only when every name is one is
  // the nearest of them taken.
  const candidates = plan.characters.filter((d) => asked.includes(d.id));
  const subject = candidates.map((d) => ({ d, at: lastCalled(said, d, true, candidates) })).filter((x) => x.at >= 0).sort((x, y) => y.at - x.at);
  const named = subject.length ? subject : candidates.map((d) => ({ d, at: lastCalled(said, d) })).filter((x) => x.at >= 0).sort((x, y) => y.at - x.at);
  if (named[0] || kind !== 'talk') return named[0]?.d;
  // Round twenty-two: a talk whose telling names nobody who asked is asked by the one who spoke it, or else by the one the
  // talk was with: never assumed to be Liss.
  const spoke = previous.speaker ? candidates.find((d) => [d.id, d.name.toLowerCase(), d.name.toLowerCase().replace(/^the\s+/, '')].includes(previous.speaker!.trim().toLowerCase())) : undefined;
  if (spoke) return spoke;
  const talk = previous.actions.map((a) => plan.affordances.find((x) => x.id === a && /:talk-company$/.test(x.id))).find(Boolean);
  return candidates.find((d) => d.id === talk?.target);
}

/** The quiet moment is Aren's alone: a line that answers it, with nobody who asked. */
export function soloQuietAnswer(plan: ChapterPlan, state: CampaignState, text: string, previous: PreviousTurn | undefined): boolean {
  if (!quietKind(previous)) return false;
  return readsAsAnswer(plan, text) && !quietAnswerTo(plan, state, text, previous);
}

/** Whether a line typed after a quiet moment opens with a verb of its own ("go on", "back to the ford", "Wren, haul the chain"): an action, not an answer. */
export const opensWithOwnVerb = (plan: ChapterPlan, text: string): boolean => [normalize(text), withoutAddress(text)].some((n) => opensWithVerb(n) || ordersLike(plan, n));

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A shout or a call to someone: "shout to the crowd that ...", "call out to the waiting families", "yell for Liss". */
const CALLS = /^(?:(?:and|so|please|then) )?(?:(?:i|we) )?(?:shout|shouts|shouting|call|calls|calling|yell|yells|yelling|cry|cries|crying|holler|hollers|hollering|bellow|bellows|bellowing|announce|announces|announcing)(?: out)?(?: (?:to|at|for))?\s+(.+)$/;

/**
 * Who in the company a line is called to when it names them to turn to them: a vocative ("Liss, do you think the bridge
 * will hold?", "... will it hold, Liss?", "Marda: is that why ...") or a shout or call to someone here ("shout to the
 * crowd that a boy is stuck"). Only somebody with Aren counts. A line that only mentions someone ("I think Liss was
 * right") turns to nobody. Used where a line fits no action, never to take a line from an action the parser is sure of.
 */
export function vocativeTo(plan: ChapterPlan, state: CampaignState, text: string): CharacterDef | undefined {
  const here = plan.characters.filter((d) => withAren(plan, state, d));
  if (here.length === 0) return undefined;
  const call = CALLS.exec(normalize(text));
  if (call) {
    const rest = call[1]!;
    const cut = NP_END.exec(` ${rest} `);
    const np = (cut ? ` ${rest} `.slice(0, cut.index) : rest).trim();
    const hits = here.map((d) => ({ d, hit: np ? firstNamed(withoutOthersNames(plan, d.id, np), d) : undefined })).filter((x) => x.hit).sort((x, y) => x.hit!.at - y.hit!.at || y.hit!.len - x.hit!.len);
    return hits[0]?.d;
  }
  for (const d of here) {
    // A title inside somebody else's full name is no call: "Clerk Odile Renn, ..." does not turn to Clerk Alwin Gant.
    const own = othersFullNamesOut(plan, d.id, text);
    const sentences = own.trim().split(/(?<=[.!?…])\s+/).filter(Boolean).map((x) => x.toLowerCase().replace(/[‘’]/g, "'").replace(/'/g, ''));
    for (const n of namesOf(d)) {
      const opens = new RegExp(`^(?:(?:hey|oh|so|and|please) )?${escapeRe(n)}\\s*[,:!\u2014\u2013-]\\s*\\S`);
      if (sentences.some((x) => opens.test(x))) return d;
    }
    if (lastTurnsTo(own, d)) return d;
  }
  return undefined;
}

/** The line with every other person's full name (two words or more, "the" aside) blanked out, its punctuation kept. */
function othersFullNamesOut(plan: ChapterPlan, id: string, text: string): string {
  let out = text;
  for (const c of plan.characters) {
    if (c.id === id) continue;
    const full = c.name.replace(/^the\s+/i, '').trim();
    if (full.split(/\s+/).length < 2) continue;
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(full)}(?![\\p{L}\\p{N}])`, 'giu'), ' ');
  }
  return out;
}

/** A quoted line that offers or asks something even without a question mark: "or the part where I counted every gate". */
const OFFER = /\b(?:you want|would you like|do you want|want me to|shall i|i can|i could|i'll|i will|let me|if you like|if you want|you could|care to|your choice|which one)\b/i;
/** A line that asks something of the one who spoke last, or says "tell me": it has no verb of its own to act on. */
const ASKS_ME = /^(?:(?:so|and|but|well|please) )?(?:(?:tell|show|explain|say|read) (?:me|us)\b|(?:what|which|who|whom|whose|why|how|where|when)\b)/;

/** Whether a line's own words take up a question's: a content word of four letters or more that both share. */
function sharesWord(line: string, question: string): boolean {
  const words = (t: string) => new Set(normalize(t).split(' ').filter((w) => w.length >= 4 && !STOP_PROMISE.has(w) && !FUNCTION_WORDS.has(w)));
  const q = words(question);
  return [...words(line)].some((w) => q.has(w));
}

/**
 * Who a bare line is for when the last thing said to Aren was a question or an offer from somebody here: the speaker of
 * the turn's last entry, else the one named closest before its last quotation. The line has no verb of its own, or asks
 * ("what debt? what will I have to carry?", "the part about the gates, tell me"). Gives the question or offer to answer.
 */
export function followUpTo(plan: ChapterPlan, state: CampaignState, text: string, previous: PreviousTurn | undefined): { person: CharacterDef; question: string } | undefined {
  if (!previous) return undefined;
  const norm = normalize(text);
  if (!norm || ABOUT_THE_GAME.test(norm)) return undefined;
  if ((opensWithVerb(norm) || ordersLike(plan, norm)) && !ASKS_ME.test(norm)) return undefined;
  const told = previous.told ?? previous.text;
  const open = lastQuoteStart(told);
  if (open < 0) return undefined;
  const close = Math.max(told.lastIndexOf('”'), told.lastIndexOf('"'));
  if (close <= open) return undefined;
  // The quotation closes the telling, or nearly ("... ?” Wren says."), or the line picks up the question's own words
  // however much telling follows it ("the rest of it, tell me" after a long account ending in that offer).
  if (told.length - close > 60 && !sharesWord(norm, told.slice(open + 1, close))) return undefined;
  const quote = told.slice(open + 1, close).trim();
  if (!/\?$/.test(quote) && !OFFER.test(quote)) return undefined;
  const here = plan.characters.filter((d) => withAren(plan, state, d));
  const spoke = previous.speaker ? here.find((d) => d.name === previous.speaker) : undefined;
  const before = normalize(told.slice(0, open));
  const named = here.map((d) => ({ d, at: lastCalledAny(before, d) })).filter((x) => x.at >= 0).sort((x, y) => y.at - x.at)[0]?.d;
  const person = spoke ?? named;
  return person ? { person, question: quote } : undefined;
}

/** Where in `said` (normalized) a person is last named by anything they answer to, or -1. */
function lastCalledAny(said: string, d: CharacterDef): number {
  let at = -1;
  for (const n of namesOf(d)) {
    for (const m of said.matchAll(new RegExp(`(?:^| )${escapeRe(n)}(?= |$)`, 'g'))) at = Math.max(at, m.index!);
  }
  return at;
}

const KEEPING = /\b(?:keep|keeps|keeping|guard|protect|tend|mind|carry|look after|watch over|hold on to|(?:not|never) (?:to )?(?:lose|drop|sell|leave|abandon|put out|blow out|snuff|douse|give away|throw away))\b/;
/** A promise to stay: to stay close, to keep close, or not to wander, stray or go off. */
const STAYING = /\b(?:stay(?:ing)?\s+(?:close|near|with|beside|by|put|here)|keep\s+close|(?:not|never)\s+(?:to\s+)?(?:wander|stray|drift|run\s+off|go\s+off|leave|slip\s+away))\b/;
/**
 * The closed list of deeds that undo a staying promise: wandering, straying, going off, or going on ahead alone
 * ("run ahead alone", "walk ahead without them", "go on my own"). "Ahead with" someone is walking together, and "go ahead and
 * ask" is no going at all: neither is straying.
 */
const STRAYING = /\b(?:wander(?:s|ed|ing)?|stray(?:s|ed|ing)?|drift(?:s|ed|ing)?|(?:(?:go|goes|going|went|run|runs|ran|running|slip|slips|slipped|slipping|sneak|sneaks|sneaked|sneaking)\s+(?:off|away|out))|(?:leave(?:s|d|ing)?\s+(?:them|him|her|everyone|everybody|anyone|anybody|the\s+others|the\s+rest|us)\s+behind)|(?:(?:walk|walks|walked|walking|go|goes|going|went|run|runs|ran|running|move|moves|moved|moving|head|heads|headed|heading|hurry|hurries|hurried|hurrying|slip|slips|slipped|slipping|sneak|sneaks|sneaked|sneaking|step|steps|stepped|stride|strides|strode|creep|creeps|crept)\s+(?:\w+\s+){0,3}?(?:ahead\b(?!\s+(?:with|and)\b)|alone\b|by\s+myself\b|on\s+my\s+own\b|without\s+(?:them|him|her|anyone|everyone|the\s+others)\b)))\b/g;
/** The closed list of deeds that undo keeping a thing: the verb comes before the thing it is done to. */
const UNDOING = /\b(?:blow(?:s|ing)? out|snuff(?:s|ed|ing)?(?: out)?|douse(?:s|d)?|put(?:s|ting)? out|extinguish(?:es|ed)?|drop(?:s|ping)?|throw(?:s|ing)? away|sell(?:s|ing)?|give(?:s|ing)? away|leave(?:s|ing)?)\b/g;

/** A promise to share a thing, or to bring or give it: using the thing up alone breaks it. */
const SHARING = /\b(?:share|split|halve|save|bring|give)\b/;
/** A deed that uses a thing up alone: a consuming verb with "all", "whole", "myself" or "alone", or "myself" with the verb after it. */
const USES_UP_ALONE = /\b(?:eat|eats|ate|finish|devour|gobble|scoff|drink|drain|polish off|keep|hoard)\b(?:\s+\w+){0,4}?\s+(?:all|whole|every|myself|alone|(?:for|to) myself)\b|\b(?:myself|alone|by myself)\b.*\b(?:eat|finish|devour|drink)\b/;
/** Aren says the thing is shared: "with Wren", "together". "Without" does not count as "with". */
const NOT_ALONE = /\b(?:with|together|between|share|shared|sharing|split)\b/;

/** What an item is called in a line: its head noun and its aliases, normalized ("the gate lantern" is "lantern"). */
function itemWords(name: string, aliases: string[]): string[] {
  const words = normalize(name.replace(/^(?:the|a|an|some)\s+/i, '')).split(' ').filter(Boolean);
  const of = words.indexOf('of');
  const head = of > 0 ? words[of - 1] : words.at(-1);
  return [...new Set([head, ...aliases.map(normalize)].filter((w): w is string => Boolean(w) && w!.length >= 3))];
}

/** A promise to say nothing: "I will not tell X ...", "I won't breathe a word", "I will keep it from X". Read on normalized text. */
const SILENCE = /\b(?:(?:not|never|wont|cant)\s+(?:to\s+)?(?:tell|say|speak|mention|whisper|breathe\s+a\s+word|let\s+\w+\s+know)|keep\s+(?:it|this|that|your\s+secret|the\s+secret|\w+)\s+(?:secret|quiet|hidden)\s+from)\b/;
/** A line that opens as a question, though it has no question mark. */
const OPENS_ASKING = /^(?:(?:and|so|well|but|please) )?(?:what|where|when|why|who|whom|whose|which|how|is|are|was|were|do|does|did|can|could|will|would|shall|should|have|has|had)\b/;
/** Words that deny what a line says: a line that denies telling tells nothing. */
const NOT_SAID = /\b(?:not|never|no|wont|cant|dont|didnt|couldnt|wouldnt|shouldnt|nothing|nobody|without)\b/;
/** Aren says they are telling the one they speak to, or has: "I told you", "I will tell you", "let you know". */
const TELLS_YOU = /\b(?:i|ill|ive)\s+(?:\w+\s+)?(?:tell|told|telling)\s+you\b|\blet\s+you\s+know\b/;

/**
 * A promise of silence (a held `said-` promise "I will not tell X ...") that this line breaks by telling X: the line is said
 * to X, who is named in the promise and is not the one it was made to, and it is a statement (no question, no denial, no
 * opening question word) of at least four words besides the names, that names the one the promise was made to or says Aren
 * tells X. It could wrongly mark a promise broken by a plain remark to X that merely names the promisee ("Merrick, Tomas
 * is by the barn"), where nothing secret was told; and it misses a telling that names nobody ("it was her"). Only the
 * person named in the promise counts: "I will not tell anyone" is left alone.
 */
function tellingBreaks(plan: ChapterPlan, state: CampaignState, text: string, addressee?: string): { id: string; status: 'broken' } | undefined {
  if (!addressee) return undefined;
  const said = normalize(text);
  if (OPENS_ASKING.test(said) || NOT_SAID.test(said) || ASKS.test(said)) return undefined;
  const people = plan.characters.filter((d) => d.id !== state.control && d.id !== 'boy');
  const to = people.find((d) => d.id === addressee);
  if (!to) return undefined;
  // The words of the line besides the names it uses.
  const rest = people.reduce((t, d) => namesOf(d).reduce((u, n) => u.replace(new RegExp(`(?:^| )${escapeRe(n)}(?= |$)`, 'g'), ' '), t), said).split(' ').filter(Boolean);
  if (rest.length < 4) return undefined;
  const held = state.promises.filter((p) => p.id.startsWith('said-') && p.status === 'made' && p.by === 'boy' && p.to !== addressee);
  for (const p of held.reverse()) {
    const gist = normalize(/"(.*)"/s.exec(p.summary)?.[1] ?? '');
    if (!SILENCE.test(gist) || !namesPerson(gist, to)) continue;
    const promisee = people.find((d) => d.id === p.to);
    if (promisee && (namesPerson(said, promisee) || TELLS_YOU.test(said))) return { id: p.id, status: 'broken' };
  }
  return undefined;
}

/**
 * A held promise a deed in the line breaks: the promise (typed by Aren, still "made") says to keep a plan item ("I will
 * keep the lantern lit"), and the line names the same item right after a verb of undoing it (blow out, snuff, douse, put
 * out, extinguish, drop, throw away, sell, give away, leave behind), not denied and not asked. A promise to stay close
 * is broken by wandering, straying or going off instead. Narrow on purpose: it cannot tell a promise that has run out
 * ("until dawn"), so a late deed still counts.
 */
export function deedBreaks(plan: ChapterPlan, state: CampaignState, text: string, addressee?: string): { id: string; status: 'broken' } | undefined {
  if (state.control !== 'boy') return undefined;
  const said = normalize(text);
  if (/\?/.test(text) || ASKS.test(said) || /\b(?:should|shall|may|might|can|could|would)\s+(?:i|we)\b/.test(said)) return undefined;
  const told = tellingBreaks(plan, state, text, addressee);
  if (told) return told;
  // A promise to stay close is broken by the line's own deed of going off: "I wander off by myself". A denial or a
  // question ("I won't wander off", "should I wander off?") has already been turned away above.
  const staying = state.promises.filter((p) => p.id.startsWith('said-') && p.status === 'made' && STAYING.test(normalize(p.summary)));
  if (staying.length > 0) {
    for (const m of said.matchAll(STRAYING)) {
      if (DENY.test(said.slice(Math.max(0, m.index! - 12), m.index!))) continue;
      return { id: staying.at(-1)!.id, status: 'broken' };
    }
  }
  // A promise to share a thing is broken by using it up alone: "eat all the stew myself", "keep the bread for myself".
  const sharing = state.promises.filter((p) => p.id.startsWith('said-') && p.status === 'made' && SHARING.test(normalize(p.summary)));
  const alone = sharing.length > 0 ? USES_UP_ALONE.exec(said) : null;
  // A denial just before the deed ("I won't eat all the stew myself") breaks nothing.
  if (alone && !DENY.test(said.slice(Math.max(0, alone.index - 12), alone.index + 1)) && !NOT_ALONE.test(said.replace(/\bwithout\b/g, ''))) {
    for (const p of sharing.reverse()) {
      const pledged = normalize(p.summary);
      for (const i of [...plan.items, ...plan.features]) {
        for (const w of itemWords(i.name, i.aliases)) {
          const source = `(?:^| )${escapeRe(w)}(?:s|es)?(?= |$)`;
          if (new RegExp(source).test(pledged) && new RegExp(source).test(said)) return { id: p.id, status: 'broken' };
        }
      }
    }
  }
  const held = state.promises.filter((p) => p.id.startsWith('said-') && p.status === 'made' && KEEPING.test(normalize(p.summary)));
  if (held.length === 0) return undefined;
  const undone: { at: number; end: number; leave: boolean }[] = [];
  for (const m of said.matchAll(UNDOING)) {
    const before = said.slice(Math.max(0, m.index! - 24), m.index!);
    if (DENY.test(before + ' ') && new RegExp(`${DENY.source}\\s*(?:to\\s+)?$`).test(before)) continue;
    const leave = /^leave/.test(m[0]);
    // "leave the lantern behind" undoes it; "leave" alone does not.
    if (leave && !/\bbehind\b/.test(said.slice(m.index!))) continue;
    undone.push({ at: m.index!, end: m.index! + m[0].length, leave });
  }
  if (undone.length === 0) return undefined;
  for (const p of held.reverse()) {
    const kept = normalize(p.summary);
    for (const i of [...plan.items, ...plan.features]) {
      for (const w of itemWords(i.name, i.aliases)) {
        const source = `(?:^| )${escapeRe(w)}(?:s|es)?(?= |$)`;
        if (!new RegExp(source).test(kept)) continue;
        for (const m of said.matchAll(new RegExp(source, 'g'))) if (undone.some((u) => u.end <= m.index!)) return { id: p.id, status: 'broken' };
      }
    }
  }
  return undefined;
}

/** Things that are eaten or drunk: an item that names one is used up when Aren takes it all alone. */
const EATEN = /\b(?:stew|soup|broth|porridge|bread|loaf|bun|pie|cake|cheese|apple|pear|plum|fruit|berries|meat|sausage|supper|dinner|meal|food|rations?|biscuits?|oats|honey|milk|ale|beer|wine|water|tea|cider|drink)\b/i;
/** A verb of eating or drinking, with the totality or "myself" that says the whole thing goes. */
const EATS_ALL = /\b(?:eat|eats|ate|finish|devour|gobble|scoff|drink|drain|polish off|wolf down)\b(?:\s+\w+){0,4}?\s+(?:all|whole|entire|every|rest|myself|alone|(?:for|to) myself)\b|\b(?:myself|alone|by myself)\b.*\b(?:eat|finish|devour|drink)\b/;

/**
 * The thing Aren carries that this line eats or drinks up alone ("eat all the stew myself without telling Wren"): a carried
 * item the line names, that is food or drink, with a verb of eating and a cue that the whole goes ("all", "whole", "myself",
 * "alone"), not shared ("with", "together", "share"), denied or asked. "Eat a bite of the stew" is not it. It could wrongly
 * use up a thing that is only part eaten ("eat all of the top layer"), where the crock would then be gone too early.
 */
export function usesUpAlone(plan: ChapterPlan, state: CampaignState, text: string): ChapterPlan['items'][number] | undefined {
  const said = normalize(text);
  if (/\?/.test(text) || ASKS.test(said) || /\b(?:should|shall|may|might|can|could|would)\s+(?:i|we)\b/.test(said)) return undefined;
  const m = EATS_ALL.exec(said);
  if (!m || DENY.test(said.slice(Math.max(0, m.index - 12), m.index + 1)) || NOT_ALONE.test(said.replace(/\bwithout\b/g, ''))) return undefined;
  const carried = new Set(state.inventory[state.control] ?? []);
  return plan.items.find((i) => carried.has(i.id) && EATEN.test(`${i.name} ${i.aliases.join(' ')} ${i.description}`) && itemWords(i.name, i.aliases).some((w) => new RegExp(`(?:^| )${escapeRe(w)}(?:s|es)?(?= |$)`).test(said)));
}

const SOLO_ANSWERS = [
  'You say it aloud, only to yourself, and the moment holds it. You turn it over and walk on.',
  'You try the words once, quietly. Then you take them with you and go on.',
  'You let your answer rest there, and the moment settles around it.',
];

/** What Aren's own answer to a quiet moment with nobody to hear it is met with: a plain line that names nothing and does not read the answer back. Nothing changes. */
export function soloAnswerAck(text: string): string {
  let h = 0;
  for (const ch of normalize(text)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SOLO_ANSWERS[h % SOLO_ANSWERS.length]!;
}

/**
 * Aren's own things, answered from the state: "what am I carrying", "do I have the lamp". Only what the rules know:
 * an item the plan names, held or not, or the whole list. Anything else (a thing only the narrator mentioned) is left
 * alone, so no stock is invented.
 */
export function ownThingsAnswer(plan: ChapterPlan, state: CampaignState, text: string): string | undefined {
  const said = normalize(text);
  // A real question about Aren's own things, in the first person: "do I have the lamp", "what am I carrying".
  const asksSpecific = /\b(?:do|did|can|could|have|am|should) i\b|\bhow (?:much|many)\b.*\b(?:do|have) i\b/.test(said) && /^(?:so |and |hm+ |well |um+ )?(?:what|which|how|do|did|can|could|have|am|is|are|should)\b/.test(said);
  const asksList = /^(?:so |and |hm+ |well )?(?:what (?:am i (?:carrying|holding)|do i (?:have|carry|hold)|have i got)|what'?s in my (?:pack|bag|pockets?)|do i have anything|am i carrying anything)\b/.test(said);
  if (!asksSpecific && !asksList) return undefined;
  // "Do I click my heels" names a thing without asking whether Aren has it.
  if (asksSpecific && !asksList && !/\b(?:have|got|carry|carrying|holding|hold|left|own|with me|on me|in my (?:pack|bag|pockets?))\b/.test(said)) return undefined;
  const held = new Set(state.inventory[state.control] ?? []);
  const word = (t: string) => new RegExp(`(?:^| )${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:s|es)?(?= |$)`);
  // An item is meant by its head noun ("purse" for "a small purse of coppers", "scales" for "the kneeling figure's scales"), a whole word.
  const head = (name: string) => {
    const words = normalize(name.replace(/^(?:the|a|an|some)\s+/i, '')).split(' ').filter(Boolean);
    const of = words.indexOf('of');
    return of > 0 ? words[of - 1]! : words.at(-1)!;
  };
  const named = plan.items.filter((i) => [head(i.name), ...i.aliases.map(normalize).filter((t) => t.length >= 3)].some((t) => word(t).test(said)));
  const label = (i: { name: string }) => (/^(?:the|a|an|some)\s/i.test(i.name) ? i.name : `the ${i.name}`);
  if (named.length && asksSpecific) {
    return named.map((i) => (held.has(i.id) ? `You have ${label(i)} with you.` : `You are not carrying ${label(i)}.`)).join(' ');
  }
  if (!asksList) return undefined;
  // The plan does not track everything Aren carries (a crock of stew the arrival tells of), so "nothing" is never said.
  const mine = plan.items.filter((i) => held.has(i.id)).map(label);
  if (mine.length === 0) return undefined;
  return `Among your things: ${mine.length === 1 ? mine[0] : `${mine.slice(0, -1).join(', ')} and ${mine.at(-1)}`}.`;
}
