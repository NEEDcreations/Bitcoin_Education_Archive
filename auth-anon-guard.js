// Prevent a late boot signInAnonymously() from replacing a real sign-in.
// Firebase compat 9.23.0 has no beforeAuthStateChanged, so this tracks a
// "real sign-in started" flag, skips or ignores guest sign-in, and restores
// the real session if the guest result already landed.
// Email, email-link, custom-token, and credential sign-ins are replayed from
// the closure. Popup, redirect, and passkey results carry an OAuth credential
// only after they succeed; that credential is kept the same way and used if a
// guest session has already replaced the user. A pending sign-in that cannot
// be replayed yet is left in place.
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

    function canReplay(authObj, pending) {
        if (!pending || !authObj) return false;
        if (pending.kind === 'email' && pending.email && pending.password && typeof authObj.signInWithEmailAndPassword === 'function') return true;
        if (pending.kind === 'emailLink' && pending.email && pending.link && typeof authObj.signInWithEmailLink === 'function') return true;
        if (pending.kind === 'credential' && pending.credential && typeof authObj.signInWithCredential === 'function') return true;
        if (pending.kind === 'custom' && pending.token && typeof authObj.signInWithCustomToken === 'function') return true;
        return false;
    }

    function startReplay(authObj, pending) {
        if (pending.kind === 'email') return authObj.signInWithEmailAndPassword(pending.email, pending.password);
        if (pending.kind === 'emailLink') return authObj.signInWithEmailLink(pending.email, pending.link);
        if (pending.kind === 'credential') return authObj.signInWithCredential(pending.credential);
        if (pending.kind === 'custom') return authObj.signInWithCustomToken(pending.token);
        return Promise.resolve();
    }

    function wrapRealSignInMethod(obj, name) {
        if (!obj || typeof obj[name] !== 'function' || obj[name]._bqRealSignInWrapped) return;
        var orig = obj[name];
        var wrapped = function () {
            var mine = _bqRestoring ? null : pendingFromMethod(name, arguments);
            markRealSignInStarted(mine);
            var out = orig.apply(this, arguments);
            if (out && typeof out.then === 'function') {
                out.then(function (result) {
                    // A replay is already signing the real user back in.
                    if (_bqRestoring) return;
                    // Popup / redirect / passkey cannot be replayed from their
                    // arguments. Keep the credential the SDK just returned.
                    if (result && result.credential && _pendingRealAuth === mine && !canReplay(obj, mine)) {
                        _pendingRealAuth = { kind: 'credential', credential: result.credential };
                    }
                    var signedIn = result && result.user && result.user.isAnonymous === false;
                    if (signedIn && obj.currentUser && obj.currentUser.isAnonymous) restoreRealSession(obj);
                }, function () {
                    if (_pendingRealAuth === mine) _pendingRealAuth = null;
                });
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
                    // Compat already committed the guest. Rejecting the promise
                    // does not put the real user back; replay it when we can.
                    return restoreRealSession(authObj).then(function () {
                        return Promise.reject(Object.assign(new Error('blocked-anonymous-overwrite'), { code: 'bq/blocked-anonymous-overwrite' }));
                    });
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
        // Popup and passkey have nothing to replay until their result
        // credential arrives. Dropping the pending object here would throw
        // that credential away.
        if (!canReplay(a, pending)) return Promise.resolve();
        _bqRestoring = true;
        _pendingRealAuth = null; // used once, then gone
        var p;
        try {
            p = startReplay(a, pending);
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
