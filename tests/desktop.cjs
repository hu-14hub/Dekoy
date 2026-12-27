// Only the test process enables a loopback debugger. Use a temporary WebView2 profile.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const {spawn,execFileSync}=require('node:child_process')
const {setTimeout:delay}=require('node:timers/promises')
const {once}=require('node:events')
const root=path.resolve(__dirname,'..')
const openSubs=process.argv.includes('--opensubtitles')
const localAkudama=process.argv.includes('--local-akudama')
const multiSubs=process.argv.includes('--multi-subtitles')
const wyzieFixture=process.argv.includes('--wyzie-fixture')
const wyzieLive=process.argv.includes('--wyzie-subtitles')
const packaged=process.env.DEKOY_TEST_INSTALL
const exe=path.join(packaged||root,'DEKOY.exe')
const environment={...process.env}
if(process.env.DEKOY_TEST_SAMPLE)environment.DEKOY_ANIME4K='Balanced'
if(packaged){
 for(const key of Object.keys(environment))if(/^(path|node_path|node_options)$/i.test(key))delete environment[key]
 environment.PATH=path.join(process.env.SystemRoot,'System32')
}
const build=path.join(root,'native/DekoyPlayer/build')
const profile=fs.mkdtempSync(path.join(build,'desktop-test-'))
const library=path.join(profile,'library')
const origin='http://127.0.0.1:4180/'
const errors=[]
const mushoku=process.argv.includes('--public-mushoku')
const flagged=process.argv.includes('--public-flagged')
const provider=process.argv.find(arg=>arg.startsWith('--public-provider='))?.split('=')[1]
if(provider)assert(['tsukihime','animetosho','nyaa','nekobt'].includes(provider))
const publicAudioSync=process.argv.includes('--public-audio-sync')
const publicImport=process.argv.includes('--public-import')
const publicDrift=publicImport||process.argv.includes('--public-drift')
const publicSync=publicDrift||publicAudioSync||process.argv.includes('--public-sync')
const vadTest=process.argv.includes('--vad')
const importFormats=process.argv.includes('--import-formats')
const importDrift=process.argv.includes('--import-drift')
const driftTest=importDrift||process.argv.includes('--drift')
const audioSyncTest=driftTest||process.argv.includes('--audio-sync')
const monoTest=importFormats||audioSyncTest||vadTest||process.argv.includes('--mono')
const publicSegments=process.argv.includes('--public-provider-segments')
const smartPublic=publicSegments||process.argv.includes('--public-smart-subtitles')
const external=smartPublic||publicSync||process.argv.includes('--public-external')
const segmentFile=process.argv[2]==='--public-bleach-segments'?path.resolve(process.argv[3]):null
const akudama=process.argv.includes('--public-akudama')
const arabicStream=akudama||!!segmentFile||external||process.argv.includes('--public-arabic')
const publicTest=arabicStream||provider||flagged||mushoku||process.argv.includes('--public-erased')
const live=process.argv.includes('--live')
let app,p
async function start(){
 app=spawn(exe,[],{cwd:profile,env:{...environment,WEBVIEW2_USER_DATA_FOLDER:profile,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=0'+
   (process.argv.includes('--benchmark')?' --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"':''),
  DEKOY_LIBRARY:library,DEKOY_SOURCES:path.join(profile,'empty.json')}})
 await connect()
}
async function connect(){
 for(let i=0;i<120;i++){
  await delay(200)
  assert.equal(app.exitCode,null,'Close the running DEKOY desktop window before testing')
  const file=path.join(profile,'EBWebView','DevToolsActivePort')
  if(!fs.existsSync(file))continue
  const [port]=fs.readFileSync(file,'utf8').split(/\r?\n/)
  if(!Number(port))continue
  const browser=await chromium.connectOverCDP('http://127.0.0.1:'+port).catch(()=>null)
  if(!browser)continue
  p=browser.contexts()[0].pages()[0]
  if(!p||p.isClosed())continue
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(16000)
  await p.waitForURL(origin+'*',{waitUntil:'domcontentloaded'})
  return
 }
 throw Error('No test WebView2 endpoint')
}
async function close(){
 if(!app||app.exitCode!==null)return
 const ended=once(app,'exit')
 execFileSync('powershell.exe',['-NoProfile','-Command','(Get-Process -Id '+app.pid+').CloseMainWindow()'],{windowsHide:true})
 const timeout=setTimeout(()=>app.kill(),8000)
 const [code]=await ended
 clearTimeout(timeout)
 assert.equal(code,0)
 for(let i=0;i<30;i++){
  if(!await fetch(origin).catch(()=>null))return
  await delay(150)
 }
 throw Error('Desktop server did not exit')
}
// Compare the same local shell on this machine. Include process creation and WebView startup.
async function benchmark(){
 for(let run=1;run<=3;run++){
  const launch=Date.now()
  await start()
  await p.waitForFunction(()=>document.querySelector('#hero .ts-button')&&performance.getEntriesByName('first-contentful-paint').length)
  const metrics=await p.evaluate(()=>({
   paint:performance.timeOrigin+performance.getEntriesByName('first-contentful-paint')[0].startTime,
   dom:performance.timeOrigin+performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd
  }))
  await p.waitForTimeout(300)
  const cdp=await p.context().newCDPSession(p)
  await cdp.send('HeapProfiler.collectGarbage')
  const heap=await cdp.send('Runtime.getHeapUsage')
  console.log({run,firstPaintMs:Math.round(metrics.paint-launch),domMs:Math.round(metrics.dom-launch),jsHeapKiB:Math.round(heap.usedSize/1024)})
  await close()
 }
}
// Explicit opt-in only. Uses the actual WebView episode action and public swarm.
async function publicStream(id){
 // Let Windows background services keep their normal temp directory.
 const cache=path.join(require('node:os').tmpdir(),'Dekoy-Torrents')
 const sessions=()=>fs.existsSync(cache)?fs.readdirSync(cache).filter(n=>/^session-/.test(n)):[]
 const before=new Set(sessions())
 const added=()=>sessions().filter(n=>!before.has(n))
 const aniId=id||(mushoku?127720:21234)
 if(publicAudioSync)environment.DEKOY_AUDIO_SYNC_ONLY='1'
 if(publicImport)environment.DEKOY_IMPORT_TEST=path.join(profile,'Imported episode.srt')
 if(publicDrift)environment.DEKOY_DRIFT_TEST='1'
 if(publicSync)environment.DEKOY_SYNC_TEST='1'
 if(external)environment.NODE_OPTIONS='--require='+JSON.stringify(path.join(__dirname,'external-release.cjs'))
 if(arabicStream)environment.LOCALAPPDATA=profile
 if(smartPublic||akudama){
  const folder=path.join('Dekoy','SubtitleKeys')
  fs.mkdirSync(path.join(profile,folder),{recursive:true})
  for(const id of akudama?['subdl','subsource','wyzie']:['subdl','subsource']){
   if(akudama&&!fs.existsSync(path.join(process.env.LOCALAPPDATA,folder,id+'.dpapi')))continue
   const key=path.join(folder,id+'.dpapi')
   fs.copyFileSync(path.join(process.env.LOCALAPPDATA,key),path.join(profile,key))
  }
  if(publicSegments)environment.DEKOY_SEGMENT_TEST='1'
  if(!akudama)environment.DEKOY_SCORE_REPORT=path.join(profile,'selection.json')
 }
 if(provider||arabicStream){await start();await p.click('nav [data-route=browse]');await p.waitForSelector('input[type=search]')}
 if(flagged||provider||arabicStream){
  await p.evaluate(async id=>{
   const {data}=await new AniClient().request('detail',{id})
   registerAnime(data.Media)
  },id)
 }else{
  await start()
  await p.click('nav [data-route=browse]')
  await p.fill('input[type=search]',mushoku?'Mushoku Tensei':'ERASED')
 }
 await p.waitForFunction(id=>catalog[MediaModel.key(id)]?.aniId===id,aniId)
 await p.evaluate(id=>showEpisodes(MediaModel.key(id)),aniId)
 const source=p.locator('.episode-playback select')
 await source.locator('option[value=torrent]').waitFor({state:'attached'})
 await source.selectOption('torrent',{force:true})
 if(provider){
  await p.locator('.provider-toggle').press('Enter')
  await p.locator('.provider-options').waitFor()
  for(const box of await p.locator('.provider-options input').all()){
   if(await box.inputValue()!==provider)await box.uncheck()
  }
  await p.locator('.provider-options button').last().click()
  console.log('Testing provider',provider,aniId)
 }
 const play=p.locator('.episode-playback [data-play]')
 const episode=aniId===19603?0:1
 await p.locator('[data-watch$="-'+episode+'"][aria-pressed=true]').waitFor()
 assert.match(await play.innerText(),/^Play (S\d+ E\d+|Episode \d+|Movie)$/)
 const pending=p.waitForRequest(r=>r.url()===origin+'player'&&r.postDataJSON()?.action==='torrent')
 const startTime=performance.now()
 await play.click()
 const req=await pending
 const token=req.headers()['x-dekoy-session']
 async function command(action,value){
  const res=await fetch(origin+'player',{method:'POST',headers:{origin:origin.slice(0,-1),
   'content-type':'application/json','x-dekoy-session':token},
   body:JSON.stringify({v:1,action,value}),signal:AbortSignal.timeout(5000)})
  assert.equal(res.status,200)
  return res.json()
 }
 let previous='',buffered=false,observed=false
 async function until(predicate,ms,stopping=false){
  const end=performance.now()+ms
  while(performance.now()<end){
   const s=await command('state'),t=s.transfer
   if(s.state==='error'&&!stopping)throw Error(s.message)
   const phase=s.phase||s.state
   if(t?.target>0&&t.buffered>0)buffered=true
   if(!observed&&added().length)observed=true
   const done=predicate(s)
   if(previous!==phase||done){
    console.log(Math.round(performance.now()-startTime)+'ms',phase,s.position??'',flagged?[t?.group,t?.resolution,t?.peers,t?.downloaded,t?.length]:t??'')
    previous=phase
   }
   if(done)return s
   await delay(200)
  }
  throw Error('Timed out during '+previous)
 }
 try{
  assert.deepEqual(req.postDataJSON().value,{aniId,episode,...(provider?{providers:[provider]}:{})})
  const first=await until(s=>s.state==='playing'&&s.position>=1&&s.transfer,flagged?210000:300000)
  if(akudama){
   assert(first.duration>1200&&first.duration<1800)
   const loaded=await until(s=>s.externalArabic&&s.subtitleId>0&&s.autoSync.indexedCues>50,25000)
   const provider=['subdl','subsource','wyzie','animeTosho'].find(id=>loaded[id+'Subtitle'])||'opensubtitles'
   console.log('Selected',provider,loaded.subtitleId,loaded.autoSync)
   const cacheFile=path.join(profile,'Dekoy','subtitle-id-cache.json')
   if(fs.existsSync(cacheFile))assert(JSON.parse(fs.readFileSync(cacheFile,'utf8')).some(([k,id])=>k.startsWith('116566:')&&id==='tt12331342'))
   console.log('Recovered IMDb cached',fs.existsSync(cacheFile))
   for(const time of [83,145,83]){
    await command('seek',time)
    const cue=await until(s=>s.position>=time&&s.position<time+25&&s.state==='playing'&&s.arabicCue&&s.externalArabic,120000)
    assert.equal(cue.subtitleId,loaded.subtitleId)
    console.log('Akudama Drive Arabic cue',cue.position,cue.autoSync)
   }
   assert.deepEqual(errors,[])
   return
  }
  if(segmentFile){
   assert(Math.abs(first.duration-1475.157)<.5,'Expected the 24:35 cut of God of Thunder')
   const unchanged=importSubtitle(segmentFile)
   await until(s=>s.externalArabic&&s.subtitleId>0,12000)
   for(const [start,end,expected] of [[38,77,9],[222,251,21.1],[765,801,26],[1333,1336,26],[1447,1455,30.1],[1449,1451,30.1],[224,227,21.1],[39,42,9]]){
    await command('seek',start)
    let last=-1,visible=false
    const state=await until(s=>{
     if(s.position<start||s.position>end+5)return false
     if(Math.floor(s.position/6)!==last){
      console.log('Segment',s.position,s.autoSyncSeconds,s.syncCues,s.autoSync.matches)
      last=Math.floor(s.position/6)
     }
     if(s.arabicCue&&Math.abs(s.autoSyncSeconds-expected)<.35)visible=true
     return s.position>=end
    },(end-start+35)*1000)
    assert(state.externalArabic&&Math.abs(state.autoSyncSeconds-expected)<.35&&visible,JSON.stringify(state.autoSync))
   }
   unchanged()
   return
  }
  if(process.env.DEKOY_MONO_TEST){
   const sample=await until(s=>s.mono?.signal>10,12000)
   console.log('Public audio',sample.mono)
  }
  if(provider)assert.deepEqual(first.transfer.providers,[provider])
  if(provider||arabicStream)assert(observed)
  if(external){
   const loaded=await until(s=>s.externalArabic&&s.subtitleId>0,25000)
   console.log('External Arabic track',loaded.subtitleId)
   if(smartPublic){
    const scores=JSON.parse(fs.readFileSync(environment.DEKOY_SCORE_REPORT,'utf8'))
    console.log('Arabic selection',scores)
    assert(scores.length&&scores.every(r=>r.score<=scores[0].score))
    const flag={animetosho:'animeToshoSubtitle',subdl:'subdlSubtitle',subsource:'subsourceSubtitle',wyzie:'wyzieSubtitle'}[scores[0].provider]
    if(flag)assert(loaded[flag])
    else assert.equal(scores[0].provider,'opensubtitles')
    if(publicSegments){
     assert(loaded.autoSync.indexedCues>50)
     for(const [time,offset] of [[127,1.2],[209,8.4],[131,1.2],[214,8.4]]){
      await command('seek',time)
      const state=await until(s=>s.position>=time&&s.position<time+50&&s.arabicCue&&
       Math.abs(s.autoSyncSeconds-offset)<.5,60000)
      console.log('Provider segment',time,state.autoSyncSeconds,state.autoSync)
      assert(state.externalArabic&&state.subtitleId===loaded.subtitleId)
      if(offset===8.4)assert(state.autoSync.segments>=2)
     }
    }
   }
   let unchanged
   if(publicImport){
    unchanged=importSubtitle(environment.DEKOY_IMPORT_TEST)
    const imported=await until(s=>s.subtitleId>0&&s.subtitleId!==loaded.subtitleId&&s.autoSync.source==='Reference track',12000)
    console.log('Manual import',imported.subtitleId,JSON.stringify(imported.autoSync))
   }
   if(publicSync){
    await command('seek',127)
    if(publicDrift){
     openAutoSync()
     const fit=await until(s=>s.driftRate||s.position>245,135000)
     console.log('Live drift',fit.position,fit.syncCues,fit.driftRate,fit.autoSyncSeconds,JSON.stringify(fit.autoSync))
     assert.equal(fit.autoSync.status,'Tracking drift')
     assert.equal(fit.autoSync.source,'Reference track')
     assert(['Moderate','High'].includes(fit.autoSync.confidence))
     assert(Math.abs(fit.driftRate+.025)<.004)
     const later=await until(s=>s.position>fit.position+10,20000)
     console.log('Later drift',later.position,later.driftRate,later.autoSyncSeconds)
     assert(Math.abs(later.autoSyncSeconds+.025*later.position)<.25)
     assert(later.autoSyncSeconds<fit.autoSyncSeconds-.12)
     keys(27,27,27)
    }else{
     const synced=await until(s=>s.autoSyncSeconds!==0||s.position>(publicAudioSync?245:181),publicAudioSync?130000:62000)
     if(publicAudioSync){
      console.log('Installed AutoSync state',JSON.stringify(synced.autoSync))
     assert.equal(synced.autoSync.source,'Speech detection')
     assert.equal(synced.autoSync.status,'Corrected')
     console.log('Audio sync',synced.position,synced.syncCues,synced.speechCues,synced.autoSyncSeconds,synced.vad)
      assert.equal(synced.syncCues[1],0)
      assert(synced.audioMatched)
     }
     console.log('Live correction',synced.autoSyncSeconds,'at',synced.position,synced.syncCues)
     assert(Math.abs(synced.autoSyncSeconds+2)<.35)
    }
   }
   await command('seek',21)
   const back=await until(s=>s.arabicCue&&s.position>=21,18000)
   assert(back.externalArabic)
   unchanged?.()
   if(publicDrift){
    console.log('Backward drift',back.position,back.autoSyncSeconds)
    assert(Math.abs(back.autoSyncSeconds+.025*back.position)<.3)
   }
  }else if(arabicStream){
   console.log('Arabic evidence',first.transfer.arabic,'MPV subtitle ID',first.subtitleId)
   assert.equal(first.transfer.arabic,'embedded')
   assert(first.transfer.arabicTrackIds.includes(first.subtitleId))
  }
  assert(first.duration>600&&first.transfer.provider&&first.transfer.downloaded<first.transfer.length)
  const modules=execFileSync('powershell.exe',['-NoProfile','-Command',
   '(Get-Process -Id '+app.pid+').Modules.ModuleName'],{windowsHide:true}).toString()
  assert.match(modules,/libmpv-2.dll/i)
  if(process.env.DEKOY_VAD_TEST){
   assert.match(modules,/onnxruntime.dll/i)
   await command('seek',127)
   const spoken=await until(s=>s.vad?.start>=126||s.position>151,40000)
   console.log('Live VAD',JSON.stringify(spoken.vad))
   assert(spoken.vad.ready&&spoken.vad.segments>0&&spoken.vad.start>=126&&spoken.vad.end>spoken.vad.start)
  }
  for(const target of [90,5]){
   const start=performance.now()
   await command('seek',target)
   const reached=await until(s=>s.state==='playing'&&s.position>=target+0.5&&s.position<target+8&&s.transfer,35000)
   if(external)assert(reached.externalArabic&&reached.subtitleId>0)
   else if(arabicStream)assert.equal(reached.subtitleId,first.subtitleId)
   assert(reached.transfer.downloaded<reached.transfer.length)
   console.log('Seek',target,'advanced in',Math.round(performance.now()-start),'ms')
  }
  console.log('Observed startup buffer:',buffered)
  assert.deepEqual(errors,[])
 }finally{
  await command('stop')
  await until(s=>s.state==='stopped'||s.state==='idle'||s.state==='error',10000,true)
  if(!flagged&&!provider&&!arabicStream)assert(observed,'Did not observe new torrent sessions')
  assert.deepEqual(added(),[])
  console.log('No new torrent sessions remain before desktop shutdown')
 }
}

const resize=action=>execFileSync('powershell.exe',['-NoProfile','-Command',`
  $ErrorActionPreference="Stop"
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Bounds {
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,int msg,int key,string text);
 [DllImport("user32.dll")] public static extern IntPtr FindWindowEx(IntPtr h,IntPtr after,string cls,string name);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,int msg,int key,int flags);
 [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h,out Rect r);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h,int index);
 [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr h);
 public struct Rect { public int x,y,w,height; }
 [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h,int id);
 public static bool Pick(IntPtr dialog,uint pid,string file) {
  uint owner;
  GetWindowThreadProcessId(dialog,out owner);
  if(owner!=pid || !IsWindowVisible(dialog))return false;
  var combo=FindWindowEx(dialog,IntPtr.Zero,"ComboBoxEx32",null);
  if(combo==IntPtr.Zero)return false;
  var box=FindWindowEx(combo,IntPtr.Zero,"ComboBox",null);
  if(box==IntPtr.Zero)return false;
  var edit=FindWindowEx(box,IntPtr.Zero,"Edit",null);
  if(edit==IntPtr.Zero)return false;
  System.Threading.Thread.Sleep(600);
  if(SendMessage(edit,12,0,file)==IntPtr.Zero)throw new Exception("Could not enter subtitle path");
  System.Threading.Thread.Sleep(200);
  return PostMessage(GetDlgItem(dialog,1),245,0,0);
 }
 public static void Check(IntPtr host,uint pid,int key) {
  var video=FindWindowEx(host,IntPtr.Zero,"DekoyPlayer",null);
  uint owner;
  GetWindowThreadProcessId(video,out owner);
  Rect a,b;
  if(owner!=pid || !IsWindowVisible(video) || (GetWindowLong(video,-16)&0x40000000)==0 ||
     !GetClientRect(host,out a) || !GetClientRect(video,out b) || a.w!=b.w || a.height!=b.height)
   throw new Exception("Expected one embedded video surface covering the desktop client area");
  if(!PostMessage(video,256,key,0)) throw new Exception("Key dispatch failed");
 }
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int how);
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int ht,bool paint);
}
"@
  $window=(Get-Process -Id ${app.pid}).MainWindowHandle
  ${action}
 `],{windowsHide:true})
const keys=(...codes)=>resize(codes.map(k=>'[Bounds]::Check($window,'+app.pid+','+k+')').join('; '))
// Exercise the native file picker in the test window. Never send global input.
function importSubtitle(file){
 const original=fs.readFileSync(file)
 const encoded=Buffer.from(file,'utf16le').toString('base64')
 resize(`
  [Bounds]::Check($window,${app.pid},76)
  for($i=0;$i -lt 60;$i++){
   Start-Sleep -Milliseconds 100
   $dialog=[Bounds]::GetLastActivePopup($window)
   if($dialog -eq $window -or $dialog -eq [IntPtr]::Zero){continue}
   $file=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encoded}'))
   if([Bounds]::Pick($dialog,${app.pid},$file)){return}
  }
  throw 'No subtitle filename field'
 `)
 return ()=>assert(fs.readFileSync(file).equals(original),'Imported subtitle changed')
}
function openAutoSync(){
 keys(67,35,13,36,40,40,13) // C > Subtitle settings > AutoSync
}

async function arabicPlayback(){
 const folder=path.join(library,'21')
 fs.mkdirSync(folder,{recursive:true})
 environment.LOCALAPPDATA=profile
 const prefs=path.join(profile,'Dekoy','subtitles.ini')
 fs.mkdirSync(path.dirname(prefs),{recursive:true})
 const ffmpeg=path.join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe')
 const tracks=[
  ['eng','English','English dialogue'],
  ['ara','Signs & Songs','لافتات'],
  ['und','العَرَبِيَّة • كاملة','مرحبا بكم في الحلقة الأولى'],
  ['ara','Arabic','أهلاً بكم']
 ]
 for(const [i,[,,text]] of tracks.entries()){
  fs.writeFileSync(path.join(profile,i+'.srt'),'1\n00:00:00,000 --> 00:00:14,000\n'+text+'\n')
 }
 function make(episode,ext,ids){
  const args=['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=480x270:rate=24']
  for(const i of ids)args.push('-i',path.join(profile,i+'.srt'))
  args.push('-map','0:v','-c:v','libx264','-preset','ultrafast','-c:s',ext==='mp4'?'mov_text':'srt')
  ids.forEach((id,n)=>{
   const [code,title]=tracks[id]
   args.push('-map',(n+1)+':s','-metadata:s:s:'+n,'language='+code,'-metadata:s:s:'+n,'title='+title,
    '-disposition:s:'+n,n===0?'default':id===1?'forced':'0')
  })
  execFileSync(ffmpeg,[...args,'-t','15',path.join(folder,episode+'.'+ext)],{windowsHide:true})
 }
 const tosho=process.argv.includes('--animetosho-subtitles')
 const subdl=localAkudama||multiSubs||process.argv.includes('--subdl-subtitles')
 const subsource=multiSubs||process.argv.includes('--subsource-subtitles')
 if(wyzieFixture){
  // Real dialogue from SubSource, simulated Wyzie HTTP only in this temporary profile.
  const {sharedMapping}=require('../streaming/episode-mapping.cjs')
  const {subsource:provider}=require('../streaming/subsource.cjs')
  const engine=require('../streaming/subtitle-engine.cjs').createSubtitleEngine([provider])
  const identity=await sharedMapping.subtitleIdentity({aniId:154587,episode:1})
  const result=await engine.find(provider.id,{identity})
  assert(result?.text,'Missing SubSource test subtitle')
  fs.writeFileSync(path.join(profile,'fixture.ar.srt'),result.text)
  environment.NODE_OPTIONS='--require='+JSON.stringify(path.join(__dirname,'wyzie-fixture.cjs'))
 }
 for(const [id,enabled] of [['subdl',subdl],['subsource',subsource],['wyzie',wyzieLive]]){
  if(!enabled)continue
  const key=path.join('Dekoy','SubtitleKeys',id+'.dpapi')
  fs.mkdirSync(path.dirname(path.join(profile,key)),{recursive:true})
  fs.copyFileSync(path.join(process.env.LOCALAPPDATA,key),path.join(profile,key))
 }
 const liveSync=openSubs||tosho||subdl||subsource||wyzieFixture||wyzieLive
 if(liveSync&&!multiSubs){
  environment.DEKOY_TEST_SUBTITLE_PROVIDER=openSubs?'opensubtitles':tosho?'animetosho':subdl?'subdl':subsource?'subsource':'wyzie'
  environment.NODE_OPTIONS=((wyzieFixture?environment.NODE_OPTIONS+' ':'')+'--require='+JSON.stringify(path.join(__dirname,'only-subtitle-provider.cjs')))
 }
 const online=liveSync||process.argv.includes('--external')
 if(online){
  const target=path.join(library,localAkudama?'116566':'154587')
  fs.mkdirSync(target,{recursive:true})
  // Live Arabic cues against a synthetic English reference shifted by 1.2 s.
  const ref=path.join(profile,'reference.srt')
  if(liveSync){
   const times=[[128560,130580],[130580,135240],[137840,140890],[140890,143000],
    [143510,145120],[145120,148710],[148710,151180],[152000,153830],[153830,155930]]
   // A second dialogue scene from the same live track has a different reference clock.
   times.push([210900,212500],[212980,214820],[214820,216600],[216600,219000],
    [219300,223390],[223390,228010],[243140,247460],[247460,254330])
   const stamp=t=>new Date(t+(t>=210900?8400:1200)).toISOString().slice(11,23).replace('.',',')
   fs.writeFileSync(ref,times.map(([a,b],i)=>[i+1,stamp(a)+' --> '+stamp(b),'Test '+i].join('\n')).join('\n\n'))
  }
  execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=480x270:rate=24',
   ...(liveSync?['-i',ref,'-c:s','mov_text','-metadata:s:s:0','language=eng']:[]),
   '-t',liveSync?'270':'80','-c:v','libx264','-preset','ultrafast',path.join(target,'1.mp4')],{windowsHide:true})
 }
 if(online&&!localAkudama){
  for(const id of ['145064','21519']){
   fs.mkdirSync(path.join(library,id),{recursive:true})
   fs.copyFileSync(path.join(library,'154587','1.mp4'),path.join(library,id,'1.mp4'))
  }
 }
 const syncTest=importFormats||process.argv.includes('--sync')
 if(syncTest){
  const times=[1,2.4,4.5,6,8.7,10.1,11.8,13.6,15.4,18.2,20.8,23.4]
  const stamp=t=>new Date(Math.round(t*1000)).toISOString().slice(11,23).replace('.',',')
  for(const [i,offset] of [0,1.6,-.8,0].entries()){
   const captions=times.map((t,n)=>[n+1,stamp(t+offset)+' --> '+stamp(t+offset+.75),
    i?'\u0645\u0631\u062d\u0628\u0627 '+n:'Hello '+n].join('\n')).join('\n\n')
   fs.writeFileSync(path.join(profile,i+'.srt'),captions)
  }
  for(const [episode,id] of [[892,1],[893,2],[894,3]]){
   execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=480x270:rate=24',
    '-i',path.join(profile,'0.srt'),'-i',path.join(profile,id+'.srt'),
    '-map','0:v','-map','1:s','-map','2:s','-metadata:s:s:0','language=eng','-metadata:s:s:1','language=ara',
    '-t','28','-c:v','libx264','-preset','ultrafast','-c:s','srt',path.join(folder,episode+'.mkv')],{windowsHide:true})
  }
 }else if(!monoTest){
  make(892,'mkv',[0,1,2])
  make(893,'mp4',[0,3])
  make(894,'mkv',[0])
  make(895,'mkv',[0,1])
 }
 await start()
 const token=crypto.randomUUID()
 async function command(action,value){
  const response=await fetch(origin+'player',{method:'POST',headers:{origin:origin.slice(0,-1),
   'content-type':'application/json','x-dekoy-session':token},body:JSON.stringify({v:1,action,value})})
  assert.equal(response.status,200)
  return response.json()
 }
 async function waitFor(predicate){
  let state
  for(let i=0;i<(driftTest?500:audioSyncTest?340:syncTest?250:liveSync?350:online?200:100);i++){
   state=await command('state')
   if(predicate(state,i))return state
   if(state.state==='error')break
   await delay(100)
  }
  throw Error(JSON.stringify(state))
 }
 if(importFormats){
  const key={aniId:21,episode:892}
  const {sources}=await command('sources',key)
  await command('play',{...key,source:sources[0].id})
  await waitFor(s=>s.state==='playing')
  const originals=[]
  let previous=0
  for(const ext of ['ass','ssa','vtt','srt']){
   await command('pause',true)
   await waitFor(s=>s.state==='paused')
   const source=path.join(profile,'1.srt')
   const file=path.join(profile,'Test '+ext+'.'+ext)
   if(ext==='srt')fs.copyFileSync(source,file)
   else if(ext==='ssa'){
    const lines=fs.readFileSync(source,'utf8').split('\n\n').map(block=>{
     const [,range,text]=block.split('\n')
     const times=range.split(' --> ').map(t=>t.slice(1,-1).replace(',','.'))
     return 'Dialogue: Marked=0,'+times.join(',')+',Default,,0,0,0,,'+text
    })
    fs.writeFileSync(file,'[Script Info]\nScriptType: v4.00\n[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'+lines.join('\n')+'\n')
   }else execFileSync(ffmpeg,['-v','error','-i',source,file],{windowsHide:true})
   originals.push(importSubtitle(file))
   const loaded=await waitFor(s=>s.externalArabic&&s.subtitleId!==previous&&s.autoSync.source==='Reference track')
   previous=loaded.subtitleId
   assert.equal(loaded.autoSync.matches,0)
   await command('seek',0)
   await waitFor(s=>s.position<1)
   await command('pause',false)
   const fit=await waitFor(s=>s.position>=16)
   console.log('Imported',ext,fit.subtitleId,fit.autoSyncSeconds,fit.autoSync)
   assert.equal(fit.subtitleId,previous)
   assert.equal(fit.autoSyncSeconds,-1.6)
   assert.equal(fit.autoSync.status,'Corrected')
   assert(fit.autoSync.matches>=7)
   if(ext==='srt'){
    openAutoSync()
    keys(35,13)
    await waitFor(s=>s.autoSync.matches===0&&s.autoSyncSeconds===0)
    keys(27,27,27)
    await command('seek',0)
    await waitFor(s=>s.position<2)
    assert.equal((await waitFor(s=>s.position>=16)).autoSyncSeconds,-1.6)
   }
  }
  originals.push(importSubtitle(path.join(profile,'0.srt')))
  const en=await waitFor(s=>s.subtitleId!==previous&&!s.externalArabic)
  assert.equal(en.autoSyncSeconds,0)
  await command('stop')
  await waitFor(s=>s.state==='stopped')
  for(const verify of originals)verify()
  console.log('Reanalysis, English exclusion and original bytes passed')
  return
 }
 if(audioSyncTest){
  // Only one subtitle track. Space real speech excerpts irregularly with
  // silence so the test has known boundaries independent of the detector.
  const times=[2,3.8,6.5,8.6,12.2,14.1,17.3,19.7,23,25.3,28.8]
  if(driftTest)times.push(31,34.6,36.5,39.8,42.3)
  const duration=driftTest?45:32
  const wav=fs.readFileSync(path.join(build,'speech-test.wav'))
  const pcm=Buffer.alloc(duration*32000)
  for(const t of times)wav.copy(pcm,Math.round(t*32000),44,44+38400)
  const sample=path.join(profile,'speech.pcm')
  fs.writeFileSync(sample,pcm)
  const stamp=t=>new Date(Math.round(t*1000)).toISOString().slice(11,23).replace('.',',')
  for(const [i,offset] of (driftTest?[.4]:[1.6,-1.2,0]).entries()){
   const episode=892+i
   const file=path.join(profile,'dialogue.srt')
   const timing=t=>stamp(t*(driftTest ? .965 : 1)+offset)
   fs.writeFileSync(file,times.map((t,n)=>[n+1,timing(t)+' --> '+timing(t+1.2),
    '\u0645\u0631\u062d\u0628\u0627 '+n].join('\n')).join('\n\n'))
   execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=480x270:rate=24:duration='+duration,
    '-f','s16le','-ar','16000','-ac','1','-i',sample,...(importDrift?[]:['-i',file]),'-map','0:v','-map','1:a',
    ...(importDrift?[]:['-map','2:s','-metadata:s:s:0','language=ara','-c:s','srt']),'-c:v','libx264','-preset','ultrafast','-c:a','alac',
    path.join(folder,episode+'.mkv')],{windowsHide:true,timeout:15000})
   const key={aniId:21,episode}
   const {sources}=await command('sources',key)
   await command('play',{...key,source:sources[0].id})
   let unchanged
   if(importDrift){
    await waitFor(s=>s.state==='playing')
    await command('pause',true)
    unchanged=importSubtitle(file)
    const loaded=await waitFor((s,i)=>s.externalArabic&&s.subtitleId>0||i>=65)
    assert(loaded.externalArabic,JSON.stringify(loaded))
    console.log('Picked Arabic file',loaded.autoSync)
    await command('pause',false)
   }
   const state=await waitFor(s=>driftTest?s.position>=40:s.audioMatched||s.position>=30)
   console.log('Arabic only',offset,state.position,state.syncCues,state.speechCues,state.autoSyncSeconds)
   assert.equal(state.subtitleId,1)
   assert.equal(state.syncCues[1],0)
   assert(state.audioMatched)
   if(driftTest){
    console.log('Speech drift',state.driftRate,state.autoSyncSeconds,state.autoSync)
    assert.equal(state.autoSync.status,'Tracking drift')
    assert.equal(state.autoSync.source,'Speech detection')
    assert(['Moderate','High'].includes(state.autoSync.confidence))
    assert(Math.abs(state.driftRate-.035)<.005)
    assert(Math.abs(state.autoSyncSeconds+offset-.035*state.position)<.3)
   }else assert(Math.abs(state.autoSyncSeconds+offset)<.3)
   if(!offset)assert.equal(state.autoSyncSeconds,0)
   await command('seek',6.5)
   const after=await waitFor(s=>s.position>=6.95&&s.position<7.55)
   if(driftTest)assert(Math.abs(after.autoSyncSeconds+offset-.035*after.position)<.3)
   else assert.equal(after.autoSyncSeconds,state.autoSyncSeconds)
   assert(after.arabicCue)
   unchanged?.()
   await command('stop')
   await waitFor(s=>s.state==='stopped')
  }
  return
 }
 if(vadTest){
  // Pinned Silero test.wav has a 44-byte WAV header and 16 kHz mono PCM.
  const pcm=Buffer.alloc(9*32000)
  fs.readFileSync(path.join(build,'speech-test.wav')).copy(pcm,32000,44,44+4*32000)
  const sample=path.join(profile,'speech.pcm')
  fs.writeFileSync(sample,pcm)
  for(const [episode,ext] of [[892,'mp4'],[893,'mkv']]){
   execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=480x270:rate=24:duration=9',
    '-f','s16le','-ar','16000','-ac','1','-i',sample,'-map','0:v','-map','1:a','-c:v','libx264','-preset','ultrafast',
    '-c:a','alac','-t','9',path.join(folder,episode+'.'+ext)],{windowsHide:true,timeout:12000})
   const key={aniId:21,episode}
   const {sources}=await command('sources',key)
   await command('play',{...key,source:sources[0].id})
   const active=await waitFor(s=>s.vad?.speaking||s.position>=5.5)
   console.log(ext,'speech onset',active.vad,active.mono)
   if(packaged){
    const runtime=execFileSync('powershell.exe',['-NoProfile','-Command',
     '(Get-Process -Id '+app.pid+').Modules | Where-Object ModuleName -eq "onnxruntime.dll" | Select-Object -ExpandProperty FileName'],
     {windowsHide:true,encoding:'utf8'}).trim()
    assert.equal(runtime.toLowerCase(),path.resolve(packaged,'vad','onnxruntime.dll').toLowerCase())
    console.log('Packaged ONNX Runtime',runtime)
   }
   const done=await waitFor(s=>s.position>=6.2)
   console.log(ext,'speech end',done.vad,done.mono)
   assert(active.vad.ready&&active.vad.speaking&&active.vad.onset>=.7&&active.vad.onset<3)
   assert(done.vad.segments>0&&!done.vad.speaking&&done.vad.start<done.vad.end&&done.vad.end>3&&done.vad.end<5.5)
   await command('seek',.1)
   const reset=await waitFor(s=>s.position<1&&s.mono?.epoch>done.mono.epoch)
   assert.equal(reset.vad.segments,0)
   assert.equal(reset.vad.start,-1)
   await command('stop')
   await waitFor(s=>s.state==='stopped')
  }
  return
 }
 if(process.argv.includes('--mono')){
  for(const [episode,ext] of [[892,'mp4'],[893,'mkv']]){
   execFileSync(ffmpeg,['-nostdin','-v','error','-y','-stream_loop','5','-i',path.join(build,'Playback sample.mp4'),
    '-map','0:v','-map','0:a','-c','copy',path.join(folder,episode+'.'+ext)],{windowsHide:true})
   const key={aniId:21,episode}
   const {sources}=await command('sources',key)
   const start=performance.now()
   await command('play',{...key,source:sources[0].id})
   const first=await waitFor(s=>s.state==='playing'&&s.position>=1)
   console.log('Local',ext,'to 1s',Math.round(performance.now()-start),first.mono)
   if(!environment.DEKOY_DISABLE_MONO)assert(first.mono.ready&&first.mono.signal>10)
   else assert.equal(first.mono.frames,0)
   await command('pause',true)
   await waitFor(s=>s.state==='paused')
   await delay(200)
   const paused=await command('state')
   await delay(350)
   assert.equal((await command('state')).mono.frames,paused.mono.frames)
   await command('pause',false)
   let previous=first
   for(const target of [18,3]){
    const began=performance.now()
    await command('seek',target)
    const reached=await waitFor(s=>s.position>=target+.5&&s.position<target+3)
    console.log('Local',ext,'seek',target,Math.round(performance.now()-began),reached.mono)
    assert(reached.mono.epoch>previous.mono.epoch)
    if(!environment.DEKOY_DISABLE_MONO)assert(reached.mono.signal>previous.mono.signal)
    previous=reached
   }
   await command('stop')
   await waitFor(s=>s.state==='stopped')
  }
  return
 }
 if(syncTest){
  for(const [episode,expected] of [[892,-1.6],[893,.8],[894,0]]){
   const key={aniId:21,episode}
   const {sources}=await command('sources',key)
   await command('play',{...key,source:sources[0].id})
   const state=await waitFor(s=>s.position>=16)
   console.log('Sync',episode,state.autoSync,state.autoSyncSeconds)
   assert.equal(state.autoSync.mode,episode===893?1:0)
   assert.equal(state.autoSync.status,expected?'Corrected':'Aligned')
   assert.equal(state.autoSync.source,'Reference track')
   assert(['Moderate','High'].includes(state.autoSync.confidence))
   assert(state.autoSync.matches>=7)

   assert.equal(state.subtitleId,2)
   assert.equal(state.autoSyncSeconds,expected)
   await command('seek',20.8)
   const after=await waitFor(s=>s.position>=20.95)
   assert.equal(after.autoSyncSeconds,expected)
   assert(after.arabicCue)
   if(episode!==894){
    await command('pause',true)
    await waitFor(s=>s.state==='paused')
    // C > Subtitle settings > AutoSync. Change modes without restarting playback.
    openAutoSync()
    if(episode===892){
     keys(36,40,40,13)
     const off=await waitFor(s=>s.autoSync?.status==='Off')
     assert.equal(off.autoSyncSeconds,0)
     assert.equal(off.autoSync.matches,0)
     keys(36,40,13)
     await waitFor(s=>s.autoSync?.mode===1)
    }else{
     keys(221)
     await waitFor(s=>s.autoSync?.status==='Manual timing')
     keys(35,13)
     await waitFor(s=>s.autoSync?.status==='Paused')
     keys(36,13)
     await waitFor(s=>s.autoSync?.mode===0)
    }
    keys(27,27,27)
   }
   await command('stop')
   await waitFor(s=>s.state==='stopped')
  }
  return
 }
 if(localAkudama){
  const value={aniId:116566,episode:1}
  const {sources}=await command('sources',value)
  await command('play',{...value,source:sources[0].id})
  const loaded=await waitFor(s=>s.externalArabic&&s.subdlSubtitle&&s.autoSync.indexedCues>50)
  for(const time of [83,145,83]){
   await command('seek',time)
   const cue=await waitFor(s=>s.position>=time&&s.position<time+8&&s.arabicCue)
   assert.equal(cue.subtitleId,loaded.subtitleId)
   console.log('Local Akudama subtitle seek verified',cue.position)
  }
  await command('stop')
  await waitFor(s=>s.state==='stopped')
  return
 }
 if(online){
  const value={aniId:154587,episode:1}
  const {sources}=await command('sources',value)
  await command('play',{...value,source:sources[0].id})
  const loaded=await waitFor(s=>s.externalArabic&&s.subtitleId===(liveSync?2:1))
  if(liveSync){
   const flag=multiSubs||openSubs?'externalArabic':wyzieFixture||wyzieLive?'wyzieSubtitle':subsource?'subsourceSubtitle':subdl?'subdlSubtitle':'animeToshoSubtitle'
   if(openSubs)assert(!loaded.animeToshoSubtitle&&!loaded.subdlSubtitle&&!loaded.subsourceSubtitle&&!loaded.wyzieSubtitle)
   assert(loaded[flag],'Expected '+flag+', not fallback')
   console.log(flag,'Arabic track attached',loaded.position,loaded.autoSync)
   for(const time of [129,21,138]){
    await command('seek',time)
    const cue=await waitFor(s=>s.position>=time&&s.position<time+2&&s.arabicCue)
    assert(cue.externalArabic&&cue[flag])
    console.log('Arabic cue verified in MPV',cue.position)
   }
   await command('seek',127)
   const synced=await waitFor(s=>s.position>=154||s.autoSyncSeconds===1.2)
   assert.equal(synced.autoSync.source,'Reference track')
   assert.equal(synced.autoSyncSeconds,1.2)
   console.log(flag,'AutoSync',synced.autoSyncSeconds,synced.autoSync)
   assert(synced.autoSync.indexedCues>50)
   await command('seek',218)
   const changed=await waitFor(s=>s.position>=218&&s.autoSyncSeconds===8.4)
   assert(changed.autoSync.segments>=2)
   for(const [time,expected] of [[132,1.2],[221.5,8.4]]){
    await command('seek',time)
    const restored=await waitFor(s=>s.position>=time&&s.position<time+2&&s.autoSyncSeconds===expected&&s.arabicCue)
    assert(restored.externalArabic&&restored[flag])
    console.log(flag,'restored segment',time,restored.autoSyncSeconds,restored.autoSync)
   }
   if(multiSubs){
    await command('pause',true)
    await waitFor(s=>s.state==='paused')
    keys(67,36,40,40,40,13)
    const alternate=await waitFor(s=>s.externalArabic&&s.subtitleId===3&&s.autoSync.indexedCues>0)
    assert.equal(alternate.state,'paused')
    console.log('Alternate provider selected',alternate.subtitleId,alternate.autoSync.indexedCues)
    keys(67,36,13) // Captions > Off
    await waitFor(s=>!s.externalArabic&&s.autoSync.indexedCues===0)
    keys(67,36,40,40,13) // Explicitly reselect the downloaded Arabic track.
    const selected=await waitFor(s=>s.externalArabic&&s.autoSync.indexedCues>0)
    assert.equal(selected.autoSync.segments,0)
    assert.equal(selected.autoSync.indexedCues,loaded.autoSync.indexedCues)
    assert.equal(selected.autoSync.source,'Reference track')
    keys(221)
    await waitFor(s=>s.autoSync.status==='Manual timing')
    openAutoSync()
    keys(36,40,40,13)
    await waitFor(s=>s.autoSync.mode===2)
    keys(36,13)
    await waitFor(s=>s.autoSync.mode===0&&s.autoSync.indexedCues>0&&s.autoSync.status==='Paused')
    console.log('Provider re-selection, manual timing, Off and Automatic verified')
   }
   await command('stop')
   await waitFor(s=>s.state==='stopped')
   if(multiSubs){
    // Request a single provider explicitly while English is selected.
    fs.writeFileSync(prefs,'[Subtitles]\r\nPreferred language=1\r\n')
    for(const {id} of (await command('subtitle-settings')).providers){
     await command('subtitle-enabled',{id,enabled:id==='subsource'})
    }
    await command('play',{...value,source:sources[0].id})
    await waitFor(s=>s.state==='playing'&&s.position>1&&s.subtitleId===1)
    keys(67,35,38,38,13)
    const result=await waitFor(s=>s.subtitleSearchDone)
    assert.equal(result.subtitleId,1)
    await delay(400)
    keys(67,36,40,40,13)
    await waitFor(s=>s.subtitleId===2&&s.subsourceSubtitle&&s.autoSync.indexedCues>0)
    await command('seek',21)
    await waitFor(s=>s.position>=21&&s.arabicCue)
    console.log('Manual search preserved English until SubSource was selected and displayed')
    await command('stop')
    await waitFor(s=>s.state==='stopped')
   }
   return
  }
  console.log('Arabic SRT attached at',loaded.position)
  await command('seek',21)
  assert((await waitFor(s=>s.position>=21&&s.arabicCue)).externalArabic)
  console.log('Arabic text verified in MPV after seek')
  await command('stop')
  await waitFor(s=>s.state==='stopped')
  for(const [aniId,position] of [[145064,7],[21519,54]]){
   const key={aniId,episode:1}
   const listing=await command('sources',key)
   await command('play',{...key,source:listing.sources[0].id})
   await waitFor(s=>s.externalArabic&&s.subtitleId===1)
   await command('seek',position)
   assert((await waitFor(s=>s.position>=position&&s.arabicCue)).externalArabic)
   console.log('Arabic cue verified',aniId,position)
   await command('stop')
   await waitFor(s=>s.state==='stopped')
  }
  // A forced Arabic track cannot satisfy the dialogue preference.
  fs.writeFileSync(prefs,'[Subtitles]\r\nPreferred language=3\r\n')
  const target=path.join(library,'154587')
  fs.renameSync(path.join(target,'1.mp4'),path.join(profile,'base.mp4'))
  execFileSync(ffmpeg,['-nostdin','-v','error','-i',path.join(profile,'base.mp4'),'-i',path.join(profile,'1.srt'),
   '-map','0:v','-map','1:s','-c','copy','-metadata:s:s:0','language=ara','-disposition:s:0','forced',path.join(target,'1.mkv')],{windowsHide:true})
  const changed=await command('sources',value)
  await command('play',{...value,source:changed.sources[0].id})
  await waitFor(s=>s.externalArabic&&s.subtitleId===2)
  await command('seek',21)
  assert.equal((await waitFor(s=>s.position>=21&&s.arabicCue)).subtitleId,2)
  console.log('Arabic dialogue selected over forced track')
  await command('stop')
  await waitFor(s=>s.state==='stopped')
  return
 }
 for(const [episode,preference,expected] of [[892,0,3],[893,0,2],[894,0,1],[895,0,1],[892,3,3],[892,1,1]]){
  fs.writeFileSync(prefs,'[Subtitles]\r\nPreferred language='+preference+'\r\n')
  const value={aniId:21,episode}
  const {sources}=await command('sources',value)
  await command('play',{...value,source:sources[0].id})
  const first=await waitFor(s=>s.state==='playing'&&s.position>=1)
  assert.equal(first.headingUI,1)
  await command('heading',['ONE PIECE','Episode '+episode])
  assert.equal(first.subtitleId,expected,JSON.stringify({episode,preference,first}))
  await command('seek',7)
  const after=await waitFor(s=>s.state==='playing'&&s.position>=7.5)
  assert.equal(after.subtitleId,expected)
  console.log({episode,preference,track:after.subtitleId,position:after.position})
  await command('stop')
  await waitFor(s=>s.state==='stopped')
 }
 assert.deepEqual(errors,[])
}

async function providerSettings(){
 environment.LOCALAPPDATA=profile
 await start()
 const open=async()=>{
  await p.click('button[aria-label="Profile"]')
  await p.click('#db-settings')
  await p.click('.subtitle-providers summary')
  await p.waitForSelector('[data-provider="wyzie"]')
 }
 await open()
 const box=p.locator('.subtitle-providers')
 assert.equal(await box.locator('input[type=checkbox]').count(),5)
 const toggle=box.locator('[data-provider="animetosho"] input')
 await toggle.uncheck()
 await box.locator('text=Settings saved.').waitFor()
 await p.reload()
 await open()
 assert(!await toggle.isChecked())
 const row=box.locator('[data-provider="wyzie"]')
 const key='temporary-test-value'
 const file=path.join(profile,'Dekoy','SubtitleKeys','wyzie.dpapi')
 for(const label of ['Add key','Change key']){
  await row.getByText(label).click()
  const input=row.locator('input[type=password]')
  assert.equal(await input.inputValue(),'')
  await input.fill(key+label.length)
  await input.press('Enter')
  await row.locator('input[type=password]').waitFor({state:'detached'})
  await row.getByText('Key saved').waitFor()
  assert(!fs.readFileSync(file).includes(key))
  assert(!(await box.innerHTML()).includes(key))
 }
 await row.getByText('Remove').click()
 await row.getByText('Cancel').click()
 assert(fs.existsSync(file))
 await row.getByText('Remove').click()
 await row.getByText('Confirm removal').click()
 await row.getByText('Key needed').waitFor()
 assert(!fs.existsSync(file))
 assert.deepEqual(errors,[])
 console.log('Provider switches, reload, masked key creation, change, cancellation and removal passed')
}
async function reanimePlayback(){
 await start()
 await p.waitForFunction(()=>typeof showEpisodes==='function')
 const actions=[]
 const trackActions=()=>p.on('request',req=>{
  if(req.url()===origin+'player')actions.push(req.postDataJSON().action)
 })
 trackActions()
 let toggle,preferred
 const openSettings=async()=>{
  const settings=p.locator('.playback-settings')
  toggle=settings.getByRole('switch',{name:'Enable Re:ANIME'})
  preferred=settings.getByLabel('Default playback source')
  await p.click('button[aria-label="Profile"]')
  await p.click('#db-settings')
  await settings.waitFor()
  assert(await settings.evaluate(el=>el.scrollWidth<=el.clientWidth))
 }
 await openSettings()
 assert(await toggle.isChecked())
 assert.equal(await preferred.inputValue(),'auto')
 await preferred.selectOption('reanime')
 await toggle.uncheck()
 assert.equal(await preferred.inputValue(),'auto')
 assert(await preferred.locator('[value=reanime]').isDisabled())
 await p.reload()
 await openSettings()
 assert(!await toggle.isChecked())
 await p.evaluate(()=>modal.close())
 await p.evaluate(()=>showEpisodes(5))
 const initialSource=p.locator('.episode-playback select')
 await initialSource.waitFor()
 assert.equal(await initialSource.inputValue(),'torrent')
 assert.equal(await initialSource.locator('[value=reanime]').count(),0)
 assert(!actions.includes('reanime'))
 await p.evaluate(()=>modal.close())
 await openSettings()
 await toggle.check()
 assert.equal(await preferred.inputValue(),'auto')
 await preferred.selectOption('torrent')
 await toggle.uncheck()
 assert.equal(await preferred.inputValue(),'torrent')
 await toggle.check()
 await preferred.selectOption('reanime')
 await close()
 await start()
 trackActions()
 await openSettings()
 assert(await toggle.isChecked())
 assert.equal(await preferred.inputValue(),'reanime')
 await p.evaluate(()=>modal.close())
 const source=p.locator('.episode-playback select')
 const play=p.locator('.episode-playback [data-play]')
 console.log('Playback settings, disabled provider, fallback, reload and restart passed')
 await p.evaluate(()=>{
  window.opened=[]
  window.nativeOpen=window.open
  window.open=(...args)=>window.opened.push(args)
 })
 // Keep the live Re:ANIME test independent of AniList's separate API quota.
 const season=await p.evaluate(()=>{
  const i=registerAnime({id:195604,type:'ANIME',format:'TV',title:{english:'Black Clover Season 2'},episodes:13})
  catalog[i].streams=[]
  return i
 })
 for(const [i,slug] of [[season,'black-clover-season-2-pj578y'],[5,'frieren-beyond-journey-s-end-yw2a3j'],[7,'your-name-jzs7uw']]){
  await p.evaluate(i=>showEpisodes(i),i)
  await source.waitFor()
  assert.equal(await source.inputValue(),'reanime')
  if(i===5){
   // Move before the first lookup completes to test stale link cancellation.
   await p.locator('.ep-current button').press('ArrowRight')
   await p.locator('.ep-current button').press('ArrowRight')
  }
  const expected='https://reanime.cz/watch/'+slug+'?ep='+(i===5?3:1)
  await p.waitForFunction(()=>document.querySelector('.episode-playback [data-play]')?.textContent.includes('Open ')||document.querySelector('.episode-playback [data-play]')?.textContent.includes('Retry'))
  assert.equal(await source.inputValue(),'reanime')
  assert.match(await play.innerText(),/^Open /,await p.locator('.episode-playback [role=status]').innerText())
  assert.equal(await p.evaluate(()=>window.opened.length),0)
  await play.click()
  assert.deepEqual(await p.evaluate(()=>window.opened.pop()),[expected,'_blank','noopener,noreferrer'])
  console.log('Verified Desktop browser handoff',expected)
  if(i===5&&process.argv.includes('--open-browser')){
   await p.evaluate(()=>{window.open=window.nativeOpen})
   await play.click()
   await delay(1600)
   await p.evaluate(()=>{window.open=(...args)=>window.opened.push(args)})
  }
  await source.selectOption('torrent')
  assert.match(await play.innerText(),/Play/)
  await p.evaluate(()=>modal.close())
 }
 // Simulate an unavailable episode and ensure retry stays in browser mode.
 await p.route(origin+'player',route=>route.request().postDataJSON().action==='reanime'?
  route.fulfill({json:{url:null}}):route.continue())
 await p.evaluate(()=>showEpisodes(5))
 await play.filter({hasText:'Retry Re:ANIME'}).waitFor()
 await play.click()
 await play.filter({hasText:'Retry Re:ANIME'}).waitFor()
 assert.equal(await source.inputValue(),'reanime')
 assert.equal(await p.evaluate(()=>window.opened.length),0)
 await source.selectOption('torrent')
 await source.selectOption('reanime')
 await play.filter({hasText:'Retry Re:ANIME'}).waitFor()
 assert(!actions.some(a=>['torrent','play','open','torrent-prepare'].includes(a)))
 console.log('No match, retry and manual source switching passed without P2P')
 assert.deepEqual(errors,[])
}
async function test(){
 if(process.argv.includes('--reanime'))return reanimePlayback()
 if(process.argv.includes('--subtitle-settings'))return providerSettings()
 if(localAkudama||openSubs||multiSubs||wyzieFixture||wyzieLive||monoTest||process.argv.includes('--sync')||process.argv.includes('--arabic')||process.argv.includes('--subsource-subtitles')||process.argv.includes('--subdl-subtitles')||process.argv.includes('--animetosho-subtitles')||process.argv.includes('--external'))return arabicPlayback()
 if(flagged){
  await start()
  const requested=process.argv.slice(3).map(Number)
  for(const id of requested.length?requested:[5909,182469,8675,19603,104578,213457,87486,147463,179207]){
   console.log('Testing',id)
   try{await publicStream(id);console.log('PASS',id)}
   catch(error){console.error('FAILED',id,error.message);process.exitCode=1}
   await p.evaluate(()=>document.querySelector('dialog[open]')?.close())
   await delay(2300)
  }
  return
 }
 if(akudama){
  if(process.argv.includes('--season-packs'))environment.NODE_OPTIONS='--require='+JSON.stringify(path.join(__dirname,'season-packs.cjs'))
  return publicStream(116566)
 }
 if(segmentFile)return publicStream(185874)
 if(provider||arabicStream)return publicStream(Number(process.argv[3]||154587))
 if(publicTest)return publicStream()
 if(process.argv.includes('--benchmark'))return benchmark()
 fs.mkdirSync(path.join(library,'21'),{recursive:true})
 const sample=process.env.DEKOY_TEST_SAMPLE
 const video=sample?['-stream_loop','-1','-i',path.resolve(sample),'-map','0:v:0','-map','0:a:0','-c:a','aac']:
  ['-f','lavfi','-i','testsrc2=size=480x270:rate=24']
 execFileSync(path.join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe'),
 ['-nostdin','-v','error',...video,'-t','30','-c:v','libx264','-preset','ultrafast',path.join(library,'21/892.mp4')],{windowsHide:true})
 execFileSync(path.join(build,'ffmpeg/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe'),
 ['-nostdin','-v','error','-i',path.join(library,'21/892.mp4'),'-c','copy',path.join(library,'21/893.mkv')],{windowsHide:true})
 await start()
 if(live){
  await p.waitForSelector('#discover .collection:nth-child(7),#discover .statusline')
  assert.equal(await p.locator('#discover .collection').count(),7,await p.locator('#discover').innerText().then(s=>s.slice(-130)))
  await p.screenshot({path:path.join(build,'desktop.jpg'),quality:85})
  await p.click('nav [data-route=browse]')
  await p.fill('input[type=search]','Death Note')
  await p.locator('.results .card').filter({hasText:/Death Note/i}).first().click()
  await p.waitForSelector('.title-preview')
  await p.keyboard.press('Escape')
  await p.evaluate(()=>details(MediaModel.key(154587)))
  await p.click('.trailer-action')
  const trailer=p.frameLocator('.trailer-stage iframe').locator('video').first()
  await trailer.evaluate(el=>{el.muted=true})
  await p.waitForTimeout(1200)
  await trailer.evaluate(el=>new Promise((resolve,reject)=>{
   if(el.currentTime>0)return resolve()
   el.addEventListener('playing',()=>resolve(),{once:true})
   el.play().catch(()=>{})
   setTimeout(()=>reject(Error('No playback: '+document.body.innerText.slice(0,150))),12000)
  }))
  await p.click('.trailer-bar button')
  await p.keyboard.press('Escape')
  console.log('Trailer playback and return passed')
  console.log('Live AniList home, search and details passed')
 }
 // Exercise the native window while the WebView is active.
 const key=(code,action='')=>resize((action?action+'; ':'')+'[Bounds]::Check($window,'+app.pid+','+code+')')
 const mpvLoaded=()=>resize('((Get-Process -Id '+app.pid+').Modules.ModuleName -contains "libmpv-2.dll")').toString().trim()==='True'
 assert(!mpvLoaded(),'libmpv should remain unloaded while browsing')
 assert(await p.evaluate(()=>typeof episodeData==='undefined'))
 const before=await p.evaluate(()=>innerWidth)
 resize('[Bounds]::ShowWindow($window,9); [Bounds]::MoveWindow($window,20,20,720,620,$true)')
 await p.waitForFunction(()=>innerWidth<=720)
 const narrow=await p.evaluate(()=>innerWidth)
 await p.evaluate(()=>document.documentElement.requestFullscreen())
 await p.waitForFunction(w=>innerWidth>w,narrow)
 await p.evaluate(()=>document.exitFullscreen())
 await p.waitForFunction(w=>innerWidth===w,narrow)
 resize('[Bounds]::ShowWindow($window,3)')
 await p.waitForFunction(w=>innerWidth===w,before)
 console.log('Resize, fullscreen and restored window bounds passed')
 await p.route('https://**/*',r=>r.abort())
 await p.evaluate(()=>sessionStorage.clear())
 await p.goto(origin,{waitUntil:'domcontentloaded'})
 await p.waitForSelector('#hero .ts-button')
 for(const n of [2,3,1]){
  await p.click('nav button:nth-child('+n+')')
  await p.waitForSelector(n===1?'#hero':'.library')
 }
 await p.click('#hero .save0')
 await p.click('nav [data-route=my-list]')
 await p.click('.card[data-id="0"]')
 await p.keyboard.press('Escape')
 await p.click('nav [aria-label=Profile]')
  await p.click('#db-settings')
 await p.click('summary')
 await p.locator('details input[type=file]').setInputFiles({name:'library.json',mimeType:'application/json',
  buffer:Buffer.from(JSON.stringify({version:1,list:[199],recent:[21],autoplay:false,cards:[],
   progress:[{id:21,arc:true,latest:892,episodes:{892:{position:4,duration:30,done:false}}}]}))})
 await p.waitForFunction(()=>saved.includes(8)&&saved.includes(0))
 assert.deepEqual(await p.evaluate(()=>LibraryTransfer.snapshot().list),[21,199])
 await p.click('#brand')
 if(process.argv.includes('--recovery')){
  // Exercise only the disposable test profile and the service owned by this shell.
  const service=()=>Number(execFileSync('powershell.exe',['-NoProfile','-Command',
   'Get-CimInstance Win32_Process -Filter "ParentProcessId='+app.pid+' AND Name=\'node.exe\'" | Select-Object -ExpandProperty ProcessId'],{windowsHide:true}).toString().trim())
  const pid=service()
  assert(pid>0)
  const loaded=p.waitForEvent('domcontentloaded')
  process.kill(pid)
  await loaded
  assert(service()>0&&service()!==pid)
  await p.waitForSelector('[data-continue="0"]')
  console.log('Private service recovery passed')
  const cdp=await p.context().newCDPSession(p)
  const crashed=p.waitForEvent('crash')
  cdp.send('Page.crash').catch(()=>{})
  await crashed
  await delay(1300)
  await connect()
  await p.waitForSelector('[data-continue="0"]')
  assert.deepEqual(await p.evaluate(()=>LibraryTransfer.snapshot().list),[21,199])
  console.log('Renderer recovery and saved library passed')
 }
 await p.click('[data-continue="0"]')
 const play=p.locator('[data-play]')
 await play.filter({hasText:'Resume S21 E1'}).click()
 await p.locator('.episode-playback [role=status]').filter({hasText:/892 · 0:0[5-9]/}).waitFor()
 assert(mpvLoaded(),'Playback should load the private media runtime')
 assert(await p.evaluate(()=>typeof episodeData==='object'))
 if(process.argv.includes('--anime4k')){
  key(68) // Show playback stats on local media.
  // Open the native settings menu, select Automatic, then cycle during playback.
  resize('[Bounds]::Check($window,'+app.pid+',71); [Bounds]::Check($window,'+app.pid+',35); [Bounds]::Check($window,'+app.pid+',13)')
  await delay(1100)
  for(let i=0;i<5;i++){key(116); await delay(650)}
  await p.locator('.episode-playback [role=status]').filter({hasText:/892 · 0:1[0-9]/}).waitFor({timeout:5500})
  key(68)
  console.log('Embedded playback advanced with Stats and five Anime4K shortcuts')
 }
 key(32,'[Bounds]::ShowWindow($window,9); [Bounds]::MoveWindow($window,20,20,790,540,$true)')
 await play.filter({hasText:/^Resume$/}).waitFor()
 resize('[Bounds]::ShowWindow($window,6)')
 await delay(500)
 resize('[Bounds]::ShowWindow($window,9)')
 key(122)
 await delay(400)
 key(27,'if([Bounds]::GetWindowLong($window,-16) -band 0xc00000){throw "Expected borderless fullscreen"}')
 await delay(400)
 key(78,'if(!([Bounds]::GetWindowLong($window,-16) -band 0xc00000)){throw "Expected restored frame"}')
 const status=p.locator('.episode-playback [role=status]')
 await status.filter({hasText:/893 · 0:0[1-9]/}).waitFor()
 key(80)
 await status.filter({hasText:/892 · 0:/}).waitFor()
 key(27)
 console.log('MP4 to MKV next episode and previous episode passed')
 await play.filter({hasText:'Resume S21 E1'}).waitFor()
 await p.waitForFunction(()=>!document.hidden)
 console.log('In-process MPV surface, native pause, resize, fullscreen and return passed')
 await p.evaluate(()=>{modal.close();return showEpisodes(8)})
 const picker=p.locator('.episode-playback select')
 await picker.locator('option[value=picker]').waitFor({state:'attached'})
 await picker.selectOption('picker',{force:true})
 await play.filter({hasText:'Choose local file'}).click()
 await p.waitForFunction(()=>LocalPlayer.busy())
 resize('$picker=[Bounds]::GetLastActivePopup($window); if(!$picker -or $picker -eq $window){throw "Missing owned picker"}; [Bounds]::PostMessage($picker,16,0,0)')
 await p.waitForFunction(()=>!LocalPlayer.busy())
 await play.filter({hasText:'Choose local file'}).waitFor()
 console.log('Owned local picker and cancellation passed')
 console.log('Desktop navigation, saved titles, library merge and native MPV resume/pause/stop passed')
 await close()
 await start()
 await p.waitForSelector('[data-continue="0"]')
 assert.deepEqual(await p.evaluate(()=>LibraryTransfer.snapshot().list),[21,199])
 assert(await p.evaluate(()=>WatchHistory.entry(0,892).position>=5))
 const duplicate=spawn(exe,[],{cwd:profile})
 assert.equal((await once(duplicate,'exit'))[0],0)
 await p.evaluate(()=>{location.href='https://example.invalid/'})
 await delay(350)
 assert(p.url().startsWith(origin))
 await p.click('[data-continue="0"]')
 await p.locator('[data-play]').filter({hasText:'Resume S21 E1'}).click()
 await p.locator('[data-play]').filter({hasText:'Pause'}).waitFor()
 assert.deepEqual(errors,[])
 await close()
 console.log('Profile persistence, single instance, navigation guard and shutdown passed')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
 await close()
 if(process.argv.includes('--reanime')||localAkudama||process.argv.includes('--subtitle-settings')||publicTest||openSubs||multiSubs||wyzieFixture||wyzieLive||monoTest||process.argv.includes('--sync')||process.argv.includes('--subsource-subtitles')||process.argv.includes('--subdl-subtitles')||process.argv.includes('--animetosho-subtitles')||process.argv.includes('--external')||process.argv.includes('--arabic'))await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:12})
 process.exit(process.exitCode||0)
})
