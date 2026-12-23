// Run with node tests/continue.cjs in an isolated Edge profile.
const assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
const {once}=require('node:events')
const {createDekoyServer}=require('../serve.cjs')

;(async()=>{
 const browser=await chromium.launch({channel:'msedge'})
 const server=createDekoyServer()
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 try{
  const p=await browser.newPage({reducedMotion:'reduce'})
  p.setDefaultTimeout(7000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.route('https://**/*',r=>r.abort())
  await p.goto('http://127.0.0.1:'+server.address().port)
  await p.evaluate(()=>{
   for(const i of [6,4,5]){
    WatchHistory.save({i,aniId:catalog[i].aniId,episode:1,numbers:[1,2],index:0,arc:false},780,1440)
   }
  })
  const card=p.locator('.continuing[data-id="5"]')
  await card.scrollIntoViewIfNeeded()
  await p.waitForFunction(()=>document.querySelector('.continuing[data-id="5"]').context)
  assert.equal(await card.locator('.resume-status').innerText(),'11 min left')
  assert(await card.locator('.resume-title').textContent())
  assert.equal(await card.locator('.watch-line').isVisible(),true)
  await card.locator('.ready').waitFor()
  for(const width of [1798,1366,980,768,390,320]){
   await p.setViewportSize({width,height:800})
   const box=await card.boundingBox()
   assert(Math.abs(box.width/box.height-16/9)<.02)
   await card.hover()
   await card.locator('.resume-more').click()
   const menu=await p.locator('.resume-menu').boundingBox()
   assert(menu.x>=0&&menu.x+menu.width<=width&&menu.y+menu.height<=800)
   await p.keyboard.press('Escape')
   assert(await card.locator('.resume-more').evaluate(el=>el===document.activeElement))
  }
  await p.setViewportSize({width:1440,height:900})
  const open=async()=>{
   await card.hover()
   await card.locator('.resume-more').click()
  }
  await open()
  await p.keyboard.press('Enter')
  await p.locator('.title-preview').waitFor()
  assert.match(await p.getAttribute('#dialog-title','aria-label'),/Frieren/)
  await p.keyboard.press('Escape')
  await open()
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  await p.locator('.continuing[data-id="5"][data-episode="2"]').waitFor()
  assert.equal(await card.locator('.resume-status').textContent(),'Next Up')
  assert(await p.evaluate(()=>WatchHistory.entry(5,1).done))
  await p.reload()
  await card.locator('.resume-art').click()
  await p.locator('[data-watch="5-2"][aria-pressed=true]').waitFor()
  await p.keyboard.press('Escape')
  await open()
  await p.getByRole('menuitem',{name:'Remove'}).click()
  await p.reload()
  assert.equal(await card.count(),0)
  assert(await p.evaluate(()=>WatchHistory.entry(5,1).done))
  // Simulate the provider advancing the broadcast after the viewer caught up.
  await p.evaluate(()=>{
   catalog[5].status='RELEASING'
   WatchHistory.save({i:5,aniId:154587,episode:2,numbers:[1,2],index:1,arc:false},0,1440,true)
   const key='dekoy:progress:154587'
   localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)),checkAfter:0}))
  })
  await p.addInitScript(()=>{
   document.addEventListener('DOMContentLoaded',()=>{
    Anime.details=async i=>({item:{...catalog[i],nextEpisode:4}})
   })
  })
  await p.reload()
  await card.locator('.resume-status.new').waitFor()
  assert.equal(await card.getAttribute('data-episode'),'3')
  assert.equal(await card.locator('.resume-status').textContent(),'New Episode')
  assert.deepEqual(errors,[])
  console.log('Continue Watching layout, progress, keyboard, details, completion, resume, removal and release checks passed')
 }finally{
  await browser.close()
  server.close()
 }
})().catch(e=>{console.error(e);process.exitCode=1})
