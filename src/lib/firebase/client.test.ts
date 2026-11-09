import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {Auth, User, UserCredential} from 'firebase/auth';
import {
  FIREBASE_FIRESTORE_DISABLED_BY_ADR_0002,
  classifyFirebaseAuthError,
  consumeGoogleRedirectResult,
  probeFirebaseProvidersLive,
  resolvePublicFirebaseWebConfig,
  signInWithEmailPassword,
  signInWithGoogleWithRedirectFallback,
  toFirebaseOptions,
} from './client.ts';

async function runTests(): Promise<void> {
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

  console.log('Firebase client adapter tests passed.');
}

await runTests();
