import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTHORED_PROLOGUE_IDS } from '../src/game/authored';
import { loadPrologue } from '../src/game/content';
import { availableAffordances, blankState, enterChapter, resolveActions } from '../src/game/engine';

for (const id of AUTHORED_PROLOGUE_IDS) {
  test(`Opening turn is reproducible for ${id}`, () => {
    const plan = loadPrologue('boy', id);
    const start = enterChapter(blankState(1), plan);
    assert.equal(start.state.chapterId, id);
    const before = structuredClone(start.state);
    const [choice] = availableAffordances(plan, start.state);
    assert.ok(choice);
    const result = resolveActions(plan, start.state, [choice.id]);
    assert.equal(result.state.turn, before.turn + 1);
    assert.deepEqual(start.state, before);
    assert.deepEqual(result, resolveActions(plan, start.state, [choice.id]));
  });
}
