import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayKey, timeKey, toUtc, weekDays } from '../src/calendar.ts';

const local = (iso: string) => `${dayKey(iso)} ${timeKey(iso)}`;

test('instants use the Tallinn day and a 24-hour clock around midnight', () => {
  assert.equal(local('2027-01-11T21:59:59.999Z'), '2027-01-11 23:59');
  assert.equal(local('2027-01-11T22:00:00Z'), '2027-01-12 00:00');
  assert.equal(local('2027-07-11T20:59:00Z'), '2027-07-11 23:59');
  assert.equal(local('2027-07-11T21:00:00Z'), '2027-07-12 00:00');
  assert.equal(local('2026-12-31T22:00:00Z'), '2027-01-01 00:00');
});
test('local times convert to UTC in winter, in summer and across a year boundary', () => {
  assert.equal(toUtc('2027-01-12', '08:30'), '2027-01-12T06:30:00.000Z');
  assert.equal(toUtc('2027-07-12', '20:30'), '2027-07-12T17:30:00.000Z');
  assert.equal(toUtc('2027-01-01', '00:00'), '2026-12-31T22:00:00.000Z');
  assert.equal(toUtc('2028-02-29', '23:59'), '2028-02-29T21:59:00.000Z');
});
test('days are added across leap days, years and clock changes', () => {
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(addDays('2027-03-27', 2), '2027-03-29');
  assert.equal(addDays('2027-11-01', -2), '2027-10-30');
  assert.equal(addDays('2027-01-12', 0), '2027-01-12');
});
test('weeks start on Monday, including for a Sunday and across a year boundary', () => {
  const week = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'];
  for (const day of week) assert.deepEqual(weekDays(day), week);
  assert.equal(weekDays('2027-01-04')[0], '2027-01-04');
  assert.deepEqual(weekDays('2027-03-28').slice(5), ['2027-03-27', '2027-03-28']);
});
test('the spring clock change skips 03:00 to 03:59', () => {
  assert.equal(local('2027-03-28T00:59:00Z'), '2027-03-28 02:59');
  assert.equal(local('2027-03-28T01:00:00Z'), '2027-03-28 04:00');
  assert.equal(toUtc('2027-03-28', '02:59'), '2027-03-28T00:59:00.000Z');
  assert.equal(toUtc('2027-03-28', '04:00'), '2027-03-28T01:00:00.000Z');
  for (const time of ['03:00', '03:30', '03:59']) {
    assert.throws(() => toUtc('2027-03-28', time), { name: 'RangeError', message: /skipped/ });
  }
});
test('the autumn clock change repeats 03:00 to 03:59', () => {
  assert.equal(local('2027-10-31T00:30:00Z'), '2027-10-31 03:30');
  assert.equal(local('2027-10-31T01:30:00Z'), '2027-10-31 03:30');
  assert.equal(toUtc('2027-10-31', '02:59'), '2027-10-30T23:59:00.000Z');
  assert.equal(toUtc('2027-10-31', '04:00'), '2027-10-31T02:00:00.000Z');
  for (const time of ['03:00', '03:30', '03:59']) {
    assert.throws(() => toUtc('2027-10-31', time), { name: 'RangeError', message: /twice/ });
  }
});
test('invalid days, times, instants and day counts are rejected', () => {
  for (const day of ['2027-02-29', '2027-04-31', '2027-13-01', '2027-1-1', '0000-01-01', '', '2027-01-01T00:00:00Z']) {
    assert.throws(() => toUtc(day, '12:00'), RangeError, day);
    assert.throws(() => addDays(day, 1), RangeError, day);
    assert.throws(() => weekDays(day), RangeError, day);
  }
  for (const time of ['24:00', '12:60', '9:00', '12:00:00', '12:00\n', '']) {
    assert.throws(() => toUtc('2027-01-12', time), RangeError, time);
  }
  // Without a Z, the machine's timezone would decide which instant is meant.
  for (const iso of ['2027-01-12T12:00:00', '2027-01-12T12:00:00+02:00', '2027-02-29T12:00:00Z', '2027-01-12', 'today']) {
    assert.throws(() => dayKey(iso), RangeError, iso);
    assert.throws(() => timeKey(iso), RangeError, iso);
  }
  for (const delta of [0.5, NaN, Infinity]) assert.throws(() => addDays('2027-01-12', delta), RangeError);
  assert.throws(() => addDays('9999-12-31', 1), RangeError);
});

test('reject a local time that would store year zero',()=>{
 assert.throws(()=>toUtc('0001-01-01','00:00'), RangeError)
})
