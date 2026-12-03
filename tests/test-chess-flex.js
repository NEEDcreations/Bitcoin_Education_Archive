#!/usr/bin/env node
// Chess Flex overhaul (Dec 2 2026): full legality engine, every puzzle has a
// mate in one, every mating move is accepted, the server replays the move
// before paying, and the Checkmate 5-tier badge counts server-verified solves.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const C = require('../functions/src/chessFlex');
const tiers = require('../functions/src/badgeTiers');
const rules = require('../functions/src/badgeRules');
const grant = require('../functions/src/grantBadge');
const progress = require('../functions/src/progressBadges');
const sync = require('../functions/scripts/sync-chess-flex');

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e)); failed++; }
}

function fen(f) {
    const [b, t, c, e] = f.split(' ');
    const pieces = {};
    b.split('/').forEach((row, i) => {
        let x = 0;
        for (const ch of row) {
            if (/\d/.test(ch)) { x += Number(ch); continue; }
            pieces['abcdefgh'[x] + (8 - i)] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase();
            x++;
        }
    });
    return { pieces: pieces, turn: t, castling: c === '-' ? '' : c, ep: e === '-' ? null : e };
}
function perft(pos, d) {
    if (d === 0) return 1;
    const ms = C.legalMoves(pos);
    if (d === 1) return ms.length;
    let n = 0;
    for (const m of ms) n += perft(C.apply(pos, m), d - 1);
    return n;
}
const keys = (list) => list.map(C.moveKey).sort();

// ── Engine correctness ──
test('perft matches the published counts (castling, en passant, promotion, pins)', () => {
    const cases = [
        ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -', 3, 8902],
        ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -', 3, 97862],
        ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -', 4, 43238],
        ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq -', 3, 9467],
        ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ -', 3, 62379],
    ];
    cases.forEach(([f, d, want]) => assert.strictEqual(perft(fen(f), d), want, f));
});
test('a pinned piece cannot leave the pin line', () => {
    const pos = fen('4r3/8/8/8/8/8/4N3/4K3 w - -');
    assert.deepStrictEqual(C.legalMoves(pos, 'e2'), []);
});
test('en passant: legal capture removes the pawn; illegal when it exposes the king', () => {
    const pos = fen('8/8/8/3pP3/8/8/8/4K2k w - d6');
    const ep = C.legalMoves(pos, 'e5').find((m) => m.to === 'd6');
    assert.ok(ep && ep.flag === 'ep');
    assert.ok(!C.apply(pos, ep).pieces.d5);
    const pinned = fen('8/8/8/K2pP2r/8/8/8/7k w - d6');
    assert.ok(!C.legalMoves(pinned, 'e5').some((m) => m.to === 'd6'));
});
test('a double pawn push that checks is not mate when en passant takes it', () => {
    // Black g7-g5+ checks the king on h4, but f5xg6 e.p. removes the checker.
    const pos = { pieces: { h4: 'wK', f5: 'wP', g7: 'bP', h6: 'bK', f6: 'bR', g3: 'bR' }, turn: 'b' };
    const after = C.apply(pos, C.legalMoves(pos, 'g7').find((m) => m.to === 'g5'));
    assert.strictEqual(after.ep, 'g6');
    assert.ok(C.inCheck(after, 'w'));
    assert.ok(C.legalMoves(after).some((m) => m.flag === 'ep'));
    assert.ok(!C.isCheckmate(after));
});
test('promotion offers Q/R/B/N and only mating choices count', () => {
    const p = C.puzzleById('p82');
    assert.deepStrictEqual(C.legalMoves(C.positionOf(p), 'f7').map((m) => m.promo).sort(), ['B', 'N', 'Q', 'R']);
    assert.ok(C.isMatingMove(p, 'f7', 'f8', 'q'));
    assert.ok(C.isMatingMove(p, 'f7', 'f8', 'R'));
    assert.ok(!C.isMatingMove(p, 'f7', 'f8', 'b'));
    assert.ok(!C.isMatingMove(p, 'f7', 'f8', 'n'));
    assert.ok(!C.isMatingMove(p, 'f7', 'f8', ''), 'a promotion needs a piece');
});
test('castling: not out of, through, or into check; mate by castling counts', () => {
    assert.ok(C.legalMoves(fen('4k3/8/8/8/8/8/8/4K2R w K -'), 'e1').some((m) => m.flag === 'castle'), 'plain O-O');
    assert.ok(!C.legalMoves(fen('4k3/8/8/8/8/8/8/r3K2R w K -'), 'e1').some((m) => m.flag === 'castle'), 'in check');
    assert.ok(!C.legalMoves(fen('4k3/8/8/8/8/8/5r2/4K2R w K -'), 'e1').some((m) => m.flag === 'castle'), 'through f1');
    assert.ok(!C.legalMoves(fen('4k3/8/8/8/8/8/6r1/4K2R w K -'), 'e1').some((m) => m.flag === 'castle'), 'into g1');
    assert.ok(!C.legalMoves(fen('4k3/8/8/8/8/8/8/4K2R w - -'), 'e1').some((m) => m.flag === 'castle'), 'no rights');
    // O-O puts the rook on f1 with mate.
    const mate = { id: 't', turn: 'w', castling: 'K', pieces: { e1: 'wK', h1: 'wR', f3: 'bK', c4: 'wQ', f5: 'wN' } };
    assert.deepStrictEqual(C.matingMoves(mate).map(C.moveKey), ['e1g1']);
    assert.ok(C.isMatingMove(mate, 'e1', 'g1'));
    assert.deepStrictEqual(C.matingMoves(Object.assign({}, mate, { castling: '' })), [], 'no rights, no mate');
});
test('stalemate is not checkmate', () => {
    const stale = fen('7k/5Q2/6K1/8/8/8/8/8 b - -');
    assert.ok(!C.inCheck(stale, 'b') && C.legalMoves(stale).length === 0 && !C.isCheckmate(stale));
});

// ── Puzzle audit ──
test('every puzzle is a legal position with at least one mate in one', () => {
    const bad = C.PUZZLES.map(C.validate).filter((r) => !r.ok);
    assert.deepStrictEqual(bad, []);
    assert.ok(C.PUZZLES.length >= 80);
    assert.strictEqual(new Set(C.PUZZLES.map((p) => p.id)).size, C.PUZZLES.length, 'unique ids');
});
test('every mating move is accepted, not just the stored answer', () => {
    ['p31', 'p36', 'p52', 'p82'].forEach((id) => {
        const p = C.puzzleById(id);
        const mates = C.matingMoves(p);
        assert.ok(mates.length > 1, id);
        mates.forEach((m) => assert.ok(C.isMatingMove(p, m.from, m.to, m.promo), id + ' ' + C.moveKey(m)));
    });
    assert.deepStrictEqual(keys(C.matingMoves(C.puzzleById('p36'))), ['f6f5', 'h6h5']);
});
test('legal non-mating and illegal moves are rejected', () => {
    const p = C.puzzleById('p01');
    const legal = C.legalMoves(C.positionOf(p));
    const quiet = legal.find((m) => !C.isMatingMove(p, m.from, m.to, m.promo));
    assert.ok(quiet && !C.isMatingMove(p, quiet.from, quiet.to, quiet.promo));
    assert.ok(!C.isMatingMove(p, 'd6', 'd1'), 'blocked queen line');
    assert.ok(!C.isMatingMove(p, 'g1', 'h1'), 'wrong side');
});
test('validation script passes on the repo puzzles', () => {
    const script = require('../functions/scripts/validate-chess-puzzles');
    const log = console.log; const out = [];
    console.log = (s) => out.push(String(s));
    let code;
    try { code = script.run([]); } finally { console.log = log; }
    assert.strictEqual(code, 0, out.slice(-3).join('\n'));
    assert.ok(/ 0 broken/.test(out[out.length - 1]));
});

// ── Server ──
test('verifyClaim: only a legal mate on a stored puzzle passes', () => {
    assert.deepStrictEqual(C.verifyClaim({ puzzleId: 'p01', from: 'd6', to: 'h2' }), { ok: true, puzzleId: 'p01' });
    assert.strictEqual(C.verifyClaim({ puzzleId: 'p82', from: 'f7', to: 'f8', promo: 'r' }).ok, true);
    assert.strictEqual(C.verifyClaim({ puzzleId: 'p82', from: 'f7', to: 'f8', promo: 'n' }).reason, 'not-mate');
    assert.strictEqual(C.verifyClaim({ puzzleId: 'zz', from: 'd6', to: 'h2' }).reason, 'bad-id');
    assert.strictEqual(C.verifyClaim({ puzzleId: 'p01', from: 'z9', to: 'h2' }).reason, 'bad-square');
    assert.strictEqual(C.verifyClaim({ puzzleId: 'p01', from: 'd6', to: 'd1' }).reason, 'illegal');
    assert.strictEqual(C.verifyClaim(null).ok, false);
    assert.strictEqual(C.verifyClaim({ puzzleId: '__proto__', from: 'd6', to: 'h2' }).ok, false);
    assert.strictEqual(C.verifyClaim({ puzzleId: 'p-01', from: 'd6', to: 'h2' }).reason, 'bad-id');
    assert.strictEqual(C.verifyClaim({ puzzleId: ['p01'], from: 'd6', to: 'h2' }).reason, 'bad-id');
    assert.strictEqual(C.verifyClaim({ puzzleId: 'p01', from: 'd6', to: 'h2', promo: 'q' }).reason, 'bad-promo');
    assert.strictEqual(C.verifyClaim({ puzzleId: 'p82', from: 'f7', to: 'f8' }).reason, 'bad-promo');
    assert.strictEqual(C.verifyClaim({ puzzleId: 'p99', from: 'd6', to: 'h2' }).reason, 'unknown-puzzle');
});
test('verifyClaim requires the puzzle assigned to that user that day', () => {
    const day = '2026-12-02', uid = 'user-a';
    const assigned = C.dailyPuzzle(day, uid);
    assert.ok(assigned && assigned.id);
    const mate = C.matingMoves(assigned)[0];
    assert.ok(mate);
    const claim = { puzzleId: assigned.id, from: mate.from, to: mate.to, promo: mate.promo || '' };
    assert.deepStrictEqual(C.verifyClaim(claim, { day: day, uid: uid }), { ok: true, puzzleId: assigned.id });
    const other = C.PUZZLES.find((p) => p.id !== assigned.id);
    const otherMate = C.matingMoves(other)[0];
    const otherClaim = { puzzleId: other.id, from: otherMate.from, to: otherMate.to, promo: otherMate.promo || '' };
    assert.strictEqual(C.verifyClaim(otherClaim).ok, true, 'without a day, any legal mate still passes');
    assert.strictEqual(C.verifyClaim(otherClaim, { day: day, uid: uid }).reason, 'wrong-puzzle');
    assert.notStrictEqual(C.dailyPuzzle(day, 'user-b').id, undefined);
});
test('awardPoints replays the Chess Flex move before any grant', () => {
    const src = read('functions/index.js');
    assert.ok(src.includes("const chessFlex = require('./src/chessFlex');"));
    const check = src.indexOf('chessFlex.verifyClaim(data.chessMove, { day: getOffsetDateKey(), uid: uid })');
    const firstGrant = src.indexOf("resolved.id === 'anon_merge'", check);
    assert.ok(check > 0 && firstGrant > check);
    assert.ok(src.includes("console.warn('[awardPoints] chess flex rejected', String(chessCheck.reason || 'unknown'));"));
    const warn = src.slice(src.indexOf("console.warn('[awardPoints] chess flex rejected'"), src.indexOf("error: 'Chess Flex needs a checkmate move'"));
    assert.ok(warn && !/uid/i.test(warn));
    assert.ok(src.includes('if (resolved.chessPuzzleId) claimFields.puzzleId = resolved.chessPuzzleId;'));
    assert.ok(src.includes("console.warn('[awardPoints] progress badges retry'"));
});
test('only a verified solve adds to badgeCounters.chessMates', () => {
    const plain = progress.progressSpec({}, 'flex_action', { flexId: 'lightning' }, '2026-12-02');
    assert.ok(!plain.inc['badgeCounters.chessMates'] && !plain.chess);
    const ok = progress.progressSpec({}, 'flex_action', { flexId: 'lightning', chessVerified: true }, '2026-12-02');
    assert.strictEqual(ok.inc['badgeCounters.chessMates'], 1);
    assert.strictEqual(ok.chess, true);
    const other = progress.progressSpec({}, 'flex_action', { flexId: 'steak', chessVerified: true }, '2026-12-02');
    assert.ok(!other.inc['badgeCounters.chessMates']);
    const upd = {};
    progress.applySpec(upd, { firestore: { FieldValue: { increment: (n) => ({ inc: n }) } } }, ok);
    assert.deepStrictEqual(upd['badgeCounters.chessMates'], { inc: 1 });
});

// ── Checkmate 5-tier badge ──
test('Checkmate tiers: 1 / 5 / 20 / 60 / 250, XP 10 / 50 / 150 / 400 / 1,500, Arena', () => {
    const fam = tiers.ACTIVE.chess_mate;
    assert.ok(fam);
    assert.strictEqual(fam.category, 'Arena');
    assert.strictEqual(fam.field, 'badgeCounters.chessMates');
    assert.deepStrictEqual(fam.tiers.map((r) => r[0]), [1, 5, 20, 60, 250]);
    assert.deepStrictEqual(fam.tiers.map((r) => r[1]), [10, 50, 150, 400, 1500]);
    assert.ok(1500 <= tiers.TIER_XP_MAX);
    assert.deepStrictEqual(tiers.familyIds('chess_mate'), ['chess_mate_t1', 'chess_mate_t2', 'chess_mate_t3', 'chess_mate_t4', 'chess_mate_t5']);
});
test('tier rules read the nested server counter', () => {
    const r3 = rules.ruleFor('chess_mate_t3');
    assert.ok(r3 && !r3.cosmetic);
    assert.deepStrictEqual(r3.source, { type: 'counter', field: 'badgeCounters.chessMates', gte: 20 });
    assert.ok(!rules.meets(r3, { badgeCounters: { chessMates: 19 } }, {}));
    assert.ok(rules.meets(r3, { badgeCounters: { chessMates: 20 } }, {}));
    assert.ok(!rules.meets(r3, { chessMates: 9999, flexTotals: { lightning: 9999 } }, {}), 'other fields ignored');
    assert.strictEqual(tiers.progress('chess_mate', { badgeCounters: { chessMates: 12 } }).tier, 2);
    assert.strictEqual(tiers.progress('tctv_watch', { tctvLifetimeSeconds: 600 }).tier, 1, 'flat fields still work');
});
test('grantFamily for a verified solve includes the five Checkmate tiers', () => {
    const ids = grant.familyFor('badgeCounters.chessMates');
    tiers.familyIds('chess_mate').forEach((id) => assert.ok(ids.indexOf(id) !== -1, id));
    assert.ok(read('functions/src/progressBadges.js').includes('spec.chess ? ids.concat(familyFor(CHESS_FIELD)) : ids'));
});
test('badgeCounters stays a server-only user key (client cannot write the counter)', () => {
    assert.ok(/userProfileServerOnlyKeys\(\) \{[\s\S]*?'badgeCounters'/.test(read('firestore.rules')));
});
test('catalog and app ladder list the Checkmate tiers', () => {
    const c = require('../functions/src/badges.catalog.json').badges;
    tiers.familyIds('chess_mate').forEach((id) => assert.ok(c[id] && c[id].category === 'Arena', id));
    assert.deepStrictEqual(
        ['chess_mate_t1', 'chess_mate_t2', 'chess_mate_t3', 'chess_mate_t4', 'chess_mate_t5'].map((id) => c[id].xp),
        [10, 50, 150, 400, 1500]
    );
    assert.ok(read('badges.catalog.js').includes('"chess_mate_t5"'));
    const badges = read('badges.js');
    assert.ok(badges.includes("field: 'badgeCounters.chessMates'"));
    assert.ok(badges.includes("unitLabel: 'days'"));
    assert.ok(badges.includes('Solve the daily Chess Flex while signed in.'));
    assert.ok(badges.includes('tiers: [[1, 10], [5, 50], [20, 150], [60, 400], [250, 1500]]'));
    assert.ok(badges.includes('function _tierFieldValue(user, field)'));
    const desc = fam => tiers.ACTIVE.chess_mate.describe({ threshold: fam });
    assert.strictEqual(desc(1), 'Solve the daily Chess Flex on 1 day (server-verified, once a day)');
    assert.strictEqual(desc(5), 'Solve the daily Chess Flex on 5 days (server-verified, once a day)');
    assert.ok(c.chess_mate_t2.desc.startsWith('Solve the daily Chess Flex on 5 days'));
    assert.ok(c.chess_mate_t5.desc.startsWith('Solve the daily Chess Flex on 250 days'));
    assert.ok(!/puzzles/.test(c.chess_mate_t5.desc));
    const bundle = read('bundle.src.js');
    assert.ok(bundle.includes("field: 'badgeCounters.chessMates'"));
    assert.ok(bundle.includes('tiers: [[1, 10], [5, 50], [20, 150], [60, 400], [250, 1500]]'));
    assert.ok(bundle.includes("unitLabel: 'days'"));
});

// ── Client ──
const quests = read('quests.js');
test('the client picks the same daily puzzle the server checks', () => {
    assert.ok(quests.includes('return ChessFlex.dailyPuzzle(_flexTodayKey(), _chessUid(), salt);'));
    assert.ok(quests.includes('if (wrap._chess && wrap._chess.uid !== uid) wrap._chess = null;'));
});
test('quests.js carries the same engine block as the server (sync --check)', () => {
    const a = sync.block(read('functions/src/chessFlex.js'), 'chessFlex.js').body;
    const b = sync.block(quests, 'quests.js').body;
    assert.strictEqual(a, b);
});
test('the board is an even 8x8 grid of tappable buttons that does not block scrolling', () => {
    assert.ok(quests.includes('grid-template-columns:repeat(8,minmax(0,1fr))'));
    assert.ok(quests.includes('aspect-ratio:1/1'));
    assert.ok(quests.includes('touch-action:manipulation'));
    assert.ok(quests.includes('.cf-row .flex-btn{min-height:44px'));
    const chess = quests.slice(quests.indexOf('// ---- Chess Flex: mate-in-one puzzles ----'), quests.indexOf('function _flexWireInteractions() {'));
    assert.ok(!/preventDefault/.test(chess), 'no scroll-blocking touch handlers');
    assert.ok(chess.includes('\\ufe0e'), 'text-presentation glyphs');
});
test('phones 430px and under give the Flex overlay the full width minus 12px padding', () => {
    assert.ok(quests.includes("var narrow = window.innerWidth <= 430"));
    assert.ok(quests.includes("modal.id = 'questHubModal'"));
    assert.ok(quests.includes("qhCss.id = 'questHubResponsiveCss'"));
    assert.ok(quests.includes('@media (max-width:430px){'));
    assert.ok(quests.includes('#questHubBody{padding:0 0 16px!important;}'));
    assert.ok(quests.includes('#questHubOverlay{flex-direction:column!important;'));
    assert.ok(quests.includes('padding:56px 12px 140px!important;'));
    assert.ok(quests.includes('#questHubModal{flex:1 1 100%!important;min-width:0!important;width:100%!important;'));
    assert.ok(quests.includes('#questHubOverlay>[data-mini-share]{position:absolute!important;'));
    assert.ok(quests.includes("typeof window.refreshOpenBadgeTiers === 'function'"), 'quests.js must guard the badge refresh call');
    assert.ok(quests.includes('applyBadgeAwardResult(data, { chessMate: !!(extra && extra.chessMove) })'));
    assert.ok(read('badges.js').includes('window.refreshOpenBadgeTiers = function'));
    assert.ok(read('badges.js').includes('window._badgeTierGen'));
    assert.ok(read('badges.js').includes('window.applyBadgeAwardResult'));
    assert.ok(read('badges.js').includes("console.warn('[refreshOpenBadgeTiers]'"));
    assert.ok(read('badges.js').includes('if (gen !== window._badgeTierGen) return'));
    assert.ok(read('badges.js').includes('return Promise.resolve()'));
    assert.ok(quests.includes('#questHubBody .flex-card{padding-left:0;padding-right:0;}'));
    assert.ok(quests.includes('#questHubBody .cf-wrap{width:100%;max-width:none;'));
    assert.ok(quests.includes('@media (max-width:430px){.cf-wrap{max-width:none;}}'));
    assert.ok(quests.includes('.cf-row .flex-btn{min-height:44px'));
});
test('the solve sends the move for the server to check', () => {
    assert.ok(quests.includes("var claim = { chessMove: { puzzleId: puzzle.id, from: from, to: to, promo:"));
    assert.ok(quests.includes('function _flexMarkDone(actionId, onDone, extra) {'));
    assert.ok(quests.includes("Object.assign({}, extra || {}, { actionKey: 'flex_action', flexActionId: actionId })"));
    assert.ok(!quests.includes('Still accept the authored solution'), 'no stored-answer bypass');
});

// Drive the real client code with a tiny DOM stub.
function loadClient() {
    const start = quests.indexOf('// ---- Chess Flex: mate-in-one puzzles ----');
    const end = quests.indexOf('function _flexWireInteractions() {');
    const els = {};
    function el(id) {
        return els[id] || (els[id] = {
            id: id, innerHTML: '', textContent: '', style: {}, _l: {},
            addEventListener(t, f) { (this._l[t] = this._l[t] || []).push(f); },
            contains() { return true; },
        });
    }
    const marked = [];
    const ctx = {
        console: console, setTimeout: (f) => f(), Math: Math, Object: Object, String: String,
        document: {
            getElementById: (id) => (/^chess-(wrap|board|promo|msg)-/.test(id) ? el(id) : (id === 'chessFlexCss' ? {} : null)),
            createElement: () => ({}), head: { appendChild() {} },
        },
        _flexDailySeed: () => 0,
        _flexTodayKey: () => '2026-12-02',
        _flexMarkDone: (id, cb, extra) => marked.push({ id: id, extra: extra }),
        _flexCardSuccess: () => {},
    };
    vm.createContext(ctx);
    vm.runInContext(quests.slice(start, end), ctx);
    return { ctx, els, marked };
}
test('tap flow: any mating move solves and sends the claim; a wrong move resets', () => {
    const { ctx, els, marked } = loadClient();
    const id = 'lightning';
    ctx.CHESS_PUZZLES.length = 0; // pin the daily puzzle to p36 (two mates)
    ctx.CHESS_PUZZLES.push(C.puzzleById('p36'));
    ctx._chessStart(id);
    const html = els['chess-board-' + id].innerHTML;
    assert.strictEqual((html.match(/<button /g) || []).length, 64);
    ctx._chessSelect(id, 'a3');
    assert.ok(/cf-sel/.test(els['chess-board-' + id].innerHTML));
    ctx._chessSelect(id, 'a1'); // legal, not mate
    assert.strictEqual(marked.length, 0);
    assert.ok(/king no escape/.test(els['chess-msg-' + id].textContent), els['chess-msg-' + id].textContent);
    ctx._chessSelect(id, 'g6');
    ctx._chessSelect(id, 'a1'); // illegal for the king: no move, selection cleared
    assert.strictEqual(marked.length, 0);
    ctx._chessSelect(id, 'h6');
    ctx._chessSelect(id, 'h5'); // the second mating move, not the stored one
    assert.strictEqual(marked.length, 1);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(marked[0].extra)), { chessMove: { puzzleId: 'p36', from: 'h6', to: 'h5', promo: '' } });
    assert.ok(/Checkmate/.test(els['chess-msg-' + id].textContent));
});
test('promotion picker: choosing a mating piece solves', () => {
    const { ctx, els, marked } = loadClient();
    const id = 'lightning';
    ctx.CHESS_PUZZLES.length = 0;
    ctx.CHESS_PUZZLES.push(C.puzzleById('p82'));
    ctx._chessStart(id);
    ctx._chessSelect(id, 'f7');
    ctx._chessSelect(id, 'f8');
    assert.ok(/data-promo="Q"/.test(els['chess-promo-' + id].innerHTML));
    assert.strictEqual(marked.length, 0);
    const click = els['chess-promo-' + id]._l.click[0];
    click({ target: { getAttribute: (k) => (k === 'data-promo' ? 'R' : null) } });
    assert.strictEqual(marked.length, 1);
    assert.strictEqual(marked[0].extra.chessMove.promo, 'r');
});


function loadBadgeRefresh() {
    const badges = read('badges.js');
    const start = badges.indexOf('window._badgeTierGen = 0;');
    const end = badges.indexOf('window.refreshOpenBadgeTiers = function(family)');
    assert.ok(start >= 0 && end > start, 'badge refresh helpers not found in badges.js');
    const refreshStart = end;
    const refreshEnd = badges.indexOf('\n};\n', refreshStart) + 3;
    const src = badges.slice(start, refreshEnd);
    const paints = [];
    const warns = [];
    let getImpl = null;
    const earned = new Set();
    const currentUser = { visibleBadges: [], badgeCounters: {} };
    const modal = {
        id: 'badgeTierModal',
        family: 'chess_mate',
        getAttribute: function (k) { return k === 'data-family' ? this.family : null; }
    };
    const ctx = {
        window: {},
        earnedBadges: earned,
        currentUser: currentUser,
        document: { getElementById: function (id) { return id === 'badgeTierModal' ? modal : null; } },
        console: { warn: function () { warns.push(Array.prototype.slice.call(arguments).join(' ')); } },
        Promise: Promise,
        db: {
            collection: function () {
                return {
                    doc: function () {
                        return {
                            get: function (opts) {
                                return getImpl ? getImpl(opts) : Promise.resolve({ exists: false, data: function () { return {}; } });
                            }
                        };
                    }
                };
            }
        },
        auth: { currentUser: { uid: 'test-user' } },
        Object: Object,
        Array: Array,
        parseInt: parseInt,
        isFinite: isFinite,
        Set: Set
    };
    ctx.window = ctx;
    ctx.global = ctx;
    vm.runInNewContext(src, ctx);
    ctx.showBadgeTiers = function (family, opts) { paints.push({ family: family, opts: opts, earned: [...earned], mates: (currentUser.badgeCounters && currentUser.badgeCounters.chessMates) || 0 }); };
    return {
        ctx: ctx,
        earned: earned,
        currentUser: currentUser,
        paints: paints,
        warns: warns,
        setGet: function (fn) { getImpl = fn; },
        modal: modal
    };
}

test('applyBadgeAwardResult merges callable badges and paints the open modal', () => {
    const h = loadBadgeRefresh();
    const gen = h.ctx.applyBadgeAwardResult({
        success: true,
        newBadges: ['chess_mate_t1'],
        badgeCounters: { chessMates: 1 }
    }, { chessMate: true });
    assert.ok(gen >= 1);
    assert.ok(h.earned.has('chess_mate_t1'));
    assert.ok(h.currentUser.visibleBadges.indexOf('chess_mate_t1') !== -1);
    assert.strictEqual(h.currentUser.badgeCounters.chessMates, 1);
    assert.strictEqual(h.paints.length, 1);
    assert.strictEqual(h.paints[0].family, 'chess_mate');
    assert.strictEqual(h.paints[0].opts.skipServerRefresh, true);
    // Result already had counters, so no extra optimistic +1
    assert.strictEqual(h.currentUser.badgeCounters.chessMates, 1);
});

test('a chess Flex claim without newBadges still unlocks Bronze locally', () => {
    const h = loadBadgeRefresh();
    h.ctx.applyBadgeAwardResult({ success: true, awarded: 5 }, { chessMate: true });
    assert.ok(h.earned.has('chess_mate_t1'));
    assert.strictEqual(h.currentUser.badgeCounters.chessMates, 1);
    assert.strictEqual(h.paints.length, 1);
});

test('a stale in-flight get cannot overwrite a newer paint', async () => {
    const h = loadBadgeRefresh();
    let resolveGet;
    h.setGet(function () {
        return new Promise(function (resolve) { resolveGet = resolve; });
    });
    const pending = h.ctx.refreshOpenBadgeTiers('chess_mate');
    assert.ok(pending && typeof pending.then === 'function');
    // Newer award lands while the get is in flight
    h.ctx.applyBadgeAwardResult({ newBadges: ['chess_mate_t1'], badgeCounters: { chessMates: 1 } }, { chessMate: true });
    assert.ok(h.earned.has('chess_mate_t1'));
    resolveGet({ exists: true, data: function () { return { visibleBadges: [], badgeCounters: { chessMates: 0 } }; } });
    await pending;
    assert.ok(h.earned.has('chess_mate_t1'), 'stale get dropped Bronze');
    assert.strictEqual(h.currentUser.badgeCounters.chessMates, 1, 'stale get lowered the counter');
});

test('a backup get unions badges and does not drop local Bronze', async () => {
    const h = loadBadgeRefresh();
    h.ctx.applyBadgeAwardResult({ success: true, awarded: 5 }, { chessMate: true });
    h.setGet(function () {
        return Promise.resolve({ exists: true, data: function () { return { visibleBadges: [], badgeCounters: {} }; } });
    });
    await h.ctx.refreshOpenBadgeTiers();
    assert.ok(h.earned.has('chess_mate_t1'));
    assert.strictEqual(h.currentUser.badgeCounters.chessMates, 1);
});

test('refreshOpenBadgeTiers logs errors instead of swallowing them', async () => {
    const h = loadBadgeRefresh();
    h.setGet(function () { return Promise.reject(new Error('unavailable')); });
    await h.ctx.refreshOpenBadgeTiers();
    assert.ok(h.warns.some(function (w) { return /refreshOpenBadgeTiers/.test(w) && /unavailable/.test(w); }), h.warns.join(' | '));
});


console.log('\nchess flex: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
