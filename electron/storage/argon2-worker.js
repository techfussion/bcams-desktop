/**
 * BCAMS Desktop — Argon2id Worker Thread (Item 8 / O9)
 *
 * Executes CPU- and memory-intensive Argon2id hashing (64 MiB, 3 iterations)
 * off the Electron main event loop in a dedicated worker thread.
 */

const { parentPort } = require('worker_threads');
const { argon2id } = require('hash-wasm');
const crypto = require('crypto');

if (parentPort) {
  parentPort.on('message', async (msg) => {
    const { id, action, password, salt, iterations, memorySize, parallelism, hashLength, expectedHashHex } = msg;
    try {
      if (action === 'hash') {
        const saltBuf = Buffer.from(salt, 'hex');
        const encoded = await argon2id({
          password,
          salt: saltBuf,
          iterations,
          memorySize,
          parallelism,
          hashLength,
          outputType: 'encoded',
        });
        parentPort.postMessage({ id, success: true, result: encoded });
      } else if (action === 'verify') {
        const saltBuf = Buffer.from(salt, 'hex');
        const computedHex = await argon2id({
          password,
          salt: saltBuf,
          iterations,
          memorySize,
          parallelism,
          hashLength,
          outputType: 'hex',
        });
        const computedBuf = Buffer.from(computedHex, 'hex');
        const expectedBuf = Buffer.from(expectedHashHex, 'hex');
        const isMatch = computedBuf.length === expectedBuf.length && crypto.timingSafeEqual(computedBuf, expectedBuf);
        parentPort.postMessage({ id, success: true, result: isMatch });
      } else {
        parentPort.postMessage({ id, success: false, error: `Unknown action: ${action}` });
      }
    } catch (err) {
      parentPort.postMessage({ id, success: false, error: err.message });
    }
  });
}
