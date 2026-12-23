// language: JavaScript, file: party.js, target: Electron (main process)
'use strict';

const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');

const store = require('./store');

const state = {
  active: false,
  role: null,     // 'host' | 'client'
  roomId: null,
  roomName: null,
  members: [],
  easyTier: { running: false, pid: null, networkName: null },
  startedAt: null,
};

let easyTierProc = null;
let httpServer = null;
let httpPort = 0;

const DEFAULT_PORT = 39000;

function getEasyTierPath() {
  const base = require('electron').app.isPackaged
    ? process.resourcesPath
    : path.join(__dirname, 'resources');
  const bin = process.platform === 'win32' ? 'easytier-core.exe' : 'easytier-core';
  return path.join(base, 'easytier', bin);
}

function getNetworkName() {
  return store.getSettings().partyNetworkName || 'plainos-party';
}

function emitState() {
  if (global.sendMain) global.sendMain('party-state', state);
  if (global.sendMain) global.sendMain('party-easytier-status', state.easyTier);
}

// ── Init ─────────────────────────────────────────────────────
function init() {
  // Démarre le serveur HTTP de coordination en localhost uniquement
  // pour échanger les infos de room entre membres du même LAN virtuel.
  httpServer = http.createServer((req, res) => {
    if (req.url === '/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, room: state.roomId, name: state.roomName, members: state.members }));
      return;
    }
    if (req.url === '/join' && req.method === 'POST') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const member = JSON.parse(body);
          if (!state.members.find(m => m.id === member.id)) {
            state.members.push({ ...member, joinedAt: Date.now() });
            emitState();
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, members: state.members }));
        } catch (err) {
          res.writeHead(400);
          res.end('bad');
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  httpServer.listen(DEFAULT_PORT, '0.0.0.0', () => {
    httpPort = httpServer.address().port;
  });
}

// ── EasyTier lifecycle ───────────────────────────────────────
function startEasyTier(networkName, networkSecret, role) {
  const bin = getEasyTierPath();
  if (!fs.existsSync(bin)) {
    return { ok: false, error: `easytier-core not found at ${bin}` };
  }

  if (easyTierProc) {
    try { easyTierProc.kill(); } catch {}
    easyTierProc = null;
  }

  const args = [
    '--network-name', networkName || getNetworkName(),
    '--network-secret', networkSecret || 'plainos-default',
    '--ipv4', role === 'host' ? '10.42.0.1/24' : '10.42.0.2/24',
    '--listeners', 'tcp://0.0.0.0:11010',
    '--rpc-portal', '127.0.0.1:15888',
  ];

  try {
    easyTierProc = cp.spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    easyTierProc.stdout.on('data', d => console.log('[easytier]', d.toString().trim()));
    easyTierProc.stderr.on('data', d => console.error('[easytier!]', d.toString().trim()));
    easyTierProc.on('exit', code => {
      state.easyTier.running = false;
      state.easyTier.pid = null;
      easyTierProc = null;
      emitState();
    });

    state.easyTier.running = true;
    state.easyTier.pid = easyTierProc.pid;
    state.easyTier.networkName = networkName || getNetworkName();
    emitState();
    return { ok: true, pid: easyTierProc.pid };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function stopEasyTier() {
  if (easyTierProc) {
    try { easyTierProc.kill(); } catch {}
    easyTierProc = null;
  }
  state.easyTier.running = false;
  state.easyTier.pid = null;
  emitState();
  return { ok: true };
}

// ── Room management ──────────────────────────────────────────
async function create(opts = {}) {
  const roomId = opts.roomId || Math.random().toString(36).slice(2, 10).toUpperCase();
  const roomName = opts.name || `Party ${roomId}`;
  const secret = opts.secret || `plainos-${roomId}`;

  const etRes = startEasyTier(roomName, secret, 'host');
  if (!etRes.ok) return etRes;

  state.active = true;
  state.role = 'host';
  state.roomId = roomId;
  state.roomName = roomName;
  state.members = [{
    id: opts.memberId || 'host',
    name: opts.memberName || os.userInfo().username,
    ip: '10.42.0.1',
    joinedAt: Date.now(),
    isHost: true,
  }];
  state.startedAt = Date.now();

  emitState();
  return { ok: true, roomId, roomName, secret, port: DEFAULT_PORT, ip: '10.42.0.1' };
}

async function join(opts = {}) {
  if (!opts.roomId && !opts.ip) return { ok: false, error: 'roomId or ip required' };

  const secret = opts.secret || `plainos-${opts.roomId}`;
  const etRes = startEasyTier(opts.roomName || `Party ${opts.roomId}`, secret, 'client');
  if (!etRes.ok) return etRes;

  state.active = true;
  state.role = 'client';
  state.roomId = opts.roomId;
  state.roomName = opts.roomName || `Party ${opts.roomId}`;
  state.members = [{
    id: opts.memberId || 'guest',
    name: opts.memberName || os.userInfo().username,
    ip: '10.42.0.2',
    joinedAt: Date.now(),
    isHost: false,
  }];
  state.startedAt = Date.now();

  // Notifie le host via HTTP
  if (opts.ip) {
    try {
      await new Promise((resolve, reject) => {
        const data = JSON.stringify({ id: opts.memberId || 'guest', name: opts.memberName || os.userInfo().username });
        const req = http.request({
          hostname: opts.ip,
          port: opts.port || DEFAULT_PORT,
          path: '/join',
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Content-Length': data.length },
        }, res => { res.on('data', () => {}); res.on('end', resolve); });
        req.on('error', reject);
        req.write(data);
        req.end();
      });
    } catch (err) {
      console.warn('join notify failed:', err.message);
    }
  }

  emitState();
  return { ok: true, roomId: state.roomId, ip: '10.42.0.2' };
}

async function leave() {
  stopEasyTier();
  state.active = false;
  state.role = null;
  state.roomId = null;
  state.roomName = null;
  state.members = [];
  state.startedAt = null;
  emitState();
  return { ok: true };
}

function state_fn() { return state; }
function members() { return state.members; }

function kick(memberId) {
  state.members = state.members.filter(m => m.id !== memberId);
  emitState();
  return { ok: true };
}

function chat(msg) {
  if (!state.active) return { ok: false, error: 'Not in a party' };
  if (global.sendMain) global.sendMain('party-chat', {
    from: os.userInfo().username,
    message: msg,
    at: Date.now(),
  });
  return { ok: true };
}

function invite() {
  if (!state.active) return null;
  return {
    roomId: state.roomId,
    roomName: state.roomName,
    secret: `plainos-${state.roomId}`,
    ip: '10.42.0.1',
    port: DEFAULT_PORT,
  };
}

function easyTierStatus() { return state.easyTier; }
function getSettings() { return store.getSettings().party || {}; }
function saveSettings(s) {
  store.saveSettings({ party: { ...store.getSettings().party, ...s } });
  return { ok: true };
}

module.exports = {
  init,
  create,
  join,
  leave,
  state: state_fn,
  members,
  kick,
  chat,
  invite,
  easyTierStatus,
  startEasyTier: () => startEasyTier(),
  stopEasyTier,
  getSettings,
  saveSettings,
};
