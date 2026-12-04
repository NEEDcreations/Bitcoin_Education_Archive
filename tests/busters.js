// Cache-buster pin. authenticator session prompt: SW btc-archive-v2802 (next free after v2801 on gh-pages and release/2026-12-09; main has no sw.js). ranking.js and bundle.min.js are 20261209_v2802.
// Cache-buster pin. fix/chess-flex-overhaul-1202: SW btc-archive-v2801 (above every open branch claim through v2761). quests.js, global-chat.js and bundle.min.js were 20261209_v2801.
// Cache-buster pin. staging/combo-1126b: SW btc-archive-v2744 (fresh, above every claim: v2719 email-link age wait, v2717 Favor banner, v2716 Speed onboarding fixes, v2715 onboarding-perf combo pin, v2714 ads-l1 combo pin, v2701 hold banner, v2702 onboarding toasts, v2703 privacy text, v2704 guardian + join date, v2705/v2706 ads privacy, v2710-v2713 earlier combo-1126b heads; v2713 also on fix/ads-l1-1126). ranking.js is 20261126_v2720; patches.js, ads.js and twa-mode.js are 20261126_v2714; waitlist.js (waitlist.html) is 20261126_v2712. global-chat.js and bundle.min.js stay 20261126_v2700 (the bundle was rebuilt for chat hub, so it cannot be 20261126_v2682f, and branch v2682b pins never win). citadel-spark.js, kill-switch.js, survey.js, quests.js, today-card.js stay 20261126_v2696; kill-switch never goes back to v2551.
// Cache-buster pin. Combined staging merge staging/combo-1126 shared re-pin is btc-archive-v2696 (ranking.js, citadel-spark.js, kill-switch.js, survey.js, ads.js, quests.js, waitlist.js, sw.js). Prior combo pins were temporary. includes #401 ads, #403 TCTV, #404 caps, #405 age confirm, #321 survey, and #402 Citadel Spark (SW temporarily v2695, bundle 20261126_v2682f). Shared re-pin is v2696+.
// Live gh-pages was v2446. quests.js stays v2443. bundle.min.js is v2447. global-chat.js is v2448.
// gh-pages shipped #139 at v2393, #136 at v2390, and #131 at v2386.
// timechain-tv.js is 20261125_v2691. scholar.js is 20261105_v2490.
// patches.js stays 20261026_v2385. bundle.min.js is 20261119_v2665.
// earn-xp-guide.js and guide.js stay 20261026_v2382. ranking.js is 20261031_v2446.
// modules.js and learning-quests.js stay 20261026_v2377.
// scholar.js matches window.SCHOLAR_SCRIPT.
// global-chat.js is 20261031_v2448. gifting.js is 20261030_v2439. quests.js is 20261030_v2443.
// satoshi-favor.js stays 20261026_v2368.
// onboarding.js is 20261109_v2542. today-card.js is 20261126_v2696.
// features.registry.js stays 20261024_v2368. achievement-share.js is 20261109_v2536. miniapp-share.js is 20261107_v2526.
// patches.js is 20261126_v2714. nacho-qa.js stays 20261024_v2350.
// gifting.js is 20261030_v2439.
// notifications.js stays 20261024_v2357.
// username-repick.js stays 20261024_v2352.
// beats.js and proof-of-play.js stay 20261031_v2447. pvp.js and pvp-lobby-alert.js are 20261118_v2605. ranking.js is 20261119_v2641. shareable-certs.js is 20261028_v2410. guide.js stays 20261026_v2382.
// tctv-watch.js is 20261209_v2801. today-card.js is 20261209_v2801. timechain-tv.js is 20261209_v2801.
// learning-quests.js and modules.js stay 20261026_v2377. scholar.js is 20261105_v2490.
// lightning.js stays 20261023_v2323.
// index.html and 404.html must stay identical. The precache keeps the
// classic Nacho deer and does not include nacho-fly.svg.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
function read(name) {
    return fs.readFileSync(path.join(root, name), 'utf8');
}

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + e.message); failed++; }
}


test('mobile main pad tracks --bq-mobile-bar-h so Experience clears the header', () => {
    const html = read('index.html');
    const html404 = read('404.html');
    assert.ok(html.includes('padding-top: var(--bq-mobile-bar-h, calc(110px + env(safe-area-inset-top, 0px)))'));
    assert.ok(html404.includes('padding-top: var(--bq-mobile-bar-h, calc(110px + env(safe-area-inset-top, 0px)))'));
    assert.ok(html.includes('padding-top: calc(10px + env(safe-area-inset-top, 0px))'));
    const reg = read('features.registry.js');
    assert.ok(reg.includes('function bqSyncMobileBarPad'));
    assert.ok(reg.includes("--bq-mobile-bar-h"));
    assert.ok(html.includes('features.registry.js?v=20261209_v2801'));
    assert.ok(html404.includes('features.registry.js?v=20261209_v2801'));
    assert.ok(!html.includes('features.registry.js?v=20261109_v2538'));
});

test('service worker cache is v2792', () => {
    const sw = read('sw.js');
    assert.ok(sw.includes("const CACHE_NAME = 'btc-archive-v2802'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2801'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2748'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2719'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2718'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2717'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2713'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2712'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2711'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2710'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2706'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2705'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2704'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2702'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2701'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2700'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2699'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2698'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2696'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2695'"))
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2690'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2687'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2686'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2694'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2693'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2684'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2683'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2682'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2666'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2665'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2663'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2656'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2641'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2635'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2627'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2621'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2605'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2604'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2603'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2602'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2601'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2590'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2589'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2588'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2582'"));
    assert.ok(!sw.includes('btc-archive-v2581'));
    assert.ok(!sw.includes('btc-archive-v2578'));
    assert.ok(!sw.includes('btc-archive-v2572'));
    assert.ok(!sw.includes('btc-archive-v2571'));
    assert.ok(!sw.includes('btc-archive-v2570'));
    assert.ok(!sw.includes('btc-archive-v2569'));
    assert.ok(!sw.includes('btc-archive-v2568'));
    assert.ok(!sw.includes('btc-archive-v2565'));
    assert.ok(!sw.includes('btc-archive-v2564'));
    assert.ok(!sw.includes('btc-archive-v2563'));
    assert.ok(!sw.includes('btc-archive-v2562'));
    assert.ok(!sw.includes('btc-archive-v2561'));
    assert.ok(!sw.includes('btc-archive-v2560'));
    assert.ok(!sw.includes('btc-archive-v2545'));
    assert.ok(!sw.includes('btc-archive-v2544'));
    assert.ok(!sw.includes('btc-archive-v2542'));
    assert.ok(!sw.includes('btc-archive-v2539'));
    assert.ok(!sw.includes('btc-archive-v2538'));
    assert.ok(!sw.includes('btc-archive-v2537'));
    assert.ok(!sw.includes('btc-archive-v2530'));
    assert.ok(!sw.includes('btc-archive-v2536'));
    assert.ok(!sw.includes('btc-archive-v2534'));
    assert.ok(!sw.includes('btc-archive-v2527'));
    assert.ok(!sw.includes('btc-archive-v2526'));
    assert.ok(!sw.includes('btc-archive-v2525'));
    assert.ok(!sw.includes('btc-archive-v2524'));
    assert.ok(!sw.includes('btc-archive-v2522'));
    assert.ok(!sw.includes('btc-archive-v2521'));
    assert.ok(!sw.includes('btc-archive-v2520'));
    assert.ok(!sw.includes('btc-archive-v2518'));
    assert.ok(!sw.includes('btc-archive-v2516'));
    assert.ok(!sw.includes('btc-archive-v2515'));
    assert.ok(!sw.includes('btc-archive-v2514'));
    assert.ok(!sw.includes('btc-archive-v2513'));
    assert.ok(!sw.includes('btc-archive-v2512'));
    assert.ok(!sw.includes('btc-archive-v2511'));
    assert.ok(!sw.includes('btc-archive-v2510'));
    assert.ok(!sw.includes('btc-archive-v2509'));
    assert.ok(!sw.includes('btc-archive-v2507'));
    assert.ok(!sw.includes('btc-archive-v2506'));
    assert.ok(!sw.includes('btc-archive-v2505'));
    assert.ok(!sw.includes('btc-archive-v2502'));
    assert.ok(!sw.includes('btc-archive-v2501'));
    assert.ok(!sw.includes('btc-archive-v2498'));
    assert.ok(!sw.includes('btc-archive-v2497'));
    assert.ok(!sw.includes('btc-archive-v2496'));
    assert.ok(!sw.includes('btc-archive-v2495'));
    assert.ok(!sw.includes('btc-archive-v2494'));
    assert.ok(!sw.includes('btc-archive-v2492'));
    assert.ok(!sw.includes('btc-archive-v2491'));
    assert.ok(!sw.includes('btc-archive-v2490'));
    assert.ok(!sw.includes('btc-archive-v2487'));
    assert.ok(!sw.includes('btc-archive-v2486'));
    assert.ok(!sw.includes('btc-archive-v2484'));
    assert.ok(!sw.includes('btc-archive-v2483'));
    assert.ok(!sw.includes('btc-archive-v2482'));
    assert.ok(!sw.includes('btc-archive-v2479'));
    assert.ok(!sw.includes('btc-archive-v2478'));
    assert.ok(!sw.includes('btc-archive-v2477'));
    assert.ok(!sw.includes('btc-archive-v2476'));
    assert.ok(!sw.includes('btc-archive-v2469'));
    assert.ok(!sw.includes('btc-archive-v2468'));
    assert.ok(!sw.includes('btc-archive-v2467'));
    assert.ok(!sw.includes('btc-archive-v2463'));
    assert.ok(!sw.includes('btc-archive-v2464'));
    assert.ok(!sw.includes('btc-archive-v2465'));
    assert.ok(!sw.includes('btc-archive-v2466'));
    assert.ok(!sw.includes('btc-archive-v2451'));
    assert.ok(!sw.includes('btc-archive-v2450'));
    assert.ok(!sw.includes('btc-archive-v2448'));
    assert.ok(!sw.includes('btc-archive-v2447'));
    assert.ok(!sw.includes('btc-archive-v2446'));
    assert.ok(!sw.includes('btc-archive-v2445'));
    assert.ok(!sw.includes('btc-archive-v2444'));
    assert.ok(!sw.includes('btc-archive-v2443'));
    assert.ok(!sw.includes('btc-archive-v2442'));
    assert.ok(!sw.includes('btc-archive-v2441'));
    assert.ok(!sw.includes('btc-archive-v2440'));
    assert.ok(!sw.includes('btc-archive-v2439'));
    assert.ok(!sw.includes('btc-archive-v2438'));
    assert.ok(!sw.includes('btc-archive-v2437'));
    assert.ok(!sw.includes('btc-archive-v2436'));
    assert.ok(!sw.includes('btc-archive-v2435'));
    assert.ok(!sw.includes('btc-archive-v2434'));
    assert.ok(!sw.includes('btc-archive-v2433'));
    assert.ok(!sw.includes('btc-archive-v2432'));
    assert.ok(!sw.includes('btc-archive-v2431'));
    assert.ok(!sw.includes('btc-archive-v2430'));
    assert.ok(!sw.includes('btc-archive-v2429'));
    assert.ok(!sw.includes('btc-archive-v2428'));
    assert.ok(!sw.includes('btc-archive-v2426'));
    assert.ok(!sw.includes('btc-archive-v2425'));
    assert.ok(!sw.includes('btc-archive-v2416'));
    assert.ok(!sw.includes('btc-archive-v2423'));
    assert.ok(!sw.includes('btc-archive-v2422'));
    assert.ok(!sw.includes('btc-archive-v2421'));
    assert.ok(!sw.includes('btc-archive-v2419'));
    assert.ok(!sw.includes('btc-archive-v2418'));
    assert.ok(!sw.includes('btc-archive-v2417'));
    assert.ok(!sw.includes('btc-archive-v2415'));
    assert.ok(!sw.includes('btc-archive-v2411'));
    assert.ok(!sw.includes('btc-archive-v2410'));
    assert.ok(!sw.includes('btc-archive-v2407'));
    assert.ok(!sw.includes('btc-archive-v2386'));
    assert.ok(!sw.includes('btc-archive-v2385'));
    assert.ok(!sw.includes('btc-archive-v2384'));
    assert.ok(!sw.includes('btc-archive-v2410'));
    assert.ok(!sw.includes('btc-archive-v2411'));
    assert.ok(!sw.includes('btc-archive-v2412'));
    assert.ok(!sw.includes('btc-archive-v2383'));
    assert.ok(!sw.includes('btc-archive-v2382'));
    assert.ok(!sw.includes('btc-archive-v2381'));
    assert.ok(!sw.includes('btc-archive-v2380'));
    assert.ok(!sw.includes('btc-archive-v2405'));
    assert.ok(!sw.includes('btc-archive-v2379'));
    assert.ok(!sw.includes('btc-archive-v2378'));
    assert.ok(!sw.includes('btc-archive-v2399'));
    assert.ok(!sw.includes('btc-archive-v2398'));
    assert.ok(!sw.includes('btc-archive-v2397'));
    assert.ok(!sw.includes('btc-archive-v2396'));
    assert.ok(!sw.includes('btc-archive-v2394'));
    assert.ok(!sw.includes('btc-archive-v2393'));
    assert.ok(!sw.includes('btc-archive-v2392'));
    assert.ok(!sw.includes('btc-archive-v2391'));
    assert.ok(!sw.includes('btc-archive-v2386'));
    assert.ok(!sw.includes('btc-archive-v2390'));
    assert.ok(!sw.includes('btc-archive-v2385'));
    assert.ok(!sw.includes('btc-archive-v2378'));
    assert.ok(!sw.includes('btc-archive-v2377'));
    assert.ok(!sw.includes('btc-archive-v2376'));
    assert.ok(!sw.includes('btc-archive-v2375'));
    assert.ok(!sw.includes('btc-archive-v2374'));
    assert.ok(!sw.includes('btc-archive-v2370'));
    assert.ok(!sw.includes('btc-archive-v2370'));
    assert.ok(!sw.includes('btc-archive-v2368'));
    assert.ok(!sw.includes('btc-archive-v2369'));
    assert.ok(!sw.includes('btc-archive-v2368'));
    assert.ok(!sw.includes('btc-archive-v2367'));
    assert.ok(!sw.includes('btc-archive-v2366'));
    assert.ok(!sw.includes('btc-archive-v2365'));
    assert.ok(!sw.includes('btc-archive-v2364'));
    assert.ok(!sw.includes('btc-archive-v2363'));
    assert.ok(!sw.includes('btc-archive-v2362'));
    assert.ok(!sw.includes('btc-archive-v2361'));
    assert.ok(!sw.includes('btc-archive-v2360'));
    assert.ok(!sw.includes('btc-archive-v2359'));
    assert.ok(!sw.includes('btc-archive-v2358'));
    assert.ok(!sw.includes('btc-archive-v2357'));
    assert.ok(!sw.includes('btc-archive-v2356'));
    assert.ok(!sw.includes('btc-archive-v2355'));
    assert.ok(!sw.includes('btc-archive-v2354'));
    assert.ok(!sw.includes('btc-archive-v2353'));
    assert.ok(!sw.includes('btc-archive-v2352'));
    assert.ok(!sw.includes('btc-archive-v2351'));
    assert.ok(sw.includes('./nacho-deer.svg'));
    assert.ok(!sw.includes('nacho-fly.svg'));
    ['v2452', 'v2451', 'v2450', 'v2448', 'v2447', 'v2446', 'v2445', 'v2438', 'v2437', 'v2436', 'v2435', 'v2434', 'v2433', 'v2432', 'v2431', 'v2430', 'v2429', 'v2428', 'v2427', 'v2426', 'v2425', 'v2424', 'v2423', 'v2422', 'v2421', 'v2419', 'v2418', 'v2417', 'v2416', 'v2415', 'v2411', 'v2410', 'v2407', 'v2384', 'v2412', 'v2383', 'v2420', 'v2406', 'v2405', 'v2395', 'v2404', 'v2403', 'v2402', 'v2401', 'v2400', 'v2399', 'v2398', 'v2397', 'v2396', 'v2394', 'v2393', 'v2392', 'v2391', 'v2385', 'v2386', 'v2390', 'v2382', 'v2381', 'v2380', 'v2379', 'v2378', 'v2377', 'v2376', 'v2375', 'v2374', 'v2373', 'v2372', 'v2371', 'v2370', 'v2369', 'v2368', 'v2367', 'v2366', 'v2365', 'v2364', 'v2363', 'v2362', 'v2361', 'v2360', 'v2359', 'v2358', 'v2357', 'v2356', 'v2355', 'v2354', 'v2353', 'v2352', 'v2351', 'v2350', 'v2349', 'v2348', 'v2347', 'v2346', 'v2345', 'v2344', 'v2343', 'v2342', 'v2341', 'v2340', 'v2339', 'v2338', 'v2337', 'v2336', 'v2335', 'v2334', 'v2333', 'v2332', 'v2331', 'v2330', 'v2329', 'v2328', 'v2327', 'v2326', 'v2325', 'v2324', 'v2323', 'v2322', 'v2321', 'v2320', 'v2318', 'v2315', 'v2313', 'v2312', 'v2311', 'v2302', 'v2301', 'v2300', 'v2299', 'v2298', 'v2297', 'v2296', 'v2295', 'v2293', 'v2286', 'v2279', 'v2272', 'v2271', 'v2270', 'v2269', 'v2268', 'v2267', 'v2266', 'v2265', 'v2264', 'v2263', 'v2262', 'v2261', 'v2260', 'v2259', 'v2258', 'v2257', 'v2256', 'v2255', 'v2254', 'v2253', 'v2252', 'v2251', 'v2250', 'v2249', 'v2248', 'v2247', 'v2246', 'v2245', 'v2240'].forEach(function(older) {
        assert.ok(!sw.includes('btc-archive-' + older), 'still mentions ' + older);
    });
});

test('index.html and 404.html match, and the changed script busters moved', () => {
    const html = read('index.html');
    assert.strictEqual(html, read('404.html'));
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261126_v2700/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261119_v2656/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261119_v2666/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261119_v2657/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261119_v2665/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261119_v2663/g) || []).length, 0);
    assert.strictEqual((html.match(/lightning-tips\.js\?v=20261119_v2644/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261119_v2635/g) || []).length, 0);
    assert.strictEqual((html.match(/lightning-tips\.js\?v=20261128_v2744/g) || []).length, 2);
    assert.strictEqual((html.match(/lightning-tips\.js\?v=20261119_v2642/g) || []).length, 0);
    assert.strictEqual((html.match(/lightning-tips\.js\?v=20261119_v2639/g) || []).length, 0);
    assert.strictEqual((html.match(/lightning-tips\.js\?v=20261104_v2472/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261109_v2542/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261109_v2538/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261106_v2514/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261105_v2505/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261031_v2452/g) || []).length, 0);
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261031_v2447/g) || []).length, 0);
    assert.ok(!html.includes('bundle.min.js?v=20261029_v2429'));
    assert.ok(!html.includes('bundle.min.js?v=20261028_v2418'));
    assert.ok(!html.includes('bundle.min.js?v=20261028_v2415'));
    assert.ok(!html.includes('bundle.min.js?v=20261028_v2411'));
    assert.ok(html.includes('bundle.min.js?v=20261209_v2802'));
    assert.ok(!html.includes('bundle.min.js?v=20261126_v2682e'));
    assert.ok(!html.includes('bundle.min.js?v=20261126_v2682d'));
    assert.ok(!html.includes('bundle.min.js?v=20261126_v2682c'));
    assert.ok(!html.includes('bundle.min.js?v=20261119_v2682b'));
    assert.ok(!html.includes('bundle.min.js?v=20261119_v2635'));
    assert.ok(!html.includes('bundle.min.js?v=20261118_v2602'));
    assert.ok(!html.includes('bundle.min.js?v=20261114_v2565'));
    assert.ok(!html.includes('bundle.min.js?v=20261106_v2512'));
    assert.ok(!html.includes('bundle.min.js?v=20261101_v2458'));
    assert.ok(!html.includes('bundle.min.js?v=20261030_v2443'));
    assert.ok(!html.includes('bundle.min.js?v=20261027_v2395'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2391'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2390'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2386'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2385'));
    assert.ok(!html.includes('bundle.min.js?v=20261027_v2425'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2410'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2385'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2382'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2401'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2379'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2377'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2373'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2370'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2369'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2365'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2368'));
    assert.ok(!html.includes('bundle.min.js?v=20261024_v2370'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2369'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2370'));
    assert.ok(!html.includes('bundle.min.js?v=20261024_v2361'));
    assert.ok(!html.includes('bundle.min.js?v=20261024_v2360'));
    assert.ok(!html.includes('bundle.min.js?v=20261024_v2359'));
    assert.ok(!html.includes('bundle.min.js?v=20261024_v2358'));
    assert.ok(!html.includes('bundle.min.js?v=20261024_v2350'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2349'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2348'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2347'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2346'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2345'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2344'));
    assert.strictEqual(html.includes('bundle.min.js?v=20261023_v2344'), false);
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2343'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2342'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2341'));
    assert.strictEqual(html.includes('bundle.min.js?v=20261023_v2341'), false);
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2340'));
    assert.strictEqual(html.includes('bundle.min.js?v=20261023_v2340'), false);
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2342'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2341'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2340'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2333'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2325'));
    assert.ok(!html.includes('bundle.min.js?v=20261023_v2324'));
    assert.ok(!html.includes('bundle.min.js?v=20261022_v2295'));
    assert.ok(!html.includes('bundle.min.js?v=20261022_v2293'));
    assert.ok(!html.includes('bundle.min.js?v=20261022_v2279'));
    assert.ok(!html.includes('bundle.min.js?v=20261022_v2271'));
    assert.ok(!html.includes('bundle.min.js?v=20261022_v2268'));
    assert.ok(!html.includes('bundle.min.js?v=20261022_v2266'));
    assert.ok(!html.includes('bundle.min.js?v=20261022_v2265'));
    assert.ok(html.includes('notifications.js?v=20261209_v2801'));
    assert.ok(!html.includes('notifications.js?v=20261104_v2482'));
    assert.ok(!html.includes('notifications.js?v=20261024_v2355'));
    assert.ok(!html.includes('notifications.js?v=20261024_v2354'));
    assert.ok(!html.includes('notifications.js?v=20261024_v2352'));
    assert.ok(!html.includes('notifications.js?v=20261022_v2322'));
    assert.ok(!html.includes('notifications.js?v=20261022_v2262'));
    assert.ok(html.includes('username-repick.js?v=20261104_v2476'));
    assert.ok(!html.includes('username-repick.js?v=20261024_v2351'));
    assert.ok(html.includes('earn-xp-guide.js?v=20261026_v2382'));
    assert.ok(html.includes('referral-tiers.js?v=20261209_v2801'));
    assert.ok(html.includes('ranking.js?v=20261209_v2802'));
    assert.ok(!html.includes('ranking.js?v=20261125_v2694'));
    assert.ok(!html.includes('ranking.js?v=20261119_v2683'));
    assert.ok(!html.includes('ranking.js?v=20261119_v2665'));
    assert.ok(!html.includes('ranking.js?v=20261119_v2635'));
    assert.ok(!html.includes('ranking.js?v=20261118_v2605'));
    assert.ok(!html.includes('bundle.min.js?v=20261119_v2627'));
    assert.ok(!html.includes('ranking.js?v=20261116_v2581'));
    assert.ok(!html.includes('ranking.js?v=20261114_v2565'));
    assert.ok(!html.includes('ranking.js?v=20261104_v2483'));
    assert.ok(html.includes('/tctv-drip.js?v=20261128_v2744'));
    assert.ok(!html.includes('tctv-drip.js?v=20261117_v2588'));
    assert.ok(!html.includes('tctv-drip.js?v=20261114_v2573'));
    assert.ok(!html.includes('tctv-drip.js?v=20261114_v2572'));
    assert.ok(!html.includes('tctv-drip.js?v=20261114_v2571'));
    assert.ok(!html.includes('tctv-drip.js?v=20261114_v2569'));
    assert.ok(!html.includes('tctv-drip.js?v=20261106_v2518'));
    assert.ok(!html.includes('tctv-drip.js?v=20261106_v2508'));
    assert.ok(!html.includes('src="tctv-drip.js'));
    assert.ok(!html.includes('tctv-drip.js?v=20261105_v2495'));
    assert.ok(!html.includes('ranking.js?v=20261104_v2476'));
    assert.ok(!html.includes('ranking.js?v=20261104_v2482'));
    assert.ok(!html.includes('ranking.js?v=20261031_v2453'));
    assert.ok(!html.includes('referral-tiers.js?v=20261031_v2451'));
    assert.ok(!html.includes('ranking.js?v=20261031_v2452'));
    assert.ok(!html.includes('ranking.js?v=20261031_v2445'));
    assert.ok(!html.includes('ranking.js?v=20261030_v2444'));
    assert.ok(!html.includes('ranking.js?v=20261030_v2443'));
    assert.ok(!html.includes('ranking.js?v=20261030_v2441'));
    assert.ok(!html.includes('ranking.js?v=20261030_v2433'));
    assert.ok(!html.includes('ranking.js?v=20261030_v2432'));
    assert.ok(!html.includes('ranking.js?v=20261029_v2432'));
    assert.ok(!html.includes('ranking.js?v=20261029_v2431'));
    assert.ok(!html.includes('ranking.js?v=20261028_v2425'));
    assert.ok(!html.includes('ranking.js?v=20261028_v2424'));
    assert.ok(!html.includes('ranking.js?v=20261029_v2421'));
    assert.ok(!html.includes('ranking.js?v=20261029_v2420'));
    assert.ok(!html.includes('ranking.js?v=20261028_v2416'));
    assert.ok(!html.includes('ranking.js?v=20261028_v2403'));
    assert.ok(html.indexOf('referral-tiers.js?v=20261209_v2801') < html.indexOf('ranking.js?v=20261209_v2802'));
    assert.ok(html.includes('auth-display.js?v=20261106_v2512'));
    assert.ok(!html.includes('auth-display.js?v=20261028_v2425'));
    assert.ok(!html.includes('auth-display.js?v=20261029_v2420'));
    assert.ok(!html.includes('auth-display.js?v=20261028_v2403'));
    assert.ok(html.includes('app-check-boot.js?v=20261029_v2426'));
    assert.ok(!html.includes('app-check-boot.js?v=20261028_v2425'));
    assert.ok(!html.includes('app-check-boot.js?v=20261029_v2421'));
    assert.ok(!html.includes('app-check-boot.js?v=20261029_v2420'));
    assert.ok(!html.includes('app-check-boot.js?v=20261028_v2403'));
    assert.ok(html.indexOf('firebase-app-check-compat.js') < html.indexOf('auth-boot.js?v=20261209_v2801'));
    assert.ok(html.indexOf('firebase-config.js?v=20261027_v2394') < html.indexOf('app-check-boot.js?v=20261029_v2426'));
    assert.ok(html.indexOf('app-check-boot.js?v=20261029_v2426') < html.indexOf('auth-boot.js?v=20261209_v2801'));
    assert.ok(html.includes('firebase-config.js?v=20261027_v2394'));
    assert.ok(html.includes('auth-boot.js?v=20261209_v2801'));
    assert.ok(html.includes('bundle-ready.js?v=20261027_v2394'));
    assert.ok(html.indexOf('firebase-config.js?v=20261027_v2394') < html.indexOf('auth-boot.js?v=20261209_v2801'));
    assert.ok(html.indexOf('bundle.min.js?v=20261209_v2802') < html.indexOf('bundle-ready.js?v=20261027_v2394'));
    assert.ok(html.includes('fetchpriority="high"'));
    assert.ok(!html.includes('ranking.js?v=20261026_v2382'));
    assert.ok(!html.includes('ranking.js?v=20261026_v2378'));
    assert.ok(!html.includes('ranking.js?v=20261026_v2400'));
    assert.ok(!html.includes('ranking.js?v=20261026_v2377'));
    assert.ok(!html.includes('ranking.js?v=20261026_v2373'));
    assert.ok(!html.includes('ranking.js?v=20261026_v2367'));
    assert.ok(!html.includes('ranking.js?v=20261024_v2361'));
    assert.ok(html.indexOf('earn-xp-guide.js?v=20261026_v2382') < html.indexOf('ranking.js?v=20261209_v2802'));
    assert.ok(html.indexOf('username-repick.js?v=20261104_v2476') < html.indexOf('ranking.js?v=20261209_v2802'));
    assert.ok(!html.includes('ranking.js?v=20261024_v2359'));
    assert.ok(!html.includes('ranking.js?v=20261024_v2358'));
    assert.ok(!html.includes('ranking.js?v=20261024_v2357'));
    assert.ok(!html.includes('ranking.js?v=20261024_v2356'));
    assert.ok(!html.includes('ranking.js?v=20261024_v2355'));
    assert.ok(!html.includes('ranking.js?v=20261024_v2354'));
    assert.ok(!html.includes('ranking.js?v=20261024_v2352'));
    assert.ok(!html.includes('ranking.js?v=20261024_repickc'));
    assert.ok(!html.includes('ranking.js?v=20261024_v2350'));
    assert.ok(!html.includes('ranking.js?v=20261024_repickb'));
    assert.ok(!html.includes('ranking.js?v=20261024_v2351'));
    assert.ok(!html.includes('ranking.js?v=20261023_v2349'));
    assert.ok(!html.includes('ranking.js?v=20261023_v2343'));
    assert.ok(!html.includes('ranking.js?v=20261023_v2342'));
    assert.ok(!html.includes('ranking.js?v=20261023_v2341'));
    assert.ok(!html.includes('ranking.js?v=20261023_v2339'));
    assert.ok(!html.includes('ranking.js?v=20261023_v2334'));
    assert.ok(!html.includes('ranking.js?v=20261023_v2333'));
    assert.ok(!html.includes('ranking.js?v=20261023_v2332'));
    assert.ok(!html.includes('ranking.js?v=20261023_v2330'));
    assert.ok(!html.includes('ranking.js?v=20261022_v2269'));
    assert.ok(!html.includes('ranking.js?v=20261023_v2324'));
    assert.ok(html.includes('scholar.js?v=20261105_v2490'));
    assert.ok(!html.includes('scholar.js?v=20261026_v2410'));
    assert.strictEqual((html.match(/shareable-certs\.js\?v=20261028_v2410/g) || []).length, 2);
    assert.ok(!html.includes('shareable-certs.js?v=20261026_v2391'));
    assert.ok(!html.includes('shareable-certs.js?v=20261026_v2386'));
    assert.ok(!html.includes('shareable-certs.js?v=20261026_v2410'));
    assert.ok(read('app.js').includes("shareable-certs.js?v=20261028_v2410"));
    assert.ok(read('app.js').includes('proof-of-play.js?v=20261119_v2682'));
    assert.ok(!read('app.js').includes('proof-of-play.js?v=20261031_v2447'));
    assert.ok(!read('app.js').includes('proof-of-play.js?v=20260609_pop'));
    assert.ok(!read('app.js').includes('proof-of-play.js?v=20261027_v2398'));
    assert.ok(read('pvp-lobby-alert.js').includes('pvp.js?v=20261118_v2605'));
    assert.ok(!read('pvp-lobby-alert.js').includes('pvp.js?v=20261118_v2604'));
    assert.ok(!read('pvp-lobby-alert.js').includes('pvp.js?v=20261118_v2602'));
    assert.ok(!read('pvp-lobby-alert.js').includes('pvp.js?v=20261118_v2601'));
    assert.ok(!read('pvp-lobby-alert.js').includes('pvp.js?v=20261118_v2589'));
    assert.ok(!html.includes('scholar.js?v=20261026_v2377'));
    assert.ok(!html.includes('scholar.js?v=20261026_v2379'));
    assert.ok(!html.includes('scholar.js?v=20261026_v2378'));
    assert.ok(!html.includes('scholar.js?v=20261024_v2370'));
    assert.ok(!html.includes('scholar.js?v=20261023_v2330'));
    const ux = read('mobile-ux.js');
    const scholarPin = ux.match(/window\.SCHOLAR_SCRIPT\s*=\s*'([^']+)'/);
    assert.ok(scholarPin, 'window.SCHOLAR_SCRIPT is set');
    assert.strictEqual(scholarPin[1], 'scholar.js?v=20261105_v2490');
    const scholarHits = html.match(/scholar\.js\?v=[^'"\s]+/g) || [];
    assert.ok(scholarHits.length >= 1);
    scholarHits.forEach(function (hit) {
        assert.strictEqual(hit, scholarPin[1]);
    });
    const quests = read('learning-quests.js');
    assert.ok(quests.includes('window.SCHOLAR_SCRIPT'));
    assert.ok(!quests.includes('scholar.js?v='));
    const skipDirs = { tests: 1, node_modules: 1, '.git': 1, images: 1, assets: 1, data: 1 };
    const found = [];
    function walk(dir) {
        fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
            if (skipDirs[entry.name]) return;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
                return;
            }
            if (!/\.(js|html)$/.test(entry.name)) return;
            const text = fs.readFileSync(full, 'utf8');
            const refs = text.match(/scholar\.js\?v=[^'"\s\\)]+/g) || [];
            refs.forEach(function (ref) { found.push(full.slice(root.length + 1) + ' ' + ref); });
        });
    }
    walk(root);
    assert.ok(found.length >= 2, 'expected scholar.js pins in the site sources');
    found.forEach(function (hit) {
        assert.ok(hit.endsWith(scholarPin[1]), hit);
    });
    assert.strictEqual((html.match(/modules\.js\?v=20261106_v2512/g) || []).length, 2);
    assert.strictEqual((html.match(/modules\.js\?v=20261026_v2377/g) || []).length, 0);
    assert.ok(!html.includes('modules.js?v=20261024_v2370'));
    assert.ok(!html.includes('modules.js?v=20261023_v2324'));
    assert.ok(!html.includes('ranking.js?v=20261022_lightfix'));
    assert.ok(html.includes('global-chat.js?v=20261209_v2801'));
    assert.ok(!html.includes('global-chat.js?v=20261106_v2509'));
    assert.ok(!html.includes('global-chat.js?v=20261104_v2482'));
    assert.ok(!html.includes('global-chat.js?v=20261104_v2475'));
    assert.ok(!html.includes('global-chat.js?v=20261031_v2452'));
    assert.ok(!html.includes('global-chat.js?v=20261030_v2443'));
    assert.ok(!html.includes('global-chat.js?v=20261030_v2438'));
    assert.ok(!html.includes('global-chat.js?v=20261030_v2436'));
    assert.ok(!html.includes('global-chat.js?v=20261030_v2435'));
    assert.ok(!html.includes('global-chat.js?v=20261029_v2432'));
    assert.ok(!html.includes('global-chat.js?v=20261029_v2431'));
    assert.ok(!html.includes('global-chat.js?v=20261028_v2431'));
    assert.strictEqual((html.match(/global-chat\.js\?v=20261209_v2801/g) || []).length, 5);
    assert.strictEqual((html.match(/global-chat\.js\?v=20261119_v2682/g) || []).length, 0);
    assert.strictEqual((html.match(/global-chat\.js\?v=20261119_v2665/g) || []).length, 0);
    assert.strictEqual((html.match(/global-chat\.js\?v=20261030_v2436/g) || []).length, 0);
    assert.strictEqual((html.match(/global-chat\.js\?v=20261030_v2435/g) || []).length, 0);
    assert.strictEqual((html.match(/global-chat\.js\?v=20261029_v2432/g) || []).length, 0);
    assert.strictEqual((html.match(/global-chat\.js\?v=20261028_v2425/g) || []).length, 0);
    assert.strictEqual((html.match(/global-chat\.js\?v=20261028_v2417/g) || []).length, 0);
    assert.strictEqual((html.match(/global-chat\.js\?v=20261027_v2393/g) || []).length, 0);
    assert.ok(!html.includes('global-chat.js?v=20261026_v2379'));
    assert.ok(!html.includes('global-chat.js?v=20261026_v2378'));
    assert.ok(!html.includes('global-chat.js?v=20261026_v2396'));
    assert.ok(!html.includes('global-chat.js?v=20261026_v2400'));
    assert.ok(!html.includes('global-chat.js?v=20261026_v2381'));
    assert.ok(!html.includes('global-chat.js?v=20261026_v2374'));
    assert.ok(!html.includes('global-chat.js?v=20261026_v2373'));
    assert.ok(!html.includes('global-chat.js?v=20261026_v2372'));
    assert.ok(!html.includes('global-chat.js?v=20261026_v2369'));
    assert.ok(!html.includes('global-chat.js?v=20261026_v2380'));
    assert.ok(!html.includes('global-chat.js?v=20261026_v2368'));
    assert.ok(!html.includes('global-chat.js?v=20261024_v2360'));
    assert.ok(!html.includes('global-chat.js?v=20261024_v2350'));
    assert.ok(!html.includes('global-chat.js?v=20261023_v2349'));
    assert.ok(!html.includes('global-chat.js?v=20261023_v2346'));
    assert.ok(!html.includes('global-chat.js?v=20261023_v2345'));
    assert.ok(!html.includes('global-chat.js?v=20261023_v2343'));
    assert.ok(!html.includes('global-chat.js?v=20261023_v2342'));
    assert.ok(!html.includes('global-chat.js?v=20261023_v2341'));
    assert.ok(!html.includes('global-chat.js?v=20261023_v2333'));
    assert.strictEqual(html.includes('global-chat.js?v=20261023_v2333'), false);
    assert.ok(!html.includes('global-chat.js?v=20261023_v2324'));
    assert.ok(!html.includes('global-chat.js?v=20261023_v2323'));
    assert.ok(!html.includes('global-chat.js?v=20261022_v2272'));
    assert.ok(!html.includes('global-chat.js?v=20261022_v2269'));
    assert.ok(!html.includes('global-chat.js?v=20261022_v2267'));
    assert.ok(!html.includes('global-chat.js?v=20261022_v2265'));
    assert.ok(!html.includes('global-chat.js?v=20261022_v2252'));
    assert.ok(html.includes('beats.js?v=20261128_v2744'));
    assert.ok(!html.includes('beats.js?v=20261119_v2644'));
    assert.ok(!html.includes('beats.js?v=20261119_v2642'));
    assert.ok(!html.includes('beats.js?v=20261109_v2542'));
    assert.ok(!html.includes('beats.js?v=20261105_v2492'));
    assert.ok(!html.includes('beats.js?v=20261026_v2391'));
    assert.ok(!html.includes('beats.js?v=20261026_v2390'));
    assert.ok(!html.includes('beats.js?v=20261023_v2349'));
    assert.ok(!html.includes('beats.js?v=20261022_v2322'));
    assert.ok(!html.includes('beats.js?v=20261013_2307'));
    assert.ok(html.includes('beats-censor.js?v=20261022_v2322'));
    assert.ok(html.includes('features.registry.js?v=20261209_v2801'));
    assert.ok(!html.includes('features.registry.js?v=20261105_v2494'));
    assert.ok(html.includes('favorites.js?v=20261105_v2501'));
    assert.ok(!html.includes('favorites.js?v=20261105_v2494'));
    assert.ok(html.includes('achievement-share.js?v=20261109_v2536'));
    assert.ok(html.includes('bip-breakthrough.js?v=20261105_v2499'));
    assert.ok(!html.includes('achievement-share.js?v=20261104_v2476'));
    assert.ok(html.includes('miniapp-share.js?v=20261128_v2744'));
    assert.ok(!html.includes('miniapp-share.js?v=20261031_v2447'));
    assert.ok(!html.includes('achievement-share.js?v=20261026_v2391'));
    assert.ok(!html.includes('achievement-share.js?v=20261026_v2390'));
    assert.ok(!html.includes('achievement-share.js?v=20261026_v2384'));
    assert.ok(html.includes('shareable-certs.js?v=20261028_v2410'));
    assert.ok(!html.includes('shareable-certs.js?v=20261026_v2390'));
    assert.ok(html.includes('pvp.js?v=20261118_v2605'));
    assert.ok(!html.includes('pvp.js?v=20261118_v2604'));
    assert.ok(!html.includes('pvp.js?v=20261118_v2602'));
    assert.ok(!html.includes('pvp.js?v=20261118_v2601'));
    assert.ok(!html.includes('pvp.js?v=20261118_v2589'));
    assert.ok(!html.includes('pvp.js?v=20261031_v2447'));
    assert.ok(!html.includes('pvp.js?v=20261026_v2391'));
    assert.ok(html.includes('proof-of-play.js?v=20261119_v2682'));
    assert.ok(!html.includes('proof-of-play.js?v=20261031_v2447'));
    assert.ok(!html.includes('proof-of-play.js?v=20260609_pop'));
    assert.ok(!html.includes('pvp.js?v=20261026_v2390'));
    assert.ok(html.includes('pvp-lobby-alert.js?v=20261118_v2605'));
    assert.ok(!html.includes('pvp-lobby-alert.js?v=20261118_v2604'));
    assert.ok(!html.includes('pvp-lobby-alert.js?v=20261118_v2602'));
    assert.ok(!html.includes('pvp-lobby-alert.js?v=20261118_v2589'));
    assert.ok(!html.includes('pvp-lobby-alert.js?v=20261106_v2519'));
    assert.ok(!html.includes('pvp-lobby-alert.js?v=20261104_v2482'));
    assert.ok(!html.includes('pvp-lobby-alert.js?v=20261026_v2391'));
    assert.ok(!html.includes('pvp-lobby-alert.js?v=20261026_v2390'));
    assert.ok(!html.includes('features.registry.js?v=20261024_v2361'));
    assert.ok(!html.includes('features.registry.js?v=20261024_v2359'));
    assert.ok(!html.includes('features.registry.js?v=20261024_v2358'));
    assert.ok(!html.includes('features.registry.js?v=20261024_v2357'));
    assert.ok(!html.includes('features.registry.js?v=20261024_v2355'));
    assert.ok(!html.includes('features.registry.js?v=20261024_v2350'));
    assert.ok(!html.includes('features.registry.js?v=20261023_v2344'));
    assert.ok(!html.includes('features.registry.js?v=20261023_v2343'));
    assert.ok(!html.includes('features.registry.js?v=20261023_v2342'));
    assert.ok(!html.includes('features.registry.js?v=20261023_v2341'));
    assert.ok(!html.includes('features.registry.js?v=20261023_v2339'));
    assert.ok(html.indexOf('beats-censor.js?v=20261022_v2322') < html.indexOf('beats.js?v=20261128_v2744'));
    assert.ok(!html.includes('features.registry.js?v=20261023_v2330'));
    assert.ok(html.includes('nacho-qa.js?v=20261128_v2744'));
    assert.ok(!html.includes('nacho-qa.js?v=20261104_v2482'));
    assert.ok(!html.includes('nacho-qa.js?v=20261027_v2395'));
    assert.ok(html.includes('sats-vs-bits.js?v=20261030_v2440'));
    assert.ok(!html.includes('sats-vs-bits.js?v=20260713_fullnum'));
    assert.ok(!html.includes('ranking.js?v=20261030_v2434'));
    assert.ok(!html.includes('nacho-qa.js?v=20261024_v2350'));
    assert.ok(!html.includes('nacho-qa.js?v=20261023_v2349'));
    assert.ok(!html.includes('nacho-qa.js?v=20261023_v2348'));
    assert.ok(!html.includes('nacho-qa.js?v=20261023_v2346'));
    assert.ok(!html.includes('nacho-qa.js?v=20261023_v2343'));
    assert.ok(!html.includes('nacho-qa.js?v=20261023_v2342'));
    assert.ok(!html.includes('nacho-qa.js?v=20261023_v2341'));
    assert.ok(!html.includes('nacho-qa.js?v=20261023_v2339'));
    assert.ok(!html.includes('nacho-qa.js?v=20261022_v2263'));
    assert.ok(!html.includes('features.registry.js?v=20261022_v2322'));
    assert.ok(!html.includes('features.registry.js?v=20261022_v2266'));
    assert.ok(!html.includes('features.registry.js?v=20261022_v2265'));
    assert.ok(html.includes('onboarding.js?v=20261209_v2801'));
    assert.ok(!html.includes('onboarding.js?v=20261119_v2681'));
    assert.ok(!html.includes('onboarding.js?v=20261109_v2542'));
    assert.ok(!html.includes('onboarding.js?v=20261106_v2512'));
    assert.ok(!html.includes('onboarding.js?v=20261105_v2487'));
    assert.ok(!html.includes('onboarding.js?v=20261104_v2485'));
    assert.ok(!html.includes('onboarding.js?v=20261026_v2373'));
    assert.ok(!html.includes('onboarding.js?v=20261024_v2358'));
    assert.ok(html.includes('gifting.js?v=20261128_v2746'));
    assert.ok(!html.includes('gifting.js?v=20261106_v2522'));
    assert.ok(!html.includes('gifting.js?v=20261106_v2512'));
    assert.ok(!html.includes('gifting.js?v=20261029_v2429'));
    assert.ok(!html.includes('gifting.js?v=20261026_v2400'));
    assert.ok(!html.includes('gifting.js?v=20261026_v2399'));
    assert.ok(!html.includes('gifting.js?v=20261024_v2365'));
    assert.ok(!html.includes('gifting.js?v=20261024_v2358'));
    assert.ok(!html.includes('gifting.js?v=20261024_v2358'));
    assert.ok(!html.includes('gifting.js?v=20261024_v2357'));
    assert.ok(!html.includes('gifting.js?v=20261024_v2355'));
    assert.ok(!html.includes('gifting.js?v=20261022_v2254'));
    assert.ok(!html.includes('notifications.js?v=20261022_v2254'));
    assert.ok(!html.includes('notifications.js?v=20261022_gifts'));
    assert.ok(!html.includes('notifications.js?v=20261022_rewards'));
    assert.ok(!html.includes('gifting.js?v=20261022_lightfix'));
    assert.ok(html.includes('id="patchNotesLink"'));
    const notesHome = html.slice(html.indexOf('id="patchNotesHome"'), html.indexOf('id="homeTopicCount"'));
    assert.ok(notesHome.includes('id="resetsTimelinesLink"'));
    assert.ok(notesHome.indexOf('id="patchNotesLink"') < notesHome.indexOf('id="resetsTimelinesLink"'));
    assert.ok(notesHome.includes('href="/resets.html"'));
    assert.ok(!notesHome.includes('misty-tundra-nn5uvj.pages.grok.bot'));
    assert.ok(notesHome.includes('id="resetRemindersBtn"'));
    assert.ok(notesHome.includes('Reminder resets'));
    assert.ok(notesHome.includes('Turn on notifications'));
    assert.ok(notesHome.includes('⏰ Resets, Timelines &amp; Odds'));
    assert.ok(!html.includes('Latest updates (v'), 'home link must not hardcode a version');
    assert.ok(html.includes('link.textContent = base + \' (\' + match[1] + \')\''));
    assert.ok(html.includes("/CACHE_NAME\\s*=\\s*'btc-archive-(v\\d+)'/"));
    assert.ok(html.includes("fetch('/sw.js'"));
    assert.ok(!html.includes("const CACHE_NAME = 'btc-archive-v2279'"));
    var swVersion = read('sw.js').match(/CACHE_NAME\s*=\s*'btc-archive-(v\d+)'/);
    assert.ok(html.includes('tctv-watch.js?v=20261209_v2801'));
    assert.ok(!html.includes('tctv-watch.js?v=20261203_v2791'));
    assert.ok(html.includes('tctv-originals.js?v=20261209_v2801'));
    assert.ok(html.includes('tctv-originals-player.js?v=20261128_v2744'));
    assert.ok(html.includes('tctv-chrome.js?v=20261128_v2744'));
    assert.ok(!html.includes('tctv-watch.js?v=20261102_v2464'));
    assert.ok(!html.includes('tctv-watch.js?v=20261031_v2448'));
    assert.ok(!html.includes('tctv-watch.js?v=20261023_v2340'));
    assert.ok(!html.includes('tctv-watch.js?v=20261028_v2414'));
    assert.ok(!html.includes('tctv-watch.js?v=20261023_v2338'));
    assert.ok(!html.includes('tctv-watch.js?v=20261022_v2301'));
    assert.ok(html.includes('today-card.js?v=20261209_v2801'));
    assert.ok(!html.includes('today-card.js?v=20261203_v2791'));
    assert.ok(!html.includes('today-card.js?v=20261109_v2538'));
    assert.ok(!html.includes('today-card.js?v=20261030_v2433'));
    assert.ok(!html.includes('today-card.js?v=20261030_v2432'));
    assert.ok(!html.includes('today-card.js?v=20261026_v2371'));
    assert.ok(!html.includes('today-card.js?v=20261026_v2375'));
    assert.ok(!html.includes('today-card.js?v=20261026_v2365'));
    assert.ok(!html.includes('today-card.js?v=20261024_v2368'));
    assert.ok(!html.includes('today-card.js?v=20261024_v2351'));
    assert.ok(!html.includes('bundle.min.js?v=20261026_v2371'));
    assert.ok(!html.includes('ranking.js?v=20261026_v2371'));
    assert.ok(!html.includes('onboarding.js?v=20261026_v2371'));
    assert.ok(!html.includes('today-card.js?v=20261023_v2349'));
    assert.ok(html.includes('aria-label="Sign in to see today\'s XP. Full rate to 500 XP, half rate to 900, quarter rate to 1,000 cap"'));
    assert.ok(!html.includes('today-card.js?v=20261023_v2330'));
    assert.ok(!html.includes('today-card.js?v=20261023_v2323'));
    assert.ok(html.includes('satoshi-favor.js?v=20261128_v2744'));
    assert.ok(!html.includes('satoshi-favor.js?v=20261116_v2582'));
    assert.ok(!html.includes('satoshi-favor.js?v=20261112_v2539'));
    assert.ok(!html.includes('satoshi-favor.js?v=20261106_v2525'));
    assert.ok(!html.includes('satoshi-favor.js?v=20261104_v2482'));
    assert.ok(!html.includes('satoshi-favor.js?v=20261024_v2352'));
    assert.ok(!html.includes('satoshi-favor.js?v=20261024_v2351'));
    assert.ok(!html.includes('satoshi-favor.js?v=20261023_v2323'));
    assert.ok(!html.includes('satoshi-favor.js?v=20261023_v2324'));
    assert.ok(html.includes('lightning.js?v=20261128_v2744'));
    assert.ok(!html.includes('lightning.js?v=20261022_faucet'));
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261209_v2801/g) || []).length, 4);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261120_v2686/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261118_v2590/g) || []).length, 0);
    assert.ok(!html.includes('quests.js?v=20261116_v2582'));
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261114_v2560/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261112_v2551/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261112_v2545/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261112_v2539/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261109_v2542/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261109_v2536/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261106_v2525/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261106_v2509/g) || []).length, 0);
    assert.ok(!html.includes('quests.js?v=20261104_v2477'));
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261030_v2436/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261030_v2435/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261028_v2415/g) || []).length, 0);
    assert.ok(!html.includes('quests.js?v=20261027_v2393'));
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261026_v2381/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261026_v2374/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261026_v2380/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261026_v2372/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261026_v2368/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261024_v2362/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261024_v2358/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261024_v2352/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261024_v2351/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261024_v2350/g) || []).length, 0);
    assert.ok(!html.includes('quests.js?v=20261023_v2343'));
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261023_v2342/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261023_v2341/g) || []).length, 0);
    assert.ok(!html.includes('quests.js?v=20261023_v2334'));
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261023_v2333/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261023_v2326/g) || []).length, 0);
    assert.strictEqual((html.match(/(^|[^a-z-])quests\.js\?v=20261023_v2324/g) || []).length, 0);
    assert.strictEqual((html.match(/learning-quests\.js\?v=20261026_v2377/g) || []).length, 3);
    assert.ok(!html.includes('learning-quests.js?v=20261026_v2380'));
    assert.ok(!html.includes('learning-quests.js?v=20261023_v2324'));
    assert.ok(!html.includes('quests.js?v=20261023_v2323'));
    assert.ok(!html.includes('nacho-qa.js?v=20261022_v2263'));
    assert.ok(html.includes('guide.js?v=20261128_v2744'));
    assert.ok(!html.includes('guide.js?v=20261023_v2349'));
    assert.ok(!html.includes('guide.js?v=20261023_v2339'));
    assert.ok(html.includes('patches.js?v=20261209_v2801'));
    assert.ok(!html.includes('patches.js?v=20261026_v2385'));
    assert.ok(!html.includes('patches.js?v=20261027_v2425'));
    assert.ok(!html.includes('patches.js?v=20261024_v2360'));
    assert.ok(!html.includes('patches.js?v=20261023_v2349'));
    assert.ok(!html.includes('patches.js?v=20261022_v2263'));
    assert.ok(!html.includes('guide.js?v=20261022_v2322'));
    assert.ok(html.includes('timechain-tv.js?v=20261209_v2801'));
    assert.ok(!html.includes('timechain-tv.js?v=20261128_v2745'));
    assert.ok(!html.includes('timechain-tv.js?v=20261105_v2502'));
    assert.ok(!html.includes('timechain-tv.js?v=20261031_v2447'));
    assert.ok(!html.includes('timechain-tv.js?v=20261026_v2383'));
    assert.ok(!html.includes('timechain-tv.js?v=20261026_v2420'));
    assert.ok(!html.includes('timechain-tv.js?v=20261024_v2353'));
    assert.ok(!html.includes('timechain-tv.js?v=20261022_v2266'));
    assert.ok(swVersion && swVersion[1] === 'v2802');
    assert.notStrictEqual(swVersion[1], 'v2801');
    assert.notStrictEqual(swVersion[1], 'v2748');
    assert.notStrictEqual(swVersion[1], 'v2746');
    assert.notStrictEqual(swVersion[1], 'v2719');
    assert.notStrictEqual(swVersion[1], 'v2718');
    assert.notStrictEqual(swVersion[1], 'v2717');
    assert.notStrictEqual(swVersion[1], 'v2716');
    assert.notStrictEqual(swVersion[1], 'v2715');
    assert.notStrictEqual(swVersion[1], 'v2714');
    assert.notStrictEqual(swVersion[1], 'v2699');
    assert.notStrictEqual(swVersion[1], 'v2698');
    assert.notStrictEqual(swVersion[1], 'v2696');
    assert.notStrictEqual(swVersion[1], 'v2695');
    assert.notStrictEqual(swVersion[1], 'v2694');
    assert.notStrictEqual(swVersion[1], 'v2690');
    assert.notStrictEqual(swVersion[1], 'v2687');
    assert.notStrictEqual(swVersion[1], 'v2682');
    assert.notStrictEqual(swVersion[1], 'v2656');
    assert.notStrictEqual(swVersion[1], 'v2666');
    assert.notStrictEqual(swVersion[1], 'v2657');
    assert.notStrictEqual(swVersion[1], 'v2665');
    assert.notStrictEqual(swVersion[1], 'v2663');
    assert.notStrictEqual(swVersion[1], 'v2641');
    assert.notStrictEqual(swVersion[1], 'v2635');
    assert.notStrictEqual(swVersion[1], 'v2627');
    assert.notStrictEqual(swVersion[1], 'v2605');
    assert.notStrictEqual(swVersion[1], 'v2604');
    assert.notStrictEqual(swVersion[1], 'v2589');
    assert.ok(html.includes('faction-race-prizes.js?v=20261105_v2505'));
});


test('same-origin script/link/img paths are root-absolute (trailing-slash safe)', () => {
    const html = read('index.html');
    assert.strictEqual(html, read('404.html'));
    const bad = [];
    const attrRe = /\b(?:src|href)=["']([^"']*)["']/gi;
    let m;
    while ((m = attrRe.exec(html))) {
        const url = m[1];
        if (!url) continue;
        if (
            url.startsWith('/') ||
            url.startsWith('https:') ||
            url.startsWith('http:') ||
            url.startsWith('data:') ||
            url.startsWith('mailto:') ||
            url.startsWith('javascript:') ||
            url.startsWith('#') ||
            url.startsWith('//')
        ) {
            continue;
        }
        bad.push(url);
    }
    assert.deepStrictEqual(bad, [], 'relative same-origin assets remain: ' + bad.join(', '));
    assert.ok(html.includes('src="/tctv-drip.js?'), 'tctv-drip stays root-absolute');
    assert.ok(html.includes('src="/bundle.min.js?'), 'bundle is root-absolute');
    assert.ok(html.includes('src="/popup-stack.js?'), 'popup-stack is root-absolute');
    assert.ok(html.includes('href="/manifest.json"'), 'manifest is root-absolute');
    assert.ok(html.includes('Strip trailing slash on deep links'), 'early trailing-slash redirect present');
    assert.ok(html.includes("path.charAt(path.length - 1) === '/'"), 'redirect detects trailing slash');
});

test('rebuilt bundle contains the marketplace save and delete payloads', () => {
    const bundle = read('bundle.min.js');
    const src = read('bundle.src.js');
    assert.ok(read('global-chat.js').includes('quests.js?v=20261209_v2801'));
    assert.ok(!read('global-chat.js').includes('quests.js?v=20261030_v2436'));
    assert.ok(!read('global-chat.js').includes('quests.js?v=20261030_v2435'));
    assert.ok(!read('global-chat.js').includes('quests.js?v=20261028_v2415'));
    assert.ok(!read('global-chat.js').includes('quests.js?v=20261026_v2381'));
    assert.ok(!read('global-chat.js').includes('quests.js?v=20261026_v2380'));
    assert.ok(!read('global-chat.js').includes('quests.js?v=20261026_v2372'));
    assert.ok(!read('global-chat.js').includes('quests.js?v=20261026_v2374'));
    assert.ok(!read('global-chat.js').includes('quests.js?v=20261026_v2368'));
    assert.ok(bundle.includes('refreshOpenBadgeTiers'), 'bundle.min.js was not rebuilt from badges.js');
    assert.ok(bundle.includes('applyBadgeAwardResult'), 'bundle.min.js missing applyBadgeAwardResult');
    assert.ok(bundle.includes('savedBy:firebase.firestore.FieldValue.arrayUnion'), 'bundle.min.js was not rebuilt from marketplace.js');
    assert.ok(bundle.includes('savedBy:firebase.firestore.FieldValue.arrayRemove'));
    assert.ok(bundle.includes('deletedBy:auth.currentUser.uid'));
    assert.ok(bundle.includes('data-mkt-action'));
    assert.ok(bundle.includes('data-mkt-root'));
    assert.ok(bundle.includes('_bqDeepLinkHandled'));
    assert.ok(!bundle.includes('nacho-fly'));
    assert.ok(!src.includes('marketListings: firebase.firestore.FieldValue.increment'));
    assert.strictEqual(read('bundle.js'), bundle);
});

test('homepage topics ring counts explored channels and says 145', () => {
    const ux = read('mobile-ux.js');
    const start = ux.indexOf('window.renderProgressRings = function()');
    const end = ux.indexOf('// ---- #13: Welcome Back Message from Nacho ----');
    const fn = ux.slice(start, end);
    assert.ok(start !== -1 && end > start);
    assert.ok(fn.includes("var visited = window.getExploredCount ? window.getExploredCount() : safeJSON('btc_visited_channels', []).length;"));
    assert.ok(fn.includes('if (visited > totalChannels) visited = totalChannels;'));
    assert.ok(!fn.includes('readChannels'));
    assert.ok(!fn.includes('channelsVisited'));
    const html = read('index.html');
    assert.ok(!html.includes('146 topics'));
    assert.strictEqual((html.match(/145 topics/g) || []).length, 0, 'homepage no longer publishes a topic count');
    const app = read('app.js');
    assert.ok(app.includes("window.HOME_SEO_TITLE = 'Bitcoin Quest: A Free Game to Learn Bitcoin'"));
    assert.ok(!app.includes('145 topics'));
    assert.ok(!app.includes('146 topics'));
    const src = read('bundle.src.js');
    assert.ok(src.includes("var visited = window.getExploredCount ? window.getExploredCount() : safeJSON('btc_visited_channels', []).length;"));
    const notes = read('patch-notes.html');
    assert.strictEqual((notes.match(/Latest:/g) || []).length, 0);
    assert.ok(notes.includes('Citadel Wire Comes Home'));
    assert.ok(notes.includes('November 6–14, 2026'));
    assert.ok(notes.includes("Nacho's Sorting Ceremony"));
    assert.ok(notes.includes('November 2–5, 2026'));
    assert.ok(notes.indexOf('November 6–14, 2026') < notes.indexOf('November 2–5, 2026'));
    assert.ok(notes.includes('Double XP, No Asterisk'));
    assert.ok(notes.includes('The Today Card Takes the Throne'));
    assert.ok(notes.includes('Lightning Friendship Levels'));
    assert.ok(notes.includes('The Fast-Forward Update'));
    assert.ok(notes.includes('Light the Candles'));
    assert.ok(notes.includes('Pleb Shop Moves In'));
    assert.ok(notes.includes('The First Peer Request'));
    assert.ok(notes.includes('A Thousand XP a Day'));
    assert.ok(notes.includes('Enter the Hash God'));
    assert.ok(notes.includes('Your Best Hash Lights Up'));
    assert.ok(notes.includes('Class Is in Session'));
    assert.ok(notes.includes('The Supercharged Window'));
    assert.ok(notes.includes('Pick a Title'));
    assert.ok(notes.indexOf('November 2–5, 2026') < notes.indexOf('June 28 – July 5, 2026'));
    assert.strictEqual((notes.match(/<h2 class="patch-title"/g) || []).length, 20);
    assert.ok(!notes.includes('Cloud Functions'));
    assert.ok(!notes.includes('Firestore'));
    assert.ok(!notes.includes('App Check'));
    assert.ok(!notes.includes('18 ring'));
});

test('learn menu has five roots and a quests subview', () => {
    const ux = read('mobile-ux.js');
    const html = read('index.html');
    const reg = read('features.registry.js');
    ['Brand new to Bitcoin', 'Quests', 'First Bitcoin purchase', 'Meetup builder', 'Spend Bitcoin'].forEach(function(label) {
        assert.ok(reg.includes("title: '" + label + "'"), label);
    });
    ["Learning Quests", "Nacho's Trails", 'Daily Quests', 'Bitcoin Scholar', 'Bitcoin Protocol Expert'].forEach(function(label) {
        assert.ok(reg.includes("title: '" + label + "'") || reg.includes('title: "' + label + '"'), label);
    });
    assert.ok(reg.includes('+2,100 XP, not limited by the daily cap'));
    assert.ok(ux.includes('window.openCertification'));
    assert.ok(ux.includes('window.renderDesktopLearnMenu'));
    assert.ok(ux.includes('window.renderMobileLearnMenu'));
    assert.ok(ux.includes('Browse all topics'));
    assert.ok(!ux.includes('Browse all 145 topics'));
    assert.ok(html.includes("toggleSidebarMenu('homeLearnMenu')"));
    assert.ok(!html.includes('onclick="go(\'learning-quests\')"'));
    assert.ok(!html.includes('id="nqQuestBtn"'));
});

test('leaderboard snapshot is read after auth and is not prefetched', () => {
    const ranking = read('ranking.js');
    assert.ok(ranking.includes('function _lbAuthReady(timeoutMs)'));
    assert.ok(ranking.includes('await _lbAuthReady(15000)'));
    assert.strictEqual(ranking.includes('function _prefetchLeaderboard'), false);
    assert.strictEqual(ranking.includes('window._prefetchLeaderboard'), false);
    const toggleAt = ranking.indexOf('async function toggleLeaderboard');
    const toggle = ranking.slice(toggleAt, ranking.indexOf('function _predLbInfoText', toggleAt));
    assert.ok(toggle.indexOf('await _lbAuthReady(15000)') < toggle.indexOf('_lbSnapFetch'));
    assert.ok(toggle.includes('_lbSnapRead'));
    assert.strictEqual(toggle.includes("orderBy('points'"), false);
    assert.strictEqual(toggle.includes("orderBy('weeklyXP'"), false);
    assert.strictEqual(toggle.includes("orderBy('monthlyXP'"), false);
});

test('terms publish Satoshi\'s Favor and cipher sats odds', () => {
    const terms = fs.readFileSync(path.join(__dirname, '..', 'terms.html'), 'utf8');
    assert.ok(terms.includes('id="odds"'));
    assert.ok(terms.includes('1 in 4,000 per hash'));
    assert.ok(terms.includes('<td>100,000 sats</td><td>1 in 10,000,000</td>'));
    assert.ok(terms.includes('<td>5 sats</td><td>1 in 5</td>'));
    assert.ok(terms.includes('Odds can change'));
});


test('PR #252 asset busters are v2512 (popup-stack bumped to v2519)', () => {
    const html = read('index.html');
    assert.ok(html.includes('popup-stack.js?v=20261128_v2744'));
    assert.ok(!html.includes('popup-stack.js?v=20261119_v2681'));
    assert.ok(!html.includes('popup-stack.js?v=20261106_v2515'));
    assert.ok(!html.includes('popup-stack.js?v=20261106_v2512'));
    assert.ok(html.includes('ranking.js?v=20261209_v2802'));
    assert.ok(!html.includes('ranking.js?v=20261125_v2694'));
    assert.ok(!html.includes('ranking.js?v=20261119_v2683'));
    assert.ok(!html.includes('ranking.js?v=20261119_v2635'));
    assert.ok(!html.includes('ranking.js?v=20261116_v2581'));
    assert.ok(html.includes('bundle.min.js?v=20261209_v2802'));
    assert.ok(!html.includes('bundle.min.js?v=20261119_v2635'));
    assert.ok(!html.includes('bundle.min.js?v=20261118_v2602'));
    assert.ok(!html.includes('bundle.min.js?v=20261106_v2512'));
    assert.ok(html.includes('features.registry.js?v=20261209_v2801'));
    assert.ok(html.includes('onboarding.js?v=20261209_v2801'));
    assert.ok(html.includes('quests.js?v=20261209_v2801'))
    assert.ok(!html.includes('quests.js?v=20261128_v2746'));
    assert.ok(!html.includes('quests.js?v=20261120_v2686'));
    assert.ok(html.includes('citadel-spark.js?v=20261128_v2744'));
    assert.ok(!html.includes('quests.js?v=20261118_v2590'));
    assert.ok(!html.includes('quests.js?v=20261114_v2560'));
    assert.ok(html.includes('notifications.js?v=20261209_v2801'));
    assert.ok(html.includes('gifting.js?v=20261128_v2746'));
    assert.ok(!html.includes('gifting.js?v=20261106_v2522'));
    assert.ok(!html.includes('gifting.js?v=20261106_v2512'));
    assert.ok(html.includes('modules.js?v=20261106_v2512'));
    assert.ok(html.includes('auth-display.js?v=20261106_v2512'));
    assert.ok(!html.includes('ranking.js?v=20261106_v2509'));
    assert.ok(!html.includes('quests.js?v=20261106_v2509'));
});


test('kill switch client and SW v2551 pins', () => {
    const html = read('index.html');
    const html404 = read('404.html');
    assert.ok(html.includes('kill-switch.js?v=20261128_v2744'));
    assert.ok(html404.includes('kill-switch.js?v=20261128_v2744'));
    assert.ok(html.indexOf('kill-switch.js?v=20261128_v2744') < html.indexOf('ranking.js?v=20261209_v2802'));
    const ranking = read('ranking.js');
    assert.ok(ranking.includes("/admin-panel.js?v=20261209_v2801"));
    assert.ok(!ranking.includes("/admin-panel.js?v=20261111_v2551"));
    assert.ok(!html.includes('ranking.js?v=20261114_v2569'));
    assert.ok(ranking.includes('adminSetKillSwitch: 1'));
});


test('patch notes banner refetches on a new SW version and is outside #homeHero', () => {
    const html = read('index.html');
    const html404 = read('404.html');
    assert.strictEqual(html, html404);
    assert.ok(html.includes("CACHE_KEY = 'bq_pn_latest'"));
    assert.ok(html.includes('function staleForSw(c)'));
    assert.ok(html.includes('c.sw !== sw'));
    assert.ok(html.includes('v.sw = currentSw()'));
    assert.ok(!html.includes("if (cached && cached.at && Date.now() - cached.at < CACHE_MS) return;"));
    const hero = html.indexOf('<div id="homeHero">');
    const topic = html.indexOf('id="homeTopicCount"');
    const banner = html.indexOf('id="patchNotesBanner"');
    const guest = html.indexOf('id="homeGuestActions"');
    assert.ok(hero !== -1 && topic !== -1 && banner !== -1 && guest !== -1);
    assert.ok(hero < topic && topic < banner && banner < guest);
});

test('patch notes page has a sticky Back to app button', () => {
    const notes = read('patch-notes.html');
    assert.ok(notes.includes('id="pnBackToApp"'));
    assert.ok(notes.includes('← Back to app'));
    assert.ok(notes.includes('min-height: 44px'));
    assert.ok(notes.includes('position: sticky'));
    assert.ok(notes.includes("new URL(ref).origin === location.origin"));
    assert.ok(notes.includes('history.back()'));
    assert.ok(notes.includes('Faster Loads + Timelines'));
    assert.ok(notes.includes('id="week-2026-11-20"'));
});
test('RLDA-40 ads.js is pinned at 20261126_v2714 and not protocol-relative', () => {
    const html = read('index.html');
    const html404 = read('404.html');
    assert.strictEqual(html, html404);
    assert.ok(html.includes('src="/ads.js?v=20261209_v2801"'));
    assert.ok(html.includes('id="bqAadsHome"'));
    assert.ok(!html.includes('src="ads.js'));
    const ads = read('ads.js');
    assert.ok(ads.includes("https://acceptable.a-ads.com/2463147/?size=Adaptive"));
    assert.ok(!ads.includes("src = '//"));
});

test('18+ age confirmation script is pinned and identical on 404', () => {
    const html = read('index.html');
    const html404 = read('404.html');
    assert.strictEqual(html, html404);
    assert.ok(html.includes('src="/age-confirm.js?v=20261128_v2746"'));
    assert.ok(html.includes('popup-stack.js?v=20261128_v2744'));
    assert.ok(fs.existsSync(path.join(root, 'age-confirm.js')));
});


test('sat-all-1128 pins (SW v2745; shipped feature files 20261128_v2744)', () => {
    const html = read('index.html');
    assert.strictEqual(html, read('404.html'));
    assert.ok(!read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2715'"));
    assert.ok(!read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2716'"));
    assert.ok(!read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2717'"));
    assert.ok(html.includes("'satoshi-favor.js?v=20261128_v2744'"));
    assert.ok(!html.includes('satoshi-favor.js?v=20261119_v2682b'));
    assert.ok(!html.includes('bundle.min.js?v=20261126_v2715'));
    assert.ok(!html.includes('onboarding.js?v=20261119_v2683'));
    assert.ok(!html.includes('popup-stack.js?v=20261125_v2691'));
    assert.ok(!html.includes('age-confirm.js?v=20261126_v2714'));
    assert.ok(html.includes('popup-stack.js?v=20261128_v2744'));
    assert.ok(html.includes('onboarding.js?v=20261209_v2801'));
    assert.ok(read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2802'"));
    assert.ok(!read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2748'"));
    assert.ok(!read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2746'"));
    assert.ok(!read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2719'"));
    assert.ok(!read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2718'"));
    assert.ok(!read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2714'"));
    assert.strictEqual((html.match(/bundle.min.js\?v=20261209_v2802/g) || []).length, 2);
    assert.ok(!html.includes('bundle.min.js?v=20261126_v2712'));
    assert.ok(html.includes("'hot-topics.js?v=20261128_v2744'"));
    assert.ok(!html.includes('hot-topics.js?v=20261114_citadelwire3'));
    assert.ok(!html.includes('hot-topics.js?v=20261126_v2712'));
    assert.ok(html.includes('<div id="hotTopicsSectionWrapper"></div>'));
    assert.ok(html.includes('kill-switch.js?v=20261128_v2744'));
    assert.ok(!html.includes('kill-switch.js?v=20261111_v2551'));
    assert.ok(html.includes('<script src="/twa-mode.js?v=20261128_v2744"></script>'));
    assert.ok(!html.includes('twa-mode.js?v=20261126_v2699'));
    assert.ok(html.indexOf('auth-display.js?v=20261106_v2512') < html.indexOf('twa-mode.js?v=20261128_v2744'));
    assert.ok(html.indexOf('twa-mode.js?v=20261128_v2744') < html.indexOf('firebase-app-compat.js'));
    assert.ok(html.includes('src="/age-confirm.js?v=20261128_v2746"'));
    assert.ok(!html.includes('age-confirm.js?v=20261126_v2719'));
    assert.ok(!html.includes('age-confirm.js?v=20261126_v2716'));
    assert.ok(!html.includes('age-confirm.js?v=20261125_v2694'));
    assert.ok(!html.includes('age-confirm.js?v=20261126_v2704'));
    assert.ok(!html.includes('age-confirm.js?v=20261126_v2700'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2710'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2711'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2712'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2713'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2714'));
    assert.ok(!html.includes('ads.js?v=20261128_v2744'));
    assert.ok(!html.includes('ads.js?v=20261126_v2713'));
    assert.ok(!html.includes('ads.js?v=20261126_v2706'));
    assert.ok(!html.includes('ads.js?v=20261126_v2696'));
    assert.ok(!html.includes('twa-mode.js?v=20261126_v2700'));
    assert.ok(html.includes('src="/ads.js?v=20261209_v2801"'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2704'));
    assert.ok(read('waitlist.html').includes('src="/waitlist.js?v=20261128_v2744"'));
    assert.ok(!read('waitlist.html').includes('waitlist.js?v=20261126_v2696'));
    assert.strictEqual((html.match(/bundle\.min\.js\?v=20261126_v2700/g) || []).length, 0);
    assert.ok(!html.includes('bundle.min.js?v=20261126_v2682f'));
    assert.ok(!html.includes('bundle.min.js?v=20261126_v2698'));
    assert.strictEqual((html.match(/global-chat\.js\?v=20261126_v2698/g) || []).length, 0);
    assert.ok(html.includes('ranking.js?v=20261209_v2802'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2719'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2718'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2696'));
    assert.ok(!html.includes('ranking.js?v=20261125_v2691'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2700'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2701'));
    assert.ok(!html.includes('ranking.js?v=20261126_v2702'));
    assert.ok(html.includes('patches.js?v=20261209_v2801'));
    assert.ok(!html.includes('patches.js?v=20261126_v2702'));
    assert.ok(!html.includes('bundle.min.js?v=20261119_v2682b'));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
