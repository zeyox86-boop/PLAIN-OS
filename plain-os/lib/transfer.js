'use strict';
/** Écrit un corps Fetch de façon incrémentale (sans garder l'archive en RAM). */
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

async function streamResponseToFile(body, filePath, opts = {}) {
  if (!body) throw new Error('Réponse sans corps (streaming indisponible)');
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  const meter = new Transform({
    transform(chunk, encoding, callback) {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
      bytes += data.length;
      hash.update(data);
      try {
        if (typeof opts.onProgress === 'function') opts.onProgress(bytes);
        callback(null, data);
      } catch (err) { callback(err); }
    },
  });
  const input = typeof body.getReader === 'function' ? Readable.fromWeb(body) : body;
  try {
    await pipeline(input, meter, fs.createWriteStream(filePath, { flags: 'wx' }));
    return { bytes, sha256: hash.digest('hex') };
  } catch (err) {
    await fsp.rm(filePath, { force: true }).catch(() => {});
    throw err;
  }
}

module.exports = { streamResponseToFile };
