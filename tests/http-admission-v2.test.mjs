/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.LEARNING_LEDGER.C3.PROVIDER_TEST
TAG: DB02.75.ORIGINAL_WRITER.V2.SOURCE_REGRESSION
WHAT: Original JSONL writer, signed Receipt POST, protected qualification and replay.
WHY: Prove exact-byte source behavior before any real runtime activation.
WHO: Source CI; synthetic keys, actor, authority and Storage Matrix fence fixture only.
WHERE: tests/http-admission-v2.test.mjs
WHEN: 2026-12-18
HOW: Real loopback HTTP and existing disk writer in isolated hosted CI.
LICENSE: Original repository terms unchanged.
*/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {once} from 'node:events';
import {createHash,generateKeyPairSync,randomUUID,sign,verify} from 'node:crypto';
import {createLedgerAdmissionService,canonical} from '../src/http-admission-service.mjs';
import {digestLearningEvent,INSTITUTIONAL_SCOPE} from '../src/canonical-learning-inbox.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const h=c=>c.repeat(64),key=()=>generateKeyPairSync('ed25519');
const pub=k=>k.publicKey.export({type:'spki',format:'pem'});
const priv=k=>k.privateKey.export({type:'pkcs8',format:'pem'});
const tenantId='fixture-tenant-001',workerId='fixture-worker-001';
const receiptId=42;
const event={schema:'leeway.learning.verified-technical-outcome.v2',requestId:'12345678-1234-4234-8234-123456789abc',
 outcomeId:'outcome-001',scope:INSTITUTIONAL_SCOPE,executionReceiptSha256:h('1'),receiptChainProofSha256:h('2'),
 executionReceiptIssuerId:'fixture-execution-issuer',receiptChainAuthorityId:'fixture-chain-authority',
 formulaReceiptHash:h('4'),veritasPreReceiptHash:h('5'),veritasPostReceiptHash:h('6'),independentReadbackHash:h('7'),
 sourceRevision:'8'.repeat(40),capabilityId:'capability-001',patternCode:'pattern-001',outcomeState:'VERIFIED_SUCCESS'};
const makeObligation=()=>({schema:'leeway.receipt.learning-obligation.v2',obligationId:'obligation-001',
 requestId:event.requestId,outcomeId:event.outcomeId,scope:event.scope,executionReceiptSha256:event.executionReceiptSha256,
 receiptChainProofSha256:event.receiptChainProofSha256,receiptPayloadSha256:h('3'),
 executionReceiptIssuerId:event.executionReceiptIssuerId,receiptChainAuthorityId:event.receiptChainAuthorityId,
 receiptRecordId:'2e1b04ed-da87-5ea9-86c8-3e4fad89276d',receiptCommitId:'dc603394-9538-57a0-bfea-fefe91859944',
 admissionKey:event.requestId+':'+event.outcomeId+':'+event.receiptChainProofSha256,eventDigest:digestLearningEvent(event),
 commitState:'COMMITTED',origin:'CANONICAL_RECEIPT_AUTHORITY',event:structuredClone(event)});
const signature=(body,k)=>sign(null,Buffer.from(canonical(body)),k.privateKey).toString('base64');
const signed=(body,k)=>({...body,signature:signature(body,k)});
const imprint={actingWorkerId:'fixture',assignedStationGuard:'GUARD_FAMILY_6_CHRONOS_HISTORIAN',
 sentinelTestPath:'tests/http-admission-v2.test.mjs',imprintedRule:'SIGNED_CUSTODY_AND_DURABLE_READBACK'};
const bodyFor=o=>({obligation:structuredClone(o),receiptId,tenantId,workerId});
const listen=async server=>{server.listen(0,'127.0.0.1');await once(server,'listening');};
const stop=server=>server?.listening?new Promise(resolve=>server.close(resolve)):Promise.resolve();

async function fixture(t,{legacy=false,enable=true}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ledger-v2-source-')),storagePath=path.join(root,'ledger.jsonl');
 const r=key(),v=key(),l=key(),a=key(),o=makeObligation();
 const state={obligation:o,auth:true,receipt:true,veritas:true,permission:true,readAuthorization:true,
  staleFence:false,uncertain:false,receiptUnavailable:false,substitute:false,observations:0,legacyWrites:0};
 let server,legacyBytes=Buffer.alloc(0);
 if(legacy){
  const old=signed({schema:'leeway.learning-ledger.admission.v1',admissionId:'ll-'+randomUUID(),
   requestId:'historic-request',bundleSha256:h('a'),receiptId:'historic-receipt',receiptHash:h('b'),
   state:'ADMITTED',admittedAt:new Date().toISOString(),keyId:'fixture-ledger-key',workerBehavioralImprint:imprint},l);
  legacyBytes=Buffer.from(JSON.stringify(old)+'\n');fs.writeFileSync(storagePath,legacyBytes);
 }
 const read=()=>fs.existsSync(storagePath)?fs.readFileSync(storagePath):Buffer.alloc(0);
 // Explicitly synthetic Storage Matrix fixture; anchor survives service-instance restart only.
 let anchor={historySha256:hash(read()),historyByteLength:read().length};
 function receiptResponse(){
  const x=state.obligation;
  return {receipt_id:receiptId,tenant:tenantId,payload_sha256:x.receiptPayloadSha256,durable_readback:true,
   receipt_record_id:x.receiptRecordId,receipt_commit_id:x.receiptCommitId,
   execution_receipt_sha256:state.substitute?x.receiptPayloadSha256:x.executionReceiptSha256,
   receipt_chain_proof_sha256:x.receiptChainProofSha256,execution_receipt_issuer_id:x.executionReceiptIssuerId,
   receipt_chain_authority_id:x.receiptChainAuthorityId,learning_obligation:x,learning_obligation_sha256:hash(canonical(x)),
   admission_verification:{sha256:h('a'),authority_id:'fixture-original-admit',decision_id:'fixture-decision'},
   veritas_attestation:{authority_id:'fixture-veritas',request_id:x.requestId,bundle_sha256:h('b')}};
 }
 const receiptServer=http.createServer(async(q,s)=>{
  try{
   if(q.method!=='POST'||q.url!=='/v1/receipts/read'||state.receiptUnavailable){s.writeHead(503);s.end();return;}
   let bytes='';for await(const chunk of q)bytes+=chunk;
   const input=JSON.parse(bytes),d=input.verification.decision;
   assert.deepEqual(Object.keys(input).sort(),['receipt_id','tenant','verification']);
   assert.equal(q.headers.authorization,undefined);
   assert.equal(input.receipt_id,receiptId);assert.equal(input.tenant,tenantId);
   assert.equal(d.action,'READ_RECEIPT');assert.equal(d.tenant,tenantId);
   assert.equal(d.payload_sha256,state.obligation.receiptPayloadSha256);
   assert(verify(null,Buffer.from(canonical(d)),a.publicKey,Buffer.from(input.verification.signature,'base64')));
   state.observations++;
   s.setHeader('content-type','application/json');s.end(JSON.stringify(receiptResponse()));
  }catch{s.writeHead(403);s.end();}
 });
 await listen(receiptServer);
 const binding={
  storageBindingId:'fixture-storage-matrix-binding',receiptProviderId:'fixture-receipt-provider',
  veritasProviderId:'fixture-veritas-provider',learningProviderId:'fixture-learning-provider',
  receiptReadAuthorizationAuthorityId:'fixture-read-authorizer',receiptReadAuthorizationPublicKeyPem:pub(a),
  async authenticateRequest(x){
   const {authorization,...claims}=x;
   return {...claims,status:'VERIFIED',identityAuthority:'zitadel',issuerTrusted:true,audienceVerified:true,
    revocationChecked:true,workerRoleBound:true,tenantScopeVerified:state.auth&&authorization==='Bearer fixture-token'&&
    x.tenantId===tenantId&&x.workerId===workerId};
  },
  async authorizeReceiptRead(x){
   const decision={version:1,authority_id:'fixture-read-authorizer',decision_id:'decision-'+randomUUID(),
    action:'READ_RECEIPT',issued_at:new Date(Date.now()-100).toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),
    tenant:x.tenantId,receipt_id:x.receiptId,payload_sha256:x.receiptPayloadSha256};
   return {decision,signature:state.readAuthorization?signature(decision,a):Buffer.alloc(64).toString('base64')};
  },
  async verifyReceiptReadback(x){
   const {receiptResponseBytes,receiptReadAuthorization,endpoint,...claims}=x;
   return {...claims,status:'VERIFIED',providerId:'fixture-receipt-provider',transportAuthenticated:state.receipt,
    originalAuthorityAuthenticated:receiptResponseBytes.equals(Buffer.from(JSON.stringify(receiptResponse())))&&
     endpoint.endsWith('/v1/receipts/read'),atomicWithReceipt:true,canonicalChainVerified:true,independentReadbackVerified:true};
  },
  async verifyOutcomeEvidence(x){
   const {event,readOnly,...claims}=x;
   const proof={eventDigest:digestLearningEvent(event),requestId:x.requestId};
   const sig=state.veritas?signature(proof,v):Buffer.alloc(64).toString('base64');
   return {...claims,status:'VERIFIED',providerId:'fixture-veritas-provider',independentVerified:true,
    signatureVerified:verify(null,Buffer.from(canonical(proof)),v.publicKey,Buffer.from(sig,'base64')),
    privacyCleared:true,transferEligible:true,outcomeState:event.outcomeState};
  },
  async verifyLearningPermission(x){
   return {...x,status:'PASS',issuerTrusted:true,scopeGrantVerified:state.permission,workerRoleBound:true,
    standardsRevisionVerified:true,stage:'LG-08',permission:'LEARN_ADMIT_CANONICAL',grantReference:'synthetic-grant-reference'};
  },
  withStorageFence(x,operation){
   assert.equal(x.storageBindingId,'fixture-storage-matrix-binding');
   assert.equal(x.configuredStoragePath,storagePath);
   const epoch='fixture-fence-001';
   const checkpoint=operation({status:'QUALIFIED',storageBindingId:x.storageBindingId,persistentStorageVerified:true,
    exclusiveFenceVerified:!state.staleFence,durablePrefixVerified:true,fenceEpoch:epoch,...anchor});
   anchor={historySha256:checkpoint.historySha256,historyByteLength:checkpoint.historyByteLength};
   return {status:'VERIFIED',storageBindingId:x.storageBindingId,durableCustodyVerified:!state.uncertain,
    fenceEpoch:epoch,...anchor};
  }
 };
 const config={receiptReadbackBaseUrl:'http://127.0.0.1:'+receiptServer.address().port,
  storagePath,receiptPublicKeyPem:pub(r),veritasPublicKeyPem:pub(v),privateKeyPem:priv(l),keyId:'fixture-ledger-key',
  workerBehavioralImprint:imprint};
 const start=async(enabled=enable)=>{server=createLedgerAdmissionService({...config,...(enabled?{v2Bindings:binding}:{})});await listen(server);};
 const close=async()=>stop(server);
 t.after(async()=>{await close();await stop(receiptServer);fs.rmSync(root,{recursive:true,force:true});});
 await start();
 const request=async(operation,body=bodyFor(state.obligation),auth='Bearer fixture-token')=>{
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/v2/ledger/'+operation,
   {method:'POST',headers:{'content-type':'application/json',...(auth===null?{}:{authorization:auth})},
    body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  return {status:res.status,body:await res.json()};
 };
 const legacyGet=async recordId=>fetch('http://127.0.0.1:'+server.address().port+'/v1/ledger/'+recordId);
 const legacyPost=async()=>fetch('http://127.0.0.1:'+server.address().port+'/v1/ledger/admit',
  {method:'POST',headers:{'content-type':'application/json'},body:'{}'});
 const records=()=>read().toString('utf8').split('\n').filter(Boolean).map(JSON.parse);
 return {o,state,request,records,read,legacyBytes,storagePath,close,start,legacyGet,legacyPost,config,binding,l};
}

test('v2 writer signed POST, exact durable readback and actual writer signature',async t=>{
 const f=await fixture(t);
 const absent=await f.request('lookup');assert.equal(absent.status,200);assert.equal(absent.body.status,'NOT_FOUND');
 assert.equal(absent.body.eventDigest,f.o.eventDigest);
 const result=await f.request('admit');assert.equal(result.status,201,JSON.stringify(result));assert.equal(result.body.status,'ADMITTED');
 const found=await f.request('lookup');assert.equal(found.body.status,'FOUND');assert.equal(found.body.recordId,result.body.recordId);
 const observed=await f.request('read',{...bodyFor(f.o),recordId:found.body.recordId});
 assert.equal(observed.body.status,'ADMITTED_VERIFIED');assert.equal(observed.body.readbackSha256,hash(f.read()));
 assert.equal(observed.body.receiptPayloadSha256,f.o.receiptPayloadSha256);
 assert.equal(observed.body.eventDigest,f.o.eventDigest);assert.equal(observed.body.productionAdmissionAuthorized,false);
 assert.equal(Object.hasOwn(observed.body,'receiptHash'),false);
 const {signature,...core}=f.records()[0];
 assert(verify(null,Buffer.from(canonical(core)),f.l.publicKey,Buffer.from(signature,'base64')));
 assert.deepEqual(observed.body.signedRecord,f.records()[0]);
 assert(!f.read().includes(Buffer.from('fixture-token')));
 assert.equal(f.state.observations,4);
});

test('v2 writer refuses default legacy startup and PID recovery mode',async t=>{
 const f=await fixture(t,{enable:false});
 assert.equal((await f.request('admit')).body.error,'LEDGER_V2_HOST_BINDINGS_UNBOUND');
 await f.close();
 assert.throws(()=>createLedgerAdmissionService({...f.config,v2Bindings:f.binding,recoverDeadWriter:true}),
  /LEDGER_V2_PID_RECOVERY_NOT_AUTHORIZED/);
 assert.equal(f.records().length,0);
});

test('v2 writer denies absent, wrong tenant, wrong worker and caller-supplied proof',async t=>{
 const f=await fixture(t);
 assert.equal((await f.request('admit',bodyFor(f.o),null)).body.error,'LEDGER_V2_ZITADEL_AUTHORIZATION_REQUIRED');
 assert.equal((await f.request('lookup',{...bodyFor(f.o),tenantId:'foreign-tenant'})).body.error,'LEDGER_V2_ACTOR_NOT_QUALIFIED');
 assert.equal((await f.request('admit',{...bodyFor(f.o),workerId:'foreign-worker'})).body.error,'LEDGER_V2_ACTOR_NOT_QUALIFIED');
 assert.equal((await f.request('admit',{...bodyFor(f.o),permission:{status:'PASS'}})).body.error,'LEDGER_V2_REQUEST_SCOPE_INVALID');
 assert.equal(f.records().length,0);assert.equal(f.state.observations,0);
});

test('v2 writer rejects invalid Receipt authorization, response substitution and unqualified transport',async t=>{
 const f=await fixture(t);f.state.readAuthorization=false;
 assert.equal((await f.request('admit')).body.error,'LEDGER_V2_RECEIPT_READ_AUTHORIZATION_INVALID');
 f.state.readAuthorization=true;f.state.substitute=true;
 assert.equal((await f.request('admit')).body.error,'LEDGER_V2_RECEIPT_READBACK_MISMATCH');
 f.state.substitute=false;f.state.receipt=false;
 assert.equal((await f.request('admit')).body.error,'LEDGER_V2_RECEIPT_READBACK_UNQUALIFIED');
 assert.equal(f.records().length,0);
});

test('v2 writer invalid independent Veritas signature and missing LG-08 cannot append',async t=>{
 const f=await fixture(t);f.state.veritas=false;
 assert.equal((await f.request('admit')).body.error,'LEDGER_V2_VERITAS_NOT_QUALIFIED');
 f.state.veritas=true;f.state.permission=false;
 assert.equal((await f.request('admit')).body.error,'LEDGER_V2_LEARNING_PERMISSION_NOT_QUALIFIED');
 assert.equal(f.records().length,0);
});

test('v2 writer concurrent replay creates exactly one canonical signed line',async t=>{
 const f=await fixture(t);
 const all=await Promise.all([f.request('admit'),f.request('admit')]);
 assert.deepEqual(all.map(x=>x.status).sort(),[200,201]);
 assert.equal(all[0].body.recordId,all[1].body.recordId);assert.equal(f.records().length,1);
 const prior=Buffer.from(f.read());
 const changed=structuredClone(f.o);changed.event.patternCode='changed-pattern';changed.eventDigest=digestLearningEvent(changed.event);
 f.state.obligation=changed;
 const conflict=await f.request('admit');assert.equal(conflict.status,409);
 assert.equal(conflict.body.status,'CONFLICT');assert(f.read().equals(prior));
});

test('v2 writer lost admission response reconciles after restart without another append',async t=>{
 const f=await fixture(t);f.state.uncertain=true;
 assert.equal((await f.request('admit')).body.error,'LEDGER_V2_STORAGE_COMMIT_UNCERTAIN');
 assert.equal(f.records().length,1);
 const bytes=Buffer.from(f.read()),recordId=f.records()[0].admissionId;
 f.state.uncertain=false;await f.close();await f.start();
 const found=await f.request('lookup');assert.equal(found.body.recordId,recordId);
 const read=await f.request('read',{...bodyFor(f.o),recordId});
 assert.equal(read.body.readbackSha256,hash(bytes));assert.equal(read.body.durableReadbackVerified,true);
 assert.equal((await f.request('admit')).body.status,'ALREADY_ADMITTED');assert(f.read().equals(bytes));
});

test('v2 writer unavailable Receipt, stale custody fence and changed prefix fail closed',async t=>{
 const f=await fixture(t);f.state.receiptUnavailable=true;
 assert.equal((await f.request('admit')).body.error,'LEDGER_RECEIPT_READBACK_UNAVAILABLE');
 f.state.receiptUnavailable=false;f.state.staleFence=true;
 assert.equal((await f.request('admit')).body.error,'LEDGER_V2_STORAGE_FENCE_UNQUALIFIED');
 assert.equal(f.records().length,0);
 f.state.staleFence=false;assert.equal((await f.request('admit')).status,201);
 fs.appendFileSync(f.storagePath,'corrupt');
 assert.equal((await f.request('lookup')).body.error,'LEDGER_V2_STORAGE_PREFIX_UNVERIFIED');
});

test('v2 writer preserves v1 historic bytes and denies legacy write/read bypass after restart',async t=>{
 const f=await fixture(t,{legacy:true});
 const result=await f.request('admit');assert.equal(result.status,201,JSON.stringify(result));
 assert(f.read().subarray(0,f.legacyBytes.length).equals(f.legacyBytes));
 assert.equal(f.records().length,2);
 assert.equal((await f.legacyGet(result.body.recordId)).status,404);
 assert.equal((await f.legacyPost()).status,403);
 const exactBytes=Buffer.from(f.read());
 await f.close();await f.start(false);
 assert.equal((await f.legacyGet(result.body.recordId)).status,404);
 assert.equal((await f.legacyPost()).status,403);
 assert.equal((await f.request('admit')).body.error,'LEDGER_V2_HOST_BINDINGS_UNBOUND');
 assert(f.read().equals(exactBytes));
});

test('v2 writer invalid Formula/event digest cannot reach Receipt or append',async t=>{
 const f=await fixture(t);
 const altered=structuredClone(f.o);altered.event.formulaReceiptHash=h('f');
 assert.equal((await f.request('admit',bodyFor(altered))).body.error,'LEDGER_V2_OBLIGATION_INVALID');
 assert.equal(f.state.observations,0);assert.equal(f.records().length,0);
});
