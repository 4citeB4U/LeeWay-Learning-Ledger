/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.LEARNING_LEDGER.G3_G4_PROVIDER_TEST
TAG: DB02.67.ORIGINAL_PROVIDER.CONCURRENT_REPLAY_TEST
WHAT: Preserve the original regression and exercise a concurrent receipt identity conflict.
WHY: Refuse a second append before persistent history is corrupted.
WHO: Paul, Creator-directed outside support; synthetic engineering fixtures only.
WHERE: tests/http-admission-service.test.mjs
WHEN: 2026-12-18
HOW: Gate two real HTTP readbacks, inspect the original JSONL, restart and read back the winner.
LICENSE: Original repository terms unchanged; no new license asserted.
WHO: Chronos guard. WHAT: Ledger signature and recovery regression. WHEN: 2026-11-15. WHERE: tests. HOW: Real HTTP, signed fixtures and process-instance restart. WHY: Prevent admission amnesia. */
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';import {once} from 'node:events';import {createHash,generateKeyPairSync,randomUUID,sign,verify} from 'node:crypto';
import {createLedgerAdmissionService,canonical} from '../src/http-admission-service.mjs';
const hash=x=>createHash('sha256').update(canonical(x)).digest('hex');const key=()=>generateKeyPairSync('ed25519');
const signed=(x,k)=>({...x,signature:sign(null,Buffer.from(canonical(x)),k).toString('base64')});
test('signed admission survives restart; dual-key, request, replay and corrupted history checks',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ledger-guard-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const v=key(),r=key(),l=key();let observed;
 const receiptServer=http.createServer((q,s)=>s.end(JSON.stringify(observed)));receiptServer.listen(0,'127.0.0.1');await once(receiptServer,'listening');t.after(()=>receiptServer.close());
 const config={receiptReadbackBaseUrl:`http://127.0.0.1:${receiptServer.address().port}`,storagePath:path.join(root,'ledger.jsonl'),receiptPublicKeyPem:r.publicKey.export({type:'spki',format:'pem'}),veritasPublicKeyPem:v.publicKey.export({type:'spki',format:'pem'}),privateKeyPem:l.privateKey.export({type:'pkcs8',format:'pem'}),workerBehavioralImprint:{actingWorkerId:'test',assignedStationGuard:'GUARD_FAMILY_6_CHRONOS_HISTORIAN',sentinelTestPath:'tests/http-admission-service.test.mjs',imprintedRule:'SIGNED_CUSTODY_AND_DURABLE_READBACK'}};
 let server;const start=async()=>{server=createLedgerAdmissionService(config);server.listen(0,'127.0.0.1');await once(server,'listening');};const stop=()=>new Promise(resolve=>server.close(resolve));await start();t.after(()=>server.close());
 const make=()=>{const body={schema:'leeway.g3-evidence-bundle.v1',requestId:randomUUID(),producer:'test'};const bundle={...body,bundleSha256:hash(body)};const attestation=signed({schema:'leeway.veritas.attestation.v1',requestId:bundle.requestId,bundleSha256:bundle.bundleSha256,verdict:'PASS'},v.privateKey);const receiptBody={schema:'leeway.receipt-authority.receipt.v1',receiptId:`ra-${randomUUID()}`,requestId:bundle.requestId,bundleSha256:bundle.bundleSha256,veritasAttestation:attestation,veritasAttestationSha256:hash(attestation)};const receipt=signed({...receiptBody,receiptHash:hash(receiptBody)},r.privateKey);return{evidenceBundle:bundle,receipt};};
 const post=async input=>{observed=input.receipt;const response=await fetch(`http://127.0.0.1:${server.address().port}/v1/ledger/admit`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});return{status:response.status,body:await response.json()};};
 assert.throws(()=>createLedgerAdmissionService({...config,recoverDeadWriter:true}),/LEDGER_WRITER_STILL_ACTIVE/);
 const valid=make(),created=await post(valid);assert.equal(created.status,201);const{signature,...core}=created.body;assert(verify(null,Buffer.from(canonical(core)),l.publicKey,Buffer.from(signature,'base64')));assert.equal(core.workerBehavioralImprint.assignedStationGuard,config.workerBehavioralImprint.assignedStationGuard);
 await stop();await start();const readback=await(await fetch(`http://127.0.0.1:${server.address().port}/v1/ledger/${core.admissionId}`)).json();assert.deepEqual(readback,created.body);assert.equal((await post(valid)).status,409);
 const wrong=make();wrong.receipt.signature=Buffer.alloc(64).toString('base64');assert.equal((await post(wrong)).body.error,'LEDGER_SIGNATURE_INVALID');
 const mismatch=make();mismatch.receipt.requestId=randomUUID();assert.equal((await post(mismatch)).body.error,'LEDGER_REQUEST_BINDING_INVALID');
 const badVeritas=make();const altered={...badVeritas.receipt.veritasAttestation,signature:Buffer.alloc(64).toString('base64')};const{signature:old,receiptHash:oldHash,...rb}=badVeritas.receipt;const body={...rb,veritasAttestation:altered,veritasAttestationSha256:hash(altered)};badVeritas.receipt=signed({...body,receiptHash:hash(body)},r.privateKey);assert.equal((await post(badVeritas)).body.error,'LEDGER_SIGNATURE_INVALID');
 await stop();fs.appendFileSync(config.storagePath,'{"partial":');assert.throws(()=>createLedgerAdmissionService(config),/LEDGER_PARTIAL_RECORD/);assert.equal(fs.existsSync(config.storagePath+'.lock'),false);
});

 
test('concurrent signed conflicting receipt identities cannot corrupt durable history', {timeout:15000}, async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ledger-conflict-'));
 const v=key(),r=key(),l=key(),receiptId='ra-'+randomUUID();
 const make=()=>{
  const body={schema:'leeway.g3-evidence-bundle.v1',requestId:randomUUID(),producer:'test'};
  const bundle={...body,bundleSha256:hash(body)};
  const attestation=signed({schema:'leeway.veritas.attestation.v1',requestId:bundle.requestId,bundleSha256:bundle.bundleSha256,verdict:'PASS'},v.privateKey);
  const receiptBody={schema:'leeway.receipt-authority.receipt.v1',receiptId,requestId:bundle.requestId,bundleSha256:bundle.bundleSha256,veritasAttestation:attestation,veritasAttestationSha256:hash(attestation)};
  return {evidenceBundle:bundle,receipt:signed({...receiptBody,receiptHash:hash(receiptBody)},r.privateKey)};
 };
 const submissions=[make(),make()];
 let firstResolve;
 const firstRead=new Promise(resolve=>{firstResolve=resolve;});
 const waiting=[];
 // Synthetic inconsistent issuer responses deliberately exercise the writer's own uniqueness invariant.
 const receiptServer=http.createServer((q,s)=>{
  if(q.method!=='GET'||q.url!=='/v1/receipts/'+receiptId){s.writeHead(404);s.end();return;}
  const i=waiting.length;
  if(i>=2){s.writeHead(409);s.end();return;}
  waiting.push(s);
  if(i===0)firstResolve();
  if(waiting.length===2)for(let n=0;n<2;n++)waiting[n].end(JSON.stringify(submissions[n].receipt));
 });
 receiptServer.listen(0,'127.0.0.1');await once(receiptServer,'listening');
 const config={receiptReadbackBaseUrl:'http://127.0.0.1:'+receiptServer.address().port,storagePath:path.join(root,'ledger.jsonl'),receiptPublicKeyPem:r.publicKey.export({type:'spki',format:'pem'}),veritasPublicKeyPem:v.publicKey.export({type:'spki',format:'pem'}),privateKeyPem:l.privateKey.export({type:'pkcs8',format:'pem'}),workerBehavioralImprint:{actingWorkerId:'test',assignedStationGuard:'GUARD_FAMILY_6_CHRONOS_HISTORIAN',sentinelTestPath:'tests/http-admission-service.test.mjs',imprintedRule:'SIGNED_CUSTODY_AND_DURABLE_READBACK'}};
 let server;
 const start=async()=>{server=createLedgerAdmissionService(config);server.listen(0,'127.0.0.1');await once(server,'listening');};
 const stop=async()=>{if(server?.listening)await new Promise(resolve=>server.close(resolve));};
 t.after(async()=>{for(const response of waiting)if(!response.writableEnded)response.end();await stop();await new Promise(resolve=>receiptServer.close(resolve));fs.rmSync(root,{recursive:true,force:true});});
 await start();
 const post=async input=>{const response=await fetch('http://127.0.0.1:'+server.address().port+'/v1/ledger/admit',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(8000)});return {status:response.status,body:await response.json()};};
 const first=post(submissions[0]);await firstRead;const second=post(submissions[1]);
 const results=await Promise.all([first,second]);
 assert.deepEqual(results.map(x=>x.status).sort((a,b)=>a-b),[201,409]);
 assert.equal(results.find(x=>x.status===409).body.error,'LEDGER_REPLAY_REJECTED');
 const winner=results.find(x=>x.status===201).body;
 const records=fs.readFileSync(config.storagePath,'utf8').trim().split('\n').map(JSON.parse);
 assert.deepEqual(records,[winner]);
 await stop();await start();
 const response=await fetch('http://127.0.0.1:'+server.address().port+'/v1/ledger/'+winner.admissionId);
 assert.equal(response.status,200);assert.deepEqual(await response.json(),winner);
 assert.equal((await post(submissions.find(s=>s.evidenceBundle.requestId===winner.requestId))).status,409);
 assert.deepEqual(fs.readFileSync(config.storagePath,'utf8').trim().split('\n').map(JSON.parse),[winner]);
});
