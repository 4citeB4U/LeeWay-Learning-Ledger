/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.LEARNING_LEDGER.C3.CANONICAL_INGRESS
TAG: LEEWAY.LEARNING.C3.RECEIPT_OWNED_INBOX_V1
WHAT: Reconcile one already committed Receipt Authority learning obligation with the original canonical Learning Ledger provider.
WHY: Prevent lost, repeated, conflicted or unverified promotions after a crash.
WHO: Learning Ledger consumer; Receipt Authority, Independent Veritas and canonical writer retain their distinct authority.
WHERE: src/canonical-learning-inbox.mjs.
WHEN: 2026-10-27, Creator-authorized source hardening.
HOW: Host-qualified read-only receipt obligation, independent proof, unique admission key, read-before-retry and durable readback.
AUTHORIZED_ROLES: No independent signer, receipt writer, new database, production permission or personal-data transfer.
DB02.71: Additive v2 source-review consumer; original v1 custody remains unchanged.
LICENSE: MIT.
*/
import {createHash} from 'node:crypto';

const HASH=/^[a-f0-9]{64}$/;
const ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{2,159}$/;
// Admission key uses colon separators. The two tuple IDs must not contain
// colon or distinct request/outcome pairs can collide in its wire format.
const KEY_PART=/^[A-Za-z0-9][A-Za-z0-9._-]{2,159}$/;
const isId=x=>typeof x==='string'&&ID.test(x);
const isHash=x=>typeof x==='string'&&HASH.test(x);
const isKeyPart=x=>typeof x==='string'&&KEY_PART.test(x);
export const LEARNING_OBLIGATION_SCHEMA='leeway.receipt.learning-obligation.v1';
export const LEARNING_EVENT_SCHEMA='leeway.learning.verified-technical-outcome.v1';
export const LEARNING_OBLIGATION_SCHEMA_V2='leeway.receipt.learning-obligation.v2';
export const LEARNING_EVENT_SCHEMA_V2='leeway.learning.verified-technical-outcome.v2';
export const INSTITUTIONAL_SCOPE='LEEWAY_INSTITUTIONAL_NONPERSONAL';
export const OUTCOMES=Object.freeze(['VERIFIED_SUCCESS','VERIFIED_FAILURE','VERIFIED_DENIAL']);
const own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const canonical=x=>JSON.stringify(x,(key,value)=>obj(value)
  ?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value);
const sha=x=>createHash('sha256').update(x).digest('hex');
const same=(a,b)=>canonical(a)===canonical(b);
const result=(status,reason,extra={})=>({
 status,reason,canonicalLearningAdmitted:false,productionAdmissionAuthorized:false,
 skillPromotionAuthorized:false,receiptMutationPerformed:false,
 ...extra
});
const blocked=(reason,more)=>result('BLOCKED',reason,more);
const pending=(reason,more)=>result('PENDING_RECONCILIATION',reason,more);
const disputed=(reason,more)=>result('DISPUTED',reason,more);
const eventKeys=['schema','requestId','outcomeId','receiptHash','formulaReceiptHash',
 'veritasPreReceiptHash','veritasPostReceiptHash','independentReadbackHash',
 'sourceRevision','capabilityId','patternCode','outcomeState','scope'];
const obligationKeys=['schema','obligationId','requestId','outcomeId','receiptHash',
 'receiptRecordId','receiptCommitId','admissionKey','eventDigest','commitState',
 'scope','origin','event'];
const hasExact=(x,keys)=>obj(x)&&Object.keys(x).length===keys.length&&keys.every(k=>own(x,k));
const eventIdentityFields=['executionReceiptSha256','receiptChainProofSha256',
 'executionReceiptIssuerId','receiptChainAuthorityId'];
const identityFields=[...eventIdentityFields,'receiptPayloadSha256'];
const v2EventKeys=[...eventKeys.filter(k=>k!=='receiptHash'),...eventIdentityFields];
const v2ObligationKeys=[...obligationKeys.filter(k=>k!=='receiptHash'),...identityFields];
const isV2=o=>o?.schema===LEARNING_OBLIGATION_SCHEMA_V2;
const matches=(actual,expected)=>obj(actual)&&Object.entries(expected).every(([k,v])=>own(actual,k)&&actual[k]===v);
const requestUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuid5=/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function receiptIdentityClaims(o){
 return isV2(o)?{obligationSchema:o.schema,...Object.fromEntries(identityFields.map(k=>[k,o[k]]))}
  :{receiptHash:o.receiptHash};
}
export function receiptIdentityMatches(actual,o){
 return matches(actual,receiptIdentityClaims(o))&&
  (isV2(o)?!own(actual,'receiptHash'):!identityFields.some(k=>own(actual,k))&&actual.obligationSchema!==LEARNING_OBLIGATION_SCHEMA_V2);
}
// Host context is routing scope, NOT evidence of permission. Each protected
// verifier and durable readback must independently bind these exact identities.
const actorScope=c=>obj(c)&&isId(c.tenantId)&&isId(c.workerId)?
 {tenantId:c.tenantId,workerId:c.workerId}:null;
const lineage=o=>({obligationId:o.obligationId,requestId:o.requestId,outcomeId:o.outcomeId,
 receiptRecordId:o.receiptRecordId,receiptCommitId:o.receiptCommitId,
 eventDigest:o.eventDigest,admissionKey:o.admissionKey,scope:o.scope});


/** Stable, language-neutral canonical JSON: recursively sort object keys. */
export function digestLearningEvent(event){
 if(!obj(event))throw Error('LEARNING_EVENT_INVALID');
 return sha(canonical(event));
}

export function assessCommittedObligation(obligation,{obligationId,scope=INSTITUTIONAL_SCOPE}={}){
 const v2=isV2(obligation);
 if(!hasExact(obligation,v2?v2ObligationKeys:obligationKeys)||!hasExact(obligation?.event,v2?v2EventKeys:eventKeys))
  return blocked('OBLIGATION_SCHEMA_UNRECOGNIZED');
 if(!isId(obligationId||'')||obligation.obligationId!==obligationId||
    !isKeyPart(obligation.requestId)||!isKeyPart(obligation.outcomeId)||
    !isId(obligation.receiptRecordId)||!isId(obligation.receiptCommitId)||
    !isHash(obligation.eventDigest)||
    (v2?(!requestUuid.test(obligation.requestId)||!uuid5.test(obligation.receiptRecordId)||
      !uuid5.test(obligation.receiptCommitId)||obligation.receiptRecordId===obligation.receiptCommitId||
      ![obligation.executionReceiptSha256,obligation.receiptChainProofSha256,obligation.receiptPayloadSha256].every(isHash)||
      new Set([obligation.executionReceiptSha256,obligation.receiptChainProofSha256,obligation.receiptPayloadSha256]).size!==3||
      !isId(obligation.executionReceiptIssuerId)||!isId(obligation.receiptChainAuthorityId)):
      !isHash(obligation.receiptHash)))
  return blocked('OBLIGATION_IDENTITY_OR_DIGEST_INVALID');
 if(obligation.schema!==(v2?LEARNING_OBLIGATION_SCHEMA_V2:LEARNING_OBLIGATION_SCHEMA)||
    obligation.event.schema!==(v2?LEARNING_EVENT_SCHEMA_V2:LEARNING_EVENT_SCHEMA)||
    obligation.commitState!=='COMMITTED'||
    obligation.origin!=='CANONICAL_RECEIPT_AUTHORITY'||
    obligation.scope!==scope||scope!==INSTITUTIONAL_SCOPE)
  return blocked('OBLIGATION_NOT_COMMITTED_OR_SCOPE_INELIGIBLE');
 if(obligation.admissionKey!==obligation.requestId+':'+obligation.outcomeId+':'+(v2?obligation.receiptChainProofSha256:obligation.receiptHash))
  return blocked('ADMISSION_KEY_CORRELATION_INVALID');
 const e=obligation.event;
 if(e.scope!==scope||e.requestId!==obligation.requestId||
    e.outcomeId!==obligation.outcomeId||
    (v2?!eventIdentityFields.every(k=>e[k]===obligation[k]):e.receiptHash!==obligation.receiptHash)||
    ![e.formulaReceiptHash,e.veritasPreReceiptHash,e.veritasPostReceiptHash,
       e.independentReadbackHash].every(x=>isHash(x))||
    !isId(e.capabilityId)||!isId(e.patternCode)||
    !(typeof e.sourceRevision==='string'&&/^[a-f0-9]{40}$/.test(e.sourceRevision))||!OUTCOMES.includes(e.outcomeState))
  return blocked('EVENT_PROVENANCE_OR_OUTCOME_INVALID');
 if(digestLearningEvent(e)!==obligation.eventDigest)
  return disputed('OBLIGATION_EVENT_DIGEST_MISMATCH');
 return result('SOURCE_SHAPE_VALID','NO_AUTHORITY_VALIDATION_PERFORMED',
    {admissionKey:obligation.admissionKey,eventDigest:obligation.eventDigest});
}

const roles=[
 ['receiptAuthority','CANONICAL_RECEIPT_OUTBOX_READER'],
 ['independentVeritas','INDEPENDENT_VERITAS_EVIDENCE_VERIFIER'],
 ['canonicalLedger','CANONICAL_LEARNING_LEDGER_WRITER']
];
async function inspectBindings(deps,scope){
 const providerIds=new Set();
 for(const [key,role] of roles){
  if(!obj(deps[key])||typeof deps[key].verifyBinding!=='function')
   return blocked('PROVIDER_BINDING_MISSING:'+role);
  let proof;
  try{proof=await deps[key].verifyBinding({role,scope,readOnly:key!=='canonicalLedger'});}
  catch{return blocked('PROVIDER_BINDING_CHECK_FAILED:'+role);}
  if(proof?.status!=='QUALIFIED'||proof.role!==role||proof.scope!==scope||
     proof.independentlyAuthenticated!==true||!isId(proof.providerId||''))
   return blocked('PROVIDER_NOT_INDEPENDENTLY_QUALIFIED:'+role);
  if(providerIds.has(proof.providerId))
   return blocked('INDEPENDENT_AUTHORITY_ROLE_SEPARATION_FAILED');
  providerIds.add(proof.providerId);
 }
 return {status:'QUALIFIED_BOUNDARY_CLAIM'};
}
const actualRecord=(record,obligation,expectedRecordId,actor)=>obj(record)&&record.status==='ADMITTED_VERIFIED'&&
 record.authority==='leeway-learning-ledger'&&record.durableReadbackVerified===true&&
 isId(record.recordId||'')&&record.recordId===expectedRecordId&&isHash(record.readbackSha256||'')&&
 record.admissionKey===obligation.admissionKey&&
 record.requestId===obligation.requestId&&record.outcomeId===obligation.outcomeId&&
 receiptIdentityMatches(record,obligation)&&
 (!isV2(obligation)||matches(record,{...actor,obligationId:obligation.obligationId}))&&
 record.receiptRecordId===obligation.receiptRecordId&&
 record.receiptCommitId===obligation.receiptCommitId&&
 record.eventDigest===obligation.eventDigest&&
 record.scope===obligation.scope&&record.outcomeState===obligation.event.outcomeState&&
 record.formulaReceiptHash===obligation.event.formulaReceiptHash&&
 record.veritasPreReceiptHash===obligation.event.veritasPreReceiptHash&&
 record.veritasPostReceiptHash===obligation.event.veritasPostReceiptHash&&
 record.independentReadbackHash===obligation.event.independentReadbackHash&&
 record.sourceRevision===obligation.event.sourceRevision&&
 record.capabilityId===obligation.event.capabilityId&&
 record.patternCode===obligation.event.patternCode;

/**
 * The canonical writer MUST enforce a UNIQUE admissionKey with exact eventDigest
 * atomically. This consumer cannot enforce uniqueness across other processes.
 * The Receipt Authority MUST have atomically committed obligation + receipt.
 * No arbitrary LLM, queue task, URL or user input may create trust providers.
 */
export async function reconcileLearningObligation({
 obligationId,receiptAuthority,independentVeritas,canonicalLedger,
 verifyLearningPermission,learningPermissionContext,
 scope=INSTITUTIONAL_SCOPE
}={}){
 if(!isId(obligationId||'')||scope!==INSTITUTIONAL_SCOPE)
  return blocked('INGRESS_SCOPE_OR_ID_INVALID');
 const deps={receiptAuthority,independentVeritas,canonicalLedger};
 const binding=await inspectBindings(deps,scope);
 if(binding.status!=='QUALIFIED_BOUNDARY_CLAIM')return binding;
 if(typeof receiptAuthority.readCommittedObligation!=='function'||
    typeof receiptAuthority.verifyAtomicReceiptCommit!=='function'||
    typeof independentVeritas.verifyOutcomeEvidence!=='function'||
    typeof canonicalLedger.findByAdmissionKey!=='function'||
    typeof canonicalLedger.admit!=='function'||
    typeof canonicalLedger.readback!=='function')
  return blocked('CANONICAL_PROVIDER_METHOD_UNBOUND');

 const actor=actorScope(learningPermissionContext);
 let obligation;
 try{obligation=await receiptAuthority.readCommittedObligation({obligationId,scope,...(actor||{}),readOnly:true});}
 catch{return pending('RECEIPT_OWNED_OBLIGATION_UNAVAILABLE');}
 const shape=assessCommittedObligation(obligation,{obligationId,scope});
 if(shape.status!=='SOURCE_SHAPE_VALID')return shape;
 const v2=isV2(obligation),identity=receiptIdentityClaims(obligation);
 if(v2&&(!actor||typeof verifyLearningPermission!=='function'))
  return blocked('V2_PROTECTED_LEARNING_PERMISSION_UNBOUND');
 const v2Context=v2?{...lineage(obligation),...identity,...actor}:{};

 // Original receipt keeper, not Learning, must attest that the OUTBOX
 // obligation was committed in the SAME durable transaction as the receipt.
 let commit;
 try{commit=await receiptAuthority.verifyAtomicReceiptCommit({
   obligationId,requestId:obligation.requestId,...identity,...v2Context,
   receiptRecordId:obligation.receiptRecordId,
   receiptCommitId:obligation.receiptCommitId,eventDigest:obligation.eventDigest,
   readOnly:true
 });}catch{return pending('RECEIPT_ATOMIC_COMMIT_RECHECK_UNAVAILABLE');}
 if(commit?.status!=='VERIFIED'||commit.atomicWithReceipt!==true||
    commit.canonicalChainVerified!==true||commit.independentReadbackVerified!==true||
    commit.obligationId!==obligationId||commit.requestId!==obligation.requestId||
    !receiptIdentityMatches(commit,obligation)||
    (v2&&!matches(commit,v2Context))||
    commit.receiptRecordId!==obligation.receiptRecordId||
    commit.receiptCommitId!==obligation.receiptCommitId||
    commit.eventDigest!==obligation.eventDigest)
  return blocked('RECEIPT_ATOMIC_COMMIT_NOT_VERIFIED');

 let decision;
 try{decision=await independentVeritas.verifyOutcomeEvidence({
   obligationId,admissionKey:obligation.admissionKey,event:obligation.event,
   ...identity,...v2Context,readOnly:true
 });}catch{return pending('INDEPENDENT_VERITAS_RECHECK_UNAVAILABLE');}
 if(decision?.status!=='VERIFIED'||decision.independentVerified!==true||
    decision.privacyCleared!==true||decision.transferEligible!==true||
    decision.admissionKey!==obligation.admissionKey||
    decision.eventDigest!==obligation.eventDigest||
    decision.requestId!==obligation.requestId||
    !receiptIdentityMatches(decision,obligation)||
    (v2&&!matches(decision,v2Context))||
    decision.outcomeState!==obligation.event.outcomeState||
    decision.scope!==scope)
  return blocked('INDEPENDENT_VERITAS_OUTCOME_NOT_QUALIFIED');

 // The original Runtime LG-08 gate is mandatory for v2, even on replay.
 // Only a host-bound protected verifier may return a qualified decision.
 let permission;
 if(v2){
  try{permission=await verifyLearningPermission({...v2Context,
    requiredStage:'LG-08',requiredPermission:'LEARN_ADMIT_CANONICAL'});}
  catch{return blocked('V2_LEARNING_PERMISSION_VERIFIER_FAILED');}
  if(!matches(permission,v2Context)||!receiptIdentityMatches(permission,obligation)||
     permission.status!=='PASS'||permission.issuerTrusted!==true||
     permission.scopeGrantVerified!==true||permission.workerRoleBound!==true||
     permission.standardsRevisionVerified!==true||permission.stage!=='LG-08'||
     permission.permission!=='LEARN_ADMIT_CANONICAL'||
     typeof permission.grantReference!=='string'||!permission.grantReference.trim())
   return blocked('V2_LEARNING_PERMISSION_NOT_QUALIFIED');
 }

 async function readAndCheck(recordId){
  let record;
  try{record=await canonicalLedger.readback({recordId,admissionKey:obligation.admissionKey,
     scope,...v2Context,readOnly:true});}
  catch{return pending('CANONICAL_LEARNING_READBACK_UNAVAILABLE',{admissionKey:obligation.admissionKey});}
  if(!actualRecord(record,obligation,recordId,actor))
   return disputed('LEARNING_READBACK_IDENTITY_OR_DIGEST_DISPUTED',
     {admissionKey:obligation.admissionKey});
  return result('ADMITTED_VERIFIED','CANONICAL_SAME_KEY_DURABLE_READBACK',{
   canonicalLearningAdmitted:true,admissionKey:obligation.admissionKey,
   recordId:record.recordId,readbackSha256:record.readbackSha256,
   eventDigest:obligation.eventDigest,...identity,...v2Context,
   receiptRecordId:obligation.receiptRecordId,
   receiptCommitId:obligation.receiptCommitId,
   outcomeState:record.outcomeState,replaySafe:true,
   verifiedByHostBindingsNotLocalSignatures:true
  });
 }

 let found;
 try{found=await canonicalLedger.findByAdmissionKey({admissionKey:obligation.admissionKey,
   scope,...v2Context,readOnly:true});}
 catch{return pending('CANONICAL_LEARNING_LOOKUP_UNAVAILABLE',{admissionKey:obligation.admissionKey});}
 if(found?.status==='FOUND'){
   if(v2&&(!receiptIdentityMatches(found,obligation)||!matches(found,v2Context)))
     return disputed('CANONICAL_LOOKUP_V2_IDENTITY_DISPUTED');
   if(found.eventDigest!==obligation.eventDigest)
     return disputed('ADMISSION_KEY_REUSED_WITH_DIFFERENT_DIGEST',{admissionKey:obligation.admissionKey});
   if(!isId(found.recordId||''))
     return disputed('CANONICAL_RECORD_ID_INVALID');
   return readAndCheck(found.recordId);
 }
 if(found?.status==='DISPUTED')
   return disputed('CANONICAL_ADMISSION_KEY_DISPUTED',{admissionKey:obligation.admissionKey});
 if(v2&&found?.status==='NOT_FOUND'&&(!receiptIdentityMatches(found,obligation)||!matches(found,v2Context)))
   return pending('CANONICAL_LOOKUP_V2_SCOPE_UNVERIFIED',{admissionKey:obligation.admissionKey});
 if(found?.status!=='NOT_FOUND')
   return pending('CANONICAL_LOOKUP_UNCERTAIN',{admissionKey:obligation.admissionKey});

 // A write failure may be an ACK loss after a successful canonical append.
 // Reconciliation must first read by key; never retry blindly in this call.
 let accepted;
 try{accepted=await canonicalLedger.admit({admissionKey:obligation.admissionKey,
    eventDigest:obligation.eventDigest,event:obligation.event,
    qualification:decision,receiptCommit:commit,scope,...v2Context,
    ...(v2?{learningPermission:permission}:{})});}
 catch{return pending('CANONICAL_APPEND_OUTCOME_UNKNOWN_RECONCILE_BY_KEY',
    {admissionKey:obligation.admissionKey});}
 if(accepted?.status==='CONFLICT')
   return disputed('CANONICAL_ADMISSION_KEY_CONFLICT',{admissionKey:obligation.admissionKey});
 if(!['ADMITTED','ALREADY_ADMITTED'].includes(accepted?.status)||
    !isId(accepted?.recordId||'')||
    accepted.eventDigest!==obligation.eventDigest)
   return pending('CANONICAL_ADMISSION_RESPONSE_UNQUALIFIED_RECONCILE_BY_KEY',
     {admissionKey:obligation.admissionKey});
 return readAndCheck(accepted.recordId);
}

/** Read-only liveness report: provider health never implies real production admission. */
export function inspectLearningIngressRequirements({receiptOutbox,veritas,canonicalWriter,
 historicalCustody,universityReadPolicy}={}){
 const gates=[
  ['RECEIPT_ATOMIC_OUTBOX',receiptOutbox],
  ['INDEPENDENT_VERITAS',veritas],
  ['CANONICAL_LEARNING_WRITER',canonicalWriter],
  ['HISTORICAL_LEDGER_CUSTODY',historicalCustody],
  ['UNIVERSITY_READ_POLICY',universityReadPolicy]
 ];
 return {schema:'leeway.learning.ingress-readiness.v1',status:'SOURCE_DIAGNOSTIC_ONLY',
  requirements:gates.map(([gate,reported])=>({gate,reported:
    reported===true?'REPORTED_READY_NOT_INDEPENDENTLY_VERIFIED':'UNVERIFIED'})),
  canonicalLearningAdmitted:false,productionAdmissionAuthorized:false,
  mutationPerformed:false};
}

/**
 * Receipt-owned outbox discovery. The consumer never deletes an obligation,
 * moves the issuer's durable cursor, or acknowledges delivery on its own.
 * Items are independently reconciled, so one disputed item need not block
 * unrelated admitted items. The original receipt owner retains the ACK duty.
 */
export async function drainCommittedLearningObligations({
 receiptAuthority,independentVeritas,canonicalLedger,verifyLearningPermission,learningPermissionContext,
 scope=INSTITUTIONAL_SCOPE,limit=10
}={}){
 if(scope!==INSTITUTIONAL_SCOPE||!Number.isInteger(limit)||limit<1||limit>50)
  return blocked('DELIVERY_BATCH_SCOPE_OR_LIMIT_INVALID');
 if(!receiptAuthority||typeof receiptAuthority.listPendingObligationIds!=='function')
  return blocked('RECEIPT_OWNED_OUTBOX_DISCOVERY_UNBOUND');
 if(typeof receiptAuthority.verifyBinding!=='function')
  return blocked('RECEIPT_OUTBOX_PROVIDER_UNQUALIFIED');
 let binding;
 try{binding=await receiptAuthority.verifyBinding({
   role:'CANONICAL_RECEIPT_OUTBOX_READER',scope,readOnly:true});}
 catch{return pending('RECEIPT_OUTBOX_BINDING_UNAVAILABLE');}
 if(binding?.status!=='QUALIFIED'||
    binding.role!=='CANONICAL_RECEIPT_OUTBOX_READER'||
    binding.scope!==scope||binding.independentlyAuthenticated!==true||
    !isId(binding.providerId||''))
  return blocked('RECEIPT_OUTBOX_PROVIDER_UNQUALIFIED');
 let ids;
 try{ids=await receiptAuthority.listPendingObligationIds({
   scope,limit,...(actorScope(learningPermissionContext)||{}),readOnly:true});}
 catch{return pending('RECEIPT_OUTBOX_PENDING_INDEX_UNAVAILABLE');}
 if(!Array.isArray(ids)||ids.length>limit||
    ids.some(x=>!isId(x||''))||new Set(ids).size!==ids.length)
  return blocked('RECEIPT_OUTBOX_PENDING_INDEX_INVALID');
 const results=[];
 for(const obligationId of ids){
   const decision=await reconcileLearningObligation({
     obligationId,receiptAuthority,independentVeritas,canonicalLedger,verifyLearningPermission,learningPermissionContext,scope});
   results.push({obligationId,status:decision.status,reason:decision.reason,
     recordId:decision.recordId||null,admissionKey:decision.admissionKey||null});
 }
 return {status:'SOURCE_DELIVERY_BATCH_EVALUATED',
   inspected:ids.length,admitted:results.filter(x=>x.status==='ADMITTED_VERIFIED').length,
   disputed:results.filter(x=>x.status==='DISPUTED').length,
   held:results.filter(x=>x.status==='BLOCKED'||x.status==='PENDING_RECONCILIATION').length,
   results,
   receiptOutboxAcknowledged:false,receiptOutboxCursorAdvanced:false,
   productionAdmissionAuthorized:false,skillPromotionAuthorized:false};
}
