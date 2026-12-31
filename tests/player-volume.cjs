// Run after the native playback fixtures have been built. Each launch uses
// a fresh, muted player process with the same disposable local profile.
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const readline=require('node:readline')
const build=path.resolve(__dirname,'../native/DekoyPlayer/build')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'dekoy-volume-'))
const file=path.join(root,'Dekoy','player-volume.ini')
const mp4='Playback sample.mp4',mkv='再生 test.mkv'

async function play(media,expected,change,immediate=false){
 const child=spawn(path.join(build,'bin/DekoyPlayer.exe'),['--bridge-test',path.join(build,media)],{
  windowsHide:true,env:{...process.env,LOCALAPPDATA:root,DEKOY_TEST_VOLUME:'1'}
 })
 const exit=once(child,'exit')
 const timeout=setTimeout(()=>child.kill(),15000)
 const lines=readline.createInterface({input:child.stdout})
 try{
  let first=true
  for await(const line of lines){
   const state=JSON.parse(line)
   if(!Number.isFinite(state.volume))continue
   assert.equal(state.muted,true)
   if(first){
    assert.equal(state.volume,expected,media+' startup level')
    if(change===undefined)break
    child.stdin.write('volume '+change+'\n')
    if(immediate)break
    first=false
   }else if(state.volume===change&&fs.existsSync(file))break
  }
  assert.equal(child.exitCode,null,'Player exited before reporting the expected level')
  child.stdin.end('stop\n')
  assert.equal((await exit)[0],0)
 }finally{
  clearTimeout(timeout)
  if(child.exitCode===null){child.kill();await exit}
 }
}

;(async()=>{
 try{
  await play(mp4,100,35)
  await play(mkv,35,0,true)
  await play(mp4,0,62.5,true)
  await play(mkv,62.5)
  console.log('PASS native volume across fresh players, rapid close, zero and fractional levels')
 }finally{
  fs.rmSync(root,{recursive:true,force:true,maxRetries:3})
 }
})()
