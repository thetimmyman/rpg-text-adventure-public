/**
 * Onward beats for generated road levels (src/game/journey.ts).
 *
 * Every road level ends on its way-mark (`journey-N:follow-lead`), which sets
 * the arrived flag. On non-final levels, a small onward beat is chosen
 * deterministically from `(ordinal, region)` across four kinds (`mark`,
 * `keeper`, `mark-asks`, `travellers`) so no two non-final levels of a campaign
 * share a kind. The final level keeps the plain mark.
 *
 * `REGION_LIFE` names no unreachable person, and is appended only when the
 * draft's onward place fits the region instead of clashing with it.
 */
import type { Region } from './predicaments/schema';
import type { AffordanceDef, CharacterDef, Effect, FeatureDef } from './schema';

export type OnwardKind = 'mark' | 'keeper' | 'mark-asks' | 'travellers';

export const ONWARD_KINDS: readonly OnwardKind[] = ['keeper', 'mark-asks', 'travellers', 'mark'];

/**
 * Per-region offset into `ONWARD_KINDS`. Chosen so that:
 * - any four consecutive ordinals in a single region cover all four kinds; and
 * - `campaign.json` ordinals 2..5 (river, wood, town, marsh) map to
 *   `keeper`, `mark`, `mark-asks`, `travellers` — all four kinds, no repeats.
 */
const REGION_SHIFT: Record<Region, number> = {
  river: 0,
  farmland: 1,
  wood: 2,
  highland: 2,
  town: 3,
  marsh: 3,
};

/** Each land's own place in a rotation of six, so two lands on the same step do not draw the same line. */
const REGION_INDEX: Record<Region, number> = { river: 0, farmland: 1, wood: 2, highland: 3, town: 4, marsh: 5 };

export function onwardKind(ordinal: number, region: Region, final: boolean): OnwardKind {
  if (final) return 'mark';
  const idx = (((ordinal - 2 + REGION_SHIFT[region]) % ONWARD_KINDS.length) + ONWARD_KINDS.length) % ONWARD_KINDS.length;
  return ONWARD_KINDS[idx]!;
}

/** People-free country detail at the onward place, three per region chosen by level: nothing named that a player could try and fail to meet, and no wind named, since the level's own opening sets the weather. */
export const REGION_LIFE: Record<Region, readonly [string, string, string]> = {
  river: [
    'A thread of chimney smoke rises from a cottage roof beyond the reeds.',
    'Current tugs at a moored punt along the bank, and ripples tap against its boards.',
    'A kingfisher darts low across the shallows and vanishes into the willows.',
  ],
  farmland: [
    'Smoke rises from a chimney behind the hedge, and somewhere a dog barks twice and gives up.',
    'Rooks lift from the stubble beyond the wall, circle once, and settle again.',
    'A scarecrow in a ragged coat stands over the furrows of an empty field.',
  ],
  wood: [
    'A jay scolds twice among the trunks and falls quiet.',
    'Dry leaves skitter across the track, and a squirrel spirals high into the canopy.',
    'Water drips steadily from the moss on an old limb onto the leaf-mould below.',
  ],
  marsh: [
    'A thin line of peat smoke leans over the reeds, and a heron lifts from the still water.',
    'Bog-cotton stands pale along the black ditches, and a snipe bursts up from the sedge.',
    'A moorhen slips into the rushes with a single splash, leaving widening rings on the pool.',
  ],
  highland: [
    'A handful of sheep graze the heather on the slope below the ridge.',
    'Two ravens ride an updraught past the tor, croaking once before dropping over the crest.',
    'Cloud-shadow races across the bracken on the opposite hill and is gone.',
  ],
  town: [
    'Shutters bang once along the lane, and pigeons clatter up from the slate roofs.',
    'An inn-sign creaks on its iron bracket overhead, and a stray cat slips under a yard gate.',
    'Coal-smoke drifts from the chimneys along the street, and a weathercock shifts on a gable.',
  ],
};

export function regionLifeLine(region: Region, ordinal: number, variation = ''): string {
  const lines = REGION_LIFE[region];
  // Skip a line every third level: two levels of the same region three apart (a campaign's L2 and L5) once drew the
  // same line ("a thin line of peat smoke").
  const k = ordinal - 2;
  const base = (((k + Math.floor(k / lines.length)) % lines.length) + lines.length) % lines.length;
  // Two campaigns at the same ordinal of the same land drew the same line (both met the river's door line at L2),
  // because the ordinal alone chose it. A campaign-varying key (the level's own onward name) turns the wheel a step.
  if (!variation) return lines[base]!;
  let h = 0;
  for (let i = 0; i < variation.length; i += 1) h = (h * 31 + variation.charCodeAt(i)) | 0;
  return lines[(((base + Math.abs(h)) % lines.length) + lines.length) % lines.length]!;
}

const REGION_CUES: Record<Region, RegExp> = {
  river: /\b(?:river|water|banks?|reeds?|ford|ferry|wharf|quay|jetty|landing|bridge|arch|lock|weir|shallows?|current|stream|channel|shingle|boats?|skiffs?|punts?|barges?|staithe?|towpath)\b/i,
  farmland: /\b(?:fields?|hedges?|hedgerows?|orchards?|barns?|farms?|crofts?|lanes?|walls?|pastures?|meadows?|drovers?|herds?|stubble|plows?|ploughs?|hay|ricks?|stiles?|gates?|corn|wheat|barley|mills?|carts?|stones?|crossroads)\b/i,
  wood: /\b(?:trees?|woods?|woodland|forest|ash|oak|birch|beech|pine|elm|yew|thorn|rowan|hazel|willow|boughs?|branch|branches|trunks?|clearings?|glades?|moss|mossy|ferns?|bracken|copse|thickets?|canopy|leaves|roots?|groves?)\b/i,
  marsh: /\b(?:marsh|marshes|marshy|fens?|bogs?|mires?|swamps?|reeds?|sedge|rushes?|tussocks?|causeways?|planks?|posts?|poles?|stilts?|water|pools?|mist|fog|foggy|peat|dykes?|dikes?|flood-banks?|drains?|channels?|shallows?|willows?)\b/i,
  highland: /\b(?:hills?|hillside|moors?|moorland|highlands?|cairns?|ridges?|saddles?|slopes?|heather|gorse|tors?|crags?|cliffs?|wind|windy|windswept|peaks?|mountains?|pass|stones?|fells?|scars?|knolls?|ledges?|outcrops?)\b/i,
  town: /\b(?:town|village|gate|gatehouse|street|lane|alley|square|market|cross|yard|inn|tavern|houses?|roofs?|cottages?|stalls?|tower|walls?|cobbles?|guild|hall|chapel|church|bridge|quay|wharf)\b/i,
};

const REGION_CLASH: Record<Region, { clash: RegExp; override: RegExp }> = {
  river: {
    clash: /\b(?:gorge|fissure|ravine|chasm|canyon|cavern|cave|peak|summit|glacier|desert|dunes?)\b/i,
    override: /\b(?:river|reeds?|ferry|boats?|wharf|quay|landing|shallows?)\b/i,
  },
  farmland: {
    clash: /\b(?:gorge|fissure|ravine|chasm|canyon|cavern|cave|crag|cliff|marsh|fen|bog|mire|wharf|quay)\b/i,
    override: /\b(?:fields?|hedges?|orchards?|barns?|farms?|pastures?)\b/i,
  },
  wood: {
    clash: /\b(?:gorge|fissure|chasm|canyon|cavern|street|market|square|wharf|quay)\b/i,
    override: /\b(?:trees?|woods?|woodland|forest|boughs?|trunks?|ash|oak)\b/i,
  },
  marsh: {
    clash: /\b(?:gorge|fissure|ravine|chasm|canyon|cavern|crag|cliff|street|market|square|orchard)\b/i,
    override: /\b(?:marsh|fen|bog|mire|reeds?|causeways?|peat)\b/i,
  },
  highland: {
    clash: /\b(?:street|market|square|wharf|quay|marsh|fen|bog|orchard|alley)\b/i,
    override: /\b(?:hills?|moors?|highlands?|cairns?|ridges?|heather)\b/i,
  },
  town: {
    clash: /\b(?:gorge|fissure|ravine|chasm|canyon|cavern|cave|crag|cliff|moor|moorland|marsh|fen|bog|forest)\b/i,
    override: /\b(?:town|village|street|houses?|roofs?|cottages?|inn|market|square)\b/i,
  },
};

/** Whether `REGION_LIFE[region]` agrees with the onward place the draft wrote. */
export function regionLifeFits(region: Region, onward: { name: string; description: string }): boolean {
  const text = `${onward.name} ${onward.description}`;
  if (!REGION_CUES[region].test(text)) return false;
  const guard = REGION_CLASH[region];
  if (guard.clash.test(text) && !guard.override.test(text)) return false;
  return true;
}

interface KeeperEntry {
  name: string;
  role: string;
  description: string;
  aliases: string[];
  sceneLine: string;
  label: string;
  affordanceAliases: string[];
  text: string;
  note: string;
}

const KEEPERS: Record<Region, KeeperEntry> = {
  river: {
    name: 'the ferry-hand',
    role: 'a hand who minds the river crossings',
    description: 'An old ferry-hand in a tarred coat, with river-silt dried grey at the cuffs. Calloused thumbs work a splice into a length of hemp line.',
    aliases: ['ferry-hand', 'ferry hand', 'boatman', 'ferryman', 'keeper'],
    sceneLine: 'Beside the way-mark, an old ferry-hand sits on an upturned tub, working a splice into a length of hemp line.',
    label: 'Speak with the ferry-hand',
    affordanceAliases: ['talk', 'chat', 'talk to the ferry-hand', 'speak with the ferry-hand', 'speak to the ferry-hand', 'talk to boatman'],
    text: 'The ferry-hand looks up from the hemp line and nods west along the Lowland Road. “Water is high in the ditches past here, so keep to the gravel crown until the ground rises.”',
    note: 'The ferry-hand by the way-mark said to keep to the gravel crown past the high ditches ahead.',
  },
  farmland: {
    name: 'the lane-warden',
    role: 'a warden who clears the field lanes',
    description: 'A sun-browned lane-warden in a patched canvas smock, carrying a billhook notched from hedge-work. Small twigs and dry burrs cling to the hem.',
    aliases: ['lane-warden', 'lane warden', 'warden', 'keeper'],
    sceneLine: 'Beside the way-mark, a lane-warden leans on a notched billhook, trimming a hazel stake.',
    label: 'Speak with the lane-warden',
    affordanceAliases: ['talk', 'chat', 'talk to the lane-warden', 'speak with the lane-warden', 'speak to the lane-warden', 'talk to warden'],
    text: 'The lane-warden sets the hazel stake down and squints west along the ruts. “Carts have churned the dips past the next corner, though the verges stay firm enough for walking.”',
    note: 'The lane-warden by the way-mark said the verges stay firm past the churned dips ahead.',
  },
  wood: {
    name: 'the charcoal-burner',
    role: 'a burner tending clamps in the timber',
    description: 'A lean charcoal-burner with soot in every crease of the knuckles and a sackcloth apron tied with twine. Woodsmoke hangs about the heavy wool coat.',
    aliases: ['charcoal-burner', 'charcoal burner', 'burner', 'woodsman'],
    sceneLine: 'Beside the way-mark, a charcoal-burner rests a soot-dark basket on the verge to cool.',
    label: 'Speak with the charcoal-burner',
    affordanceAliases: ['talk', 'chat', 'talk to the charcoal-burner', 'speak with the charcoal-burner', 'speak to the charcoal-burner', 'talk to burner'],
    text: 'The charcoal-burner wipes soot from one cheek and glances west down the track. “Fallen boughs were dragged clear of the road this morning, so you have open walking before dusk.”',
    note: 'The charcoal-burner by the way-mark said fallen boughs were cleared from the west track this morning.',
  },
  marsh: {
    name: 'the lamp-keeper',
    role: 'a keeper of the roadside lamps',
    description: 'A quiet lamp-keeper in waxed linen, carrying a tin oil-can and a bundle of dry rush wicks. Tallow stains mark the cuffs.',
    aliases: ['lamp-keeper', 'lamp keeper', 'keeper', 'lamplighter'],
    sceneLine: 'Beside the way-mark, a lamp-keeper stands with a tin oil-can, trimming a fresh rush wick.',
    label: 'Speak with the lamp-keeper',
    affordanceAliases: ['talk', 'chat', 'talk to the lamp-keeper', 'speak with the lamp-keeper', 'speak to the lamp-keeper', 'talk to keeper'],
    text: 'The lamp-keeper shuts the tin oil-can with a click and looks west along the causeway. “Mist comes up fast once the light goes, so watch for the white posts at the bends.”',
    note: 'The lamp-keeper by the way-mark said white posts mark the bends when mist rises.',
  },
  highland: {
    name: 'the hill shepherd',
    role: 'a shepherd watching the high road',
    description: 'A broad-shouldered shepherd wrapped in raw grey wool, with a horn-handled crook across both knees. Heather seed dusts the heavy boots.',
    aliases: ['hill shepherd', 'shepherd', 'herder'],
    sceneLine: 'Beside the way-mark, a hill shepherd sits out of the wind with a crook across both knees, winding grey wool.',
    label: 'Speak with the hill shepherd',
    affordanceAliases: ['talk', 'chat', 'talk to the hill shepherd', 'speak with the hill shepherd', 'talk to the shepherd', 'speak to the shepherd'],
    text: 'The hill shepherd tucks the loose end of the wool in and looks west along the ridge. “Wind comes straight off the tops past the next rise, though the stone shelters are dry inside.”',
    note: 'The hill shepherd by the way-mark said the stone shelters past the next rise are dry inside.',
  },
  town: {
    name: 'the gate-warden',
    role: 'a warden who tallies the Lowland Road',
    description: 'A grey-haired gate-warden in a neat wool cloak, holding a waxed slate and a stub of chalk. Old road-dust whitens the hem.',
    aliases: ['gate-warden', 'gate warden', 'warden', 'gatekeeper'],
    sceneLine: 'Beside the way-mark, a gate-warden stands with a waxed tally-slate and a stub of chalk.',
    label: 'Speak with the gate-warden',
    affordanceAliases: ['talk', 'chat', 'talk to the gate-warden', 'speak with the gate-warden', 'speak to the gate-warden', 'talk to warden'],
    text: 'The gate-warden taps the chalk against the slate and nods west along the Lowland Road. “Wagons got through from the west before noon, so the road ahead is clear enough.”',
    note: 'The gate-warden by the way-mark said wagons came through from the west before noon.',
  },
};

interface MarkAskEntry {
  cut: string;
  actionText: string;
  note: (onwardName: string) => string;
}

const MARK_ASKS: readonly MarkAskEntry[] = [
  {
    cut: 'ADD A STONE IF YOUR COMPANY CAME THROUGH.',
    actionText: 'You pick a flat grey stone from the verge and set it at the foot of the way-mark beside the others.',
    note: (place) => `Set a stone at the foot of the way-mark at ${place}.`,
  },
  {
    cut: 'CUT ONE TALLY TO SAY SOMEONE PASSED TODAY.',
    actionText: 'With the sharp edge of a flint from the verge, you scratch one clean tally beside the fresh marks.',
    note: (place) => `Left a fresh tally on the way-mark at ${place}.`,
  },
  {
    cut: 'DRAW A LINE FOR THE NEXT FEET AFTER YOURS.',
    actionText: 'You draw a pale chalky stone along the nearest face, leaving a straight white line beneath the others.',
    note: (place) => `Marked a line on the way-mark at ${place} for the next walkers.`,
  },
  {
    cut: 'TURN A WHITE STONE UP IF THE WAY BEHIND YOU IS CLEAR.',
    actionText: 'You turn a pale stone white-side up in the row along the foot of the way-mark.',
    note: (place) => `Turned a white stone up by the way-mark at ${place}.`,
  },
  {
    cut: 'SET A PEBBLE AT THE FOOT FOR THOSE COUNTING BEHIND YOU.',
    actionText: 'You choose a smooth pebble from the grit and set it in the small heap at the foot of the way-mark.',
    note: (place) => `Left a pebble at the foot of the way-mark at ${place}.`,
  },
  {
    cut: 'SCRATCH AN ARROW IF YOU KEEP TO THE LOWLAND ROAD.',
    actionText: 'With the corner of a sharp stone, you scratch a small arrow pointing west beside the older cuts.',
    note: (place) => `Scratched a westward arrow on the way-mark at ${place}.`,
  },
];

interface TravellerPair {
  name: string;
  role: string;
  description: string;
  aliases: string[];
  sceneLine: string;
  label: string;
  affordanceAliases: string[];
  text: string;
  note: string;
}

const TRAVELLERS: readonly TravellerPair[] = [
  {
    name: 'the two tin-pedlars',
    role: 'pedlars coming east along the Lowland Road',
    description: 'Two footsore tin-pedlars with lightened frames on their backs, coming east from the road ahead. Their kettle-hooks clink softly whenever they shift their weight.',
    aliases: ['tin-pedlars', 'tin pedlars', 'pedlars', 'peddlers', 'travellers', 'travelers', 'passers-by'],
    sceneLine: 'Two tin-pedlars coming from the west have set their packs down beside the way-mark to catch their breath.',
    label: 'Ask the two tin-pedlars about the road ahead',
    affordanceAliases: ['talk', 'chat', 'ask the tin-pedlars', 'ask the pedlars', 'talk to the pedlars', 'talk to the travellers', 'ask about the road ahead', 'news'],
    text: 'One of the tin-pedlars unstops a water-bottle and nods west along the road ahead. “The Lowland Road is dry past the next rise, and the mile-posts still stand where they ought to. Keep an eye on the ditches after dusk, that is all.”',
    note: 'Passing tin-pedlars said the Lowland Road ahead is dry and its mile-posts still stand.',
  },
  {
    name: 'the two salt-carriers',
    role: 'carriers coming east along the Lowland Road',
    description: 'Two salt-carriers in dusty wool, walking east from the road ahead with panniers nested on their shoulders. White salt-rime edges the straps.',
    aliases: ['salt-carriers', 'salt carriers', 'carriers', 'travellers', 'travelers', 'passers-by'],
    sceneLine: 'Two salt-carriers coming from the west pause beside the way-mark to shift their panniers.',
    label: 'Ask the two salt-carriers about the road ahead',
    affordanceAliases: ['talk', 'chat', 'ask the salt-carriers', 'ask the carriers', 'talk to the carriers', 'talk to the travellers', 'ask about the road ahead', 'news'],
    text: 'The older carrier rests one elbow on the wicker frame and looks west along the road. “The wells along the next stretch are running clear, and teams are getting through without trouble. Frost comes down sharp once the sun drops, though.”',
    note: 'Passing salt-carriers said the roadside wells ahead are clear and frost comes early after sundown.',
  },
  {
    name: 'the two drovers',
    role: 'drovers coming east from a western market',
    description: 'Two mud-booted drovers walking east with coiled halters looped over their shoulders. Road-chalk marks their coats.',
    aliases: ['drovers', 'two drovers', 'travellers', 'travelers', 'passers-by'],
    sceneLine: 'Two drovers coming the other way with empty halters stop beside the way-mark to shake pebbles from their boots.',
    label: 'Ask the two drovers about the road ahead',
    affordanceAliases: ['talk', 'chat', 'ask the drovers', 'ask the two drovers', 'talk to the drovers', 'talk to the travellers', 'ask about the road ahead', 'news'],
    text: 'One of the drovers points a thumb west along the Lowland Road, the way you are going. “The bridges held on the stretch we just walked, and folks are still trading by daylight. Nobody stays out on the open road after dark if they can help it.”',
    note: 'Passing drovers said the bridges on the Lowland Road ahead held and trade goes on by daylight.',
  },
  {
    name: 'the two timber-carters',
    role: 'carters coming east from the Lowland Road',
    description: 'Two timber-carters with coiled chains over their shoulders and fresh sawdust pale in the seams of their coats. They walk at an easy, measured pace.',
    aliases: ['timber-carters', 'timber carters', 'carters', 'two carters', 'travellers', 'travelers', 'passers-by'],
    sceneLine: 'Two timber-carters heading east have stopped by the way-mark to retie a coil of chain.',
    label: 'Ask the two timber-carters about the road ahead',
    affordanceAliases: ['talk', 'chat', 'ask the timber-carters', 'ask the carters', 'talk to the carters', 'talk to the travellers', 'ask about the road ahead', 'news'],
    text: 'The younger carter knots the cord tight and glances west down the road. “A fallen elm blocked a bend a few miles on, and a road-crew sawed it clear yesterday morning. You will have a clean track through.”',
    note: 'Passing timber-carters said a fallen tree further west was sawed clear of the road yesterday.',
  },
];

export interface OnwardBeat {
  kind: OnwardKind;
  onwardDescription: string;
  leadDescription: string;
  leadActionText: string;
  leadFacts: string[];
  setup: Effect[];
  features: FeatureDef[];
  characters: CharacterDef[];
  affordances: AffordanceDef[];
}

export function compileOnwardBeat(opts: {
  ordinal: number;
  region: Region;
  final: boolean;
  onwardId: string;
  onward: { name: string; description: string };
  markText: string;
}): OnwardBeat {
  const { ordinal, region, final, onwardId, onward, markText } = opts;
  const kind = onwardKind(ordinal, region, final);
  const life = regionLifeFits(region, onward) ? regionLifeLine(region, ordinal, onward.name) : undefined;
  const baseLead = 'Among the old marks and messages, one is newer than the rest. It is worth a closer look.';

  if (kind === 'keeper') {
    const keeper = KEEPERS[region];
    const keeperId = `journey-${ordinal}:keeper`;
    return {
      kind,
      onwardDescription: [onward.description, ...(life ? [life] : []), keeper.sceneLine, 'The road goes on past it.'].join(' '),
      leadDescription: baseLead,
      leadActionText: markText,
      leadFacts: [markText],
      setup: [{ character: { id: keeperId, status: 'present', location: onwardId } }],
      features: [],
      characters: [{
        id: keeperId,
        name: keeper.name,
        role: keeper.role,
        description: keeper.description,
        aliases: keeper.aliases,
        recurring: false,
      }],
      affordances: [{
        id: `journey-${ordinal}:talk-keeper`,
        verb: 'talk',
        target: keeperId,
        npc: keeperId,
        location: onwardId,
        label: keeper.label,
        aliases: keeper.affordanceAliases,
        once: true,
        hidden: false,
        free: true,
        major: false,
        priority: 4,
        suggest: true,
        facts: [keeper.note],
        text: keeper.text,
        effects: [
          { learn: { who: 'boy', fact: `journey-${ordinal}:keeper`, kind: 'hearsay', source: keeperId, summary: keeper.note } },
        ],
      }],
    };
  }

  if (kind === 'mark-asks') {
    // A mark-asks level comes once every ONWARD_KINDS.length steps, always at an odd step, so the step itself would only
    // ever reach the odd asks: count the turns of the cycle instead, offset by the land.
    const cycle = Math.floor((Math.max(2, ordinal) - 2 + REGION_SHIFT[region]) / ONWARD_KINDS.length);
    const idx = (((cycle + REGION_INDEX[region]) % MARK_ASKS.length) + MARK_ASKS.length) % MARK_ASKS.length;
    const ask = MARK_ASKS[idx]!;
    const cutId = `journey-${ordinal}:second-cut`;
    const leftFlag = `journey-${ordinal}:left-mark`;
    const secondSentence = `On the way-mark, below the newest cut, a second line, cut by another hand, asks: "${ask.cut}"`;
    const note = ask.note(onward.name);
    return {
      kind,
      onwardDescription: [onward.description, ...(life ? [life] : []), secondSentence, 'The road goes on past it.'].join(' '),
      leadDescription: `Among the old marks and messages, one is newer than the rest, and beneath it another hand has cut a second line: "${ask.cut}"`,
      leadActionText: `${markText} On the way-mark, below the newest cut, the second line, cut by another hand, asks: "${ask.cut}"`,
      leadFacts: [markText, `A second line on the way-mark, cut by another hand, reads: "${ask.cut}"`],
      setup: [],
      features: [{
        id: cutId,
        name: 'the second cut',
        location: onwardId,
        aliases: ['second cut', 'lower cut', 'second line', 'cut line'],
        hidden: false,
        descriptions: [
          { when: { flag: leftFlag }, text: `Below the newest cut, the second line, cut by another hand, reads: "${ask.cut}" Your own mark sits fresh beside the others.` },
          { text: secondSentence },
        ],
      }],
      characters: [],
      affordances: [{
        id: `journey-${ordinal}:leave-mark`,
        verb: 'use',
        target: cutId,
        location: onwardId,
        label: 'Leave your own mark',
        aliases: [
          'leave your own mark', 'leave my own mark', 'leave my mark', 'leave a mark',
          'make my mark', 'make a mark', 'add my mark', 'add a mark',
          'add a stone', 'set a stone', 'set a pebble', 'scratch a mark', 'carve a mark',
        ],
        once: true,
        hidden: false,
        free: true,
        major: false,
        priority: 4,
        suggest: true,
        facts: [note],
        text: ask.actionText,
        effects: [
          { set: leftFlag },
          { learn: { who: 'boy', fact: leftFlag, kind: 'witnessed', summary: note } },
        ],
      }],
    };
  }

  if (kind === 'travellers') {
    const cycle = Math.floor((Math.max(2, ordinal) - 2) / ONWARD_KINDS.length);
    const idx = (((cycle + REGION_SHIFT[region]) % TRAVELLERS.length) + TRAVELLERS.length) % TRAVELLERS.length;
    const pair = TRAVELLERS[idx]!;
    const travellersId = `journey-${ordinal}:travellers`;
    return {
      kind,
      onwardDescription: [onward.description, ...(life ? [life] : []), pair.sceneLine, 'The road goes on past it.'].join(' '),
      leadDescription: baseLead,
      leadActionText: markText,
      leadFacts: [markText],
      setup: [{ character: { id: travellersId, status: 'present', location: onwardId } }],
      features: [],
      characters: [{
        id: travellersId,
        name: pair.name,
        role: pair.role,
        description: pair.description,
        aliases: pair.aliases,
        recurring: false,
      }],
      affordances: [{
        id: `journey-${ordinal}:talk-travellers`,
        verb: 'talk',
        target: travellersId,
        npc: travellersId,
        location: onwardId,
        label: pair.label,
        aliases: pair.affordanceAliases,
        once: true,
        hidden: false,
        free: true,
        major: false,
        priority: 4,
        suggest: true,
        facts: [pair.note],
        text: pair.text,
        effects: [
          { learn: { who: 'boy', fact: `journey-${ordinal}:travellers`, kind: 'hearsay', source: travellersId, summary: pair.note } },
        ],
      }],
    };
  }

  return {
    kind: 'mark',
    onwardDescription: [onward.description, ...(life ? [life] : []), 'The road goes on past it.'].join(' '),
    leadDescription: baseLead,
    leadActionText: markText,
    leadFacts: [markText],
    setup: [],
    features: [],
    characters: [],
    affordances: [],
  };
}
