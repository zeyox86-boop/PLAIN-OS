'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const path = require('path');
const partyModule = require('../lib/ninogames-party');

function makeChild(pid, onStart) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.unref = () => {};
  child.kill = () => {
    if (child.exitCode === null) {
      child.exitCode = 0;
      setImmediate(() => child.emit('exit', 0));
    }
    return true;
  };
  setImmediate(() => {
    child.emit('spawn');
    if (onStart) onStart(child);
  });
  return child;
}

function createService() {
  const corePath = '/plain/easytier/easytier-core.exe';
  const cliPath = '/plain/easytier/easytier-cli.exe';
  const files = new Set([corePath, cliPath]);
  const calls = [];
  let nextPid = 1000;
  const fs = {
    existsSync: (target) => files.has(target),
    statSync: (target) => {
      if (!files.has(target)) {
        const error = new Error(`ENOENT: ${target}`);
        error.code = 'ENOENT';
        throw error;
      }
      return { isFile: () => true };
    },
  };
  const spawn = (exe, args, options) => {
    calls.push({ exe, args, options });
    if (exe === corePath) return makeChild(nextPid++);
    if (exe === cliPath && args.includes('node')) {
      return makeChild(nextPid++, (child) => {
        child.stdout.write('{"ipv4_addr":"10.244.244.1/24"}');
        child.stdout.end();
        child.exitCode = 0;
        child.emit('close', 0);
      });
    }
    throw new Error(`Unexpected process: ${exe} ${args.join(' ')}`);
  };
  const service = partyModule.createPartyService({
    platform: 'win32',
    arch: 'x64',
    path: path.posix,
    fs,
    spawn,
    bundledDir: '/bundle/easytier',
    userDataDir: '/plain',
    tempDir: '/tmp',
    env: {},
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 100)),
  });
  return { service, calls };
}

test('les codes EasyTier ont un format strict et une adresse IP client distincte de l’hôte', () => {
  const generated = partyModule.generatePartyCode();
  assert.match(generated.code, /^[a-f0-9]{8}-[a-f0-9]{12}$/);
  assert.deepEqual(partyModule.parsePartyCode(generated.code), {
    networkName: generated.networkName,
    networkSecret: generated.networkSecret,
  });
  assert.equal(partyModule.parsePartyCode('abcd1234-ef56ab78cdef; --unsafe'), null);
  for (let index = 0; index < 20; index += 1) {
    const ip = partyModule.randomClientIp([partyModule.HOST_IP]);
    assert.match(ip, /^10\.244\.244\.(?:[2-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|250)$/);
    assert.notEqual(ip, partyModule.HOST_IP);
  }
});

test('EasyTier est déclaré disponible seulement avec core et CLI', () => {
  const { service } = createService();
  assert.equal(service.isEasyTierInstalled(), true);
  assert.equal(service.getCorePath(), '/plain/easytier/easytier-core.exe');
  assert.equal(service.getCliPath(), '/plain/easytier/easytier-cli.exe');
});

test('EasyTier n’est pas déclaré présent lorsque les chemins attendus sont des dossiers', () => {
  const directories = new Set([
    '/plain/easytier/easytier-core.exe',
    '/plain/easytier/easytier-cli.exe',
  ]);
  const service = partyModule.createPartyService({
    platform: 'win32',
    path: path.posix,
    fs: {
      existsSync: (target) => directories.has(target),
      statSync: () => ({ isFile: () => false }),
    },
    bundledDir: '/bundle',
    userDataDir: '/plain',
    env: {},
  });
  assert.equal(service.isEasyTierInstalled(), false);
});

test('EasyTier déjà présent dans le PATH est réutilisé sans le recopier', () => {
  const files = new Set([
    '/system/easytier-core.exe',
    '/system/easytier-cli.exe',
  ]);
  const service = partyModule.createPartyService({
    platform: 'win32',
    path: path.posix,
    fs: { existsSync: (target) => files.has(target) },
    bundledDir: '/bundle',
    userDataDir: '/plain',
    env: { PATH: '/system' },
  });
  assert.equal(service.isEasyTierInstalled(), true);
  assert.equal(service.getEasyTierDir(), '/system');
});

test('une party attend la réponse RPC et lance EasyTier sans élévation ni processus système global', async () => {
  const { service, calls } = createService();
  const result = await service.hostParty();
  assert.equal(result.ok, true);
  assert.match(result.code, /^[a-f0-9]{8}-[a-f0-9]{12}$/);
  assert.equal(result.ip, partyModule.HOST_IP);
  assert.equal(service.getState().status, 'connected');
  assert.equal(service.getState().installed, true);
  assert.equal(Object.hasOwn(service.getState(), 'networkSecret'), false);

  const core = calls.find((call) => call.exe.endsWith('easytier-core.exe'));
  assert.ok(core);
  assert.equal(core.options.shell, undefined);
  assert.equal(core.options.windowsHide, true);
  assert.ok(core.args.includes('--network-secret'));
  assert.ok(!core.args.includes('--enable-udp-broadcast-relay'));
  assert.ok(calls.every((call) => !/powershell|taskkill|Start-Process/i.test(call.exe)));

  assert.deepEqual(await service.leaveParty(), { ok: true });
  assert.equal(service.getState().status, 'idle');
});

test('un code invalide n’installe ni ne démarre EasyTier', async () => {
  const { service, calls } = createService();
  const result = await service.joinParty('bad-code');
  assert.match(result.error, /Code invalide/);
  assert.equal(calls.length, 0);
});
