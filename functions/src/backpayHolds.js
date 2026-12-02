'use strict';

// Hold signals for the five-tier back-pay script (scripts/backfill_tier_grandfather.js).
// Everything here is read-only and aggregate: no uids, emails or usernames leave
// this module except as Set/Map members the caller never prints.
//
//   - abuse-monitor cluster members (device / ln_conflict / wallet links), matched
//     by the monitor's salted sha256 id prefix and by the 5-char uid prefix
//   - live clusters rebuilt from faucet_fingerprints, lightning_addresses and
//     faucet_admin_flags (read-only), so a link the monitor did not export is caught
//   - Explorer Platinum/Diamond timing check from users/{uid}/award_claims

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MONITOR_DIR = '/workspace/abuse-monitor';
const EXPLORER_BURST_WINDOW_MS = 10 * 60 * 1000;
const EXPLORER_BURST_COUNT = 25; // 25+ new topics inside 10 minutes = farmed-looking

// Priority order for the "primary reason" (exclusive) tally.
const HOLD_REASONS = [
    'banned', 'held', 'alt_flagged', 'abuse_cluster', 'abuse_cluster_live', 'guest', 'sats_hold',
    'linked_banned', 'merged', 'very_new', 'age_unknown', 'explorer_review',
    'alt_pattern_p99', 'alt_pattern_sameday',
];

function hid6(saltBuf, uid) {
    return crypto.createHash('sha256').update(Buffer.concat([saltBuf, Buffer.from(String(uid))])).digest('hex').slice(0, 6);
}

function newestRunFile(dir) {
    const d = dir || path.join(MONITOR_DIR, 'runs');
    const files = fs.readdirSync(d).filter(function (f) { return /\.3b\.json$/.test(f); }).sort();
    return files.length ? files[files.length - 1] : null;
}

// Loads cluster members from the abuse monitor's .3b.json run files.
// opts.runsDir, opts.saltPath, opts.runFiles (basenames; default every run, so a
// member seen in any earlier run stays held). Fails closed: throws if nothing readable.
function loadMonitorClusters(opts) {
    const o = opts || {};
    const runsDir = o.runsDir || path.join(MONITOR_DIR, 'runs');
    const saltPath = o.saltPath || path.join(MONITOR_DIR, '.id-salt');
    const salt = fs.readFileSync(saltPath);
    let files = o.runFiles;
    if (!files) files = fs.readdirSync(runsDir).filter(function (f) { return /\.3b\.json$/.test(f); }).sort();
    if (!files.length) throw new Error('no abuse-monitor .3b.json run files');
    const newest = files[files.length - 1];
    const idx = { salt: salt, hids: new Set(), pfx: new Set(), newestHids: new Set(), newestPfx: new Set(), files: files, newest: newest, groups: 0, members: 0 };
    files.forEach(function (f) {
        const j = JSON.parse(fs.readFileSync(path.join(runsDir, f), 'utf8'));
        (j.groups_cashing || []).forEach(function (g) {
            if (f === newest) idx.groups += 1;
            (g.member_hids || []).forEach(function (h) { idx.hids.add(h); if (f === newest) idx.newestHids.add(h); });
            (g.member_pfx || []).forEach(function (p) { idx.pfx.add(p); if (f === newest) idx.newestPfx.add(p); });
        });
        (j.timing_pairs_pfx || []).forEach(function (pair) { /* timing pairs are not links; not held */ });
    });
    idx.members = idx.hids.size;
    return idx;
}

// { any: bool, newest: bool, byHid: bool, byPfx: bool }
function matchMonitorCluster(idx, uid) {
    if (!idx || !uid) return { any: false, newest: false, byHid: false, byPfx: false };
    const h = hid6(idx.salt, uid);
    const p = String(uid).slice(0, 5);
    const byHid = idx.hids.has(h);
    const byPfx = idx.pfx.has(p);
    return {
        any: byHid || byPfx,
        newest: idx.newestHids.has(h) || idx.newestPfx.has(p),
        byHid: byHid,
        byPfx: byPfx,
    };
}

// ---- live clusters (union-find over faucet_fingerprints, wallet addresses, address conflicts) ----
function makeUnion() {
    const par = new Map();
    function find(x) {
        if (!par.has(x)) par.set(x, x);
        let r = x;
        while (par.get(r) !== r) r = par.get(r);
        while (par.get(x) !== r) { const n = par.get(x); par.set(x, r); x = n; }
        return r;
    }
    return { find: find, union: function (a, b) { par.set(find(a), find(b)); }, keys: function () { return Array.from(par.keys()); } };
}

function validUid(u) { return typeof u === 'string' && u.length >= 20 && u.length <= 128; }

// rows: { fingerprints: [{uids:[]}], addresses: [{address, uid}], flags: [{type, uid, ownerUid|lockedUid|otherUid}] }
function buildLiveClusters(rows) {
    const uf = makeUnion();
    const links = new Map();
    function note(uid, why) { if (!links.has(uid)) links.set(uid, new Set()); links.get(uid).add(why); }
    function link(list, why) {
        const us = list.filter(validUid);
        if (us.length < 2) return;
        us.forEach(function (u) { uf.find(u); note(u, why); });
        for (let i = 1; i < us.length; i++) uf.union(us[0], us[i]);
    }
    (rows.fingerprints || []).forEach(function (r) {
        const u = Array.isArray(r.uids) ? r.uids : (typeof r.uids === 'string' ? [r.uids] : []);
        link(u, 'device');
    });
    const byAddr = new Map();
    (rows.addresses || []).forEach(function (r) {
        if (!r || !r.address || typeof r.address === 'boolean' || !validUid(String(r.uid || ''))) return;
        const k = String(r.address).toLowerCase();
        if (!byAddr.has(k)) byAddr.set(k, new Set());
        byAddr.get(k).add(String(r.uid));
    });
    byAddr.forEach(function (set) { link(Array.from(set), 'wallet'); });
    (rows.flags || []).forEach(function (r) {
        if (!r || String(r.type || '').indexOf('locked_address_conflict') === -1) return;
        const a = String(r.uid || r.userId || '');
        const b = String(r.ownerUid || r.lockedUid || r.otherUid || '');
        if (validUid(a) && validUid(b) && a !== b) link([a, b], 'ln_conflict');
    });
    const groups = new Map();
    uf.keys().forEach(function (u) {
        const r = uf.find(u);
        if (!groups.has(r)) groups.set(r, []);
        groups.get(r).push(u);
    });
    const members = new Set();
    let clusters = 0;
    groups.forEach(function (g) {
        if (g.length < 2) return;
        clusters += 1;
        g.forEach(function (u) { members.add(u); });
    });
    return { members: members, clusters: clusters, links: links };
}

async function loadLiveClusters(db) {
    const fps = await db.collection('faucet_fingerprints').get();
    const addrs = await db.collection('lightning_addresses').get();
    const flags = await db.collection('faucet_admin_flags').get();
    const rows = { fingerprints: [], addresses: [], flags: [] };
    fps.forEach(function (d) { rows.fingerprints.push({ uids: (d.data() || {}).uids }); });
    addrs.forEach(function (d) { const x = d.data() || {}; rows.addresses.push({ uid: x.uid, address: x.address || d.id }); });
    flags.forEach(function (d) { rows.flags.push(d.data() || {}); });
    const out = buildLiveClusters(rows);
    out.reads = { faucet_fingerprints: fps.size, lightning_addresses: addrs.size, faucet_admin_flags: flags.size };
    return out;
}

// ---- Explorer timing ----
function tsMs(v) {
    if (v == null) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    return 0;
}

// times: sorted-or-not array of ms. Returns the biggest count inside any window.
function maxInWindow(times, windowMs) {
    const t = times.slice().sort(function (a, b) { return a - b; });
    let best = 0, j = 0;
    for (let i = 0; i < t.length; i++) {
        while (t[i] - t[j] > windowMs) j++;
        if (i - j + 1 > best) best = i - j + 1;
    }
    return best;
}

function explorerTiming(times) {
    const n = times.length;
    if (!n) return { n: 0, class: 'no_timing_data', maxIn10: 0, spanMin: 0 };
    const maxIn10 = maxInWindow(times, EXPLORER_BURST_WINDOW_MS);
    const span = (Math.max.apply(null, times) - Math.min.apply(null, times)) / 60000;
    return { n: n, maxIn10: maxIn10, spanMin: Math.round(span), class: maxIn10 >= EXPLORER_BURST_COUNT ? 'burst' : 'normal' };
}

async function explorerClaimTimes(db, uid) {
    const snap = await db.collection('users').doc(uid).collection('award_claims').where('action', '==', 'channel_read').get();
    const out = [];
    snap.forEach(function (d) { const ms = tsMs((d.data() || {}).at); if (ms) out.push(ms); });
    return out;
}

function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
    return sorted[i];
}

module.exports = {
    HOLD_REASONS: HOLD_REASONS,
    EXPLORER_BURST_COUNT: EXPLORER_BURST_COUNT,
    EXPLORER_BURST_WINDOW_MS: EXPLORER_BURST_WINDOW_MS,
    hid6: hid6,
    newestRunFile: newestRunFile,
    loadMonitorClusters: loadMonitorClusters,
    matchMonitorCluster: matchMonitorCluster,
    buildLiveClusters: buildLiveClusters,
    loadLiveClusters: loadLiveClusters,
    maxInWindow: maxInWindow,
    explorerTiming: explorerTiming,
    explorerClaimTimes: explorerClaimTimes,
    percentile: percentile,
    tsMs: tsMs,
};
