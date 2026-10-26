#!/usr/bin/env node
'use strict';

// Copies pinned third-party browser libraries from node_modules into public/vendor (self-hosted, CSP 'self').
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const vendor = path.join(root, 'public', 'vendor');
fs.mkdirSync(vendor, { recursive: true });

const files = [
  ['node_modules/chart.js/dist/chart.umd.js', 'chart.umd.js'],
  ['node_modules/lucide/dist/umd/lucide.min.js', 'lucide.min.js'],
];
for (const [src, dest] of files) {
  fs.copyFileSync(path.join(root, src), path.join(vendor, dest));
  console.log(`vendor: ${dest}`);
}
