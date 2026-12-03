'use strict';

// The Firestore client asks for application-default credentials even when
// FIRESTORE_EMULATOR_HOST is set. Tests point that lookup at a local signer
// that never contacts Google. The emulator treats "Bearer owner" as admin.
const path = require('path');
const { GoogleAuth } = require(require.resolve('google-auth-library', {
    paths: [path.join(__dirname, '..', 'functions', 'node_modules', 'google-gax')],
}));

GoogleAuth.prototype.getClient = async function () {
    return {
        universeDomain: 'googleapis.com',
        getRequestHeaders: async function () {
            return { Authorization: 'Bearer owner' };
        },
        // firebase-admin 14's Auth and Firestore REST clients call fetch/request
        // on this object. The emulator still treats "Bearer owner" as admin.
        fetch: function (url, opts) {
            return globalThis.fetch(url, opts);
        },
        request: async function (opts) {
            const url = opts.url || opts.uri;
            const headers = Object.assign({ Authorization: 'Bearer owner' }, opts.headers || {});
            const res = await globalThis.fetch(url, {
                method: opts.method || 'GET',
                headers: headers,
                body: opts.data ? (typeof opts.data === 'string' ? opts.data : JSON.stringify(opts.data)) : opts.body,
            });
            const text = await res.text();
            let data = text;
            try { data = text ? JSON.parse(text) : {}; } catch (e) {}
            if (!res.ok) {
                const err = new Error('request failed ' + res.status);
                err.response = { status: res.status, data: data };
                throw err;
            }
            return { data: data, status: res.status };
        },
    };
};
