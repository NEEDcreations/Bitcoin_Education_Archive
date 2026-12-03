#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const chat = fs.readFileSync(path.join(root, 'global-chat.js'), 'utf8');

assert.ok(chat.includes('function _djNowPlayingSlotHtml()'));
assert.ok(chat.includes('min-height:180px'));
assert.ok(chat.includes('box-sizing:border-box'));

function slotBeforeMessages(needle) {
    const from = chat.indexOf(needle);
    assert.ok(from > 0, 'found ' + needle);
    const slot = chat.indexOf('_djNowPlayingSlotHtml()', from);
    const msgs = chat.indexOf('id="globalChatMessages"', from);
    assert.ok(slot > 0 && msgs > slot && (slot - from) < 800, 'DJ slot is reserved before #globalChatMessages near ' + needle);
}

slotBeforeMessages('function renderGlobalChat()');
slotBeforeMessages("body.innerHTML = tabHtml +\n        _djNowPlayingSlotHtml()");
assert.ok(chat.includes('bar.innerHTML = _djBarPlaceholderHtml()'));
assert.ok(!/function hideDJBar\(\) \{[\s\S]{0,200}bar\.remove\(\)/.test(chat));
console.log('test-chat-dj-slot: all passed');
