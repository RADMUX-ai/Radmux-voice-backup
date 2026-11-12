import fs from 'node:fs';
import path from 'node:path';
import { probeFirebaseProvidersLive, resolvePublicFirebaseWebConfig } from '../src/lib/firebase/client.ts';
import { resolvePublicSupabaseBrowserConfig } from '../src/lib/supabase/client.ts';

type Status = 'PASS' | 'BLOCKED' | 'SKIPPED' | 'FAIL';
interface Check { id:string; category:'UNIT_CONTRACT'|'LIVE_PUBLIC_PROBE'|'LIVE_CREDENTIAL_INTEGRATION'; title:string; status:Status; detail:string; }
type JsonRecord = Record<string, unknown>;
const checks:Check[]=[];
let gatesMissing=false;
const add=(id:Check['id'],category:Check['category'],title:string,status:Status,detail:string)=>checks.push({id,category,title,status,detail});
const isRecord=(v:unknown):v is JsonRecord=>typeof v==='object'&&v!==null&&!Array.isArray(v);
async function readJson(r:Response):Promise<unknown>{try{return await r.json() as unknown;}catch{return null;}}
function errorCode(v:unknown):string {
  if(!isRecord(v))return 'UNKNOWN_API_ERROR';
  if(isRecord(v.error)){if(typeof v.error.code==='string')return v.error.code;if(typeof v.error.message==='string')return v.error.message;}
  if(typeof v.code==='string')return v.code;
  if(typeof v.message==='string')return v.message;
  return 'UNKNOWN_API_ERROR';
}
function scan(dir:string,re:RegExp):string[]{
  if(!fs.existsSync(dir))return [];
  const out:string[]=[];
  for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    const p=path.join(dir,e.name);
    if(e.isDirectory())out.push(...scan(p,re));
    else if(e.isFile()&&/\.(ts|tsx|js|mjs)$/.test(e.name)&&!e.name.endsWith('.test.ts')&&e.name!=='verify-live-firebase-supabase.ts'&&re.test(fs.readFileSync(p,'utf8')))out.push(p);
  }
  return out;
}
async function firebaseSignIn(apiKey:string,email:string,password:string):Promise<{idToken:string;uid:string}>{
  const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+encodeURIComponent(apiKey),{
    method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},
    body:JSON.stringify({email,password,returnSecureToken:true}),signal:AbortSignal.timeout(20000),
  });
  const data=await readJson(r);
  if(!r.ok||!isRecord(data)||typeof data.idToken!=='string'||typeof data.localId!=='string')
    throw new Error('Firebase test sign-in failed (HTTP '+r.status+', '+errorCode(data)+').');
  return {idToken:data.idToken,uid:data.localId};
}
async function postBootstrap(base:string,token:string):Promise<{response:Response;payload:unknown}>{
  const response=await fetch(base+'/api/v1/identity/bootstrap',{
    method:'POST',headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+token},
    body:'{}',cache:'no-store',signal:AbortSignal.timeout(20000),
  });
  return {response,payload:await readJson(response)};
}
async function live(input:{
  base:string;apiKey:string;email:string;password:string;supabaseUrl:string;publishableKey:string;forbiddenTenantId?:string;
}):Promise<void>{
 try{
  const health=await fetch(input.base+'/api/health',{headers:{Accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(15000)});
  const healthData=await readJson(health);
  if(!health.ok||!isRecord(healthData)||healthData.ok!==true)throw new Error('Preview /api/health failed (HTTP '+health.status+').');
  add('LIVE_PREVIEW_HEALTH','LIVE_CREDENTIAL_INTEGRATION','Preview health endpoint','PASS','GET /api/health returned healthy.');

  let session=await firebaseSignIn(input.apiKey,input.email,input.password);
  add('LIVE_FIREBASE_TEST_SIGN_IN','LIVE_CREDENTIAL_INTEGRATION','Dedicated Firebase test-user sign-in','PASS','Firebase issued an ID token.');

  let boot=await postBootstrap(input.base,session.idToken);
  let refreshed=false;
  if(boot.response.status===409&&errorCode(boot.payload)==='AUTH_CLAIMS_REFRESH_REQUIRED'){
    refreshed=true;
    add('LIVE_FIREBASE_BRIDGE_CLAIM','LIVE_CREDENTIAL_INTEGRATION','Firebase bridge-claim provisioning','PASS','The exact 409 AUTH_CLAIMS_REFRESH_REQUIRED response was received.');
    const fresh=await firebaseSignIn(input.apiKey,input.email,input.password);
    if(fresh.uid!==session.uid)throw new Error('Re-authentication resolved to a different Firebase UID.');
    session=fresh;
    boot=await postBootstrap(input.base,session.idToken);
    if(boot.response.status!==200)throw new Error('Single bootstrap retry failed (HTTP '+boot.response.status+', '+errorCode(boot.payload)+').');
    add('LIVE_FIREBASE_CLAIM_REFRESH_RETRY','LIVE_CREDENTIAL_INTEGRATION','One-time bootstrap retry','PASS','Newly minted token succeeded on the single retry.');
  }else{
    if(boot.response.status!==200)throw new Error('Initial bootstrap failed (HTTP '+boot.response.status+', '+errorCode(boot.payload)+').');
    add('LIVE_FIREBASE_BRIDGE_CLAIM','LIVE_CREDENTIAL_INTEGRATION','Firebase bridge-claim provisioning','PASS','Authenticated bridge claim already present.');
    add('LIVE_FIREBASE_CLAIM_REFRESH_RETRY','LIVE_CREDENTIAL_INTEGRATION','One-time bootstrap retry','SKIPPED','Initial bootstrap succeeded; retry was not needed.');
  }
  if(!isRecord(boot.payload)||boot.payload.ok!==true||!isRecord(boot.payload.user)||boot.payload.user.firebaseUid!==session.uid)
    throw new Error('Bootstrap did not resolve the same Firebase UID.');
  add('LIVE_IDENTITY_BOOTSTRAP','LIVE_CREDENTIAL_INTEGRATION','POST /api/v1/identity/bootstrap','PASS','HTTP 200 and same authenticated Firebase UID verified.');

  const me=await fetch(input.base+'/api/v1/identity/me',{headers:{Accept:'application/json',Authorization:'Bearer '+session.idToken},cache:'no-store',signal:AbortSignal.timeout(20000)});
  const meData=await readJson(me);
  if(!me.ok||!isRecord(meData)||meData.ok!==true||!isRecord(meData.user)||meData.user.firebaseUid!==session.uid||!Array.isArray(meData.memberships))
    throw new Error('GET /api/v1/identity/me failed (HTTP '+me.status+', '+errorCode(meData)+').');
  add('LIVE_IDENTITY_ME','LIVE_CREDENTIAL_INTEGRATION','GET /api/v1/identity/me','PASS','Same Firebase UID and verified membership array returned.');

  const memberships=meData.memberships.filter((m):m is JsonRecord=>isRecord(m));
  const expected=[...new Set(memberships.filter(m=>m.membership_status==='active'&&m.tenant_status==='active'&&Array.isArray(m.permissions)&&m.permissions.includes('tenant.read')).map(m=>m.tenant_id).filter((id):id is string=>typeof id==='string'&&id.length>0))];
  const query=new URL('/rest/v1/tenants',input.supabaseUrl);
  query.searchParams.set('select','id,slug,status');query.searchParams.set('limit','101');
  const rls=await fetch(query,{headers:{Accept:'application/json',apikey:input.publishableKey,Authorization:'Bearer '+session.idToken},cache:'no-store',signal:AbortSignal.timeout(20000)});
  const rows=await readJson(rls);
  if(!rls.ok||!Array.isArray(rows))throw new Error('Supabase rejected Firebase JWT/Data API request (HTTP '+rls.status+', '+errorCode(rows)+').');
  if(rows.length>100)throw new Error('RLS query exceeded the 100-row safety ceiling.');
  const visible=rows.filter((row):row is JsonRecord=>isRecord(row)).map(row=>row.id).filter((id):id is string=>typeof id==='string');
  const allowed=new Set(expected);
  const unexpected=visible.filter(id=>!allowed.has(id));
  const missing=expected.filter(id=>!visible.includes(id));
  if(unexpected.length||missing.length||visible.length!==rows.length)throw new Error('RLS mismatch: unexpected rows='+unexpected.length+', missing expected rows='+missing.length+'.');
  add('LIVE_SUPABASE_THIRD_PARTY_AUTH_RLS','LIVE_CREDENTIAL_INTEGRATION','Unfiltered Supabase Data API query with Firebase JWT','PASS',
    expected.length===0?'Supabase accepted the Firebase token and returned zero tenant rows for an identity without tenant.read.':'Every returned tenant matched an active tenant.read membership.');

  if(input.forbiddenTenantId){
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.forbiddenTenantId))throw new Error('RADMUX_TEST_FORBIDDEN_TENANT_ID must be a UUID.');
    if(allowed.has(input.forbiddenTenantId)){
      add('LIVE_CROSS_TENANT_DENIAL','LIVE_CREDENTIAL_INTEGRATION','Explicit cross-tenant denial','SKIPPED','The supplied tenant is actually assigned to the test user.');
    }else{
      const deniedUrl=new URL('/rest/v1/tenants',input.supabaseUrl);
      deniedUrl.searchParams.set('select','id');deniedUrl.searchParams.set('id','eq.'+input.forbiddenTenantId);deniedUrl.searchParams.set('limit','1');
      const denied=await fetch(deniedUrl,{headers:{Accept:'application/json',apikey:input.publishableKey,Authorization:'Bearer '+session.idToken},cache:'no-store',signal:AbortSignal.timeout(20000)});
      const deniedRows=await readJson(denied);
      if(!denied.ok||!Array.isArray(deniedRows)||deniedRows.length!==0)throw new Error('Supabase did not deny the explicitly forbidden tenant.');
      const meDenied=await fetch(input.base+'/api/v1/identity/me?tenantId='+encodeURIComponent(input.forbiddenTenantId),{headers:{Accept:'application/json',Authorization:'Bearer '+session.idToken},cache:'no-store',signal:AbortSignal.timeout(20000)});
      const meDeniedData=await readJson(meDenied);
      if(meDenied.status!==403||!isRecord(meDeniedData)||meDeniedData.ok!==false)throw new Error('Identity API did not return HTTP 403 for the forbidden tenant.');
      add('LIVE_CROSS_TENANT_DENIAL','LIVE_CREDENTIAL_INTEGRATION','Explicit cross-tenant denial','PASS','Supabase returned zero rows and identity API returned HTTP 403.');
    }
  }else{
    add('LIVE_CROSS_TENANT_DENIAL','LIVE_CREDENTIAL_INTEGRATION','Explicit cross-tenant denial','SKIPPED','Set RADMUX_TEST_FORBIDDEN_TENANT_ID to an existing tenant UUID not assigned to this test identity.');
  }
  add('LIVE_PREVIEW_END_TO_END','LIVE_CREDENTIAL_INTEGRATION','Firebase → Preview API → Supabase','PASS',refreshed?'Bootstrap, claim refresh retry, /me and live RLS completed.':'Bootstrap, /me and live RLS completed with existing bridge claim.');
 }catch(error){
  add('LIVE_PREVIEW_END_TO_END','LIVE_CREDENTIAL_INTEGRATION','Firebase → Preview API → Supabase','FAIL',error instanceof Error?error.message:'Unexpected live integration failure.');
 }
}

async function run():Promise<void>{
 const root=path.resolve(import.meta.dirname,'..');
 const firestore=[...scan(path.join(root,'src'),/firebase\/firestore/),...scan(path.join(root,'server'),/firebase\/firestore/),...scan(path.join(root,'api'),/firebase\/firestore/)];
 add('ADR_0002_ZERO_FIRESTORE','UNIT_CONTRACT','No Firestore imports',firestore.length?'FAIL':'PASS',firestore.length?firestore.join(', '):'No firebase/firestore imports found.');
 const boundary=scan(path.join(root,'src'),/from\s+['"]([^'"]*\/)?server\/|from\s+['"]@\/server\//);
 add('BROWSER_SERVER_BOUNDARY','UNIT_CONTRACT','Browser/server boundary',boundary.length?'FAIL':'PASS',boundary.length?boundary.join(', '):'No server-only imports under src/.');

 let firebaseConfig:ReturnType<typeof resolvePublicFirebaseWebConfig>|null=null;
 try{
  firebaseConfig=resolvePublicFirebaseWebConfig(process.env as Record<string,string|undefined>);
  add('FIREBASE_PUBLIC_CONFIG','UNIT_CONTRACT','Firebase Web config',firebaseConfig.projectId==='gen-lang-client-0822250250'?'PASS':'BLOCKED','Resolved project ID: '+firebaseConfig.projectId+'.');
 }catch(error){
  add('FIREBASE_PUBLIC_CONFIG','UNIT_CONTRACT','Firebase Web config','BLOCKED',error instanceof Error?error.message:'Firebase web config unavailable.');
 }

 let base:string|null=null;
 const baseValue=process.env.RADMUX_PREVIEW_BASE_URL?.trim()||'';
 if(baseValue){
  try{
   const url=new URL(baseValue);
   if(url.protocol!=='https:'&&url.hostname!=='localhost'&&url.hostname!=='127.0.0.1')throw new Error('Preview URL must use HTTPS.');
   base=url.origin;
  }catch(error){add('LIVE_PREVIEW_URL','LIVE_CREDENTIAL_INTEGRATION','Preview URL validation','FAIL',error instanceof Error?error.message:'Invalid Preview URL.');}
 }else add('LIVE_PREVIEW_URL','LIVE_CREDENTIAL_INTEGRATION','Preview URL validation','SKIPPED','Set RADMUX_PREVIEW_BASE_URL to the exact Vercel Preview URL.');

 if(firebaseConfig&&base){
  try{
   const hostname=new URL(base).hostname;
   const probe=await probeFirebaseProvidersLive({apiKey:process.env.VITE_FIREBASE_API_KEY?.trim()||firebaseConfig.apiKey,projectId:firebaseConfig.projectId,currentHostname:hostname});
   add('LIVE_FIREBASE_AUTHORIZED_DOMAIN','LIVE_PUBLIC_PROBE','Preview hostname in Authorized Domains',probe.currentHostnameAuthorized?'PASS':'BLOCKED',probe.currentHostnameAuthorized?'Preview hostname is authorized.':'Preview hostname is not authorized: '+hostname+'.');
   add('LIVE_FIREBASE_GOOGLE_PROVIDER','LIVE_PUBLIC_PROBE','Firebase Google Sign-In provider',probe.googleProviderStatus==='ACTIVE'?'PASS':'BLOCKED',probe.googleProviderDetail);
   add('LIVE_FIREBASE_EMAIL_PASSWORD_PROVIDER','LIVE_PUBLIC_PROBE','Firebase Email/Password provider',probe.emailPasswordStatus==='ACTIVE'?'PASS':'BLOCKED',probe.emailPasswordDetail);
  }catch(error){add('LIVE_FIREBASE_PUBLIC_PROBES','LIVE_PUBLIC_PROBE','Firebase provider/domain probes','FAIL',error instanceof Error?error.message:'Firebase live probes failed.');}
 }else add('LIVE_FIREBASE_PUBLIC_PROBES','LIVE_PUBLIC_PROBE','Firebase provider/domain probes','SKIPPED','Need a valid Preview URL and Firebase Web config.');

 const supabase=resolvePublicSupabaseBrowserConfig(process.env as Record<string,string|undefined>);
 if(!supabase.configured&&supabase.code==='BLOCKED_INVALID_PUBLIC_KEY')add('LIVE_SUPABASE_PUBLIC_CONFIG','LIVE_CREDENTIAL_INTEGRATION','Supabase public key validation','BLOCKED',supabase.reasonFa);
 const missing:string[]=[];
 if(!base)missing.push('RADMUX_PREVIEW_BASE_URL');
 if(!firebaseConfig)missing.push('Firebase Web config');
 if(!process.env.RADMUX_TEST_FIREBASE_EMAIL?.trim())missing.push('RADMUX_TEST_FIREBASE_EMAIL');
 if(!process.env.RADMUX_TEST_FIREBASE_PASSWORD?.trim())missing.push('RADMUX_TEST_FIREBASE_PASSWORD');
 if(!supabase.configured)missing.push(...supabase.missingKeys);
 if(missing.length){
  gatesMissing=true;
  add('LIVE_CREDENTIAL_GATES','LIVE_CREDENTIAL_INTEGRATION','Live Preview prerequisites','SKIPPED','No live API request attempted. Missing: '+[...new Set(missing)].join(', ')+'.');
 }else if(firebaseConfig&&supabase.configured){
  await live({
   base:base!,apiKey:process.env.VITE_FIREBASE_API_KEY?.trim()||firebaseConfig.apiKey,
   email:process.env.RADMUX_TEST_FIREBASE_EMAIL!.trim(),password:process.env.RADMUX_TEST_FIREBASE_PASSWORD!,
   supabaseUrl:supabase.config.url,publishableKey:supabase.config.publishableKey,
   forbiddenTenantId:process.env.RADMUX_TEST_FORBIDDEN_TENANT_ID?.trim()||undefined,
  });
 }
 console.log('\n=== RADMUX U0-3 / LIVE PREVIEW VERIFICATION MATRIX ===');
 for(const item of checks)console.log('['+item.status+'] ('+item.category+') '+item.id+': '+item.title+'\n       -> '+item.detail);
 console.log('=====================================================');
 const failed=checks.some(item=>item.status==='FAIL'||item.status==='BLOCKED');
 if(failed)process.exitCode=1;
 else if(process.env.RADMUX_LIVE_VERIFY_REQUIRED?.trim()==='1'&&gatesMissing)process.exitCode=2;
}
await run();
