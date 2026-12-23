'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const gp = require('../lib/gamepad');

function pad({ axes = [0, 0], buttons = {} } = {}) {
  const b = {};
  for (let i = 0; i < 17; i++) b[i] = !!buttons[i];
  return { id: 'pad', index: 0, axes, buttons: b };
}

test('mapPad : directions des axes', () => {
  assert.ok(gp.mapPad(pad({ axes: [0, -1] })).pressed.has('up'));
  assert.ok(gp.mapPad(pad({ axes: [0, 1] })).pressed.has('down'));
  assert.ok(gp.mapPad(pad({ axes: [-1, 0] })).pressed.has('left'));
  assert.ok(gp.mapPad(pad({ axes: [1, 0] })).pressed.has('right'));
  assert.equal(gp.mapPad(pad()).pressed.size, 0);
});

test('mapPad : croix directionnelle (boutons 12-15)', () => {
  assert.ok(gp.mapPad(pad({ buttons: { 13: true } })).pressed.has('down'));
  assert.ok(gp.mapPad(pad({ buttons: { 14: true } })).pressed.has('left'));
});

test('mapPad : boutons A, B, Start', () => {
  const s = gp.mapPad(pad({ buttons: { 0: true, 1: true, 9: true } })).pressed;
  assert.ok(s.has('confirm'));
  assert.ok(s.has('back'));
  assert.ok(s.has('start'));
});

test('diffActions : front uniquement', () => {
  const a = gp.diffActions(new Set(), new Set(['up']), 0);
  assert.deepEqual(a.actions, ['up']);
  const b = gp.diffActions(new Set(['up']), new Set(['up']), 16);
  assert.deepEqual(b.actions, []);
  const c = gp.diffActions(new Set(['up']), new Set(), 32);
  assert.deepEqual(c.actions, []);
});

test('diffActions : répétition directionnelle', () => {
  let prev = new Set();
  let lastRepeat = {};
  const pressed = new Set(['right']);
  const frames = [];
  for (const now of [0, 16, 300, 500, 620, 740, 900]) {
    const r = gp.diffActions(prev, pressed, now, { lastRepeat });
    lastRepeat = r.lastRepeat;
    if (r.actions.length) frames.push(now);
    prev = pressed;
  }
  // Premier front + répétitions après le délai initial.
  assert.ok(frames.length >= 4, `frames=${frames.join(',')}`);
  assert.equal(frames[0], 0);
});

test('createPoller : boucle avec fausse manette', () => {
  const actions = [];
  let rafCb = null;
  let pads = [];
  const poller = gp.createPoller({
    onAction: (a) => actions.push(a),
    getPads: () => pads,
    raf: (cb) => {
      rafCb = cb;
      return 1;
    },
  });
  poller.start();
  pads = [pad({ axes: [0, -1] })];
  rafCb(0);
  assert.deepEqual(actions, ['up']);
  pads = [pad({ axes: [0, -1] })];
  rafCb(1000);
  assert.ok(actions.filter((a) => a === 'up').length >= 2);
  poller.stop();
  assert.equal(poller.running, false);
});

test('firstPad ignore les manettes vides', () => {
  assert.equal(gp.firstPad([pad()]), null);
  const s = gp.firstPad([pad(), pad({ axes: [1, 0] })]);
  assert.ok(s.pressed.has('right'));
});
