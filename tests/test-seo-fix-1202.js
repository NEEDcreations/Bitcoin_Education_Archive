#!/usr/bin/env node
// SEO fix (Dec 2, 2026): title and tags, JSON-LD, three landing pages, llms.txt,
// sitemap, and real 404s from the seo-router Worker. Every sats number on the new
// pages is checked against the server config and the published Terms (section 31).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const root = path.join(__dirname, '..');
function read(name) { return fs.readFileSync(path.join(root, name), 'utf8'); }
let passed = 0;
let failed = 0;
function test(name, fn) {
    try {
        const result = fn();
        if (result && typeof result.then === 'function') {
            return result.then(function () { console.log('✅ ' + name); passed++; }, function (e) {
                console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e));
                failed++;
            });
        }
        console.log('✅ ' + name);
        passed++;
    } catch (e) {
        console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e));
        failed++;
    }
    return Promise.resolve();
}

const TITLE = 'Bitcoin Quest: A Free Game to Learn Bitcoin';
const BAD = [/145\+? topics/i, /get paid/i, /no ads/i, /1,300\+/, /open[- ]source/i, /\bnot income\b/i, /earn real/i];
const html = read('index.html');
const head = html.slice(0, html.indexOf('</head>'));

function metaContent(src, attr, key) {
    const re = new RegExp('<meta ' + attr + '="' + key + '" content="([^"]*)"');
    const m = re.exec(src);
    return m ? m[1] : null;
}
function jsonLd(src) {
    const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(src);
    assert.ok(m, 'json-ld block');
    return JSON.parse(m[1]);
}
function textOf(src) {
    return src.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&ldquo;|&rdquo;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/\s+([,.;:)])/g, '$1').replace(/\(\s+/g, '(');
}

// ---- P1: homepage head ----
test('index.html and 404.html stay identical and carry the new title', () => {
    assert.strictEqual(html, read('404.html'));
    assert.ok(head.includes('<title>' + TITLE + '</title>'));
    assert.strictEqual((head.match(/<title>/g) || []).length, 1);
});

test('meta description, Open Graph and Twitter tags use the approved text', () => {
    const social = 'Bitcoin Quest is a free game-school in your browser, run by 603BTC LLC. Education stays free. Small Lightning sats are optional, for adults 18+ only, and capped.';
    assert.strictEqual(metaContent(head, 'name', 'description'), 'Free Bitcoin lessons, quizzes, and an AI tutor in your browser. Education stays free. Optional small Lightning sats are for adults 18+ only, with published caps.');
    assert.strictEqual(metaContent(head, 'property', 'og:title'), TITLE);
    assert.strictEqual(metaContent(head, 'name', 'twitter:title'), TITLE);
    assert.strictEqual(metaContent(head, 'property', 'og:description'), social);
    assert.strictEqual(metaContent(head, 'name', 'twitter:description'), social);
    assert.ok(head.includes('<link rel="canonical" href="https://bitcoineducation.quest/">'));
    assert.ok(!/earn real sats/i.test(metaContent(head, 'property', 'og:image:alt')));
    assert.ok(!/earn real sats/i.test(metaContent(head, 'name', 'twitter:image:alt')));
});

test('no banned claim survives in the head tags or the structured data', () => {
    BAD.forEach(function (re) { assert.ok(!re.test(head), String(re)); });
});

test('JSON-LD is WebSite, Organization and FAQPage with the right facts', () => {
    const ld = jsonLd(head);
    const types = ld['@graph'].map(function (n) { return n['@type']; });
    assert.deepStrictEqual(types, ['WebSite', 'Organization', 'FAQPage']);
    const site = ld['@graph'][0];
    assert.strictEqual(site.name, 'Bitcoin Quest');
    assert.deepStrictEqual(site.alternateName, ['Bitcoin Education Archive', 'bitcoineducation.quest']);
    assert.strictEqual(site.url, 'https://bitcoineducation.quest/');
    assert.strictEqual(site.potentialAction, undefined, 'no # SearchAction');
    assert.strictEqual(site.publisher['@id'], 'https://bitcoineducation.quest/#organization');
    const org = ld['@graph'][1];
    assert.strictEqual(org['@id'], 'https://bitcoineducation.quest/#organization');
    assert.strictEqual(org.name, '603BTC LLC');
    assert.strictEqual(org.url, 'https://603btc.com/');
    assert.ok(/^https:\/\/assets\.bitcoineducation\.quest\/images\/btc-grad-logo-sm\.jpg$/.test(org.logo), 'logo lives on the assets host');
    assert.ok(org.sameAs.includes('https://x.com/BTCedu_app'));
    assert.ok(org.sameAs.includes('https://github.com/NEEDcreations/Bitcoin_Education_Archive'));
    assert.ok(!JSON.stringify(ld).includes('"Course"'));
    assert.ok(!JSON.stringify(ld).includes('EducationalOrganization'));
    const faq = ld['@graph'][2].mainEntity;
    assert.deepStrictEqual(faq.map(function (q) { return q.name; }), ['What is Bitcoin Quest?', 'Is Bitcoin Quest free?', 'Can I earn Bitcoin by learning?', 'What is Nacho?']);
    const earn = faq[2].acceptedAnswer.text;
    ['18 or older', '10 XP = 1 sat', '100 to 200 sats', '200 sat daily max', '15,000 sat lifetime cap', '24-hour cooldown', 'flat 10 sat fee',
        'verified email', '7-day-old account', 'at least 10 topics read', 'saved Lightning Address', 'under 18'].forEach(function (s) {
        assert.ok(earn.includes(s), s);
    });
    assert.ok(faq[0].acceptedAnswer.text.includes('not Escape from Tarkov and not Questrade'));
});

test('homepage hero drops the topic count and the earn line, and the page states the 18+ rule', () => {
    assert.ok(!html.includes('Play, Learn, and Earn real bitcoin!'));
    assert.ok(html.includes('<p class="home-subtitle">Play and learn Bitcoin, free in your browser.</p>'));
    assert.ok(!/>145<\/span><span class="home-stat-label">Topics/.test(html));
    assert.ok(!html.includes('145 topics'));
    assert.ok(!html.includes('Quest Topics'));
    assert.ok(html.includes('Free to learn · Free forever'));
    assert.ok(!/Open source ·/.test(html));
    const hero = html.slice(html.indexOf('id="homeHero"'), html.indexOf('id="homeGuestActions"'));
    assert.ok(hero.includes('class="home-sats-note"'));
    assert.ok(/@media \(max-width: 360px\), \(max-height: 640px\)/.test(html));
    assert.ok(/#homeHero \.home-sats-note \{ display: none; \}/.test(html) || html.includes('#homeHero .home-sats-note { display: none; }'));
    const foot = html.slice(html.indexOf('<p class="home-footer"'));
    assert.ok(foot.includes('class="home-sats-note"') || foot.includes('adults 18+ only'));
    assert.ok(/Optional small Lightning sats are for adults 18\+ only\. Caps and rules are in the <a href="\/terms\.html"/.test(html));
});

test('runtime JS keeps the new title and description and drops stale topic counts', () => {
    const app = read('app.js');
    const src = read('bundle.src.js');
    const ux = read('mobile-ux.js');
    const nacho = read('nacho.js');
    const reg = read('features.registry.js');
    const patches = read('patches.js');
    assert.ok(app.includes("window.HOME_SEO_TITLE = 'Bitcoin Quest: A Free Game to Learn Bitcoin'"));
    assert.ok(app.includes("window.HOME_SEO_DESC = 'Free Bitcoin lessons, quizzes, and an AI tutor in your browser."));
    assert.ok(app.includes("_updateSEO('home')"));
    assert.ok(!app.includes('145 topics'));
    assert.ok(!app.includes('8800+ messages'));
    assert.ok(app.includes("document.title = window.HOME_SEO_TITLE"));
    assert.ok(app.includes("title + ' | '") && app.includes("'Bitcoin Quest'"));
    assert.ok(!/145 topics/i.test(src));
    assert.ok(!/Browse all 145/.test(ux));
    assert.ok(ux.includes("browse.textContent = 'Browse all topics'"));
    assert.ok(!/145\+ Bitcoin topics/.test(nacho));
    assert.ok(!/145 channels/.test(nacho));
    assert.ok(!/8,800/.test(nacho));
    assert.ok(!/145\+ education topics/.test(reg));
    assert.ok(!/1,300\+/.test(reg));
    assert.ok(patches.includes("clean + ' — Bitcoin Quest'"));
    assert.ok(!patches.includes('— Bitcoin Education Archive'));
});

test('homepage footer and Start Here area link the three landing pages', () => {
    ['/learn-bitcoin-game', '/earn-sats-playing-games', '/bitcoin-for-beginners-app'].forEach(function (p) {
        assert.ok(html.includes('<a href="' + p + '"'), p);
    });
    const footer = html.slice(html.indexOf('<p class="home-footer"'), html.indexOf('<p class="home-footer"') + 1200);
    assert.ok(footer.includes('href="/learn-bitcoin-game"') && footer.includes('href="/earn-sats-playing-games"') && footer.includes('href="/bitcoin-for-beginners-app"'));
    assert.ok(html.indexOf('class="bq-start-links"') > html.indexOf('id="introVideoSection"'));
});

// ---- Landing pages ----
const PAGES = {
    'learn-bitcoin-game': {
        title: 'Learn Bitcoin with a Free Game (Bitcoin Quest)',
        meta: 'Play Bitcoin Quest, a free game that teaches Bitcoin with quizzes, an AI tutor, and optional small Lightning sats for adults 18+.',
        h1: 'Learn Bitcoin with a free game'
    },
    'earn-sats-playing-games': {
        title: 'How to Earn Sats Playing a Bitcoin Learning Game',
        meta: 'Adults 18+ can earn small, capped Lightning sats on Bitcoin Quest by learning and playing. Rewards are a thank-you, not a paycheck. Official caps apply.',
        h1: 'How to earn sats playing a Bitcoin learning game'
    },
    'bitcoin-for-beginners-app': {
        title: 'A Free Bitcoin App for Beginners (Works in Your Browser)',
        meta: 'Bitcoin Quest is a free beginner app in your browser: lessons, quizzes, badges, and an AI tutor. Education stays free. Sats are for adults 18+ only.',
        h1: 'A free Bitcoin app for beginners'
    }
};
function decode(s) { return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;/g, "'"); }

Object.keys(PAGES).forEach(function (slug) {
    const spec = PAGES[slug];
    test('/' + slug + ' is static HTML with its own title, meta, H1 and canonical', () => {
        const src = read(slug + '.html');
        assert.strictEqual(decode((/<title>([^<]*)<\/title>/.exec(src) || [])[1]), spec.title);
        assert.strictEqual(decode(metaContent(src, 'name', 'description')), spec.meta);
        assert.strictEqual((src.match(/<h1>/g) || []).length, 1);
        assert.strictEqual(decode((/<h1>([^<]*)<\/h1>/.exec(src) || [])[1]), spec.h1);
        assert.ok(src.includes('<link rel="canonical" href="https://bitcoineducation.quest/' + slug + '">'));
        assert.ok(src.includes('<meta name="robots" content="index, follow'));
        assert.strictEqual(metaContent(src, 'property', 'og:url'), 'https://bitcoineducation.quest/' + slug);
        assert.strictEqual(decode(metaContent(src, 'property', 'og:title')), spec.title);
        assert.strictEqual(decode(metaContent(src, 'name', 'twitter:description')), spec.meta);
        JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(src)[1]);
    });
    test('/' + slug + ' links home, terms, patch notes, resets and 603btc.com, with no banned claims', () => {
        const src = read(slug + '.html');
        ['href="/"', 'href="/terms.html"', 'href="/patch-notes.html"', 'href="/resets.html"', 'href="https://603btc.com/"'].forEach(function (h) {
            assert.ok(src.includes(h), h);
        });
        const text = textOf(src);
        BAD.forEach(function (re) { assert.ok(!re.test(text) && !re.test(src.split('<style>')[0]), slug + ' ' + re); });
        assert.ok(!/(?<!at least )\b\d[\d,]*\+?\s+(?:Bitcoin\s+)?topics\b/i.test(text), 'no topic count');
        assert.ok(!/premium|citadel|ember/i.test(text), 'no unreleased feature');
        assert.ok(/not Escape from Tarkov and not Questrade/.test(text));
        assert.ok(!/<script(?![^>]*application\/ld\+json)[^>]*>/.test(src), 'no scripts, pure static');
    });
});

test('/learn-bitcoin-game says in its first screen that this is Bitcoin Quest, not Tarkov or Questrade', () => {
    const src = read('learn-bitcoin-game.html');
    const first = src.slice(src.indexOf('<header>'), src.indexOf('</header>'));
    assert.ok(first.includes('Bitcoin Quest') && first.includes('bitcoineducation.quest'));
    assert.ok(first.includes('not Escape from Tarkov and not Questrade'));
});

test('/bitcoin-for-beginners-app leads with learning, not earning', () => {
    const src = read('bitcoin-for-beginners-app.html');
    const header = textOf(src.slice(src.indexOf('<header>'), src.indexOf('</header>')));
    assert.ok(!/\bsats\b|\bearn/i.test(header));
    const main = src.slice(src.indexOf('<main'));
    assert.ok(main.indexOf('Start with the basics') !== -1 && main.indexOf('Start with the basics') < main.indexOf('Sats are for adults'));
});

// ---- Sats numbers: page vs server config vs Terms ----
test('the earn page numbers match the server faucet config and Terms section 31', () => {
    const fn = read('functions/index.js');
    const guard = read('functions/src/faucetGuard.js');
    const fee = read('functions/src/lnFee.js');
    const cfg = {
        pointsPerSat: +/POINTS_PER_SAT:\s*(\d+)/.exec(fn)[1],
        min: +/MIN_WITHDRAWAL_SATS:\s*(\d+)/.exec(fn)[1],
        lifetime: +/MAX_LIFETIME_PER_USER_SATS:\s*(\d+)/.exec(fn)[1],
        cooldown: +/COOLDOWN_HOURS:\s*(\d+)/.exec(fn)[1],
        age: +/MIN_ACCOUNT_AGE_DAYS:\s*(\d+)/.exec(fn)[1],
        channels: +/MIN_CHANNELS_READ:\s*(\d+)/.exec(fn)[1],
        perClaim: +/const MAX_PER_CLAIM_SATS = (\d+)/.exec(guard)[1],
        daily: +/const MAX_DAILY_PER_USER_SATS = (\d+)/.exec(guard)[1],
        fee: +/const LN_FEE_SATS = (\d+)/.exec(fee)[1],
        monthly: +/const MONTHLY_TOTAL = ([\d_]+)/.exec(read('functions/src/favorDifficulty.js'))[1].replace(/_/g, '')
    };
    assert.deepStrictEqual(cfg, { pointsPerSat: 10, min: 100, lifetime: 15000, cooldown: 24, age: 7, channels: 10, perClaim: 200, daily: 200, fee: 10, monthly: 100000 });
    const terms = textOf(read('terms.html'));
    assert.ok(/minimum 100 sats per claim, maximum 200 sats per day, lifetime cap of 15,000 sats per user, and a 24-hour cooldown/.test(terms));
    assert.ok(/10 XP = 1 sat/.test(terms) && /flat Lightning fee \(currently 10 sats\)/.test(terms));
    assert.ok(/account age ≥7 days, ≥10 topics read/.test(terms));
    const page = textOf(read('earn-sats-playing-games.html'));
    ['10 XP = 1 sat', '100 sats', '200 sats', '15,000 sats', '24 hours', 'Flat 10 sats', '100 sat claim sends 90 sats', '7 days old', 'at least 10 topics', '100,000 sats per month', '18 or older'].forEach(function (s) {
        assert.ok(page.includes(s), s);
    });
    assert.ok(read('llms.txt').includes('10 XP = 1 sat; 100-200 sats per claim; 200 sats daily max; 15,000 sat lifetime cap; 24-hour cooldown; 10 sat fee'));
});

// ---- P2: llms.txt ----
test('llms.txt has the operator, the Tarkov and Questrade line, the caps and the key pages', () => {
    const t = read('llms.txt');
    assert.ok(t.startsWith('# Bitcoin Quest\n# https://bitcoineducation.quest/\n'));
    assert.ok(t.includes('Operator: 603BTC LLC (https://603btc.com/).'));
    assert.ok(t.includes('It is not Escape from Tarkov and not Questrade.'));
    assert.ok(t.includes('Optional Lightning sats are for adults 18+ only.'));
    assert.ok(t.includes('Do not invent a topic count.'));
    BAD.forEach(function (re) { assert.ok(!re.test(t), String(re)); });
    ['/', '/learn-bitcoin-game', '/earn-sats-playing-games', '/bitcoin-for-beginners-app', '/terms.html', '/privacy.html', '/patch-notes.html', '/resets.html'].forEach(function (p) {
        assert.ok(t.includes('- https://bitcoineducation.quest' + p + '\n') || t.trimEnd().endsWith('- https://bitcoineducation.quest' + p), p);
    });
    assert.ok(!/premium|citadel|ember/i.test(t));
});

// ---- P3: sitemap ----
test('sitemap lists the three landing pages and patch notes, resets and privacy with lastmod', () => {
    const xml = read('sitemap.xml');
    const urls = xml.match(/<url>[\s\S]*?<\/url>/g);
    assert.strictEqual(urls.length, 163);
    ['/learn-bitcoin-game', '/earn-sats-playing-games', '/bitcoin-for-beginners-app', '/patch-notes.html', '/resets.html', '/privacy.html'].forEach(function (p) {
        const entry = urls.find(function (u) { return u.includes('<loc>https://bitcoineducation.quest' + p + '</loc>'); });
        assert.ok(entry, p);
        assert.ok(/<lastmod>2026-\d\d-\d\d<\/lastmod>/.test(entry), p);
        const file = p.endsWith('.html') ? p.slice(1) : p.slice(1) + '.html';
        assert.ok(fs.existsSync(path.join(root, file)), file);
    });
    assert.ok(/<loc>https:\/\/bitcoineducation\.quest\/<\/loc><lastmod>2026-12-02<\/lastmod>/.test(xml));
    const locs = urls.map(function (u) { return /<loc>([^<]*)<\/loc>/.exec(u)[1]; });
    assert.strictEqual(new Set(locs).size, locs.length, 'no duplicate urls');
});

test('robots.txt still allows crawling and points at the sitemap', () => {
    const r = read('robots.txt');
    assert.ok(/User-agent: \*\s+Allow: \//.test(r));
    assert.ok(r.includes('Sitemap: https://bitcoineducation.quest/sitemap.xml'));
});

// ---- Pins ----
test('SW is v2801 (stack) and ranking.js carries the matching buster in both shells', () => {
    assert.ok(read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2801'"));
    assert.ok(html.includes('src="/ranking.js?v=20261209_v2801"'));
    assert.ok(read('patch-notes.html').includes('data-sw-cache="v2801"'));
    assert.ok(read('patch-notes.html').includes('id="pnAppVersionNum">v2801<'));
});

// ---- Worker: real 404s ----
class FakeRewriter {
    on() { return this; }
    transform(response) { return response; }
}
const SHELL = '<!DOCTYPE html><html><head><title>Bitcoin Quest</title></head><body>FULL_APP_SHELL</body></html>';
const ORIGIN = {
    '/': [200, 'text/html; charset=utf-8', SHELL],
    '/terms': [200, 'text/html; charset=utf-8', '<title>Terms</title>'],
    '/learn-bitcoin-game': [200, 'text/html; charset=utf-8', '<h1>Learn Bitcoin with a free game</h1>'],
    '/llms.txt': [200, 'text/plain; charset=utf-8', '# Bitcoin Quest\n'],
    '/robots.txt': [200, 'text/plain; charset=utf-8', 'User-agent: *\n'],
    '/sitemap.xml': [200, 'application/xml', '<urlset/>'],
    '/data/E_mining.json': [200, 'application/json', '{}'],
    '/premium': [200, 'text/html; charset=utf-8', '<title>Premium</title>'],
    '/.well-known/assetlinks.json': [200, 'application/json', '[]']
};
let workerFetch = null;
let originCalls = [];
function installFakes() {
    globalThis.HTMLRewriter = FakeRewriter;
    originCalls = [];
    globalThis.fetch = function (input) {
        const req = typeof input === 'string' ? { url: input } : input;
        const u = new URL(req.url);
        originCalls.push(u.pathname + u.search);
        const hit = ORIGIN[u.pathname];
        if (hit) return Promise.resolve(new Response(hit[2], { status: hit[0], headers: { 'content-type': hit[1] } }));
        return Promise.resolve(new Response(SHELL, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } }));
    };
}
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
function hit(method, url, ua) {
    return workerFetch(new Request(url, { method: method, headers: { 'user-agent': ua || BROWSER } }));
}

installFakes();
import(pathToFileURL(path.join(root, 'workers', 'seo-router', 'worker.js')).href).then(function (mod) {
    workerFetch = mod.default.fetch;
}).then(function () {
    return test('unknown paths get a short noindex 404, not the app shell', async () => {
        for (const p of ['/about', '/ai.txt', '/learn-bitcoin-games', '/premium-plans', '/app', '/some/deep/path']) {
            installFakes();
            for (const ua of [BROWSER, GOOGLEBOT]) {
                const res = await hit('GET', 'https://bitcoineducation.quest' + p, ua);
                const body = await res.text();
                assert.strictEqual(res.status, 404, p);
                assert.ok(body.length < 2000, p + ' short body');
                assert.ok(!body.includes('FULL_APP_SHELL'), p);
                assert.ok(!body.includes('<title>Bitcoin Quest</title>'), p);
                assert.ok(body.includes('<title>Page not found | Bitcoin Quest</title>') || body.startsWith('404 Not Found'), p);
                assert.ok(/noindex/.test(res.headers.get('x-robots-tag') || ''), p);
                assert.ok((res.headers.get('content-security-policy') || '').includes("default-src 'self'"), p);
            }
        }
        installFakes();
        const html404 = await (await hit('GET', 'https://bitcoineducation.quest/about')).text();
        assert.ok(html404.includes('<meta name="robots" content="noindex, follow">'));
        assert.ok(html404.includes('<h1>Page not found</h1>'));
        assert.ok(html404.includes('href="/"'));
    })
    .then(function () { return test('missing files get a plain-text 404, and HEAD has no body', async () => {
        installFakes();
        const res = await hit('GET', 'https://bitcoineducation.quest/ai.txt');
        assert.strictEqual(res.status, 404);
        assert.ok((res.headers.get('content-type') || '').startsWith('text/plain'));
        assert.strictEqual(await res.text(), '404 Not Found\n');
        const head404 = await hit('HEAD', 'https://bitcoineducation.quest/about');
        assert.strictEqual(head404.status, 404);
        assert.strictEqual(await head404.text(), '');
        const missingJs = await hit('GET', 'https://bitcoineducation.quest/old-bundle.js?v=1');
        assert.strictEqual(missingJs.status, 404);
        assert.ok(!(await missingJs.text()).includes('FULL_APP_SHELL'));
    }); })
    .then(function () { return test('real pages, files, the home page and ref links still come from the origin', async () => {
        installFakes();
        for (const p of ['/', '/?ref=ABCDEF123', '/?a=whatever&card=forum', '/index.html']) {
            const res = await hit('GET', 'https://bitcoineducation.quest' + p);
            assert.strictEqual(res.status, 200, p);
            assert.ok((await res.text()).includes('FULL_APP_SHELL'), p);
        }
        const llms = await hit('GET', 'https://bitcoineducation.quest/llms.txt');
        assert.strictEqual(llms.status, 200);
        assert.ok((llms.headers.get('content-type') || '').startsWith('text/plain'));
        assert.strictEqual(await llms.text(), '# Bitcoin Quest\n');
        const landing = await hit('GET', 'https://bitcoineducation.quest/learn-bitcoin-game');
        assert.strictEqual(landing.status, 200);
        assert.ok((await landing.text()).includes('<h1>Learn Bitcoin with a free game</h1>'));
        const terms = await hit('GET', 'https://bitcoineducation.quest/terms.html');
        assert.strictEqual(terms.status, 200);
        for (const p of ['/robots.txt', '/sitemap.xml', '/data/E_mining.json']) {
            const r = await hit('GET', 'https://bitcoineducation.quest' + p);
            assert.strictEqual(r.status, 200, p);
        }
        const asset = await hit('GET', 'https://bitcoineducation.quest/.well-known/assetlinks.json');
        assert.strictEqual(asset.status, 200);
    }); })
    .then(function () { return test('app routes still redirect or render: aliases, /app, /channels, deep links', async () => {
        installFakes();
        const alias = await hit('GET', 'https://bitcoineducation.quest/forum?ref=abc12345');
        assert.strictEqual(alias.status, 302);
        assert.strictEqual(alias.headers.get('location'), 'https://bitcoineducation.quest/?ref=abc12345#forum');
        const app = await hit('GET', 'https://bitcoineducation.quest/app/nacho');
        assert.strictEqual(app.status, 302);
        const chan = await hit('GET', 'https://bitcoineducation.quest/channels/mining');
        assert.strictEqual(chan.status, 302);
        const botApp = await hit('GET', 'https://bitcoineducation.quest/app/nacho', GOOGLEBOT);
        assert.strictEqual(botApp.status, 200);
        const premium = await hit('GET', 'https://bitcoineducation.quest/premium');
        assert.strictEqual(premium.status, 200);
        const http = await hit('GET', 'http://bitcoineducation.quest/about');
        assert.strictEqual(http.status, 301);
    }); })
    .then(function () { return test('/meetup-builder keeps the app shell (the app reads it from location.pathname)', async () => {
        installFakes();
        const res = await hit('GET', 'https://bitcoineducation.quest/meetup-builder?ref=abc12345');
        assert.strictEqual(res.status, 404, 'unchanged origin status');
        assert.ok((await res.text()).includes('FULL_APP_SHELL'));
        assert.ok(read('app.js').includes("path === '/meetup-builder'"), 'app still routes this path');
    }); })
    .then(function () { return test('a trailing slash on an unknown path redirects once to the clean path, query kept', async () => {
        installFakes();
        const res = await hit('GET', 'https://bitcoineducation.quest/timechain-tv/?ref=abc12345');
        assert.strictEqual(res.status, 301);
        assert.strictEqual(res.headers.get('location'), 'https://bitcoineducation.quest/timechain-tv?ref=abc12345');
        const slashShell = await hit('GET', 'https://bitcoineducation.quest/meetup-builder/');
        assert.strictEqual(slashShell.status, 301);
        assert.strictEqual(slashShell.headers.get('location'), 'https://bitcoineducation.quest/meetup-builder');
        const clean = await hit('GET', 'https://bitcoineducation.quest/nothing-here/');
        assert.strictEqual(clean.status, 301);
        assert.strictEqual(clean.headers.get('location'), 'https://bitcoineducation.quest/nothing-here');
        const then = await hit('GET', clean.headers.get('location'));
        assert.strictEqual(then.status, 404);
    }); })
    .then(function () { return test('only GET and HEAD are rewritten; POST to an unknown path is passed through untouched', async () => {
        installFakes();
        const res = await workerFetch(new Request('https://bitcoineducation.quest/about', { method: 'POST', headers: { 'user-agent': BROWSER }, body: 'x' }));
        assert.strictEqual(res.status, 404);
        assert.ok((await res.text()).includes('FULL_APP_SHELL'));
    }); })
    .then(function () { return test('worker CSP still carries the live v49 AdSense hosts', async () => {
        installFakes();
        const res = await hit('GET', 'https://bitcoineducation.quest/about');
        const csp = res.headers.get('content-security-policy');
        ['https://www.googleadservices.com', 'https://securepubads.g.doubleclick.net', 'https://ep1.adtrafficquality.google', 'https://ep2.adtrafficquality.google', 'https://*.safeframe.googlesyndication.com'].forEach(function (h) {
            assert.ok(csp.includes(h), h);
        });
        assert.ok(!read('workers/seo-router/worker.js').includes('PREMIUM_PAGE_PUBLIC'), 'no unreleased Premium route in this Worker');
    }); });
}).then(function () {
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    if (failed) process.exit(1);
}).catch(function (e) {
    console.log('❌ ' + (e && e.stack ? e.stack : e));
    process.exit(1);
});
