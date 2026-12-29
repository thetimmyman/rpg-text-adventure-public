/**
 * Journey levels: the generated levels after chapter two in a Last Lantern
 * campaign. Each one is a stretch of the road with a known, checkable shape:
 *
 *   arrival (where the level opens; callbacks to the last level wait here)
 *     -> the predicament's site (on the main route: the way on leaves from it)
 *     -> onward (the level's lead, which ends the level)
 *
 * plus, in some slots, a short side path to a secondary encounter. As with
 * chapter two, a model (or the deterministic fixture writer below) supplies
 * only a draft: a title, an opening, two places and an opportunity line. The
 * predicament comes from the catalog (src/game/predicaments), never the draft.
 */
import { z } from 'zod';
import { evaluate } from './engine';
import type { AffordanceDef, CampaignState, ChapterPlan, CharacterDef, Effect, FeatureDef, ItemDef, LocationDef, Provenance, Season } from './schema';
import { SCHEMA_VERSION } from './schema';
import { protagonistFacts, renderDeep, type Protagonist } from './protagonist';
import { workingNamesIn } from './powers';
import { wrenEpithetIn, wrongPronounFor } from './pronouns';
import { carriedRegionalReputation, carriedTechniques } from './loadouts';
import { goreIn, realWorldNameIn, worldWordProblem } from './worldWords';
import { compileOnwardBeat } from './onward';
import { derivedAge, derivedCastAges, timelineOf } from './timeline';
import type { Region, StoryPhase } from './predicaments/schema';

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------
/** The weather a level's own content carries (the realized encounter's site, roles and arrival). */
export interface EncounterWeather {
  /** The site, a role or the arrival text gives wind. */
  wind: boolean;
  /** The text gives rain, drizzle, a rising river or flood water. */
  wet: boolean;
  /** The text gives active falling rain, drizzle, downpour or sleet (distinct from a rising river). */
  rain?: boolean;
  /** The text gives active frost, snow, sleet or freezing air. */
  cold?: boolean;
}

export interface JourneyFacts {
  kind: 'journey';
  ordinal: number;
  region: Region;
  phase: StoryPhase;
  /** The last level the campaign plays: its lead closes the road for now. */
  final: boolean;
  /** Companions on the road (they came through and are still present). */
  companions: ('liss' | 'wren' | 'waykeeper')[];
  /** How the last level ended, in its own words. */
  previous: string;
  hostHostile: boolean;
  hollowHostile: boolean;
  protagonist: Protagonist;
  /** Derived age when timeline is set (defaults to the prologue baseline, 12, when absent). */
  age?: number;
  /** Current internal act (1 prologue, 2 Act I, 3 Act II) when the timeline has advanced past the prologue. */
  act?: number;
  /** Derived mortal cast ages when the timeline has advanced past the prologue. */
  castAges?: { aren: number; liss: number; wren: number; mara: number; tovin: number };
  /** Focus choices recorded across act transitions. */
  interActChoices?: string[];
  /** Whether anyone on the road carries the stormglass shard (from some endings of The Last Lantern). */
  carriesShard?: boolean;
  /** Permanent mortal techniques learned across earlier chapters (L3-3). */
  learnedTechniques?: string[];
  /** Qualitative regional impressions carried forward separately from patron standing. */
  regionalStanding?: { region: string; standing: number; tags: string[] }[];
  /** Recorded patron severances carried forward as mortal growth evidence. */
  severanceMarks?: string[];
  /** The last level's onward place by name: the only place Aren has just left. Set by the level writer from the stored road. */
  cameFrom?: string;
  /** Every place of the earlier levels, by name (cameFrom included). Aren is not coming from any of them but cameFrom. */
  earlierPlaces?: string[];
  /** The land of each earlier level, oldest first. */
  earlierRegions?: Region[];
  /** Distinctive phrases of the earlier levels' openings, so this stretch does not repeat them. */
  earlierPhrases?: string[];
  /** The first words of the earlier levels' openings, names included, so this stretch cannot begin the same way. */
  earlierFrames?: string[];
  /** Optional opening of the previous level, when known, to avoid repeating a ground-underfoot opener. */
  lastOpening?: string;
  /** The realized encounter's own weather, read from its site, roles and arrival text. Absent when none is known. */
  encounterWeather?: EncounterWeather;
  /** Weather carried over from the previous stretch of road, so the next stretch does not jump to parched drought overnight. */
  previousWeather?: EncounterWeather;
  /** The campaign's current season (defaults to autumn for Act I on the Lowland Road). */
  season?: Season;
  /** Optional scene people on this stretch, by name, so an epithet or pronoun after them is not pinned on Wren. */
  people?: string[];
  /** Place and role names the level's own encounters already carry, so arrival and onward do not reuse them. */
  encounterNames?: string[];
}

const HERE = ['present', 'safe', 'wounded'];
const COMPANIONS = ['liss', 'wren', 'waykeeper'] as const;

/**
 * Whether a companion walks with Aren: the one answer the Ledger, the replies, the narration checks and the openings
 * all read. They are still with the party (present, safe or wounded), and Wren has not refused and stayed refused.
 * `onTheRoad` is true on a road level, where every such companion keeps pace wherever Aren goes. In chapter two (false)
 * the party is still at the river: Wren walks with Aren once Wren has joined (`wren-joins`), the Waykeeper once the
 * river is crossed (it follows the survivors over and on), and Liss stays where the state stores her.
 */
export function travelsWith(s: CampaignState, id: string, onTheRoad = true): boolean {
  if (!HERE.includes(s.characters[id]?.status ?? 'unknown')) return false;
  if (id === 'wren') return Boolean(s.flags['wren-joins']) || (onTheRoad && !s.flags['wren-refused']);
  if (id === 'waykeeper') return onTheRoad || Boolean(s.flags.crossed);
  return id === 'liss' && onTheRoad;
}

export const companionsOf = (s: CampaignState): JourneyFacts['companions'] =>
  COMPANIONS.filter((id) => travelsWith(s, id));

export function journeyFacts(s: CampaignState, ordinal: number, slot: { region: Region; phase: StoryPhase }, final: boolean): JourneyFacts {
  const learned = carriedTechniques(s);
  const regional = carriedRegionalReputation(s);
  const marks = s.growth?.severanceMarks ?? [];
  const interActChoices = s.growth?.interActChoices ?? [];
  const tl = timelineOf(s);
  const aged = Boolean(s.timeline && (tl.act > 1 || tl.elapsedYears > 0));
  return {
    kind: 'journey',
    ordinal,
    region: slot.region,
    phase: slot.phase,
    final,
    companions: companionsOf(s),
    previous: s.history[s.history.length - 1]?.summary ?? '',
    hostHostile: Boolean(s.factions.host?.hostile),
    hollowHostile: Boolean(s.factions.hollow?.hostile),
    protagonist: s.protagonist,
    season: tl.season,
    ...(s.timeline ? { age: derivedAge(s) } : {}),
    ...(aged ? { act: tl.act, castAges: derivedCastAges(s) } : {}),
    ...(interActChoices.length ? { interActChoices: [...interActChoices] } : {}),
    carriesShard: Object.values(s.inventory).some((held) => held?.includes('stormglass-shard')),
    ...(learned.length ? { learnedTechniques: learned } : {}),
    ...(regional.length ? { regionalStanding: regional } : {}),
    ...(marks.length ? { severanceMarks: [...marks] } : {}),
  };
}

const NAMES = { liss: 'Liss', wren: 'Wren', waykeeper: 'the Brass Waykeeper' } as const;

/**
 * The one companion the opening may feature: rotated level by level among the companions who travel with Aren, so no
 * single companion (Liss, in ten playtest openings) is named every time and Wren is never left out.
 */
export function featuredCompanion(f: Pick<JourneyFacts, 'companions' | 'ordinal'>): JourneyFacts['companions'][number] | undefined {
  const len = f.companions.length;
  if (len === 0) return undefined;
  return f.companions[(((f.ordinal - 2) % len) + len) % len];
}

/** Plain-language fact sheet for the level writer. True statements only. */
export function journeyFactSheet(f: JourneyFacts): string[] {
  const out = [...protagonistFacts(f.protagonist, undefined, f.age ?? 12)];
  out.push('Highcairn fell to a storm that moved against the wind. The survivors are on the Lowland Road west toward Varrow, with the mountains and the storm behind them in the east.');
  out.push('Varrow is a walled market town and river port far ahead on the Lowland Road: a place, never a person, and never a stop on this stretch.');
  out.push('Corvan was left behind at the gate. Nobody knows what became of him. Never say he is dead, alive, found or returned.');
  if (f.previous) out.push(`How the last stretch of road ended: ${f.previous}`);
  const featured = featuredCompanion(f);
  out.push(f.companions.length
    ? `On the road with Aren: ${f.companions.map((c) => NAMES[c]).join(', ')}. If the opening names a companion at all, make it ${NAMES[featured!]}; do not name the others.`
    : 'Aren travels with the survivors; none of Aren\'s close companions is at Aren\'s side.');
  out.push('Liss mends lamps and carries no weapon; nobody in the company carries one either.');
  // A playtest had a companion hold a lantern the story never gave (a broken lantern in Liss's hands): say what Aren
  // carries, and that nobody else holds anything of Aren's.
  out.push('What Aren carries is Aren\'s alone: no companion holds a lantern, the shard, a carrier or anything else of Aren\'s. Liss may check a brass hinge, a pin or a small file from her trade.');
  if (f.cameFrom) out.push(`Aren has just left ${f.cameFrom}. That is a name only, not a place to describe: it is not here. Do not mention what Aren left behind, do not carry anything of it into this stretch, and do not compare this land with any other.`);
  out.push(`This stretch of road runs through ${REGION_WORDS[f.region]}. Describe this land on its own terms: its own ground, weather and names, with no comparison to any other stretch of road.`);
  if (f.region === 'town') out.push('Aren arrives at the town\'s edge or in its streets: the arrival place is part of the market town, not open country outside it.');
  // A playtest opening said "there is no wind" and then had wind, and another said "no wind to stir the surface" in its
  // opening while a place said "Wind hisses": the weather is one thing for the whole level. A playtest 15 opening also
  // said the air was still beside a realized site in rain with a rising river, so the encounter's own weather is told.
  if (f.encounterWeather?.wind) out.push('A place on this stretch has wind in its own words: the opening may not say there is no wind, or that the air is still.');
  if (f.encounterWeather?.wet) out.push('A place on this stretch has rain or rising water: the opening may not say the air is still or the water unmoving.');
  if (f.encounterWeather?.rain) out.push('A place on this stretch stands in rain or drizzle: keep the sky wet or overcast, never cloudless bright sun or parched dust.');
  if (f.encounterWeather?.cold) out.push('A place on this stretch stands in frost or snow: keep the air cold, never warm or balmy weather.');
  const season = f.season ?? 'autumn';
  if (season === 'autumn') {
    out.push('It is autumn on the Lowland Road: cool air, mist, rain, pale or low sun and early frost are in season; never midsummer heat, blazing summer sun or parched drought.');
  } else if (season === 'winter') {
    out.push('It is winter on the Lowland Road: cold air, frost, snow, sleet and short pale days; never summer sun, heat or warm air.');
  } else if (season === 'spring') {
    out.push('It is spring on the Lowland Road: cool rain, mud, thaw, green shoots and brisk wind are in season; never midwinter snow or parched midsummer drought.');
  } else if (season === 'summer') {
    out.push('It is summer on the Lowland Road: long warm days, dry roads, sudden showers and high green hedges are in season; never winter snow or ice.');
  }
  if (f.castAges && f.companions.length) {
    const agedNotes: string[] = [];
    if (f.companions.includes('liss')) agedNotes.push(`Liss is ${f.castAges.liss}`);
    if (f.companions.includes('wren')) agedNotes.push(`Wren is ${f.castAges.wren}`);
    if (f.companions.includes('waykeeper')) agedNotes.push('the Brass Waykeeper is unchanged by the passing years');
    if (agedNotes.length) out.push(`With the passing years: ${agedNotes.join('; ')}.`);
  }
  if (f.interActChoices?.length) {
    out.push(`Between acts, Aren spent the passing years on: ${f.interActChoices.map((c) => c.replace(/-/g, ' ')).join(', ')}.`);
  }
  out.push('The weather is one thing for the whole stretch: if there is no wind, no place in the level has wind either, and if wind blows, it blows everywhere. Do not mention wind unless it matters to the scene, and never open on how still the air is.');
  if ((f.earlierRegions ?? []).includes(f.region)) out.push('An earlier stretch was this same kind of land: find a different face of it than before.');
  if (f.region === 'marsh' && (f.earlierRegions ?? []).includes('river')) {
    // A marsh level followed a river level in a playtest and opened in reed and fen again: name the difference plainly.
    out.push("An earlier stretch was river country: this one is the fen's own, with alder and black water, not reeds beside a ford.");
  }
  if (f.lastOpening === undefined || UNDERFOOT_OPENING.test(sentences(f.lastOpening.trim())[0] ?? '')) {
    // The model cannot see the last opening, so "if the last level did" would leave it guessing: say it plainly.
    out.push('Do not open on the ground underfoot or on what is on Aren\'s boots: earlier levels have opened that way.');
  }
  if (f.earlierPhrases?.length) {
    // A real campaign repeated "a sky the color of old pewter" at two levels. The phrases are not listed (a small model
    // copies what it is shown); a draft that repeats one is refused, with the phrase named.
    out.push('Earlier stretches of this road had their own openings: describe this land in fresh words, not a sky, a light or a smell said the way an earlier stretch said it.');
  }
  if (f.earlierFrames?.length) {
    // Four levels of one playtest opened "The Lowland Road narrows ...": the first words are not listed either.
    out.push('Do not begin this stretch the way an earlier stretch began: open on something of this land itself, not the same first words as before.');
  }
  out.push('Every place name must agree with its land: no "Dust" or "Dry" for a steaming or muddy place, no "Marsh" or "Mire" off the marsh.');
  out.push('The onward place is reached after this stretch\'s own scenes, not straight from the arrival: describe it on its own, without opening by ending or continuing the arrival.');
  out.push(STORM_PAST_FACT);
  if (f.learnedTechniques?.length) out.push(`Practical mortal craft Aren has learned: ${f.learnedTechniques.map((t) => t.replace(/-/g, ' ')).join(', ')}.`);
  if (f.severanceMarks?.length) out.push('Aren once put down a borrowed gift and kept walking on mortal footing.');
  if (f.hostHostile) out.push('Those above are hostile to Aren now.');
  if (f.hollowHostile) out.push('Those below are hostile to Aren now.');
  return out;
}

const UNDERFOOT_OPENING = /\bunderfoot\b|\b(?:boots?|soles?|footprints?)\b|\bthe\s+ground\s+(?:is|feels|gives|turns|softens|hardens|beneath|under)\b|\b(?:mud|silt|clay|gravel|dust)\s+(?:clings?|sticks?|sucks?|crunches?|coats?|cakes?)\b/i;

/** What the new way-mark says, in the words cut into it. The miles fall as the levels go by (chapter two's mark says twelve). */
const LEAGUE_WORDS = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'ELEVEN', 'TWELVE'];
/** One way-mark per level, chosen by ordinal so no two stretches of a campaign show the same wording. */
const WAY_MARKS: ((words: string) => string)[] = [
  (words) => `The old marks are worn, but one line is cut fresh and deep: "VARROW, ${words} LEAGUES." An arrow under it points west along the Lowland Road.`,
  (words) => `Most of the old cuts are weathered grey. One is still sharp: "VARROW, ${words} LEAGUES." Beside it, a rough arrow points the way west.`,
  (words) => `A new cut stands out among the old scratches: "VARROW, ${words} LEAGUES." Under the letters, an arrow has been drawn the way the road goes.`,
  (words) => `Many old marks crowd this marker. The newest is plain: "VARROW, ${words} LEAGUES," with a rough arrow pointing on.`,
  (words) => `This mark has been cut twice, the second time deeper: "VARROW, ${words} LEAGUES." An arrow below it leans west with the weather.`,
  (words) => `The last of the old cuts has been freshened: "VARROW, ${words} LEAGUES." The arrow beneath it is deep enough to hold the rain.`,
];

export function wayMarkText(ordinal: number, final: boolean, face?: string): string {
  const leagues = Math.max(1, 12 - 2 * (ordinal - 1));
  const words = LEAGUE_WORDS[Math.min(leagues, LEAGUE_WORDS.length) - 1]!;
  const mark = WAY_MARKS[(Math.max(1, ordinal) - 1) % WAY_MARKS.length]!(words);
  const body = final ? `${mark} Past it the Lowland Road runs on west, open and empty, with the storm far behind in the east.` : mark;
  // The fallback names the mark's own material, so a reader hears which post they are reading (a playtest's rules text
  // read the same on a weathered oak post as on a stone). The wording above stays material-free for a mark of any kind.
  return face ? `${body} The old marks are cut into ${face}.` : body;
}

/** The closing beat of the last level: the threads the campaign opened, then Varrow ahead and the walking on. */
export function finalClosingText(f: Pick<JourneyFacts, 'companions' | 'carriesShard'>): string {
  const names = f.companions.map((c) => NAMES[c]);
  const company = names.length === 0
    ? 'None of your close companions is beside you, but the survivors walk on with you.'
    : names.length === 1
      ? `${names[0]} is still with you.`
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are still with you.`;
  const parts = [
    'You glance back once, east to the gate where Corvan was left, and then ahead again.',
    ...(f.carriesShard ? ['You still carry the stormglass shard, cold as ever, and whatever made it lies back in the east.'] : []),
    company,
    'Ahead along the Lowland Road west, with the storm far behind in the east, Varrow is close now.',
    'Then you walk on.',
  ];
  return parts.join(' ');
}

const REGION_NAME: Record<Region, string> = {
  river: 'river country', farmland: 'farm country', wood: 'woodland', marsh: 'marsh and fen', highland: 'high moorland', town: 'a market town',
};

const STORM_PAST_FACT = 'The storm is long gone. It may be remembered in a few words, but no storm is in the sky now: no lightning, thunder, gale, ozone, black grit, hissing rain or green-and-silver light, and nothing the storm is still doing.';

const REGION_WORDS: Record<Region, string> = {
  river: 'river country: fords, ferries, gravel bars and willow banks, with no causeways or fen',
  farmland: 'farm country, hedged fields and walled orchards',
  wood: 'old woodland, deep and green',
  marsh: 'marsh and fen, causeways, flood-banks and still water',
  highland: 'high moorland, cairns and wind',
  town: 'a market town on the Lowland Road',
};

/**
 * One way-mark face per land, recorded in the level's lead text and facts so the narrator never invents a different
 * material for the same mark (a playtest called one mark a stone, a post and a board within a single level).
 */
export const MARK_FACE: Record<Region, string> = {
  river: 'a stone post',
  farmland: 'a stone',
  wood: 'an oak post',
  marsh: 'a pine post',
  highland: 'a cairn stone',
  town: 'a stone',
};

// ---------------------------------------------------------------------------
// Draft: the only part a model writes
// ---------------------------------------------------------------------------
const Place = z.object({ name: z.string().min(3).max(40), description: z.string().min(60).max(700) }).strict();

export const JourneyDraft = z.object({
  title: z.string().min(3).max(60),
  opening: z.string().min(200).max(2000),
  arrival: Place,
  onward: Place,
  opportunity: z.string().min(30).max(320),
}).strict();
export type JourneyDraft = z.infer<typeof JourneyDraft>;

export const journeyDraftJsonSchema = {
  type: 'object', additionalProperties: false, required: ['title', 'opening', 'arrival', 'onward', 'opportunity'],
  properties: {
    title: { type: 'string' },
    opening: { type: 'string' },
    arrival: { type: 'object', additionalProperties: false, required: ['name', 'description'], properties: { name: { type: 'string' }, description: { type: 'string' } } },
    onward: { type: 'object', additionalProperties: false, required: ['name', 'description'], properties: { name: { type: 'string' }, description: { type: 'string' } } },
    opportunity: { type: 'string' },
  },
} as const;

const CANON_PLACES = /\b(highcairn|courtyard|workshop|cistern|gatehouse|old bell|lower ward|lantern yard)\b/i;
export const BEYOND_PLACES = /\b(varrow|amber cloister|procession orchard|grace table|saltings|high passage|reliquary|votive way)\b/i;
const normPlace = (n: string) => n.trim().replace(/^the\s+/i, '').replace(/’/g, "'").replace(/\s+/g, ' ').toLowerCase();

const PLACE_NAME_WORDS = new Set(('the a an of old little new great big high low upper lower north south east west long short wide narrow dark deep grey gray green red black '
  + 'white ford bridge crossing bend hollow ridge hill hills thicket gorge wood woods road lane path way street step steps gate gates arch landing reach fen marsh '
  + 'moor mere dale vale glen field fields stone stones water well mill hall house cairn mound rise rest end head foot').split(' '));
const distinctivePlaceWord = (name: string) => (name.toLowerCase().match(/[a-z]+/g) ?? []).find((w) => w.length >= 4 && !PLACE_NAME_WORDS.has(w));
function sharesPlaceStem(x: string, w: string): boolean {
  if (Math.min(x.length, w.length) < 5 || x.slice(0, 5) !== w.slice(0, 5)) return false;
  if (PLACE_NAME_WORDS.has(x.slice(0, 5))) return false;
  let apart = Math.abs(x.length - w.length);
  for (let i = 0; i < Math.min(x.length, w.length); i += 1) if (x[i] !== w[i]) apart += 1;
  return apart < 4;
}
function encounterNameClash(name: string, used: readonly string[]): { other: string; word: string; otherWord: string } | undefined {
  const w = distinctivePlaceWord(name);
  if (!w) return undefined;
  for (const u of used) {
    const x = distinctivePlaceWord(u);
    if (x && (x === w || sharesPlaceStem(x, w))) return { other: u, word: w, otherWord: x };
  }
  return undefined;
}

/** Problems with a draft for these facts; empty when it may be compiled. */
export function journeyDraftProblems(d: JourneyDraft, f: JourneyFacts, opts?: { soft?: boolean }): string[] {
  const out: string[] = [];
  const all = [d.title, d.opening, d.arrival.name, d.arrival.description, d.onward.name, d.onward.description, d.opportunity].join('\n');
  for (const n of [d.title, d.arrival.name, d.onward.name]) {
    const real = realWorldNameIn(n);
    if (CANON_PLACES.test(n)) out.push(`"${n}" reuses a prologue place`);
    else if (/\bvarrow\b/i.test(n)) out.push(`"${n}" uses Varrow: Varrow is the destination far ahead, not a stop or title on this stretch`);
    else if (BEYOND_PLACES.test(n)) out.push(`"${n}" reuses a canon place beyond the bridge: give this stretch its own local name`);
    else if (real) out.push(`"${n}" names a real place or legend of our world (${real}): give this stretch its own invented name`);
  }
  if (normPlace(d.arrival.name) === normPlace(d.onward.name)) out.push('the two places have the same name');
  if (f.encounterNames?.length) {
    const takenHere = new Map(f.encounterNames.map((u) => [normPlace(u), u] as const));
    for (const n of [d.arrival.name, d.onward.name]) {
      const exact = takenHere.get(normPlace(n));
      if (exact) {
        out.push(`"${n}" is already used on this stretch ("${exact}"): give each place its own name`);
        continue;
      }
      const clash = encounterNameClash(n, f.encounterNames);
      if (clash) {
        const shared = clash.word === clash.otherWord
          ? `shares the word "${clash.word}" with "${clash.other}"`
          : `shares the word stem "${clash.word.slice(0, 5)}" ("${clash.word}" / "${clash.otherWord}") with "${clash.other}"`;
        out.push(`"${n}" ${shared}, already on this stretch: choose a name with a different main word`);
      }
    }
  }
  const titleKey = normPlace(d.title);
  for (const n of [d.arrival.name, d.onward.name]) {
    if (titleKey && titleKey === normPlace(n)) {
      out.push(`the title "${d.title}" is the same as the place "${n}": give the stretch its own title, not either place's name`);
      break;
    }
  }
  // A place the draft itself calls "the Hollow ..." is a place, not the powers' working name (as chapter 2 reads it).
  const names = workingNamesIn(all, [d.arrival.name, d.onward.name]);
  if (names.length) out.push(`names the powers (${names.join(', ')})`);
  if (/\bAren\b/.test(all)) out.push('names Aren; Aren is "you"');
  if (/\bCorvan\b[^.]*\b(dead|died|alive|found|returned|safe)\b/i.test(all)) out.push('decides Corvan\'s fate');
  for (const c of ['liss', 'wren', 'waykeeper'] as const) {
    const named = c === 'waykeeper' ? /\bWaykeeper\b/i : new RegExp(`\\b${NAMES[c]}\\b`);
    if (named.test(all) && !f.companions.includes(c)) out.push(`${NAMES[c]} is not on the road`);
  }
  const others = [...f.companions.map((c) => NAMES[c]), ...(f.people ?? [])];
  const wrong = wrongPronounFor(all, false, f.protagonist.sex, others);
  if (wrong) out.push(`wrong pronoun for ${wrong}`);
  for (const part of [d.opening, d.arrival.description, d.onward.description, d.opportunity]) {
    const epithet = wrenEpithetIn(part, others);
    if (epithet) { out.push(epithet); break; }
  }
  // The road runs west to Varrow. A stretch that sends the road, the way on or Aren's travel north, south or east is
  // refused on every attempt (the same helper reads chapter two's draft).
  const wrongWay = wrongWayProblem([d.opening, d.arrival.description, d.onward.description, d.opportunity].join('\n'));
  if (wrongWay) out.push(`"${wrongWay}": the road runs on west to Varrow, with the storm and the mountains behind in the east; keep the way on pointing west`);
  // The prose guide lists stormglass among the storm's details, and a writer took it for something Aren carries.
  out.push(...roadProblems(d, f, opts?.soft !== false));
  if (!f.carriesShard && /\bstormglass\b/i.test(all)) out.push('mentions stormglass, which nobody on the road carries: leave it out');
  return out;
}

// Canon: the road runs west to Varrow, with the storm and the mountains behind, to the east. West is the only way on;
// north, south and east are never how the road, the way on or Aren's own travel goes. Shared by chapter two's checker.
/** The three directions the way on is never sent: west is the one way to Varrow. */
const WRONG_DIRECTION = String.raw`(?:north|south|east)(?:ern|ward|wards)?`;
/** The direction as an adverb only: "the road runs along the eastern bank" names a bank, not the way the road goes. */
const WRONG_HEADING = String.raw`(?:north|south|east)(?:ward|wards)?`;
/** A road or the way on by any of its ordinary names (the bare compass noun follows in a separate pattern). */
const ROAD_WORD = String.raw`(?:road|way|track|path|lane|route|trail|highway|street|causeway|byway|broadway)`;
/** What a road does as it lies or goes on. */
const ROAD_MOTION = String.raw`(?:turns?|turned|runs?|ran|goes?|went|leads?|led|heads?|headed|winds?|wound|bends?|bent|curves?|curved|points?|pointed|li(?:es|e)|lay|continues?|continued|opens?|opened|stretches?|stretched|carries?|carried|comes?|came|reaches?|reached|sweeps?|swept|climbs?|climbed|drops?|dropped|falls?|fell|forks?|forked|branches?|branched|wanders?|wandered|meanders?|meandered|trends?|trended)`;
/** How Aren or the company goes on. */
const TRAVEL_MOTION = String.raw`(?:walk(?:s|ed|ing)?|go(?:es|ing)?|went|head(?:s|ed|ing)?|travel(?:s|led|ling|ing)?|march(?:es|ed|ing)?|rid(?:e|es|ing|den)?|mov(?:e|es|ed|ing)?|continu(?:e|es|ed|ing)?|set(?:s|ting)?\s+(?:out|off)|strik(?:e|es|ing)|struck|follow(?:s|ed|ing)?|mak(?:e|es|ing)?\s+(?:for|toward|towards))`;
/** A subjectless gerund of travel ("heading north along the track"): narrow, so a river doing its own thing passes. */
const TRAVEL_GERUND = String.raw`(?:walking|going|heading|travell?ing|marching|riding|moving|continuing|making\s+(?:for|toward|towards))`;
/** What the road or the way on is, before the wrong direction: motion, a small adverb, or an article. */
const ROAD_LEAD = String.raw`(?:${ROAD_MOTION}|on|ahead|away|along|out|off|further|onward|ever|now|still|then|the|a|an)`;
/** A name of country or weather that runs its own direction, not the road's ("a river or a wind running south"). */
const NATURE_SUBJECT = String.raw`(?<!\b(?:river|stream|water|waters|current|tide|wind|gale|rain|cloud|clouds|mist|fog|smoke)\s)`;
/** What happens to a road that is said to end, or be lost, in a direction. */
const ROAD_ENDS = String.raw`(?:swallowed|lost|hidden|vanish(?:es|ed)?|disappear(?:s|ed)?|fad(?:es|ed)|ends?|ended|dwindles?|dwindled|peters?\s+out|petered\s+out|dies|died|runs\s+out|ran\s+out|swallows|eaten|devoured|taken)`;
/** Text within one clause of a road that ends, never crossing a word that puts the road behind or names another thing in the east. */
const ROAD_SPAN = String.raw`(?:(?!\b(?:behind|back|west|westward|storm|mountains?|peaks?|fortress|came|left|with|and|but|while)\b)[^.!?;])`;
const ROAD_SPAN_TIGHT = String.raw`(?:(?!\b(?:behind|back|west|westward|storm|mountains?|peaks?|fortress|came|left|with|and|but|while)\b)[^.!?;,])`;
const WRONG_WAY_PATTERNS: RegExp[] = [
  // "the south road", "an eastward track"
  // ... but "in the east lane" is a street of the town, a place, not the way on.
  new RegExp(String.raw`(?<!\b(?:in|on|at|off|near|from)\s+the\s)(?<!\b(?:in|on|at|off|near|from)\s+an?\s)\b${WRONG_DIRECTION}[\s-]+${ROAD_WORD}\b(?!\s+of\b)`, 'i'),
  // "the road south", "the way on to the north", "the track runs east", "the path curves north"
  new RegExp(String.raw`\b${ROAD_WORD}\b(?:\s+${ROAD_LEAD}){0,3}?\s*(?:in(?:to)?\s+the\s+|to\s+the\s+|toward(?:s)?\s+the\s+)?${WRONG_HEADING}\b(?!\s+of\b)`, 'i'),
  // "we walk east", "you head north", "the company travels south"
  new RegExp(String.raw`\b(?:we|you|i|aren|the\s+(?:company|survivors|line|party|group|column|others))\b[^.!?]{0,12}?\b${TRAVEL_MOTION}\b[^.!?]{0,25}?\b${WRONG_HEADING}\b(?!\s+of\b)`, 'i'),
  // "heading north along the track", "walking east"
  // Only a gerund that opens a clause: "two carters heading east" is other people on the road, not Aren's way on.
  new RegExp(String.raw`(?:^|[.!?,;:—–(\n"“‘]\s*|\b(?:and|then|while|before|after)\s+)${NATURE_SUBJECT}\b${TRAVEL_GERUND}\b[^.!?]{0,25}?\b${WRONG_HEADING}\b(?!\s+of\b)`, 'i'),
  // "The wood road ends here, swallowed by the beeches to the east": the road is said to end or be lost out east. The
  // direction must close the same clause, with no storm, mountains or "behind" between: the road behind is east.
  new RegExp(String.raw`\b${ROAD_WORD}\b${ROAD_SPAN}{0,50}?\b${ROAD_ENDS}\b${ROAD_SPAN_TIGHT}{0,30}?\b(?:(?:in|to|on|into|toward|towards|by)\s+the\s+)?${WRONG_HEADING}\b(?!\s+of\b)`, 'i'),
];

/**
 * The road runs west to Varrow, with the storm and the mountains behind, to the east. This reads a level's own prose
 * for wording that sends the road or the way on, or Aren's own travel, north, south or east, and returns the offending
 * phrase. Left alone: the storm or the mountains in the east; "back east" and "far behind in the east" (a place behind,
 * not a way on); the stormglass shard pointing or humming east toward them; and a river or a wind running south (country,
 * not the road). "West" is never read. Shared by chapter two's checker and the road-level checker.
 */
export function wrongWayProblem(text: string): string | undefined {
  for (const rx of WRONG_WAY_PATTERNS) {
    const m = rx.exec(text);
    if (!m) continue;
    // "back east" is the country behind, not the way on: whichever verb carries it, it is not read.
    if (/\bback\b[^.!?]{0,8}?\b(?:north|south|east)\b/i.test(m[0])) continue;
    // A look is not a way on: "you turn your head east", "you follow Wren's gaze east toward the mountains".
    if (/\b(?:(?:your|his|her|its|their|the|a)\s+head|gaze|glance|eyes?|stare|look)\b/i.test(m[0])) continue;
    return m[0].trim();
  }
  return undefined;
}

// The storm is long past by the road levels: it may be remembered, but nothing of it is in the sky.
const STORM_PRESENT = /\bozone\b|\bstorm-?light\b|green[\s-]+and[\s-]+silver|\b(?:lightning|thunder|gale)\s+(?:flash|fork|crack|crackle|rumble|roll|boom|grumble|mutter|blow|pull|tug|tear|howl|whip|rake|pluck|snatch|stab|flicker|split|light|lights|thread|threads)(?:s|es)?\b|\b(?:thread|flash|fork|bolt)s?\s+of\s+lightning\s+(?:cross|split|light|fork|flash|flicker|stab|crack)\w*|\bstorm\s+(?:rages|raging|roars|howls|howling|rumbles|rolls\s+over|crackles|breaks|brews|builds|is\s+(?:here|upon|over\s+(?:you|us|the)|near|close|coming|rising|raging))\b|\bstorm\b[^.!?]{0,20}\b(?:overhead|above|in the sky)\b/i;
const MARSH_WORDS = /\b(?:marsh(?:es|y)?|fens?|bogs?|bogland|mires?|swamps?|quagmire|sucking\s+(?:mud|grip))\b/i;
// River country is its own land: a stretch of it is not the fen (causeways, reeds, black water), and a playtest had a
// river level open as a causeway through marshland.
const RIVER_ALIEN = /\b(?:causeways?|reeds?|reedy|fenland|fens?)\b/i;
// The company carries no arms: Liss mends lamps, Wren and the Waykeeper carry nothing to fight with.
const WEAPON_ON_COMPANION = /\b(?:hilt|dagger|sword|scabbard)\b|\bknife\s+(?:at|on|in)\s+(?:her|his|their|its|the)\s+belt\b|\bhands?\b[^.!?;]{0,30}?\b(?:on|to|upon)\s+(?:the|her|his|their|its)\s+knife\b/i;
const DRY_NAME = /\b(?:dust|dusty|dry|parched|arid|sandy|dunes?|cinders?)\b/i;
const WET_LAND = /\bsteam\w*\s+(?:ground|earth|vents?|pools?|springs?|stones?|soil)|\bsteam\s+(?:rises|curls|drifts|hangs|clouds)|\b(?:mud|muddy|marsh(?:es|y)?|fens?|bogs?|mires?|swamps?|sodden)\b/i;
// Aren comes from a place when the sentence says so: a leaving word before the name, or the place spitting Aren out or lying behind.
const LEFT_BEFORE = /(?:\b(?:left|leave|leaves|leaving|out\s+of|away\s+from|came\s+from|come|comes\s+from|from|emerge[sd]?\s+from|through|past)\s+(?:\w+\s+){0,2})$/i;
const LEFT_AFTER = /^\s*(?:spits?|spat|lets|releases|(?:lies|falls|fades|shrinks)\s+behind|(?:is|are)\s+(?:now\s+)?behind\s+you|\w+\s+behind\s+you)/i;
const LEFT_WORDS = { test: (before: string, after: string) => LEFT_BEFORE.test(before) || LEFT_AFTER.test(after) };
// The opening drags the place left along: what it left on Aren, a comparison with the land behind, the last place
// planted behind Aren ("leaving the square behind"), or the land left falling away ("the lowlands have fallen away").
export const DRAGGED_LEFT = new RegExp([
  String.raw`\b(?:mud|dust|silt|grit|smell|scent|salt|ash|damp|chill|reek|stink|muck|mire|taste|memory)\s+of\b[^.;!?]*?\b(?:clings?|clinging|lingers?|lingering)\s+(?:still\s+)?(?:to|on|in)\s+your\b`,
  String.raw`\b(?:still|yet)\s+(?:clings?|clinging|lingers?|lingering)\s+(?:to|on|in)\s+your\b`,
  String.raw`\bleft\s+behind\s+you\b`,
  String.raw`\byou(?:'ve|\s+have)?\s+left\s+behind\b`,
  String.raw`\b(?:the|that)\s+(?:[\w-]+\s+){1,2}you(?:'ve|\s+have)?\s+left\b`,
  // A place left behind, in an active leaving ("leaving the square behind", "you leave the channel behind"). A person
  // left behind ("Corvan was left behind at the gate") has no determiner between the verb and "behind", so it passes, and
  // what Aren owns ("you leave your pack behind the bench") is no place.
  String.raw`\b(?:leav(?:e|es|ing)|left)\s+(?:the|a|an|its|his|her|their|this|that|these|those)\b[^.;!?]{0,35}?\bbehind\b`,
  // The land left falling away: only a broad-land subject ("the lowlands have fallen away"), so "the road falls away
  // down the hill" passes; nor is a slope of this land ("the fields fall away steeply to the river") the land left.
  String.raw`\b(?:lowlands?|lands?|country|countryside|terrain|region|valley|flats?|fields?|plains?|heath|fenland|moorland|downs?|coast|shore|hills?|moors?|moor)\b[^.,;!?]{0,30}?\b(?:falls?|fell|fallen|falling)\s+away\b(?!\s+(?:to|toward|towards|into|down|below|beneath|under|on|in|from|either|steeply|sharply|gently|softly|westward|eastward|northward|southward))`,
  String.raw`\bunlike\s+the\s+(?:[\w-]+\s+)?(?:marsh|mud|moor|hills?|river|fen|ford|town|village|valley|woods?|forest|road|lands?|country|place|flats|reeds?|plain|heath|coast|shore)\b`,
  String.raw`\ba\s+(?:sharp|stark)\s+(?:change|contrast)\s+(?:from|to)\b`,
  String.raw`\bcontrast(?:s|ed|ing)?\b[^.!?;]{0,40}?\b(?:with|to|from)\s+the\b[^.!?;]{0,40}?\b(?:behind|left|back|before)\b`,
  String.raw`\b(?:road|way|track|path|lane|trail|causeway|you|we|the\s+(?:company|survivors|line|party))\b[^.!?;]{0,30}?\b(?:climbs?|climbing|climbed|rises?|rising|rose|comes?|coming|came|steps?|stepping|stepped|pulls?|pulling|pulled|lifts?|lifting|lifted|emerges?|emerging|emerged|winds?|winding|wound|leads?|leading|led)\s+out\s+of\s+(?:the|that|this)\s+(?:[\w-]+\s+){0,2}(?:mud|mire|muck|marsh(?:es)?|fens?|fenland|bogs?|swamps?|silt|clay|slurry|reeds?|flats?)\b`,
].join('|'), 'i');
// The last land changing into this one in the opening's opening words ("The marsh causeway gives way to packed mud",
// "trading the soft, damp earth of the lowlands for ..."). Read only the first two sentences of an opening: a later
// sentence may be an in-scene change (the track giving way to stones underfoot), which is not the place left being dragged in.
export const GIVES_WAY_TO = new RegExp([
  String.raw`\bgives?\s+way\s+to\b`,
  String.raw`\btrad(?:e|es|ed|ing)\s+(?:the|that|its)\b[^.!?;]{1,80}?\bfor\s+(?:the|a|an|bare|hard|dry|open|cold|steep|high|rough|stone|rock|heather|peat)\b`,
  String.raw`\b(?:ground|earth|soil|land|road|track|path|way|causeway)\s+(?:hardens?|softens?|shifts?|changes?|rises?)\s+from\s+(?:[\w,\s-]{0,30}?)\b(?:mud|mire|muck|marsh|fen|bog|swamp|silt|clay|peat|reeds?|lowlands?|river|wood|forest|moor|heath|field|meadow|sand)\w*\b[\w,\s-]{0,20}?\s+(?:to|into)\b`,
].join('|'), 'i');
const sentences = (t: string) => t.split(/(?<=[.!?])\s+|\n+/);
const escapeRe = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bare = (n: string) => n.replace(/^the\s+/i, '');
// Nobody lays a hand on Aren's shoulder or takes Aren's hand in an opening; Aren's own hands and weather stay allowed.
const TOUCHES_AREN = new RegExp([
  String.raw`(?<!\byour\s+(?:[\w-]+\s+){0,2})\b(?:hands?|arms?|palms?|fingers)\b[^.!?;:\n]{0,35}?\b(?:on|onto|upon|against|around|over|across)\s+your\s+(?:shoulders?|arms?|sleeves?|backs?|hands?|wrists?|elbows?|necks?|cheeks?|heads?|hair)\b`,
  String.raw`(?<!\byour\s+(?:[\w-]+\s+){0,2})\b(?:hands?|arms?|palms?|fingers|shoulders?|elbows?|sleeves?)\b[^.!?;:\n]{0,25}?\b(?:(?:into|in|through|against)\s+yours|brush(?:es|ing|ed)?\s+(?:lightly\s+|briefly\s+)?(?:against\s+)?(?:yours|your\s+(?:hands?|shoulders?|arms?|backs?|wrists?|sleeves?|elbows?)))\b`,
  String.raw`\b(?:Liss|Wren|Waykeeper|she|he)\s+(?:[\w-]+\s+){0,3}brush(?:es|ing|ed)?\s+(?:lightly\s+|briefly\s+)?(?:against\s+|past\s+)?your\s+(?:hands?|shoulders?|arms?|backs?|wrists?|sleeves?|elbows?)\b`,
  String.raw`(?<!\byour\s+(?:[\w-]+\s+){0,2})\barm\s+around\s+you\b`,
  String.raw`\b(?:takes|taking|took|holds|holding|held|clasps|clasping|squeezes|squeezing|pats|patting|ruffles|ruffling)\s+(?:hold\s+of\s+)?your\s+(?:hands?|shoulders?|arms?|backs?|wrists?|sleeves?|hair)\b`,
  String.raw`(?<!\b(?:wind|cold|chill|frost|damp|rain|breeze|air)\s+)\b(?:grips|gripping|grasps|grasping|nudges|nudging|taps|tapping)\s+your\s+(?:hands?|shoulders?|arms?|backs?|wrists?|sleeves?|elbows?)\b`,
].join('|'), 'i');

const ONWARD_CONTINUES_ARRIVAL = new RegExp([
  String.raw`^(?:The|This|That|Your)\s+(?:[\w'’-]+\s+){0,2}[\w'’-]+\s+(?:ends?|stops?|runs?\s+out|gives?\s+way|peters?\s+out|breaks?\s+off|comes?\s+to\s+an\s+end|spills?\s+out|opens?\s+out)\b`,
  String.raw`^(?:Further|Farther|A\s+(?:little|short\s+way|few\s+\w+|mile|half-mile)\s+(?:further|farther|on|ahead|beyond)|Just\s+(?:past|beyond)|(?:Past|Beyond|After|Leaving)\s+(?:it|this|that|them|the\s+arrival)|From\s+(?:here|there)|Continuing\b|Still\s+(?:on|along|following)\b)(?:\s+[\w'’-]+){0,3}`,
].join('|'), 'i');

// A road level is walked. An opening that has the road harden "under the wheels of the cart" or mud cling "to the wheels"
// gives Aren a cart; one that hands Aren reins, or a horse of Aren's own, does too. Carts and horses passing by (and
// stones worn by "cart wheels" or "wagon wheels") are the road's ordinary traffic.
const VEHICLE_IN_OPENING = /\b(?:the|your)\s+wheels\b|\bthe\s+(?:wheels|reins|axle|shafts)\s+of\s+(?:the|your)\s+(?:cart|wagon|wain|trap)\b|\byour\s+(?:cart|wagon|wain|horse|pony|mule|reins|wheels)\b|\b(?:hold|take\s+up|shake|flick|gather)\s+(?:the|your)\s+reins\b/i;

// Words that carry no picture on their own: a run of four words with two or more of anything else is a turn of phrase.
const PHRASE_STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'nor', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'from', 'with', 'as', 'into',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', 'this', 'that', 'these', 'those', 'there', 'here',
  'you', 'your', 'yours', 'he', 'she', 'they', 'him', 'her', 'his', 'hers', 'their', 'theirs', 'them', 'we', 'us', 'our',
  'not', 'no', 'so', 'than', 'then', 'when', 'while', 'where', 'which', 'who', 'whose', 'what', 'how', 'why', 'if',
  'all', 'some', 'any', 'each', 'both', 'few', 'more', 'most', 'very', 'only', 'just', 'still', 'yet', 'too', 'also', 'even',
  'like', 'before', 'after', 'past', 'along', 'across', 'between', 'among', 'through', 'over', 'under', 'above', 'below',
  'up', 'down', 'out', 'off', 'about', 'again', 'once', 'now', 'one', 'two', 'has', 'have', 'had', 'will', 'would',
]);

/**
 * Names that are never part of a repeated phrase: the companions and Aren. A later stretch may name them freely, so
 * "Wren walks beside you" is not a turn of phrase a later level must avoid. (The Lowland Road and Varrow are names
 * every stretch may use, left to the capital-letter rule below.)
 */
const PHRASE_NAMES = new Set(['liss', 'wren', 'waykeeper', 'aren']);

/**
 * Words that carry no picture of their own: a gram of only these is scenery borrowed from any opening, not a turn of
 * phrase (playtest 14 reported "carrying the scent of", "walks beside you", "the air hangs ..."). Kept short and plain,
 * so "the color of old pewter", "wet wool and woodsmoke" and "a soft emerald haze" still read as phrases.
 */
const FRAME_WORDS = new Set([
  'air', 'airs', 'breeze', 'gust', 'gusts', 'wind', 'winds', 'weather', 'sky', 'skies', 'light', 'shadow', 'shadows',
  'scent', 'scents', 'smell', 'smells', 'smelling', 'scented',
  'carry', 'carries', 'carrying', 'carried', 'hold', 'holds', 'holding', 'keeps', 'keep', 'keeping', 'kept',
  'walk', 'walks', 'walking', 'walked', 'step', 'steps', 'stepping', 'stride', 'strides',
  'beside', 'alongside', 'ahead', 'behind', 'still', 'quiet', 'quietly', 'slowly', 'softly', 'gently',
  'hang', 'hangs', 'hanging', 'hung', 'heavy', 'heavily',
  'pace', 'paces', 'paced', 'eye', 'eyes', 'gaze', 'gazes',
  'ground', 'land', 'lands', 'road', 'roads', 'way', 'ways', 'track', 'tracks', 'path', 'paths', 'lane', 'lanes',
  'country', 'landscape', 'view', 'distance',
  'open', 'opens', 'opening', 'rise', 'rises', 'rising', 'fall', 'falls', 'falling',
  'mile', 'miles', 'day', 'days', 'morning', 'evening', 'night', 'noon',
]);

/**
 * A stock weather turn ("the air hangs heavy and still", "the air is still") is a repeated phrase even when every word of
 * it is frame; playtest 15 opened two levels of one campaign the same way, and `distinctivePhrases` never saw it because
 * air, hangs, heavy and still are all frame words. So a weather noun beside a weather quality word counts as distinctive.
 */
const WEATHER_NOUN = new Set(['air', 'airs', 'breeze', 'breezes', 'gust', 'gusts', 'wind', 'winds', 'weather', 'sky', 'skies']);
const WEATHER_QUALITY = new Set([
  ...WEATHER_NOUN, 'still', 'stiller', 'quiet', 'heavy', 'heavily', 'damp', 'clammy', 'thick', 'close', 'stifling',
  'muggy', 'stale', 'flat', 'dead', 'motionless', 'unmoving', 'breathless',
  'hangs', 'hang', 'hanging', 'hung', 'sits', 'sitting', 'lies', 'lying', 'lay',
]);

/**
 * The distinctive four-word turns of phrase of an opening: what a later level must not say again. Compared within
 * sentences, so no gram crosses a full stop or paragraph.
 */
export function distinctivePhrases(text: string, size = 4): string[] {
  const out = new Set<string>();
  for (const sentence of sentences(text)) for (const gram of phraseGrams(sentence, size)) out.add(gram);
  return [...out];
}

/** The four-word turns of phrase of one sentence, before the openings are compared. */
function phraseGrams(text: string, size = 4): string[] {
  const raw = [...text.matchAll(/[A-Za-z][A-Za-z'’-]*/g)];
  const words = raw.map((m) => m[0].toLowerCase().replace(/['’]s?$/, ''));
  // A capitalised word that does not open a sentence is a name (the Lowland Road, Varrow, Liss): every stretch may say those.
  const proper = raw.map((m) => /^[A-Z]/.test(m[0]) && !/(?:^|[.!?]["”’]?)\s*$/.test(text.slice(Math.max(0, m.index! - 4), m.index!)));
  const out = new Set<string>();
  for (let i = 0; i + size <= words.length; i += 1) {
    if (proper.slice(i, i + size).some(Boolean)) continue;
    const gram = words.slice(i, i + size);
    // A companion's or Aren's name is not a phrase; the writer may name them.
    if (gram.some((w) => PHRASE_NAMES.has(w))) continue;
    const content = gram.filter((w) => !PHRASE_STOP.has(w));
    // A stock weather turn ("the air hangs heavy and still", "the air is still") repeats even when every word of it is
    // frame, so it is read before the picture-word gates below.
    const weatherTurn = gram.some((w) => WEATHER_NOUN.has(w)) && gram.filter((w) => WEATHER_QUALITY.has(w)).length >= 2;
    if (content.length < 2 && !weatherTurn) continue;
    // A distinctive phrase is either long in its own words or has three picture-words of its own ...
    if (!weatherTurn && !content.some((w) => w.length >= 8) && content.length < 3) continue;
    // ... and it carries at least one picture-word that is not generic frame (air, scent, carrying, walks, beside).
    if (!weatherTurn && !content.some((w) => !FRAME_WORDS.has(w))) continue;
    out.add(gram.join(' '));
  }
  return [...out];
}

/**
 * The opening's frame: its first few words, names included. A name every stretch may say ("the Lowland Road") is not
 * itself a repeated phrase, but a whole opening may not begin the way an earlier stretch began. Four levels of one
 * playtest opened "The Lowland Road narrows ..."; `distinctivePhrases` never saw it, because the run holds names.
 */
export function openingFrame(text: string, size = 4): string {
  return [...text.matchAll(/[A-Za-z][A-Za-z'’-]*/g)]
    .slice(0, size)
    .map((m) => m[0].toLowerCase().replace(/’/g, "'").replace(/'s$/, ''))
    .join(' ');
}

/** Frames opening on the road's own name ("the Lowland Road", "the road") compare on their first three words, so any verb after "The Lowland Road" repeats. */
const ROAD_FRAME_PREFIX = /^(?:the )?lowland road\b|^the road\b/;
const frameKey = (frame: string) => (ROAD_FRAME_PREFIX.test(frame) ? frame.split(/\s+/).slice(0, 3).join(' ') : frame);

/** A deliberate refrain a writer may open on again: the writer's own callback, not a stretch that forgot to change. */
const FRAME_REFRAIN = /^\s*(?:once\s+more|time\s+and\s+again|again\s+and\s+again)\b/i;

const hasPhrase = (text: string, phrase: string) => new RegExp(`\\b${escapeRe(phrase)}\\b`, 'i').test(text);
const companionNamed = (text: string, c: JourneyFacts['companions'][number]) =>
  (c === 'waykeeper' ? /\bWaykeeper\b/ : new RegExp(`\\b${NAMES[c]}\\b`)).test(text);

// Sea words belong to a coast, and no stretch of this road is one (a playtest's fen arrival was wrapped in dried kelp).
const SEA_WORDS = /\b(?:kelp|seaweed|surf|breakers?)\b/i;
// A market town is not farmland: a playtest's town level was titled "The Oat-Husk Fields". Its title names no field, and
// both its opening and its arrival stand in the town: streets, houses, a square, an inn, a gate or its outskirts.
const TOWN_FIELD_TITLE = /\b(?:fields?|meadow|meadows|marsh(?:es)?|woods?)\b/i;
const TOWN_BUILT_WORD = /\b(?:squares?|markets?(?!-garden)|streets?|alleys?|stalls?|gates?|gatehouse|toll-?(?:gate|house|booth|bridge)|roofs?|rooftops?|chimneys?|houses?|cottages?|buildings?|inns?|taverns?|shops?|cobbles?|cobbled|courtyards?|outskirts|town['’]s\s+edge)\b/i;
const TOWN_WORD = new RegExp(String.raw`${TOWN_BUILT_WORD.source}|(?<!\b(?:farm|sunken|country|field)\s)\blanes?\b`, 'i');
const TOWN_WILD_ARRIVAL = /\b(?:defile|gorge|ravine|chasm|canyon|moor|moorland)\b|\bbetween\s+two\s+(?:[\w-]+\s+)?hills\b/i;
// A feeling told for Aren in an opening instead of shown ("the decision pressing against the ribs"): the scene should
// carry it. Only the noun-verb-preposition-body shape is read, so "the weight of the terms" passes.
const TOLD_FEELING = /\b(?:decision|choice|fear|grief|weight|dread|worry|doubt|guilt|shame|sadness|anger|hope|relief|joy|thought|truth|question|memory|silence|stillness|tiredness|weariness|loneliness|regret|exhaustion|longing)\s+(?:press(?:es|ed|ing)|settl(?:es|ed|ing)|sits?|sat|weigh(?:s|ed|ing)|lies?|lay|lying|hangs?|hung|hanging|sinks?|sank|creeps?|crept|fills?|filled|curls?|coiled|tighten(?:s|ed|ing)|gripp?(?:s|ed|ing))\s+(?:on|against|in|upon|within|across|at|over)\s+(?:the|your)\s+(?:chest|ribs?|shoulders?|heart|throat|stomach|gut|belly|bones?|spine|hands?|breath)\b/i;
/**
 * Stock figurative silence: a silence that is heavier or weighs, and a silence that settles or sinks into the bones.
 * Plain "silence" or "quiet" is left alone; only the phrase with its weight or its settling is read (a playtest's
 * opening carried "a silence that feels heavier than the thunder was" and "the silence into your bones").
 */
const SILENCE_STOCK = new RegExp([
  String.raw`\bsilence\b[^.!?]{0,20}?\b(?:is|was|feels?|felt|seems?|seemed|grows?|grew)\s+(?:so\s+|very\s+|quite\s+)?(?:heavy|heavier|heaviest|weigh(?:s|ed|ing)?)\b`,
  String.raw`\bsilence\b[^.!?]{0,15}?\bweigh(?:s|ed|ing)?\b`,
  String.raw`\bsilence\b[^.!?]{0,25}?\b(?:settl(?:es|ed|ing)|sinks?|sank|sunk|seeps?|seeped|creeps?|crept)\b[^.!?]{0,15}?\b(?:into|through|to)\s+(?:your|the|his|her|their)\s+bones?\b`,
  String.raw`\bsilence\b[^.!?]{0,15}?\b(?:into|through)\s+(?:your|the|his|her|their)\s+bones?\b`,
].join('|'), 'i');

// One weather for a level: an opening (or place) that says there is no wind may not also give wind. "No wind to stir
// the surface" is not wind given, so the no-wind phrase is set aside before the wind phrase is read. Widened in round
// seventeen: "without a breath of wind", "the air hangs still", "a lack of wind" (playtest 14's L3 and L4), and in round
// eighteen "the air hangs heavy and still" and "lacking any breeze" (playtest 15's openings). Exported so the narrator's
// own weather can be read against the level's (src/ai/story.ts, windClash).
export const NO_WIND = new RegExp([
  String.raw`\bno\s+(?:wind|breeze|gusts?|breath(?:\s+of\s+(?:wind|air))?)\b`,
  String.raw`\bnot\s+a\s+(?:breath|breeze|gust|stir(?:\s+of\s+(?:wind|air))?)\b`,
  String.raw`\bwithout\s+(?:a|any)\s+breath\s+of\s+(?:wind|air)\b`,
  String.raw`\bwindless\b`,
  String.raw`\bstill\s+air\b`,
  String.raw`\bno\s+stir(?:ring)?\s+of\s+(?:wind|air)\b`,
  String.raw`\black\s+of\s+(?:any\s+)?wind\b`,
  String.raw`\black(?:ing|s)?\s+(?:any\s+)?(?:wind|breeze|gust|breath)\b`,
  String.raw`\bdead\s+still\b`,
  String.raw`\bthe\s+air\s+(?:here|there|around|about)?\s*(?:hangs?|hung|hanging|is|was|remains?|remained|stays?|stayed|sits?|sat|lies|lay|lying|holds?|held)\s+(?:so\s+|very\s+|quite\s+|dead\s+)?(?:heavy|thick|damp|close|stifling|muggy|dead)?\s*(?:and\s+)?still\b`,
  String.raw`\b(?:undisturbed|untroubled)\s+by\s+any\s+breeze\b`,
  String.raw`(?:(?:the|a|an|any)\s+(?:[\w-]+\s+){0,2})?\b(?:wind|breeze|gust|air|draught|draft)s?\b(?:\s+(?:here|there|around\s+you))?(?:\s+(?:that|which))?\s+(?:(?:you|one)\s+(?:can(?:not|'t|’t)|could\s+not|do(?:es)?\s+not|don['’]t)\s+feel|(?:nobody|no\s+one)\s+(?:can\s+feel|feels?)|cannot\s+be\s+felt|too\s+(?:faint|light|slight|soft|weak)\s+to\s+(?:feel|stir|move))\b`,
  String.raw`(?:(?:the|a|an|any)\s+(?:[\w-]+\s+){0,2})?\b(?:wind|breeze|gust|air|draught|draft)s?\b(?:\s+(?:here|there|around\s+you))?(?:\s+(?:that|which))?\s+(?:do(?:es)?\s+not|don['’]t|doesn['’]t|will\s+not|won['’]t|cannot|can['’]t|never)\s+(?:even\s+)?(?:stir|move)\b`,
  String.raw`\bnot\s+enough\s+(?:[\w-]+\s+)?(?:wind|breeze|air|breath)\s+to\s+(?:stir|move)\b`,
  String.raw`\b(?:unmoving|motionless)\s+(?:air|breeze)\b`,
  String.raw`(?:(?:the|this)\s+)?(?:[\w-]+\s+){0,2}\b(?:air|breeze)\b\s+(?:here\s+|there\s+|around\s+you\s+)?(?:is|was|hangs?|hung|hanging|sits?|sat|sitting|lies?|lay|lying|stays?|stayed|remains?|remained|holds?|held|feels?|felt|presses?|clings?|clinging)\b(?:(?!(?:,\s*(?:and|but|while|though|although|as|where|when)\b|\b(?:he|she|they|you|we|who|man|woman|guard|figure|post|stone|water|liss|wren|waykeeper)\b))[^.!?;]){0,55}?\b(?:without\s+(?:moving|stirring)|not\s+(?:moving|stirring)|unmoving|motionless|do(?:es)?\s+not\s+(?:stir|move)|doesn['’]t\s+(?:stir|move))\b(?!\s+(?:it|him|her|them)\b)`,
].join('|'), 'i');
/** Things the wind moves, as a level's prose names them. */
const WIND_MOVED = String.raw`(?:leaves|leaf|branch(?:es)?|boughs?|twigs?|grass(?:es)?|reeds?|rushes|sedge|heather|bracken|ferns?|trees?|treetops|banners?|flags?|pennants?|washing|smoke|dust|sand|barley|wheat|corn|cloaks?|hair|grain|ash|snow)`;
/** Cloth, snow and smoke that whip, snap, flap or billow in wind (hair may whip from effort, so it is left out). */
// Smoke is read only as whipped (below): smoke billows from a chimney in still air.
const WIND_WHIPPED = String.raw`(?:snow|snowflakes?|flakes?|sleet|canvas|awnings?|tarps?|tarpaulins?|bunting|flags?|banners?|pennants?|sails?)`;
export const WIND_GIVEN = new RegExp([
  String.raw`\b(?:breeze|gust)s?\b`,
  // A noun use of "wind" ("the wind cuts", "against the wind", "over the wind", "the prevailing wind"). Set aside lee
  // phrases ("out of the wind", "sheltered from the wind", "breaks the wind") before this is read, so a lee gives none;
  // no article before the noun leaves "wind the rope" and "wind-bitten stones" alone.
  String.raw`\b(?:the|a|an|its|this|that|these|any|his|her|their)\s+(?:\w+\s+)?wind(?![-\w])`,
  String.raw`\bwind\b\s+(?:stirs?|stirred|tugs?|tugged|blows?|blew|hisses?|hissed|rises?|rose|freshens?|freshened|lifts?|lifted|combs?|combed|howls?|howled|rakes?|raked|whispers?|whispered|rushes?|rushed|snaps?|snapped|flaps?|flapped|billows?|billowed|slants?|slanted|blusters?|blustered|moans?|moaned|sweeps?|swept|drives?|drove|whips?|whipped|picks?\s+up|catches?|cuts?|cut|bites?|bit|biting|drops?|dropped|dies?|died)\b`,
  String.raw`\b(?:hisses?|hissed|howls?|howled|whispers?|whispered|rushes?|rushed|stirs?|stirred|blows?|blew)\b\s+(?:in|through|across|over|along|about|around)\s+(?:the\s+)?wind\b`,
  String.raw`\bswept\s+by\s+(?:a|the)\s+wind\b`,
  String.raw`\bblown\s+by\s+a\s+breeze\b`,
  // Something the wind moves, moving: "the branches above sway", "dry leaves skitter across the track", "blowing sand".
  // Only a wind-moved thing is read, so a swaying boat, a fluttering bird or "blowing on your hands" is not wind.
  String.raw`\b${WIND_MOVED}\b[^.!?;]{0,30}?\b(?:sway|skitter|flutter|ripple|toss|thrash|whirl|scud|stream)(?:s|es|ed|ing)?\b`,
  String.raw`(?<!\bto\s+)\b(?:sway|skitter|flutter|ripple|whirl|scud|blow)(?:s|es|ed|ing|n)?\s+(?:the\s+|a\s+|dry\s+|loose\s+)*${WIND_MOVED}\b`,
  // Weather that drifts sideways: a raft or a boat drifting sideways is the current's, not the wind's.
  String.raw`\b(?:snow|snowflakes?|flakes?|rain|raindrops?|sleet|hail|drizzle|smoke|ash|dust|mist|spray)\b[^.!?;]{0,25}?\b(?:drifts?|drifted|drifting|blows?|blew|blowing|blown)\s+sideways\b`,
  String.raw`\b(?:snow|snowflakes?|flakes?|rain|raindrops?|sleet|hail|drizzle|smoke)\b[^.!?;]{0,20}?\bslant(?:s|ed|ing)?\b`,
  String.raw`\bslant(?:s|ed|ing)\s+(?:(?:cold|thin|thick|grey|gray|white|fine|steady|driving)\s+)*(?:snow|snowflakes?|flakes?|rain|raindrops?|sleet|hail|drizzle|smoke)\b`,
  String.raw`\b${WIND_WHIPPED}\b[^.!?;]{0,25}?\b(?:whips?|whipped|whipping|snaps?|snapped|snapping|flaps?|flapped|flapping|billow(?:s|ed|ing)?)\b(?!\s+(?:taut|shut|closed|in\s+two|in\s+half|apart|up(?:ward|wards)?)\b)`,
  String.raw`\b(?:whips|whipped|whipping|snaps|snapped|snapping|flaps|flapped|flapping|billows|billowed|billowing)\s+(?:the\s+|a\s+|an\s+|its\s+|their\s+|patched\s+|wet\s+|loose\s+|thin\s+|thick\s+)*${WIND_WHIPPED}\b`,
  String.raw`\bsmoke\b[^.!?;]{0,25}?\bwhip(?:s|ped|ping)?\b|\bwhip(?:s|ped|ping)\s+(?:the\s+|thin\s+|peat\s+)*smoke\b`,
].join('|'), 'i');
/** A lee, not weather: wind that shelters or drops away from a place. Set aside before a text's wind is read. */
export const LEE_WIND = new RegExp([
  String.raw`\b(?:out\s+of|shelter(?:ed|s|ing)?\s+from|shielded\s+from|hidden\s+from|away\s+from|breaks?|broke|broken|keeps?\s+off|kept\s+off|free\s+of)\s+(?:the|a|an|any|this|its|their)\s+(?:\w+\s+){0,3}wind\b`,
  String.raw`\bwind\s+(?:drops?|dropped|dies?|died|falls?\s+away|fell\s+away|lulls?|lulled|eases?|eased|fails?|failed)\b`,
].join('|'), 'gi');
/** Not the wind itself: "no breeze stirs the reeds" gives none. Read a text's wind only after this is set aside. */
export const withoutNoWind = (text: string): string => text.replace(new RegExp(NO_WIND.source, 'gi'), ' ');
/** A text with its no-wind phrases and its lee phrases set aside: what is left is only wind really given. */
export const withoutNoWindOrLee = (text: string): string => withoutNoWind(text).replace(new RegExp(LEE_WIND.source, 'gi'), ' ');

/** Rain, drizzle or a rising river: the wet the level's own content carries. */
const RAIN_WORDS = /\b(?:rain|rains|rained|raining|rainy|rainfall|drizzle|drizzles|drizzling|showers?|downpours?|deluge|squalls?|sodden|soaked|drenched|waterlogged)\b/i;
const RISING_WATER = /\b(?:river|water|stream|current|tide|flood|brook|burn)\b[^.!?]{0,30}?\b(?:ris(?:e|es|ing|en)|swollen|swelling|overflow(?:s|ed|ing)?|spate|in spate|flood(?:s|ed|ing)?|burst\s+its\s+banks)\b|\bspate\b|\boverflow(?:s|ed|ing)?\b|\bflood(?:water|waters|ed|ing|s)?\b/i;
/** Rain mentioned as an idiom, past rain, or scent, not active falling precipitation. */
const RAIN_NON_ACTIVE = /\b(?:hold|holds|held|holding|shed|sheds|shedding|catch|catches|keep|keeps|keeping)\s+(?:off\s+)?(?:the\s+)?rain\b|\brain-(?:washed|worn|wet|dark|slick|bleached|stained)\b|\bsmells?\s+of\s+rain\b|\bafter\s+(?:a\s+night\s+of\s+|the\s+|last\s+night['’]s\s+)?rain\b|\blast\s+night['’]s\s+rain\b|\brain\s+(?:has|had)\s+(?:stopped|cleared|passed|ended|eased|lifted)\b/gi;
/** Falling precipitation currently in the scene (distinct from a rising river or puddles after rain). */
export const ACTIVE_RAIN = /\b(?:steady|heavy|cold|thin|fine|slanting|driving|soft|light|grey|gray|constant|pelting|relentless)\s+(?:rain|drizzle|sleet)\b|\b(?:rain|drizzle|sleet)\s+(?:falls?|falling|comes?\s+down|coming\s+down|patters?|pattering|drums?|drumming|beats?|beating|streams?|streaming|slants?|slanting|lashes?|lashing|pelts?|pelting|soaks?|soaking)\b|\bin\s+the\s+(?:rain|drizzle|downpour|sleet)\b|\b(?:it\s+is|still)\s+(?:raining|drizzling|sleeting|pouring)\b|\bdownpours?\b/i;
/** Active wintry cold in the outdoor scene (distinct from winter stores, cold stew, or an ice-cold spring). */
export const COLD_WEATHER = /\b(?:frost|hoarfrost|rime)\s+(?:coats?|covers?|clings?|crusts?|lies?|glitters?|stiffens?|rims?)\b|\b(?:hard|sharp|heavy|killing|first|early|white|bitter)\s+frost\b|\b(?:snow|sleet)\s+(?:falls?|falling|drifts?|drifting|lies?|lying|covers?|coats?|crusts?|piles?|blankets?|dusts?|flurr(?:y|ies))\b|\b(?:snowflakes?|snowfall|snowdrifts?|blizzard|freezing\s+(?:air|wind|rain|mist|cold)|bitter\s+cold|icy\s+(?:wind|air|rain|gust|squall))\b/i;
/** Remembered/past seasons or building/calendar compounds that do not describe today's weather. */
const PAST_OR_COMPOUND_SEASON = /\b(?:last|previous|past|earlier|remembered|next|before|since|until|till|after|like|for|every|one|back\s+in)\s+(?:a\s+|the\s+)?(?:high\s+|late\s+|long\s+|warm\s+|hot\s+)?(?:summer|midsummer|spring|winter)\b|\b(?:two|three|four|five|many|several|\d+)\s+(?:summers?|springs?|winters?)\s+ago\b|\bsummer\s+(?:shieling|pastures?|grazing|cottages?|huts?|bothy)\b/gi;
/** Out-of-season summer/midsummer heat that contradicts an autumn or winter road stretch. */
export const SUMMER_WEATHER = /\bmidsummer\b|\b(?:high|height\s+of|deep|mid-?|late|long|warm|hot|blazing|baking|scorching)\s+summer\b|\bsummer\s+(?:sun|sunlight|sunshine|heat|warmth|day|days|afternoon|morning|noon|midday|air|breeze|wind|sky|skies|weather|glare|haze|drought)\b|\b(?:blazing|scorching|sweltering|baking|searing|broiling|parching)\s+(?:sun|sunlight|sunshine|heat|day|afternoon|noon|midday|air|sky|weather|road|dust)\b|\bheat\s+(?:shimmers?|shimmering|haze|waves?)\b|\bsun\s+(?:blazes?|blazing|scorches?|scorching|bakes?|baking|beats?\s+down|hammers?\s+down)\b/i;
/** Bright cloudless sun or parched drought that contradicts active rain on the same stretch. */
export const BRIGHT_SUN_DRY = /\b(?:bright|blazing|hot|burning|fierce|high|glaring|unclouded|cloudless|clear)\s+(?:sun|sunlight|sunshine|blue\s+sky)\b|\b(?:cloudless|clear\s+blue|blue\s+and\s+cloudless|unclouded)\s+sk(?:y|ies)\b|\bsun\s+(?:beats?\s+down|blazes?|bakes?|scorches?|shines?\s+brightly|pours?\s+down)\b|\b(?:bone-?dry|parched|baked\s+dry|cracked\s+with\s+drought)\b/i;
/** Indoor or hearth-source warmth after "warm air", which may naturally sit beside outdoor frost. */
const INDOOR_WARM_AIR_SOURCE = String.raw`\s+(?:(?:drifts?|drifting|spills?|spilling|rises?|rising|pours?|pouring|wafts?|wafting|steams?|steaming|blows?|blowing|rolls?|rolling|flows?|flowing|escapes?|escaping|creeps?|creeping|comes?|coming|lingers?|lingering|hangs?|hanging|clings?|clinging|gathers?|gathering|waits?|waiting)\s+)?(?:inside|within|(?:out\s+of|from|through|in|of|around|by|above|near|off)\s+(?:the\s+|a\s+|an\s+|its\s+)?(?:[\w-]+\s+){0,2}(?:hearth|stove|fire|oven|forge|kiln|lamp|lantern|glasshouse|hut|kitchen|smithy|bakery|bakehouse|inn|tavern|house|cottage|hall|room|barn|shed|longhouse|shop|mill|chimney|flue|door|doorway|window|panes?|embers?|coals?|brazier|kettle|pot|crock))\b`;
/** Outdoor warm/balmy weather that contradicts frost or snow (never matching warm hearths, stoves, coats, stew or glasshouses). */
export const WARM_OUTDOOR_AIR = new RegExp(
  String.raw`\b(?:warm\s+air(?!${INDOOR_WARM_AIR_SOURCE})|warm\s+(?:sun|sunlight|sunshine|breeze|wind|day|afternoon|morning|weather)|balmy|sultry|sweltering)\b`,
  'i',
);
/** Parched drought ground that cannot appear straight after a rainy stretch. */
export const PARCHED_DRY = /\b(?:bone-?dry|parched|baked\s+dry|cracked\s+with\s+drought)\b/i;
/** Explicit clearing phrasing that allows sun after rain in a later turn. */
export const RAIN_CLEARED = /\b(?:rain|drizzle|shower|downpour|sleet|cloud|clouds)\b[^.!?]{0,35}?\b(?:stops?|stopped|clears?|cleared|passes?|passed|lifts?|lifted|breaks?|broke|ends?|ended|eases?|eased)\b|\b(?:clears?\s+up|cleared\s+up|sky\s+clears?|breaks?\s+through)\b/i;

/** Read a stretch's own weather (the realized encounter's site, roles and arrival) into the weather flags a level keeps. */
export function weatherIn(text: string): EncounterWeather {
  const stripped = text.replace(RAIN_NON_ACTIVE, ' ');
  return {
    wind: WIND_GIVEN.test(withoutNoWindOrLee(text)),
    wet: RAIN_WORDS.test(text) || RISING_WATER.test(text),
    rain: ACTIVE_RAIN.test(stripped),
    cold: COLD_WEATHER.test(text),
  };
}

/**
 * Checks weather and season continuity for a stretch, realization, narration or aside.
 * Refuses out-of-season midsummer/blazing summer weather in autumn or winter, bright cloudless sun or parched dust
 * alongside active rain, warm outdoor air beside frost or snow, and parched drought right after a rainy stretch.
 * Leaves ordinary autumn prose (pale/low sun, spring-fed streams, summer shielings, warm hearths/coats, remembered
 * summers, cool dry mornings after rain) alone.
 */
export function seasonWeatherProblem(
  text: string,
  opts: { season?: Season; encounterWeather?: EncounterWeather; previousWeather?: EncounterWeather; allowCleared?: boolean } = {},
): string | undefined {
  const season = opts.season ?? 'autumn';
  if (season === 'autumn' || season === 'winter') {
    const seasonal = text.replace(PAST_OR_COMPOUND_SEASON, ' ');
    const summer = SUMMER_WEATHER.exec(seasonal);
    if (summer) {
      return `"${summer[0]}" is summer weather, but the road is in ${season}: keep to cool ${season} weather, never midsummer heat or blazing sun`;
    }
  }
  const strippedRain = text.replace(RAIN_NON_ACTIVE, ' ');
  const hasRain = ACTIVE_RAIN.test(strippedRain);
  const hasCold = COLD_WEATHER.test(text);
  const cleared = Boolean(opts.allowCleared) || RAIN_CLEARED.test(text);
  const brightDry = BRIGHT_SUN_DRY.exec(text);
  if (hasRain && brightDry && !cleared) {
    return `"${brightDry[0]}" contradicts active rain or drizzle on the same stretch: keep the weather one thing`;
  }
  const warmAir = WARM_OUTDOOR_AIR.exec(text);
  if (hasCold && warmAir) {
    return `"${warmAir[0]}" gives warm weather beside frost or snow on the same stretch: keep the air cold`;
  }
  if (opts.encounterWeather?.rain && brightDry && !cleared) {
    return `"${brightDry[0]}" says the sky is bright or parched, but a place on this stretch stands in rain or drizzle: keep the weather the places have`;
  }
  if (opts.encounterWeather?.cold && warmAir) {
    return `"${warmAir[0]}" gives warm weather, but a place on this stretch stands in frost or snow: keep the air cold`;
  }
  const parched = PARCHED_DRY.exec(text);
  if (parched && (opts.previousWeather?.rain || /\b(?:after\s+(?:a\s+night\s+of\s+|the\s+|last\s+night['’]s\s+)?rain|night\s+of\s+rain|last\s+night['’]s\s+rain)\b/i.test(text))) {
    return `"${parched[0]}" makes the ground parched right after rain: the road may dry slowly, never crack with drought overnight`;
  }
  return undefined;
}

/** Water told as unmoving: the shape an opening uses to deny rain or a rising river. */
const STILL_WATER = /\b(?:unmoving|motionless|rippleless|glassy)\s+water\b|\bstill\s+water\b|\bwater\b[^.!?]{0,40}?\b(?:unmoving|motionless|rippleless|glassy|without\s+a\s+ripple)\b|\bwater\b[^.!?]{0,30}?\b(?:is|was|lies?|lay|lying|stands?|stood|remains?|remained|holds?|held|goes?|seems?|seemed|so|very|quite|dead)\s+(?:so\s+|very\s+|quite\s+|dead\s+)?still\b/i;

// Things only Aren carries on the road: a companion holding one is holding Aren's own (a playtest put a broken lantern
// in Liss's hands). Read only a held form close beside the item, so "Liss trims the lamp" is left alone.
const HELD_FORM = String.raw`(?:hold(?:s|ing)?|held|carr(?:y|ies|ying|ied)|clutch(?:es|ing|ed)?|grasp(?:s|ing|ed)?|grip(?:s|ping|ped)?|cradl(?:es|ing|ed)|clasp(?:s|ing|ed)?|shift(?:s|ed|ing)?|(?:keep(?:s|ing)?|kept)\s+(?:[\w-]+\s+){0,3}?(?:hands?|fingers|palms?|grip|hold)\s+(?:[\w-]+\s+){0,2}?on)`;
const FIXTURE_MOUNT = String.raw`(?!\s+(?:from|on|by|in|over|above|under|beneath)\s+(?:a|an|the|its)\s+(?:[\w-]+\s+){0,2}(?:post|pole|hook|nail|peg|bracket|arm|beam|rafter|wall|door|gate|arch|lintel|eaves?|chain|rope|wire|cord|branch|bough|tree|mast|clamp|ring)\b)`;
const POST_HELD_FORM = String.raw`(?:held|raised|lifted|lowered|hung|hangs|hanging|carried|clutched|grasped|gripped|cradled|clasped)${FIXTURE_MOUNT}`;
// A lamp is Liss's trade and a cloak may be anybody's own, so neither is read.
const STORY_ITEM_FORM = String.raw`(?:lantern|shard|carrier)`;
// Working at a lantern is holding the gate lantern: Liss's trade is a lamp, so a lantern at her hands is Aren's
// (playtest 14: "working the wick of a lantern that refuses to catch"). Read for the lantern only, so "Wren works the
// latch" is left alone.
const WORKED_FORM = String.raw`(?:work(?:s|ed|ing)?|tend(?:s|ed|ing)?|fiddl(?:es|ed|ing)|trim(?:s|med|ming)?|try(?:ing)?\s+to\s+(?:light|trim|adjust)|light(?:s|ed|ing|lit)?|re-?light(?:s|ed|ing|lit)?|adjust(?:s|ed|ing)?|rais(?:es|ed|ing)?|lift(?:s|ed|ing)?|lower(?:s|ed|ing)?|swing(?:s|ing)?|swung|shield(?:s|ed|ing)?|tilt(?:s|ed|ing)?|tap(?:s|ped|ping)?|pat(?:s|ted|ting)?)`;
/**
 * The item as the verb's own object: "shifts the lantern", "taps the glass of the lantern", "holds a broken lantern",
 * "works at the wick of a lantern". Up to two describing words may stand between, but never a preposition, a conjunction
 * or a second article, so "pats the dog while the lantern burns" and "keeps both hands on the gate and watches the
 * lantern" are not read as handling it (director review, round twenty-two).
 */
const ITEM_DET = String.raw`(?:(?:the|a|an|its|that|this|her|his|their|our)\s+)?`;
const ITEM_ADJ = String.raw`(?:(?!(?:the|a|an|to|by|toward|towards|from|near|beside|at|on|in|into|onto|against|with|past|behind|around|under|over|across|through|off|away|and|or|while|as|then|so|but|of|for)\b)[\w'’-]+\s+){0,2}?`;
const ITEM_PART = String.raw`(?:(?:rim|handle|wick|glass|hood|shutter|ring|bail|chimney|base|top|side|frame|door|hook|strap|cord|flame|light)\s+(?:of|on)\s+${ITEM_DET}${ITEM_ADJ})?`;
const ITEM_LEAD = String.raw`(?:(?:up|out|down|high|aloft|close|tight(?:ly)?)\s+)?(?:(?:on)?to\s+|onto\s+|at\s+|on\s+|with\s+|over\s+)?`;
const itemAsObject = (item: string) => String.raw`${ITEM_LEAD}${ITEM_DET}${ITEM_ADJ}${ITEM_PART}${item}\b`;
const COMPANION_WORD = { liss: 'Liss', wren: 'Wren', waykeeper: String.raw`(?:the\s+)?(?:Brass\s+)?Waykeeper` } as const;
const COMPANION_BODY = String.raw`(?:hands?|palms?|fingers|grip|grasp|arms?|lap|belt|hip|side|pack|pocket|chest)`;
/** The pronoun each companion takes in the game's own text: Liss "she", the Waykeeper "it", Wren none. */
const OWN_PRONOUN = { liss: '|she', wren: '', waykeeper: '|it' } as const;
/** Gap text that is not Aren's: "Liss watches as you hold the lantern" is Aren holding it. */
const NOT_AREN = String.raw`(?:(?!\byou\b|\byour\b)[^.!?;])`;
const companionHoldsItem = (s: string, who: keyof typeof COMPANION_WORD) => new RegExp(
  String.raw`\b${COMPANION_WORD[who]}\b${NOT_AREN}{0,70}?\b${HELD_FORM}\s+${itemAsObject(STORY_ITEM_FORM)}|\b${STORY_ITEM_FORM}\b${NOT_AREN}{0,30}?\b(?:${COMPANION_WORD[who]}${OWN_PRONOUN[who]})\s+${HELD_FORM}\b|\b${COMPANION_WORD[who]}['’]s\s+(?:[\w-]+\s+){0,2}${STORY_ITEM_FORM}\b|\b${STORY_ITEM_FORM}\b${NOT_AREN}{0,25}?\b(?:in|at|on|from|under)\s+${COMPANION_WORD[who]}['’]s\s+(?:[\w-]+\s+){0,2}${COMPANION_BODY}\b`, 'i').test(s)
  || (new RegExp(String.raw`\b${COMPANION_WORD[who]}\b`, 'i').test(s)
    && !/\b(?:you|your|yours|yourself)\b/i.test(s)
    && (new RegExp(String.raw`\b${STORY_ITEM_FORM}\b[^.!?;]{0,25}?\b${POST_HELD_FORM}`, 'i').test(s)
      || new RegExp(String.raw`\b${STORY_ITEM_FORM}\b[^.!?;]{0,25}?\b(?:in|at|on|from|under)\s+(?:her|his|its)\s+(?:[\w-]+\s+){0,2}${COMPANION_BODY}\b`, 'i').test(s)));
/** A companion working the wick of a lantern is holding it: only the gate lantern is read, not a lamp of their trade. */
const companionWorksLantern = (s: string, who: keyof typeof COMPANION_WORD) => new RegExp(
  String.raw`\b${COMPANION_WORD[who]}\b${NOT_AREN}{0,70}?\b${WORKED_FORM}\s+${itemAsObject('lantern')}|\blantern\b${NOT_AREN}{0,30}?\b(?:${COMPANION_WORD[who]}${OWN_PRONOUN[who]})\s+${WORKED_FORM}\b`, 'i').test(s);
/**
 * The sentence gives a companion a thing only Aren carries (the lantern, the shard, a carrier), held or worked. Shared
 * with the narration's own check (story.ts), which reads the same shapes in narration (playtest 17: "Wren waits a few
 * paces back, the lantern held low and still", with the lantern in Aren's pack).
 */
export const companionHoldsArensThing = (s: string, who: keyof typeof COMPANION_WORD) => companionHoldsItem(s, who) || companionWorksLantern(s, who);

/**
 * In the level writer's own prose, only Aren carries a lantern: any sentence naming a lantern without Aren's "your" or
 * "you hold/carry/lift/raise" (within the same clause, with no companion or relative "who" between) is refused, even
 * when no companion is named in that sentence (playtest 19: "The lantern hangs low"). Compound fixtures ("Lantern Post",
 * "lantern box") and town window "lantern light" are left alone when no companion is named.
 */
const AREN_LANTERN = new RegExp([
  String.raw`\byour\s+(?:[\w-]+\s+){0,3}lanterns?\b`,
  String.raw`\blanterns?\b(?:(?!\b(?:Liss|Wren|Waykeeper|who)\b)[^.!?;]){0,40}?\byour\b`,
  String.raw`\byou\b(?:(?!\b(?:Liss|Wren|Waykeeper|who)\b)[^.!?;]){0,30}?\b(?:hold(?:s|ing)?|carr(?:y|ies|ying)|lift(?:s|ing)?|rais(?:e|es|ing)|keep(?:s|ing)?|clutch(?:es|ing)?|grip(?:s|ping)?)\b(?:(?!\b(?:Liss|Wren|Waykeeper|who)\b)[^.!?;]){0,25}?\blanterns?\b`,
  String.raw`\blanterns?\b\s+you\s+(?:hold|carry|lift|raise|keep|brought)\b`,
].join('|'), 'i');
const unownedLantern = (s: string) => /\blanterns?\b(?!\s+(?:box|post|light)\b)/i.test(s) && !AREN_LANTERN.test(s);

/**
 * Words a level's own text may not carry, whatever the land: gore, where the game is restrained in what it shows; a
 * modern word this world does not hold; a sea word inland; and a feeling laid on Aren in the opening instead of shown.
 * `scenes` is the opening plus every place's name and description (where a wound would show); `all` is the whole level
 * text (title, opening, places, opportunity). Shared with chapter two's checker (chapter2.ts imports it).
 */
export function levelTextProblems(opening: string, scenes: string[], all: string): string[] {
  const out: string[] = [];
  const gore = goreIn([opening, ...scenes].join('\n'));
  if (gore) out.push(`"${gore}" is gore: this game is restrained in what it shows, so a place may be grim but carries no wound and no blood`);
  const modern = worldWordProblem(all);
  if (modern) out.push(modern);
  const sea = all.match(SEA_WORDS);
  if (sea) out.push(`"${sea[0]}" belongs to a coast, and none of this road is one: leave sea words out of an inland level`);
  const feeling = opening.match(TOLD_FEELING);
  if (feeling) out.push(`"${feeling[0]}" tells Aren's feeling rather than showing it: do not lay a feeling on Aren in the opening; let the scene carry it`);
  const silence = opening.match(SILENCE_STOCK);
  if (silence) out.push(`"${silence[0]}" is a stock silence: show the quiet by what is still or heard, not by how heavy the silence is`);
  return out;
}

/** Checks of a road draft against where Aren has been: the place just left, the land, and the weather. */
function roadProblems(d: JourneyDraft, f: JourneyFacts, soft = true): string[] {
  const out: string[] = [];
  const all = [d.title, d.opening, d.arrival.name, d.arrival.description, d.onward.name, d.onward.description, d.opportunity].join('\n');
  const prose = [d.opening, d.arrival.description, d.onward.description, d.opportunity].join('\n');
  // The words a level's own text may not carry: gore, a modern word, a sea word inland, a feeling told for Aren. These
  // are hard problems (outside the `soft` gate), so they are refused on every writer attempt.
  out.push(...levelTextProblems(d.opening, [d.title, d.arrival.name, d.arrival.description, d.onward.name, d.onward.description], all));
  if (f.region === 'town') {
    const field = d.title.match(TOWN_FIELD_TITLE);
    if (field) out.push(`the title "${d.title}" is named for ${field[0]}, but this stretch is a market town: give it a town's own ground`);
    if (!TOWN_WORD.test(d.opening)) out.push('the opening stands in a market town but never says so: name its square, market, street, lane, stalls, gate, roofs, chimneys or outskirts');
    if (!TOWN_WORD.test(d.arrival.description) || (TOWN_WILD_ARRIVAL.test(d.arrival.description) && !TOWN_BUILT_WORD.test(d.arrival.description))) {
      out.push(`the arrival "${d.arrival.name}" is where the opening stands, so it must be part of the market town too (its streets, houses, inn, gate or outskirts), not open country outside it`);
    }
  }
  if (soft) {
    const onwardFirst = sentences(d.onward.description.trim())[0] ?? '';
    const arrProper = bare(d.arrival.name).trim();
    const cont = onwardFirst.match(ONWARD_CONTINUES_ARRIVAL)?.[0]
      ?? (arrProper.length >= 3 && /^[A-Z]/.test(arrProper) ? onwardFirst.match(new RegExp(`\\b${escapeRe(arrProper)}\\b`, 'i'))?.[0] : undefined);
    if (cont) {
      out.push(`"${cont}": the onward place is reached after the level's own scenes, not straight from the arrival; describe it as a standalone place without ending or continuing the arrival`);
    }
  }
  if (soft && f.companions.length > 1) {
    // Ten playtest openings named Liss every time; name only the one companion the facts feature.
    const named = f.companions.filter((c) => companionNamed(d.opening, c));
    if (named.length > 1) {
      out.push(`the opening names more than one companion (${named.map((c) => NAMES[c]).join(', ')}): name at most one, the one the facts feature`);
    }
  }
  const touch = prose.match(TOUCHES_AREN);
  if (touch) {
    out.push(`"${touch[0]}": nobody touches Aren unasked; keep companions beside or ahead of Aren, without a hand on Aren's shoulder or taking Aren's hand`);
  }
  const vehicle = soft ? d.opening.match(VEHICLE_IN_OPENING) : null;
  if (vehicle) {
    out.push(`"${vehicle[0]}": Aren walks the road, with no cart; keep wheels, hooves and reins out of this level`);
  }
  for (const name of f.earlierPlaces ?? []) {
    if (f.cameFrom && bare(f.cameFrom).toLowerCase().includes(bare(name).toLowerCase())) continue;
    const proper = bare(name);
    if (!/^[A-Z]/.test(proper)) continue;
    const re = new RegExp(`\\b${escapeRe(proper)}\\b`, 'g');
    const leaves = (sent: string) => [...sent.matchAll(re)].some((m) => LEFT_WORDS.test(sent.slice(0, m.index), sent.slice(m.index! + m[0].length)));
    if (sentences(d.opening).some(leaves)) {
      out.push(`the opening names ${name} as a place Aren has just left or come through${f.cameFrom ? `; Aren has just left ${f.cameFrom}` : ''}`);
      break;
    }
  }
  const dragged = sentences(d.opening).map((s) => s.match(DRAGGED_LEFT)).find(Boolean);
  if (dragged) {
    out.push(`"${dragged[0]}" drags the place Aren has left into this one: describe this land on its own terms, and do not mention what Aren left behind or compare it with another place`);
  }
  const givesWay = sentences(d.opening).slice(0, 2).join(' ').match(GIVES_WAY_TO);
  if (givesWay) {
    out.push(`"${givesWay[0]}" drags the place Aren has left into this one: the opening's first words turn the last land into this one, so begin in this land's own terms`);
  }
  if (soft) {
    // A playtest put a knife hilt in Liss's hand: the company carries no arms, and the fact sheet says so.
    for (const s of sentences(prose)) {
      const who = f.companions.find((c) => companionNamed(s, c));
      if (!who) continue;
      const weapon = s.match(WEAPON_ON_COMPANION);
      if (weapon) {
        out.push(`"${weapon[0]}": gives ${NAMES[who]} a weapon; the company carries none, so give ${NAMES[who]} the tools of their work instead`);
        break;
      }
    }
  }
  // A companion holds nothing of Aren's: a playtest had Liss "hold a broken lantern against her chest", another had
  // Liss "working the wick of a lantern", and playtest 19 had five openings give a lantern without Aren's "your" or
  // "you hold/carry/lift/raise". Read both companion item forms and any unowned lantern over the level's own prose.
  const ownPlaceNames = [d.arrival.name, d.onward.name]
    .map((n) => bare(n).trim())
    .filter((n) => n.length >= 3 && /^[A-Z]/.test(n));
  const proseSentences = sentences(prose);
  for (const [i, s] of proseSentences.entries()) {
    const who = f.companions.find((c) => companionNamed(s, c) && companionHoldsArensThing(s, c));
    if (who) {
      out.push(`"${s.trim()}": gives ${NAMES[who]} a lantern, shard or carrier, which only Aren carries; companions carry nothing of Aren's, so show ${NAMES[who]} with the tools of their own work`);
      break;
    }
    const withoutOwnPlaces = ownPlaceNames.reduce((acc, n) => acc.replace(new RegExp(`\\b${escapeRe(n)}\\b`, 'gi'), ' '), s);
    // Hard beside a companion (in the sentence or the one before: "Wren walks ahead. The lantern hangs low"), where it is the
    // held-lantern fault; soft otherwise, so a writer who twice puts a lantern in an inn window costs the level nothing worse
    // than the lantern (a hard problem on every attempt could send the level to the fixture).
    const besideCompanion = [s, proseSentences[i - 1] ?? ''].some((x) => f.companions.some((c) => companionNamed(x, c)));
    if (unownedLantern(withoutOwnPlaces) && (soft || besideCompanion)) {
      out.push(`"${s.trim()}": only Aren carries a lantern on this road; write it as Aren's ("your lantern", "you hold the lantern"), or call a roadside or workshop light a lamp (or leave it out)`);
      break;
    }
  }
  const storm = prose.match(STORM_PRESENT);
  if (storm) out.push(`"${storm[0]}": the storm is long past and nothing of it is in the sky; remember it in a few words at most`);
  // One weather for the level. The no-wind phrase and a lee are set aside first, so "no wind to stir the surface" and
  // "out of the wind" are not read as wind given; what is left is refused if it also gives wind in the same stretch (the
  // opening, a place or the lead).
  const noWind = prose.match(NO_WIND);
  if (noWind) {
    const wind = withoutNoWindOrLee(prose).match(WIND_GIVEN);
    if (wind) {
      out.push(`"${noWind[0]}" says there is no wind, but "${wind[0]}" gives it: the weather is one thing for the whole level, so let no place in it have wind if the opening says there is none`);
    }
  }
  // The realized encounter's own weather is fixed before the opening is written: an opening may not deny it (a playtest's
  // site stood in rain with a rising river while the opening said the water was unmoving and without a ripple).
  if (f.encounterWeather?.wind) {
    const denied = d.opening.match(NO_WIND);
    if (denied) {
      out.push(`"${denied[0]}" says there is no wind, but a place on this stretch has wind in its own words: let the opening keep the weather the places have`);
    }
  }
  if (f.encounterWeather?.wet) {
    const still = d.opening.match(STILL_WATER);
    if (still) {
      out.push(`"${still[0]}" says the water is still, but a place on this stretch has rain or rising water: let the opening keep the weather the places have`);
    }
  }
  // Weather and season continuity across the stretch: refuse midsummer/blazing summer heat in autumn/winter, bright
  // cloudless sun against active rain, warm outdoor air against frost/snow, or parched drought straight after rain.
  const stretchWeather = seasonWeatherProblem(prose, { season: f.season ?? 'autumn' })
    ?? seasonWeatherProblem(d.opening, { season: f.season ?? 'autumn', encounterWeather: f.encounterWeather, previousWeather: f.previousWeather });
  if (stretchWeather) out.push(stretchWeather);
  if (f.region !== 'marsh') {
    // One wet patch is real country anywhere (a bog on the moor); a marsh name, or marsh words again and again, is a marsh.
    const inName = [d.title, d.arrival.name, d.onward.name].join(' ').match(MARSH_WORDS);
    const many = all.match(new RegExp(MARSH_WORDS.source, 'gi')) ?? [];
    const m = inName?.[0] ?? (many.length >= 2 ? many[0] : undefined);
    if (m) out.push(`"${m}" is marsh country, but this stretch is ${REGION_NAME[f.region]}`);
  }
  if (f.region === 'river') {
    // River country is its own land: it is not the fen, and a playtest had a river level open as a causeway through marshland.
    // Count the prose only: a place may carry a river word in its name (the Reed-Flat Crossing) without being the fen.
    const alien = prose.match(new RegExp(RIVER_ALIEN.source, 'gi')) ?? [];
    if (alien.length >= 2) out.push(`"${alien[0]}" and fen land again: this stretch is river country, all fords, ferries and willow banks, with no causeways or fen`);
  }
  // Each name is read against its own place (the title against the whole stretch), and only against strong wet words.
  for (const [name, text] of [[d.title, [d.opening, d.arrival.description, d.onward.description].join(' ')], [d.arrival.name, d.arrival.description], [d.onward.name, d.onward.description]] as const) {
    const dry = name.match(DRY_NAME);
    const wet = dry ? text.match(WET_LAND) : null;
    if (dry && wet) { out.push(`a name says "${dry[0]}" but the land is "${wet[0]}": make each name agree with its land`); break; }
  }
  // An earlier stretch's opening frame (its first words, names included) must not open this stretch too. This is a hard
  // check, not a soft one: on the second and later attempts a soft problem the draft has already failed once is not
  // retried, so a repeated frame would slip through (the writer would fall back to its own distinct opening instead).
  if (f.earlierFrames?.length && !FRAME_REFRAIN.test(d.opening.trim())) {
    const key = frameKey(openingFrame(d.opening));
    if (key && f.earlierFrames.some((ef) => frameKey(ef) === key)) {
      out.push(`the opening begins the same way as an earlier stretch of road ("${key} ..."): begin this stretch in its own words`);
    }
  }
  // A repeated turn of phrase is a soft problem: a good stretch is repaired (src/ai/story.ts cuts the one repeating
  // sentence) rather than lost to a fixture, and the writer is asked again on the first attempt. A repeated opening
  // frame stays hard above.
  if (soft && f.earlierPhrases?.length) {
    const repeated = f.earlierPhrases.find((p) => hasPhrase(d.opening, p));
    if (repeated) out.push(`"${repeated}" was used in an earlier stretch of road: write this land in fresh words`);
  }
  return out;
}

/** Fixture writer: deterministic, labelled, used without a model or on failure. */
export function fixtureJourneyDraft(f: JourneyFacts): JourneyDraft {
  const r = REGION_FIXTURES[f.region];
  const idx = Math.max(0, f.ordinal - 2);
  // One companion per level, rotated: the fact sheet names the same one, and no level lists the whole company.
  const featured = featuredCompanion(f);
  const company = (featured ? COMPANION_LINES[featured][idx % COMPANION_LINES[featured].length]! : '')
    || SURVIVOR_LINES[idx % SURVIVOR_LINES.length]!;
  return {
    title: r.title,
    opening: [r.opening, company, f.final ? `${r.ahead} ${FINAL_AHEAD[f.region]}` : r.ahead].join('\n\n'),
    arrival: r.arrival,
    onward: r.onward,
    opportunity: f.final ? `${r.opportunity} Beyond it, the road to Varrow lies open.` : r.opportunity,
  };
}

const COMPANION_LINES = {
  liss: [
    'Liss walks a little ahead, counting the bundles on every back in the line the way other people count their blessings.',
    'Liss keeps to the outside of the road, checking the straps on the heaviest packs whenever the line slows.',
    'Liss paces near the front with one thumb hooked in a belt, measuring the light left in the afternoon.',
    'Liss walks two steps ahead, sorting dry tinder from damp in a coat pocket without breaking stride.',
    'Liss matches pace with the slowest walkers for a stretch, saying nothing about it and moving on once their breathing steadies.',
  ],
  wren: [
    'Wren keeps pace beside you, pocketing interesting stones and naming the birds, mostly wrongly, on purpose.',
    'Wren walks backwards for twenty steps at a time, testing whether the road looks any shorter from the other side.',
    'Wren balances along the very edge of the track with both arms out, daring the wind to tip a boot off the line.',
    'Wren hums three bars of a work-song nobody knows the rest of, then whistles the fourth bar different every time.',
    'Wren trots ahead to squint at every post and milestone, calling back guesses at the distance before reading a word.',
  ],
  waykeeper: [
    'The Brass Waykeeper clanks along at the back, its ledger under one arm, writing down the weather.',
    'The Brass Waykeeper marches at an even, unhurried measure, its small gears ticking in time with its steps.',
    'The Brass Waykeeper pauses four heartbeats at every bend to sight the road, then folds its brass rule away.',
    'The Brass Waykeeper walks dry-shod behind the line, reading a column of old figures aloud to nobody in particular.',
    'The Brass Waykeeper carries its case level across both forearms, tilting its face-plate once toward the western sky.',
  ],
} as const;

const SURVIVOR_LINES = [
  'The survivors walk in a long, quiet line, sharing the loads without being asked.',
  'The survivors keep close together in twos and threes, passing water-skins down the line whenever someone slows.',
  'The survivors move at a steady walking pace, the older ones setting the step and the younger ones carrying the bundles.',
  'The survivors travel in low-voiced company, trading news from one end of the column to the other.',
  'The survivors walk with eyes on the road ahead, shifting packs from shoulder to shoulder in quiet turns.',
] as const;

const FINAL_AHEAD: Record<Region, string> = {
  farmland: 'Varrow cannot be far now.',
  river: 'Varrow cannot be far now.',
  wood: 'Varrow cannot be far now.',
  town: 'Ahead along the Lowland Road west, Varrow cannot be far now.',
  marsh: 'Westward beyond the causeways, Varrow cannot be far now.',
  highland: 'Varrow cannot be far now.',
};

const REGION_FIXTURES: Record<Region, { title: string; opening: string; ahead: string; arrival: { name: string; description: string }; onward: { name: string; description: string }; opportunity: string }> = {
  farmland: {
    title: 'The Hedged Country',
    opening: 'Beyond the river the land softens into fields: hedges thick with hips and haws, stubble the colour of bread crust, walled orchards where the last apples hang too high to reach. You have not seen this much flat ground in your life. It makes the sky look enormous.',
    ahead: 'The Lowland Road runs west between the hedges, where wind out of the eastern hills has left snapped boughs, a barn roof peeled back like a lid, a scarecrow facing the wrong way.',
    arrival: { name: 'Haybarrow Corner', description: 'A crossroads of sunken lanes where a leaning signpost points four ways at once. A trough of rainwater sits under a crab-apple tree, and someone has left a basket of windfalls on the wall for travellers.' },
    onward: { name: 'the Drover\'s Stone', description: 'A tall grey stone at the edge of the fields, where drovers once gathered herds for the Lowland Road. Its sheltered side is carved with the marks of a hundred passing hands.' },
    opportunity: 'At the Drover\'s Stone, a fresh mark among the old ones points west along the road to Varrow.',
  },
  river: {
    title: 'The Long Water',
    opening: 'The road comes down to the river again, wider here and slower, pewter-grey under a low sky. Herons stand in the shallows like old men waiting for news. Reed banks hiss in the wind, and the mud smells of iron and cold.',
    ahead: 'Downstream along the west road, flood-water from the mountains has left its mark: a jetty pulled loose, a line of drowned willows, and, far back in the east, a column of grey cloud that never quite moves on.',
    arrival: { name: 'Withy Bend', description: 'A shingle beach on the inside of a long bend, with an upturned boat for a bench and a ring of blackened stones where countless travellers have warmed their hands. Willows trail their hair in the current.' },
    onward: { name: 'the Toll Arch', description: 'An old stone arch over the river road, its toll-house empty and its gate long gone. Generations of travellers have written their names and their news on the inside of the arch in charcoal.' },
    opportunity: 'Under the Toll Arch, a line of fresh charcoal news tells how the road west to Varrow fared.',
  },
  wood: {
    title: 'Under the Old Trees',
    opening: 'The road narrows and goes in under the trees. Light comes down green and thin. Moss swallows the sound of your boots, and every so often something moves high in the branches and then thinks better of it. The air is cool and smells of rain on bark.',
    ahead: 'Deeper in, wind from the mountains behind you has left a long straight lane of broken branches, while the road runs on west under the oaks.',
    arrival: { name: 'Bramblegate Clearing', description: 'A round clearing where three paths meet around a fallen oak, its roots in the air like a hand reaching for the sky. Foxgloves crowd the edges, and a spring trickles from under a mossy stone.' },
    onward: { name: 'the Hollow Ash', description: 'An ash tree so old that its trunk has split into a cave you can stand in. Inside, travellers have hung charms and ribbons and left small things for luck.' },
    opportunity: 'Inside the Hollow Ash, a fresh mark beside the ribbons points travellers west along the road.',
  },
  town: {
    title: 'The Market Road',
    opening: 'The road widens, firms, and fills: carts, drovers, a woman with a basket of hens on her head, a boy selling hot chestnuts out of a drum. Then roofs, a church tower, a market cross and a smell of bread so strong it makes you dizzy. You had almost forgotten that towns still exist.',
    ahead: 'People here talk about the storm in the eastern mountains in low voices, the way you talk about a dog that bit someone: word of it came down the valley three nights ago.',
    arrival: { name: 'the Wheatsheaf Yard', description: 'The busy yard of a coaching inn, all puddles and straw, with a pump in the middle and a bench along the wall where travellers wait for the carrier. A painted sheaf of wheat creaks on its bracket overhead.' },
    onward: { name: 'the West Gate', description: 'The town\'s west gate, a squat stone tower with a gate too heavy to close, and a gatekeeper\'s board where notices and warnings are pinned three deep.' },
    opportunity: 'On the board at the West Gate, a new notice names the distances west along the Lowland Road.',
  },
  marsh: {
    title: 'The Still Water',
    opening: 'The land gives way. Fields turn to tussock, tussock to reed, reed to water so still it holds the whole sky upside down. The road becomes a causeway of old planks and older stones, and every step presses a little water from the wood.',
    ahead: 'Out over the fen, mist hangs low and still, and far behind in the east a dark bank of cloud sits where the mountains are.',
    arrival: { name: 'Plover\'s Rest', description: 'A low island of firm ground in the reeds, with a stilt-hut for shelter and a pole hung with bells that ring when the mist comes in. Someone has stacked dry peat for the next traveller.' },
    onward: { name: 'the Lantern Post', description: 'A tall post beside the marsh way where the fen folk hang a light on foggy nights. Its iron arm creaks, and its box holds flint, wicks and a slate of messages.' },
    opportunity: 'At the Lantern Post, the slate of messages tells how the causeways hold on the road west.',
  },
  highland: {
    title: 'The High Road',
    opening: 'The road climbs. Trees give up, then hedges, then walls, until there is only heather and stone and a steady wind from the west. Far below, the country you have crossed lies small and folded. Up here the sky is close enough to touch.',
    ahead: 'Far behind in the east, dark weather sits on the mountain peaks like a crown on a sleeping head, while the road ahead drops west across the moor.',
    arrival: { name: 'Curlew Saddle', description: 'A grassy saddle between two hills where the road levels out for a breath. A drystone shelter crouches out of the wind, and a spring runs ice-cold into a stone basin worn smooth by hands.' },
    onward: { name: 'the Watch Cairn', description: 'A great cairn on the shoulder of the hill, where every traveller adds a stone. From its top you can see the road running west, and far behind in the east the dark knot of weather on the mountains.' },
    opportunity: 'From the top of the Watch Cairn, the road west lies clear to see, with the dark mountains far behind.',
  },
};

// ---------------------------------------------------------------------------
// Compiler
// ---------------------------------------------------------------------------
export const journeyChapterId = (ordinal: number) => `chapter-${ordinal + 1}`;
export const journeyArrivedFlag = (ordinal: number) => `journey-${ordinal}:arrived`;
export const JOURNEY_ARRIVAL = (ordinal: number) => `journey-${ordinal}:arrival`;
export const JOURNEY_ONWARD = (ordinal: number) => `journey-${ordinal}:onward`;

/** Extra content the encounters bring to a journey level, already compiled (src/game/levels.ts). */
export interface JourneyParts {
  setup: Effect[];
  locations: LocationDef[];
  features: FeatureDef[];
  items: ItemDef[];
  characters: CharacterDef[];
  affordances: AffordanceDef[];
  prebuild?: ChapterPlan['prebuild'];
  predicaments?: ChapterPlan['predicaments'];
}

/**
 * What a companion says when Aren talks with them, by level, so that no two levels tell the same scene. It names no
 * place and no thing that may not be there (a cart, a stable, a house): the road is wherever the level is.
 */
const COMPANION_TALK: Record<string, string[]> = {
  liss: [
    'Liss tells you, at length, how to keep your feet dry on a long road, and then, more quietly, that she is glad you are not walking it alone. Then she clears her throat and goes straight back to talking about boots.',
    'Liss walks beside you without speaking for a while, then looks across at you. “What do you remember best about the day before the storm?”',
    'Liss goes through the road ahead as if she were counting stitches: one stretch of it at a time, and none of it more than you can walk before dark. It is oddly steadying to hear it said so plainly.',
    'Liss is quiet for a long while, watching the road ahead, and then she asks, “What would you do if you were not afraid of getting it wrong?”',
    'Liss has decided that the packs should be repacked, and has repacked them, and now stands frowning at a lump that was not there before. “They were better the old way,” she mutters, and starts undoing the straps again.',
  ],
  wren: [
    'Wren invents a game where every crow you pass is worth a point and every magpie is worth two, and loses, and demands a recount.',
    'Wren decides that every stone worth kicking must be kicked exactly once, and keeps careful count, and will not say what the prize is.',
    'Wren announces a plan to sleep for two whole days when all this is over, and then asks, “What is the very first thing you are going to do?”',
    'Wren walks backwards in front of you for a while, telling a story about the road that gets longer and less likely with every turn.',
    'Wren has worked out a hand signal for every kind of weather, and shows you every one, and then uses the wrong one for the weather you are in.',
  ],
  waykeeper: [
    'The Brass Waykeeper reads you the weather it has written down since dawn, in order, with great seriousness. The weather has been mostly cloud.',
    'The Brass Waykeeper reports that it has counted every step since the last stopping place, and asks whether you would like to hear the figure.',
    'The Brass Waykeeper reads you a list of the marks it has passed today, one by one, and pauses over each as if it might be asked about it.',
    'The Brass Waykeeper asks, in its level voice, whether the road is shorter when two walk it. It says it is only asking for the record.',
    'The Brass Waykeeper announces that the day has been, on the whole, satisfactory, and asks whether it may write that down. It has already written it down.',
  ],
};
export function companionTalkText(companion: string, ordinal: number): string {
  const lines = COMPANION_TALK[companion] ?? COMPANION_TALK.liss!;
  return lines[Math.max(0, ordinal - 2) % lines.length]!;
}

/**
 * Looking along the road ahead, varied level by level so consecutive stretches of a campaign never repeat the same
 * look-around text. Kept weather- and region-neutral so every line fits farmland, river, wood, town, marsh or highland.
 */
const ROAD_LOOKS: readonly string[] = [
  'You stop where the ground rises a little and look along the road. It runs on west along the Lowland Road as far as you can see.',
  'You pause at the roadside and shade your eyes. Ahead, the Lowland Road stretches west in a long, steady line toward Varrow.',
  'You step clear of the edge and follow the road with your eyes. It holds west along the Lowland Road until distance takes the turn of it.',
  'You stand still a moment and sight down the road. The Lowland Road keeps its line west ahead, open and plain to follow.',
  'You look ahead from the crown of the road. It leads on west along the Lowland Road until the next bend hides it from view.',
  'You halt for a breath and measure the stretch ahead. The Lowland Road carries on west, clear for a good way on.',
];

const ROAD_DESCRIPTIONS: readonly string[] = [
  'The Lowland Road runs on west as far as you can see.',
  'The Lowland Road stretches west ahead of you toward Varrow.',
  'The worn track of the Lowland Road holds steady to the west.',
  'Ahead, the Lowland Road continues west until the next bend takes it out of sight.',
  'The Lowland Road carries on west from here, plain and well travelled.',
  'The Lowland Road leads west along this stretch, open ahead.',
];

export function roadLookText(ordinal: number, final: boolean): string {
  if (final) {
    return 'You stop where the ground rises a little and look along the road. It runs on west along the Lowland Road, while far behind in the east the weather over the mountains is very dark.';
  }
  return ROAD_LOOKS[Math.max(0, ordinal - 2) % ROAD_LOOKS.length]!;
}

export function roadDescriptionText(ordinal: number, final: boolean): string {
  if (final) {
    return 'The Lowland Road runs west ahead of you; far behind in the east, dark weather sits on the mountains.';
  }
  return ROAD_DESCRIPTIONS[Math.max(0, ordinal - 2) % ROAD_DESCRIPTIONS.length]!;
}

/** The journey level without its encounters: arrival -> onward. levels.ts wires the predicament site between them. */
export function compileJourneyBase(state: CampaignState, previous: ChapterPlan[], ordinal: number, f: JourneyFacts, draft: JourneyDraft, provenance: Provenance): ChapterPlan {
  const arrival = JOURNEY_ARRIVAL(ordinal);
  const onward = JOURNEY_ONWARD(ordinal);
  const arrived = journeyArrivedFlag(ordinal);
  const knownChars: CharacterDef[] = [];
  for (const id of f.companions) {
    const def = [...previous].reverse().flatMap((p) => p.characters).find((c) => c.id === id);
    if (def) knownChars.push(def);
  }
  const carried: ItemDef[] = [];
  for (const id of new Set(state.inventory.boy ?? [])) {
    const def = [...previous].reverse().flatMap((p) => p.items).find((i) => i.id === id);
    if (def) carried.push(def);
  }
  const markText = wayMarkText(ordinal, f.final, MARK_FACE[f.region]);
  const beat = compileOnwardBeat({ ordinal, region: f.region, final: f.final, onwardId: onward, onward: draft.onward, markText });
  // One recorded face for the level's way-mark, so the narrator never invents a different material on each read. Every
  // way of narrating the mark — the read, the leave-mark ask, and the arrival at it — carries the material, so a mark
  // cut "into the wood" on arrival is not read as "a stone".
  const face = MARK_FACE[f.region];
  const faceNoun = face.replace(/^an?\s+/i, '');
  // The whole noun and its words ("cairn stone", "cairn", "stone"), but never a tree alone: "the oak" in a wood is any oak.
  const faceAliases = [...new Set([faceNoun, ...faceNoun.split(/\s+/).filter((w) => !/^(?:oak|pine|ash|elm|yew|birch|alder|willow|rowan|hazel|beech)$/i.test(w))])];
  const material = `Only ever call it ${face}.`;
  beat.leadDescription = `${beat.leadDescription} The way-mark is ${face}.`;
  beat.leadFacts = [...beat.leadFacts, material];
  beat.onwardDescription = `${beat.onwardDescription} The way-mark is ${face}.`;
  beat.affordances = beat.affordances.map((a) => (a.id.includes('mark') ? { ...a, facts: [...a.facts, material] } : a));
  const talkCompanion = featuredCompanion(f);
  const talkName = talkCompanion ? NAMES[talkCompanion] : undefined;
  const aff: AffordanceDef[] = [
    {
      id: `journey-${ordinal}:look-around`, verb: 'examine', target: `journey-${ordinal}:road`, location: arrival, label: 'Look along the road ahead',
      aliases: ['look around', 'look along the road', 'look ahead', 'survey', 'look at the road'], once: true, hidden: false, effects: [], major: false, priority: 2, suggest: true, facts: [], free: true,
      text: roadLookText(ordinal, f.final),
    },
    ...(talkCompanion && talkName ? [{
      id: `journey-${ordinal}:talk-company`, verb: 'talk', target: talkCompanion, location: arrival, label: `Talk with ${talkName} for a while`,
      aliases: ['talk', 'chat', `talk to ${talkName.toLowerCase()}`, ...(talkCompanion === 'waykeeper' ? ['talk to the waykeeper', 'talk to waykeeper'] : [])], once: true, hidden: false, effects: [], major: false, priority: 1, suggest: true, facts: [], free: true,
      text: companionTalkText(talkCompanion, ordinal),
    } as AffordanceDef] : []),
    {
      id: `journey-${ordinal}:follow-lead`, verb: 'examine', target: `journey-${ordinal}:lead`, location: onward, label: f.final ? 'Look west along the last of the road' : 'Read what the way-mark says',
      aliases: [...new Set(['read', 'examine the mark', 'follow the lead', 'way-mark', 'mark', ...faceAliases, 'look west'])], once: true, hidden: false, major: true, priority: 9, suggest: true, facts: beat.leadFacts,
      text: beat.leadActionText,
      effects: [
        { set: arrived },
        { learn: { who: 'boy', fact: `journey-${ordinal}:lead`, kind: 'witnessed', summary: markText } },
        { event: { summary: `Aren reached ${draft.onward.name}.` } },
      ],
    },
    ...beat.affordances,
  ];
  const features: FeatureDef[] = [
    { id: `journey-${ordinal}:road`, name: 'the road', location: arrival, aliases: ['road', 'lane', 'way', 'lowland road'], hidden: false, descriptions: [{ text: roadDescriptionText(ordinal, f.final) }] },
    { id: `journey-${ordinal}:lead`, name: 'the way-mark', location: onward, aliases: [...new Set(['mark', 'way-mark', 'sign', 'marks', 'notice', 'board', 'slate', ...faceAliases])], hidden: false, descriptions: [{ text: beat.leadDescription }] },
    ...beat.features,
  ];
  const locations: LocationDef[] = [
    { id: arrival, name: draft.arrival.name, aliases: ['road', 'here', 'back'], descriptions: [{ text: draft.arrival.description }], exits: [{ to: onward, label: `Go on to ${draft.onward.name}` }] },
    { id: onward, name: draft.onward.name, aliases: ['onward', 'ahead', 'on', 'west', 'go on'], descriptions: [{ text: beat.onwardDescription }], exits: [{ to: arrival, label: `Go back to ${draft.arrival.name}` }] },
  ];
  return {
    schemaVersion: SCHEMA_VERSION,
    id: journeyChapterId(ordinal),
    title: draft.title,
    kind: 'generated',
    premise: draft.opportunity,
    start: { phase: 'road', locations: { boy: arrival } },
    setup: [
      { place: { who: 'boy', location: arrival } },
      { control: 'boy' },
      ...f.companions.map((c): Effect => ({ character: { id: c, location: arrival } })),
      ...beat.setup,
    ],
    phases: [{
      id: 'road', title: draft.title, control: 'boy', intro: draft.opening,
      objective: [{ when: { flag: arrived }, text: 'The way on is clear.' }, { when: { at: onward }, text: 'Read the way-mark, then go on.' }, { text: `Follow the road to ${draft.onward.name}.` }],
    }],
    locations,
    features,
    items: carried,
    characters: [...knownChars, ...beat.characters],
    affordances: aff,
    // The summary is what the player is told once at the end, and what the next level's writer is told happened: only the true end.
    terminals: [{
      id: `journey-${ordinal}:lead-found`, when: { flag: arrived },
      summary: f.final
        ? `You have reached ${draft.onward.name}, at the end of this stretch of the road. ${finalClosingText(f)}`
        : `You have reached ${draft.onward.name}, and the road goes on.`,
      continues: true,
    }],
    exclusive: previous.flatMap((p) => p.exclusive),
    opportunity: draft.opportunity,
    provenance,
  };
}

/** Render tokens like {he} for this campaign's Aren. */
export const renderJourney = (plan: ChapterPlan, state: CampaignState) => renderDeep(plan, state.protagonist.sex);

/** Whether the journey's lead has been reached in this state (tests and the preview). */
export const journeyDone = (ordinal: number, s: CampaignState) => evaluate({ flag: journeyArrivedFlag(ordinal) }, s);
