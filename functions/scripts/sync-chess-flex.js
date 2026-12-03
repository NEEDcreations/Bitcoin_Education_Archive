#!/usr/bin/env node
'use strict';
// Copies the Chess Flex engine + puzzles block from functions/src/chessFlex.js
// (the source of truth) into quests.js. Run after editing chessFlex.js:
//   node functions/scripts/sync-chess-flex.js        (write)
//   node functions/scripts/sync-chess-flex.js --check (exit 1 if quests.js is stale)
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const START = '// <chess-flex-engine>';
const END = '// </chess-flex-engine>';

function block(text, file) {
    const i = text.indexOf(START);
    const j = text.indexOf(END);
    if (i < 0 || j < i) throw new Error('chess-flex-engine markers missing in ' + file);
    return { start: i, end: j + END.length, body: text.slice(i, j + END.length) };
}

function main() {
    const srcFile = path.join(root, 'functions/src/chessFlex.js');
    const dstFile = path.join(root, 'quests.js');
    const src = block(fs.readFileSync(srcFile, 'utf8'), srcFile);
    const dstText = fs.readFileSync(dstFile, 'utf8');
    const dst = block(dstText, dstFile);
    if (dst.body === src.body) { console.log('quests.js chess engine is in sync'); return 0; }
    if (process.argv.includes('--check')) { console.error('quests.js chess engine is stale; run node functions/scripts/sync-chess-flex.js'); return 1; }
    fs.writeFileSync(dstFile, dstText.slice(0, dst.start) + src.body + dstText.slice(dst.end));
    console.log('quests.js chess engine updated');
    return 0;
}

if (require.main === module) process.exit(main());
module.exports = { block: block, START: START, END: END };
