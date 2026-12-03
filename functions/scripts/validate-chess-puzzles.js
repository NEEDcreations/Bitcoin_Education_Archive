#!/usr/bin/env node
'use strict';
// Proves every Chess Flex puzzle has at least one legal mate in one and lists
// every mating move (all of them are accepted in the app and on the server).
//
//   node functions/scripts/validate-chess-puzzles.js
//   node functions/scripts/validate-chess-puzzles.js --json
//   node functions/scripts/validate-chess-puzzles.js --xcheck /path/to/node_modules/chess.js
//
// --xcheck re-derives the mating moves with chess.js (BSD-2) as an independent
// engine and fails on any disagreement. chess.js is not a repo dependency.
// Exit code 1 when any puzzle fails.
const path = require('path');
const ChessFlex = require(path.join(__dirname, '..', 'src', 'chessFlex.js'));

function toFen(p) {
    const rows = [];
    for (let r = 8; r >= 1; r--) {
        let s = '', empty = 0;
        for (const f of 'abcdefgh') {
            const pc = p.pieces[f + r];
            if (!pc) { empty++; continue; }
            if (empty) { s += empty; empty = 0; }
            s += pc[0] === 'w' ? pc[1] : pc[1].toLowerCase();
        }
        if (empty) s += empty;
        rows.push(s);
    }
    return rows.join('/') + ' ' + p.turn + ' ' + (p.castling || '-') + ' ' + (p.ep || '-') + ' 0 1';
}

function xcheckMates(Chess, p) {
    const game = new Chess(toFen(p));
    return game.moves({ verbose: true }).filter(function (m) {
        const g = new Chess(game.fen());
        g.move(m);
        return g.isCheckmate();
    }).map(function (m) { return m.from + m.to + (m.promotion || ''); }).sort();
}

function run(argv) {
    const json = argv.includes('--json');
    const xi = argv.indexOf('--xcheck');
    let Chess = null;
    if (xi !== -1) Chess = require(path.resolve(argv[xi + 1])).Chess;
    const ids = new Set();
    const report = ChessFlex.PUZZLES.map(function (p) {
        const v = ChessFlex.validate(p);
        if (ids.has(p.id)) { v.ok = false; v.errors.push('duplicate id'); }
        ids.add(p.id);
        if (Chess && v.ok) {
            const other = xcheckMates(Chess, p);
            if (other.join(',') !== v.mates.slice().sort().join(',')) {
                v.ok = false;
                v.errors.push('chess.js disagrees: ' + other.join(','));
            }
        }
        v.turn = p.turn;
        return v;
    });
    const bad = report.filter(function (r) { return !r.ok; });
    if (json) {
        console.log(JSON.stringify({ total: report.length, bad: bad.length, xcheck: !!Chess, puzzles: report }, null, 1));
    } else {
        report.forEach(function (r) {
            console.log((r.ok ? 'OK  ' : 'BAD ') + r.id + ' ' + (r.turn === 'b' ? 'black' : 'white') + ' to move  mates: ' + (r.mates.join(', ') || '-') + (r.errors.length ? '  [' + r.errors.join('; ') + ']' : ''));
        });
        const multi = report.filter(function (r) { return r.mates.length > 1; }).length;
        console.log('\n' + report.length + ' puzzles, ' + (report.length - bad.length) + ' valid, ' + bad.length + ' broken, ' + multi + ' with more than one mating move' + (Chess ? ', cross-checked with chess.js' : ''));
    }
    return bad.length ? 1 : 0;
}

if (require.main === module) process.exit(run(process.argv.slice(2)));
module.exports = { run: run, toFen: toFen };
