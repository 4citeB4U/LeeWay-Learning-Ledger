/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.LEARNING_LEDGER.C3.PROVIDER
TAG: DB02.75.ORIGINAL_WRITER.V2.QUALIFICATION
WHAT: Bind original Receipt signed POST readback, independent Veritas and LG-08.
WHY: Never allow request fields to impersonate protected authority.
WHO: Paul outside engineering support; original authorities retain ownership.
WHERE: src/c3-provider-v2-qualification.mjs
WHEN: 2026-12-18
HOW: Exact v2 scope, host-injected protected verifiers and Ed25519 read authorization.
AUTHORITY: Source integration candidate, not a signer, new authority or production grant.
LICENSE: Original repository terms unchanged.
*/
import {createHash,createPublicKey,verify} from 'node:crypto';
import {assessCommittedObligation,receiptIdentityClaims,receiptIdentityMatches,
 LEARNING_OBLIGATION_SCHEMA_V2,INSTITUTIONAL_SCOPE} from './canonical-learning-inbox.mjs';

const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export const id=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{2,159}$/.test(x);
export const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export const shaBytes=x=>createHash('sha256').update(x).digest('hex');
const matches=(x,y)=>object(x)&&Object.entries(y).every(([k,v])=>Object.hasOwn(x,k)&&x[k]===v);
const sorted=x=>Array.isArray(x)?x.map(sorted):object(x)?
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,sorted(x[k])])):x;
const canonical=x=>JSON.stringify(sorted(x));
export const obligationDigest=o=>shaBytes(canonical(o));
const roles=['authenticateRequest','authorizeReceiptRead','verifyReceiptReadback',
 'verifyOutcomeEvidence','verifyLearningPermission','withStorageFence'];

export function prepareV2Bindings(config,keys){
 if(config===undefined)return null;
 if(!object(config)||roles.some(k=>typeof config[k]!=='function')||
    !['storageBindingId','receiptProviderId','veritasProviderId','learningProviderId',
      'receiptReadAuthorizationAuthorityId'].every(k=>id(config[k]))||
    new Set([config.receiptProviderId,config.veritasProviderId,config.learningProviderId]).size!==3)
  throw Error('LEDGER_V2_HOST_BINDINGS_INCOMPLETE');
 const key=createPublicKey(config.receiptReadAuthorizationPublicKeyPem);
 const fingerprint=k=>shaBytes(k.export({type:'spki',format:'der'}));
 if(key.asymmetricKeyType!=='ed25519'||new Set([key,...keys].map(fingerprint)).size!==keys.length+1)
  throw Error('LEDGER_V2_AUTHORITY_KEYS_NOT_DISTINCT');
 // Bind only trusted host composition, never callbacks or keys from HTTP JSON.
 return Object.freeze({...Object.fromEntries(roles.map(k=>[k,config[k].bind(config)])),
  ...Object.fromEntries(['storageBindingId','receiptProviderId','veritasProviderId','learningProviderId',
   'receiptReadAuthorizationAuthorityId'].map(k=>[k,config[k]])),receiptReadAuthorizationPublicKey:key});
}

export function v2Context(body,operation){
 const fields=['obligation','receiptId','tenantId','workerId',...(operation==='read'?['recordId']:[])];
 if(!exact(body,fields)||!id(body.tenantId)||!id(body.workerId)||
    !Number.isSafeInteger(body.receiptId)||body.receiptId<1||
    (operation==='read'&&!id(body.recordId)))
  throw Error('LEDGER_V2_REQUEST_SCOPE_INVALID');
 const o=body.obligation;
 if(o?.schema!==LEARNING_OBLIGATION_SCHEMA_V2||
    assessCommittedObligation(o,{obligationId:o?.obligationId,scope:INSTITUTIONAL_SCOPE}).status!=='SOURCE_SHAPE_VALID')
  throw Error('LEDGER_V2_OBLIGATION_INVALID');
 return {obligationId:o.obligationId,requestId:o.requestId,outcomeId:o.outcomeId,
  receiptRecordId:o.receiptRecordId,receiptCommitId:o.receiptCommitId,admissionKey:o.admissionKey,
  eventDigest:o.eventDigest,scope:o.scope,...receiptIdentityClaims(o),tenantId:body.tenantId,
  workerId:body.workerId,receiptId:body.receiptId,obligationSha256:obligationDigest(o)};
}

function verifyReadAuthorization(envelope,binding,ctx){
 const keys=['version','authority_id','decision_id','action','issued_at','expires_at','tenant','receipt_id','payload_sha256'];
 if(!exact(envelope,['decision','signature'])||!exact(envelope.decision,keys))
  throw Error('LEDGER_V2_RECEIPT_READ_AUTHORIZATION_INVALID');
 const d=envelope.decision,issued=Date.parse(d.issued_at),expires=Date.parse(d.expires_at);
 const signature=envelope.signature;
 if(d.version!==1||d.action!=='READ_RECEIPT'||d.authority_id!==binding.receiptReadAuthorizationAuthorityId||
    !id(d.decision_id)||d.tenant!==ctx.tenantId||d.receipt_id!==ctx.receiptId||
    d.payload_sha256!==ctx.receiptPayloadSha256||!Number.isFinite(issued)||!Number.isFinite(expires)||
    issued>Date.now()||expires<=Date.now()||expires<=issued||
    typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature)||
    !verify(null,Buffer.from(canonical(d)),binding.receiptReadAuthorizationPublicKey,Buffer.from(signature,'base64')))
  throw Error('LEDGER_V2_RECEIPT_READ_AUTHORIZATION_INVALID');
}

async function limitedResponse(response){
 if(!response.ok||!response.body)throw Error('LEDGER_RECEIPT_READBACK_UNAVAILABLE');
 const chunks=[];let n=0;
 for await(const chunk of response.body){
  n+=chunk.byteLength;if(n>2097152)throw Error('LEDGER_READBACK_TOO_LARGE');
  chunks.push(Buffer.from(chunk));
 }
 return Buffer.concat(chunks);
}

export async function qualifyV2({binding,base,body,operation,authorization}){
 const ctx=v2Context(body,operation),o=body.obligation;
 if(typeof authorization!=='string'||!/^Bearer [^\s]+$/.test(authorization)||authorization.length>16384)
  throw Error('LEDGER_V2_ZITADEL_AUTHORIZATION_REQUIRED');
 const auth=await binding.authenticateRequest({...ctx,operation,authorization});
 if(!matches(auth,ctx)||auth.status!=='VERIFIED'||auth.identityAuthority!=='zitadel'||
    auth.issuerTrusted!==true||auth.audienceVerified!==true||auth.revocationChecked!==true||
    auth.workerRoleBound!==true||auth.tenantScopeVerified!==true||auth.operation!==operation)
  throw Error('LEDGER_V2_ACTOR_NOT_QUALIFIED');

 const envelope=await binding.authorizeReceiptRead({...ctx,operation:'READ_RECEIPT'});
 verifyReadAuthorization(envelope,binding,ctx);
 const endpoint=new URL('/v1/receipts/read',base);
 const response=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({tenant:ctx.tenantId,receipt_id:ctx.receiptId,verification:envelope}),
  redirect:'error',signal:AbortSignal.timeout(8000)});
 const raw=await limitedResponse(response),readbackSha256=shaBytes(raw),observed=JSON.parse(raw.toString('utf8'));
 if(!object(observed)||observed.durable_readback!==true||observed.tenant!==ctx.tenantId||
    observed.receipt_id!==ctx.receiptId||observed.payload_sha256!==o.receiptPayloadSha256||
    observed.receipt_record_id!==o.receiptRecordId||observed.receipt_commit_id!==o.receiptCommitId||
    observed.execution_receipt_sha256!==o.executionReceiptSha256||observed.receipt_chain_proof_sha256!==o.receiptChainProofSha256||
    observed.execution_receipt_issuer_id!==o.executionReceiptIssuerId||observed.receipt_chain_authority_id!==o.receiptChainAuthorityId||
    canonical(observed.learning_obligation)!==canonical(o)||observed.learning_obligation_sha256!==ctx.obligationSha256||
    !digest(observed.admission_verification?.sha256)||!id(observed.admission_verification?.authority_id)||
    !id(observed.admission_verification?.decision_id)||observed.veritas_attestation?.request_id!==o.requestId||
    !id(observed.veritas_attestation?.authority_id)||!digest(observed.veritas_attestation?.bundle_sha256))
  throw Error('LEDGER_V2_RECEIPT_READBACK_MISMATCH');
 // Receipt readback is not a detached signed receipt. The existing protected
 // transport/authority verifier must independently authenticate its exact raw bytes.
 const receipt=await binding.verifyReceiptReadback({...ctx,receiptReadbackSha256:readbackSha256,
  receiptResponseBytes:Buffer.from(raw),receiptReadAuthorization:envelope,endpoint:endpoint.href});
 if(!matches(receipt,ctx)||!receiptIdentityMatches(receipt,o)||receipt.status!=='VERIFIED'||
    receipt.providerId!==binding.receiptProviderId||receipt.transportAuthenticated!==true||
    receipt.originalAuthorityAuthenticated!==true||receipt.atomicWithReceipt!==true||
    receipt.canonicalChainVerified!==true||receipt.independentReadbackVerified!==true||
    receipt.receiptReadbackSha256!==readbackSha256)
  throw Error('LEDGER_V2_RECEIPT_READBACK_UNQUALIFIED');

 // Recheck the actual original independent proof at the host; do not accept
 // caller-supplied flags. The newer Receipt HTTP response only provides metadata.
 const veritas=await binding.verifyOutcomeEvidence({...ctx,event:structuredClone(o.event),
  receiptReadbackSha256:readbackSha256,readOnly:true});
 if(!matches(veritas,ctx)||!receiptIdentityMatches(veritas,o)||veritas.status!=='VERIFIED'||
    veritas.providerId!==binding.veritasProviderId||veritas.independentVerified!==true||
    veritas.signatureVerified!==true||veritas.privacyCleared!==true||veritas.transferEligible!==true||
    veritas.outcomeState!==o.event.outcomeState||veritas.receiptReadbackSha256!==readbackSha256)
  throw Error('LEDGER_V2_VERITAS_NOT_QUALIFIED');

 const permission=await binding.verifyLearningPermission({...ctx,requiredStage:'LG-08',
  requiredPermission:'LEARN_ADMIT_CANONICAL'});
 if(!matches(permission,ctx)||!receiptIdentityMatches(permission,o)||permission.status!=='PASS'||
    permission.issuerTrusted!==true||permission.scopeGrantVerified!==true||
    permission.workerRoleBound!==true||permission.standardsRevisionVerified!==true||
    permission.stage!=='LG-08'||permission.permission!=='LEARN_ADMIT_CANONICAL'||
    !id(permission.grantReference))
  throw Error('LEDGER_V2_LEARNING_PERMISSION_NOT_QUALIFIED');

 return {ctx,receiptReadbackSha256:readbackSha256,receiptAdmissionSha256:observed.admission_verification.sha256,
  grantReference:permission.grantReference};
}

export function sameScope(actual,ctx){
 return matches(actual,ctx);
}
