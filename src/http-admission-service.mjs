/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.LEARNING_LEDGER.G3_G4_PROVIDER
TAG: DB02.67.ORIGINAL_PROVIDER.REPLAY_COMMIT_GUARD
DB02.67: 2026-12-18, Creator-directed review-only amendment by Paul, outside engineering support.
DB02.75: Additive v2 writer and protected signed Receipt POST; same original append-only custody.
LICENSE: Original repository terms unchanged; no new license asserted.
WHO: Learning Ledger custodian and GUARD_FAMILY_6_CHRONOS_HISTORIAN.
WHAT: Signed admission with durable restart readback and custody verification.
WHEN: 2026-11-15.
WHERE: src/http-admission-service.mjs.
HOW: Pinned dual signatures, live Receipt GET, request replay reservation and fsync.
WHY: Repair volatile readback and unverified ADMITTED status in the earlier provider.
*/
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';
import {randomUUID,createHash,createPublicKey,createPrivateKey,sign,verify} from 'node:crypto';
import {prepareV2Bindings,qualifyV2,v2Context,sameScope,exact,id,digest,shaBytes} from './c3-provider-v2-qualification.mjs';
const V2_RECORD='leeway.learning-ledger.admission.v2';
const V2_ROUTES=new Map([['/v2/ledger/admit','admit'],['/v2/ledger/lookup','lookup'],['/v2/ledger/read','read']]);
const v2RecordKeys=['schema','admissionId','state','obligation','tenantId','workerId','receiptId',
 'obligationSha256','receiptReadbackSha256','receiptAdmissionSha256','learningGrantReference',
 'admittedAt','keyId','workerBehavioralImprint','signature'];
export const canonical=x=>Array.isArray(x)?`[${x.map(canonical).join(',')}]`:x&&typeof x==='object'?`{${Object.keys(x).sort().map(k=>`${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}`:JSON.stringify(x);
const hash=x=>createHash('sha256').update(canonical(x)).digest('hex');
const send=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body));};
function signed(record,key){const{signature,...body}=record||{};if(typeof signature!=='string'||Buffer.from(signature,'base64').length!==64||!verify(null,Buffer.from(canonical(body)),key,Buffer.from(signature,'base64')))throw Error('LEDGER_SIGNATURE_INVALID');}
function url(value){const u=new URL(value);if(u.username||u.password||u.search||u.hash||!(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))throw Error('LEDGER_RECEIPT_BINDING_INVALID');return u;}
export function createLedgerAdmissionService({receiptReadbackBaseUrl,storagePath,receiptPublicKeyPem,veritasPublicKeyPem,privateKeyPem,keyId='leeway-ledger-local-ed25519-v1',workerBehavioralImprint,recoverDeadWriter=false,v2Bindings}={}){
 const base=url(receiptReadbackBaseUrl),receiptKey=createPublicKey(receiptPublicKeyPem),veritasKey=createPublicKey(veritasPublicKeyPem),privateKey=createPrivateKey(privateKeyPem),publicKey=createPublicKey(privateKey);
 if([receiptKey,veritasKey,privateKey].some(k=>k.asymmetricKeyType!=='ed25519'))throw Error('LEDGER_KEY_TYPE_INVALID');
 const v2=prepareV2Bindings(v2Bindings,[receiptKey,veritasKey,publicKey]);
 if(v2&&recoverDeadWriter)throw Error('LEDGER_V2_PID_RECOVERY_NOT_AUTHORIZED');
 if(!path.isAbsolute(storagePath||''))throw Error('LEDGER_ABSOLUTE_STORAGE_REQUIRED');
 if(!workerBehavioralImprint||!['actingWorkerId','assignedStationGuard','sentinelTestPath','imprintedRule'].every(k=>typeof workerBehavioralImprint[k]==='string'&&workerBehavioralImprint[k].trim()&&workerBehavioralImprint[k].length<=512))throw Error('LEDGER_WORKER_IMPRINT_REQUIRED');
 const imprint=structuredClone(workerBehavioralImprint),records=new Map(),requests=new Set(),receiptIds=new Set(),bundles=new Set(),pending=new Set();
 // Derived indexes rebuilt from the SAME signer-verified JSONL, never a second store.
 const byKey=new Map(),byRecord=new Set(),byCommit=new Set(),byObligation=new Set(),byReceipt=new Set(),v2Requests=new Set();
 let knownHistory=Buffer.alloc(0);
 const receiptKeyFor=ctx=>JSON.stringify([ctx.tenantId,ctx.receiptId]);
 fs.mkdirSync(path.dirname(storagePath),{recursive:true});const lockPath=`${storagePath}.lock`;
 const acquire=()=>{
  try{return fs.openSync(lockPath,'wx',0o600);}catch(e){if(e.code!=='EEXIST'||!recoverDeadWriter)throw e;}
  const recovery=fs.openSync(`${lockPath}.recovery`,'wx',0o600);
  try{
   const owner=Number(fs.readFileSync(lockPath,'utf8'));if(!Number.isSafeInteger(owner)||owner<=0)throw Error('LEDGER_WRITER_LOCK_INVALID');
   try{process.kill(owner,0);throw Error('LEDGER_WRITER_STILL_ACTIVE');}catch(e){if(e.code!=='ESRCH')throw e;}
   fs.renameSync(lockPath,`${lockPath}.retired-${randomUUID()}`);
   return fs.openSync(lockPath,'wx',0o600);
  }finally{fs.closeSync(recovery);fs.unlinkSync(`${lockPath}.recovery`);}
 };
 const lock=acquire();fs.writeFileSync(lock,String(process.pid));fs.fsyncSync(lock);
 let released=false;
 const release=()=>{if(released)return;released=true;fs.closeSync(lock);fs.unlinkSync(lockPath);};
 const acceptRecord=(record,line)=>{
  signed(record,publicKey);
  if(record.schema===V2_RECORD){
   if(!exact(record,v2RecordKeys)||record.state!=='ADMITTED'||!/^ll-[a-f0-9-]{36}$/i.test(record.admissionId||'')||
      record.keyId!==keyId||!Number.isFinite(Date.parse(record.admittedAt))||
      !id(record.learningGrantReference)||!digest(record.receiptReadbackSha256)||!digest(record.receiptAdmissionSha256)||
      !record.workerBehavioralImprint||!line)throw Error('LEDGER_V2_STORED_RECORD_INVALID');
   const ctx=v2Context({obligation:record.obligation,tenantId:record.tenantId,workerId:record.workerId,receiptId:record.receiptId},'lookup');
   if(record.obligationSha256!==ctx.obligationSha256||records.has(record.admissionId)||byKey.has(ctx.admissionKey)||
      byRecord.has(ctx.receiptRecordId)||byCommit.has(ctx.receiptCommitId)||byObligation.has(ctx.obligationId)||
      byReceipt.has(receiptKeyFor(ctx))||requests.has(ctx.requestId))throw Error('LEDGER_V2_STORED_CONFLICT');
   const entry={record,ctx,lineSha256:shaBytes(line)};
   records.set(record.admissionId,record);byKey.set(ctx.admissionKey,entry);
   byRecord.add(ctx.receiptRecordId);byCommit.add(ctx.receiptCommitId);byObligation.add(ctx.obligationId);
   byReceipt.add(receiptKeyFor(ctx));v2Requests.add(ctx.requestId);
   return;
  }
  if(record.schema!=='leeway.learning-ledger.admission.v1'||record.state!=='ADMITTED'||!record.requestId||!record.receiptId||!record.workerBehavioralImprint||requests.has(record.requestId)||receiptIds.has(record.receiptId)||bundles.has(record.bundleSha256)||records.has(record.admissionId)||v2Requests.has(record.requestId))throw Error('LEDGER_STORED_RECORD_INVALID');
  records.set(record.admissionId,record);requests.add(record.requestId);receiptIds.add(record.receiptId);bundles.add(record.bundleSha256);
 };
 function readHistory(){
  try{return fs.readFileSync(storagePath);}
  catch(e){if(e.code==='ENOENT')return Buffer.alloc(0);throw e;}
 }
 function loadHistory(bytes){
  if(bytes.length&&bytes.at(-1)!==10)throw Error('LEDGER_PARTIAL_RECORD');
  if(bytes.length<knownHistory.length||!bytes.subarray(0,knownHistory.length).equals(knownHistory))
   throw Error('LEDGER_HISTORY_PREFIX_CHANGED');
  // Decode exactly once. Reject invalid UTF-8 rather than hashing replacement characters.
  const content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  for(const index of [records,requests,receiptIds,bundles,byKey,byRecord,byCommit,byObligation,byReceipt,v2Requests])index.clear();
  for(const line of content.split('\n').filter(Boolean))acceptRecord(JSON.parse(line),Buffer.from(line+'\n','utf8'));
  knownHistory=Buffer.from(bytes);
 }
 // The host Storage Matrix must hold the exclusive durable fence THROUGH the
 // synchronous operation and qualify the resulting exact history. A PID/local
 // lock alone cannot authorize v2. These are integration seams, not a fence issuer.
 function fenced(operation,ctx,work){
  if(!v2||released)throw Error('LEDGER_V2_STORAGE_FENCE_UNBOUND');
  let active=true,called=false,startedWork=false,completed;
  let proof;
  try{
   proof=v2.withStorageFence({operation,storageBindingId:v2.storageBindingId,
     configuredStoragePath:storagePath,...(ctx||{})},gate=>{
    if(!active||called||released)throw Error('LEDGER_V2_STORAGE_FENCE_CALLBACK_INVALID');
    called=true;
    if(gate?.status!=='QUALIFIED'||gate.storageBindingId!==v2.storageBindingId||
       gate.persistentStorageVerified!==true||gate.exclusiveFenceVerified!==true||gate.durablePrefixVerified!==true||
       !id(gate.fenceEpoch)||!digest(gate.historySha256)||!Number.isSafeInteger(gate.historyByteLength)||gate.historyByteLength<0)
     throw Error('LEDGER_V2_STORAGE_FENCE_UNQUALIFIED');
    const before=readHistory();
    if(gate.historySha256!==shaBytes(before)||gate.historyByteLength!==before.length)
     throw Error('LEDGER_V2_STORAGE_PREFIX_UNVERIFIED');
    loadHistory(before);
    startedWork=true;
    const result=work();
    const after=readHistory();
    loadHistory(after);
    completed={result,fenceEpoch:gate.fenceEpoch,historySha256:shaBytes(after),historyByteLength:after.length};
    // The original host fence must commit the resulting custody checkpoint.
    return {historySha256:completed.historySha256,historyByteLength:completed.historyByteLength,fenceEpoch:gate.fenceEpoch};
   });
  }catch(e){
   if(startedWork&&operation==='admit')throw Error('LEDGER_V2_STORAGE_COMMIT_UNCERTAIN',{cause:e});
   throw e;
  }finally{active=false;}
  if(!completed||proof?.status!=='VERIFIED'||proof.storageBindingId!==v2.storageBindingId||
     proof.durableCustodyVerified!==true||proof.fenceEpoch!==completed.fenceEpoch||
     proof.historySha256!==completed.historySha256||proof.historyByteLength!==completed.historyByteLength)
   throw Error('LEDGER_V2_STORAGE_COMMIT_UNCERTAIN');
  return completed.result;
 }
 function appendOriginal(admission){
  const wasPresent=fs.existsSync(storagePath);
  const line=Buffer.from(JSON.stringify(admission)+'\n','utf8');
  const fd=fs.openSync(storagePath,'a',0o600);
  try{fs.writeFileSync(fd,line);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  if(!wasPresent){
   const directory=fs.openSync(path.dirname(storagePath),'r');
   try{fs.fsyncSync(directory);}finally{fs.closeSync(directory);}
  }
  // The exact signed line, not invocation-local state, is the readback.
  const bytes=readHistory();
  if(!bytes.equals(Buffer.concat([knownHistory,line])))throw Error('LEDGER_V2_APPEND_READBACK_UNCERTAIN');
  loadHistory(bytes);
  return byKey.get(admission.obligation.admissionKey);
 }
 const collision=ctx=>byRecord.has(ctx.receiptRecordId)||byCommit.has(ctx.receiptCommitId)||
    byObligation.has(ctx.obligationId)||byReceipt.has(receiptKeyFor(ctx))||requests.has(ctx.requestId);
 const observedRecord=entry=>({status:'ADMITTED_VERIFIED',authority:'leeway-learning-ledger',
  durableReadbackVerified:true,recordId:entry.record.admissionId,readbackSha256:entry.lineSha256,
  ...entry.ctx,...Object.fromEntries(Object.entries(entry.record.obligation.event).filter(([k])=>k!=='schema')),
  signedRecord:entry.record,productionAdmissionAuthorized:false});
 function performV2(operation,body,qualification){
  const {ctx}=qualification;
  const prior=byKey.get(ctx.admissionKey);
  if(prior&&(!sameScope(prior.ctx,ctx)||canonical(prior.record.obligation)!==canonical(body.obligation)))
   return {httpStatus:409,body:{status:'CONFLICT',error:'LEDGER_V2_ADMISSION_KEY_CONFLICT'}};
  if(!prior&&collision(ctx))
   return {httpStatus:409,body:{status:'CONFLICT',error:'LEDGER_V2_RECEIPT_IDENTITY_CONFLICT'}};
  if(operation==='lookup')
   return {httpStatus:200,body:prior?{...ctx,status:'FOUND',recordId:prior.record.admissionId}:{...ctx,status:'NOT_FOUND'}};
  if(operation==='read'){
   if(!prior||prior.record.admissionId!==body.recordId)return {httpStatus:404,body:{error:'LEDGER_ADMISSION_NOT_FOUND'}};
   return {httpStatus:200,body:observedRecord(prior)};
  }
  if(prior)return {httpStatus:200,body:{status:'ALREADY_ADMITTED',recordId:prior.record.admissionId,eventDigest:ctx.eventDigest}};
  const core={schema:V2_RECORD,admissionId:'ll-'+randomUUID(),state:'ADMITTED',
   obligation:structuredClone(body.obligation),tenantId:ctx.tenantId,workerId:ctx.workerId,receiptId:ctx.receiptId,
   obligationSha256:ctx.obligationSha256,receiptReadbackSha256:qualification.receiptReadbackSha256,
   receiptAdmissionSha256:qualification.receiptAdmissionSha256,learningGrantReference:qualification.grantReference,
   admittedAt:new Date().toISOString(),keyId,workerBehavioralImprint:imprint};
  const admission={...core,signature:sign(null,Buffer.from(canonical(core)),privateKey).toString('base64')};
  const entry=appendOriginal(admission);
  if(!entry||entry.record.admissionId!==core.admissionId||entry.lineSha256!==shaBytes(Buffer.from(JSON.stringify(admission)+'\n')))
   throw Error('LEDGER_V2_APPEND_READBACK_UNCERTAIN');
  return {httpStatus:201,body:{status:'ADMITTED',recordId:core.admissionId,eventDigest:ctx.eventDigest}};
 }
 try{
  if(v2)fenced('startup',null,()=>null);
  else loadHistory(readHistory());
 }catch(e){release();throw e;}
 const server=http.createServer(async(req,res)=>{
  if(req.headers.origin)return send(res,403,{error:'LEDGER_BROWSER_DENIED'});
  if(req.method==='GET'&&req.url==='/v1/ledger/public-key')return send(res,200,{keyId,publicKeySpki:publicKey.export({type:'spki',format:'pem'})});
  if(req.method==='GET'&&/^\/v1\/ledger\/ll-[a-f0-9-]{36}$/i.test(req.url)){
   const record=records.get(req.url.split('/').pop());
   return (!v2&&record?.schema==='leeway.learning-ledger.admission.v1')?send(res,200,record):send(res,404,{error:'LEDGER_ADMISSION_NOT_FOUND'});
  }
  const v2Operation=V2_ROUTES.get(req.url);
  if(req.method==='POST'&&v2Operation){
   if(!v2)return send(res,503,{error:'LEDGER_V2_HOST_BINDINGS_UNBOUND'});
   try{
    if(!String(req.headers['content-type']).startsWith('application/json'))throw Error('LEDGER_JSON_REQUIRED');
    const chunks=[];let size=0;for await(const b of req){size+=b.length;if(size>262144)throw Error('LEDGER_BODY_TOO_LARGE');chunks.push(b);}
    const body=JSON.parse(Buffer.concat(chunks));
    const proof=await qualifyV2({binding:v2,base,body,operation:v2Operation,authorization:req.headers.authorization});
    const result=fenced(v2Operation,proof.ctx,()=>performV2(v2Operation,body,proof));
    return send(res,result.httpStatus,result.body);
   }catch(e){
    const code=/^[A-Z][A-Z0-9_]+$/.test(e.message)?e.message:'LEDGER_V2_OPERATION_UNVERIFIED';
    const uncertain=/STORAGE_|APPEND_READBACK|HISTORY_PREFIX|PARTIAL_RECORD|STORED_/.test(code);
    return send(res,uncertain?503:403,{error:code});
   }
  }
  if(req.method!=='POST'||req.url!=='/v1/ledger/admit')return send(res,404,{error:'LEDGER_ROUTE_NOT_FOUND'});
  // Legacy diagnostics cannot bypass protected v2 fenced writer custody, even after restart.
  if(v2||byKey.size)return send(res,403,{error:'LEDGER_LEGACY_WRITE_DENIED_IN_V2_CUSTODY'});
  let reservation;
  try{
   if(!String(req.headers['content-type']).startsWith('application/json'))throw Error('LEDGER_JSON_REQUIRED');
   const chunks=[];let size=0;for await(const b of req){size+=b.length;if(size>262144)throw Error('LEDGER_BODY_TOO_LARGE');chunks.push(b);}
   const{evidenceBundle:bundle,receipt}=JSON.parse(Buffer.concat(chunks));
   const{bundleSha256,...body}=bundle||{};
   if(bundle?.schema!=='leeway.g3-evidence-bundle.v1'||!bundle.requestId||hash(body)!==bundleSha256||receipt?.requestId!==bundle.requestId||receipt?.bundleSha256!==bundleSha256||!/^ra-[a-f0-9-]{36}$/i.test(receipt?.receiptId||''))throw Error('LEDGER_REQUEST_BINDING_INVALID');
   if(requests.has(bundle.requestId)||receiptIds.has(receipt.receiptId)||bundles.has(bundleSha256)||pending.has(bundle.requestId))return send(res,409,{error:'LEDGER_REPLAY_REJECTED'});
   reservation=bundle.requestId;pending.add(reservation);
   const rb=await fetch(new URL(`/v1/receipts/${receipt.receiptId}`,base),{redirect:'error',signal:AbortSignal.timeout(5000)});if(!rb.ok)throw Error('LEDGER_RECEIPT_READBACK_UNAVAILABLE');
   const raw=await rb.text();if(Buffer.byteLength(raw)>524288)throw Error('LEDGER_READBACK_TOO_LARGE');const observed=JSON.parse(raw);
   if(canonical(observed)!==canonical(receipt))throw Error('LEDGER_RECEIPT_READBACK_MISMATCH');
   signed(observed,receiptKey);
   const{signature,receiptHash,...receiptBody}=observed;
   if(observed.schema!=='leeway.receipt-authority.receipt.v1'||hash(receiptBody)!==receiptHash)throw Error('LEDGER_RECEIPT_HASH_INVALID');
   const attestation=observed.veritasAttestation;signed(attestation,veritasKey);
   if(attestation.schema!=='leeway.veritas.attestation.v1'||attestation.verdict!=='PASS'||attestation.requestId!==bundle.requestId||attestation.bundleSha256!==bundleSha256||hash(attestation)!==observed.veritasAttestationSha256)throw Error('LEDGER_VERITAS_BINDING_INVALID');
   // Receipt readback awaited network I/O; distinct requests may have raced for
   // one receipt identity. Recheck every durable uniqueness index before the
   // synchronous append/fsync/index update, with no intervening await.
   if(requests.has(bundle.requestId)||receiptIds.has(receipt.receiptId)||bundles.has(bundleSha256))return send(res,409,{error:'LEDGER_REPLAY_REJECTED'});
   const core={schema:'leeway.learning-ledger.admission.v1',admissionId:`ll-${randomUUID()}`,requestId:bundle.requestId,bundleSha256,receiptId:receipt.receiptId,receiptHash,state:'ADMITTED',admittedAt:new Date().toISOString(),keyId,workerBehavioralImprint:imprint};
   const admission={...core,signature:sign(null,Buffer.from(canonical(core)),privateKey).toString('base64')};
   const fd=fs.openSync(storagePath,'a',0o600);try{fs.writeFileSync(fd,JSON.stringify(admission)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
   acceptRecord(admission);return send(res,201,admission);
  }catch(e){return send(res,422,{error:/^[A-Z][A-Z0-9_]+$/.test(e.message)?e.message:'LEDGER_ADMISSION_REJECTED'});}
  finally{if(reservation)pending.delete(reservation);}
 });server.requestTimeout=15000;server.once('close',release);server.once('error',release);return server;
}
