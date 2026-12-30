import {deletionHandler} from '../supabase/functions/delete-self/handler.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
const id='00000000-0000-4000-8000-000000000001'
const url='https://mock.invalid'
const seconds=1800000000
async function tryDelete({method='POST',token=true,confirm='DELETE',body,claims={},user={},verified=true}={}){
 const calls=[]
 const jwt='a.'+Buffer.from(JSON.stringify({role:'authenticated',sub:id,session_id:'session',amr:[{method:'oauth',timestamp:seconds}],...claims})).toString('base64url')+'.b'
 const run=deletionHandler({url,publicKey:'public',adminKey:'sb_secret_fixture',now:()=>seconds*1000,
  request:async (target,opts)=>{
   calls.push([target,opts])
   if(target===url+'/auth/v1/user')return Response.json({id,email_confirmed_at:'yesterday',...user},{status:verified?200:401})
   return Response.json({})
  }})
 const r=await run(new Request(url,{method,body,headers:{'x-dekoy-confirm':confirm,Authorization:token?'Bearer '+jwt:''}}))
 assert.equal(await r.text(),'')
 return {status:r.status,calls}
}
test('reject unauthenticated, unverified, stale, mismatched and caller-targeted deletion',async()=>{
 for(const args of [{method:'GET'},{token:false},{verified:false},{user:{is_anonymous:true}},{user:{email_confirmed_at:null}},
  {claims:{sub:'other'}},{claims:{role:'anon'}},{claims:{session_id:null}},{claims:{amr:[]}},
  {claims:{amr:[{method:'oauth',timestamp:seconds-305}]}},{claims:{amr:[{method:'recovery',timestamp:seconds}]}},
  {confirm:'no'},{body:'{"id":"other"}'}]){
  const {status,calls}=await tryDelete(args)
  assert(status>=400&&status<500)
  assert(!calls.some(([,o])=>o.method==='DELETE'))
 }
})
test('fresh Google or password login can delete only its own verified UID',async()=>{
 for(const method of ['oauth','password']){
  const {status,calls}=await tryDelete({claims:{amr:[{method,timestamp:seconds-20}]}})
  assert.equal(status,204)
  assert.equal(calls.length,2)
  assert.equal(calls[0][1].headers.apikey,'public')
  assert.equal(calls[1][0],url+'/auth/v1/admin/users/'+id)
  assert.equal(calls[1][1].method,'DELETE')
  assert.equal(calls[1][1].headers.apikey,'sb_secret_fixture')
 }
})
