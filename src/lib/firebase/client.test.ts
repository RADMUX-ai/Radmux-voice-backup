import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {Auth, User, UserCredential} from 'firebase/auth';
import {
  FIREBASE_FIRESTORE_DISABLED_BY_ADR_0002,
  classifyFirebaseAuthError,
  consumeGoogleRedirectResult,
  ensureFirebaseWebAuthInitialized,
  probeFirebaseProvidersLive,
  resolvePublicFirebaseAppCheckSiteKey,
  resolvePublicFirebaseWebConfig,
  signInWithEmailPassword,
  signInWithGoogleWithRedirectFallback,
  signOutFirebaseUser,
  subscribeToFirebaseAuthState,
  toFirebaseOptions,
} from './client.ts';

async function runTests(): Promise<void> {
  // 0. Optional Firebase App Check public site-key resolution.
  {
    assert.equal(resolvePublicFirebaseAppCheckSiteKey({}), null);
    assert.equal(
      resolvePublicFirebaseAppCheckSiteKey({ VITE_APP_CHECK_SITE_KEY: '  public-recaptcha-site-key  ' }),
      'public-recaptcha-site-key',
    );
    assert.equal(
      resolvePublicFirebaseAppCheckSiteKey({ VITE_APP_CHECK_SITE_KEY: '   ' }),
      null,
    );
    assert.equal(
      resolvePublicFirebaseAppCheckSiteKey({ VITE_APP_CHECK_SITE_KEY: 'x'.repeat(2049) }),
      null,
    );
  }

  // 1. ADR-0002 static & runtime guard: zero Firestore imports and no firestoreDatabaseId in FirebaseOptions
  {
    assert.equal(FIREBASE_FIRESTORE_DISABLED_BY_ADR_0002, true);
    const sourceCode = fs.readFileSync(
      path.resolve(import.meta.dirname, 'client.ts'),
      'utf8',
    );
    assert.equal(
      /from\s+['"]firebase\/firestore['"]/.test(sourceCode),
      false,
      'ADR-0002 violation: src/lib/firebase/client.ts must never import firebase/firestore',
    );

    const resolved = resolvePublicFirebaseWebConfig(
      {},
      {
        apiKey: 'AIzaTestKey',
        authDomain: 'gen-lang-client-0822250250.firebaseapp.com',
        projectId: 'gen-lang-client-0822250250',
        appId: '1:604584007726:web:2a614b9c7574b78c9927bf',
        firestoreDatabaseId: 'must-be-ignored',
      },
    );
    const options = toFirebaseOptions(resolved) as Record<string, unknown>;
    assert.equal('firestoreDatabaseId' in options, false);
    assert.equal(options.projectId, 'gen-lang-client-0822250250');
    assert.equal(resolved.source, 'applet-config');
  }

  // 2. Environment variable precedence over applet config
  {
    const resolved = resolvePublicFirebaseWebConfig(
      {
        VITE_FIREBASE_API_KEY: 'env-api-key',
        VITE_FIREBASE_AUTH_DOMAIN: 'env.firebaseapp.com',
        VITE_FIREBASE_PROJECT_ID: 'env-project-id',
        VITE_FIREBASE_APP_ID: 'env-app-id',
      },
      {
        apiKey: 'applet-key',
        authDomain: 'applet.firebaseapp.com',
        projectId: 'applet-project',
        appId: 'applet-app',
      },
    );
    assert.equal(resolved.source, 'env');
    assert.equal(resolved.apiKey, 'env-api-key');
    assert.equal(resolved.projectId, 'env-project-id');
  }

  // 3. Google Sign-In popup success
  {
    const fakeAuth = {} as Auth;
    const fakeUser = {uid: 'firebase_google_uid_101'} as User;
    let popupCalled = 0;
    let redirectCalled = 0;

    const result = await signInWithGoogleWithRedirectFallback({
      auth: fakeAuth,
      signInPopupFn: async () => {
        popupCalled += 1;
        return {user: fakeUser} as UserCredential;
      },
      signInRedirectFn: async () => {
        redirectCalled += 1;
        return undefined as never;
      },
    });

    assert.equal(result.status, 'AUTHENTICATED');
    assert.equal(result.method, 'google-popup');
    assert.equal(result.user?.uid, 'firebase_google_uid_101');
    assert.equal(popupCalled, 1);
    assert.equal(redirectCalled, 0);
  }

  // 4. Google Sign-In automatic fallback to Redirect on popup-blocked
  {
    const fakeAuth = {} as Auth;
    let popupCalled = 0;
    let redirectCalled = 0;

    const result = await signInWithGoogleWithRedirectFallback({
      auth: fakeAuth,
      signInPopupFn: async () => {
        popupCalled += 1;
        const err = new Error('Firebase: Error (auth/popup-blocked).') as Error & {code?: string};
        err.code = 'auth/popup-blocked';
        throw err;
      },
      signInRedirectFn: async () => {
        redirectCalled += 1;
        return undefined as never;
      },
    });

    assert.equal(result.status, 'REDIRECT_INITIATED');
    assert.equal(result.method, 'google-redirect');
    assert.equal(result.code, 'REDIRECT_FALLBACK_INITIATED');
    assert.equal(popupCalled, 1);
    assert.equal(redirectCalled, 1);
  }

  // 5. Consume Google Redirect result
  {
    const fakeAuth = {} as Auth;
    const fakeUser = {uid: 'firebase_redirect_uid_202'} as User;
    const result = await consumeGoogleRedirectResult({
      auth: fakeAuth,
      getRedirectResultFn: async () => ({user: fakeUser} as UserCredential),
    });
    assert.ok(result);
    assert.equal(result.status, 'AUTHENTICATED');
    assert.equal(result.method, 'google-redirect');
    assert.equal(result.user?.uid, 'firebase_redirect_uid_202');
  }

  // 6. Email/Password disabled in Firebase Console -> explicitly classified as BLOCKED (PASSWORD_LOGIN_DISABLED)
  {
    const fakeAuth = {} as Auth;
    const result = await signInWithEmailPassword('operator@arasb.ir', 'SecretPass123!', {
      auth: fakeAuth,
      signInEmailFn: async () => {
        const err = new Error(
          'Firebase: Error (auth/operation-not-allowed). PASSWORD_LOGIN_DISABLED',
        ) as Error & {code?: string};
        err.code = 'auth/operation-not-allowed';
        throw err;
      },
    });

    assert.equal(result.status, 'BLOCKED');
    assert.equal(result.code, 'PASSWORD_LOGIN_DISABLED');
    assert.equal(result.user, null);

    const directClassification = classifyFirebaseAuthError(
      {message: 'PASSWORD_LOGIN_DISABLED'},
      'email-password',
    );
    assert.equal(directClassification.status, 'BLOCKED');
    assert.equal(directClassification.code, 'PASSWORD_LOGIN_DISABLED');
  }

  // 7. Live provider probe parses ACTIVE Google OAuth and BLOCKED Email/Password accurately
  {
    const probe = await probeFirebaseProvidersLive({
      apiKey: 'AIzaProbeKey',
      projectId: 'gen-lang-client-0822250250',
      currentHostname: 'gen-lang-client-0822250250.firebaseapp.com',
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('getProjectConfig')) {
          return new Response(
            JSON.stringify({
              projectId: '604584007726',
              authorizedDomains: [
                'gen-lang-client-0822250250.firebaseapp.com',
                'ais-dev-m7cjlichqv2twqi4zjbjtl-740293383953.us-east1.run.app',
              ],
            }),
            {status: 200, headers: {'Content-Type': 'application/json'}},
          );
        }
        if (url.includes('accounts:createAuthUri')) {
          return new Response(
            JSON.stringify({
              authUri: 'https://accounts.google.com/o/oauth2/auth?client_id=test',
              providerId: 'google.com',
            }),
            {status: 200, headers: {'Content-Type': 'application/json'}},
          );
        }
        if (url.includes('accounts:signInWithPassword')) {
          return new Response(
            JSON.stringify({
              error: {
                code: 400,
                message: 'PASSWORD_LOGIN_DISABLED',
              },
            }),
            {status: 400, headers: {'Content-Type': 'application/json'}},
          );
        }
        return new Response('{}', {status: 404});
      }) as typeof fetch,
    });

    assert.equal(probe.projectId, 'gen-lang-client-0822250250');
    assert.equal(probe.currentHostnameAuthorized, true);
    assert.equal(probe.googleProviderStatus, 'ACTIVE');
    assert.equal(probe.emailPasswordStatus, 'BLOCKED');
    assert.match(probe.emailPasswordDetail, /PASSWORD_LOGIN_DISABLED/);
  }

  // 8. A provider-specific OPERATION_NOT_ALLOWED response is the only definitive Google-disabled signal.
  {
    const probe = await probeFirebaseProvidersLive({
      apiKey: 'AIzaProbeKey',
      projectId: 'gen-lang-client-0822250250',
      currentHostname: 'radmux-voice-backup.vercel.app',
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('getProjectConfig')) {
          return new Response(JSON.stringify({authorizedDomains: ['radmux-voice-backup.vercel.app']}), {status: 200});
        }
        if (url.includes('accounts:createAuthUri')) {
          return new Response(JSON.stringify({error: {message: 'OPERATION_NOT_ALLOWED'}}), {status: 400});
        }
        if (url.includes('accounts:signInWithPassword')) {
          return new Response(JSON.stringify({error: {message: 'PASSWORD_LOGIN_DISABLED'}}), {status: 400});
        }
        return new Response('{}', {status: 404});
      }) as typeof fetch,
    });
    assert.equal(probe.googleProviderStatus, 'BLOCKED');
    assert.equal(probe.emailPasswordStatus, 'BLOCKED');
  }

  // 9. API-key/service restrictions are not proof that Google is disabled; preserve UNVERIFIED.
  {
    const probe = await probeFirebaseProvidersLive({
      apiKey: 'AIzaProbeKey',
      projectId: 'gen-lang-client-0822250250',
      currentHostname: 'radmux-voice-backup.vercel.app',
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('getProjectConfig')) {
          return new Response(JSON.stringify({error: {message: 'API_KEY_SERVICE_BLOCKED'}}), {status: 403});
        }
        if (url.includes('accounts:createAuthUri')) {
          return new Response(JSON.stringify({error: {message: 'API_KEY_SERVICE_BLOCKED'}}), {status: 403});
        }
        if (url.includes('accounts:signInWithPassword')) {
          return new Response(JSON.stringify({error: {message: 'API_KEY_SERVICE_BLOCKED'}}), {status: 403});
        }
        return new Response('{}', {status: 404});
      }) as typeof fetch,
    });
    assert.equal(probe.googleProviderStatus, 'UNVERIFIED');
    assert.match(probe.googleProviderDetail, /API_KEY_SERVICE_BLOCKED/);
    assert.equal(probe.emailPasswordStatus, 'UNVERIFIED');
    assert.match(probe.emailPasswordDetail, /API_KEY_SERVICE_BLOCKED/);
  }

  // 10. A successful but incomplete Google provider response is not proof of disablement.
  {
    const probe = await probeFirebaseProvidersLive({
      apiKey: 'AIzaProbeKey',
      projectId: 'gen-lang-client-0822250250',
      currentHostname: 'radmux-voice-backup.vercel.app',
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('getProjectConfig')) {
          return new Response(JSON.stringify({authorizedDomains: ['radmux-voice-backup.vercel.app']}), {status: 200});
        }
        if (url.includes('accounts:createAuthUri')) {
          return new Response(JSON.stringify({providerId: 'google.com'}), {status: 200});
        }
        if (url.includes('accounts:signInWithPassword')) {
          return new Response(JSON.stringify({error: {message: 'PASSWORD_LOGIN_DISABLED'}}), {status: 400});
        }
        return new Response('{}', {status: 404});
      }) as typeof fetch,
    });
    assert.equal(probe.googleProviderStatus, 'UNVERIFIED');
  }

  // 11. ensureFirebaseWebAuthInitialized returns ok with injected auth and never throws uncaught errors
  {
    const fakeAuth = { name: 'fake-auth' } as unknown as Auth;
    const initOk = ensureFirebaseWebAuthInitialized(fakeAuth);
    assert.equal(initOk.ok, true);
    if (initOk.ok) {
      assert.equal(initOk.auth, fakeAuth);
    }
  }

  // 12. signOutFirebaseUser returns typed result on success and failure without throwing uncaught exceptions
  {
    const fakeAuth = {} as Auth;
    let signOutCalls = 0;
    const okRes = await signOutFirebaseUser({
      auth: fakeAuth,
      signOutFn: async () => {
        signOutCalls += 1;
      },
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.code, 'SIGNED_OUT');
    assert.equal(signOutCalls, 1);

    const errRes = await signOutFirebaseUser({
      auth: fakeAuth,
      signOutFn: async () => {
        throw new Error('The string did not match the expected pattern.');
      },
    });
    assert.equal(errRes.ok, false);
    assert.ok(errRes.messageFa && errRes.messageFa.length > 0);
    assert.equal(
      errRes.messageFa.includes('The string did not match the expected pattern'),
      false,
      'Must never leak raw WebKit DOM/SyntaxError text',
    );
  }

  // 13. subscribeToFirebaseAuthState wraps listener setup in an error boundary and returns safe no-op unsubscribe on failure
  {
    const fakeAuth = {} as Auth;
    const observedUsers: Array<User | null> = [];
    const observedErrors: Array<{ code: string; messageFa: string }> = [];

    const unsub = subscribeToFirebaseAuthState(
      (user) => {
        observedUsers.push(user);
      },
      {
        auth: fakeAuth,
        onAuthStateChangedFn: () => {
          throw new Error('WebKit storage denied');
        },
        onError: (info) => {
          observedErrors.push({ code: info.code, messageFa: info.messageFa });
        },
      },
    );

    assert.equal(typeof unsub, 'function');
    // Calling returned no-op unsubscribe must never throw
    unsub();
    assert.deepEqual(observedUsers, [null]);
    assert.equal(observedErrors.length, 1);
    assert.ok(observedErrors[0].code.length > 0);
    assert.ok(/[\u0600-\u06FF]/.test(observedErrors[0].messageFa));
  }

  // 14. Firebase network failures are actionable and never collapse to the generic message.
  {
    const network = classifyFirebaseAuthError(
      { code: 'auth/network-request-failed', message: 'Firebase network request failed.' },
      'email-password',
    );
    assert.equal(network.code, 'auth/network-request-failed');
    assert.match(network.messageFa, /identitytoolkit\.googleapis\.com/);

    const blockedApiKey = classifyFirebaseAuthError(
      { code: 'auth/requests-to-this-api-identitytoolkit-method-are-blocked' },
      'google-redirect',
    );
    assert.equal(blockedApiKey.status, 'BLOCKED');
    assert.equal(blockedApiKey.code, 'FIREBASE_API_KEY_RESTRICTION');
    assert.match(blockedApiKey.messageFa, /API Key/);
  }

  // 15. Unknown Firebase errors expose a safe stable code, not raw provider payloads.
  {
    const unknown = classifyFirebaseAuthError(
      { code: 'auth/internal-error', message: 'sensitive provider response payload' },
      'google-redirect',
    );
    assert.match(unknown.messageFa, /auth\/internal-error/);
    assert.equal(unknown.messageFa.includes('sensitive provider response payload'), false);
    assert.equal(unknown.technicalDetail, 'auth/internal-error');
  }

  // 16. Google Redirect return is wired into the application auth state and
  // business membership resolution, not left as an unconsumed Firebase result.
  {
    const appSource = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../App.tsx'),
      'utf8',
    );
    const businessLoginSource = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../features/auth/BusinessLoginPage.tsx'),
      'utf8',
    );

    assert.match(appSource, /consumeGoogleRedirectResult\(\)/);
    assert.match(appSource, /googleRedirectResultConsumeStartedRef/);
    assert.match(appSource, /setLastSignInAttempt\(result\)/);
    assert.match(appSource, /firebaseUserUid=\{firebaseUser\?\.uid \?\? null\}/);

    assert.match(businessLoginSource, /firebaseUserUid\?: string \| null/);
    assert.match(businessLoginSource, /lastMembershipResolutionKeyRef/);
    assert.match(businessLoginSource, /completeIdentitySessionHandshake\(currentUser\)/);
    assert.doesNotMatch(businessLoginSource, /completeIdentitySessionHandshake\(currentUser,\s*\{\s*tenantSlug:\s*targetSlug/);
    assert.match(businessLoginSource, /candidate\.tenant_slug\.trim\(\)\.toLowerCase\(\) === targetSlug/);
    assert.match(businessLoginSource, /setNeedsOwnerActivation\(true\)/);
    assert.match(businessLoginSource, /IdentityBootstrapHttpError/);
    assert.match(businessLoginSource, /ownerEmailVerified === false/);
    assert.match(
      businessLoginSource,
      /useEffect\(\(\) => \{[\s\S]*?void resolveServerVerifiedMembership\(normalizedEmail\)/,
      'Business membership must be re-resolved after Firebase auth state restores on redirect return',
    );
    const googleHandlerStart = businessLoginSource.indexOf('const handleGoogleWorkspaceSignIn');
    const googleHandlerEnd = businessLoginSource.indexOf('const completeBusinessProvisioningWithUser', googleHandlerStart);
    assert.ok(googleHandlerStart >= 0 && googleHandlerEnd > googleHandlerStart);
    assert.doesNotMatch(
      businessLoginSource.slice(googleHandlerStart, googleHandlerEnd),
      /resolveServerVerifiedMembership/,
      'The Google click handler must not be the only place that resolves membership after full-page redirects',
    );
  }

  console.log('Firebase client adapter tests passed.');
}

await runTests();

