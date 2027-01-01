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
test('offline reset wins over stale history, independently of edits and conflict choices',async t=>{
 let row=null
 const remote={user,async read(){return row},async write(expected,data){
  if(expected!==(row?.revision??0))return null
  row={revision:expected+1,data};return row.revision
 }}
 const db1=openProfiles(temp(t)),db2=openProfiles(temp(t))
 try{
  const a=account(db1,remote),b=account(db2,remote)
  a.save(0,fixture);await a.sync();await b.sync()
  const clear={...fixture,historyGeneration:1,recent:[],progress:[],activity:undefined}
  a.save(a.load().revision,clear)
  b.save(b.load().revision,{...fixture,list:[199],settings:{sound:false}})
  await b.sync();await a.sync()
  assert.deepEqual(row.data,clean({...clear,list:[199],settings:{sound:false}}))
  assert.throws(()=>a.save(a.load().revision,fixture),/conflict/)
  b.save(b.load().revision,{...fixture,list:[199,21],settings:{sound:false}})
  await b.sync()
  assert.deepEqual(b.load().data.progress,[])
  assert.deepEqual(row.data.list,[199,21])
  await a.sync()
  a.save(a.load().revision,{...a.load().data,recent:[199],progress:[{id:199,episodes:{1:{position:5,duration:1200,done:false}}}]})
  await a.sync();await b.sync()
  assert.equal(b.load().data.progress[0].episodes[1].position,5)
  a.save(a.load().revision,{...clear,historyGeneration:2,list:[]})
  b.save(b.load().revision,{...b.load().data,list:[21]})
  await a.sync()
  assert.equal((await b.sync()).state,'conflict')
  await b.sync('device',row.revision)
  assert.equal(row.data.historyGeneration,2)
  assert.deepEqual(row.data.list,[21])
  assert.deepEqual(row.data.progress,[])
  assert.deepEqual(row.data.recent,[])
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

test('all Settings fields survive v2, unknown fields, keys, paths and invalid values never travel',()=>{
 const schema=require('../settings-schema.js')
 assert.equal(schema.portable.length,51)
 for(const id of schema.portable)for(const value of schema.allowed[id]){
  assert.deepEqual(clean({...fixture,settings:{[id]:value}}).settings,{[id]:value})
 }
 const bad={providerKey:'secret',path:'C:/file',sub:'secret',hdr:1,top:'injected',subtitle_wyzie:'key',keySubDL:'secret',auto:true}
 assert.deepEqual(clean({...fixture,settings:bad}),fixture)
 assert.deepEqual(clean({...fixture,settings:{...bad,sound:false,top:'Trending'}}).settings,{top:'Trending',sound:false})
})
test('settings and library merge across offline edits, restart, old clients and conflicting changes',async t=>{
 let row=null
 const remote={user,async read(){return row},async write(expected,data){
  if(expected!==(row?.revision??0))return null
  row={revision:expected+1,data};return row.revision
 }}
 const root=temp(t),db1=openProfiles(temp(t))
 let db2=openProfiles(root)
 try{
  const a=account(db1,remote)
  let b=account(db2,remote)
  a.save(0,fixture);await a.sync();await b.sync()
  const change=(c,patch)=>{const r=c.load();c.save(r.revision,{...r.data,...patch})}
  change(a,{settings:{top:'Trending',hdr:true},autoplay:true})
  change(b,{profile:{...fixture.profile,goal:11},settings:{limit:'2 GB'},providers:['nekobt']})
  change(b,{settings:{limit:'2 GB',sound:true}})
  db2.close();db2=openProfiles(root);b=account(db2,remote)
  await a.sync();assert.equal((await b.sync()).state,'downloaded');await a.sync()
  assert.deepEqual(a.load().data,b.load().data)
  assert.deepEqual(row.data.settings,{top:'Trending',hdr:true,limit:'2 GB',sound:true})
  assert.equal(row.data.autoplay,true);assert.deepEqual(row.data.providers,['nekobt'])
  assert.equal(row.data.profile.goal,11);assert.deepEqual(row.data.progress,fixture.progress)
  const older={...row.data,profile:{goal:6}}
  delete older.settings
  await remote.write(row.revision,older)
  await a.sync();await b.sync()
  assert.equal(a.load().data.profile.goal,6);assert.equal(row.data.settings.top,'Trending')
  change(a,{settings:{...row.data.settings,top:'My List',sound:false}})
  change(b,{settings:{...row.data.settings,top:'Continue Watching',hdr:false}})
  await a.sync()
  const conflict=await b.sync()
  assert.equal(conflict.state,'conflict');assert.equal(b.load().data.settings.hdr,false)
  assert.equal((await b.sync('cloud',conflict.remote)).state,'downloaded')
  assert.deepEqual(row.data.settings,{top:'My List',limit:'2 GB',sound:false,hdr:false})
  await a.sync();assert.deepEqual(a.load().data,b.load().data)
 }finally{db1.close();db2.close()}
})

test('every supported setting replicates in both directions including explicit defaults',async t=>{
 const {portable,allowed,defaults}=require('../settings-schema.js')
 let row
 const remote={user,async read(){return row},async write(expected,data){
  if(expected!==(row?.revision||0))return null
  row={revision:expected+1,data:JSON.parse(JSON.stringify(data))};return row.revision
 }}
 const left=openProfiles(temp(t)),right=openProfiles(temp(t))
 try{
  const a=account(left,remote),b=account(right,remote)
  const settings=Object.fromEntries(portable.map(k=>[k,allowed[k].at(-1)]))
  a.save(0,{...fixture,settings})
  await a.sync();await b.sync()
  assert.deepEqual(b.load().data.settings,settings)
  const reset=Object.fromEntries(portable.map(k=>[k,defaults[k]]))
  b.save(b.load().revision,{...fixture,settings:reset})
  await b.sync();await a.sync()
  assert.deepEqual(a.load().data,{...fixture,settings:reset})
 }finally{left.close();right.close()}
})
