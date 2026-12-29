/**
 * Pronoun canon for the people whose he, she or it the story fixes. One table drives both what the
 * narrator and the chapter writer are told and the check that refuses model text which breaks it.
 *
 * Wren takes no pronoun at all in The Last Lantern, not even "they": the prose names Wren every time.
 * The Brass Waykeeper and Canto Nine are "it", Iri Fen is "they", Liss/Mara/Ilyra/Neris/Hester/Sella/Pell
 * are "she", and Hobb/Tovin/Ambrose/Talan/Kettle are "he". In the frozen Fall of Highcairn, kept for old
 * saves, Wren is "she".
 * Aren's pronouns come from the player's choice (src/game/protagonist.ts) and Corvan is "he"; they are
 * never checked, but a pronoun that may be theirs is never pinned on anyone else.
 */
import type { Sex } from './protagonist';

/** Someone a pronoun may belong to, and the pronouns that may be theirs. */
type Person = { label: string; allowed: RegExp };
type Canon = Person & { name: RegExp; banned: RegExp; say: string };

const ANY = /\b(he|she|him|her|his|hers|himself|herself)\b/i;
const MASCULINE = /\b(he|him|his|himself)\b/i;
const FEMININE = /\b(she|her|hers|herself)\b/i;
const THEY = /\b(they|them|their|theirs|themselves|themself)\b/i;
const NO_PRONOUN = new RegExp(`${ANY.source}|${THEY.source}`, 'i');
const NONE = /(?!)/;

const PRONOUN_CANON: Canon[] = [
  { name: /\bWren\b/, label: 'Wren', banned: NO_PRONOUN, allowed: NONE, say: 'Wren takes no pronoun at all: never "he", "she" or "they" (nor him, her, his, them or their), and never "the boy", "the girl", "the other child", "the kid" or "the figure". To avoid a pronoun, name Wren again at the start of a sentence ("Wren answers quickly", "Wren stays quiet"), or begin with what is said or seen ("The lantern is steady"); never "Wren\'s head" or "Wrenself" after Wren has been named. Restructure the sentence instead of writing "Wren" again and again.' },
  { name: /\b(?:Brass )?Waykeeper\b/i, label: 'the Waykeeper', banned: ANY, allowed: NONE, say: 'The Brass Waykeeper is "it", never "he" or "she".' },
  { name: /\bLiss\b/, label: 'Liss', banned: MASCULINE, allowed: FEMININE, say: 'Liss is "she".' },
  { name: /\bHobb\b/, label: 'Hobb', banned: FEMININE, allowed: MASCULINE, say: 'Hobb is "he".' },
  { name: /\bMara\b/, label: 'Mara', banned: MASCULINE, allowed: FEMININE, say: 'Mara Vell is "she".' },
  { name: /\bTovin\b/, label: 'Tovin', banned: FEMININE, allowed: MASCULINE, say: 'Tovin Rook is "he".' },
  { name: /\bIri(?:\s+Fen)?\b/, label: 'Iri Fen', banned: ANY, allowed: THEY, say: 'Iri Fen is "they", never "he" or "she".' },
  { name: /\bIlyra(?:\s+Venn)?\b/, label: 'Ilyra', banned: MASCULINE, allowed: FEMININE, say: 'Ilyra Venn is "she".' },
  { name: /\bBrother\s+Ambrose\b|\bAmbrose\b(?!\s+[A-Z][a-z]+)/, label: 'Ambrose', banned: FEMININE, allowed: MASCULINE, say: 'Brother Ambrose is "he".' },
  { name: /\bTalan(?:\s+Voss)?\b/, label: 'Talan', banned: FEMININE, allowed: MASCULINE, say: 'Talan Voss is "he".' },
  { name: /\bNeris(?:\s+Cinder)?\b/, label: 'Neris', banned: MASCULINE, allowed: FEMININE, say: 'Neris Cinder is "she".' },
  { name: /\bHester\s+of\s+the\s+Reliquary\b|\bHester\b(?!\s+[A-Z][a-z]+)/, label: 'Hester', banned: MASCULINE, allowed: FEMININE, say: 'Hester of the Reliquary is "she".' },
  { name: /(?<!\b(?:[Tt]he|[Aa]n?|[Tt]his|[Tt]hat|[Mm]y|[Yy]our|[Hh]is|[Hh]er|[Ii]ts|[Tt]heir|[Oo]ur|[Ss]oup|[Tt]ea|[Ii]ron|[Cc]opper|[Tt]in|[Bb]lack|[Ss]mall|[Bb]ig|[Oo]ld|[Bb]oiling|[Hh]ot|[Ss]teaming|[Ee]mpty|[Ff]ull|Ned)\s+)\bKettle\b(?!\s+(?:steam|water|lid|spout|handle|pot)\b)/, label: 'Kettle', banned: FEMININE, allowed: MASCULINE, say: 'Kettle is "he".' },
  { name: /\bSella(?:\s+Thist)?\b/, label: 'Sella', banned: MASCULINE, allowed: FEMININE, say: 'Sella Thist is "she".' },
  { name: /\bCanto(?:\s+Nine)?\b/, label: 'Canto Nine', banned: ANY, allowed: NONE, say: 'Canto Nine is "it", never "he" or "she".' },
  { name: /\bPell(?:\s+Brineback)?\b/, label: 'Pell', banned: MASCULINE, allowed: FEMININE, say: 'Pell Brineback is "she".' },
];
/** In the frozen prologue Wren is a girl ("she", "her"), so only a he is wrong there. */
const WREN_FROZEN: Canon = { name: /\bWren\b/, label: 'Wren', banned: MASCULINE, allowed: FEMININE, say: 'Wren is "she".' };

function canonFor(frozenPrologue: boolean): Canon[] {
  return frozenPrologue ? PRONOUN_CANON.map((c) => (c.label === 'Wren' ? WREN_FROZEN : c)) : PRONOUN_CANON;
}

/** Aren (with the player's pronouns, or either when they are not known) and Corvan, where this sentence names them. */
function setPeople(sentence: string, aren?: Sex): Person[] {
  const out: Person[] = [];
  if (/\bAren\b/.test(sentence)) out.push({ label: 'Aren', allowed: aren === 'boy' ? MASCULINE : aren === 'girl' ? FEMININE : ANY });
  if (/\bCorvan\b/.test(sentence)) out.push({ label: 'Corvan', allowed: MASCULINE });
  return out;
}

/**
 * Unnamed people a pronoun may belong to ("the lower-ward woman", "a man on the sacks", "the child", "the lamplighter").
 * Singular only: a crowd, the others or the guards are "they", so they never excuse a he or she. The words avoid the
 * canon's own names and body words like "hands". "The sergeant" is Hobb's title and only ever "he"; "the mendwright" and
 * "the mapmaker" are Mara's and Tovin's, and only ever "she" and "he": a slip through a title is caught, at the cost of
 * refusing the rare scene with a second one. Other trades are anyone's: a bridge camp is full of carpenters, masons and
 * couriers ("Mara takes the chisel from the carpenter. He thanks her."). Tovin is a courier too, but couriers are common
 * on the roads, so "the courier" stays open.
 */
const UNNAMED: (Person & { words: RegExp })[] = [
  { label: 'a man', allowed: MASCULINE, words: /\b(?:man|boy|lad|father|brother|son|husband|uncle|grandfather|gentleman|watchman|ferryman|boatman|fisherman|guardsman|foreman|carter|craftsman|sergeant|mapmaker|king|lord|monk)\b/i },
  { label: 'a woman', allowed: FEMININE, words: /\b(?:woman|girl|lass|mother|sister|daughter|wife|widow|aunt|grandmother|queen|lady|crone|nun|ferrywoman|boatwoman|watchwoman|fishwife|craftswoman|mendwright)\b/i },
  { label: 'someone', allowed: ANY, words: /\b(?:child|kid|baby|infant|stranger|sentry|guard|soldier|smith|figure|captain|knight|cooper|driver|tinker|warden|envoy|priest|healer|survivor|refugee|elder|merchant|trader|sailor|rider|someone|somebody|cousin|neighbou?r|parent|cook|porter|clerk|scribe|apprentice|villager|innkeeper|shopkeeper|stallholder|lamplighter|lamp-mender|lantern-bearer|lamp-keeper|baker|farmer|doctor|travell?er|pilgrim|beggar|owner|carpenter|mason|builder|labou?rer|engineer|surveyor|courier|weaver|potter|mender)\b/i },
];
/** Words of a name that are not the name itself ("Master Odo Corlass" is "Odo" or "Corlass", never "Master"). */
const NAME_TITLES = /^(?:the|a|an|of|and|old|young|master|mistress|goodwife|goodman|clerk|reeve|warden|captain|elder|dame|sir|lady|lord|brother|sister|mother|father|aunt|uncle|headman|headwoman)$/i;
/**
 * The scene's own people, by name, where a sentence names them ("Wren looks at Rudd and his lamp"). The story never
 * fixes their pronouns here, so any pronoun may be theirs; a canon name (Wren, Liss, ...) is never one of them.
 */
function namedOthers(names: readonly string[], canon: Canon[]): (sentence: string) => Person[] {
  const people = names
    .filter((n) => !canon.some((c) => c.name.test(n)) && !/\bAren\b/.test(n))
    .map((n) => {
      const words = n.replace(/^the\s+/i, '').split(/\s+/).filter((w) => /^[A-Z][\p{L}'’-]{2,}$/u.test(w) && !NAME_TITLES.test(w));
      const forms = [n.replace(/^the\s+/i, ''), ...words].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      return { label: n, allowed: NO_PRONOUN, words: new RegExp(`\\b(?:${forms.join('|')})\\b`) };
    });
  return (sentence) => people.filter((p) => p.words.test(sentence));
}

/** Canon titles attached directly to a named canon person do not introduce a second unnamed person. */
const TITLED_CANON = /\b(?:Brother\s+Ambrose|Sergeant\s+Hobb)\b/g;
function unnamedPeople(sentence: string): Person[] {
  const cleaned = sentence.replace(TITLED_CANON, ' ');
  return UNNAMED.filter((u) => u.words.test(cleaned));
}

/**
 * A description that stands for Wren: "the other child", "the child", "the kid", "the younger one" and the like.
 * The narrator is told to write "Wren" again, so model text that reaches for one of these is read as "Wren", and
 * a pronoun that refers back to it is checked as Wren's — but only while Wren is the one meant there: with anybody
 * else about, "the child" may be that person's ("the lower-ward woman shifts the child on her hip"); with a plural
 * group about, it may be one of them; and a description that stands before Wren is named is somebody else.
 */
const WREN_AS_CHILD = /\bthe (?:other |younger |young )?(?:child|kid)\b|\bthe (?:younger |young )one\b/gi;
/**
 * A bare "the figure" standing for Wren, when Wren is the one just named: the narrator is told to write "Wren", so model
 * text that reaches for "the figure" right after naming Wren is read as Wren, and a pronoun that refers back to it is
 * Wren's. A described figure ("the tall still figure", "a small figure", "the kneeling figure") is somebody else, and so
 * is a figure the text has already introduced.
 */
const WREN_AS_FIGURE = /\bthe figure\b(?!\s+(?:you|Aren|that|which|who|of)\b)/gi;
/** A figure that is described in the same sentence: "the tall still figure", "the kneeling figure". */
const FIGURE_DESCRIBED = /\b(?:an?\s+(?:[a-z-]+\s+){0,2}|the\s+(?:[a-z-]+\s+){1,2})figure\b/i;

/** A plural group a "the child" may be one of ("the children", "the siblings"): then the description is not Wren's. */
const SOME_CHILDREN = /\b(?:children|siblings|kids|twins|boys|girls|family|families|others)\b/i;

/**
 * The sentence with a description that stands for Wren replaced by "Wren", so that a pronoun after it is checked as
 * Wren's. "The child" and the like are tried first; a bare "the figure" only when Wren is the one just named, the
 * sentence describes no figure, and no figure was introduced earlier in the text (that one is somebody else's).
 */
function asWren(sentence: string, before: string, scene: (s: string) => Person[], figureSeen = false): string {
  const child = sentence.search(WREN_AS_CHILD) >= 0;
  const figure = !child && sentence.search(WREN_AS_FIGURE) >= 0 && !figureSeen
    && !FIGURE_DESCRIBED.test(sentence) && !/\bfigure\b/i.test(before);
  if (!child && !figure) return sentence;
  const window = `${before} ${sentence}`;
  if (!/\bWren\b/.test(window) || /\b(?:Aren|Corvan)\b/.test(window) || scene(window).length) return sentence;
  // A group about means "the child" may be one of them, and a description that stands before Wren is named is somebody else.
  if (SOME_CHILDREN.test(window)) return sentence;
  const described = figure ? WREN_AS_FIGURE : WREN_AS_CHILD;
  const at = window.search(described);
  if (at < 0 || at < window.search(/\bWren\b/)) return sentence;
  const rest = window.replace(WREN_AS_CHILD, ' ').replace(WREN_AS_FIGURE, ' ');
  if (unnamedPeople(rest).length) return sentence;
  return sentence.replace(WREN_AS_CHILD, 'Wren').replace(WREN_AS_FIGURE, 'Wren');
}

/**
 * Whoever or whatever a "they" may be: two or more people, a crowd, or anything plural ("the oil carts", "both
 * hands", "sparks", "pikemen", "the wounded"). Only a they with nothing plural in reach is pinned on Wren, and a
 * wrongly refused narration costs more than a missed "they" (the prompt already forbids it), so this leans generous.
 * Present-tense narration is full of verbs ending in s, so a word ending in s counts as a plural noun where a noun
 * can stand: up to three words after a determiner or preposition ("the oil carts", but not "the shard remembers the
 * way"), straight after a verb ("Wren hoards bolts"), or opening the sentence; not straight after its subject ("Wren
 * grins"), across a comma ("Wren stoops, picks up a stone"), or as what "their" owns ("their hands").
 */
const SEVERAL: Person = { label: 'more than one', allowed: THEY };
const PLURAL_WORDS = /\b(?:men|women|children|people|folks?|feet|teeth|geese|mice|sheep|oxen|dice|cattle|kin|everyone|everybody|crowd|crew|family|families|group|pair|couple|both|others|automata|garrison|company|squad|mob|army|troop|retinue|throng|horde|gang|household|patrol|[a-z]+(?:men|women|folk))\b|\bthe (?:wounded|dying|dead|living|injured|sick|poor|lost|drowned|missing|fallen)\b/gi;
const NOT_PLURAL = /^(?:his|hers|its|ours|yours|theirs|themselves|ourselves|yourselves|this|thus|was|is|has|does|us|yes|as|always|perhaps|towards|backwards|forwards|afterwards|upwards|downwards|sideways|besides|across|unless|whereas|sometimes|outdoors|indoors|upstairs|downstairs|overseas|alas|news|lens|series|species)$|(?:ss|us|is|ous|ness)$/i;
const DETERMINER = /^(?:the|these|those|all|some|many|few|several|other|two|three|four|five|six|seven|eight|nine|ten|twelve|dozen|his|her|its|your|our|my|no|any|more|most|such|whose|of|with|without|through|into|onto|on|in|at|from|by|over|under|among|amid|between|across|past|around|behind|beside|beneath|toward|towards|along|against|about|above|below|for|like|than|[a-z]+['\u2019]s)$/i;
/** After one of these, a word ending in s is the verb ("Wren grins", "it ticks", "who waits"), or what "their" owns. */
const BEFORE_A_VERB = /^(?:wren|liss|hobb|waykeeper|mara|tovin|iri|ilyra|ambrose|talan|neris|hester|kettle|sella|canto|pell|aren|corvan|he|she|it|who|that|which|one|someone|something|nobody|nothing|everything|their|them|theirs)$/i;
/** A word ending in s with one of these straight after it, some words past a determiner, is a verb taking its object. */
const OBJECT_NEXT = /^(?:the|a|an|its|his|her|your|my|our|their|them|him|it|you|me|us|every|each|this|that|these|those|some|no)$/i;
/** After a comma, "and" or "or", a word ending in s followed by one of these (or by a stop) is an item in a list. */
const PREPOSITION = /^(?:of|with|without|through|into|onto|on|in|at|from|by|over|under|among|amid|between|across|past|around|behind|beside|beneath|toward|towards|along|against|about|above|below|for|and|or)$/i;
const BREAK = /[,;:()\u2014\u2013]|\s-\s/;
/** A determiner's reach stops at these ("the pack and heads for the door"), and they are no verb's object. */
const CONJUNCTION = /^(?:and|or|but|nor|yet|then|so|as|while|when|until|before|after|because|if|though)$/i;
/** "their hands", "their cold feet": what "their" owns is no other plural for a they to be. */
const OWNED = /\btheir(?:\s+[A-Za-z'\u2019-]+){1,2}/gi;
/**
 * "the balls of their boots", "the elbows of their shirt": a plural that is a part of what a possessive owns is never
 * that possessive's owner, so it licenses no "their" (playtest 14). It is blanked, keeping every other word in place.
 */
const PART_OF = /\b[A-Za-z'\u2019-]+s(?=\s+of\s+(?:their|his|her|its|your|my|our)\b)/gi;
const withoutPartsOf = (s: string) => s.replace(PART_OF, (m) => ' '.repeat(m.length));
/** Plural body parts and worn things: hands or pockets own no head or face ("Wren grins, hands in pockets, and tilts their head"). */
const BODY_PLURALS = /\b(?:hands|shoulders|fingers|arms|eyes|feet|knees|elbows|lips|cheeks|pockets|sleeves|boots|shoes|gloves|mittens|cuffs)\b/gi;
/**
 * Whether something plural stands between a name and its possessive, as an owner of that possessive: parts of what a
 * possessive owns are blanked, and so are body parts and worn things when it owns a body part. The span is read with the
 * rest of the sentence after it, so its last word is not taken for the end of a list ("Wren grins and tilts").
 */
function pluralOwnerBetween(narration: string, from: number, where: number, p: string): boolean {
  let text = withoutPartsOf(narration).slice(from);
  const ownsBody = /^their$/i.test(p) && new RegExp(`^\\s+(?:[a-z-]+\\s+)?(?:${BODY_PART})\\b`, 'i').test(narration.slice(where + p.length));
  if (ownsBody) text = text.slice(0, where - from).replace(BODY_PLURALS, (m) => ' '.repeat(m.length)) + text.slice(where - from);
  return plural(text, where - from, true);
}
/**
 * Whether anything plural stands in the sentence, before character `before` when given (what a pronoun there can point
 * back to). `strict` counts only the confident signals — a listed plural word, or a determiner and a plural noun ("the
 * carters", "the mossy roots") — so that a verb after a possessive ("Wren's focus remains") is not taken for one.
 */
/** Multi-word canonical singular names normalized to their BEFORE_A_VERB token inside plural() with exact length preserved, so "Canto Nine waits" or "Hester of the Reliquary waits" never trips DETERMINER ("nine"/"the"). */
const MULTI_CANON_SINGULAR = /\b(Canto)\s+Nine\b|\b(Hester)\s+of\s+the\s+Reliquary\b|\bBrother\s+(Ambrose)\b|\b(Iri)\s+Fen\b|\b(Mara)\s+Vell\b|\b(Tovin)\s+Rook\b|\b(Ilyra)\s+Venn\b|\b(Talan)\s+Voss\b|\b(Neris)\s+Cinder\b|\b(Sella)\s+Thist\b|\b(Pell)\s+Brineback\b/g;
function plural(sentence: string, before = sentence.length, strict = false): boolean {
  // What "their" owns is blanked, and multi-word canonical singular names collapse to their final-position
  // BEFORE_A_VERB token while preserving exact character offsets relative to `before`.
  const text = sentence
    .replace(OWNED, (m) => `their${' '.repeat(m.length - 5)}`)
    .replace(MULTI_CANON_SINGULAR, (m, ...groups) => {
      const head = groups.find((g): g is string => typeof g === 'string')!;
      return `${' '.repeat(m.length - head.length)}${head}`;
    });
  if ([...text.matchAll(PLURAL_WORDS)].some((m) => m.index! < before)) return true;
  const tokens = [...text.matchAll(/[A-Za-z][A-Za-z'\u2019-]*/g)];
  const at = (i: number) => tokens[i]?.[0] ?? '';
  const gap = (i: number) => (i > 0 && i < tokens.length ? text.slice(tokens[i - 1]!.index! + at(i - 1).length, tokens[i]!.index!) : '');
  /** Nothing but space between word i - 1 and word i. */
  const joined = (i: number) => i > 0 && i < tokens.length && !BREAK.test(gap(i));
  return tokens.some((t, i) => {
    const word = at(i);
    if (t.index! + word.length > before) return false;
    if (word.length < 3 || !/s$/i.test(word) || /['\u2019]s$/i.test(word) || NOT_PLURAL.test(word)) return false;
    // An item in a list: "rope, nails and wedges", "bolts, wire or pins into the sack".
    if (i > 0 && (/,/.test(gap(i)) || /^(?:and|or)$/i.test(at(i - 1))) && (i === tokens.length - 1 || /[,;:.!?]/.test(gap(i + 1)) || (joined(i + 1) && PREPOSITION.test(at(i + 1))))) return true;
    if (joined(i) && BEFORE_A_VERB.test(at(i - 1))) return false;
    if (i === 0) return !strict;
    for (let j = i - 1; j >= Math.max(0, i - 3) && joined(j + 1); j--) {
      if (BEFORE_A_VERB.test(at(j)) || CONJUNCTION.test(at(j))) break;
      // A possessive ("Wren's", "the carter's") owns one thing, and an s-word after that noun is its verb: "Wren's
      // focus remains". Only the loose read takes it for a plural.
      if (strict && /['\u2019]s$/i.test(at(j))) return false;
      if (DETERMINER.test(at(j))) return j === i - 1 || !(joined(i + 1) && OBJECT_NEXT.test(at(i + 1)));
    }
    if (strict) return false;
    // Straight after a verb, perhaps past one more word: "Wren hoards bolts", "Wren sorts spare lenses".
    if (!joined(i) || CONJUNCTION.test(at(i - 1))) return false;
    return /s$/i.test(at(i - 1)) || (joined(i - 1) && !/ly$/i.test(at(i - 1)) && at(i - 2).length >= 3 && /s$/i.test(at(i - 2)) && !NOT_PLURAL.test(at(i - 2)));
  });
}

const PRONOUN = /\b(he|she|him|her|his|hers|himself|herself|they|them|their|theirs|themselves|themself)\b/gi;
/** "they say the bell is cursed": people in general, nobody in the scene. */
const IMPERSONAL = /^\s+(?:say|said|claim|claimed|reckon|reckoned)\b/i;
/**
 * He, she and the reflexives belong to someone in their own sentence, unless a reported clause opens with them
 * ("Wren says he should rest"); him, her, his and hers may point back to the sentence before. So may a they, them
 * or their: "Wren eyes the carts. Wren waits, and they creak."
 */
const REACHES_BACK = /^(him|her|his|hers|they|them|their|theirs)$/i;
/**
 * A possessive in one of these idioms is the doer's own, so it never points back to the sentence before: "Liss walks
 * ahead. Wren counts under her breath" gives Wren a "her". The words before and after the possessive; verbs that may
 * act on somebody else's body ("lifts her head") are left out.
 */
const BOUND: [RegExp, RegExp][] = [
  [/\b(?:under|beneath|below|holds?|held|holding|catch(?:es|ing)?|caught|draws?|drew|drawing)\s+$/i, /^\s+breath\b/i],
  [/\b(?:on|of|in)\s+$/i, /^\s+own\b/i],
  [/\b(?:shak(?:e|es|ing)|shook|nod(?:s|ded|ding)?|tilt(?:s|ed|ing)?|cock(?:s|ed|ing)?|duck(?:s|ed|ing)?|bow(?:s|ed|ing)?|hang(?:s|ing)?|hung)\s+$/i, /^\s+head\b/i],
  [/\b(?:bit(?:e|es|ing)?|chew(?:s|ed|ing)?|lick(?:s|ed|ing)?|purs(?:e|es|ed|ing))\s+$/i, /^\s+lips?\b/i],
  [/\b(?:shrug(?:s|ged|ging)?|hunch(?:es|ed|ing)?)\s+$/i, /^\s+shoulders\b/i],
  [/\bclear(?:s|ed|ing)?\s+$/i, /^\s+throat\b/i],
  [/\b(?:mak(?:e|es|ing)|made|pick(?:s|ed|ing)?|feel(?:s|ing)?|felt|wend(?:s|ed|ing)?|elbow(?:s|ed|ing)?|edg(?:e|es|ed|ing))\s+$/i, /^\s+way\b/i],
  [/\b(?:chang(?:e|es|ed|ing)|mak(?:e|es|ing)\s+up|made\s+up)\s+$/i, /^\s+mind\b/i],
  [/\b(?:tak(?:e|es|ing)|took)\s+$/i, /^\s+time\b/i],
  [/\b(?:los(?:e|es|t|ing)|find(?:s|ing)?|found|regain(?:s|ed|ing)?)\s+$/i, /^\s+(?:footing|balance|feet|nerve|temper)\b/i],
];
/** A pronoun that, after a person's name in the same sentence, is theirs and nobody's from the sentence before ("Wren picks his way"). */
const OWN_AFTER_NAME = /^(?:his|hers|their|theirs)$/i;
const bound = (before: string, after: string) => BOUND.some(([b, a]) => b.test(before) && a.test(after));
/** A he, she or they that is somebody else's, in its own clause: an idiom after it is that person's ("Wren waits while she catches her breath"). */
const SUBJECT = /^(he|she|they)$/i;
const REPORTED = /\b(?:says?|said|tells?|told|thinks?|thought|knows?|knew|hopes?|fears?|wonders?|asks?|asked|whether|that|because|until|while)\s+$/i;
const LEAD = /^\s*(he|she|his|her|they|their)\b/i;
/** "the tin of Liss's lamp-salve" names Liss without making Liss the one acting; "Wren's grin fades" opens on Wren and does. */
const POSSESSIVE = /\b(?:Brass )?\w+['\u2019]s\b/g;
function acts(who: Canon, sentence: string): boolean {
  const opening = /^\s*(?:the\s+)?/i.exec(sentence)![0].length;
  return who.name.test(sentence.replace(POSSESSIVE, (m, at: number) => (at <= opening ? m : ' ')));
}

/** Quoted speech blanked out. A quote that ended a sentence still ends it; one left open runs to the end of its paragraph. */
function withoutSpeech(text: string): string {
  return text
    .replace(/["\u201c][^"\u201d\n]*["\u201d]/g, (q) => (/[.!?]["\u201d]$/.test(q) ? ' . ' : ' '))
    .replace(/["\u201c][^\n]*$/gm, ' . ');
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BODY_PART = 'head|heads|hand|hands|shoulders?|chin|brow|fingers?|arms?|eyes?|face|feet|foot|knees?';
/** A body part straight after a verb, with no possessive or article to own it: "tilts head", "shakes hand". */
const BARE_BODY = new RegExp(`\\b(?:tilt(?:s|ed|ing)?|shak(?:e|es|ing)|shook|nod(?:s|ded|ding)?|scratch(?:es|ed|ing)?|rub(?:s|bed|bing)?|shrug(?:s|ged|ging)?|lift(?:s|ed|ing)?|bow(?:s|ed|ing)?|duck(?:s|ed|ing)?|cock(?:s|ed|ing)?|bend(?:s|ing)?|rais(?:e|es|ed|ing)|hang(?:s|ing)?|hung)\\s+(?:${BODY_PART})\\b`, 'i');
const NAME_LABELS = [...new Set(
  PRONOUN_CANON.map((c) => c.label.replace(/^the\s+/i, '').split(/\s+/)[0]!).filter((l) => /^[A-Z][a-z]+$/.test(l)),
)];
/** Words that may open a sentence without naming anyone. */
const NOT_A_NAME = new Set(('the a an i you he she it they we but and so then when while after before now here there this that these those ' +
  'his her their my your our one two three four five six seven eight nine ten both all some many most more few each every other another ' +
  'no not yes well oh ah suddenly later soon once twice outside inside above below behind beside between under over through across around ' +
  'along against toward towards beyond near next first last perhaps maybe still even only just very too also yet mud rain wind snow sun moon ' +
  'sky water fire smoke dust cold heat light dark mist fog voices shouts footsteps silence quiet laughter nobody nothing someone something ' +
  'everyone everything as at if with from for in on by of to though because until since upon like what who which whom whose than whether ' +
  'during without within among amidst whilst whereas whenever wherever however').split(' '));
const TITLE_WORD = /^(?:sir|mrs|mr|ms|miss|old|young|little|big|master|mistress|goodwife|goodman|headman|headwoman|reeve|clerk|carter|warden|keeper|captain|sergeant|elder|brother|sister|mother|father|aunt|uncle|gran|granny|grandad|dame|lady|lord|widow|miller|mason|ser|don|cap)$/i;
const usableName = (w: string) => /^[A-Z][a-z][A-Za-z'’-]*$/.test(w) && !NOT_A_NAME.has(w.toLowerCase()) && !TITLE_WORD.test(w);

/**
 * The capitalised words in the text that are names here: one given by the caller, one standing mid-sentence, or one
 * that opens two sentences ("Wick waves ... Wick grins"). A sentence's opening word alone is no name (it may be "Mud").
 */
function nameCandidates(prose: string, known: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const k of known) for (const w of k.split(/\s+/)) if (usableName(w)) out.add(w);
  // A capitalised word that also stands in lower case in the same text is an ordinary word, not a name: a text that opens
  // two sentences with "As" is not naming somebody called As, since "as" stands elsewhere. A name that is also a common
  // word ("Rose", "Mud") is missed; that is rare, and the mid-sentence rule covers most such names.
  const lower = new Set([...prose.matchAll(/\b[a-z][a-z'’-]*/g)].map((m) => m[0]));
  for (const m of prose.matchAll(/\b[A-Z][a-z][A-Za-z'’-]*/g)) {
    if (!usableName(m[0]) || lower.has(m[0].toLowerCase())) continue;
    const before = prose.slice(0, m.index).trimEnd();
    if (before && !/[.!?…:;]["”’')\]]*$/.test(before) && !/[“‘(\[]$/.test(before)) out.add(m[0]);
  }
  const openings = new Map<string, number>();
  for (const s of prose.split(/(?<=[.!?])\s+|\n+/)) {
    const lead = /^[^A-Za-z]*([A-Z][a-z][A-Za-z'’-]*)/.exec(s);
    if (lead && usableName(lead[1]!)) openings.set(lead[1]!, (openings.get(lead[1]!) ?? 0) + 1);
  }
  for (const [w, n] of openings) if (n >= 2 && !lower.has(w.toLowerCase())) out.add(w);
  return out;
}

export type Gender = 'he' | 'she';
const genderOf = (p: string): Gender | undefined => (/^(?:he|him|his|himself)$/i.test(p) ? 'he' : /^(?:she|her|hers|herself)$/i.test(p) ? 'she' : undefined);

/** After one of these, a "her" is the object a verb or preposition governs ("hands her the cup", "stands beside her"), not a possessive. */
const AFTER_HER = new Set(('the a an this that these those it him them us me you his its their my our your what who whom whose why how '
  + 'where when and or but nor then so as to in of on at by with for from into upon about over under behind beside near after '
  + 'before again too also now still there here back away down up out off across along around through toward towards beneath '
  + 'below above between against').split(' '));
/**
 * Whether a pronoun after a name pins that name's gender. A subject ("he", "she") and a reflexive ("himself", "herself")
 * are the name's, and so is a possessive ("his", "hers", and "her" before a noun: "her apron"). An object pronoun belongs
 * to another person: "Nia stands beside him, head bowed" is no witness that Nia is male (the "him" is Eldon), and neither
 * is "Nia hands her the cup". A pin missed this way never refuses anyone, since a pin only ever makes a later flip visible.
 */
function pinsName(pronoun: string, after: string): boolean {
  const p = pronoun.toLowerCase();
  if (p === 'he' || p === 'she' || p === 'his' || p === 'hers' || p === 'himself' || p === 'herself') return true;
  if (p !== 'her') return false;
  const next = /^\s+([\p{L}][\p{L}'’-]*)/u.exec(after);
  return Boolean(next) && !AFTER_HER.has(next![1]!.toLowerCase());
}

/**
 * The people a sentence names, as runs of adjacent candidate words: "Merrin Pardoe" is one person, "Wren" another.
 * A sentence naming exactly one of these names nobody else, so a pronoun after the name may be theirs.
 */
function personGroups(sentence: string, candidates: Set<string>): string[] {
  const groups: string[] = [];
  let current = '';
  let lastEnd = -1;
  const flush = () => { if (current && !groups.includes(current)) groups.push(current); };
  for (const m of sentence.matchAll(/\b[A-Z][a-z][A-Za-z'’-]*/g)) {
    if (!candidates.has(m[0])) { flush(); current = ''; lastEnd = -1; continue; }
    if (current && m.index! - lastEnd <= 2) current += ` ${m[0]}`;
    else { flush(); current = m[0]; }
    lastEnd = m.index! + m[0].length - 1;
  }
  flush();
  return groups;
}

/**
 * The one gender a sentence pins on the name it opens with: the sentence names nobody else, the name is not a
 * possessive, and the name's own pronoun follows with no unnamed person between ("Wick answers, mud flying from his
 * boots"). "Wick hands Pim her cup" names two people, and "Wick's sister takes her hand" owns something, so neither
 * pins. An object pronoun another person owns ("beside him") pins nothing.
 */
function genderPin(sentence: string, candidates: Set<string>): { name: string; gender: Gender } | undefined {
  const lead = /^[^A-Za-z]*([A-Z][a-z][A-Za-z'’-]*)/.exec(sentence);
  if (!lead || !candidates.has(lead[1]!)) return undefined;
  const name = lead[1]!;
  if (personGroups(sentence, candidates).length !== 1) return undefined;
  if (new RegExp(`\\b${escapeRe(name)}['’]s\\b`).test(sentence)) return undefined;
  const after = sentence.slice(sentence.indexOf(name) + name.length);
  for (const m of after.matchAll(/\b(he|him|his|himself|she|her|hers|herself)\b/gi)) {
    if (unnamedPeople(after.slice(0, m.index)).length) return undefined;
    if (!pinsName(m[1]!, after.slice(m.index! + m[1]!.length))) continue;
    const gender = genderOf(m[1]!);
    if (gender) return { name, gender };
  }
  return undefined;
}

/**
 * A name pinned across two sentences: the first names exactly one candidate and the second opens with a he, she or
 * a possessive ("You find Merrin Pardoe at the yard. She beams."). The same-sentence pin alone cannot see it, since
 * the first sentence opens on somebody else, and a flip a turn later would otherwise pass. A pin only ever makes a
 * later flip visible, so a name it wrongly pins is refused only if the text then gives it the other gender.
 */
function genderPinAcross(sentences: string[], candidates: Set<string>): { name: string; gender: Gender }[] {
  const out: { name: string; gender: Gender }[] = [];
  for (let i = 0; i < sentences.length - 1; i += 1) {
    const groups = personGroups(sentences[i]!, candidates);
    if (groups.length !== 1) continue;
    // A sentence that also holds an unnamed person ("Merrin calls to the boy. He runs.") may hand the pronoun to them.
    if (/\b(?:boy|girl|man|woman|men|women|lad|lass|child|children|son|daughter|father|mother|brother|sister|husband|wife|uncle|aunt|stranger|fellow)\b/i.test(sentences[i]!)) continue;
    const named = /\b([A-Z][a-z][A-Za-z'’-]*)/.exec(groups[0]!)![1]!;
    const lead = /^\s*[^A-Za-z]*\b(he|she|his|her|himself|herself)\b/i.exec(sentences[i + 1]!);
    if (!lead) continue;
    const gender = genderOf(lead[1]!);
    if (gender) out.push({ name: named, gender });
  }
  return out;
}

function collectGenders(prose: string, known: readonly string[], into = new Map<string, Gender>()): Map<string, Gender> {
  const candidates = nameCandidates(prose, known);
  for (const n of into.keys()) candidates.add(n);
  const sentences = prose.split(/(?<=[.!?])\s+|\n+/);
  for (const sentence of sentences) {
    const pin = genderPin(sentence, candidates);
    if (pin && !into.has(pin.name)) into.set(pin.name, pin.gender);
  }
  for (const pin of genderPinAcross(sentences, candidates)) if (!into.has(pin.name)) into.set(pin.name, pin.gender);
  return into;
}

/**
 * The genders a text pins on named people: a sentence's opening name with one he or she after it fixes that name.
 * A caller that knows the names (a group's named members) should pass them, since a member may be named only once.
 */
export function nameGenders(text: string, names: readonly string[] = []): Map<string, Gender> {
  return collectGenders(withoutSpeech(text), names);
}

/** The name whose gender this text gives two ways, a name already pinned in `before` included. */
function pronounFlip(prose: string, known: readonly string[], before: string): string | undefined {
  // A name that opens one sentence here and one there is no less a name: read the candidates from both together.
  const candidates = nameCandidates(before ? `${before}\n${prose}` : prose, known);
  const pins = new Map<string, Gender>();
  const beforeSentences = before ? before.split(/(?<=[.!?])\s+|\n+/) : [];
  if (before) {
    for (const sentence of beforeSentences) {
      const pin = genderPin(sentence, candidates);
      if (pin && !pins.has(pin.name)) pins.set(pin.name, pin.gender);
    }
    for (const pin of genderPinAcross(beforeSentences, candidates)) if (!pins.has(pin.name)) pins.set(pin.name, pin.gender);
  }
  for (const n of pins.keys()) candidates.add(n);
  const proseSentences = prose.split(/(?<=[.!?])\s+|\n+/);
  for (const sentence of proseSentences) {
    const pin = genderPin(sentence, candidates);
    if (!pin) continue;
    const previous = pins.get(pin.name);
    if (previous && previous !== pin.gender) return pin.name;
    pins.set(pin.name, pin.gender);
  }
  for (const pin of genderPinAcross(proseSentences, candidates)) {
    const previous = pins.get(pin.name);
    if (previous && previous !== pin.gender) return pin.name;
    pins.set(pin.name, pin.gender);
  }
  return undefined;
}

/**
 * A name echoed where a pronoun or a recast sentence belongs: "Wrenself", "Wren tilts Wren's head", "Liss watches
 * Liss's own hands", or a body part with nothing to own it ("Wren tilts head"). Only a name in the text's own prose;
 * quoted speech is left alone, and "Wren's hands" said once, or "Wren and Liss", is no echo.
 */
export function nameEcho(text: string, names: readonly string[] = []): string | undefined {
  const prose = withoutSpeech(text);
  const labels = new Set(NAME_LABELS);
  for (const n of names) for (const w of n.split(/\s+/)) if (/^[A-Z][a-z][A-Za-z'’-]*$/.test(w)) labels.add(w);
  for (const label of labels) {
    const n = escapeRe(label);
    if (new RegExp(`\\b${n}self\\b`).test(prose)) return label;
    // The same name twice, its second use owning the first one's own body ("Wren tilts Wren's head"). Another person or
    // a "you" between them is the one looking ("Wren waits, and Liss looks at Wren's hands"): no echo.
    // Common-noun names like Kettle match case-sensitively so "the copper kettle beside the kettle's own lid" is ignored.
    const echoFlags = label === 'Kettle' ? 'g' : 'gi';
    for (const m of prose.matchAll(new RegExp(`\\b${n}\\b([^.!?;\\n]{0,60}?)\\b${n}['’]s\\s+(?:own\\b|(?:${BODY_PART})\\b)`, echoFlags))) {
      const between = m[1]!;
      if (/\b(?:you|he|she|they|we|i)\b/i.test(between)) continue;
      if ([...labels].some((l) => l !== label && new RegExp(`\\b${escapeRe(l)}\\b`).test(between))) continue;
      if (unnamedPeople(between).length) continue;
      return label;
    }
  }
  for (const sentence of prose.split(/(?<=[.!?])\s+|\n+/)) {
    if (!BARE_BODY.test(sentence)) continue;
    // A name straight before the bare body part's verb ("then Wren tilts head"); a name elsewhere in the sentence is not its subject.
    const named = [...labels].find((l) => new RegExp(`\\b${escapeRe(l)}\\s+(?:[a-z]+ly\\s+)?${BARE_BODY.source.replace(/^\\b/, '')}`, 'i').test(sentence));
    if (named) return named;
  }
  return undefined;
}

/** Words after which a "she" or "he" is the clause's own subject: "Wren speaks when she has something to say". */
const SUBORDINATE = /\b(?:when|whenever|if|that|because)\s+$/i;
/**
 * Whether the pronoun at `where` opens a clause ("when she", "if he", "that she") and the nearest name before it, in the
 * sentence, is the canon name at `nameAt` with nobody else named between them. The names are the canon's and the ones
 * the caller listed.
 */
function followsOnlyAName(sentence: string, nameAt: number, where: number, scene: (s: string) => Person[]): boolean {
  if (!SUBORDINATE.test(sentence.slice(0, where))) return false;
  if (nameAt >= where) return false;
  const between = sentence.slice(nameAt, where);
  // Another capitalised word (a name) or a listed person between the name and the pronoun hands the pronoun to them.
  if (/\b[A-Z][a-z]/.test(between.replace(/^\S+/, ''))) return false;
  return scene(between).length === 0;
}

/**
 * The first person the text gives a pronoun the canon does not, or undefined. Quoted speech is somebody speaking
 * and is never checked. A sentence that opens with a pronoun is about the person the sentence before was about,
 * whoever else it names ("Liss rakes the coals. She watches Wren."). In a sentence about exactly one of them, a
 * pronoun that could be someone else's is left alone: Aren's, Corvan's or an unnamed person's in the same sentence,
 * or, for him, her, his and hers and a reported "he" or "she", anyone in the sentence before ("Liss sets down the
 * lamp. Wren watches her go."). Model text only: authored text is never checked. `earlierText`, when given, is the
 * prose just before (`lastNarration`): a name it gives a gender keeps it, and a text that flips it is refused.
 */
export function wrongPronounFor(text: string, frozenPrologue = false, aren?: Sex, others: readonly string[] = [], earlierText = ''): string | undefined {
  const canon = canonFor(frozenPrologue);
  const othersHere = namedOthers(others, canon);
  const prose = withoutSpeech(text);
  const echo = nameEcho(text, others);
  if (echo) return echo;
  const flip = pronounFlip(prose, [...NAME_LABELS, ...others], earlierText ? withoutSpeech(earlierText) : '');
  if (flip) return flip;
  const sentences = prose.split(/(?<=[.!?])\s+|\n+/);
  // Whom a sentence that opens with a pronoun is about: the last sentence's person, unless someone else there could own it.
  let carried: { who: Canon; others: Person[] } | undefined;
  let previous: Person[] = [];
  let earlier: Person[] = [];
  let previousText = '';
  // A figure the text has introduced in an earlier sentence is somebody else: "a bare the figure" after it is that one.
  let figureSeen = false;
  for (const sentence of sentences) {
    // A line that was only speech changes nobody's place in the telling: "Wren grins. \"Come on.\" She nods."
    if (!/[a-z]/i.test(sentence)) continue;
    const narration = asWren(sentence, previousText, othersHere, figureSeen);
    if (/\bfigure\b/i.test(sentence) && !/\bWren\b/.test(narration)) figureSeen = true;
    const named = canon.filter((c) => c.name.test(narration));
    const people = [...setPeople(narration, aren), ...othersHere(narration), ...unnamedPeople(narration)];
    const pair = named.length + people.length >= 2;
    const set = pair || plural(narration) ? [...people, SEVERAL] : people;
    /**
     * Who else may own pronoun p at this point of the sentence: the people here and, for one that reaches back,
     * those of the sentence before. A they may be two people anywhere here, or something plural said before it
     * ("Wren counts the barrels; they smell of tallow", but not "Wren shrugs. They are not one for words.").
     */
    const peopleBefore = (upTo: number) => {
      const before = narration.slice(0, upTo);
      const labels = new Set([...setPeople(before, aren), ...othersHere(before), ...unnamedPeople(before)].map((o) => o.label));
      return people.filter((o) => labels.has(o.label));
    };
    const reach = (p: string, back: boolean, upTo: number, who: Person[] = people) => [
      ...who,
      ...(!THEY.test(p) ? set.filter((o) => o === SEVERAL) : pair || plural(narration, upTo) ? [SEVERAL] : []),
      ...(back ? previous : []),
    ];
    let lead = LEAD.exec(narration);
    const theyLead = !!lead && THEY.test(lead[1]!);
    // An opening "they" is about the last sentence's person only when that person may never be "they" (Wren);
    // otherwise it is a crowd or a pair, and the telling moves on from whoever came before, as it did before.
    if (theyLead && !carried?.who.banned.test(lead![1]!)) lead = null;
    if (lead && carried && carried.who.banned.test(lead[1]!) && !(theyLead && IMPERSONAL.test(narration.slice(lead[0].length)))) {
      // An opening they may also be something plural two sentences back: "The women sing. Wren listens. They smile."
      const owners = theyLead ? [...carried.others, ...previous, ...earlier] : carried.others;
      if (!owners.some((o) => o.allowed.test(lead![1]!))) return carried.who.label;
    }
    const own = named.length === 1 ? named[0] : undefined;
    let shared = false;
    if (own) {
      const at = lead ? lead[0].length : 0;
      const subject = lead && carried ? [carried.who, ...carried.others] : [];
      // Somebody else's he, she or they earlier in this sentence, who may own an idiom after it.
      let otherDoer = false;
      for (const m of narration.slice(at).matchAll(PRONOUN)) {
        const p = m[1]!;
        const where = at + m.index;
        if (!own.banned.test(p) || (/^they$/i.test(p) && IMPERSONAL.test(narration.slice(where + p.length)))) continue;
        const idiom = !otherDoer && bound(narration.slice(0, where), narration.slice(where + p.length));
        const back = !idiom && (REACHES_BACK.test(p) || REPORTED.test(narration.slice(0, where)));
        // A their after the name, in its own sentence, is that person's: a plural in the sentence before is no owner,
        // and only a plural between this name and the pronoun may own it ("Wren takes the boots from the carters and
        // lines them up by their size" is theirs; "Wren's steps are careful on the roots, and Wren picks their way" is not).
        const nameAt = at + own.name.exec(narration.slice(at))!.index!;
        const after = OWN_AFTER_NAME.test(p) && nameAt < where;
        const between = pluralOwnerBetween(narration, nameAt, where, p);
        // A their after the name may be owned only by someone named before it: "Wren tilts their head, eyes darting
        // between the stone post and the ferry-hand" gives the ferry-hand no claim to it (playtest 14).
        const namedBefore = after ? peopleBefore(where) : people;
        // A he or she right after "when", "if" or "that" with Wren the nearest name before it is Wren's, whoever else the sentence
        // holds ("She thinks Wren speaks when she has something to say"): the sentence is ambiguous, so it is recast.
        if (own.allowed === NONE && /^(?:he|she)$/i.test(p) && !people.some((o) => o.allowed.test(p)) && followsOnlyAName(narration, nameAt, where, othersHere)) return own.label;
        const others = [...reach(p, back, where, namedBefore), ...subject].filter((o) => o !== own
          && !(o === SEVERAL && after && !between)
          && !(after && o === SEVERAL && previous.includes(o) && !people.includes(o) && !plural(narration, where)));
        if (!others.some((o) => o.allowed.test(p))) return own.label;
        if (SUBJECT.test(p)) otherDoer = true;
        shared = true;
      }
    }
    // Two or more people named: a pronoun that banned for one of them follows that name with nobody else named between
    // them is theirs ("Liss walks ahead, and Wren shifts their pack").
    if (named.length >= 2) {
      const at = (c: Canon) => narration.search(c.name);
      const everyone: Person[] = [...named, ...people];
      for (const c of named) {
        for (const m of narration.matchAll(PRONOUN)) {
          const p = m[1]!;
          const where = m.index!;
          // A he or she after "when", "if" or "that" with this name the nearest before it is this name's (Wren, who takes none).
          const clause = c.allowed === NONE && /^(?:he|she)$/i.test(p) && followsOnlyAName(narration, at(c), where, othersHere);
          if (where < at(c) || !c.banned.test(p) || !(OWN_AFTER_NAME.test(p) || clause)) continue;
          if (named.some((o) => o !== c && at(o) > at(c) && at(o) < where)) continue;
          // Someone else may own it only when named before it (playtest 14: "... eyes darting to the ferry-hand").
          const ownersBefore = OWN_AFTER_NAME.test(p) ? [...named, ...peopleBefore(where)] : everyone;
          if ((clause ? people : ownersBefore).some((o) => o !== c && o.allowed.test(p))) continue;
          // Only a plural between this name and the pronoun may own it: "Liss walks ahead, her steps careful on the mossy
          // roots, while Wren picks their way" gives Wren a "their" (the plurals belong to Liss's clause).
          if (/^their/i.test(p) && pluralOwnerBetween(narration, at(c), where, p)) continue;
          return c.label;
        }
      }
    }
    // A "they" that opened this sentence and was some plural, not Wren, ends the carry, as it did before the rule.
    if (theyLead && lead) carried = undefined;
    else if (!lead) carried = own && acts(own, narration) ? { who: own, others: [...set, ...(shared ? previous : [])] } : undefined;
    earlier = previous;
    previous = [...named, ...set];
    previousText = narration;
  }
  return undefined;
}

/**
 * The text calls Wren "the figure" or "the child" (playtest 17: "Wren walks just ahead ... The figure keeps a steady
 * pace"; playtest 18: "Wren walks a few paces ahead ... The child keeps a steady rhythm"), read by the same test that
 * checks a pronoun after it as Wren's: right after Wren is named, with nobody else about. A described figure ("the tall
 * still figure") or a figure or child the text introduced earlier is somebody else, and quoted speech is not read.
 * `others` are the scene's own people, by name.
 * The narrator and the level writer are told to write "Wren" again, and in a level with a tall still figure the
 * epithet reads as the powers'. Model text only. `earlier` is what the player has already read here (the place, the
 * last narration): a figure or child there is the one "the figure" or "the child" means.
 */
export function wrenEpithetIn(text: string, others: readonly string[] = [], earlier = ''): string | undefined {
  const othersHere = namedOthers(others, canonFor(false));
  let previousText = '';
  let figureSeen = /\bfigures?\b/i.test(earlier);
  let childSeen = /\b(?:child|children|kid|kids)\b/i.test(earlier);
  for (const sentence of withoutSpeech(text).split(/(?<=[.!?])\s+|\n+/)) {
    if (!/[a-z]/i.test(sentence)) continue;
    const read = asWren(sentence, previousText, othersHere, figureSeen);
    const asChild = read !== sentence && sentence.search(WREN_AS_CHILD) >= 0;
    if (asChild && !childSeen) {
      const epithet = sentence.match(WREN_AS_CHILD)?.[0]?.toLowerCase() ?? 'the child';
      return `calls Wren "${epithet}": write "Wren" again`;
    }
    const asFigure = read !== sentence && !asChild;
    if (asFigure) return 'calls Wren "the figure": write "Wren" again';
    if (/\bfigure\b/i.test(sentence) && !/\bWren\b/.test(read)) figureSeen = true;
    if (/\b(?:child|children|kid|kids)\b/i.test(sentence) && (!/\bWren\b/.test(read) || childSeen)) childSeen = true;
    previousText = asChild && childSeen ? sentence : read;
  }
  return undefined;
}

/**
 * The pronouns the canon bans for a person, by name ("Wren": every he, she and they), or undefined when the story bans
 * none for them. A line the player wrote that says one of them of that person is rewritten to the name before a model
 * reads it, so that the model has no pronoun to echo.
 */
export function bannedPronounsFor(name: string, frozenPrologue = false): RegExp | undefined {
  const c = canonFor(frozenPrologue).find((x) => x.name.test(name));
  return c && c.allowed === NONE ? c.banned : undefined;
}

/**
 * The canon as a prompt line, for the people these texts mention (names, or whole outcome texts), or for all of
 * them when no texts are given; '' when none of them is mentioned.
 */
export function pronounNote(frozenPrologue = false, mentions?: string[]): string {
  const rules = canonFor(frozenPrologue).filter((c) => !mentions || mentions.some((t) => c.name.test(t)));
  return rules.length ? `Pronouns: ${rules.map((c) => c.say).join(' ')}` : '';
}
