const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {openProfiles}=require('../profile-store.cjs')
const {account,connect}=require('../account/sync.cjs')
const {clean}=require('../profile-format.js')
const user='00000000-0000-4000-8000-000000000001'
const fixture={version:2,list:[21,199],recent:[21],autoplay:false,cards:[],progress:[
 {id:21,arc:true,updated:123,waiting:894,checkAfter:789,episodes:{893:{position:83.125,duration:1200,done:false}}}],
 profile:{name:'Test',bannerY:40,avatar:21,goal:6},activity:{'2026-1-2':33},providers:['nyaa'],playback:{source:'auto'}}
function temp(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dekoy-sqlite-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}))
 return root
}
test('SQLite durable, idempotent, revision checked, distinct owners',t=>{
 const root=temp(t)
 let db=openProfiles(root)
 try{
  assert.equal(db.put('a',0,fixture).revision,1)
  db.close();db=openProfiles(root)
  assert.deepEqual(db.get('a').data,fixture)
  assert.equal(db.put('a',0,fixture).revision,1)
  assert.equal(db.get('b').data,null)
  assert.throws(()=>db.put('a',0,{...fixture,list:[]}),/conflict/)
  assert.throws(()=>db.put('a',1,{...fixture,providers:['invalid']}))
  assert.deepEqual(db.get('a').data,fixture)
 }finally{db.close()}
})
test('v1 compatibility, secret exclusion and invalid data rejection',()=>{
 const v=clean({...fixture,version:1,token:'test'})
 assert.equal(v.profile,undefined);assert.equal(v.version,2)
 assert.deepEqual(clean({...fixture,apiKey:'test',profile:{...fixture.profile,token:'test'}}),fixture)
 for(const invalid of [{version:3},{list:[-1]},{activity:{bad:2}},{profile:{avatar:'file:///dummy'}},{progress:[{id:21,episodes:{1:{position:3,duration:1}}}]}])
  assert.throws(()=>clean({...fixture,...invalid}))
})
test('two devices, offline change, retry, competing edits, user isolation',async t=>{
 let row=null,offline=false
 const remote={user,async read(){if(offline)throw Error('offline');return row},
  async write(revision,data){if(revision!==(row?.revision??0))return null;row={revision:revision+1,data};return row.revision}}
 const db1=openProfiles(temp(t)),db2=openProfiles(temp(t))
 try{
  const a=account(db1,remote),b=account(db2,remote)
  a.save(0,fixture);assert.equal((await a.sync()).state,'uploaded')
  assert.equal((await b.sync(undefined,undefined,true)).state,'waiting')
  assert.equal(b.load().data,null)
  assert.equal((await b.sync()).state,'downloaded')
  assert.deepEqual(b.load().data,fixture)
  offline=true;b.save(1,{...fixture,list:[199]})
  await assert.rejects(b.sync(),/offline/);assert.equal(b.load().synced,false)
  offline=false;await b.sync();await a.sync()
  assert.deepEqual(a.load().data.list,[199])
  a.save(2,{...fixture,list:[21]});b.save(2,{...fixture,list:[]})
  await a.sync();assert.equal((await b.sync()).state,'conflict')
  assert.deepEqual(b.load().data.list,[]);assert.deepEqual(row.data.list,[21])
  assert.equal((await b.sync('device',row.revision-1)).state,'conflict')
  assert.equal((await b.sync('cloud',row.revision)).state,'downloaded')
  assert.deepEqual(b.load().data.list,[21])
  a.save(a.load().revision,{...fixture,list:[199]});await a.sync()
  b.save(b.load().revision,{...fixture,list:[]})
  assert.equal((await b.sync('device',row.revision)).state,'uploaded')
  assert.deepEqual(row.data.list,[])
  assert.equal(account(db1,{user:user.slice(0,-1)+'2'}).load().data,null)
 }finally{db1.close();db2.close()}
})
test('optional transport binds validated owner and rejects mismatched rows',async()=>{
 const options={project:'x'.repeat(20),publishableKey:'sb_publishable_test',accessToken:'test-only'}
 const remote=await connect(options,async(url,args)=>{
  assert.equal(args.redirect,'error')
  assert.equal(new URL(url).hostname,options.project+'.supabase.co')
  return Response.json(url.endsWith('/user')?{id:user}:[{owner:'wrong'}])
 })
 await assert.rejects(remote.read())
 await assert.rejects(connect({...options,project:'not a project'}))
})
test('profile endpoint enforces local origin, capability separation and stale writes',async()=>{
 const {endpoint}=require('../profile-store.cjs'),http=require('node:http')
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dekoy-route-'))
 const api=endpoint(root),s=http.createServer(api.handle)
 await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve))
 const origin='http://127.0.0.1:'+s.address().port
 const post=(data,key='a'.repeat(64),from=origin)=>fetch(origin+'/profile',{method:'POST',
  headers:{origin:from,'content-type':'application/json','X-Dekoy-Profile':key},body:JSON.stringify(data)})
 try{
  const read={action:'read'},put={action:'save',revision:0,data:fixture}
  assert.equal((await post(read,'')).status,403)
  assert.equal((await post(read,undefined,'https://example.org')).status,403)
  assert.equal((await post(put)).status,200)
  assert.equal((await (await post(read,'b'.repeat(64))).json()).data,null)
  assert.equal((await post({...put,data:{...fixture,list:[]}})).status,409)
  assert.deepEqual((await (await post(read)).json()).data,fixture)
 }finally{s.close();api.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:3})}
})

test('credentials and provider errors never appear in account responses',async t=>{
 const db=openProfiles(temp(t)),device='a'.repeat(64)
 const config={project:'x'.repeat(20),publishableKey:'sb_publishable_test'}
 const storage=()=>({async read(){return null},async write(){assert.fail('unexpected session')}})
 const payload={action:'login',email:'demo@example.invalid',password:'synthetic-input'}
 try{
  for(const [code,status,kind] of [['invalid_credentials',400,'denied'],['email_not_confirmed',400,'confirm'],
   ['email_address_not_authorized',403,'sender'],['over_email_send_rate_limit',429,'rate'],['unknown',503,'offline']]){
   const request=async()=>Response.json({error_code:code,msg:payload.password},{status})
   const run=require('../account-service.cjs').createAccounts('',db,{config,storage,request})
   await assert.rejects(run(device,payload),e=>e.kind===kind&&!e.message.includes(payload.password))
   assert.deepEqual(await run(device,{action:'status'}),{enabled:true,scope:''})
   await assert.rejects(run(device,{action:'read',scope:'no-such-session'}),{kind:'changed'})
  }
 }finally{db.close()}
})
