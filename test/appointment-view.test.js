'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const view = require('../public/appointment-view');
const fixtures = require('./fixtures/appointments.json');

const now = new Date(fixtures.now);
const DAY_MS = 24 * 60 * 60 * 1000;

test('uses all canonical glossary labels and never exposes unknown raw values', () => {
  const labels = {
    booked: 'Booked',
    checked_in: 'Checked in',
    in_service: 'In service',
    ready_for_pickup: 'Ready for pickup',
    completed: 'Completed (vehicle picked up)',
    canceled: 'Canceled',
    no_show: 'No-show',
  };
  for (const [status, label] of Object.entries(labels)) {
    assert.equal(view.statusLabel(status), label);
  }
  for (const status of ['confirmed', 'cancelled', 'future_status', 'toString', null]) {
    assert.equal(view.statusLabel(status), 'Status unavailable');
  }
});

test('honors the API deadline inclusively and expires stale allowed metadata 1ms later', () => {
  for (const offset of [-1, 0, 1]) {
    assert.equal(view.canShowCancel(fixtures.booked, new Date(now.getTime() + offset)), offset <= 0);
  }
  assert.match(view.cancellationState(fixtures.booked, new Date(now.getTime() + 1)).message, /call your dealer/);
});

test('uses the supplied deadline rather than recalculating a policy window', () => {
  const appointment = { ...fixtures.booked, start: '2026-03-10T11:15:00.000Z' };
  assert.equal(view.canShowCancel(appointment, new Date(now.getTime() + 1)), false);
  assert.equal(view.canShowCancel({ ...appointment, cancellation: fixtures.cutoff }, new Date(now.getTime() - 1)), false);
});

test('never allows non-booked appointments, including check-in well before cutoff', () => {
  assert.equal(view.canShowCancel(fixtures.checkedIn, now), false);
  assert.equal(view.cancellationState(fixtures.checkedIn, now).message, fixtures.checkedIn.cancellation.reason);
  for (const status of ['checked_in', 'in_service', 'ready_for_pickup', 'completed', 'canceled', 'no_show', 'confirmed']) {
    assert.equal(view.canShowCancel({ ...fixtures.booked, status }, now), false, status);
  }
});

test('missing or malformed required metadata explicitly disables cancellation', () => {
  const allowed = fixtures.booked.cancellation;
  for (const cancellation of [
    undefined, null, {}, { ...allowed, allowed: 'true' },
    { ...allowed, deadline: null }, { ...allowed, deadline: '2026-02-30T09:15:00.000Z' },
    { ...allowed, deadline: '2026-03-02T09:15:00' },
    { ...allowed, reason: undefined }, { ...allowed, reasonCode: undefined },
    { ...allowed, reason: 'Inconsistent' },
    { ...fixtures.cutoff, reason: '' }, { ...fixtures.cutoff, reasonCode: 'unknown' },
  ]) {
    const state = view.cancellationState({ ...fixtures.booked, cancellation }, now);
    assert.equal(state.allowed, false);
    assert.equal(state.deadline, null);
    assert.match(state.message, /information is unavailable.*call your dealer/);
  }
});

test('closed canonical statuses go to history and every other status stays Upcoming', () => {
  const statuses = ['booked', 'checked_in', 'in_service', 'ready_for_pickup', 'completed', 'canceled', 'no_show', 'unknown'];
  const appointments = statuses.map((status) => ({ ...fixtures.booked, id: status, status }));
  const { upcoming, past } = view.splitAppointments(appointments, now);
  assert.deepEqual(upcoming.map((a) => a.id), ['booked', 'checked_in', 'in_service', 'ready_for_pickup', 'unknown']);
  assert.deepEqual(past.map((a) => a.id), ['completed', 'canceled', 'no_show']);
  assert.equal(view.canShowCancel(fixtures.canceled, now), false);
});

test('history includes future canceled and the exact 90-day boundary, using start not canceledAt', () => {
  const at = (offset) => new Date(now.getTime() - 90 * DAY_MS + offset).toISOString();
  const { upcoming, past } = view.splitAppointments([
    fixtures.canceled,
    ...['completed', 'canceled', 'no_show'].flatMap((status) => [
      { ...fixtures.canceled, id: `${status}-edge`, status, start: at(0) },
      { ...fixtures.canceled, id: `${status}-old`, status, start: at(-1) },
    ]),
  ], now);
  assert.deepEqual(upcoming, []);
  assert.deepEqual(past.map((a) => a.id), ['APT-1', 'completed-edge', 'canceled-edge', 'no_show-edge']);
});

test('orders Upcoming ascending and history descending by start time', () => {
  const appointments = [
    { ...fixtures.booked, id: 'later', start: '2026-03-05T11:15:00.000Z' },
    { ...fixtures.booked, id: 'earlier' },
    { ...fixtures.canceled, id: 'older', start: '2026-03-01T11:15:00.000Z' },
    { ...fixtures.canceled, id: 'newer' },
  ];
  const { upcoming, past } = view.splitAppointments(appointments, now);
  assert.deepEqual(upcoming.map((a) => a.id), ['earlier', 'later']);
  assert.deepEqual(past.map((a) => a.id), ['newer', 'older']);
});

test('formats the exact deadline including year, milliseconds and explicit UTC timezone', () => {
  assert.equal(view.formatDeadline('2026-03-02T09:15:12.345Z'), 'Mar 2, 2026, 9:15:12.345 AM UTC');
});

test('preserves expected API refusal and next action; malformed metadata is explicitly unavailable', () => {
  for (const cancellation of [fixtures.cutoff, fixtures.checkedIn.cancellation, fixtures.canceled.cancellation]) {
    assert.equal(view.refusalMessage(cancellation), cancellation.reason);
  }
  for (const cancellation of [null, {}, fixtures.booked.cancellation]) {
    assert.match(view.refusalMessage(cancellation), /information is unavailable.*call your dealer/);
  }
});
