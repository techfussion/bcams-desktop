#!/usr/bin/env node
const { spawn } = require('child_process');
const path = require('path');

const electronBin = path.resolve(
  __dirname,
  process.platform === 'win32' ? '../node_modules/.bin/electron.cmd' : '../node_modules/.bin/electron'
);
const vitestMjs = path.resolve(__dirname, '../node_modules/vitest/vitest.mjs');

const userArgs = process.argv.slice(2);
let isPackaging = false;
const filteredArgs = userArgs.filter((arg) => {
  if (arg === '--packaging') {
    isPackaging = true;
    return false;
  }
  return true;
});

const finalArgs = filteredArgs.length > 0 ? filteredArgs : ['run'];

const child = spawn(electronBin, [vitestMjs, ...finalArgs], {
  stdio: 'inherit',
  env: {
    ...process.env,
    ...(isPackaging ? { VITEST_PACKAGING: '1' } : {}),
    ELECTRON_RUN_AS_NODE: '1',
  },
});

child.on('exit', (code) => {
  process.exit(code !== null ? code : 0);
});


