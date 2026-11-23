import assert from 'node:assert/strict';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {FirebaseTokenProviderUser,IdentityTenantMembership} from '../../auth/identity-bootstrap.ts';
import {
  createFirebaseBackedSupabaseClient,
  probeAuthenticatedSupabaseTenantRls,
  resolvePublicSupabaseBrowserConfig,
} from './client.ts';

const URL='https://elsnfkftiyxutdcsswee.supabase.co';
const PUBLISHABLE='sb_publishable_test_key';

function legacyJwt(role:'anon'|'service_role'):string {
  const header=btoa(JSON.stringify({alg:'HS256',typ:'JWT'})).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');
  const payload=btoa(JSON.stringify({role})).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');
  return `${header}.${payload}.signature`;
}
function membership(tenantId:string):IdentityTenantMembership {
  return {
    membership_id:'33333333-3333-4333-8333-333333333333',tenant_id:tenantId,
    tenant_slug:'arasb-diesel',tenant_name:'آرسب دیزل',tenant_status:'active',
    role_id:'44444444-4444-4444-8444-444444444444',role_slug:'tenant_owner',
    role_name_fa:'مالک مستأجر',hierarchy_level:100,is_owner:true,
    membership_status:'active',permissions:['tenant.read','memberships.read'],
  };
}
function mockClient(rows:Array<{id:string;slug:string;name:string;status:string}>,onLimit?:(count:number)=>void):SupabaseClient {
  return {from(table:string) {
    assert.equal(table,'tenants');
    return {select(columns:string) {
      assert.equal(columns,'id, slug, name, status');
      return {async limit(count:number) {onLimit?.(count);return {data:rows,error:null};}};
    }};
  }} as unknown as SupabaseClient;
}
async function runTests():Promise<void> {
  // Missing environment is an explicit SKIPPED state.
  const missing=resolvePublicSupabaseBrowserConfig({});
  assert.equal(missing.configured,false);
  if(!missing.configured) {
    assert.equal(missing.code,'MISSING_PUBLIC_ENV');
    assert.deepEqual(missing.missingKeys,['VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY']);
  }

  // The existing Vercel project stores the same safe public values as NEXT_PUBLIC_*.
  assert.equal(resolvePublicSupabaseBrowserConfig({
    NEXT_PUBLIC_SUPABASE_URL: URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
  }).configured, true);
  assert.equal(resolvePublicSupabaseBrowserConfig({
    NEXT_PUBLIC_SUPABASE_URL: URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: legacyJwt('anon'),
  }).configured, true);
  // A secret/service-role variable must never be used as a browser fallback.
  assert.equal(resolvePublicSupabaseBrowserConfig({
    NEXT_PUBLIC_SUPABASE_URL: URL,
    NEXT_PUBLIC_SUPABASE_SECRET_KEY: 'sb_secret_never-use-in-browser',
  }).configured, false);

  // Browser clients accept new publishable keys and legacy anon JWTs only.
  assert.equal(resolvePublicSupabaseBrowserConfig({VITE_SUPABASE_URL:URL,VITE_SUPABASE_PUBLISHABLE_KEY:PUBLISHABLE}).configured,true);
  assert.equal(resolvePublicSupabaseBrowserConfig({VITE_SUPABASE_URL:URL,VITE_SUPABASE_PUBLISHABLE_KEY:legacyJwt('anon')}).configured,true);
  for(const key of ['sb_secret_not-for-browser','service_role_key_leak_attempt',legacyJwt('service_role'),'not-a-publishable-key']) {
    const result=resolvePublicSupabaseBrowserConfig({VITE_SUPABASE_URL:URL,VITE_SUPABASE_PUBLISHABLE_KEY:key});
    assert.equal(result.configured,false);
    if(!result.configured) {
      assert.equal(result.code,'BLOCKED_INVALID_PUBLIC_KEY');
      assert.match(result.reasonFa,/SECURITY_VIOLATION/);
    }
  }
  assert.throws(()=>createFirebaseBackedSupabaseClient(()=>null,{url:URL,publishableKey:legacyJwt('service_role')}),/SECURITY_VIOLATION/);

  const user:FirebaseTokenProviderUser={getIdToken:async()=> 'firebase-jwt-token'};
  const memberships=[membership('11111111-1111-4111-8111-111111111111')];

  const noUser=await probeAuthenticatedSupabaseTenantRls(null,{envOverride:{}});
  assert.equal(noUser.status,'SKIPPED');
  assert.equal(noUser.code,'SKIPPED_NO_FIREBASE_USER');

  const noEnv=await probeAuthenticatedSupabaseTenantRls(user,{envOverride:{},memberships});
  assert.equal(noEnv.status,'SKIPPED');
  assert.equal(noEnv.code,'SKIPPED_MISSING_PUBLIC_SUPABASE_ENV');

  const noIdentity=await probeAuthenticatedSupabaseTenantRls(user,{clientOverride:mockClient([])});
  assert.equal(noIdentity.status,'SKIPPED');
  assert.equal(noIdentity.code,'SKIPPED_IDENTITY_CONTEXT_REQUIRED');

  const noMembership=await probeAuthenticatedSupabaseTenantRls(user,{clientOverride:mockClient([]),memberships:[]});
  assert.equal(noMembership.status,'PASS');
  assert.equal(noMembership.code,'SUPABASE_THIRD_PARTY_RLS_DENY_PATH_VERIFIED');
  assert.equal(noMembership.tenantsVisibleCount,0);

  const noPermission=await probeAuthenticatedSupabaseTenantRls(user,{
    clientOverride:mockClient([]),
    memberships:[{...membership('11111111-1111-4111-8111-111111111111'),permissions:['memberships.read']}],
  });
  assert.equal(noPermission.status,'PASS');
  assert.equal(noPermission.code,'SUPABASE_THIRD_PARTY_RLS_DENY_PATH_VERIFIED');
  assert.equal(noPermission.tenantsVisibleCount,0);

  // A genuine PASS requires an unfiltered query, all expected readable tenants, and zero unexpected tenants.
  let requestedLimit=0;
  const allowed={id:'11111111-1111-4111-8111-111111111111',slug:'arasb-diesel',name:'آرسب دیزل',status:'active'};
  const pass=await probeAuthenticatedSupabaseTenantRls(user,{
    clientOverride:mockClient([allowed],n=>{requestedLimit=n;}),memberships,
  });
  assert.equal(requestedLimit,101);
  assert.equal(pass.status,'PASS');
  assert.equal(pass.code,'SUPABASE_THIRD_PARTY_TENANT_RLS_VERIFIED');
  assert.equal(pass.tenantsSample[0]?.slug,'arasb-diesel');

  const leak=await probeAuthenticatedSupabaseTenantRls(user,{
    clientOverride:mockClient([
      allowed,
      {id:'99999999-9999-4999-8999-999999999999',slug:'unauthorized',name:'Unauthorized',status:'active'},
    ]),memberships,
  });
  assert.equal(leak.status,'BLOCKED');
  assert.equal(leak.code,'RLS_TENANT_ISOLATION_VIOLATION');
  assert.deepEqual(leak.tenantsSample,[]);

  const deniedMembershipLeak=await probeAuthenticatedSupabaseTenantRls(user,{
    clientOverride:mockClient([allowed]),memberships:[],
  });
  assert.equal(deniedMembershipLeak.status,'BLOCKED');
  assert.equal(deniedMembershipLeak.code,'RLS_TENANT_ISOLATION_VIOLATION');

  const missingExpected=await probeAuthenticatedSupabaseTenantRls(user,{
    clientOverride:mockClient([]),memberships,
  });
  assert.equal(missingExpected.status,'ERROR');
  assert.equal(missingExpected.code,'RLS_EXPECTED_TENANT_NOT_VISIBLE');

  const tooManyRows=Array.from({length:101},(_,i)=>({id:`tenant-${i}`,slug:`tenant-${i}`,name:`Tenant ${i}`,status:'active'}));
  const capped=await probeAuthenticatedSupabaseTenantRls(user,{
    clientOverride:mockClient(tooManyRows),memberships:tooManyRows.map(row=>membership(row.id)),
  });
  assert.equal(capped.status,'SKIPPED');
  assert.equal(capped.code,'SKIPPED_RLS_RESULT_LIMIT_REACHED');

  console.log('Supabase Third-Party Auth client adapter tests passed.');
}
await runTests();
