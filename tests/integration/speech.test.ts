import {beforeAll,afterAll,beforeEach,it,expect,vi} from 'vitest';
import {createClient,type SupabaseClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {localConfiguration,root,sql} from '../../scripts/local-supabase.mjs';
import {encodeWav} from '@/lib/clinical/audio';
import {GET,POST} from '@/app/api/clinical/[id]/speech/route';
import {speechResponse} from '@/lib/client/workspace-response';
import {GET as clinicalDetail} from '@/app/api/clinical/[id]/route';
import {offlineDeepgramTransport,deepgramTransport,targetedSpeech,type SpeechTransport,type SpeechReply} from '@/lib/server/speech/transport';
const state=vi.hoisted(()=>({jar:null as null|{getAll:()=>{name:string;value:string}[];set:(n:string,v:string)=>void;delete:(n:string)=>void},transport:null as import('@/lib/server/speech/transport').SpeechTransport|null}));
vi.mock('next/headers',()=>({cookies:async()=>state.jar}));
vi.mock('@/lib/server/speech/transport',async original=>{const actual=await original<typeof import('@/lib/server/speech/transport')>();return{...actual,speechTransport:()=>state.transport??actual.speechTransport()};});
const cfg=localConfiguration(),fixture=JSON.parse(readFileSync(root+'/tests/infra/.runtime/fixture.json','utf8'));
const admin=createClient(cfg.API_URL,cfg.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}}),clients:Record<string,SupabaseClient>={},jars:Record<string,NonNullable<typeof state.jar>>={};
const bytes=encodeWav(new Float32Array(16000),16000),text='Synthetic speech fixture: बुखार नहीं है। No fever reported.';
const authRef='offline-speech-'+randomUUID(),origin='http://localhost:3000';
function make(){const values=new Map<string,string>();const jar={getAll:()=>[...values].map(([name,value])=>({name,value})),set:(n:string,v:string)=>{values.set(n,v);},delete:(n:string)=>{values.delete(n);}};return{jar,client:createServerClient(cfg.API_URL,cfg.ANON_KEY,{cookies:{getAll:jar.getAll,setAll:vs=>vs.forEach(v=>jar.set(v.name,v.value))}})};}
async function encounter(){const r=await clients.doctorA.rpc('clinical_mutate',{k:randomUUID(),command:{action:'create',patientId:fixture.ids.patientA,workspaceId:fixture.ids.workspaceA}});expect(r.error).toBeNull();return r.data.consultationId as string;}
async function allowance(cid:string,requests=3){expect((await admin.from('speech_allowances').insert({authorization_ref:authRef,actor_id:fixture.actors.doctorA.appId,consultation_id:cid,enabled:true,ends_at:new Date(Date.now()+3600000).toISOString(),max_requests:requests,max_audio_ms:3000})).error).toBeNull();}
function command(cid:string){return{cid,key:randomUUID(),segment:randomUUID(),sequence:0,revision:0};}
async function recover(c:ReturnType<typeof command>,actor='doctorA'){state.jar=jars[actor];const r=await POST(new Request(origin+'/api/clinical/'+c.cid+'/speech',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({action:'save_retained',operationKey:c.key})}),{params:Promise.resolve({id:c.cid})});if(r.ok)expect(speechResponse(await r.clone().json(),'save')).toBe(true);return r;}
function call(c:ReturnType<typeof command>,body=bytes,actor='doctorA',signal?:AbortSignal){state.jar=jars[actor];return POST(new Request(origin+'/api/clinical/'+c.cid+'/speech',{method:'POST',signal,headers:{origin,'content-type':'audio/wav','idempotency-key':c.key,'x-segment-id':c.segment,'x-sequence':String(c.sequence),'x-expected-revision':String(c.revision)},body:new Uint8Array(body).buffer}),{params:Promise.resolve({id:c.cid})});}
function reply(){return{metadata:{request_id:'synthetic-offline'},results:{channels:[{alternatives:[{transcript:text}]}]}};}
it('save-only recovery rejects a foreign encounter and revoked care; a stale revision cannot publish',async()=>{
 const transmit=vi.fn(async()=>reply());state.transport=offlineDeepgramTransport(authRef,transmit);
 async function retained(){const cid=await encounter(),c=command(cid);await allowance(cid);const sha=createHash('sha256').update(bytes).digest('hex');const a=await clients.doctorA.rpc('speech_admit',{k:c.key,cid,sid:c.segment,seq:0,expected:0,sha,duration:1000,bytes:bytes.length});expect(a.error).toBeNull();const oid=a.data;expect((await admin.rpc('speech_reserve',{oid,budget_ref:authRef,sha,duration:1000})).data).toBe(true);expect((await admin.rpc('speech_result',{oid,next_state:'responded',transcript:text,request_id:'synthetic-fenced-recovery'})).data).toBe(true);return c;}
 const stale=await retained();expect((await recover({...stale,cid:await encounter()})).status).toBe(404);
 expect((await clients.doctorA.rpc('clinical_mutate',{k:randomUUID(),command:{action:'transcript',consultationId:stale.cid,expectedRevision:0,segment:{id:randomUUID(),sequence:0,text:'Synthetic clinician correction',speaker:'clinician',language:'en',startMs:null,endMs:null}}})).error).toBeNull();
 expect((await(await recover(stale)).json()).data.state).toBe('stale');expect((await admin.from('clinical_segments').select('id').eq('id',stale.segment)).data).toEqual([]);
 const revoked=await retained();const relationship=()=>admin.from('care_relationships').update({revoked_at:new Date().toISOString()}).eq('patient_id',fixture.ids.patientA).eq('provider_id',fixture.actors.doctorA.appId).eq('scope','clinical');
 try{expect((await relationship()).error).toBeNull();expect((await recover(revoked)).status).toBe(404);expect((await admin.from('clinical_segments').select('id').eq('id',revoked.segment)).data).toEqual([]);}
 finally{expect((await admin.from('care_relationships').update({revoked_at:null}).eq('patient_id',fixture.ids.patientA).eq('provider_id',fixture.actors.doctorA.appId).eq('scope','clinical')).error).toBeNull();}
 expect(transmit).not.toHaveBeenCalled();
});
it('save-only HTTP recovery never admits/transmits and saves a retained response once under actual access/revision fences',async()=>{
 const cid=await encounter(),c=command(cid);await allowance(cid);const sha=createHash('sha256').update(bytes).digest('hex');
 const admitted=await clients.doctorA.rpc('speech_admit',{k:c.key,cid,sid:c.segment,seq:0,expected:0,sha,duration:1000,bytes:bytes.length});expect(admitted.error).toBeNull();const oid=admitted.data;
 const transmit=vi.fn(async()=>reply());state.transport=offlineDeepgramTransport(authRef,transmit);
 expect((await(await recover(c)).json()).data.state).toBe('admitted');
 expect((await admin.from('speech_allowances').select('used_requests').eq('consultation_id',cid).single()).data?.used_requests).toBe(0);
 expect((await recover(c,'patientA')).status).toBe(403);expect((await recover({...c,key:randomUUID()})).status).toBe(404);
 expect((await admin.rpc('speech_reserve',{oid,budget_ref:authRef,sha,duration:1000})).data).toBe(true);
 expect((await admin.rpc('speech_result',{oid,next_state:'responded',transcript:text,request_id:'synthetic-retained-recovery'})).data).toBe(true);
 expect((await(await recover(c)).json()).data.state).toBe('saved');expect((await(await recover(c)).json()).data.state).toBe('saved');
 expect((await admin.from('clinical_segments').select('id').eq('consultation_id',cid)).data).toHaveLength(1);expect(transmit).not.toHaveBeenCalled();
});
beforeAll(async()=>{vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL',cfg.API_URL);vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY',cfg.ANON_KEY);vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY',cfg.SERVICE_ROLE_KEY);vi.stubEnv('APP_ORIGIN',origin);
 const native=globalThis.fetch;vi.stubGlobal('fetch',((input:RequestInfo|URL,init?:RequestInit)=>{const url=new URL(input instanceof Request?input.url:String(input));if(!['localhost','127.0.0.1'].includes(url.hostname))throw new Error('External network forbidden in speech integration');return native(input,init);}) as typeof fetch);
 for(const [name,role] of [['doctorA','doctor'],['patientA','patient']]){const appId=randomUUID(),email='speech.'+randomUUID()+'@synthetic.example.test',password=randomUUID()+randomUUID();const user=await admin.auth.admin.createUser({email,password,email_confirm:true});expect(user.error).toBeNull();expect((await admin.from('users').insert({id:appId,auth_user_id:user.data.user!.id,email,name:'Synthetic speech '+role,role,is_active:true})).error).toBeNull();fixture.actors[name]={appId,email,password};}
 fixture.ids.patientA=randomUUID();expect((await admin.from('patients').insert({id:fixture.ids.patientA,user_id:fixture.actors.patientA.appId,name:'Synthetic speech patient'})).error).toBeNull();expect((await admin.from('workspace_memberships').insert({workspace_id:fixture.ids.workspaceA,user_id:fixture.actors.doctorA.appId,role:'doctor'})).error).toBeNull();expect((await admin.from('care_relationships').insert({patient_id:fixture.ids.patientA,provider_id:fixture.actors.doctorA.appId,workspace_id:fixture.ids.workspaceA,scope:'clinical',granted_by:fixture.actors.patientA.appId})).error).toBeNull();
 for(const name of ['doctorA','doctorB','patientA','reception']){const c=make(),a=fixture.actors[name];expect((await c.client.auth.signInWithPassword({email:a.email,password:a.password})).error).toBeNull();clients[name]=c.client;jars[name]=c.jar;}
});
beforeEach(()=>{state.transport=null;});afterAll(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
it('bounded service-only lease recovery preserves uncertainty and its reservation without resending',async()=>{
 const cid=await encounter(),c=command(cid);await allowance(cid);const sha=createHash('sha256').update(bytes).digest('hex');
 const admitted=await clients.doctorA.rpc('speech_admit',{k:c.key,cid,sid:c.segment,seq:0,expected:0,sha,duration:1000,bytes:bytes.length});expect(admitted.error).toBeNull();const oid=admitted.data;
 expect((await admin.rpc('speech_reserve',{oid,budget_ref:authRef,sha,duration:1000})).data).toBe(true);
 expect((await admin.from('speech_operations').update({lease_until:new Date(Date.now()-1000).toISOString()}).eq('id',oid)).error).toBeNull();
 expect((await clients.doctorA.rpc('speech_reconcile')).error?.code).toBe('42501');
 const recovered=await admin.rpc('speech_reconcile');expect(recovered.error).toBeNull();expect(recovered.data).toBeGreaterThanOrEqual(1);
 const transmit=vi.fn(async()=>reply());state.transport=offlineDeepgramTransport(authRef,transmit);expect((await(await call(c)).json()).data.state).toBe('outcome_unknown');expect(transmit).not.toHaveBeenCalled();
 expect((await admin.from('speech_allowances').select('used_requests,used_audio_ms').eq('consultation_id',cid).single()).data).toEqual({used_requests:1,used_audio_ms:1000});
});
it('normal capability is disabled and role/workspace denial precedes any provider or transcript operation',async()=>{const cid=await encounter();state.jar=jars.doctorA;const cap=await GET(new Request(origin),{params:Promise.resolve({id:cid})});expect(cap.status).toBe(200);expect((await cap.json()).data.available).toBe(false);expect((await call(command(cid),bytes,'patientA')).status).toBe(403);expect((await call(command(cid),bytes,'doctorB')).status).toBe(404);expect((await clients.reception.from('speech_operations').select('*')).data).toEqual([]);});
it('disabled admission and same-key retry persist one unavailable result without pretending a segment was saved',async()=>{const cid=await encounter(),c=command(cid);const a=await call(c);expect(a.status).toBe(202);const result=(await a.json()).data;expect(result.state).toBe('unavailable');expect((await(await call(c)).json()).data).toEqual(result);expect((await admin.from('clinical_segments').select('id').eq('consultation_id',cid)).data).toEqual([]);const changed=new Uint8Array(bytes);changed[44]=1;expect((await call(c,changed)).status).toBe(409);expect((await call(command(cid),new Uint8Array(50))).status).toBe(422);});
it('retained adapter goes through the actual handler and durable save; returning Auth sees exactly one final unknown-speaker speech segment',async()=>{const cid=await encounter(),c=command(cid);await allowance(cid);const transmit=vi.fn(async(request:Parameters<Parameters<typeof offlineDeepgramTransport>[1]>[0])=>{const url=new URL(request.url);expect(url.searchParams.get('model')).toBe('nova-2');expect(url.searchParams.get('language')).toBe('hi');expect(url.searchParams.getAll('keywords')).toContain('paracetamol:5');expect(request.headers).not.toHaveProperty('authorization');return reply();});state.transport=offlineDeepgramTransport(authRef,transmit);
 const first=await call(c);expect(first.status).toBe(200);const result=(await first.json()).data;expect(result.state).toBe('saved');expect((await(await call(c)).json()).data).toEqual(result);expect(transmit).toHaveBeenCalledOnce();
 expect((await clients.doctorA.auth.signOut()).error).toBeNull();const fresh=make(),a=fixture.actors.doctorA;expect((await fresh.client.auth.signInWithPassword({email:a.email,password:a.password})).error).toBeNull();clients.doctorA=fresh.client;jars.doctorA=fresh.jar;state.jar=fresh.jar;const view=await clinicalDetail(new Request(origin),{params:Promise.resolve({id:cid})});expect(view.status).toBe(200);const d=(await view.json()).data;expect(d.segments).toHaveLength(1);expect(d.segments[0]).toMatchObject({id:c.segment,text,speaker:'unknown',language:'unknown',source_type:'speech',start_ms:0,end_ms:1000});expect(d.visit.revision).toBe(1);
});
it('interim output is rejected and consumes its bounded reservation without committing final text',async()=>{const cid=await encounter(),c=command(cid);await allowance(cid,1);state.transport=offlineDeepgramTransport(authRef,async()=>({...reply(),is_final:false}));expect((await(await call(c)).json()).data.state).toBe('rejected');expect((await admin.from('clinical_segments').select('id').eq('consultation_id',cid)).data).toEqual([]);const used=await admin.from('speech_allowances').select('used_requests,used_audio_ms').eq('consultation_id',cid).single();expect(used.error).toBeNull();expect(used.data).toEqual({used_requests:1,used_audio_ms:1000});const second={...command(cid)};expect((await(await call(second)).json()).data.state).toBe('unavailable');});
it('durable validated response recovery commits without another provider transmission',async()=>{const cid=await encounter(),c=command(cid);await allowance(cid);const sha=createHash('sha256').update(bytes).digest('hex');const admitted=await clients.doctorA.rpc('speech_admit',{k:c.key,cid,sid:c.segment,seq:0,expected:0,sha,duration:1000,bytes:bytes.length});expect(admitted.error).toBeNull();const oid=admitted.data;expect((await admin.rpc('speech_reserve',{oid,budget_ref:authRef,sha,duration:1000})).data).toBe(true);expect((await admin.rpc('speech_result',{oid,next_state:'responded',transcript:text,request_id:'synthetic-crash-after-response'})).data).toBe(true);const transmit=vi.fn(async()=>reply());state.transport=offlineDeepgramTransport(authRef,transmit);expect((await(await call(c)).json()).data.state).toBe('saved');expect(transmit).not.toHaveBeenCalled();});
it('global concurrency and abort after the send marker never trigger an automatic uncertain resend',async()=>{const cid=await encounter(),other=await encounter(),c=command(cid),second=command(other);await allowance(cid);await allowance(other);let entered!:()=>void;const started=new Promise<void>(r=>{entered=r;});const transport:SpeechTransport={mode:'offline_fixture',authorizationRef:authRef,transcribe:vi.fn(async(_audio:Uint8Array,signal:AbortSignal)=>{entered();return new Promise<SpeechReply>((_,reject)=>signal.addEventListener('abort',()=>reject(Error('lost response')),{once:true}));})};state.transport=transport;const controller=new AbortController(),pending=call(c,bytes,'doctorA',controller.signal);await started;expect((await(await call(second)).json()).data.state).toBe('admitted');controller.abort();expect((await(await pending).json()).data.state).toBe('outcome_unknown');expect((await(await call(c)).json()).data.state).toBe('outcome_unknown');expect(transport.transcribe).toHaveBeenCalledOnce();expect((await admin.from('speech_allowances').select('used_requests,used_audio_ms').eq('consultation_id',cid).single()).data).toEqual({used_requests:1,used_audio_ms:1000});});
it('care revocation during a response prevents final publication and future private reads',async()=>{const cid=await encounter(),c=command(cid);await allowance(cid);const filter=()=>admin.from('care_relationships').update({revoked_at:new Date().toISOString()}).eq('patient_id',fixture.ids.patientA).eq('provider_id',fixture.actors.doctorA.appId).eq('scope','clinical');state.transport=offlineDeepgramTransport(authRef,async()=>{expect((await filter()).error).toBeNull();return reply();});try{expect((await call(c)).status).toBe(404);state.jar=jars.doctorA;expect((await GET(new Request(origin+'?operation='+c.key),{params:Promise.resolve({id:cid})})).status).toBe(404);expect((await admin.from('clinical_segments').select('id').eq('consultation_id',cid)).data).toEqual([]);}finally{expect((await admin.from('care_relationships').update({revoked_at:null}).eq('patient_id',fixture.ids.patientA).eq('provider_id',fixture.actors.doctorA.appId).eq('scope','clinical')).error).toBeNull();}});
it('prepared live-mode reservation binds exact audio scope and pacing while transport remains a zero-network double',async()=>{
 const missing=await encounter();state.transport={...offlineDeepgramTransport('not-provisioned',async()=>reply()),mode:'live'};state.jar=jars.doctorA;const noAllowance=await GET(new Request(origin),{params:Promise.resolve({id:missing})});expect((await noAllowance.json()).data.available).toBe(false);
 sql(readFileSync(root+'/docs/rollout/nova3-model-binding.sql','utf8'));
 vi.stubEnv('AI_SPEECH_MODEL','nova-3-medical');vi.stubEnv('AI_SPEECH_LANGUAGE','multi');
 const cid=await encounter(),c=command(cid),ref='isolated-live-wire-'+randomUUID();expect((await admin.from('speech_allowances').insert({authorization_ref:ref,actor_id:fixture.actors.doctorA.appId,consultation_id:cid,mode:'live',model:'nova-3-medical',requested_language:'multi',enabled:true,ends_at:new Date(Date.now()+3600000).toISOString(),max_requests:2,max_audio_ms:3000,min_interval_seconds:60})).error).toBeNull();
 const send=vi.fn(async()=>{const reservation=await admin.from('speech_allowances').select('used_requests,used_audio_ms').eq('authorization_ref',ref).single();expect(reservation.error).toBeNull();expect(reservation.data).toEqual({used_requests:1,used_audio_ms:1000});return reply();});state.transport=deepgramTransport('live',ref,send,targetedSpeech);
 state.jar=jars.doctorA;const beforeCapture=await GET(new Request(origin),{params:Promise.resolve({id:cid})});expect((await beforeCapture.json()).data).toMatchObject({available:true,mode:'live',maxClipMs:3000});expect(send).not.toHaveBeenCalled();
 expect((await(await call(c)).json()).data.state).toBe('saved');expect((await(await recover(c)).json()).data.state).toBe('saved');expect(send).toHaveBeenCalledOnce();
 const paced=await GET(new Request(origin),{params:Promise.resolve({id:cid})});expect((await paced.json()).data.available).toBe(false);expect(send).toHaveBeenCalledOnce();
 const next={...command(cid),sequence:1,revision:1};expect((await(await call(next)).json()).data.state).toBe('unavailable');expect(send).toHaveBeenCalledOnce();
 state.transport=offlineDeepgramTransport(ref,send);expect((await(await call({...next,key:randomUUID(),segment:randomUUID()})).json()).data.state).toBe('unavailable');expect(send).toHaveBeenCalledOnce();
 expect((await clients.patientA.rpc('speech_reserve',{oid:randomUUID(),budget_ref:ref,sha:'0'.repeat(64),duration:1000,execution_mode:'live'})).error?.code).toBe('42501');
});

it('saves sixty seconds once with raw output distinct from clinical text',async()=>{
 const cid=await encounter(),c=command(cid),audio=encodeWav(new Float32Array(16000*60),16000),raw=reply();
 await allowance(cid,1);expect((await admin.from('speech_allowances').update({max_audio_ms:60000}).eq('authorization_ref',authRef).eq('consultation_id',cid)).error).toBeNull();
 const send=vi.fn(async()=>raw);state.transport=offlineDeepgramTransport(authRef,send);
 expect((await(await call(c,audio)).json()).data.state).toBe('saved');
 expect((await(await call(c,audio)).json()).data.state).toBe('saved');expect(send).toHaveBeenCalledOnce();
 const saved=await admin.from('speech_operations').select('duration_ms,byte_count,raw_provider_response,response_text').eq('consultation_id',cid).single();expect(saved.error).toBeNull();expect(saved.data).toMatchObject({duration_ms:60000,byte_count:1920044,raw_provider_response:raw,response_text:text});
 const budget=await admin.from('speech_allowances').select('used_requests,used_audio_ms').eq('authorization_ref',authRef).eq('consultation_id',cid).single();expect(budget.error).toBeNull();expect(budget.data).toEqual({used_requests:1,used_audio_ms:60000});
});

it('stream receipt preserves actual duration/hash, charges full reserved cap once and is service-only',async()=>{
 const cid=await encounter(),c=command(cid),ref='stream-'+randomUUID(),sha='a'.repeat(64);
 expect((await admin.from('speech_allowances').insert({authorization_ref:ref,actor_id:fixture.actors.doctorA.appId,consultation_id:cid,mode:'live',enabled:true,ends_at:new Date(Date.now()+3600000).toISOString(),max_requests:1,max_audio_ms:60000})).error).toBeNull();
 const admitted=await clients.doctorA.rpc('speech_admit',{k:c.key,cid,sid:c.segment,seq:0,expected:0,sha,duration:60000,bytes:1920044});expect(admitted.error).toBeNull();const oid=admitted.data;
 expect((await admin.rpc('speech_reserve',{oid,budget_ref:ref,sha,duration:60000,execution_mode:'live'})).data).toBe(true);
 expect((await clients.doctorA.rpc('speech_stream_mark',{oid})).error?.code).toBe('42501');expect((await admin.rpc('speech_stream_mark',{oid})).data).toBe(true);expect((await admin.rpc('speech_stream_mark',{oid})).data).toBe(false);
 const receipt={oid,sha:'b'.repeat(64),pcm_bytes:32000,transcript:text,request_id:'synthetic-stream',raw:{transport:'streaming',finalResults:[reply()]}};
 expect((await clients.doctorA.rpc('speech_stream_receipt',receipt)).error?.code).toBe('42501');expect((await admin.rpc('speech_stream_receipt',receipt)).data).toBe(true);expect((await admin.rpc('speech_stream_receipt',receipt)).data).toBe(false);
 expect((await clients.doctorA.rpc('speech_commit',{oid})).data.state).toBe('saved');const saved=await admin.from('speech_operations').select('duration_ms,byte_count,audio_sha256,raw_provider_response').eq('id',oid).single();expect(saved.error).toBeNull();expect(saved.data).toMatchObject({duration_ms:1000,byte_count:32044,audio_sha256:'b'.repeat(64),raw_provider_response:receipt.raw});
 const usage=await admin.from('speech_allowances').select('used_requests,used_audio_ms').eq('authorization_ref',ref).single();expect(usage.error).toBeNull();expect(usage.data).toEqual({used_requests:1,used_audio_ms:60000});
});

it('three-minute stream has a full-session lease, bounded receipt and one nonrefundable reservation',async()=>{
 const cid=await encounter(),c=command(cid),ref='stream-'+randomUUID(),sha='a'.repeat(64);
 expect((await admin.from('speech_allowances').insert({authorization_ref:ref,actor_id:fixture.actors.doctorA.appId,consultation_id:cid,mode:'live',enabled:true,ends_at:new Date(Date.now()+3600000).toISOString(),max_requests:1,max_audio_ms:180000})).error).toBeNull();
 const admitted=await clients.doctorA.rpc('speech_admit',{k:c.key,cid,sid:c.segment,seq:0,expected:0,sha,duration:180000,bytes:5760044});expect(admitted.error).toBeNull();const oid=admitted.data;
 expect((await admin.rpc('speech_reserve',{oid,budget_ref:ref,sha,duration:180000,execution_mode:'live'})).data).toBe(true);
 expect((await clients.doctorA.rpc('speech_stream_mark',{oid})).error?.code).toBe('42501');expect((await admin.rpc('speech_stream_mark',{oid})).data).toBe(true);expect((await admin.rpc('speech_stream_mark',{oid})).data).toBe(false);
 expect(sql("select extract(epoch from lease_until-created_at)>200 from public.speech_operations where id='"+oid+"'")).toBe('t');
 const receipt={oid,sha:'b'.repeat(64),pcm_bytes:5760000,transcript:text,request_id:'synthetic-stream',raw:{transport:'streaming',finalResults:[reply()]}};
 expect((await admin.rpc('speech_stream_receipt',{...receipt,pcm_bytes:5760002})).error?.message).toBe('INVALID_AUDIO');
 expect((await clients.doctorA.rpc('speech_stream_receipt',receipt)).error?.code).toBe('42501');expect((await admin.rpc('speech_stream_receipt',receipt)).data).toBe(true);expect((await admin.rpc('speech_stream_receipt',receipt)).data).toBe(false);
 expect((await clients.doctorA.rpc('speech_commit',{oid})).data.state).toBe('saved');const saved=await admin.from('speech_operations').select('duration_ms,byte_count,audio_sha256,raw_provider_response').eq('id',oid).single();expect(saved.error).toBeNull();expect(saved.data).toMatchObject({duration_ms:180000,byte_count:5760044,audio_sha256:'b'.repeat(64),raw_provider_response:receipt.raw});
 const usage=await admin.from('speech_allowances').select('used_requests,used_audio_ms').eq('authorization_ref',ref).single();expect(usage.error).toBeNull();expect(usage.data).toEqual({used_requests:1,used_audio_ms:180000});
});

it('checkpoints real provider finals through caller Auth, preserves corrections and never duplicates the stop receipt',async()=>{
 const cid=await encounter(),c=command(cid),ref='checkpoint-'+randomUUID(),sha='c'.repeat(64);
 expect((await admin.from('speech_allowances').insert({authorization_ref:ref,actor_id:fixture.actors.doctorA.appId,consultation_id:cid,mode:'live',enabled:true,ends_at:new Date(Date.now()+3600000).toISOString(),max_requests:1,max_audio_ms:60000})).error).toBeNull();
 const a=await clients.doctorA.rpc('speech_admit',{k:c.key,cid,sid:c.segment,seq:0,expected:0,sha,duration:60000,bytes:1920044});expect(a.error).toBeNull();const oid=a.data;
 expect((await admin.rpc('speech_reserve',{oid,budget_ref:ref,sha,duration:60000,execution_mode:'live'})).data).toBe(true);expect((await admin.rpc('speech_stream_mark',{oid})).data).toBe(true);
 const stage={oid,span_ms:0,transcript:'Dose is 5 mg.',raw:{synthetic:true,is_final:true}};
 expect((await clients.doctorA.rpc('speech_stream_stage',stage)).error?.code).toBe('42501');expect((await admin.rpc('speech_stream_stage',stage)).data).toBe(true);
 expect((await clients.patientA.rpc('speech_stream_checkpoint',{oid,span_ms:0})).error?.message).toBe('NOT_FOUND');expect((await clients.doctorB.rpc('speech_stream_checkpoint',{oid,span_ms:0})).error?.message).toBe('NOT_FOUND');
 const first=await clients.doctorA.rpc('speech_stream_checkpoint',{oid,span_ms:0});expect(first.error).toBeNull();expect(first.data.revision).toBe(1);
 expect((await clients.doctorA.rpc('speech_stream_checkpoint',{oid,span_ms:0})).data.id).toBe(first.data.id);
 expect((await admin.rpc('speech_stream_stage',{...stage,transcript:'10 mg'})).error?.message).toBe('FINAL_SPAN_CHANGED');
 expect((await admin.rpc('speech_stream_stage',{...stage,span_ms:2000,transcript:'Sorry, the dose is 10 mg, not 5 mg.'})).data).toBe(true);
 const second=await clients.doctorA.rpc('speech_stream_checkpoint',{oid,span_ms:2000});expect(second.error).toBeNull();expect(second.data.revision).toBe(2);
 const interimSaved=await clients.doctorA.from('clinical_segments').select('text').eq('consultation_id',cid).order('sequence');expect(interimSaved.error).toBeNull();expect(interimSaved.data?.map(x=>x.text)).toEqual(['Dose is 5 mg.','Sorry, the dose is 10 mg, not 5 mg.']);
 expect((await admin.rpc('speech_stream_receipt',{oid,sha:'d'.repeat(64),pcm_bytes:96000,transcript:'Dose is 5 mg. Sorry, the dose is 10 mg, not 5 mg.',request_id:'synthetic-checkpoints',raw:{transport:'streaming',finalResults:[stage.raw]}})).data).toBe(true);
 expect((await clients.doctorA.rpc('speech_commit',{oid})).data).toMatchObject({state:'saved',revision:2});expect((await clients.doctorA.rpc('speech_commit',{oid})).data.state).toBe('saved');
 expect((await clients.doctorA.from('clinical_segments').select('id').eq('consultation_id',cid)).data).toHaveLength(2);
});

it('enforces pre-admission care revocation, oversized audio bounds, invalid receipt hashes, and allowance exhaustion',async()=>{
 // Use a dedicated synthetic doctor/patient/workspace so doctorA's 20/day limit and doctorB's fixture counts stay untouched.
 const docId=randomUUID(),patUserId=randomUUID(),patId=randomUUID(),wsId=randomUUID();
 const docEmail=`speech-reg-doc.${randomUUID()}@synthetic.example.test`,patEmail=`speech-reg-pat.${randomUUID()}@synthetic.example.test`,pw=randomUUID()+randomUUID();
 const [du,pu]=await Promise.all([
  admin.auth.admin.createUser({email:docEmail,password:pw,email_confirm:true}),
  admin.auth.admin.createUser({email:patEmail,password:pw,email_confirm:true}),
 ]);
 expect(du.error).toBeNull();expect(pu.error).toBeNull();
 expect((await admin.from('users').insert([
  {id:docId,auth_user_id:du.data.user!.id,email:docEmail,name:'Synthetic Reg Doc',role:'doctor',is_active:true},
  {id:patUserId,auth_user_id:pu.data.user!.id,email:patEmail,name:'Synthetic Reg Pat',role:'patient',is_active:true},
 ])).error).toBeNull();
 expect((await admin.from('workspaces').insert({id:wsId,name:'Synthetic Speech Reg',is_demo:true})).error).toBeNull();
 expect((await admin.from('patients').insert({id:patId,user_id:patUserId,name:'Synthetic Reg Pat'})).error).toBeNull();
 expect((await admin.from('workspace_memberships').insert({workspace_id:wsId,user_id:docId,role:'doctor'})).error).toBeNull();
 expect((await admin.from('care_relationships').insert({patient_id:patId,provider_id:docId,workspace_id:wsId,scope:'clinical',granted_by:patUserId})).error).toBeNull();

 const reg=make();
 expect((await reg.client.auth.signInWithPassword({email:docEmail,password:pw})).error).toBeNull();
 clients.regDoc=reg.client;jars.regDoc=reg.jar;

 const enc=await clients.regDoc.rpc('clinical_mutate',{k:randomUUID(),command:{action:'create',patientId:patId,workspaceId:wsId}});expect(enc.error).toBeNull();
 const cid=enc.data.consultationId as string,c=command(cid);

 // Construct a raw 61-second WAV (bypassing encodeWav's 60s client cap) to verify HTTP server rejection
 const oversized=new Uint8Array(44+16000*61*2);
 oversized.set(bytes.slice(0,44),0);
 const dv=new DataView(oversized.buffer);
 dv.setUint32(4,oversized.length-8,true);
 dv.setUint32(40,oversized.length-44,true);
 expect((await call(c,oversized,'regDoc')).status).toBe(413);
 expect((await admin.from('speech_operations').select('id').eq('consultation_id',cid)).data).toEqual([]);

 await admin.from('care_relationships').update({revoked_at:new Date().toISOString()}).eq('patient_id',patId).eq('provider_id',docId).eq('scope','clinical');
 try{
  expect((await call(c,bytes,'regDoc')).status).toBe(404);
  expect((await admin.from('speech_operations').select('id').eq('consultation_id',cid)).data).toEqual([]);
 }finally{
  await admin.from('care_relationships').update({revoked_at:null}).eq('patient_id',patId).eq('provider_id',docId).eq('scope','clinical');
 }

 const ref='bounds-'+randomUUID(),sha='e'.repeat(64);
 expect((await admin.from('speech_allowances').insert({authorization_ref:ref,actor_id:docId,consultation_id:cid,mode:'live',model:'nova-3-medical',requested_language:'multi',enabled:true,ends_at:new Date(Date.now()+3600000).toISOString(),max_requests:1,max_audio_ms:60000})).error).toBeNull();
 const a1=await clients.regDoc.rpc('speech_admit',{k:c.key,cid,sid:c.segment,seq:0,expected:0,sha,duration:60000,bytes:1920044});expect(a1.error).toBeNull();
 expect((await admin.rpc('speech_bind_target',{oid:a1.data,budget_ref:ref})).data).toBe(true);
 expect((await admin.rpc('speech_reserve',{oid:a1.data,budget_ref:ref,sha,duration:60000,execution_mode:'live'})).data).toBe(true);
 expect((await admin.rpc('speech_stream_mark',{oid:a1.data})).data).toBe(true);
 expect((await admin.rpc('speech_stream_receipt',{oid:a1.data,sha:'not-a-sha',pcm_bytes:32000,transcript:text,request_id:'bad-sha',raw:{transport:'streaming'}})).error?.message).toBe('INVALID_AUDIO');
 expect((await admin.rpc('speech_stream_receipt',{oid:a1.data,sha:'f'.repeat(64),pcm_bytes:32001,transcript:text,request_id:'odd-bytes',raw:{transport:'streaming'}})).error?.message).toBe('INVALID_AUDIO');
 expect((await admin.rpc('speech_stream_receipt',{oid:a1.data,sha:'f'.repeat(64),pcm_bytes:32000,transcript:text,request_id:'ok-receipt',raw:{transport:'streaming'}})).data).toBe(true);
 expect((await clients.regDoc.rpc('speech_commit',{oid:a1.data})).data.state).toBe('saved');
 const c2={...command(cid),sequence:1,revision:1};
 const a2=await clients.regDoc.rpc('speech_admit',{k:c2.key,cid,sid:c2.segment,seq:1,expected:1,sha,duration:1000,bytes:32044});expect(a2.error).toBeNull();
 expect((await admin.rpc('speech_bind_target',{oid:a2.data,budget_ref:ref})).data).toBe(true);
 expect((await admin.rpc('speech_reserve',{oid:a2.data,budget_ref:ref,sha,duration:1000,execution_mode:'live'})).data).toBe(false);
});
