const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')
const {createSubtitleSettings}=require('../streaming/subtitle-settings.cjs')
const {createArabicSearch,subtitleSession}=require('../streaming/arabic-subtitles.cjs')
test('provider preferences persist, allow none, and never expose secrets',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dekoy-settings-'))
 t.after(()=>fs.rm(root,{recursive:true,force:true}))
 const keys=new Map()
 const settings=createSubtitleSettings(root,keys)
 const rows=await settings.run('subtitle-settings')
 assert.equal(rows.length,5)
 assert(rows.every(p=>p.enabled))
 await Promise.all(rows.map(({id})=>settings.run('subtitle-enabled',{id,enabled:false})))
 assert.deepEqual(await createSubtitleSettings(root,keys).enabled(),[])
 for(const {id,requiresKey} of rows){
  const save=()=>settings.run('subtitle-key',{id,key:'test-secret'})
  if(!requiresKey){await assert.rejects(save);continue}
  const result=await save()
  assert(!JSON.stringify(result).includes('test-secret'))
  assert(result.find(row=>row.id===id).saved)
  keys.remove=keys.delete
  await settings.run('subtitle-remove',{id})
  assert(!keys.has(id))
 }
 await assert.rejects(settings.run('subtitle-key',{id:'../invalid'}))
 await assert.rejects(settings.run('subtitle-enabled',{id:'subdl',enabled:'false'}))
 await settings.run('subtitle-enabled',{id:'subsource',enabled:true})
 assert.deepEqual(await settings.enabled(),['subsource'])
})
test('disabled services skip both identity requests and credential reads',async()=>{
 const calls=[]
 const search=createArabicSearch({keys:{get:id=>{calls.push(id)}},request:()=>{calls.push('http');throw Error()}})
 assert.deepEqual(await search({aniId:154587,episode:1},{},undefined,[]),[])
 assert.deepEqual(calls,[])
 await search({aniId:154587,episode:1},{},undefined,['subdl'])
 assert.deepEqual(calls,['subdl'])
})
test('ranked sidecars have distinct tokens and are all cleaned up',async()=>{
 const files=[]
 const session=subtitleSession({},'',(line,provider,index)=>{
  const token=line.trim().split(' ')[1]
  files.push({file:path.join(os.tmpdir(),'dekoy-'+token+'.ar.srt'),provider,index})
 },async()=>['subdl','subsource','wyzie','opensubtitles','animetosho'].map(provider=>({provider,text:provider})))
 try{
  await session.request()
  assert.equal(files.length,5)
  for(const [i,{file,provider,index}] of files.entries()){
   assert.equal(index,i)
   assert.equal(await fs.readFile(file,'utf8'),provider)
  }
 }finally{await session.close()}
 for(const {file} of files)await assert.rejects(fs.stat(file),{code:'ENOENT'})
})
