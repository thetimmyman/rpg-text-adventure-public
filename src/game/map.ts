/**
 * The Map: a level's places and the ways between them, as the player knows them.
 *
 * A level's map data (content/maps/maps.json, keyed by chapter id like the art
 * mappings) puts each place on a drawn chart and says when the player has been
 * told of a place or a way. buildKnownMap keeps only what the one you play has
 * stood in or been told of, and only ways already walked or told of, so nothing
 * ahead reaches the browser. It runs on the server, beside buildPlayerView.
 *
 * Visited is read from the state the engine already keeps, so saves need no new
 * field: where the one you play stands now, both ends of every exit taken in
 * this level (`go:<from>:<to>` in state.done), and the place of every action
 * done there. A way the story walks for you (no exit) says so with `walked`.
 */
import { z } from 'zod';
import { allAffordances, controlledLocation, evaluate } from './engine';
import { playerTextProblems } from './powers';
import { Condition, type AffordanceDef, type CampaignState, type ChapterPlan, type Effect } from './schema';
import { shownPerson } from './view';

const Id = z.string().min(1).max(80).regex(/^[a-z0-9][a-z0-9:_-]*$/, 'ids are lowercase kebab/colon');
/** A position on the chart, in percent of its width (x) and height (y). */
const Coord = z.number().min(0).max(100);
/** When the player has been told of a place or a way: a condition, or 'start' when the level's opening already names it. */
const Told = z.union([z.literal('start'), Condition]);
/** A line in the place panel, shown while its condition holds (always without one). Written for every build of Aren: no tokens. */
const MapNote = z.object({ when: Condition.optional(), text: z.string().min(1) }).strict();

const LocalPlace = z.object({
  /** A location of the chapter plan; its name comes from the plan. */
  location: Id,
  x: Coord,
  y: Coord,
  told: Told.optional(),
  notes: z.array(MapNote).default([]),
}).strict();

const RegionPlace = z.object({
  id: Id,
  name: z.string().min(1),
  x: Coord,
  y: Coord,
  /** Plan locations inside this place: standing in one of them is standing here. */
  contains: z.array(Id).default([]),
  told: Told.optional(),
  notes: z.array(MapNote).default([]),
}).strict();

const MapRoute = z.object({
  from: Id,
  to: Id,
  name: z.string().min(1).optional(),
  told: Told.optional(),
  /** For a way the story takes you along (no exit to take): walked once this holds. */
  walked: Condition.optional(),
}).strict();

export const LevelMap = z.object({
  local: z.object({ title: z.string().min(1), places: z.array(LocalPlace).min(1), routes: z.array(MapRoute).default([]) }).strict(),
  region: z.object({ title: z.string().min(1), places: z.array(RegionPlace).min(1), routes: z.array(MapRoute).default([]) }).strict().optional(),
}).strict();
export type LevelMap = z.infer<typeof LevelMap>;

export const MapFile = z.object({ mapSchemaVersion: z.literal(1), chapters: z.record(z.string(), LevelMap) }).strict();
export type MapFile = z.infer<typeof MapFile>;

// ---------------------------------------------------------------------------
// The known map: what the browser receives
// ---------------------------------------------------------------------------
/** here: where the one you play stands; visited: stood in before; heard: told of, never reached. */
export type PlaceStatus = 'here' | 'visited' | 'heard';

export interface KnownPlace {
  id: string;
  name: string;
  x: number;
  y: number;
  status: PlaceStatus;
  /** Who you know is there: only for the place you stand in. Absent where you cannot see. */
  people?: string[];
  notes: string[];
}

export interface KnownRoute {
  from: string;
  to: string;
  name?: string;
  status: 'walked' | 'heard';
}

export interface KnownScope {
  title: string;
  places: KnownPlace[];
  routes: KnownRoute[];
}

export interface KnownMap {
  local: KnownScope;
  region?: KnownScope;
}

const told = (t: z.infer<typeof Told> | undefined, state: CampaignState): boolean => (t === 'start' ? true : t ? evaluate(t, state) : false);
const notesFor = (notes: z.infer<typeof MapNote>[], state: CampaignState): string[] => notes.filter((n) => evaluate(n.when, state)).map((n) => n.text);

const affordanceIndex = new WeakMap<ChapterPlan, Map<string, AffordanceDef>>();
function affordanceById(plan: ChapterPlan, id: string): AffordanceDef | undefined {
  let index = affordanceIndex.get(plan);
  if (!index) {
    index = new Map(allAffordances(plan).map((a) => [a.id, a]));
    affordanceIndex.set(plan, index);
  }
  return index.get(id);
}

/** Every plan location the one you play has stood in during this level, read from the state (see the file comment). */
export function visitedLocations(plan: ChapterPlan, state: CampaignState): Set<string> {
  const out = new Set<string>();
  const here = controlledLocation(state);
  if (here) out.add(here);
  for (const id of state.done) {
    const a = affordanceById(plan, id);
    if (!a) continue;
    if (a.location && a.location !== 'any') out.add(a.location);
    // An exit is done only when it was taken (a refused exit is not recorded), so its far end was reached.
    if (a.id.startsWith('go:') && a.verb === 'go') out.add(a.target);
  }
  return out;
}

/** People you have met who stand in `location` now, besides the one you play. */
function peopleAt(plan: ChapterPlan, state: CampaignState, location: string): string[] {
  return Object.values(state.characters)
    .filter((c) => c.id !== state.control && shownPerson(plan, state, c.id))
    .filter((c) => ((state.locations as Record<string, string | undefined>)[c.id] ?? c.location) === location)
    .map((c) => c.name);
}

function knownRoutes(routes: z.infer<typeof MapRoute>[], known: Set<string>, state: CampaignState, exitTaken: (a: string, b: string) => boolean): KnownRoute[] {
  return routes.flatMap((r): KnownRoute[] => {
    // A way is drawn only between two places already on the map, so it never points at somewhere unknown.
    if (!known.has(r.from) || !known.has(r.to)) return [];
    const walked = exitTaken(r.from, r.to) || (r.walked ? evaluate(r.walked, state) : false);
    const status = walked ? 'walked' : told(r.told, state) ? 'heard' : undefined;
    return status ? [{ from: r.from, to: r.to, ...(r.name ? { name: r.name } : {}), status }] : [];
  });
}

/** The level's map as the player knows it: only places stood in or told of, only ways walked or told of. */
export function buildKnownMap(plan: ChapterPlan, state: CampaignState, level: LevelMap): KnownMap {
  const here = controlledLocation(state);
  const visited = visitedLocations(plan, state);
  const locations = new Map(plan.locations.map((l) => [l.id, l]));
  const taken = (a: string, b: string) => state.done.includes(`go:${a}:${b}`) || state.done.includes(`go:${b}:${a}`);

  const localPlaces = level.local.places.flatMap((p): KnownPlace[] => {
    const loc = locations.get(p.location);
    if (!loc) return [];
    const status: PlaceStatus | undefined = p.location === here ? 'here' : visited.has(p.location) ? 'visited' : told(p.told, state) ? 'heard' : undefined;
    if (!status) return [];
    return [{ id: p.location, name: loc.name, x: p.x, y: p.y, status, ...(status === 'here' ? { people: peopleAt(plan, state, here) } : {}), notes: notesFor(p.notes, state) }];
  });
  const local: KnownScope = {
    title: level.local.title,
    places: localPlaces,
    routes: knownRoutes(level.local.routes, new Set(localPlaces.map((p) => p.id)), state, taken),
  };
  if (!level.region) return { local };

  const regionPlaces = level.region.places.flatMap((p): KnownPlace[] => {
    const inside = p.contains.filter((id) => locations.has(id));
    const status: PlaceStatus | undefined = inside.includes(here) ? 'here' : inside.some((id) => visited.has(id)) ? 'visited' : told(p.told, state) ? 'heard' : undefined;
    return status ? [{ id: p.id, name: p.name, x: p.x, y: p.y, status, notes: notesFor(p.notes, state) }] : [];
  });
  return {
    local,
    region: {
      title: level.region.title,
      places: regionPlaces,
      routes: knownRoutes(level.region.routes, new Set(regionPlaces.map((p) => p.id)), state, () => false),
    },
  };
}

/**
 * Deterministic local map for a generated chapter that has no hand-placed entry in content/maps/maps.json.
 * Places are laid out left-to-right by BFS depth from the starting location, with barycenter ordering
 * within each layer to keep crossings down, and no `told` conditions so nothing ahead is spoiled.
 */
export function deriveGeneratedLevelMap(plan: ChapterPlan): LevelMap | undefined {
  if (plan.locations.length === 0) return undefined;

  const order = new Map(plan.locations.map((l, i) => [l.id, i]));
  const adj = new Map<string, Set<string>>(plan.locations.map((l) => [l.id, new Set()]));
  const routes: z.infer<typeof MapRoute>[] = [];
  const seenPairs = new Set<string>();

  for (const loc of plan.locations) {
    for (const exit of loc.exits) {
      if (exit.to === loc.id || !order.has(exit.to)) continue;
      adj.get(loc.id)!.add(exit.to);
      adj.get(exit.to)!.add(loc.id);
      const key = [loc.id, exit.to].sort().join(' ~ ');
      if (!seenPairs.has(key)) {
        seenPairs.add(key);
        routes.push({ from: loc.id, to: exit.to });
      }
    }
  }

  // BFS depth from the player's starting location; any disconnected locations follow in plan order.
  const startControl = plan.phases.find((p) => p.id === plan.start.phase)?.control ?? 'boy';
  const startLoc = plan.start.locations[startControl] ?? Object.values(plan.start.locations).find((id): id is string => Boolean(id));
  const root = startLoc && order.has(startLoc) ? startLoc : plan.locations[0]!.id;
  const depth = new Map<string, number>();
  const bfsFrom = (seed: string, baseDepth: number) => {
    const queue = [seed];
    depth.set(seed, baseDepth);
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi]!;
      const nextDepth = depth.get(cur)! + 1;
      const neighbors = [...adj.get(cur)!].sort((a, b) => order.get(a)! - order.get(b)!);
      for (const n of neighbors) {
        if (!depth.has(n)) {
          depth.set(n, nextDepth);
          queue.push(n);
        }
      }
    }
  };
  bfsFrom(root, 0);
  for (const loc of plan.locations) {
    if (!depth.has(loc.id)) {
      const maxD = Math.max(-1, ...depth.values());
      bfsFrom(loc.id, maxD + 1);
    }
  }

  const maxDepth = Math.max(0, ...depth.values());
  const layers: string[][] = Array.from({ length: maxDepth + 1 }, () => []);
  for (const loc of plan.locations) layers[depth.get(loc.id)!]!.push(loc.id);

  const coords = new Map<string, { x: number; y: number }>();
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));

  for (let d = 0; d < layers.length; d++) {
    const layer = layers[d]!;
    if (d > 0 && layer.length > 1) {
      // Order by the average y of already-placed neighbors in earlier layers to reduce crossings.
      layer.sort((a, b) => {
        const avg = (id: string) => {
          const ys = [...adj.get(id)!].map((n) => coords.get(n)?.y).filter((y): y is number => y !== undefined);
          return ys.length ? ys.reduce((s, y) => s + y, 0) / ys.length : 50;
        };
        const diff = avg(a) - avg(b);
        return Math.abs(diff) > 0.01 ? diff : order.get(a)! - order.get(b)!;
      });
    }

    const baseX = layers.length === 1 ? 50 : 16 + (d / (layers.length - 1)) * 68;
    for (let i = 0; i < layer.length; i++) {
      const id = layer[i]!;
      const y =
        layer.length === 1
          ? d === 0
            ? 50
            : d % 2 === 1
              ? 42
              : 58
          : 22 + (i / (layer.length - 1)) * 56;
      const maxNudge = layers.length > 1 ? Math.min(4, (68 / (layers.length - 1)) * 0.25) : 0;
      const xNudge = layer.length >= 3 ? (i % 2 === 1 ? maxNudge : -maxNudge) : 0;
      coords.set(id, { x: clamp(baseX + xNudge, 14, 86), y: clamp(y, 18, 82) });
    }
  }

  const places: z.infer<typeof LocalPlace>[] = plan.locations.map((loc) => {
    const pt = coords.get(loc.id)!;
    return { location: loc.id, x: pt.x, y: pt.y, notes: [] };
  });

  return {
    local: {
      title: plan.title.trim() || 'Local',
      places,
      routes,
    },
  };
}

// ---------------------------------------------------------------------------
// Authoring check (content:check and tests)
// ---------------------------------------------------------------------------
function walkCondition(c: Condition | undefined, fn: (c: Condition) => void) {
  if (!c) return;
  fn(c);
  if ('all' in c) c.all.forEach((x) => walkCondition(x, fn));
  else if ('any' in c) c.any.forEach((x) => walkCondition(x, fn));
  else if ('not' in c) walkCondition(c.not, fn);
}

function walkEffects(effects: Effect[], fn: (e: Effect) => void) {
  for (const e of effects) {
    fn(e);
    if ('if' in e) {
      walkEffects(e.then, fn);
      if (e.else) walkEffects(e.else, fn);
    }
  }
}

/** The ids a map condition may name: what the plan defines, and what its effects can make true. */
function planVocabulary(plan: ChapterPlan) {
  const characters = new Set<string>([...plan.characters.map((c) => c.id), ...Object.keys(plan.start.locations)]);
  const flags = new Set<string>(plan.features.map((f) => `seen:${f.id}`));
  const facts = new Set<string>();
  const promises = new Set<string>();
  const clocks = new Set<string>(plan.phases.flatMap((p) => (p.clock ? [p.clock.id] : [])));
  const lists: Effect[][] = [plan.setup, ...plan.affordances.flatMap((a) => [a.effects, ...(a.check ? [a.check.failEffects] : [])]), ...plan.phases.flatMap((p) => (p.clock ? [p.clock.onZero] : []))];
  for (const list of lists) {
    walkEffects(list, (e) => {
      if ('set' in e) flags.add(e.set);
      else if ('reveal' in e) flags.add(`seen:${e.reveal}`);
      else if ('learn' in e) facts.add(`${e.learn.who}:${e.learn.fact}`);
      else if ('promise' in e) promises.add(e.promise.id);
      else if ('clock' in e) clocks.add(e.clock.id);
    });
  }
  return {
    characters, flags, facts, promises, clocks,
    phases: new Set(plan.phases.map((p) => p.id)),
    locations: new Set(plan.locations.map((l) => l.id)),
    items: new Set(plan.items.map((i) => i.id)),
    done: new Set(allAffordances(plan).map((a) => a.id)),
  };
}

/** A map condition that names something the plan does not have can never hold (or always holds under a `not`): say what. */
function conditionProblems(v: ReturnType<typeof planVocabulary>, planId: string, c: Condition | undefined, where: string): string[] {
  const out: string[] = [];
  const who = (id: string) => { if (!v.characters.has(id)) out.push(`${where} names character ${id}, who is not in ${planId}`); return v.characters.has(id); };
  walkCondition(c, (x) => {
    if ('phase' in x) for (const p of [x.phase].flat()) if (!v.phases.has(p)) out.push(`${where} names phase ${p}, which ${planId} does not have`);
    if ('at' in x && !v.locations.has(x.at)) out.push(`${where} names location ${x.at}, which ${planId} does not have`);
    if ('knows' in x && who(x.knows.who) && !v.facts.has(`${x.knows.who}:${x.knows.fact}`)) out.push(`${where} needs ${x.knows.who} to know ${x.knows.fact}, which ${planId} never teaches`);
    if ('flag' in x && !v.flags.has(x.flag) && !x.flag.startsWith('adviser:')) out.push(`${where} reads flag ${x.flag}, which ${planId} never sets`);
    if ('done' in x && !v.done.has(x.done)) out.push(`${where} names action ${x.done}, which ${planId} does not have`);
    if ('has' in x && !v.items.has(x.has.item)) out.push(`${where} names item ${x.has.item}, which ${planId} does not define`);
    if ('status' in x) who(x.status.who);
    if ('disposition' in x) who(x.disposition.who);
    if ('clock' in x && !v.clocks.has(x.clock.id)) out.push(`${where} names clock ${x.clock.id}, which ${planId} does not have`);
    if ('promise' in x && !v.promises.has(x.promise.id)) out.push(`${where} names promise ${x.promise.id}, which ${planId} never makes`);
  });
  return out;
}

/** What is wrong with a level's map for its plan; empty when it is sound. */
export function mapProblems(plan: ChapterPlan, level: LevelMap): string[] {
  const out: string[] = [];
  const locationIds = new Set(plan.locations.map((l) => l.id));
  const placed = new Set<string>();
  for (const p of level.local.places) {
    if (!locationIds.has(p.location)) out.push(`local place ${p.location} is not a location of ${plan.id}`);
    if (placed.has(p.location)) out.push(`local place ${p.location} is placed twice`);
    placed.add(p.location);
  }
  for (const id of locationIds) if (!placed.has(id)) out.push(`location ${id} is not on the local map`);

  const pair = (a: string, b: string) => [a, b].sort().join(' ~ ');
  const checkRoutes = (scope: string, routes: z.infer<typeof MapRoute>[], ids: Set<string>) => {
    const seen = new Set<string>();
    for (const r of routes) {
      for (const end of [r.from, r.to]) if (!ids.has(end)) out.push(`${scope} route ${r.from} ~ ${r.to}: ${end} is not a ${scope} place`);
      if (r.from === r.to) out.push(`${scope} route ${r.from} ~ ${r.to} goes nowhere`);
      if (seen.has(pair(r.from, r.to))) out.push(`${scope} route ${r.from} ~ ${r.to} is listed twice`);
      seen.add(pair(r.from, r.to));
    }
    return seen;
  };
  const localRoutes = checkRoutes('local', level.local.routes, placed);
  // Every exit must have its way on the map, or taking it would leave nothing to draw.
  for (const l of plan.locations) for (const x of l.exits) if (!localRoutes.has(pair(l.id, x.to))) out.push(`exit ${l.id} -> ${x.to} has no local route`);

  if (level.region) {
    const regionIds = new Set<string>();
    const contained = new Set<string>();
    for (const p of level.region.places) {
      if (regionIds.has(p.id)) out.push(`region place ${p.id} is listed twice`);
      regionIds.add(p.id);
      for (const id of p.contains) {
        if (!locationIds.has(id)) out.push(`region place ${p.id} contains ${id}, which is not a location of ${plan.id}`);
        if (contained.has(id)) out.push(`location ${id} is inside two region places`);
        contained.add(id);
      }
    }
    checkRoutes('region', level.region.routes, regionIds);
  }

  // Every condition names only what the plan has, so a typo cannot hide a place, a way or a note for good (or show it for good).
  const vocab = planVocabulary(plan);
  const cond = (c: Condition | undefined, where: string) => out.push(...conditionProblems(vocab, plan.id, c, where));
  const told = (t: z.infer<typeof Told> | undefined, where: string) => { if (t && t !== 'start') cond(t, where); };
  const routeConds = (scope: string, routes: z.infer<typeof MapRoute>[]) => {
    for (const r of routes) {
      told(r.told, `${scope} route ${r.from} ~ ${r.to} told`);
      cond(r.walked, `${scope} route ${r.from} ~ ${r.to} walked`);
    }
  };
  const noteConds = (where: string, notes: z.infer<typeof MapNote>[]) => notes.forEach((n, i) => cond(n.when, `${where} note ${i + 1} when`));
  for (const p of level.local.places) {
    told(p.told, `local place ${p.location} told`);
    noteConds(`local place ${p.location}`, p.notes);
  }
  routeConds('local', level.local.routes);
  for (const p of level.region?.places ?? []) {
    told(p.told, `region place ${p.id} told`);
    noteConds(`region place ${p.id}`, p.notes);
  }
  routeConds('region', level.region?.routes ?? []);

  // Every place and way can appear: a place is where someone starts, told of, or the end of an exit; a way is an exit, told of or walked.
  const starts = new Set<string>(Object.values(plan.start.locations).filter((l): l is string => !!l));
  const exitInto = new Set(plan.locations.flatMap((l) => l.exits.map((x) => x.to)));
  const exitPairs = new Set(plan.locations.flatMap((l) => l.exits.map((x) => pair(l.id, x.to))));
  for (const p of level.local.places) {
    if (!starts.has(p.location) && !p.told && !exitInto.has(p.location)) out.push(`local place ${p.location} can never be shown: no one starts there, no exit leads in, and it has no told`);
  }
  for (const r of level.local.routes) {
    if (!exitPairs.has(pair(r.from, r.to)) && !r.told && !r.walked) out.push(`local route ${r.from} ~ ${r.to} can never be drawn: it is no exit and has neither told nor walked`);
  }
  for (const p of level.region?.places ?? []) {
    if (!p.told && !p.contains.length) out.push(`region place ${p.id} can never be shown: it contains no location and has no told`);
  }
  for (const r of level.region?.routes ?? []) {
    if (!r.told && !r.walked) out.push(`region route ${r.from} ~ ${r.to} can never be drawn: it has neither told nor walked`);
  }

  // Player-visible words: the same lint as the plan's own text, and no Aren tokens (map text is not rendered per build).
  for (const p of playerTextProblems({ id: plan.id, locations: plan.locations.map((l) => ({ name: l.name })), map: level } as { id: string })) out.push(`text ${p}`);
  const tokens = JSON.stringify(level).match(/\{[A-Za-z]+\}/g);
  if (tokens) out.push(`text has Aren tokens, which map text cannot render: ${[...new Set(tokens)].join(', ')}`);
  // One text serves Aren as a boy and as a girl, so it may not use the words a build swaps (other people's pronouns are fixed and fine).
  const texts = [level.local.title, ...level.local.places.flatMap((p) => p.notes.map((n) => n.text)), ...level.local.routes.flatMap((r) => (r.name ? [r.name] : [])),
    ...(level.region ? [level.region.title, ...level.region.places.flatMap((p) => [p.name, ...p.notes.map((n) => n.text)]), ...level.region.routes.flatMap((r) => (r.name ? [r.name] : []))] : [])];
  const gendered = texts.join('\n').match(/\b(boys?|girls?|lads?|lass(es)?|brothers?|sisters?|sons?|daughters?)\b/gi);
  if (gendered) out.push(`text uses words that differ between Aren as a boy and as a girl: ${[...new Set(gendered.map((w) => w.toLowerCase()))].join(', ')}`);
  return out;
}
