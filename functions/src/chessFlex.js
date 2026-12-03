'use strict';

// Chess Flex: mate-in-one puzzles and a full move-legality engine.
//
// One source for the app and the server. The block between the
// chess-flex-engine markers is copied verbatim into quests.js by
// functions/scripts/sync-chess-flex.js; tests/test-chess-flex.js fails if they drift.
// Keep the block ES5 (var, function) so it runs in every browser we support.
//
// Rules covered: every piece's moves, pins and discovered checks (each move is
// played out and rejected if it leaves its own king attacked), checks, double
// pawn pushes, en passant (including the "the capture would expose my king"
// case), promotion to Q/R/B/N, and castling through/out of/into check.
// A puzzle may carry castling rights ('KQkq' subset) and an ep target square;
// both default to none.

// <chess-flex-engine>
var ChessFlex = (function () {
    var FILES = 'abcdefgh';
    var PROMOS = ['Q', 'R', 'B', 'N'];
    var KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
    var KING = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    var DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    var ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    function sqXY(sq) {
        if (typeof sq !== 'string' || sq.length !== 2) return null;
        var x = FILES.indexOf(sq[0]), y = sq.charCodeAt(1) - 49;
        if (x < 0 || y < 0 || y > 7) return null;
        return [x, y];
    }
    function xySq(x, y) {
        if (x < 0 || x > 7 || y < 0 || y > 7) return null;
        return FILES[x] + (y + 1);
    }
    function other(c) { return c === 'w' ? 'b' : 'w'; }
    function copyPieces(p) {
        var o = {};
        for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) o[k] = p[k];
        return o;
    }
    function findKing(pieces, color) {
        for (var sq in pieces) if (pieces[sq] === color + 'K') return sq;
        return null;
    }

    // Is square sq attacked by any piece of color byColor?
    function attacked(pieces, sq, byColor) {
        var xy = sqXY(sq);
        if (!xy) return false;
        var x = xy[0], y = xy[1], i, s, p;
        // Pawns: a white pawn on (x±1, y-1) attacks (x, y).
        var py = byColor === 'w' ? y - 1 : y + 1;
        for (i = -1; i <= 1; i += 2) {
            s = xySq(x + i, py);
            if (s && pieces[s] === byColor + 'P') return true;
        }
        for (i = 0; i < 8; i++) {
            s = xySq(x + KNIGHT[i][0], y + KNIGHT[i][1]);
            if (s && pieces[s] === byColor + 'N') return true;
            s = xySq(x + KING[i][0], y + KING[i][1]);
            if (s && pieces[s] === byColor + 'K') return true;
        }
        function ray(dirs, kinds) {
            for (var d = 0; d < dirs.length; d++) {
                var cx = x + dirs[d][0], cy = y + dirs[d][1];
                while (cx >= 0 && cx <= 7 && cy >= 0 && cy <= 7) {
                    p = pieces[xySq(cx, cy)];
                    if (p) {
                        if (p[0] === byColor && kinds.indexOf(p[1]) !== -1) return true;
                        break;
                    }
                    cx += dirs[d][0]; cy += dirs[d][1];
                }
            }
            return false;
        }
        return ray(DIAG, 'BQ') || ray(ORTHO, 'RQ');
    }

    function inCheck(pos, color) {
        var k = findKing(pos.pieces, color);
        return !k || attacked(pos.pieces, k, other(color));
    }

    function pseudoMoves(pos, from) {
        var pieces = pos.pieces, p = pieces[from], out = [];
        if (!p || p[0] !== pos.turn) return out;
        var color = p[0], type = p[1], xy = sqXY(from), x = xy[0], y = xy[1], i, s;
        function add(to, flag) {
            var ty = sqXY(to)[1];
            if (type === 'P' && (ty === 7 || ty === 0)) {
                for (var q = 0; q < PROMOS.length; q++) out.push({ from: from, to: to, promo: PROMOS[q], flag: flag || '' });
            } else {
                out.push({ from: from, to: to, promo: '', flag: flag || '' });
            }
        }
        if (type === 'P') {
            var dir = color === 'w' ? 1 : -1, start = color === 'w' ? 1 : 6;
            var one = xySq(x, y + dir);
            if (one && !pieces[one]) {
                add(one);
                var two = xySq(x, y + 2 * dir);
                if (y === start && two && !pieces[two]) add(two, 'double');
            }
            for (i = -1; i <= 1; i += 2) {
                s = xySq(x + i, y + dir);
                if (!s) continue;
                if (pieces[s] && pieces[s][0] !== color) add(s);
                else if (!pieces[s] && pos.ep === s) add(s, 'ep');
            }
            return out;
        }
        if (type === 'N' || type === 'K') {
            var steps = type === 'N' ? KNIGHT : KING;
            for (i = 0; i < 8; i++) {
                s = xySq(x + steps[i][0], y + steps[i][1]);
                if (s && (!pieces[s] || pieces[s][0] !== color)) add(s);
            }
            if (type === 'K') castles(pos, from, out);
            return out;
        }
        var dirs = type === 'B' ? DIAG : type === 'R' ? ORTHO : DIAG.concat(ORTHO);
        for (var d = 0; d < dirs.length; d++) {
            var cx = x + dirs[d][0], cy = y + dirs[d][1];
            while (cx >= 0 && cx <= 7 && cy >= 0 && cy <= 7) {
                s = xySq(cx, cy);
                if (pieces[s]) {
                    if (pieces[s][0] !== color) add(s);
                    break;
                }
                add(s);
                cx += dirs[d][0]; cy += dirs[d][1];
            }
        }
        return out;
    }

    function castles(pos, from, out) {
        var rights = pos.castling || '', color = pos.turn, pieces = pos.pieces;
        var rank = color === 'w' ? '1' : '8', enemy = other(color);
        if (from !== 'e' + rank || pieces[from] !== color + 'K') return;
        if (attacked(pieces, from, enemy)) return;
        var sides = [
            { flag: color === 'w' ? 'K' : 'k', rook: 'h', empty: ['f', 'g'], safe: ['f', 'g'], to: 'g' },
            { flag: color === 'w' ? 'Q' : 'q', rook: 'a', empty: ['b', 'c', 'd'], safe: ['d', 'c'], to: 'c' }
        ];
        for (var i = 0; i < sides.length; i++) {
            var sd = sides[i], ok = rights.indexOf(sd.flag) !== -1 && pieces[sd.rook + rank] === color + 'R';
            for (var e = 0; ok && e < sd.empty.length; e++) if (pieces[sd.empty[e] + rank]) ok = false;
            for (var f = 0; ok && f < sd.safe.length; f++) if (attacked(pieces, sd.safe[f] + rank, enemy)) ok = false;
            if (ok) out.push({ from: from, to: sd.to + rank, promo: '', flag: 'castle' });
        }
    }

    // Play a move (assumed pseudo-legal) and return the new position.
    function apply(pos, mv) {
        var pieces = copyPieces(pos.pieces), p = pieces[mv.from], color = p[0];
        var fxy = sqXY(mv.from), txy = sqXY(mv.to);
        delete pieces[mv.from];
        if (mv.flag === 'ep') delete pieces[xySq(txy[0], fxy[1])];
        pieces[mv.to] = mv.promo ? color + mv.promo : p;
        if (mv.flag === 'castle') {
            var rank = mv.to[1], kingSide = mv.to[0] === 'g';
            var rFrom = (kingSide ? 'h' : 'a') + rank, rTo = (kingSide ? 'f' : 'd') + rank;
            pieces[rTo] = pieces[rFrom];
            delete pieces[rFrom];
        }
        var rights = pos.castling || '';
        if (p[1] === 'K') rights = rights.replace(color === 'w' ? /[KQ]/g : /[kq]/g, '');
        [['a1', 'Q'], ['h1', 'K'], ['a8', 'q'], ['h8', 'k']].forEach(function (c) {
            if (mv.from === c[0] || mv.to === c[0]) rights = rights.replace(c[1], '');
        });
        return {
            pieces: pieces,
            turn: other(color),
            castling: rights,
            ep: mv.flag === 'double' ? xySq(fxy[0], (fxy[1] + txy[1]) / 2) : null
        };
    }

    function legalMoves(pos, from) {
        var froms = from ? [from] : Object.keys(pos.pieces), out = [];
        for (var i = 0; i < froms.length; i++) {
            var list = pseudoMoves(pos, froms[i]);
            for (var j = 0; j < list.length; j++) {
                if (!inCheck(apply(pos, list[j]), pos.turn)) out.push(list[j]);
            }
        }
        return out;
    }

    function isCheckmate(pos) {
        return inCheck(pos, pos.turn) && legalMoves(pos).length === 0;
    }

    function positionOf(puzzle) {
        return {
            pieces: copyPieces(puzzle.pieces || {}),
            turn: puzzle.turn === 'b' ? 'b' : 'w',
            castling: puzzle.castling || '',
            ep: puzzle.ep || null
        };
    }

    function moveKey(mv) { return mv.from + mv.to + (mv.promo ? mv.promo.toLowerCase() : ''); }

    // Every legal move that checkmates, as from/to/promo objects.
    function matingMoves(puzzle) {
        var pos = positionOf(puzzle);
        return legalMoves(pos).filter(function (mv) { return isCheckmate(apply(pos, mv)); });
    }

    // Find the legal move matching from/to (and promo when the pawn promotes).
    function findMove(puzzle, from, to, promo) {
        var want = String(promo || '').toUpperCase();
        var list = legalMoves(positionOf(puzzle), from);
        for (var i = 0; i < list.length; i++) {
            if (list[i].to !== to) continue;
            if (list[i].promo) {
                if (list[i].promo !== want) continue;
            } else if (want) {
                continue;
            }
            return list[i];
        }
        return null;
    }

    // The puzzle assigned to this user on this 5 AM UTC offset day.
    // Same hash the client uses; no secret, so the board can pick it locally.
    function dailyPuzzle(day, uid, salt) {
        if (!PUZZLES.length) return null;
        var d = String(day || '') + String(uid || '') + String(salt || 'lightning_chess');
        var h = 0;
        for (var i = 0; i < d.length; i++) { h = (Math.imul(31, h) + d.charCodeAt(i)) | 0; }
        return PUZZLES[Math.abs(h) % PUZZLES.length];
    }

    function isMatingMove(puzzle, from, to, promo) {
        var mv = findMove(puzzle, from, to, promo);
        if (!mv) return false;
        return isCheckmate(apply(positionOf(puzzle), mv));
    }

    // Structural checks plus "has at least one mate in one".
    function validate(puzzle) {
        var errors = [], pos = positionOf(puzzle), counts = { wK: 0, bK: 0 };
        for (var sq in pos.pieces) {
            var pc = pos.pieces[sq];
            if (!sqXY(sq)) errors.push('bad square ' + sq);
            if (!/^[wb][KQRBNP]$/.test(pc)) errors.push('bad piece ' + pc + ' on ' + sq);
            if (pc === 'wK' || pc === 'bK') counts[pc]++;
            if (pc && pc[1] === 'P' && (sq[1] === '1' || sq[1] === '8')) errors.push('pawn on back rank ' + sq);
        }
        if (counts.wK !== 1 || counts.bK !== 1) errors.push('needs exactly one king per side');
        if (!errors.length && inCheck(pos, other(pos.turn))) errors.push('side not to move is in check');
        var mates = errors.length ? [] : matingMoves(puzzle).map(moveKey);
        if (!errors.length && !mates.length) errors.push('no mate in one');
        if (!errors.length && puzzle.solution && mates.indexOf(puzzle.solution.from + puzzle.solution.to + (puzzle.solution.promo || '').toLowerCase()) === -1) {
            errors.push('stored answer is not a mate');
        }
        return { id: puzzle.id, ok: errors.length === 0, errors: errors, mates: mates };
    }

    // Puzzle ids p01-p80 have long been listed as 0-XP entries in the badge
    // catalog (buildBadgeCatalog scans quests.js for id: '...'). Newer puzzles
    // quote the key ('id':) so the catalog does not grow phantom badges.
    var PUZZLES = [
        // lichess.org/training/000rZ
        { id:'p01', turn:'b', pieces:{"c8":"bK","d8":"bR","f8":"bB","h8":"bR","a7":"bP","c7":"bP","f7":"bP","g7":"bP","c6":"bP","d6":"bQ","e6":"wN","h5":"bP","g4":"bN","c3":"wN","d3":"wP","e3":"wB","a2":"wP","b2":"wP","c2":"wP","f2":"wP","g2":"wP","h2":"wP","a1":"wR","d1":"wQ","f1":"wR","g1":"wK"}, solution:{from:'d6',to:'h2'}, hint:'Find checkmate' },
        // lichess.org/training/001gi
        { id:'p02', turn:'b', pieces:{"a8":"wN","h8":"bR","b7":"bP","d7":"bK","f7":"bP","g7":"bP","h7":"bP","c6":"bN","d6":"bP","a5":"bB","e5":"bP","e4":"wP","g4":"bB","a3":"wN","c3":"wQ","a2":"wP","f2":"wP","g2":"wP","h2":"wP","a1":"wR","e1":"wK","f1":"wB","h1":"wR"}, solution:{from:'a5',to:'c3'}, hint:'Find checkmate' },
        // lichess.org/training/001pC
        { id:'p03', turn:'b', pieces:{"a8":"bR","f8":"bR","g8":"bK","a7":"bP","b7":"bP","f7":"bP","g7":"bP","h7":"bP","d6":"bB","c5":"bP","e5":"bP","f5":"wP","g5":"wB","h4":"wN","c3":"wP","d3":"wP","h3":"bN","a2":"wP","b2":"wP","g2":"wP","h2":"wP","a1":"wR","d1":"wQ","g1":"wR","h1":"wK"}, solution:{from:'h3',to:'f2'}, hint:'Find checkmate' },
        // lichess.org/training/001wb
        { id:'p04', turn:'b', pieces:{"a8":"bR","e8":"bK","h8":"bR","a7":"bP","b7":"bB","d7":"bP","f7":"bP","g7":"bP","h7":"bP","b6":"bB","g6":"bQ","b5":"wQ","e5":"wP","c3":"wN","d3":"wP","f3":"wP","g3":"wP","a2":"wP","b2":"wP","g2":"wP","a1":"wR","c1":"wB","f1":"wR","h1":"wK"}, solution:{from:'g6',to:'h5'}, hint:'Find checkmate' },
        // lichess.org/training/002CP
        { id:'p05', turn:'b', pieces:{"a8":"bR","g8":"bK","a7":"bP","b7":"bP","g7":"bP","h7":"bP","e6":"bP","g6":"bQ","e5":"bP","d4":"bN","a3":"wP","e3":"wQ","g3":"wP","b2":"wP","c2":"wP","h2":"wP","c1":"wK","d1":"wR","f1":"wR"}, solution:{from:'g6',to:'c2'}, hint:'Find checkmate' },
        // lichess.org/training/002HE
        { id:'p06', turn:'b', pieces:{"b8":"bQ","c8":"bR","f8":"bR","g8":"bK","b7":"bP","d7":"bP","f7":"bP","g7":"bP","h7":"bP","a6":"bP","b6":"wB","e6":"bP","g6":"bN","h5":"bN","c4":"wP","e4":"wP","b3":"wQ","e3":"wN","f3":"wP","h3":"wP","a2":"wP","b2":"wP","e2":"wB","f2":"wK","g2":"wP","h2":"bB","d1":"wR","f1":"wR"}, solution:{from:'b8',to:'g3'}, hint:'Find checkmate' },
        // lichess.org/training/002Q2
        { id:'p07', turn:'b', pieces:{"h8":"bK","a7":"bP","f7":"wR","h7":"bP","d6":"bP","h6":"wB","c5":"bP","d5":"wN","f5":"bN","c4":"wP","d4":"bB","e4":"wB","g4":"bB","d3":"wP","g3":"wP","a2":"wP","e2":"bR","f1":"wR","h1":"wK"}, solution:{from:'f5',to:'g3'}, hint:'Find checkmate' },
        // lichess.org/training/002vV
        { id:'p08', turn:'b', pieces:{"g7":"bK","b6":"wR","h6":"bP","f5":"bP","h5":"wP","f4":"wP","h4":"wK","g3":"wP","a1":"bR"}, solution:{from:'a1',to:'h1'}, hint:'Find checkmate' },
        // lichess.org/training/003IX
        { id:'p09', turn:'b', pieces:{"d7":"bP","e7":"bK","a6":"wR","b5":"wR","e5":"wP","f5":"wK","h5":"bP","c4":"wP","d4":"wP","e4":"bN","g4":"bR"}, solution:{from:'e4',to:'g3'}, hint:'Find checkmate' },
        // lichess.org/training/003YF
        { id:'p10', turn:'b', pieces:{"a8":"bR","f8":"bR","g8":"bK","b7":"bP","c7":"bP","f7":"bP","g7":"bP","h7":"bP","a6":"bP","d6":"bP","c5":"bB","d5":"wP","e5":"bP","c4":"wP","e4":"wP","f4":"wB","h4":"bQ","a3":"wP","c3":"wN","f3":"wB","b2":"wP","f2":"wP","a1":"wR","d1":"wQ","e1":"wK","g1":"wR"}, solution:{from:'h4',to:'f2'}, hint:'Find checkmate' },
        // lichess.org/training/004JD
        { id:'p11', turn:'b', pieces:{"d8":"bR","a7":"wR","c6":"bP","a5":"bP","c5":"wP","f5":"bP","b4":"bP","g4":"bK","a3":"bN","b3":"wP","e3":"wK","a2":"wP","e2":"wN","f2":"wP"}, solution:{from:'a3',to:'c2'}, hint:'Find checkmate' },
        // lichess.org/training/004WZ
        { id:'p12', turn:'b', pieces:{"a8":"bR","h8":"bK","b7":"bB","f7":"bP","g7":"bP","a6":"bP","c6":"bQ","e6":"bP","f6":"bN","h6":"bP","c5":"bP","a4":"wP","c4":"wB","b3":"wP","c3":"wN","h3":"wQ","c2":"wP","e2":"wR","f2":"wP","h2":"wP","a1":"wR","g1":"wK"}, solution:{from:'c6',to:'h1'}, hint:'Find checkmate' },
        // lichess.org/training/004yJ
        { id:'p13', turn:'b', pieces:{"a8":"bR","f8":"bR","g8":"bK","b7":"bB","c7":"bP","f7":"bP","g7":"bP","h7":"bP","a6":"bP","c6":"bQ","e6":"bP","f6":"bN","c5":"wP","e5":"wN","d3":"wB","a2":"wP","c2":"wP","e2":"wQ","f2":"wP","g2":"wP","h2":"wP","a1":"wR","f1":"wR","g1":"wK"}, solution:{from:'c6',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/005wJ
        { id:'p14', turn:'b', pieces:{"a8":"bR","e8":"bK","f8":"bB","h8":"bR","a7":"bP","b7":"bP","c7":"bQ","d7":"wN","f7":"bP","g7":"bP","h7":"bP","e6":"bP","f6":"bN","b5":"wQ","f5":"bB","d4":"wP","a2":"wP","b2":"wP","e2":"wP","f2":"wP","g2":"wP","h2":"wP","a1":"wR","b1":"wN","c1":"wB","e1":"wK","f1":"wB","h1":"wR"}, solution:{from:'c7',to:'c1'}, hint:'Find checkmate' },
        // lichess.org/training/005x9
        { id:'p15', turn:'b', pieces:{"a8":"bR","c8":"bB","e8":"bK","f8":"bB","h8":"wQ","a7":"bP","b7":"bP","c7":"bP","h7":"bP","g6":"bP","h6":"wB","d5":"wP","c4":"bP","d4":"bN","a2":"wP","b2":"wP","c2":"wP","e2":"bQ","f2":"wP","g2":"wP","h2":"wP","a1":"wR","b1":"wN","c1":"wK","h1":"wR"}, solution:{from:'e2',to:'c2'}, hint:'Find checkmate' },
        // lichess.org/training/00656
        { id:'p16', turn:'b', pieces:{"h8":"bR","a7":"bP","b7":"bP","c7":"bP","f7":"bK","g7":"bP","c6":"bN","d6":"bB","f6":"bP","g6":"bP","d5":"bP","h5":"bR","d4":"wP","g4":"wP","c3":"wP","d3":"wQ","e3":"wB","a2":"wP","b2":"wP","f2":"wP","g2":"wP","a1":"wR","e1":"wR","g1":"wK"}, solution:{from:'h5',to:'h1'}, hint:'Find checkmate' },
        // lichess.org/training/007AH
        { id:'p17', turn:'b', pieces:{"d8":"bR","f8":"bN","b7":"bB","c7":"bP","e7":"bB","f7":"bK","g7":"bP","h7":"bP","a6":"bP","c6":"bQ","f6":"bN","b5":"bP","d4":"wP","a3":"wP","c3":"wN","g3":"wB","b2":"wP","c2":"wP","e2":"wQ","f2":"wP","g2":"wP","h2":"wP","a1":"wR","e1":"wR","g1":"wK"}, solution:{from:'c6',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/007HB
        { id:'p18', turn:'b', pieces:{"a8":"bR","b8":"bN","e8":"bQ","g8":"bK","a7":"bP","b7":"bP","f7":"bP","g7":"bP","h7":"bP","c6":"bP","d6":"bB","d5":"bP","f5":"wB","c4":"wP","d4":"wN","b3":"wQ","a2":"wP","b2":"wP","f2":"wP","g2":"wP","h2":"wP","a1":"wR","c1":"wB","h1":"wK"}, solution:{from:'e8',to:'e1'}, hint:'Find checkmate' },
        // lichess.org/training/008LD
        { id:'p19', turn:'b', pieces:{"g7":"bP","h7":"bP","g6":"bK","f5":"bP","g5":"wN","f4":"wP","f3":"bR","g3":"wP","h3":"bB","e2":"wR","h2":"wP","g1":"wK"}, solution:{from:'f3',to:'f1'}, hint:'Find checkmate' },
        // lichess.org/training/008cl
        { id:'p20', turn:'b', pieces:{"a8":"bR","e8":"bK","h8":"bR","a7":"bP","b7":"bP","c7":"bP","f7":"bP","h7":"bP","c6":"bN","e6":"bP","f6":"bP","h5":"bQ","c4":"wP","d4":"wN","g4":"wP","c3":"wB","d3":"wP","g3":"bB","a2":"wP","b2":"wP","e2":"wB","g2":"wP","a1":"wR","d1":"wQ","f1":"wR","g1":"wK"}, solution:{from:'h5',to:'h2'}, hint:'Find checkmate' },
        // lichess.org/training/009L0
        { id:'p21', turn:'b', pieces:{"g8":"bK","a7":"bP","b7":"bB","e7":"bR","g7":"bP","h7":"wN","b6":"bN","g6":"wB","h6":"bP","d5":"bP","b4":"wP","e4":"bP","f4":"wR","a3":"wP","f2":"wP","g2":"wP","h2":"wP","c1":"bR","d1":"wR","g1":"wK"}, solution:{from:'c1',to:'d1'}, hint:'Find checkmate' },
        // lichess.org/training/009bn
        { id:'p22', turn:'b', pieces:{"c8":"bK","d8":"bR","g8":"bR","a7":"bP","b7":"bP","c7":"bB","f7":"bP","g7":"bP","h7":"bP","d6":"bQ","e6":"wN","f6":"bN","d5":"bP","g5":"wB","a4":"wP","c3":"wP","f3":"wQ","h3":"wP","b2":"wP","c2":"wB","f2":"wP","g2":"wP","a1":"wR","f1":"wR","g1":"wK"}, solution:{from:'d6',to:'h2'}, hint:'Find checkmate' },
        // lichess.org/training/009eX
        { id:'p23', turn:'b', pieces:{"c8":"bR","g8":"bK","h7":"bP","g6":"bQ","a5":"bP","c5":"wN","d5":"bP","a4":"wQ","b4":"bP","e4":"bP","f4":"bR","a3":"wP","f3":"wP","b2":"wP","c2":"wR","f2":"wP","h2":"wK","g1":"wR"}, solution:{from:'f4',to:'h4'}, hint:'Find checkmate' },
        // lichess.org/training/009fH
        { id:'p24', turn:'b', pieces:{"a8":"bR","b8":"bN","e8":"bK","f8":"bB","h8":"bR","a7":"bP","b7":"wQ","e7":"bP","f7":"bP","g7":"bP","h7":"bP","c6":"bP","f6":"bN","d4":"bQ","g4":"bB","a2":"wP","b2":"wP","c2":"wP","f2":"wP","g2":"wP","h2":"wP","a1":"wR","b1":"wN","c1":"wB","e1":"wK","f1":"wB","g1":"wN","h1":"wR"}, solution:{from:'d4',to:'d1'}, hint:'Find checkmate' },
        // lichess.org/training/00A9Q
        { id:'p25', turn:'b', pieces:{"c8":"bR","d8":"bQ","f8":"bR","g8":"bK","b7":"bP","f7":"bP","h7":"bP","a6":"bP","c6":"bP","d6":"bN","g6":"bP","a5":"wP","c5":"wN","d5":"bP","b4":"wP","d4":"wP","e4":"bN","f4":"wP","e3":"wP","f2":"wP","g2":"wB","h2":"wP","a1":"wR","c1":"wQ","g1":"wR","h1":"wK"}, solution:{from:'e4',to:'f2'}, hint:'Find checkmate' },
        // lichess.org/training/00B2k
        { id:'p26', turn:'b', pieces:{"a8":"bR","f8":"bR","g8":"bK","a7":"bP","b7":"bB","c7":"bP","g7":"bP","h7":"bP","b6":"bP","d6":"bP","e6":"bP","g5":"wB","c4":"wP","d4":"wP","e4":"bP","h4":"bQ","d3":"wB","e3":"wP","h3":"wP","a2":"wP","b2":"wP","f2":"wP","a1":"wR","d1":"wQ","e1":"wK","g1":"wR"}, solution:{from:'h4',to:'f2'}, hint:'Find checkmate' },
        // lichess.org/training/00BQD
        { id:'p27', turn:'b', pieces:{"e8":"bR","d7":"wR","f7":"bP","g7":"bK","h7":"bP","g6":"bP","b5":"wP","b4":"bB","f3":"wB","b2":"wP","d2":"wR","f2":"wP","g2":"wP","h2":"wP","g1":"wK"}, solution:{from:'e8',to:'e1'}, hint:'Find checkmate' },
        // lichess.org/training/00Bm8
        { id:'p28', turn:'b', pieces:{"g7":"bK","h7":"bP","e6":"bB","g6":"bQ","b5":"bP","b4":"wP","c4":"bP","d4":"wP","e4":"wN","h4":"wQ","c3":"wP","e3":"wP","a2":"bR","g2":"wP","f1":"wR","g1":"wK"}, solution:{from:'g6',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00C7m
        { id:'p29', turn:'b', pieces:{"f7":"bK","b6":"wP","g6":"wR","h6":"wK","g5":"wP","b4":"bR"}, solution:{from:'b4',to:'h4'}, hint:'Find checkmate' },
        // lichess.org/training/00C8Y
        { id:'p30', turn:'b', pieces:{"a8":"bR","b8":"bN","c8":"bB","f8":"bR","g8":"bK","a7":"bP","b7":"bP","f7":"bP","h7":"bP","d6":"bP","g6":"wP","h6":"bB","e5":"bP","g5":"bQ","d4":"bP","e4":"wQ","f3":"wN","a2":"wP","b2":"wP","c2":"wP","e2":"wP","f2":"wP","g2":"wP","a1":"wR","b1":"wN","e1":"wK","f1":"wB","h1":"wR"}, solution:{from:'g5',to:'c1'}, hint:'Find checkmate' },
        // lichess.org/training/00DPQ
        { id:'p31', turn:'b', pieces:{"c8":"bK","h8":"bR","a7":"bP","b7":"bP","f7":"bP","g7":"bP","e6":"bP","f6":"bN","c5":"bN","d5":"bP","g5":"bP","b3":"wB","d3":"wP","f3":"wP","g3":"bQ","a2":"wP","b2":"wP","c2":"wP","d2":"wN","h2":"wR","a1":"wR","d1":"wQ","h1":"wK"}, solution:{from:'g3',to:'h2'}, hint:'Find checkmate' },
        // lichess.org/training/00DWo
        { id:'p32', turn:'b', pieces:{"a8":"bB","f8":"bB","h8":"bR","d7":"bK","f7":"bP","g7":"bP","h7":"bP","a6":"bP","d6":"bP","b5":"bP","e5":"bP","d4":"wP","e4":"bQ","a3":"wN","e3":"wB","a2":"wP","b2":"wP","f2":"wP","g2":"wP","h2":"wP","a1":"wR","d1":"wQ","f1":"wR","g1":"wK"}, solution:{from:'e4',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00Dlt
        { id:'p33', turn:'b', pieces:{"a8":"bR","e8":"bK","f8":"bB","h8":"bR","a7":"bP","f7":"bP","g7":"bP","a6":"bB","c6":"bP","h6":"bP","a5":"bN","e5":"bP","f5":"wQ","e4":"wN","c3":"wN","d3":"bQ","a2":"wP","b2":"wP","d2":"wP","f2":"wP","g2":"wP","h2":"wP","a1":"wR","c1":"wB","f1":"wR","g1":"wK"}, solution:{from:'d3',to:'f1'}, hint:'Find checkmate' },
        // lichess.org/training/00EDa
        { id:'p34', turn:'b', pieces:{"a8":"bR","c8":"bB","d8":"bK","h8":"bR","a7":"bP","b7":"bP","c7":"bP","e7":"bN","f7":"bP","h7":"bP","d6":"wP","g6":"bP","h6":"wP","b5":"wN","g5":"bQ","c4":"wB","d4":"wP","f4":"bN","a2":"wP","b2":"wP","c2":"wP","g2":"wP","a1":"wR","c1":"wB","d1":"wQ","g1":"wK","h1":"wR"}, solution:{from:'g5',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00EUB
        { id:'p35', turn:'b', pieces:{"d8":"bR","f8":"bK","h8":"bR","f7":"bP","h7":"bP","a6":"bB","d6":"bQ","f6":"bP","a5":"wP","e5":"bP","a4":"wB","b4":"bP","e4":"wP","c3":"wN","f3":"wP","d2":"wQ","g2":"wP","h2":"wP","b1":"wR","e1":"wK","h1":"wR"}, solution:{from:'d6',to:'d2'}, hint:'Find checkmate' },
        // lichess.org/training/00EWi
        { id:'p36', turn:'b', pieces:{"f6":"bP","g6":"bK","h6":"bP","b5":"wR","c5":"wP","b4":"wP","f4":"wP","g4":"wK","h4":"wP","a3":"bR"}, solution:{from:'f6',to:'f5'}, hint:'Find checkmate' },
        // lichess.org/training/00EdH
        { id:'p37', turn:'b', pieces:{"a8":"bR","f8":"bR","g8":"bK","a7":"bP","b7":"bB","f7":"bP","g7":"bP","h7":"bP","b6":"bP","e6":"bP","d5":"bQ","d4":"wN","c3":"wP","h3":"wP","a2":"wP","b2":"wP","c2":"wQ","f2":"wP","g2":"wP","a1":"wR","f1":"wR","g1":"wK"}, solution:{from:'d5',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00Enl
        { id:'p38', turn:'b', pieces:{"c8":"bK","d8":"bR","b7":"bP","c7":"bP","a6":"bP","c6":"bB","h6":"wR","c5":"wP","d5":"bP","e5":"wP","d4":"wB","g4":"bP","c3":"wP","e3":"wQ","g3":"wP","h3":"bP","a2":"wP","b2":"wP","c2":"bQ","h2":"wP","f1":"wR","g1":"wK"}, solution:{from:'c2',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00FH6
        { id:'p39', turn:'b', pieces:{"a8":"bR","h8":"bR","b7":"bQ","e7":"bB","f7":"bP","g7":"bK","h6":"bP","a5":"bP","c5":"bP","e5":"bP","f5":"wP","g5":"bP","h5":"bN","a4":"wP","b4":"bP","e4":"wP","g4":"bN","h4":"wP","b3":"wP","d3":"wB","f3":"wN","b2":"wB","c2":"wP","g2":"wP","d1":"wR","e1":"wR","g1":"wQ","h1":"wK"}, solution:{from:'h5',to:'g3'}, hint:'Find checkmate' },
        // lichess.org/training/00FaB
        { id:'p40', turn:'b', pieces:{"c8":"bK","f8":"bB","g8":"bN","a7":"bP","b7":"bP","c7":"bP","f7":"wN","g7":"bR","h7":"bP","c6":"bB","e6":"bP","d5":"bQ","g5":"wB","h5":"wQ","c3":"wN","a2":"wP","b2":"wP","f2":"wP","g2":"wP","h2":"wP","a1":"wR","f1":"wR","g1":"wK"}, solution:{from:'d5',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00G0z
        { id:'p41', turn:'b', pieces:{"a8":"wQ","f8":"bN","h8":"bK","a7":"bP","d7":"bB","g7":"bP","h7":"bP","d6":"bB","c5":"bP","e4":"wN","f4":"bQ","c3":"wP","d3":"bN","h3":"wP","a2":"wP","b2":"wP","e2":"wB","f2":"wP","g2":"wP","a1":"wR","c1":"wB","f1":"wR","g1":"wK"}, solution:{from:'f4',to:'h2'}, hint:'Find checkmate' },
        // lichess.org/training/00GoO
        { id:'p42', turn:'b', pieces:{"a8":"bR","c8":"bB","f8":"bR","g8":"bK","a7":"bP","b7":"bP","c7":"bB","c6":"bP","h6":"bP","c5":"wP","d5":"bP","e5":"bQ","f5":"bP","g5":"bP","b4":"wP","c3":"wN","d3":"wB","e3":"wP","a2":"wP","f2":"wP","g2":"wP","h2":"wP","c1":"wR","d1":"wQ","f1":"wR","g1":"wK"}, solution:{from:'e5',to:'h2'}, hint:'Find checkmate' },
        // lichess.org/training/00H9n
        { id:'p43', turn:'b', pieces:{"h8":"bK","g7":"bP","e5":"bP","a4":"wP","b4":"bP","d4":"wQ","b3":"wP","f3":"bB","h3":"bQ","g2":"wP","f1":"wR","g1":"wK"}, solution:{from:'h3',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00HHN
        { id:'p44', turn:'b', pieces:{"e8":"bR","h8":"bK","a7":"bP","f7":"wR","h7":"bP","b6":"bP","c5":"bP","c4":"wP","b3":"wP","g3":"wR","a2":"bR","g2":"wP","h2":"wP","c1":"wK"}, solution:{from:'e8',to:'e1'}, hint:'Find checkmate' },
        // lichess.org/training/00HPz
        { id:'p45', turn:'b', pieces:{"g8":"bR","h7":"bP","c6":"bP","d6":"bK","f6":"bP","a5":"wP","d5":"bP","a4":"wP","d4":"wK","e4":"bB","f4":"wP","c3":"wN","e3":"wP","f2":"wR","h2":"wP"}, solution:{from:'c6',to:'c5'}, hint:'Find checkmate' },
        // lichess.org/training/00Hk4
        { id:'p46', turn:'b', pieces:{"f8":"bR","g8":"bK","a7":"bP","f7":"bP","g7":"bP","h7":"bP","e6":"bP","b5":"wQ","b4":"wP","d4":"wB","e4":"wN","g4":"bB","a2":"wP","b2":"bQ","f2":"wP","g2":"wP","h2":"wP","c1":"wR","e1":"wK","f1":"wB","h1":"wR"}, solution:{from:'b2',to:'c1'}, hint:'Find checkmate' },
        // lichess.org/training/00HnR
        { id:'p47', turn:'b', pieces:{"a8":"bQ","g8":"bK","h8":"bR","a7":"bP","f7":"bP","e6":"bB","g6":"bP","e5":"wB","h5":"bP","f4":"bN","c3":"wP","a2":"wP","c2":"wQ","f2":"wP","g2":"wP","h2":"wP","d1":"wR","f1":"wR","g1":"wK"}, solution:{from:'a8',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00Hut
        { id:'p48', turn:'b', pieces:{"a8":"bR","f8":"bR","g8":"bK","e7":"bP","g7":"bB","h7":"bP","d6":"bP","g6":"bP","a5":"bQ","c5":"bP","d5":"wP","f5":"wP","e4":"wQ","f4":"wP","e3":"wB","b2":"bP","c2":"wK","h2":"wP","b1":"wB","d1":"wR","h1":"wR"}, solution:{from:'a5',to:'c3'}, hint:'Find checkmate' },
        // lichess.org/training/00IPp
        { id:'p49', turn:'b', pieces:{"e8":"wQ","g7":"bP","h7":"bK","a6":"bP","e6":"bP","h6":"bP","f5":"wP","b4":"bP","d4":"wP","e3":"bQ","h3":"wP","c2":"wB","e2":"bN","h2":"wB","h1":"wK"}, solution:{from:'e3',to:'f3'}, hint:'Find checkmate' },
        // lichess.org/training/00KYE
        { id:'p50', turn:'b', pieces:{"a8":"bR","c8":"bB","f8":"bK","h8":"bR","a7":"bP","b7":"bP","g7":"bP","c6":"bP","d6":"bQ","g6":"bP","d5":"bP","d4":"wQ","b3":"wN","a2":"wP","b2":"wP","c2":"wP","f2":"wP","g2":"wP","h2":"wP","a1":"wR","f1":"wR","g1":"wK"}, solution:{from:'d6',to:'h2'}, hint:'Find checkmate' },
        // lichess.org/training/00LUZ
        { id:'p51', turn:'b', pieces:{"a8":"bR","b8":"bN","c8":"bB","e8":"bK","g8":"bN","h8":"bR","b7":"bP","c7":"bP","d7":"bP","f7":"bP","g7":"bP","h7":"bP","a5":"bP","c5":"bB","d5":"wP","e5":"bP","e4":"wP","h4":"bQ","c3":"wP","d3":"wB","f3":"wN","a2":"wP","b2":"wP","f2":"wP","g2":"wP","h2":"wP","a1":"wR","b1":"wN","c1":"wB","d1":"wQ","e1":"wK","h1":"wR"}, solution:{from:'h4',to:'f2'}, hint:'Find checkmate' },
        // lichess.org/training/00LWX
        { id:'p52', turn:'b', pieces:{"c8":"bR","h8":"bK","f7":"bP","e6":"bP","f6":"wN","g6":"bP","g5":"wP","h5":"bP","a4":"bQ","b4":"wQ","h4":"wP","h3":"bR","c2":"wP","b1":"wR","c1":"wK","d1":"wN"}, solution:{from:'c8',to:'c2'}, hint:'Find checkmate' },
        // lichess.org/training/00O2z
        { id:'p53', turn:'b', pieces:{"a8":"bR","h8":"bR","c7":"bP","d7":"bK","f7":"bP","g7":"bP","h7":"bP","a6":"bP","c6":"bN","d6":"bP","b5":"bP","c5":"bB","d5":"wB","e5":"bP","f5":"wN","h5":"bQ","e4":"wP","g4":"bB","f3":"wN","g3":"wK","a2":"wP","b2":"wP","c2":"wP","d2":"wP","f2":"wP","g2":"wR","a1":"wR","c1":"wB","d1":"wQ"}, solution:{from:'h5',to:'h3'}, hint:'Find checkmate' },
        // lichess.org/training/00QBx
        { id:'p54', turn:'b', pieces:{"a8":"bR","b8":"bN","d8":"bQ","e8":"bK","h8":"bR","a7":"bP","b7":"bB","f7":"bP","g7":"bP","h7":"bP","f6":"bN","c5":"bB","c3":"wN","e3":"bP","g3":"wP","a2":"wP","b2":"wP","d2":"wP","e2":"wP","f2":"wP","g2":"wN","h2":"wP","a1":"wR","c1":"wB","d1":"wQ","e1":"wK","f1":"wB","h1":"wR"}, solution:{from:'e3',to:'f2'}, hint:'Find checkmate' },
        // lichess.org/training/00QOp
        { id:'p55', turn:'b', pieces:{"e8":"bR","a7":"bP","b7":"bP","e7":"bR","f7":"bK","g7":"bP","c6":"bP","a5":"wP","d5":"bP","g5":"bP","h5":"wP","a4":"wR","f4":"bB","g4":"wP","c3":"wN","d3":"wQ","b2":"wP","c2":"wP","f2":"wP","d1":"wK","e1":"wR"}, solution:{from:'e7',to:'e1'}, hint:'Find checkmate' },
        // lichess.org/training/00QY3
        { id:'p56', turn:'b', pieces:{"c8":"bK","g8":"bR","a7":"bP","b7":"bP","h7":"bP","e6":"bP","c5":"bP","f5":"bP","c4":"wP","a3":"wP","f3":"wP","h3":"bQ","b2":"wP","c2":"wQ","e2":"wR","h2":"wR","h1":"wK"}, solution:{from:'h3',to:'f1'}, hint:'Find checkmate' },
        // lichess.org/training/00QZV
        { id:'p57', turn:'b', pieces:{"a8":"bR","c8":"bB","d8":"bK","a7":"bP","b7":"bP","c7":"bP","d7":"bP","h7":"bP","c6":"bN","c5":"bB","e5":"bP","f5":"bR","g5":"wN","b3":"wB","a2":"wP","b2":"wP","c2":"wP","d2":"wP","g2":"wP","h2":"wP","a1":"wR","b1":"wN","c1":"wB","f1":"wR","h1":"wK"}, solution:{from:'f5',to:'f1'}, hint:'Find checkmate' },
        // lichess.org/training/00Qqp
        { id:'p58', turn:'b', pieces:{"g8":"bK","e7":"wP","a6":"bP","g6":"bP","c3":"wP","g3":"wP","h3":"wP","b2":"bR","h2":"bR","a1":"wR","e1":"wR","f1":"wK"}, solution:{from:'h2',to:'h1'}, hint:'Find checkmate' },
        // lichess.org/training/00R0m
        { id:'p59', turn:'b', pieces:{"e7":"bK","h7":"bP","a6":"wQ","c6":"bP","e6":"bP","a5":"bP","d5":"bP","e5":"wP","g5":"bR","a4":"bQ","a3":"wP","f3":"wK","h3":"wP","b2":"wP","f2":"wP","c1":"wR","f1":"wR"}, solution:{from:'a4',to:'e4'}, hint:'Find checkmate' },
        // lichess.org/training/00RoG
        { id:'p60', turn:'b', pieces:{"c8":"bK","d8":"bR","g8":"bN","h8":"bR","a7":"bP","b7":"bP","e7":"bN","f7":"bP","g7":"bP","h7":"bP","c6":"bP","d6":"bP","c5":"bB","f5":"wP","g5":"wP","e4":"wN","f4":"wP","g4":"bQ","d3":"wB","f3":"wR","h3":"wP","a2":"wP","b2":"wP","c2":"wP","a1":"wR","d1":"wQ","e1":"wB","h1":"wK"}, solution:{from:'g4',to:'g1'}, hint:'Find checkmate' },
        // lichess.org/training/00SOy
        { id:'p61', turn:'b', pieces:{"g8":"bK","g7":"bB","a6":"bP","c6":"wQ","e6":"bP","h6":"bP","b5":"bP","c5":"wN","h5":"bR","d4":"wP","h4":"bQ","c3":"wP","a2":"wP","f2":"wP","g2":"wP","b1":"wR","e1":"wR","g1":"wK"}, solution:{from:'h4',to:'h1'}, hint:'Find checkmate' },
        // lichess.org/training/00V59
        { id:'p62', turn:'b', pieces:{"a8":"bR","b8":"bN","c8":"bB","f8":"bR","g8":"bK","f7":"bP","g7":"bP","h7":"bP","a6":"bP","d6":"bQ","b5":"bP","d5":"wP","c4":"bP","d4":"wN","g4":"bN","c3":"wN","a2":"wP","b2":"wP","e2":"wB","f2":"wP","g2":"wP","h2":"wP","a1":"wR","d1":"wQ","f1":"wR","g1":"wK"}, solution:{from:'d6',to:'h2'}, hint:'Find checkmate' },
        // lichess.org/training/00VIe
        { id:'p63', turn:'b', pieces:{"a5":"wP","h5":"bP","c3":"wR","d3":"bN","e3":"bK","a2":"bR","d1":"wK","e1":"wN"}, solution:{from:'a2',to:'d2'}, hint:'Find checkmate' },
        // lichess.org/training/00ViT
        { id:'p64', turn:'b', pieces:{"g8":"bK","f7":"bP","g7":"bP","e6":"bP","f6":"wP","h6":"bP","b5":"bP","d5":"bB","e5":"wP","b4":"wP","d4":"wP","f4":"wK","g4":"wP","b3":"bR","d2":"wB","f2":"wR","h2":"wP"}, solution:{from:'g7',to:'g5'}, hint:'Find checkmate' },
        // lichess.org/training/00Vv9
        { id:'p65', turn:'b', pieces:{"f8":"bR","h8":"bK","a7":"bP","b7":"bP","g7":"bP","h7":"bP","f6":"bR","d5":"wN","e5":"wQ","d4":"wP","f3":"bP","g3":"wN","a2":"wP","b2":"bQ","h2":"wP","c1":"wR","f1":"wR","h1":"wK"}, solution:{from:'b2',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00WAp
        { id:'p66', turn:'b', pieces:{"a8":"bR","g8":"bK","e7":"bP","h7":"bP","a6":"bP","g6":"bP","b5":"bP","d5":"bB","g5":"wQ","c4":"bP","a3":"wP","f3":"bQ","b2":"wP","f2":"wP","a1":"wR","d1":"wR","g1":"wK","h1":"wN"}, solution:{from:'f3',to:'h1'}, hint:'Find checkmate' },
        // lichess.org/training/00X5a
        { id:'p67', turn:'b', pieces:{"d8":"wN","h8":"bK","a7":"bP","b7":"wQ","h7":"bP","e6":"bP","g6":"bP","d5":"bQ","c3":"bB","e3":"wP","g3":"wP","h3":"wK","a2":"wP","e2":"wR","f2":"wP","h2":"wP","e1":"bN"}, solution:{from:'d5',to:'h5'}, hint:'Find checkmate' },
        // lichess.org/training/00X66
        { id:'p68', turn:'b', pieces:{"e8":"bR","g8":"bK","g7":"bP","h7":"bP","b6":"wR","f6":"bP","a5":"wP","b4":"wP","d4":"bP","f4":"wB","c3":"bB","h3":"wP","f2":"wP","g2":"wP","f1":"wK"}, solution:{from:'e8',to:'e1'}, hint:'Find checkmate' },
        // lichess.org/training/00Xiu
        { id:'p69', turn:'b', pieces:{"a7":"bP","b7":"bP","f7":"wQ","h7":"bP","b6":"bN","e6":"wB","g6":"bP","h6":"bK","f4":"wP","g4":"wP","h4":"bQ","h3":"wP","a2":"wP","b2":"wP","c2":"wP","c1":"wK"}, solution:{from:'h4',to:'e1'}, hint:'Find checkmate' },
        // lichess.org/training/00Xn1
        { id:'p70', turn:'b', pieces:{"d8":"bR","g8":"bK","f7":"bP","g7":"bP","c6":"bP","g6":"bN","h6":"bP","c5":"bB","a4":"wN","b4":"bP","e4":"wP","g4":"bB","b3":"wB","g3":"wB","b2":"wP","c2":"wP","g2":"wP","h2":"wP","e1":"wK","f1":"wR"}, solution:{from:'d8',to:'d1'}, hint:'Find checkmate' },
        // lichess.org/training/00Yfi
        { id:'p71', turn:'b', pieces:{"b8":"wQ","f7":"bP","h7":"bK","e6":"bB","g6":"bP","h6":"bP","f5":"wB","d4":"bP","g4":"wK","h4":"wP","g3":"wP","a2":"wP","e2":"wR","f1":"bR"}, solution:{from:'e6',to:'f5'}, hint:'Find checkmate' },
        // lichess.org/training/00YqR
        { id:'p72', turn:'b', pieces:{"f8":"bK","a7":"bP","c7":"bP","h7":"wQ","b6":"bP","c6":"wP","d6":"bP","e6":"wB","f6":"bP","c5":"bQ","d5":"wP","h5":"bB","c3":"wP","a2":"wP","h2":"wP","h1":"wK"}, solution:{from:'h5',to:'f3'}, hint:'Find checkmate' },
        // lichess.org/training/00ad3
        { id:'p73', turn:'b', pieces:{"c8":"bK","d8":"bR","h8":"bR","a7":"bP","b7":"bP","c7":"bP","f7":"bP","c6":"bN","d6":"bB","f6":"bN","h6":"bP","e5":"bQ","g5":"bP","a4":"wQ","c4":"wN","c3":"wP","e3":"wB","a2":"wP","b2":"wP","e2":"wN","f2":"wP","g2":"wP","h2":"wP","a1":"wR","f1":"wR","g1":"wK"}, solution:{from:'e5',to:'h2'}, hint:'Find checkmate' },
        // lichess.org/training/00b58
        { id:'p74', turn:'b', pieces:{"e8":"bK","h8":"bR","b7":"bB","c7":"bQ","f7":"bP","g7":"bB","e6":"bP","b5":"bP","g5":"bP","c4":"bP","d4":"wN","a3":"wR","b2":"wP","e2":"wB","f2":"wP","g2":"wP","h2":"wP","d1":"wQ","f1":"wR","g1":"wK"}, solution:{from:'c7',to:'h2'}, hint:'Find checkmate' },
        // lichess.org/training/00bJi
        { id:'p75', turn:'b', pieces:{"h8":"bK","b7":"bP","e7":"wR","a6":"bP","e6":"wN","d5":"bP","c4":"bN","c3":"wP","d3":"wK","a2":"wP","b2":"wP","h2":"bR"}, solution:{from:'h2',to:'d2'}, hint:'Find checkmate' },
        // lichess.org/training/00bSy
        { id:'p76', turn:'b', pieces:{"b8":"bK","c8":"bR","e8":"bR","b7":"bP","c7":"bP","h7":"bP","a6":"bP","d6":"bB","g6":"bP","d5":"wN","f5":"bP","a4":"wP","d3":"wP","f3":"wQ","h3":"wP","c2":"wR","f2":"wP","g2":"wP","e1":"wR","g1":"wK"}, solution:{from:'e8',to:'e1'}, hint:'Find checkmate' },
        // lichess.org/training/00beo
        { id:'p77', turn:'b', pieces:{"a8":"bR","f8":"bR","g8":"bK","a7":"bP","b7":"bB","d7":"wQ","g7":"bP","h7":"bP","b6":"bP","e6":"bP","g6":"bQ","c5":"bB","c4":"wP","a3":"wP","c3":"wN","e3":"wB","h3":"wP","b2":"wP","e2":"wB","f2":"wP","g2":"wP","a1":"wR","f1":"wR","g1":"wK"}, solution:{from:'g6',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00bzC
        { id:'p78', turn:'b', pieces:{"a8":"bR","c8":"bR","g8":"bK","c7":"bP","g7":"bP","a6":"bP","d6":"bP","h6":"bP","a5":"wP","b5":"bP","d5":"wP","e5":"bP","e4":"wP","d3":"wP","f3":"bP","h3":"bQ","a2":"wR","c2":"wQ","f2":"wP","h2":"wN","e1":"wR","h1":"wK"}, solution:{from:'h3',to:'g2'}, hint:'Find checkmate' },
        // lichess.org/training/00c0D
        { id:'p79', turn:'b', pieces:{"a8":"bR","b8":"bN","c8":"bB","e8":"bK","h8":"bR","a7":"bP","b7":"bP","c7":"wB","f7":"bP","d5":"bP","g5":"bP","d4":"wQ","g4":"bN","h4":"bP","c3":"wN","f3":"wN","h3":"wK","a2":"wP","b2":"wP","c2":"wP","e2":"wB","g2":"wP","h2":"wP","a1":"wR","h1":"wR"}, solution:{from:'g4',to:'f2'}, hint:'Find checkmate' },
        // lichess.org/training/00cZ4
        { id:'p80', turn:'b', pieces:{"c7":"wR","g6":"bP","h6":"bK","a5":"bP","e5":"bP","h5":"bP","e4":"wN","f4":"bQ","f3":"bN","h3":"wP","a2":"wP","f2":"wR","g2":"wP","h1":"wK"}, solution:{from:'f4',to:'h2'}, hint:'Find checkmate' },
        // Added Dec 2 2026 (white to move): back-rank mate
        { 'id':'p81', turn:'w', pieces:{"g8":"bK","f7":"bP","g7":"bP","h7":"bP","a1":"wR","f2":"wP","g2":"wP","h2":"wP","g1":"wK"}, solution:{from:'a1',to:'a8'}, hint:'Find checkmate' },
        // Added Dec 2 2026 (white to move): promotion mate, queen or rook both mate
        { 'id':'p82', turn:'w', pieces:{"h8":"bK","f7":"wP","g6":"wK"}, solution:{from:'f7',to:'f8',promo:'q'} },
        // Added Dec 2 2026 (white to move): smothered mate
        { 'id':'p83', turn:'w', pieces:{"h8":"bK","g8":"bR","g7":"bP","h7":"bP","g5":"wN","a1":"wK"}, solution:{from:'g5',to:'f7'}, hint:'Find checkmate' }
    ];

    var BY_ID = {};
    for (var pi = 0; pi < PUZZLES.length; pi++) BY_ID[PUZZLES[pi].id] = PUZZLES[pi];

    function puzzleById(id) {
        return Object.prototype.hasOwnProperty.call(BY_ID, String(id)) ? BY_ID[String(id)] : null;
    }

    return {
        PUZZLES: PUZZLES,
        puzzleById: puzzleById,
        positionOf: positionOf,
        legalMoves: legalMoves,
        apply: apply,
        inCheck: inCheck,
        isCheckmate: isCheckmate,
        matingMoves: matingMoves,
        findMove: findMove,
        isMatingMove: isMatingMove,
        moveKey: moveKey,
        validate: validate,
        dailyPuzzle: dailyPuzzle,
        sqXY: sqXY,
        xySq: xySq
    };
})();
// </chess-flex-engine>

// Server check for a claimed Chess Flex solve. Only a known puzzle id and a
// legal move that mates on the stored position count. When day (and usually
// uid) are passed, the id must be the puzzle assigned to that user that day.
function verifyClaim(claim, opts) {
    var c = claim && typeof claim === 'object' && !Array.isArray(claim) ? claim : {};
    if (typeof c.puzzleId !== 'string' || !/^p\d{2,3}$/.test(c.puzzleId)) return { ok: false, reason: 'bad-id' };
    var id = c.puzzleId;
    if (typeof c.from !== 'string' || typeof c.to !== 'string') return { ok: false, reason: 'bad-square' };
    var from = c.from, to = c.to;
    if (!ChessFlex.sqXY(from) || !ChessFlex.sqXY(to)) return { ok: false, reason: 'bad-square' };
    var promoRaw = c.promo;
    var promo = '';
    if (promoRaw != null && promoRaw !== '') {
        if (typeof promoRaw !== 'string' || !/^[QRBNqrbn]$/.test(promoRaw)) return { ok: false, reason: 'bad-promo' };
        promo = promoRaw.toLowerCase();
    }
    var puzzle = ChessFlex.puzzleById(id);
    if (!puzzle) return { ok: false, reason: 'unknown-puzzle' };
    var found = ChessFlex.findMove(puzzle, from, to, promo);
    if (!found) {
        if (promo && ChessFlex.findMove(puzzle, from, to, '')) return { ok: false, reason: 'bad-promo' };
        var promoMoves = ChessFlex.legalMoves(ChessFlex.positionOf(puzzle), from).filter(function (mv) {
            return mv.to === to && mv.promo;
        });
        if (!promo && promoMoves.length) return { ok: false, reason: 'bad-promo' };
        return { ok: false, reason: 'illegal' };
    }
    if ((promo && !found.promo) || (found.promo && !promo)) return { ok: false, reason: 'bad-promo' };
    if (!ChessFlex.isMatingMove(puzzle, from, to, promo)) return { ok: false, reason: 'not-mate' };
    var o = opts && typeof opts === 'object' ? opts : {};
    if (o.day != null || o.uid != null) {
        var assigned = ChessFlex.dailyPuzzle(o.day, o.uid);
        if (!assigned || assigned.id !== id) return { ok: false, reason: 'wrong-puzzle' };
    }
    return { ok: true, puzzleId: id };
}

module.exports = ChessFlex;
module.exports.verifyClaim = verifyClaim;
