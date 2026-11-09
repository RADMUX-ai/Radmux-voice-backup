import assert from 'node:assert/strict';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {FirebaseTokenProviderUser} from '../../auth/identity-bootstrap.ts';
import {
  createFirebaseBackedSupabaseClient,
  probeAuthenticatedSupabaseTenantRls,
  resolvePublicSupabaseBrowserConfig,
} from './client.ts';

async function runTests(): Promise<void> {
  // 1. Missing public env vars -> configured: false (explicitly identifies missing keys)
  {
    const resolution = resolvePublicSupabaseBrowserConfig({});
    assert.equal(resolution.configured, false);
    if (!resolution.configured) {
      assert.deepEqual(resolution.missingKeys, [
        'VITE_SUPABASE_URL',
        'VITE_SUPABASE_PUBLISHABLE_KEY',
      ]);
    }
  }

  // 2. Rejects secret / service_role key in public browser variable
  {
    assert.throws(
      () =>
        resolvePublicSupabaseBrowserConfig({
          VITE_SUPABASE_URL: 'https://elsnfkftiyxutdcsswee.supabase.co',
          VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_MUST_NEVER_BE_USED_IN_BROWSER',
        }),
      /SECURITY_VIOLATION/,
    );

    assert.throws(
      () =>
        createFirebaseBackedSupabaseClient(
          () => null,
          {
            url: 'https://elsnfkftiyxutdcsswee.supabase.co',
            publishableKey: 'service_role_key_leak_attempt',
          },
        ),
      /SECURITY_VIOLATION/,
    );
  }

  // 3. probeAuthenticatedSupabaseTenantRls returns SKIPPED when user or public env is absent
  {
    const noUserResult = await probeAuthenticatedSupabaseTenantRls(null, {
      envOverride: {},
    });
    assert.equal(noUserResult.status, 'SKIPPED');
    assert.equal(noUserResult.code, 'SKIPPED_NO_FIREBASE_USER');

    const fakeUser: FirebaseTokenProviderUser = {
      getIdToken: async () => 'firebase-jwt-token',
    };
    const missingEnvResult = await probeAuthenticatedSupabaseTenantRls(fakeUser, {
      envOverride: {},
    });
    assert.equal(missingEnvResult.status, 'SKIPPED');
    assert.equal(missingEnvResult.code, 'SKIPPED_MISSING_PUBLIC_SUPABASE_ENV');
  }

  // 4. probeAuthenticatedSupabaseTenantRls returns PASS when client returns tenant rows
  {
    const fakeUser: FirebaseTokenProviderUser = {
      getIdToken: async () => 'firebase-jwt-token-with-authenticated-claim',
    };

    const mockSupabaseClient = {
      from(table: string) {
        assert.equal(table, 'tenants');
        return {
          select(columns: string) {
            assert.equal(columns, 'id, slug, name, status');
            return {
              async limit(count: number) {
                assert.equal(count, 5);
                return {
                  data: [
                    {
                      id: '11111111-1111-4111-8111-111111111111',
                      slug: 'arasb-diesel',
                      name: 'آرسب دیزل',
                      status: 'active',
                    },
                  ],
                  error: null,
                };
              },
            };
          },
        };
      },
    } as unknown as SupabaseClient;

    const rlsResult = await probeAuthenticatedSupabaseTenantRls(fakeUser, {
      clientOverride: mockSupabaseClient,
    });
    assert.equal(rlsResult.status, 'PASS');
    assert.equal(rlsResult.tenantsVisibleCount, 1);
    assert.equal(rlsResult.tenantsSample[0]?.slug, 'arasb-diesel');
  }

  console.log('Supabase Third-Party Auth client adapter tests passed.');
}

await runTests();
