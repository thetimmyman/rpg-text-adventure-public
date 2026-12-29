/**
 * Loads authored, schema-validated content from content/. Canon is read-only
 * input: nothing in the game or AI layer writes under content/canon or
 * content/chapters at runtime. Generated chapters live in the database.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { ChapterPlan, Condition, type CampaignState } from './schema';
import { upgradePlan } from './migrate';
import { renderDeep, type Sex } from './protagonist';
import { type AllegianceRules, DEFAULT_RULES, evaluate } from './engine';
import { authoredEntry, CURRENT_PROLOGUE_ID } from './authored';
import { loadChapterDir } from './chapter-files';
import { MapFile, type LevelMap } from './map';
import { TravelGraph } from './autonomy';

const ROOT = process.env.RPG_CONTENT_DIR ?? join(process.cwd(), 'content');

const cache = new Map<string, unknown>();

function readJson(rel: string): unknown {
  const hit = cache.get(rel);
  if (hit) return hit;
  const parsed = JSON.parse(readFileSync(join(/*turbopackIgnore: true*/ ROOT, rel), 'utf8')) as unknown;
  cache.set(rel, parsed);
  return parsed;
}

const templates = new Map<string, ChapterPlan>();
const rendered = new Map<string, ChapterPlan>();
/** Test hook: serve an authored id from an absolute chapter directory instead of the registry's path. */
const overrides = new Map<string, string>();

/** Points an authored id at another chapter directory (absolute path), or back at the registry with undefined. Tests only. */
export function overrideAuthoredDir(id: string, absoluteDir: string | undefined): void {
  if (absoluteDir === undefined) overrides.delete(id);
  else overrides.set(id, absoluteDir);
  templates.delete(id);
  for (const k of [...rendered.keys()]) if (k.startsWith(`${id}:`)) rendered.delete(k);
}

/** Thrown for an id the registry does not know. Never answered with the current file. */
export class UnknownAuthoredChapter extends Error {
  constructor(readonly id: string) {
    super(`No authored chapter has the id "${id}".`);
  }
}

/** An authored prologue as written, with Aren tokens ({he}, {boy}, ...) still in it. Authoring and checks only. */
export function loadPrologueTemplate(id: string = CURRENT_PROLOGUE_ID): ChapterPlan {
  let plan = templates.get(id);
  if (!plan) {
    const entry = authoredEntry(id);
    if (!entry) throw new UnknownAuthoredChapter(id);
    const override = overrides.get(id);
    if (override) plan = loadChapterDir(override);
    else if (entry.dir) plan = loadChapterDir(join(/*turbopackIgnore: true*/ ROOT, entry.dir));
    else plan = ChapterPlan.parse(upgradePlan(readJson(entry.file!)));
    templates.set(id, plan);
  }
  return plan;
}

/** Load any authored chapter by id (prologue from registry OR authored directory under content/chapters/<id>). */
export function loadAuthoredChapter(sex: Sex = 'boy', id: string = CURRENT_PROLOGUE_ID): ChapterPlan {
  if (authoredEntry(id)) return loadPrologue(sex, id);
  const k = `authored:${id}:${sex}`;
  let plan = rendered.get(k);
  if (!plan) {
    const dir = join(/*turbopackIgnore: true*/ ROOT, 'chapters', id);
    if (!existsSync(join(dir, 'chapter.json'))) throw new UnknownAuthoredChapter(id);
    plan = renderDeep(loadChapterDir(dir), sex);
    rendered.set(k, plan);
  }
  return plan;
}

/** An authored prologue as a campaign plays it: rendered for Aren as a boy or a girl. */
export function loadPrologue(sex: Sex = 'boy', id: string = CURRENT_PROLOGUE_ID): ChapterPlan {
  const k = `${id}:${sex}`;
  let plan = rendered.get(k);
  if (!plan) {
    plan = renderDeep(loadPrologueTemplate(id), sex);
    rendered.set(k, plan);
  }
  return plan;
}

let maps: { file: MapFile } | { error: string } | undefined;
/** The map file, read once. A file that does not parse means no level shows a Map (logged once), never a broken payload. */
function mapFile(): MapFile | undefined {
  if (!maps) {
    try {
      maps = { file: MapFile.parse(readJson('maps/maps.json')) };
    } catch (e) {
      const error = e instanceof z.ZodError
        ? e.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(file)'}: ${i.message}`).join('; ')
        : (e as Error).message;
      maps = { error };
      console.error(`content/maps/maps.json cannot be read, so no level shows a Map: ${error}`);
    }
  }
  return 'file' in maps ? maps.file : undefined;
}

/** Why content/maps/maps.json cannot be read, or nothing when it reads; content:check fails on it. */
export function mapFileError(): string | undefined {
  mapFile();
  return maps && 'error' in maps ? maps.error : undefined;
}

/** A level's map data (content/maps/maps.json), or nothing when the level has none or the file is unreadable: then the story shows no Map. */
export function levelMapFor(chapterId: string): LevelMap | undefined {
  const file = mapFile();
  return file && Object.hasOwn(file.chapters, chapterId) ? file.chapters[chapterId] : undefined;
}

/** The chapter ids that have map data; content:check proves each one against its plan. */
export function mappedChapterIds(): string[] {
  return Object.keys(mapFile()?.chapters ?? {});
}

const RulesFile = z.object({
  allegiance: z.object({
    adviserAtStanding: z.number().int().min(1),
    opposingHostileOnPact: z.boolean(),
  }),
  revocation: z.object({
    covenantChargesPerChapter: z.number().int().min(1).optional(),
    allowOneTimeReconciliation: z.boolean().optional(),
  }).optional(),
}).passthrough();

export function loadRules(): AllegianceRules {
  try {
    const r = RulesFile.parse(readJson('anchors/rules.json'));
    return {
      ...DEFAULT_RULES,
      ...r.allegiance,
      ...(r.revocation ? { revocation: { covenantChargesPerChapter: r.revocation.covenantChargesPerChapter ?? 1, allowOneTimeReconciliation: r.revocation.allowOneTimeReconciliation ?? true } } : {}),
    };
  } catch {
    return DEFAULT_RULES;
  }
}

let travelGraphCache: { graph: TravelGraph | undefined } | undefined;

/** The authored travel graph (parsed once; it is static content). */
export function loadTravelGraph(): TravelGraph | undefined {
  if (!travelGraphCache) {
    try {
      travelGraphCache = { graph: TravelGraph.parse(readJson('world/travel-graph.json')) };
    } catch {
      travelGraphCache = { graph: undefined };
    }
  }
  return travelGraphCache.graph;
}

export const SpineMilestone = z.object({
  id: z.string(),
  summary: z.string(),
  allowedOutcomes: z.array(z.string()),
  when: Condition.optional(),
}).strict();
export type SpineMilestone = z.infer<typeof SpineMilestone>;

const Anchors = z.object({
  $comment: z.string().optional(),
  milestones: z.array(SpineMilestone),
  invariants: z.array(z.string()),
});
export type Anchors = z.infer<typeof Anchors>;

export interface SpineMilestoneStatus {
  id: string;
  summary: string;
  allowedOutcomes: string[];
  reached: boolean;
}

export function loadAnchors(): Anchors {
  return Anchors.parse(readJson('anchors/anchors.json'));
}

/** Evaluates the typed campaign spine (content/anchors/anchors.json) against state via engine.evaluate. */
export function evaluateSpine(
  anchors: Anchors,
  state: CampaignState,
  plan?: ChapterPlan,
): SpineMilestoneStatus[] {
  return anchors.milestones.map((m) => ({
    id: m.id,
    summary: m.summary,
    allowedOutcomes: m.allowedOutcomes,
    reached: Boolean(
      m.allowedOutcomes.some((o) => state.completed.includes(o) || state.history.some((h) => h.terminal === o)) ||
      (m.when && evaluate(m.when, state, plan)),
    ),
  }));
}

/** Canon text for prompts: compact, read-only, never written by generation. */
export function loadCanonText(name: 'world' | 'prose-guide' | 'characters'): string {
  const rel = `canon/${name}.md`;
  const hit = cache.get(rel);
  if (typeof hit === 'string') return hit;
  const text = readFileSync(join(/*turbopackIgnore: true*/ ROOT, rel), 'utf8');
  cache.set(rel, text);
  return text;
}
