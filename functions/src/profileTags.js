'use strict';

// Leaderboard rank tags (Top 10 / Top 25 / Top 50) and the tag a player
// chooses to show next to their name.
//
// Rank is computed here, from the all-time XP snapshot (stats/lb_xp_alltime),
// and written to users.rankTag by the Admin SDK. users.rankTag is server-only
// (firestore.rules userProfileServerOnlyKeys). syncPublicProfile mirrors it
// into public_profiles. The client never supplies a rank.
//
// users.shownTag is the player's pick: id, rank, core, or none. Missing means
// "show everything I hold". syncPublicProfile mirrors it only while the player
// still holds the tag. A tag that was lost mirrors as none.

const RANK_TAGS = ['top10', 'top25', 'top50'];
const SHOWN_TAGS = ['id', 'rank', 'core', 'none'];
const RANK_STATE_DOC = 'lb_rank_tags';
const ROLE_ID_KEYS = ['admin', 'administrator', 'support', 'staff', 'moderator', 'mod', 'artist'];

function tierForRank(rank) {
    const n = Number(rank);
    if (!Number.isFinite(n) || n < 1) return null;
    if (n <= 10) return 'top10';
    if (n <= 25) return 'top25';
    if (n <= 50) return 'top50';
    return null;
}

// rows: the xpAll snapshot rows, best first, ghosts already left out.
function computeRankTags(rows) {
    const out = {};
    (rows || []).forEach(function (row, i) {
        const uid = row && row.uid ? String(row.uid) : '';
        if (!uid) return;
        const tag = tierForRank(i + 1);
        if (tag) out[uid] = tag;
    });
    return out;
}

// Only writes what changed. prev holds the tags written last time.
function planRankTagWrites(next, prev) {
    const set = {};
    const clear = [];
    const before = prev || {};
    Object.keys(next || {}).forEach(function (uid) {
        if (before[uid] !== next[uid]) set[uid] = next[uid];
    });
    Object.keys(before).forEach(function (uid) {
        if (!(uid in (next || {}))) clear.push(uid);
    });
    return { set: set, clear: clear };
}

function untilMs(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
    if (v && typeof v.toMillis === 'function') {
        try { return v.toMillis(); } catch (e) { return 0; }
    }
    if (v && typeof v.seconds === 'number') return v.seconds * 1000;
    return 0;
}

function holdsId(data) {
    const d = data || {};
    if (d.isAdmin === true || d.admin === true) return true;
    const raw = Array.isArray(d.role) ? d.role : String(d.role == null ? '' : d.role).split(/[,|]/);
    for (let i = 0; i < raw.length; i++) {
        const key = String(raw[i] || '').trim().toLowerCase();
        if (ROLE_ID_KEYS.indexOf(key) !== -1) return true;
    }
    return false;
}

function holdsRank(data) {
    return !!data && RANK_TAGS.indexOf(data.rankTag) !== -1;
}

function holdsCore(data, nowMs) {
    return !!data && untilMs(data.coreContributorUntil) > (Number(nowMs) || Date.now());
}

function heldShownTags(data, nowMs) {
    const held = [];
    if (holdsId(data)) held.push('id');
    if (holdsRank(data)) held.push('rank');
    if (holdsCore(data, nowMs)) held.push('core');
    return held;
}

// The shownTag value that is safe to publish. undefined = leave it unset.
function validShownTag(data, nowMs) {
    const d = data || {};
    const pick = d.shownTag;
    if (pick == null || pick === '') return undefined;
    if (SHOWN_TAGS.indexOf(pick) === -1) return 'none';
    if (pick === 'none') return 'none';
    return heldShownTags(d, nowMs).indexOf(pick) !== -1 ? pick : 'none';
}

// Adds the public rankTag and a validated shownTag to a public profile.
function applyPublicTags(pub, data, nowMs) {
    const out = pub || {};
    delete out.rankTag;
    delete out.shownTag;
    if (holdsRank(data)) out.rankTag = data.rankTag;
    const shown = validShownTag(data, nowMs);
    if (shown !== undefined) out.shownTag = shown;
    return out;
}

// Writes users.rankTag for the current top 50 and clears it for players who
// dropped off. A failed single write is skipped and retried next run because
// the stored state only records tags that were written.
async function applyRankTags(db, admin, rows) {
    if (!Array.isArray(rows) || rows.length === 0) return { skipped: true, set: 0, cleared: 0 };
    const stateRef = db.collection('stats').doc(RANK_STATE_DOC);
    const stateSnap = await stateRef.get();
    const prev = stateSnap && stateSnap.exists ? ((stateSnap.data() || {}).tags || {}) : {};
    const next = computeRankTags(rows);
    const plan = planRankTagWrites(next, prev);
    const written = Object.assign({}, prev);
    let set = 0;
    let cleared = 0;
    const uidsSet = Object.keys(plan.set);
    for (let i = 0; i < uidsSet.length; i++) {
        const uid = uidsSet[i];
        try {
            await db.collection('users').doc(uid).update({ rankTag: plan.set[uid] });
            written[uid] = plan.set[uid];
            set++;
        } catch (e) {
            if (e && (e.code === 5 || e.code === 'not-found')) delete written[uid];
        }
    }
    for (let j = 0; j < plan.clear.length; j++) {
        const uid = plan.clear[j];
        try {
            await db.collection('users').doc(uid).update({ rankTag: admin.firestore.FieldValue.delete() });
            delete written[uid];
            cleared++;
        } catch (e) {
            if (e && (e.code === 5 || e.code === 'not-found')) delete written[uid];
        }
    }
    await stateRef.set({ tags: written, updatedAt: Date.now() });
    return { skipped: false, set: set, cleared: cleared };
}

module.exports = {
    RANK_TAGS: RANK_TAGS,
    SHOWN_TAGS: SHOWN_TAGS,
    RANK_STATE_DOC: RANK_STATE_DOC,
    tierForRank: tierForRank,
    computeRankTags: computeRankTags,
    planRankTagWrites: planRankTagWrites,
    heldShownTags: heldShownTags,
    validShownTag: validShownTag,
    applyPublicTags: applyPublicTags,
    applyRankTags: applyRankTags
};
