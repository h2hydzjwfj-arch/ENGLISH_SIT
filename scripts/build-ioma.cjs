'use strict';
const esbuild = require('esbuild');
const path = require('path');

esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', 'public', 'ioma-3d-source.js')],
  outfile: path.join(__dirname, '..', 'public', 'ioma-3d.bundle.js'),
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'iife',
  target: ['es2020'],
  legalComments: 'none',
  logLevel: 'warning'
});
console.log('[ioma] 3D character bundle prepared');
