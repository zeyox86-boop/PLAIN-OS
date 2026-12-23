'use strict';
/**
 * gamepad.js — navigation à la manette (API Gamepad du navigateur).
 * Mapping « standard » :
 * axe 0 : gauche/droite, axe 1 : haut/bas (seuil 0,5)
 * bouton 0 : A/validation, 1 : B/retour, 8 : Select, 9 : Start,
 * 12/13/14/15 : croix directionnelle, 4/5 : gâchettes latérales.
 */
const AXIS_THRESHOLD = 0.5;

const ACTIONS = {
  confirm: { buttons: [0], label: 'A / Entrée' },
  back: { buttons: [1, 8], label: 'B / Retour' },
  start: { buttons: [9], label: 'Start' },
  left: { buttons: [14] },
  right: { buttons: [15] },
  up: { buttons: [12] },
  down: { buttons: [13] },
  pageLeft: { buttons: [4] },
  pageRight: { buttons: [5] },
};

function readPad(pad) {
  if (!pad) return null;
  const buttons = {};
  const raw = pad.buttons || [];
  if (Array.isArray(raw)) {
    raw.forEach((b, i) => {
      buttons[i] = !!(b && (b.pressed || (typeof b.value === 'number' && b.value > 0.5)));
    });
  } else if (typeof raw === 'object') {
    for (const [i, b] of Object.entries(raw)) {
      buttons[i] = !!(b && (b.pressed || (typeof b.value === 'number' && b.value > 0.5) || b === true));
    }
  }
  const axes = (pad.axes || []).map((a) => (typeof a === 'number' ? a : 0));
  return { buttons, axes, id: pad.id, index: pad.index };
}

function mapPad(pad) {
  const state = readPad(pad);
  if (!state) return null;
  const pressed = new Set();
  const [ax = 0, ay = 0] = state.axes;
  if (ax <= -AXIS_THRESHOLD) pressed.add('left');
  if (ax >= AXIS_THRESHOLD) pressed.add('right');
  if (ay <= -AXIS_THRESHOLD) pressed.add('up');
  if (ay >= AXIS_THRESHOLD) pressed.add('down');
  for (const [action, def] of Object.entries(ACTIONS)) {
    if ((def.buttons || []).some((b) => state.buttons[b])) pressed.add(action);
  }
  return { pressed, axes: state.axes, buttons: state.buttons };
}

function diffActions(prev, next, now = Date.now(), opts = {}) {
  const prevSet = prev instanceof Set ? prev : new Set(prev || []);
  const nextSet = next instanceof Set ? next : new Set(next || []);
  const actions = [];
  for (const action of nextSet) {
    if (!prevSet.has(action)) actions.push(action);
  }
  const repeatDelay = opts.repeatDelay || 400;
  const repeatRate = opts.repeatRate || 120;
  const lastRepeat = opts.lastRepeat || {};
  const dirs = ['left', 'right', 'up', 'down'];
  for (const dir of dirs) {
    if (!nextSet.has(dir)) { delete lastRepeat[dir]; continue; }
    const first = !prevSet.has(dir);
    const since = lastRepeat[dir] === undefined ? 0 : now - lastRepeat[dir];
    if (first || since >= (lastRepeat[dir] === 0 ? repeatDelay : repeatRate)) {
      actions.push(dir);
      lastRepeat[dir] = lastRepeat[dir] === undefined || first ? 0 : now;
    }
  }
  return { actions, lastRepeat };
}

function createPoller({ onAction, getGamepads = () => navigator.getGamepads?.() || [] } = {}) {
  let rafId = null;
  let prev = null;
  let lastRepeat = {};
  const tick = () => {
    const pads = getGamepads();
    const pad = Array.from(pads || []).find(Boolean);
    const next = pad ? mapPad(pad).pressed : new Set();
    if (next.size || prev?.size) {
      const { actions, lastRepeat: lr } = diffActions(prev, next, Date.now(), { lastRepeat });
      lastRepeat = lr;
      for (const a of actions) {
        if (typeof onAction === 'function') onAction(a);
      }
    }
    prev = next;
    rafId = requestAnimationFrame(tick);
  };
  return {
    start() { if (rafId === null) rafId = requestAnimationFrame(tick); },
    stop() { if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; } },
  };
}

module.exports = { mapPad, diffActions, readPad, createPoller, ACTIONS, AXIS_THRESHOLD };
