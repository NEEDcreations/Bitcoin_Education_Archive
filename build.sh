#!/bin/bash
# Build script — concatenate source files into bundle.js, then minify
# Source files are preserved as .src backups

# ranking.js and quests.js are loaded as separate async scripts (not bundled).
# ranking.js: 524 KB — auth/leaderboard, priority async after bundle
# quests.js: 881 KB — quest hub, lazy-loaded on first tap
SOURCES="channel_index.js utils.js raid-hp.js badges.catalog.js badge-tiers.data.js badge-search.js badges.js tickets.js engagement.js nacho-live.js nacho.js nacho-engage.js nacho-closet.js forum.js marketplace.js messaging.js features.js mobile-ux.js bitcoin-dashboard.js usermap.js app.js topic-discussions.js ux-patches.js quest-defer.js"
# Extracted from bundle (lazy-loaded separately): nacho-qa.js (524KB), scholar.js (298KB), beats.js (174KB), irl-sync.js (31KB)
# PVP is lazy-loaded — not included in bundle, served as separate file

# Browser copy of the invite-tier module. The source lives in functions/
# so a Cloud Functions deploy, which uploads only that directory, can load it.
cp functions/referral-tiers.js referral-tiers.js

# Five-tier badge families for the badge screen and resets.html (generated).
node scripts/build-badge-tier-data.js

echo "📦 Building bundle from source files..."
cat $SOURCES > bundle.src.js

echo "🔍 Validating syntax..."
node -e "new Function(require('fs').readFileSync('bundle.src.js','utf8'))" 2>&1
if [ $? -ne 0 ]; then
    echo "❌ Syntax error in bundle! Aborting."
    exit 1
fi

echo "🗜️ Minifying bundle.js..."
terser bundle.src.js -o bundle.js --compress passes=2 --mangle 2>/dev/null
if [ $? -ne 0 ]; then
    echo "⚠️ Minification failed, using unminified bundle"
    cp bundle.src.js bundle.js
fi

# Keep bundle.min.js in sync — index.html loads bundle.min.js
cp bundle.js bundle.min.js

echo "✅ Bundle: $(wc -c < bundle.src.js | tr -d ' ') → $(wc -c < bundle.js | tr -d ' ') bytes"
echo "✅ Gzipped: ~$(gzip -c bundle.js | wc -c | tr -d ' ') bytes"

echo "🃏 Syncing server reward banks..."
node functions/build-reward-banks.js
if [ $? -ne 0 ]; then
    echo "❌ Reward bank sync failed"
    exit 1
fi
