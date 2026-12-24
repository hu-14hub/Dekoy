const assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
const {createDekoyServer}=require('../serve.cjs')
const {once}=require('node:events')

;(async()=>{
 const browser=await chromium.launch({channel:'msedge'})
 const server=createDekoyServer()
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 try{
  const p=await browser.newPage({reducedMotion:'reduce'})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(6000)
  await p.route('https://**/*',r=>r.abort())
  await p.goto('http://127.0.0.1:'+server.address().port+'/#browse')
  const key=k=>p.keyboard.press(k)
  async function inspect(selector){
   const el=p.locator(selector)
   await el.click()
   await p.waitForSelector(selector+':open')
   assert(await el.evaluate(s=>{
    const rect=s.selectedOptions[0].getBoundingClientRect()
    return getComputedStyle(s,'::picker(select)').backdropFilter.includes('blur')&&
     rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight
   }),selector)
   await key('Escape')
   assert(await el.evaluate(s=>s===document.activeElement&&!s.matches(':open')))
  }
  await p.click(".filter-toggle")
  for(const width of [1798,920,760,390,320]){
   await p.setViewportSize({width,height:width>760?900:720})
   for(const id of ['genre','format','season','year','status','sort'])await inspect('#'+id)
  }
  await p.setViewportSize({width:1366,height:900})
  await p.focus('#genre')
  await key('Space')
  await key('ArrowDown')
  await key('Enter')
  assert.equal(await p.inputValue('#genre'),'Action')
  await key('Tab')
  assert(await p.locator('#format').evaluate(s=>s===document.activeElement))
  await p.click('#year')
  await key('End')
  await key('Enter')
  assert.equal(await p.inputValue('#year'),await p.locator('#year option').last().getAttribute('value'))
  await p.click('#genre')
  await p.click('.library h1')
  assert.equal(await p.locator('select:open').count(),0)
  await p.click('.advanced button')
  assert.equal(await p.inputValue('#genre'),'')
  await p.click('nav [data-route=home]')
  await p.evaluate(()=>showEpisodes(0,true))
  const source='.episode-playback select',range='.ep-heading select'
  await p.waitForSelector(source+' option[value=picker]',{state:'attached'})
  for(const width of [1366,390]){
   await p.setViewportSize({width,height:840})
   await inspect(source)
   await p.click('.ep-toggle')
   await inspect(range)
   await p.click('.ep-toggle')
   assert(await p.locator('dialog').isVisible())
  }
  await p.click(source)
  await key('End')
  await key('Enter')
  assert.equal(await p.inputValue(source),'picker')
  await p.click('.ep-toggle')
  await p.click(range)
  await key('ArrowDown')
  await key('Enter')
  await p.waitForSelector('[data-watch="0-917"][aria-pressed=true]:focus')
  await key('ArrowLeft')
  await p.waitForSelector('[data-watch="0-916"][aria-pressed=true]')
  assert.deepEqual(errors,[])
  console.log('Browse, source and range pickers, scrolling, focus, dismissal and episode navigation passed')
 }finally{
  await browser.close()
  server.close()
 }
})().catch(e=>{console.error(e);process.exitCode=1})
