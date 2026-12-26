const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge'})
 try{
  const p=await browser.newPage({reducedMotion:'reduce'})
  const errors=[]
  p.on('pageerror',e=>errors.push(e))
  await p.goto(require('url').pathToFileURL(process.cwd()+'/index.html').href+'#my-list')
  const result=await p.evaluate(async()=>{
   const entries=[]
   for(const id of [...Object.keys(logos).map(Number),1,5114]){
    const i=MediaModel.key(id)
    if(!catalog[i])registerAnime({type:'ANIME',id,title:{english:'Anime '+id}})
    const h=document.createElement('h2')
    h.textContent=catalog[i].name
    document.querySelector('main').append(h)
    await applyLogo(i,h)
    const img=h.querySelector('img')
    if(img)await img.decode()
    entries.push([id,img?.src,img?.naturalWidth,h.getAttribute('aria-label')])
    h.remove()
   }
   return entries
  })
  for(const [id,src,w,label] of result)assert(src&&w&&label,'Missing logo '+id)
  assert(result.find(([id])=>id===191656)[1].endsWith('/logos/student-council.svg'))
  console.log(result.length,'decoded logos')
  await p.evaluate(async()=>{
   const h=document.createElement('h2')
   h.textContent='Fallback'
   document.querySelector('main').append(h)
   const get=EpisodeSource.logos
   EpisodeSource.logos=async()=>['logos/nonexistent.png']
   await applyLogo(11,h)
   if(h.textContent!=='Fallback')throw Error('Missing fallback')
   const square='https://images.metahub.space/logo/medium/tt0000000/img'
   logoCache.set(square,Promise.resolve({naturalWidth:512,naturalHeight:512,cloneNode:()=>new Image()}))
   EpisodeSource.logos=async()=>[square]
   await applyLogo(11,h)
   logoCache.delete(square)
   if(h.textContent!=='Fallback')throw Error('Square show icon displayed as title')
   let release
   EpisodeSource.logos=()=>new Promise(resolve=>{release=resolve})
   const loading=applyLogo(11,h)
   h.remove()
   release(['logos/frieren.png'])
   await loading
   if(h.querySelector('img'))throw Error('Late logo applied to removed view')
   EpisodeSource.logos=get
  })
  for(const width of [390,1366,2299]){
   await p.setViewportSize({width,height:width===390?844:1024})
   await p.evaluate(()=>details(11))
   await p.waitForSelector('#dialog-title .title-logo')
   await p.waitForSelector('#facts dl',{state:'attached'})
   await p.click('dialog .ts-button')
   await p.waitForSelector('.ep-top h2 .title-logo')
   assert(await p.evaluate(()=>{
    const rect=document.querySelector('.ep-top .title-logo').getBoundingClientRect()
    return rect.right<=document.querySelector('.ep-toggle').getBoundingClientRect().left&&rect.bottom<=document.querySelector('.ep-meta').getBoundingClientRect().top
   }))
   await p.keyboard.press('Escape')
  }
  assert.deepEqual(errors,[])
  console.log('Fallback, details and episode layouts passed')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
