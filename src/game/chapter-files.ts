/**
 * The fragment loader. A chapter authored as a directory (chapter.json plus
 * beat-N.json fragments) is merged here into one plain ChapterPlan template,
 * with Aren tokens ({he}, {boy}, ...) still in it. Nothing downstream knows
 * about fragments: saves, the database, the validator and the engine only
 * ever see the merged plan.
 *
 * Merge rules:
 * - phases, features, affordances and setup effects are concatenated in beat
 *   order (beat-1 first); a duplicate id is an error naming both files.
 * - each locationVariants entry puts its descriptions before the base
 *   location's own (fallback) descriptions, in beat order. Every variant needs
 *   a `when` with a phase clause, and two variants of one location may not
 *   share the same phase-only `when`.
 * - a locationVariants entry's exits are appended to the base location's.
 * - any key a file is not allowed to carry is rejected.
 *
 * Partial mode merges whichever beat files exist and skips the whole-plan
 * requirements (at least one phase), so one content package can test alone.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { VALIDATOR_VERSION } from './validate';
import {
  AffordanceDef,
  ChapterPlan,
  CharacterDef,
  Condition,
  Effect,
  EncounterMeta,
  ExitDef,
  FeatureDef,
  ItemDef,
  LocationDef,
  PhaseDef,
  Provenance,
  SCHEMA_VERSION,
  TerminalDef,
  Description,
} from './schema';

const Id = z.string().min(1).max(80).regex(/^[a-z0-9][a-z0-9:_-]*$/, 'ids are lowercase kebab/colon');

/** One beat's additions to a location: siege-state descriptions and extra exits. */
export const LocationVariants = z.object({
  id: Id,
  descriptions: z.array(Description).default([]),
  exits: z.array(ExitDef).default([]),
}).strict();
export type LocationVariants = z.infer<typeof LocationVariants>;

/** A beat file: strict, and every part reuses the plan's own sub-schemas. */
export const Fragment = z.object({
  phases: z.array(PhaseDef).default([]),
  features: z.array(FeatureDef).default([]),
  affordances: z.array(AffordanceDef).default([]),
  setup: z.array(Effect).default([]),
  locationVariants: z.array(LocationVariants).default([]),
}).strict();
export type Fragment = z.infer<typeof Fragment>;

/** chapter.json: everything in a plan that is not a beat's own content. */
export const ChapterBase = z.object({
  schemaVersion: z.number().int().min(1).max(SCHEMA_VERSION).optional(),
  id: Id,
  title: z.string().min(1),
  kind: z.enum(['authored', 'generated']),
  premise: z.string().min(1),
  provenance: Provenance,
  start: z.object({ phase: Id, locations: z.partialRecord(z.enum(['boy', 'veteran']), Id) }).strict(),
  setup: z.array(Effect).default([]),
  characters: z.array(CharacterDef),
  items: z.array(ItemDef),
  locations: z.array(LocationDef).min(1),
  terminals: z.array(TerminalDef).min(1),
  exclusive: z.array(z.array(z.string())).default([]),
  opportunity: z.string().optional(),
  prebuild: Condition.optional(),
  encounterMeta: EncounterMeta.optional(),
}).strict();
export type ChapterBase = z.infer<typeof ChapterBase>;

export interface LoadChapterOptions {
  /** Merge whichever beat files exist and skip the whole-plan requirements. */
  partial?: boolean;
}

const BEAT_FILE = /^beat-(\d+)\.json$/;
const BASE_FILE = 'chapter.json';

function readFragmentJson(dir: string, file: string): unknown {
  try {
    return JSON.parse(readFileSync(join(dir, file), 'utf8')) as unknown;
  } catch (err) {
    throw new Error(`${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function parseFile<S extends z.ZodType>(schema: S, file: string, raw: unknown): z.output<S> {
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  const lines = r.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(file)'}: ${i.message}`);
  throw new Error(`${file}: ${lines.join('; ')}`);
}

/** The phases a `when` restricts to (a phase clause at the top or inside an `all`), or undefined. */
function phaseClause(c: Condition | undefined): string[] | undefined {
  if (!c) return undefined;
  if ('phase' in c) return [c.phase].flat();
  if ('all' in c) for (const x of c.all) {
    const s = phaseClause(x);
    if (s) return s;
  }
  return undefined;
}

/** The phases of a `when` that is nothing but a phase clause, as a stable key. */
function phaseOnlyKey(c: Condition | undefined): string | undefined {
  if (!c || !('phase' in c)) return undefined;
  return [...new Set([c.phase].flat())].sort().join('|');
}

/** Beat files in directory order of their number: beat-2 before beat-10. */
function listBeats(dir: string): string[] {
  const names = readdirSync(dir);
  const beats: { file: string; n: number }[] = [];
  for (const file of names) {
    if (file === BASE_FILE || !file.endsWith('.json')) continue;
    const m = BEAT_FILE.exec(file);
    if (!m) throw new Error(`${file}: not a chapter file (expected ${BASE_FILE} or beat-N.json)`);
    beats.push({ file, n: Number(m[1]) });
  }
  return beats.sort((a, b) => a.n - b.n).map((b) => b.file);
}

/** Records the file that first defined each id, and fails naming both files on a repeat. */
function uniqueIds(kind: string) {
  const seen = new Map<string, string>();
  return (id: string, file: string) => {
    const first = seen.get(id);
    if (first !== undefined) {
      throw new Error(`Duplicate ${kind} id "${id}": defined in ${first} and again in ${file}`);
    }
    seen.set(id, file);
  };
}

/**
 * Load a chapter directory into a ChapterPlan template. Tokens are left
 * unrendered, like loadPrologueTemplate. Throws an Error naming the file and
 * the problem.
 */
export function loadChapterDir(dir: string, opts: LoadChapterOptions = {}): ChapterPlan {
  const base = parseFile(ChapterBase, BASE_FILE, readFragmentJson(dir, BASE_FILE));
  const beats = listBeats(dir);

  const phases: PhaseDef[] = [];
  const features: FeatureDef[] = [];
  const affordances: AffordanceDef[] = [];
  const setup: Effect[] = [...base.setup];
  const checkPhase = uniqueIds('phase');
  const checkFeature = uniqueIds('feature');
  const checkAffordance = uniqueIds('affordance');

  const locations = base.locations.map((l) => ({ ...l, descriptions: [...l.descriptions], exits: [...l.exits] }));
  const baseLocationIds = new Set<string>();
  const checkLocation = uniqueIds('location');
  for (const l of base.locations) {
    checkLocation(l.id, BASE_FILE);
    baseLocationIds.add(l.id);
  }
  const variantsByLocation = new Map<string, { file: string; descriptions: Description[] }[]>();
  const exitsByLocation = new Map<string, z.infer<typeof ExitDef>[]>();
  const phaseOnlySeen = new Map<string, string>();

  for (const file of beats) {
    const frag = parseFile(Fragment, file, readFragmentJson(dir, file));
    for (const p of frag.phases) { checkPhase(p.id, file); phases.push(p); }
    for (const f of frag.features) { checkFeature(f.id, file); features.push(f); }
    for (const a of frag.affordances) { checkAffordance(a.id, file); affordances.push(a); }
    setup.push(...frag.setup);
    for (const lv of frag.locationVariants) {
      if (!baseLocationIds.has(lv.id)) throw new Error(`${file}: locationVariants names unknown location "${lv.id}"`);
      lv.descriptions.forEach((v, i) => {
        if (!phaseClause(v.when)) {
          throw new Error(`${file}: location "${lv.id}" description ${i + 1} needs a "when" with a phase clause`);
        }
        const key = phaseOnlyKey(v.when);
        if (key !== undefined) {
          const slot = `${lv.id}@${key}`;
          const first = phaseOnlySeen.get(slot);
          if (first !== undefined) {
            throw new Error(`Location "${lv.id}" has two variants for phase ${key}: ${first} and ${file}`);
          }
          phaseOnlySeen.set(slot, file);
        }
      });
      const list = variantsByLocation.get(lv.id) ?? [];
      list.push({ file, descriptions: lv.descriptions });
      variantsByLocation.set(lv.id, list);
      exitsByLocation.set(lv.id, [...(exitsByLocation.get(lv.id) ?? []), ...lv.exits]);
    }
  }

  for (const loc of locations) {
    const variants = (variantsByLocation.get(loc.id) ?? []).flatMap((v) => v.descriptions);
    loc.descriptions = [...variants, ...loc.descriptions];
    loc.exits = [...loc.exits, ...(exitsByLocation.get(loc.id) ?? [])];
  }

  const merged = {
    schemaVersion: SCHEMA_VERSION,
    id: base.id,
    title: base.title,
    kind: base.kind,
    premise: base.premise,
    provenance: base.provenance,
    start: base.start,
    setup,
    phases,
    locations,
    features,
    items: base.items,
    characters: base.characters,
    affordances,
    terminals: base.terminals,
    exclusive: base.exclusive,
    ...(base.opportunity !== undefined ? { opportunity: base.opportunity } : {}),
    ...(base.prebuild !== undefined ? { prebuild: base.prebuild } : {}),
    ...(base.encounterMeta !== undefined ? { encounterMeta: base.encounterMeta } : {}),
  };
  // A plan needs at least one phase; a partial load of the base alone has none yet.
  const schema = opts.partial ? ChapterPlan.extend({ phases: z.array(PhaseDef) }) : ChapterPlan;
  return parseFile(schema, `${dir} (merged plan)`, merged) as ChapterPlan;
}

/**
 * A stable digest of a plan (sha256 of its canonical JSON). scripts/check-content.ts
 * records it per sex in content/chapters/<id>.validated.json, and startCampaign may
 * skip runtime validation when the plan it is about to play hashes to the same value.
 * Hash the rendered plan exactly as the campaign plays it, after the zod parse.
 */
export function planHash(plan: ChapterPlan): string {
  return createHash('sha256').update(JSON.stringify(plan)).digest('hex');
}

/**
 * What a recorded proof also depends on besides the plan: the allegiance rules it was proved under and the
 * version of the engine and validator that proved it (VALIDATOR_VERSION, kept honest by tests/validator-version.test.ts).
 * A record whose key differs is not trusted, and the chapter is proved again at runtime.
 */
export function proofKey(rules: unknown): string {
  return createHash('sha256').update(JSON.stringify({ validator: VALIDATOR_VERSION, rules })).digest('hex');
}

/** The beat files present in a chapter directory, in beat order (empty when none yet). */
export function beatFiles(dir: string): string[] {
  return listBeats(dir);
}
