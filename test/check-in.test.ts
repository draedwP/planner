import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCheckIn, type Change, type Task } from '../src/check-in.ts';

const first: Task = Object.freeze({
  id: 'a', revision: 3, title: 'Practice', done: false, nextStep: 'Read',
  plannedAt: '2027-01-11T12:00:00Z', dueAt: '2027-01-12T17:00:00Z',
});
const second = Object.freeze({ ...first, id: 'b' });
const rows = Object.freeze([first, second]);
const ref = { id: 'a', expectedRevision: 3 };
const finish = { ...ref, kind: 'complete' } as const;

test('only the requested ID is completed even if titles are identical', () => {
  const update = applyCheckIn(rows, { ...finish, id: 'b' });
  assert.deepEqual(update, { ...second, revision: 4, done: true, nextStep: null });
  assert.equal(first.done, false);
  assert.equal(second.done, false);
});
test('partial completion records the remaining step and leaves the task open', () => {
  const update = applyCheckIn(rows, { ...ref, kind: 'progress', nextStep: '  Question 3  ' });
  assert.deepEqual(update, { ...first, revision: 4, nextStep: 'Question 3' });
});
test('moving a block leaves the deadline and status intact', () => {
  const plannedAt = '2027-01-12T16:00:00Z';
  const update = applyCheckIn(rows, { ...ref, kind: 'reschedule', plannedAt });
  assert.deepEqual(update, { ...first, revision: 4, plannedAt });
});
test('stale or replayed changes cannot overwrite the latest revision', () => {
  const updated = applyCheckIn(rows, { ...ref, kind: 'progress', nextStep: 'Review' });
  assert.throws(() => applyCheckIn([updated], finish), /Refresh/);
});
test('completed tasks cannot be reopened by a later progress update', () => {
  const updated = applyCheckIn(rows, finish);
  assert.throws(() => applyCheckIn([updated], {
    ...ref, expectedRevision: 4, kind: 'progress', nextStep: 'Do more',
  }), /already complete/);
});
test('unknown, empty and duplicate IDs are rejected', () => {
  assert.throws(() => applyCheckIn([second], finish), /one task/);
  assert.throws(() => applyCheckIn([first, first], finish), /one task/);
  assert.throws(() => applyCheckIn([{ ...first, id: '' }], { ...finish, id: '' }), /one task/);
});
test('a blank step cannot erase a previous next action', () => {
  assert.throws(() => applyCheckIn(rows, { ...ref, kind: 'progress', nextStep: '  ' }), /remaining/);
});
test('invalid dates, relative times and ambiguous local timestamps are rejected', () => {
  for (const plannedAt of ['2027-02-29T04:30:00Z', 'tomorrow', '2027-10-31T03:30:00', '2027-01-01T24:00:00Z']) {
    assert.throws(() => applyCheckIn(rows, { ...ref, kind: 'reschedule', plannedAt }), /UTC/);
  }
});
test('distinct UTC instants are preserved during a repeated local hour', () => {
  for (const plannedAt of ['2027-10-31T00:30:00.000Z', '2027-10-31T01:30:00.000Z']) {
    assert.equal(applyCheckIn(rows, { ...ref, kind: 'reschedule', plannedAt }).plannedAt, plannedAt);
  }
});
test('an expected revision ahead of the stored task is rejected', () => {
  assert.throws(() => applyCheckIn(rows, { ...finish, expectedRevision: 4 }), /Refresh/);
});
test('invalid stored revisions are rejected even when the expected revision matches', () => {
  // 0.9999999999999999 + 1 rounds to 2, so checking only the next revision would miss it.
  for (const revision of [-1, 0.9999999999999999, 1.5, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => applyCheckIn([{ ...first, revision }], { ...finish, expectedRevision: revision }),
      /Refresh/, `revision ${revision}`);
  }
});
test('an unknown change kind is rejected at runtime', () => {
  const change = { ...ref, kind: 'archive' } as unknown as Change;
  assert.throws(() => applyCheckIn(rows, change), /Unknown change/);
});
