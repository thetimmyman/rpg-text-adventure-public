import type { StagedHintStage } from './schema';

/** Plain-language stage labels shown behind the Nudge control (lane-9-player-experience.md §4.3). */
export const NUDGE_STAGE_LABEL: Record<StagedHintStage, string> = {
  observation_cue: 'Notice',
  relevant_rule: 'Recall',
  suggested_experiment: 'Try',
  explicit_help: 'Tell me',
};
