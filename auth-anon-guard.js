// Prevent a late boot signInAnonymously() from replacing a real sign-in.
// Firebase compat 9.23.0 has no beforeAuthStateChanged, so this tracks a
// "real sign-in started" flag, skips or ignores guest sign-in, and restores
// the real session if the guest result already landed.
(function (root) {
    if (!root) return;

    // The pending real sign-in (including an email password or a token) lives
    // only in this closure. It is never put on window, and it is cleared right
    // after it is used or when the real sign-in fails.
    var _pendingRealAuth = null;

    function shouldBlockAnonymousAuth(currentUser, incomingUser) {
        return !!(currentUser && currentUser.isAnonymous === false && incomingUser && incomingUser.isAnonymous);
    }

    function markRealSignInStarted(pending) {
        root._bqRealSignInStarted = true;
        if (pending) _pendingRealAuth = pending;
    }

    function realSignInStartedNow(authObj) {
        var a = authObj || root.auth;
        if (root._bqRealSignInStarted) return true;
        if (a && a.currentUser && a.currentUser.isAnonymous === false) return true;
        return false;
    }

    function shouldSkipAnonymousSignIn(authObj) {
        var a = authObj || root.auth;
        if (!a) return true;
        if (realSignInStartedNow(a)) return true;
        if (a.currentUser && a.currentUser.isAnonymous === false) return true;
        return false;
    }

    function pendingFromMethod(name, args) {
        if (name === 'signInWithEmailAndPassword') return { kind: 'email', email: args[0], password: args[1] };
        if (name === 'signInWithEmailLink') return { kind: 'emailLink', email: args[0], link: args[1] };
        if (name === 'signInWithCustomToken') return { kind: 'custom', token: args[0] };
        if (name === 'signInWithCredential') return { kind: 'credential', credential: args[0] };
        if (name === 'signInWithPasskey' || name === 'signInWithPopup' || name === 'signInWithRedirect' || name === 'signInWithPhoneNumber') {
            return { kind: name };
        }
        return { kind: name };
    }

    function wrapRealSignInMethod(obj, name) {
        if (!obj || typeof obj[name] !== 'function' || obj[name]._bqRealSignInWrapped) return;
        var orig = obj[name];
        var wrapped = function () {
            var mine = _bqRestoring ? null : pendingFromMethod(name, arguments);
            markRealSignInStarted(mine);
            var out = orig.apply(this, arguments);
            if (out && typeof out.then === 'function') {
                out.then(null, function () { if (_pendingRealAuth === mine) _pendingRealAuth = null; });
            }
            return out;
        };
        wrapped._bqRealSignInWrapped = true;
        obj[name] = wrapped;
    }

    function wrapSignInAnonymously(authObj) {
        if (!authObj || typeof authObj.signInAnonymously !== 'function' || authObj.signInAnonymously._bqAnonWrapped) return;
        var origAnon = authObj.signInAnonymously;
        var wrappedAnon = function () {
            if (shouldSkipAnonymousSignIn(authObj)) {
                return Promise.reject(Object.assign(new Error('blocked-anonymous-overwrite'), { code: 'bq/blocked-anonymous-overwrite' }));
            }
            return origAnon.apply(this, arguments).then(function (result) {
                var incoming = result && result.user;
                if (shouldSkipAnonymousSignIn(authObj) || shouldBlockAnonymousAuth(authObj.currentUser, incoming) || (incoming && incoming.isAnonymous && realSignInStartedNow(authObj))) {
                    return Promise.reject(Object.assign(new Error('blocked-anonymous-overwrite'), { code: 'bq/blocked-anonymous-overwrite' }));
                }
                return result;
            });
        };
        wrappedAnon._bqAnonWrapped = true;
        authObj.signInAnonymously = wrappedAnon;
    }

    var REAL_SIGN_IN_METHODS = [
        'signInWithEmailAndPassword',
        'signInWithEmailLink',
        'signInWithPopup',
        'signInWithRedirect',
        'signInWithCredential',
        'signInWithCustomToken',
        'signInWithPhoneNumber',
        'signInWithPasskey'
    ];

    function installAnonymousOverwriteGuard(authObj) {
        if (!authObj || authObj._bqAnonOverwriteGuard) return;
        authObj._bqAnonOverwriteGuard = true;

        // Optional on modular / newer SDKs. Compat 9.23.0 does not have this.
        if (typeof authObj.beforeAuthStateChanged === 'function') {
            authObj.beforeAuthStateChanged(function (user) {
                if (shouldBlockAnonymousAuth(authObj.currentUser, user) || (realSignInStartedNow(authObj) && user && user.isAnonymous)) {
                    throw new Error('blocked-anonymous-overwrite');
                }
            });
        }

        var i;
        for (i = 0; i < REAL_SIGN_IN_METHODS.length; i++) wrapRealSignInMethod(authObj, REAL_SIGN_IN_METHODS[i]);
        wrapSignInAnonymously(authObj);
    }

    var _bqRestoring = false;
    function restoreRealSession(authObj) {
        var a = authObj || root.auth;
        if (_bqRestoring || !a) return Promise.resolve();
        if (a.currentUser && a.currentUser.isAnonymous === false) return Promise.resolve();
        var pending = _pendingRealAuth;
        if (!pending) return Promise.resolve();
        _bqRestoring = true;
        _pendingRealAuth = null; // used once, then gone
        var p = Promise.resolve();
        try {
            if (pending.kind === 'email' && pending.email && pending.password && typeof a.signInWithEmailAndPassword === 'function') {
                p = a.signInWithEmailAndPassword(pending.email, pending.password);
            } else if (pending.kind === 'emailLink' && pending.email && pending.link && typeof a.signInWithEmailLink === 'function') {
                p = a.signInWithEmailLink(pending.email, pending.link);
            } else if (pending.kind === 'credential' && pending.credential && typeof a.signInWithCredential === 'function') {
                p = a.signInWithCredential(pending.credential);
            } else if (pending.kind === 'custom' && pending.token && typeof a.signInWithCustomToken === 'function') {
                p = a.signInWithCustomToken(pending.token);
            }
        } catch (e) {
            _bqRestoring = false;
            return Promise.reject(e);
        }
        return Promise.resolve(p).then(function () {
            _bqRestoring = false;
            _pendingRealAuth = null;
        }, function (err) {
            _bqRestoring = false;
            _pendingRealAuth = null;
            try { console.warn('[Auth] restore real session', err && (err.message || err)); } catch (e2) {}
        });
    }

    function clearPendingRealAuth() {
        _pendingRealAuth = null;
    }

    // Safe to read from outside: the kind and email only, never the password,
    // token or credential.
    function pendingRealAuthInfo() {
        if (!_pendingRealAuth) return null;
        return { kind: _pendingRealAuth.kind, email: _pendingRealAuth.email || null };
    }

    root.shouldBlockAnonymousAuth = shouldBlockAnonymousAuth;
    root.markRealSignInStarted = markRealSignInStarted;
    root.realSignInStartedNow = realSignInStartedNow;
    root.shouldSkipAnonymousSignIn = shouldSkipAnonymousSignIn;
    root.installAnonymousOverwriteGuard = installAnonymousOverwriteGuard;
    root.restoreRealSession = restoreRealSession;
    root.clearPendingRealAuth = clearPendingRealAuth;
    root.pendingRealAuthInfo = pendingRealAuthInfo;
})(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this));
