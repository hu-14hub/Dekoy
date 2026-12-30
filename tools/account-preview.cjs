'use strict'
// Local smoke launcher only. Never shipped. Run in the isolated accounts preview folder.
const fs=require('node:fs'), path=require('node:path'),{spawn}=require('node:child_process')
const app=__dirname
const edge=['ProgramFiles(x86)','ProgramFiles'].map(k=>path.join(process.env[k]||'','Microsoft','Edge','Application','msedge.exe')).find(p=>path.isAbsolute(p)&&fs.existsSync(p))
if(!edge)throw Error('Edge is required')
const test=process.argv.includes('--self-test')
const home=test?fs.mkdtempSync(path.join(require('node:os').tmpdir(),'dekoy-sanity-')):path.join(process.env.LOCALAPPDATA,'DekoyGooglePreview2')
const browser=path.join(home,'Edge')
for(const d of [home,browser,path.join(home,'Dekoy')]){
 if(!fs.existsSync(d))fs.mkdirSync(d)
 if(fs.lstatSync(d).isSymbolicLink()||fs.realpathSync(d).toLowerCase()!==d.toLowerCase())throw Error('Unexpected preview path')
}
const localAppData=process.env.LOCALAPPDATA
process.env.LOCALAPPDATA=home
process.argv.push('--desktop')
const player=require('./player-process.cjs').createPlayer(undefined,async()=>({sources:[]}),{},undefined,{preferencesOnly:true})
const server=require('./serve.cjs').createDekoyServer(player,{browse:url=>require("./account-flow.cjs").openBrowser(url,localAppData)})
server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'Close DEKOY and any other account preview first.':'Cannot start the preview.');process.exitCode=1})
server.listen(test?0:4180,'127.0.0.1',async()=>{
 const url='http://127.0.0.1:'+server.address().port
 if(test){
  try{
   const r=await fetch(url+'/profile',{method:'POST',headers:{Origin:url,'Content-Type':'application/json','X-Dekoy-Profile':'e'.repeat(64)},body:JSON.stringify({account:true,scope:'',action:'status'})})
   const state=await r.json()
   if(!r.ok||state.scope!==''||!state.enabled)throw Error('Missing account support')
   const blocked=await fetch(url+'/player',{method:'POST',headers:{Origin:url,'Content-Type':'application/json','X-Dekoy-Session':require('node:crypto').randomUUID()},body:JSON.stringify({v:1,action:'open'})})
   if(blocked.status!==403)throw Error('Playback isolation failed')
   console.log('PASS extracted account service, empty isolated preview, no browser or credentials')
  }finally{server.close();server.closeAllConnections()}
  return
 }
 console.log('DEKOY account preview. Settings > Account. Use a test account.')
 console.log('Keep this window open. Close the preview browser first, then press Enter here to stop.')
 console.log('No playback or updater in this preview. The signed-in profile persists separately.')
 const child=spawn(edge,['--user-data-dir='+browser,'--app='+url+'/#my-list'],{stdio:'ignore',detached:true})
 child.on('error',()=>{console.error('Edge could not open.');server.close();process.exitCode=1})
 child.unref()
 process.stdin.once('data',()=>{server.close();server.closeAllConnections();process.stdin.pause()})
})
