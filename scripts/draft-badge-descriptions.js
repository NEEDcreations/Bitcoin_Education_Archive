#!/usr/bin/env node
'use strict';
// DRAFT descriptions for visible badges whose catalog entry has no
// description (Phil: draft missing descriptions for his review; do not ship
// invented copy silently). Output: functions/src/badge-desc-drafts.json, every
// row marked status "DRAFT". Nothing in the app reads this file until Phil
// approves the wording and the approved rows move into the catalog.
// Drafts are built only from facts already in the code: a title's flavor text
// and the badge it needs, a set's member badges. Badges that fold into a
// five-tier family are skipped (the family's how-to-earn text covers them).
// Run: node scripts/draft-badge-descriptions.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const fam = require(path.join(root, 'functions/src/badgeTierFamilies'));

function loadCatalog() {
    const box = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'badges.catalog.js'), 'utf8'), box);
    return box.window.BADGE_CATALOG || {};
}

function q(s) { return /'((?:[^'\\]|\\.)*)'/.exec(s); }
function field(line, key) {
    const m = new RegExp(key + "\\s*:\\s*'((?:[^'\\\\]|\\\\.)*)'").exec(line);
    return m ? m[1].replace(/\\'/g, "'") : null;
}

function sourceFacts() {
    const src = fs.readFileSync(path.join(root, 'badges.js'), 'utf8');
    const titles = {}; const sets = {};
    src.split('\n').forEach(function (line) {
        const id = field(line, 'id');
        if (!id) return;
        if (/requiredBadge\s*:/.test(line)) {
            titles[id] = { title: field(line, 'title'), flavor: field(line, 'flavor'), requiredBadge: field(line, 'requiredBadge') };
        } else if (/badgeIds\s*:\s*\[/.test(line) && /^set_/.test(id)) {
            const ids = (/badgeIds\s*:\s*\[([^\]]*)\]/.exec(line) || [])[1] || '';
            sets[id] = { name: field(line, 'name'), badgeIds: ids.split(',').map(function (x) { return x.trim().replace(/^'|'$/g, ''); }).filter(Boolean) };
        }
    });
    return { titles: titles, sets: sets };
}

function build() {
    const cat = loadCatalog();
    const legacy = fam.legacyIndex();
    const facts = sourceFacts();
    const rows = [];
    const skipped = [];
    Object.keys(cat).sort().forEach(function (id) {
        const c = cat[id] || {};
        if (c.hidden) return; // secrets stay secret
        const d = String(c.desc || '').trim();
        if (d.length >= 4 && d !== c.name) return;
        if (legacy[id] || /_t[1-5]$/.test(id) && !facts.titles[id]) return; // covered by its family
        if (/^q__/.test(id)) { skipped.push(id); return; } // quiz placeholder id, not a badge
        let name = c.name && c.name !== id ? c.name : null;
        let draft = null;
        const t = facts.titles[id];
        const s = facts.sets[id];
        if (t) {
            name = name || t.title;
            const req = cat[t.requiredBadge] || {};
            const reqName = req.name || t.requiredBadge;
            draft = (t.flavor ? t.flavor.replace(/\.?$/, '. ') : '') + 'Title unlocked by earning ' + reqName + '.';
        } else if (s) {
            name = name || s.name;
            draft = 'Collect every badge in ' + (s.name || id) + ' (' + s.badgeIds.length + ' badges).';
        }
        rows.push({ id: id, name: name || id, status: 'DRAFT', draft: draft, needsPhil: !draft, basis: t ? 'title flavor + required badge' : (s ? 'set members' : 'no source facts: Phil to write') });
    });
    return { note: 'DRAFT copy for Phil. Not used by the app until approved.', count: rows.length, rows: rows, skipped: skipped };
}

module.exports = { build: build };

if (require.main === module) {
    const out = path.join(root, 'functions/src/badge-desc-drafts.json');
    const data = build();
    fs.writeFileSync(out, JSON.stringify(data, null, 2) + '\n');
    console.log('wrote', path.relative(root, out), data.count, 'DRAFT rows,', data.rows.filter(function (r) { return r.needsPhil; }).length, 'need Phil to write from scratch');
}
