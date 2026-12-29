/**
 * Aren, as the player makes them: a boy or a girl for the whole story, with a
 * look and four attributes.
 *
 * Authored text never assumes Aren's sex. Wherever it refers to Aren in the
 * third person it uses a token ({he}, {his}, {boy}, ...), and the chapter plan
 * is rendered for the campaign's protagonist when the level is created. The
 * name stays Aren: it is canon and suits either.
 *
 * Attributes open extra approaches and add to checks Aren makes. They never
 * gate the main path: the validator proves a chapter can be finished with
 * every build.
 */
import { z } from 'zod';
import { ageStageOf, ageWord } from './timeline';

export const Sex = z.enum(['boy', 'girl']);
export type Sex = z.infer<typeof Sex>;

export const AttrName = z.enum(['grit', 'wits', 'heart', 'nimbleness']);
export type AttrName = z.infer<typeof AttrName>;

interface Option<T extends string> {
  id: T;
  label: string;
  /** Prose used in descriptions and prompts. */
  words: string;
  swatch?: string;
}

export const HAIR_COLORS = [
  { id: 'black', label: 'Black', words: 'black', swatch: '#1d1a1e' },
  { id: 'dark-brown', label: 'Dark brown', words: 'dark brown', swatch: '#3a281e' },
  { id: 'chestnut', label: 'Chestnut', words: 'chestnut', swatch: '#6a3e25' },
  { id: 'auburn', label: 'Auburn', words: 'auburn', swatch: '#7d3323' },
  { id: 'copper', label: 'Copper', words: 'copper-red', swatch: '#b4552a' },
  { id: 'sandy', label: 'Sandy', words: 'sandy', swatch: '#c49858' },
  { id: 'ash-blond', label: 'Ash blond', words: 'ash-blond', swatch: '#cbb98f' },
] as const satisfies readonly Option<string>[];

export const HAIR_STYLES = [
  { id: 'tousled', label: 'Short and tousled', words: 'short, tousled' },
  { id: 'cropped', label: 'Cropped close', words: 'close-cropped' },
  { id: 'shoulder', label: 'Shoulder length', words: 'shoulder-length' },
  { id: 'braid', label: 'Long, in a braid', words: 'long, braided' },
  { id: 'curls', label: 'Thick curls', words: 'thickly curling' },
] as const satisfies readonly Option<string>[];

export const SKIN_TONES = [
  { id: 'fair', label: 'Fair', words: 'fair', swatch: '#f0d2bb' },
  { id: 'light', label: 'Light', words: 'light', swatch: '#e0b492' },
  { id: 'olive', label: 'Olive', words: 'olive', swatch: '#c19868' },
  { id: 'golden', label: 'Golden', words: 'golden-brown', swatch: '#ad7a4d' },
  { id: 'brown', label: 'Brown', words: 'brown', swatch: '#88583a' },
  { id: 'deep', label: 'Deep brown', words: 'deep brown', swatch: '#583525' },
] as const satisfies readonly Option<string>[];

export const EYE_COLORS = [
  { id: 'brown', label: 'Brown', words: 'brown', swatch: '#5a3a22' },
  { id: 'hazel', label: 'Hazel', words: 'hazel', swatch: '#8a6a35' },
  { id: 'green', label: 'Green', words: 'green', swatch: '#4f6b3a' },
  { id: 'blue', label: 'Blue', words: 'blue', swatch: '#4a6a8f' },
  { id: 'grey', label: 'Grey', words: 'grey', swatch: '#7c8288' },
] as const satisfies readonly Option<string>[];

export const ATTRIBUTES = [
  { id: 'grit', label: 'Grit', words: 'Endure, push through, hold on when it hurts.' },
  { id: 'wits', label: 'Wits', words: 'Notice things, puzzle them out, remember.' },
  { id: 'heart', label: 'Heart', words: 'Read people, comfort them, win them over.' },
  { id: 'nimbleness', label: 'Nimbleness', words: 'Climb, slip past, keep your footing.' },
] as const satisfies readonly Option<AttrName>[];

/** Each attribute starts at 1; the player spends ATTR_POINTS more; none may exceed ATTR_MAX. */
export const ATTR_MIN = 1;
export const ATTR_MAX = 3;
export const ATTR_POINTS = 4;
export const ATTR_TOTAL = ATTR_MIN * 4 + ATTR_POINTS;

const ids = <T extends readonly { id: string }[]>(xs: T) => xs.map((x) => x.id) as unknown as [T[number]['id'], ...T[number]['id'][]];
const AttrValue = z.number().int().min(ATTR_MIN).max(ATTR_MAX);

export const Attributes = z.object({ grit: AttrValue, wits: AttrValue, heart: AttrValue, nimbleness: AttrValue }).strict()
  .refine((a) => a.grit + a.wits + a.heart + a.nimbleness === ATTR_TOTAL, {
    message: `Attributes must total ${ATTR_TOTAL} (each starts at ${ATTR_MIN}, plus ${ATTR_POINTS} points).`,
  });
export type Attributes = z.infer<typeof Attributes>;

export const Protagonist = z.object({
  name: z.literal('Aren'),
  sex: Sex,
  hair: z.object({ color: z.enum(ids(HAIR_COLORS)), style: z.enum(ids(HAIR_STYLES)) }).strict(),
  skin: z.enum(ids(SKIN_TONES)),
  eyes: z.enum(ids(EYE_COLORS)),
  attributes: Attributes,
}).strict();
export type Protagonist = z.infer<typeof Protagonist>;

/** The canon Aren, used for "use defaults" and for saves made before character creation existed. */
export const DEFAULT_PROTAGONIST: Protagonist = {
  name: 'Aren',
  sex: 'boy',
  hair: { color: 'dark-brown', style: 'tousled' },
  skin: 'light',
  eyes: 'brown',
  attributes: { grit: 2, wits: 3, heart: 2, nimbleness: 1 },
};

/** Added to a d20 check Aren makes with this attribute: 0, +2 or +4. */
export function attrBonus(value: number): number {
  return (Math.max(ATTR_MIN, Math.min(ATTR_MAX, value)) - ATTR_MIN) * 2;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------
const WORDS: Record<Sex, Record<string, string>> = {
  boy: { he: 'he', him: 'him', his: 'his', hers: 'his', himself: 'himself', boy: 'boy', lad: 'lad', brother: 'brother', son: 'son' },
  girl: { he: 'she', him: 'her', his: 'her', hers: 'hers', himself: 'herself', boy: 'girl', lad: 'lass', brother: 'sister', son: 'daughter' },
};
const TOKEN = /\{(he|him|his|hers|himself|boy|lad|brother|son|He|Him|His|Hers|Himself|Boy|Lad|Brother|Son)\}/g;

export function pronouns(sex: Sex): Record<string, string> {
  return WORDS[sex];
}

/** Replace Aren tokens in one string. Text without tokens is returned unchanged. */
export function renderText(text: string, sex: Sex): string {
  return text.replace(TOKEN, (_m, key: string) => {
    const lower = key.toLowerCase();
    const word = WORDS[sex][lower] ?? key;
    return key[0] === key[0]!.toUpperCase() ? word[0]!.toUpperCase() + word.slice(1) : word;
  });
}

/** Render every string inside a value (a chapter plan, a draft). Ids never contain braces, so they are untouched. */
export function renderDeep<T>(value: T, sex: Sex): T {
  if (typeof value === 'string') return renderText(value, sex) as T;
  if (Array.isArray(value)) return value.map((v) => renderDeep(v, sex)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = renderDeep(v, sex);
    return out as T;
  }
  return value;
}

/** Tokens left in rendered text are a content bug. */
export function leftoverTokens(text: string): string[] {
  return [...text.matchAll(/\{[A-Za-z]+\}/g)].map((m) => m[0]);
}

const label = <T extends { id: string; words: string }>(xs: readonly T[], id: string) => xs.find((x) => x.id === id)?.words ?? id;

/** One sentence on how Aren looks, for prompts and the journal. */
export function describeLook(p: Protagonist): string {
  const hair = `${label(HAIR_STYLES, p.hair.style)} ${label(HAIR_COLORS, p.hair.color)} hair`;
  return `${hair}, ${label(SKIN_TONES, p.skin)} skin and ${label(EYE_COLORS, p.eyes)} eyes`;
}

/**
 * Facts about Aren for model prompts. The narration addresses Aren as "you", unless the player is
 * someone else for now (`pov`, a display name): then "you" is that character and Aren is named.
 * Optional `age` derives from CampaignState.timeline (defaults to twelve, the prologue age).
 */
export function protagonistFacts(p: Protagonist, pov?: string, age = 12): string[] {
  const w = WORDS[p.sex];
  const stage = ageStageOf(age);
  const strong = ATTRIBUTES.filter((a) => p.attributes[a.id] >= ATTR_MAX).map((a) => a.label.toLowerCase());
  const voice = pov
    ? `The narration's "you" is ${pov}, not Aren: call Aren by name and ${w.he}/${w.him}, and never give ${pov} Aren's age or looks. Other people`
    : 'Narration calls Aren "you"; other people';
  let identityLine: string;
  if (stage === 'child') {
    identityLine = `Aren is a ${w.boy} of ${ageWord(age)} (${w.he}/${w.him}), with ${describeLook(p)}. ${voice} call Aren "${w.lad}" or "${w.boy}" if anything, never the other.`;
  } else if (stage === 'mid-teen') {
    const otherSex = p.sex === 'boy' ? 'girl' : 'boy';
    identityLine = `Aren is a ${w.boy} of ${ageWord(age)} (${w.he}/${w.him}, age stage: mid-teen), with ${describeLook(p)}. ${voice} call Aren by name or "${w.lad}" if anything, never "child" or "${otherSex}".`;
  } else {
    const adultNoun = stage === 'adult'
      ? (p.sex === 'boy' ? 'man' : 'woman')
      : (p.sex === 'boy' ? 'young man' : 'young woman');
    identityLine = `Aren is a ${adultNoun} of ${ageWord(age)} (${w.he}/${w.him}, age stage: ${stage}), with ${describeLook(p)}. ${voice} call Aren by name or "${adultNoun}" if anything, never as a child or by the opposite sex.`;
  }
  return [
    identityLine,
    `Liss is Aren's older sister; Aren is her ${w.brother}.`,
    ...(strong.length ? [`Aren's strengths: ${strong.join(' and ')}.`] : []),
  ];
}

/** Suggested builds the creation screen offers as quick picks. */
export const PRESET_BUILDS: { id: string; label: string; attributes: Attributes }[] = [
  { id: 'balanced', label: 'Balanced', attributes: { grit: 2, wits: 2, heart: 2, nimbleness: 2 } },
  { id: 'clever', label: 'Clever', attributes: DEFAULT_PROTAGONIST.attributes },
  { id: 'kind', label: 'Kind', attributes: { grit: 2, wits: 2, heart: 3, nimbleness: 1 } },
  { id: 'quick', label: 'Quick', attributes: { grit: 1, wits: 2, heart: 2, nimbleness: 3 } },
  { id: 'stubborn', label: 'Stubborn', attributes: { grit: 3, wits: 1, heart: 2, nimbleness: 2 } },
];

/** Every legal build: each attribute 1 to 3, totalling ATTR_TOTAL (19 builds). The content check proves each one. */
export function allBuilds(): Attributes[] {
  const out: Attributes[] = [];
  for (let grit = ATTR_MIN; grit <= ATTR_MAX; grit++)
    for (let wits = ATTR_MIN; wits <= ATTR_MAX; wits++)
      for (let heart = ATTR_MIN; heart <= ATTR_MAX; heart++) {
        const nimbleness = ATTR_TOTAL - grit - wits - heart;
        if (nimbleness >= ATTR_MIN && nimbleness <= ATTR_MAX) out.push({ grit, wits, heart, nimbleness });
      }
  return out;
}

/** A small set of builds for fast checks (tests): the flat build and every attribute at 3 somewhere. */
export function validationBuilds(): Attributes[] {
  return [
    { grit: 2, wits: 2, heart: 2, nimbleness: 2 },
    { grit: 3, wits: 3, heart: 1, nimbleness: 1 },
    { grit: 1, wits: 1, heart: 3, nimbleness: 3 },
    { grit: 3, wits: 1, heart: 1, nimbleness: 3 },
    { grit: 1, wits: 3, heart: 3, nimbleness: 1 },
  ];
}
