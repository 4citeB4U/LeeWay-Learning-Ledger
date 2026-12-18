/*
LEEWAY HEADER — DO NOT REMOVE
REGION: LEEWAY.LEARNING_LEDGER.C3.IDENTITY_V2_TEST
TAG: DB02.71.SYNTHETIC_V2_CONSUMER_CONTRACT
WHAT: Exercise the original inbox and ACK using the Receipt #14 v2 field contract.
WHY: Distinct execution, chain and payload proofs must survive replay without substitution.
WHO: Source qualification only; all authority responses below are synthetic fixtures.
WHERE: test/canonical-learning-v2.test.mjs
WHEN: 2026-12-18
HOW: Deterministic fixture, protected permission denials and exact readback checks.
LICENSE: MIT
*/
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {assessCommittedObligation,digestLearningEvent,reconcileLearningObligation as run,
 LEARNING_OBLIGATION_SCHEMA_V2,LEARNING_EVENT_SCHEMA_V2,INSTITUTIONAL_SCOPE} from '../src/canonical-learning-inbox.mjs';
import {reconcileLearningDeliveryAck as ack} from '../src/canonical-learning-delivery-ack.mjs';

const h=c=>c.repeat(64);
const tenantId='fixture-tenant-001',workerId='fixture-worker-001';
const requestId='12345678-1234-4234-8234-123456789abc',outcomeId='outcome-001';
const obligationId='obligation-001',scope=INSTITUTIONAL_SCOPE;
const identity={executionReceiptSha256:h('1'),receiptChainProofSha256:h('2'),executionReceiptIssuerId:'fixture-execution-issuer',
 receiptChainAuthorityId:'fixture-chain-authority'};
const payload=h('3');
const event={schema:LEARNING_EVENT_SCHEMA_V2,requestId,outcomeId,...identity,
 formulaReceiptHash:h('4'),veritasPreReceiptHash:h('5'),veritasPostReceiptHash:h('6'),
 independentReadbackHash:h('7'),sourceRevision:'8'.repeat(40),capabilityId:'capability-001',
 patternCode:'pattern-001',outcomeState:'VERIFIED_SUCCESS',scope};
const independentEventDigest=createHash('sha256').update(JSON.stringify(Object.fromEntries(
 Object.entries(event).sort(([a],[b])=>a<b?-1:a>b?1:0)))).digest('hex');
// Reproduce the Receipt #14 pinned deterministic tuple in the fixture ONLY.
function receiptUUID(label){
 const hash=createHash('sha1').update(Buffer.from('3c1f0b8e9f764b649d0e4c2a1f2d7a61','hex'))
  .update(JSON.stringify(['v2',label,tenantId,'fixture-producer','fixture-event',payload])).digest();
 hash[6]=(hash[6]&15)|80;hash[8]=(hash[8]&63)|128;
 const hex=hash.subarray(0,16).toString('hex');
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
const obligation=()=>({schema:LEARNING_OBLIGATION_SCHEMA_V2,obligationId,requestId,outcomeId,
 ...identity,receiptPayloadSha256:payload,receiptRecordId:receiptUUID('receipt-record'),
 receiptCommitId:receiptUUID('receipt-commit'),admissionKey:requestId+':'+outcomeId+':'+identity.receiptChainProofSha256,
 eventDigest:independentEventDigest,commitState:'COMMITTED',scope,origin:'CANONICAL_RECEIPT_AUTHORITY',
 event:structuredClone(event)});
const shape=o=>assessCommittedObligation(o,{obligationId});
const binding=providerId=>async({role,scope})=>({status:'QUALIFIED',role,scope,providerId,independentlyAuthenticated:true});
function fixture(){
 const o=obligation(),counts={lookup:0,write:0,ack:0};
 const context={obligationSchema:o.schema,obligationId,requestId,outcomeId,scope,...identity,
 receiptPayloadSha256:payload,receiptRecordId:o.receiptRecordId,receiptCommitId:o.receiptCommitId,
 admissionKey:o.admissionKey,eventDigest:o.eventDigest,tenantId,workerId};
 const commit={...context,status:'VERIFIED',atomicWithReceipt:true,canonicalChainVerified:true,independentReadbackVerified:true};
 const verdict={...context,status:'VERIFIED',independentVerified:true,privacyCleared:true,transferEligible:true,outcomeState:event.outcomeState};
 const permission={...context,status:'PASS',issuerTrusted:true,scopeGrantVerified:true,workerRoleBound:true,
  standardsRevisionVerified:true,stage:'LG-08',permission:'LEARN_ADMIT_CANONICAL',grantReference:'fixture-not-production'};
 const record={...event,...context,status:'ADMITTED_VERIFIED',authority:'leeway-learning-ledger',
  durableReadbackVerified:true,recordId:'fixture-learning-record',readbackSha256:h('9')};
 const state={record:null,ack:null,lostAdmission:false,lostAck:false};
 const assertContext=input=>{for(const [k,v] of Object.entries(context))assert.equal(input[k],v,k);};
 const deps={obligationId,learningPermissionContext:{tenantId,workerId},
  receiptAuthority:{
   verifyBinding:binding('fixture-receipt'),
   async readCommittedObligation(){return structuredClone(o);},
   async verifyAtomicReceiptCommit(input){assertContext(input);return structuredClone(commit);},
   async readDeliveryAck(input){assert.equal(input.tenantId,tenantId);assert.equal(input.workerId,workerId);
    return state.ack?{status:'FOUND',ack:structuredClone(state.ack)}:{status:'NOT_FOUND',...context};},
   async acknowledgeLearningDelivery(input){assertContext(input);
    counts.ack++;state.ack={...context,status:'ACKNOWLEDGED_VERIFIED',authority:'CANONICAL_RECEIPT_AUTHORITY',
     durableReadbackVerified:true,ackRecordId:'fixture-ack-record',ackReadbackSha256:h('a'),
     learningRecordId:record.recordId,learningReadbackSha256:record.readbackSha256};
    if(state.lostAck)throw Error('fixture lost ACK');
    return {status:'RECORDED'};}
  },
  independentVeritas:{verifyBinding:binding('fixture-veritas'),
   async verifyOutcomeEvidence(input){assertContext(input);return structuredClone(verdict);}},
  async verifyLearningPermission(input){assertContext(input);
   assert.equal(input.requiredStage,'LG-08');assert.equal(input.requiredPermission,'LEARN_ADMIT_CANONICAL');
   return structuredClone(permission);},
  canonicalLedger:{verifyBinding:binding('fixture-ledger'),
   async findByAdmissionKey(input){assertContext(input);counts.lookup++;
    return state.record?{...context,status:'FOUND',recordId:record.recordId}:{...context,status:'NOT_FOUND'};},
   async admit(input){assertContext(input);assert.deepEqual(input.learningPermission,permission);
    counts.write++;state.record=structuredClone(record);
    if(state.lostAdmission)throw Error('fixture lost admission');
    return {status:'ADMITTED',recordId:record.recordId,eventDigest:o.eventDigest};},
   async readback(input){assertContext(input);return structuredClone(state.record);}}
 };
 return {o,context,commit,verdict,permission,record,state,counts,deps};
}

test('v2 Receipt contract shape, canonical event digest and distinct identities',()=>{
 const o=obligation();
 assert.equal(digestLearningEvent(o.event),independentEventDigest);
 assert.equal(shape(o).status,'SOURCE_SHAPE_VALID');
 assert.equal(shape(o).canonicalLearningAdmitted,false);
 assert.notEqual(o.receiptRecordId,o.receiptCommitId);
 console.log('DB02.71_SYNTHETIC_VECTOR='+JSON.stringify({tenantId,producer:'fixture-producer',eventId:'fixture-event',obligation:o}));
});
test('v2 rejects v1 alias, payload substitution, mixed version and swapped event roles',()=>{
 const cases=[
  o=>{o.receiptHash=o.receiptChainProofSha256;},
  o=>{o.event.receiptHash=o.receiptChainProofSha256;},
  o=>{o.executionReceiptSha256=o.receiptPayloadSha256;o.event.executionReceiptSha256=o.receiptPayloadSha256;},
  o=>{o.admissionKey=requestId+':'+outcomeId+':'+payload;},
  o=>{o.event.schema='leeway.learning.verified-technical-outcome.v1';},
  o=>{[o.event.executionReceiptSha256,o.event.receiptChainProofSha256]=[o.event.receiptChainProofSha256,o.event.executionReceiptSha256];},
  o=>{[o.event.executionReceiptIssuerId,o.event.receiptChainAuthorityId]=[o.event.receiptChainAuthorityId,o.event.executionReceiptIssuerId];},
  o=>{o.receiptCommitId=o.receiptRecordId;},
  o=>{o.event.patternCode='changed-pattern';}
 ];
 for(const change of cases){const o=obligation();change(o);assert.notEqual(shape(o).status,'SOURCE_SHAPE_VALID');}
});
test('v2 requires protected LG-08 before append and replay',async()=>{
 const f=fixture();
 delete f.deps.verifyLearningPermission;
 assert.equal((await run(f.deps)).reason,'V2_PROTECTED_LEARNING_PERMISSION_UNBOUND');
 assert.deepEqual(f.counts,{lookup:0,write:0,ack:0});
});
test('v2 denies wrong tenant, worker, grant, receipt or event in LG-08 proof',async()=>{
 for(const [key,value] of Object.entries({tenantId:'other-tenant',workerId:'other-worker',grantReference:'',
  permission:'WRONG',issuerTrusted:false,receiptChainProofSha256:payload,eventDigest:h('b')})){
  const f=fixture();f.permission[key]=value;
  assert.equal((await run(f.deps)).reason,'V2_LEARNING_PERMISSION_NOT_QUALIFIED',key);
  assert.equal(f.counts.lookup,0);assert.equal(f.counts.write,0);
 }
});
test('v2 exact atomic commit scope cannot substitute payload, chain or issuer',async()=>{
 for(const [key,value] of Object.entries({executionReceiptSha256:payload,receiptChainProofSha256:identity.executionReceiptSha256,
  executionReceiptIssuerId:'wrong-issuer',receiptCommitId:'wrong-commit',tenantId:'other-tenant'})){
  const f=fixture();f.commit[key]=value;
  assert.equal((await run(f.deps)).reason,'RECEIPT_ATOMIC_COMMIT_NOT_VERIFIED',key);
  assert.equal(f.counts.write,0);
 }
});
test('v2 independent Veritas must qualify exact original event and receipt identities',async()=>{
 const f=fixture();f.verdict.receiptPayloadSha256=identity.receiptChainProofSha256;
 assert.equal((await run(f.deps)).reason,'INDEPENDENT_VERITAS_OUTCOME_NOT_QUALIFIED');
 assert.equal(f.counts.write,0);
});
test('v2 scope-unverified absent lookup never permits append',async()=>{
 const f=fixture();f.deps.canonicalLedger.findByAdmissionKey=async()=>({status:'NOT_FOUND'});
 assert.equal((await run(f.deps)).reason,'CANONICAL_LOOKUP_V2_SCOPE_UNVERIFIED');
 assert.equal(f.counts.write,0);
});
test('v2 qualified synthetic admission and replay retain exact identity without duplicate write',async()=>{
 const f=fixture(),r=await run(f.deps);
 assert.equal(r.status,'ADMITTED_VERIFIED');assert.equal(r.productionAdmissionAuthorized,false);
 assert.equal(r.receiptPayloadSha256,payload);assert.equal(r.receiptChainProofSha256,identity.receiptChainProofSha256);
 assert.equal(Object.hasOwn(r,'receiptHash'),false);
 assert.equal((await run(f.deps)).status,'ADMITTED_VERIFIED');assert.equal(f.counts.write,1);
});
test('v2 lost admission response reconciles by key without another write',async()=>{
 const f=fixture();f.state.lostAdmission=true;
 assert.equal((await run(f.deps)).status,'PENDING_RECONCILIATION');
 assert.equal((await run(f.deps)).status,'ADMITTED_VERIFIED');assert.equal(f.counts.write,1);
});
test('v2 readback changed digest, issuer, record identity, tenant or legacy alias disputes',async()=>{
 for(const [key,value] of Object.entries({eventDigest:h('b'),executionReceiptIssuerId:'foreign-issuer',
  receiptRecordId:'foreign-record',tenantId:'foreign-tenant',receiptHash:payload})){
  const f=fixture();f.record[key]=value;
  assert.equal((await run(f.deps)).reason,'LEARNING_READBACK_IDENTITY_OR_DIGEST_DISPUTED',key);
  assert.equal(f.counts.write,1);
 }
});
test('v2 lost ACK response reuses original receipt ACK after exact Learning readback',async()=>{
 const f=fixture();f.state.lostAck=true;
 assert.equal((await ack(f.deps)).status,'PENDING_RECONCILIATION');
 const r=await ack(f.deps);assert.equal(r.status,'DELIVERY_ACKNOWLEDGED_VERIFIED');
 assert.equal(r.replayed,true);assert.equal(r.productionAdmissionAuthorized,false);
 assert.equal(f.counts.write,1);assert.equal(f.counts.ack,1);
});
test('v2 changed ACK identity is disputed and never overwritten',async()=>{
 const f=fixture();assert.equal((await ack(f.deps)).deliveryAcknowledged,true);
 f.state.ack.receiptChainProofSha256=payload;
 assert.equal((await ack(f.deps)).reason,'EXISTING_RECEIPT_ACK_CONFLICT');
 assert.equal(f.counts.ack,1);
});
test('v2 ACK without scoped absence proof never writes an acknowledgement',async()=>{
 const f=fixture();f.deps.receiptAuthority.readDeliveryAck=async()=>({status:'NOT_FOUND'});
 assert.equal((await ack(f.deps)).reason,'RECEIPT_ACK_LOOKUP_V2_SCOPE_UNVERIFIED');
 assert.equal(f.counts.ack,0);
});
