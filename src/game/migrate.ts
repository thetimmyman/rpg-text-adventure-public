/**
 * Upgrades game data written by older versions to the current schema.
 *
 * Stored campaign states, snapshots and chapter plans keep the schema version
 * they were written with. Reading code calls these functions, so older rows
 * keep working without a database rewrite. Each step is pure and handles one
 * version bump; data from a newer version is refused, never guessed at.
 *
 *  1 -> 2: character creation. States gain the protagonist (the canon Aren,
 *          a boy, since that is who every older save was played as) and empty
 *          art pins. Plans only change their version number: version 1 plans
 *          contain no Aren tokens, so they render the same for anyone.
 *  2 -> 3: state contract step 3. World time, entity states,
 *          owners, encounters, agendas, committed world facts and causal event
 *          fields are all optional additive fields; existing saves keep exact
 *          behaviour with all additions absent.
 *  3 -> 4: recurring-cast plan state. Characters gain optional need,
 *          resources, capabilities, nextAction and nextCommitment. All absent
 *          on older saves, so only the version number changes.
 */
import { DEFAULT_PROTAGONIST } from './protagonist';
import { type CampaignState, type ChapterPlan, SCHEMA_VERSION } from './schema';

export class SchemaVersionError extends Error {
  constructor(readonly found: unknown) {
    super(`Game data has schema version ${String(found)}; this build understands up to ${SCHEMA_VERSION}.`);
  }
}

type Raw = Record<string, unknown>;

function versionOf(raw: Raw): number {
  const v = raw.schemaVersion;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new SchemaVersionError(v);
  if (v > SCHEMA_VERSION) throw new SchemaVersionError(v);
  return v;
}

const STATE_STEPS: Record<number, (raw: Raw) => Raw> = {
  1: (raw) => ({
    ...raw,
    schemaVersion: 2,
    protagonist: raw.protagonist ?? structuredClone(DEFAULT_PROTAGONIST),
    art: raw.art ?? {},
  }),
  2: (raw) => ({
    ...raw,
    schemaVersion: 3,
  }),
  3: (raw) => ({ ...raw, schemaVersion: 4 }),
};

const PLAN_STEPS: Record<number, (raw: Raw) => Raw> = {
  1: (raw) => ({ ...raw, schemaVersion: 2 }),
  2: (raw) => ({ ...raw, schemaVersion: 3 }),
  3: (raw) => ({ ...raw, schemaVersion: 4 }),
};

function upgrade<T>(input: unknown, steps: Record<number, (raw: Raw) => Raw>): T {
  if (!input || typeof input !== 'object') throw new SchemaVersionError(undefined);
  let raw = input as Raw;
  for (let v = versionOf(raw); v < SCHEMA_VERSION; v += 1) {
    const step = steps[v];
    if (!step) throw new SchemaVersionError(v);
    raw = step(raw);
  }
  return raw as T;
}

/** A campaign state (or snapshot state) at any known version, upgraded. Shape is not re-validated here. */
export function upgradeState(input: unknown): CampaignState {
  return upgrade<CampaignState>(input, STATE_STEPS);
}

/** A chapter plan at any known version, upgraded. Shape is not re-validated here. */
export function upgradePlan(input: unknown): ChapterPlan {
  return upgrade<ChapterPlan>(input, PLAN_STEPS);
}
