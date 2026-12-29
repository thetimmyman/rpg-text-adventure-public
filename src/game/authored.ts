/**
 * The registry of authored prologues. A chapter id names exactly one authored
 * file or directory, so a save that carries an id always gets that id's
 * content back, and an id this build does not know is refused rather than
 * answered with the current file.
 *
 * Pure: no file access here. src/game/content.ts reads what an entry points at.
 *
 *  - `prologue` is the frozen v1 prologue ("The Fall of Highcairn"). It stays
 *    byte-identical so old saves keep playing on it.
 *  - `the-last-lantern` is the rebuilt prologue, a directory of fragments
 *    merged by src/game/chapter-files.ts.
 */

export interface AuthoredEntry {
  /** The chapter id (state.chapterId, history, DB rows, art mappings). */
  id: string;
  /** What the player sees for the chapter: both prologues read "Prologue". */
  label: string;
  /** Path under the content root of a single chapter file. */
  file?: string;
  /** Path under the content root of a chapter directory (chapter.json and beat-N.json). */
  dir?: string;
}

/** The authored prologue a new campaign starts on. Old campaigns and saves keep the id they were made with ('prologue' is the frozen v1). */
export const CURRENT_PROLOGUE_ID = 'the-last-lantern';

const ENTRIES: readonly AuthoredEntry[] = [
  { id: 'prologue', label: 'Prologue', file: 'chapters/prologue.json' },
  { id: 'the-last-lantern', label: 'Prologue', dir: 'chapters/the-last-lantern' },
];

const BY_ID = new Map(ENTRIES.map((e) => [e.id, e]));

/** Every authored prologue id this build knows. */
export const AUTHORED_PROLOGUE_IDS: readonly string[] = ENTRIES.map((e) => e.id);

export function isAuthoredPrologueId(id: string): boolean {
  return BY_ID.has(id);
}

/** The registry entry for an id, or undefined for an id this build does not know. */
export function authoredEntry(id: string): AuthoredEntry | undefined {
  return BY_ID.get(id);
}

/** What the first chapter of a campaign is called on screen. Chapter ids that are not authored prologues read "Chapter two". */
export function chapterLabel(id: string): string {
  return BY_ID.get(id)?.label ?? 'Chapter two';
}
