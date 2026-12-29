/**
 * Words this world does not hold, shared by every check that reads model text: the narrator, replies and asides
 * (src/ai/story.ts) and model-written level text (journey, chapter two and concept realizations).
 *
 * A modern word breaks the world for a reader of any age. Gore is refused in level text because the game is restrained
 * in what it shows: a place may be grim, but its description is not a wound.
 */

/**
 * Modern words that belong to no part of this world. "Engine" (a siege engine), "battery" (guns), "motor" and "clock"
 * (a tower clock) are left out. "Watch" is a timepiece only when someone checks or looks at one: "the watch-fire" and
 * "the watch changes at dusk" pass. A clock is household only when it hangs on a wall or someone checks it as a
 * timepiece; "glances at the clock tower" passes. A spanner is a modern tool. The schoolroom and the office are modern
 * too (playtest 15: "the eraser end of the pencil against her notebook", "a chalkboard nailed to the stone cross"):
 * this world writes on slates and tally-sticks. "Pencil" stays, since three concepts use it. Printed notices are modern
 * too (playtest 17: "flyers pinned to a corkboard"): this world has a notice nailed to a post. So are knitwear and
 * denim, tin cans, and the learned "altitude" and "atmosphere" (playtest 18: "sweater", "tin cans").
 */
const MODERN_WORDS = /\b(?:diesel|petrol|gasoline|plastic|tarmac|asphalt|neon|electric(?:al)?|radio|telephone|headlights?|thermometers?|barometers?|balloons?|cameras?|photographs?|bicycles?|cigarettes?|spanners?|creepy|spooky|chalkboards?|blackboards?|whiteboards?|erasers?|notebooks?|clipboards?|textbooks?|classrooms?|homework|teatime|corkboards?|flyers?|fliers?|brochures?|stationery|ballpoints?|sticky\s+notes?|sweaters?|jumpers?|jeans|tin\s+cans?|altitudes?|atmospheres?)\b/i;
const WRISTWATCH = /\b(?:checks?|checking|checked|glances?\s+at|glanced\s+at|consults?|consulted|looks?\s+at|looked\s+at)\s+(?:his|her|their|a|the|your|its)\s+(?:wrist-?|pocket-?)?watch(?:es)?\b/i;
const WALL_CLOCK = /\b(?:(?:checks?|checking|checked|glances?\s+at|glanced\s+at|consults?|consulted|looks?\s+at|looked\s+at)\s+(?:his|her|their|a|the|your|its)\s+clock(?!\s*-?\s*towers?)|clocks?\s+on\s+the\s+wall|wall[-\s]clocks?)\b/i;

/**
 * Words with an offensive modern sense, never shown to a young player even in an old, innocent meaning ("a faggot of
 * sticks"). Read with the modern words, so every model-text check refuses them, and by a test over authored content.
 */
const OFFENSIVE_WORDS = /\b(?:faggots?|fags?|niggard(?:ly)?|retards?|retarded|gypp?(?:ed|ing)?|gypsy|gipsy|gypsies|spaz|spastic|tranny|midgets?|dykes?)\b/i;

/** The first word with an offensive modern sense in the text, if there is one. */
export function offensiveWordIn(text: string): string | undefined {
  const m = OFFENSIVE_WORDS.exec(text);
  return m ? m[0] : undefined;
}

/**
 * Words too learned for a twelve-year-old reader that a model reaches for as ornament ("the stone is a palimpsest of
 * old marks", playtest 15). Read with the modern words: either way the line is rewritten in plainer words.
 */
const HARD_WORDS = /\b(?:palimpsests?|liminal|susurr(?:us|ation|ations|ating)|petrichor|ineffable)\b/i;

/**
 * The first modern word in the text, if there is one (an offensive word counts: the world does not hold it either, and
 * so does a word too learned for the reader).
 */
export function modernWordIn(text: string): string | undefined {
  const m = OFFENSIVE_WORDS.exec(text) ?? MODERN_WORDS.exec(text) ?? WRISTWATCH.exec(text) ?? WALL_CLOCK.exec(text) ?? HARD_WORDS.exec(text);
  return m ? m[0] : undefined;
}

/** Plain words to say instead of an offensive one, for the refusal (playtest 17: a marsh level reached for "dykes"). */
const INSTEAD: [RegExp, string][] = [
  [/^dykes?$/i, '"flood-banks" or "banks"'],
  [/^gyps|^gips/i, '"travellers" or "the wagon folk"'],
  [/^midgets?$/i, '"small" or "short"'],
  [/^niggard/i, '"miser" or "mean"'],
];

/**
 * What a writer is told when its text holds a word this world does not (`modernWordIn`): a modern word is said in the
 * world's own words, a word too learned is said plainly, and a word with an offensive modern sense is named as one,
 * with plain words to use instead. "Modern word" is wrong for "dykes", a marsh word the game's own checks know as one,
 * and gave the level writer nothing to go on (playtest 17).
 */
export function worldWordProblem(text: string): string | undefined {
  const offensive = offensiveWordIn(text);
  if (offensive) {
    const instead = INSTEAD.find(([re]) => re.test(offensive))?.[1];
    return `"${offensive}" has an offensive modern sense this game never shows: ${instead ? `say ${instead}` : 'say it in other words'}`;
  }
  const word = modernWordIn(text);
  if (!word) return undefined;
  if (HARD_WORDS.test(word)) return `"${word}" is too learned a word for the reader: say it plainly`;
  return `"${word}" is a modern word this world does not hold: say it in the world's own words`;
}

/**
 * Gore as a detail of a place or a scene: blood, corpses, entrails, a severed limb. "Blood-red", "bloodroot", a "blood
 * debt" or "blood feud" and "kin by blood" are not a wound, and pass; nor is a severed rope or a severed bridge.
 */
const GORE = /\b(?:blood(?![-\s](?:red|root|debt|feud|kin|oath|line))|bloody|bloodied|blood-?stained|bloodstains?|gore|gory|corpses?|entrails|bleeding|severed\s+(?:heads?|hands?|arms?|legs?|limbs?|fingers?|ears?|necks?|feet|foot))\b/i;

/** The first gore word in the text, if there is one. */
export function goreIn(text: string): string | undefined {
  const m = GORE.exec(text);
  return m ? m[0] : undefined;
}

/**
 * Real places and legends of our own world, which no name in this one may carry ("Stonehenge Ford", playtest 14). Read
 * on names only (a place, a person, a level's title), never on prose: a concept's `source` names the tradition it
 * borrows from (Athens, Rome), and that is metadata, not a name in the world.
 */
const REAL_WORLD_NAMES = /\b(?:stonehenge|avebury|london|paris|rome|roman|athens|sparta|troy|trojan|babylon|jerusalem|egypt|egyptian|england|english|scotland|wales|ireland|france|french|germany|spain|italy|greece|greek|china|india|america|american|africa|europe|thames|nile|danube|rhine|camelot|avalon|atlantis|olympus|asgard|valhalla|hogwarts|narnia|mordor|gondor|westeros)\b/i;

/** The first real-world place or legend in a name, if there is one. */
export function realWorldNameIn(name: string): string | undefined {
  const m = REAL_WORLD_NAMES.exec(name);
  return m ? m[0] : undefined;
}
