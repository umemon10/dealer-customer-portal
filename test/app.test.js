'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const view = require('../public/appointment-view');
const fixtures = require('./fixtures/appointments.json');
const source = fs.readFileSync(require.resolve('../public/app.js'), 'utf8');

class Element {
  constructor(tagName = '') {
    this.tagName = tagName;
    this.children = [];
    this.listeners = {};
    this.dataset = {};
    this.textContent = '';
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); }
  async emit(type) { for (const handler of this.listeners[type] || []) await handler(); }
  showModal() { this.open = true; }
}

async function setup({ appointments = [fixtures.booked], response, postError, refreshError } = {}) {
  let time = Date.parse(fixtures.now);
  const elements = Object.fromEntries([
    'upcoming-list', 'past-list', 'message', 'cancel-dialog', 'cancel-summary', 'cancel-policy', 'cancel-confirm',
  ].map((id) => [id, new Element()]));
  const document = new Element();
  document.getElementById = (id) => elements[id];
  document.createElement = (tag) => new Element(tag);
  const window = new Element();
  window.PORTAL_CONFIG = { apiBaseUrl: 'http://api.example.test' };
  window.AppointmentView = {
    ...view,
    cancellationState: (appointment, date) => view.cancellationState(appointment, date ?? new Date(time)),
  };
  const requests = [];
  const timers = new Map();
  let timerId = 0;
  const fetch = async (url, options) => {
    requests.push({ url, options });
    if (options?.method === 'POST') {
      if (postError) throw new Error('Network failed');
      if (response?.ok) appointments = [fixtures.canceled];
      return response;
    }
    if (refreshError && requests.length > 1) throw new Error('Refresh failed');
    return { ok: true, json: async () => ({ appointments: structuredClone(appointments) }) };
  };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [time])); }
  }
  vm.runInNewContext(source, {
    window, document, fetch, Date: Clock,
    setTimeout: (callback, delay) => { timers.set(++timerId, { callback, delay }); return timerId; },
    clearTimeout: (id) => timers.delete(id),
  });
  await new Promise(setImmediate);
  return {
    elements, document, window, requests, timers,
    advance: (offset) => { time += offset; },
    button: () => elements['upcoming-list'].children[0].children.find((child) => child.tagName === 'button'),
    confirm: async () => {
      elements['cancel-dialog'].returnValue = 'confirm';
      await elements['cancel-dialog'].emit('close');
    },
  };
}

test('renders deadline and disabled explanation for checked-in and missing-metadata appointments', async () => {
  for (const appointment of [fixtures.checkedIn, { ...fixtures.booked, cancellation: undefined }]) {
    const app = await setup({ appointments: [appointment] });
    assert.equal(app.button().disabled, true);
    const text = app.elements['upcoming-list'].children[0].children.map((child) => child.textContent).join(' ');
    assert.match(text, appointment.cancellation ? /key drop.*service advisor/ : /information is unavailable.*call your dealer/);
    if (appointment.cancellation) assert.match(text, /Mar 4, 2026, 9:15:00.000 AM UTC/);
  }
});

test('canceled appointments render in history with a friendly label and no Cancel button', async () => {
  const app = await setup({ appointments: [fixtures.canceled] });
  const card = app.elements['past-list'].children[0];
  assert.ok(card.children.some((child) => child.textContent === 'Canceled'));
  assert.equal(card.children.some((child) => child.tagName === 'button'), false);
});

test('deadline timer disables the card and open confirmation at deadline plus 1ms', async () => {
  const app = await setup();
  assert.equal(app.button().disabled, false);
  await app.button().emit('click');
  assert.match(app.elements['cancel-policy'].textContent, /Mar 2, 2026, 9:15:00.000 AM UTC/);
  const timer = [...app.timers.values()][0];
  assert.equal(timer.delay, 1);
  app.advance(1);
  timer.callback();
  assert.equal(app.button().disabled, true);
  assert.equal(app.elements['cancel-confirm'].disabled, true);
  assert.match(app.elements['cancel-policy'].textContent, /deadline has passed.*call your dealer/);
  await app.confirm();
  assert.equal(app.requests.filter((request) => request.options).length, 0);
  assert.match(app.elements.message.textContent, /deadline has passed/);
});

test('stale click and background-tab focus recheck eligibility without submitting', async () => {
  const app = await setup();
  app.advance(1);
  await app.window.emit('focus');
  assert.equal(app.button().disabled, true);
  await app.button().emit('click');
  assert.notEqual(app.elements['cancel-dialog'].open, true);
  assert.match(app.elements.message.textContent, /deadline has passed/);
});

for (const cancellation of [fixtures.cutoff, fixtures.checkedIn.cancellation, fixtures.canceled.cancellation]) {
  test(`stale UI shows the API ${cancellation.reasonCode} refusal and refreshes`, async () => {
    const app = await setup({
      response: { ok: false, status: 409, json: async () => ({ error: cancellation.reason, cancellation }) },
    });
    await app.button().emit('click');
    await app.confirm();
    assert.equal(app.elements.message.textContent, cancellation.reason);
    assert.equal(app.requests.length, 3);
    assert.match(app.requests[1].url, /\/APT-1\/cancel$/);
  });
}

test('malformed expected refusals explain unavailable cancellation rather than generic retry', async () => {
  for (const json of [async () => ({}), async () => { throw new SyntaxError('Invalid JSON'); }]) {
    const app = await setup({ response: { ok: false, status: 409, json } });
    await app.button().emit('click');
    await app.confirm();
    assert.match(app.elements.message.textContent, /information is unavailable.*call your dealer/);
    assert.equal(app.requests.length, 3);
  }
});

test('refusal survives refresh failure and immediately disables the stale action', async () => {
  const cancellation = fixtures.checkedIn.cancellation;
  const app = await setup({
    refreshError: true,
    response: { ok: false, status: 409, json: async () => ({ error: cancellation.reason, cancellation }) },
  });
  await app.button().emit('click');
  await app.confirm();
  assert.ok(app.elements.message.textContent.startsWith(cancellation.reason));
  assert.match(app.elements.message.textContent, /couldn't load your appointments/);
  assert.doesNotMatch(app.elements.message.textContent, /Something went wrong/);
  assert.equal(app.button().disabled, true);
});

test('unexpected HTTP and network errors retain the technical failure message', async () => {
  for (const options of [{ response: { ok: false, status: 500 } }, { postError: true }]) {
    const app = await setup(options);
    await app.button().emit('click');
    await app.confirm();
    assert.equal(app.elements.message.textContent, 'Something went wrong. Please try again.');
    assert.equal(app.elements.message.dataset.tone, 'error');
  }
});

test('successful cancel refresh moves canonical canceled response into history', async () => {
  const app = await setup({ response: { ok: true, status: 200 } });
  await app.button().emit('click');
  await app.confirm();
  assert.equal(app.elements.message.textContent, 'Your appointment is canceled.');
  assert.equal(app.elements.message.dataset.tone, 'success');
  assert.ok(app.elements['past-list'].children[0].children.some((child) => child.textContent === 'Canceled'));
});
