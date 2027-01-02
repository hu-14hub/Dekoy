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
    const tile=getComputedStyle(s.selectedOptions[0],'::before')
    return getComputedStyle(s).appearance==='base-select'&&tile.backgroundImage.includes('svg')&&
     getComputedStyle(s.selectedOptions[0],'::after').content!=='none'&&
     rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight
   }),selector)
   await key('Escape')
   assert(await el.evaluate(s=>s===document.activeElement&&!s.matches(':open')))
  }
  assert.equal(await p.locator('#membership').count(),0)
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
  assert(await p.locator('#year').evaluate(s=>s===document.activeElement))
  await p.click('#year')
  await key('End')
  await key('Enter')
  assert.equal(await p.inputValue('#year'),await p.locator('#year option').last().getAttribute('value'))
  await p.click('#genre')
  await p.click('.query input')
  assert.equal(await p.locator('select:open').count(),0)
  await p.click('[aria-label="Clear filters"]')
  assert.equal(await p.inputValue('#genre'),'')
  await p.click('nav [data-route=profile]')
  await p.click('#db-statistics')
  await inspect('#weekly-period')
  await inspect('#heat select')
  await p.click('#db-settings')
  let tested=0
  for(const width of [1440,390]){
   await p.setViewportSize({width,height:800})
   for(const tab of [7,0,1,2,3,8,9]){
    await p.click('.studio-side [data-page="'+tab+'"]')
    if(tab===8)await p.check('#idalerts')
    for(const field of await p.locator('#rows select:enabled').all()){
     await field.click()
     const id=await field.getAttribute('id')
     assert(await field.evaluate(s=>{
      const current=s.selectedOptions[0]
      const r=current.getBoundingClientRect()
      const tile=getComputedStyle(current,'::before')
      const preview=s.id==='idfont'?tile.content.includes('Aa'):
       tile.backgroundImage.includes(['idcolor','idaccent'].includes(s.id)?'radial-gradient':'svg')
      return s.matches(':open')&&getComputedStyle(s).appearance==='base-select'&&preview&&
       getComputedStyle(current,'::after').content!=='none'&&r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight
     }),id+' at '+width)
     if(id==='idsub'){
      await key('End')
      await key('Home')
     }
     await key('Escape')
     assert(await field.evaluate(s=>s.getRootNode().activeElement===s&&!s.matches(':open')))
     tested++
    }
   }
  }
  console.log(tested+' Settings dropdown checks passed')
  await p.setViewportSize({width:1366,height:900})
  await p.click('.studio-side [data-page="4"]')
  await inspect('.playback-settings select')
  await key('Escape')
  await p.click('nav [data-route=home]')
  await p.evaluate(()=>showEpisodes(0,true))
  const toggle=p.locator('.provider-toggle')
  const menu=p.locator('.provider-options')
  const checked=()=>menu.locator('input:checked').count()
  await p.setViewportSize({width:2560,height:1440})
  const play=p.locator('.episode-playback [data-play]:enabled')
  const options=p.locator('.playback-options')
  await play.waitFor()
  assert(!await options.isVisible())
  await play.click({button:'right'})
  assert(!await options.isVisible())
  await play.press('Shift+F10')
  await toggle.click()
  assert(await menu.locator('input').evaluateAll(boxes=>boxes.every(box=>box.getBoundingClientRect().width>=19)))
  assert.equal(await checked(),5)
  for(const id of ['animetosho','tsukihime','nekobt','anirena'])await menu.locator('input[value='+id+']').uncheck()
  assert.equal(await checked(),1)
  assert(await menu.locator('input[value=nyaa]').isDisabled())
  await key('Escape')
  assert(!await menu.isVisible())
  assert(await p.locator('dialog').isVisible())
  await p.reload()
  await p.evaluate(()=>showEpisodes(0,true))
  await play.press('Shift+F10')
  await toggle.waitFor()
  assert.match(await toggle.innerText(),/Nyaa/)
  await p.setViewportSize({width:320,height:640})
  await toggle.press('Enter')
  await menu.waitFor()
  assert(await menu.evaluate(el=>el.getBoundingClientRect().width<=innerWidth&&el.scrollWidth<=el.clientWidth))
  await menu.getByText('Enable all').click()
  assert.equal(await checked(),5)
  await menu.getByText('Done').click()
  const source='.episode-playback select'
  await p.waitForSelector(source+' option[value=picker]',{state:'attached'})
  for(const width of [1366,390]){
   await p.setViewportSize({width,height:840})
   if(!await options.isVisible())await play.press('Shift+F10')
   await inspect(source)
   assert(await p.locator('dialog').isVisible())
  }
  await p.click(source)
  await key('End')
  await key('Enter')
  assert.equal(await p.inputValue(source),'picker')
  assert(!await toggle.isVisible())
  await key('Escape')
  assert(!await options.isVisible())
  const current=p.locator('.episode[aria-pressed=true]')
  await current.focus()
  const first=await current.getAttribute('data-watch')
  await key('ArrowRight')
  assert.notEqual(await current.getAttribute('data-watch'),first)
  await key('ArrowLeft')
  assert.equal(await current.getAttribute('data-watch'),first)
  assert(await current.evaluate(el=>el===document.activeElement))
  assert.deepEqual(errors,[])
  console.log('Browse, profile, source and episode pickers, scrolling, focus, dismissal and episode navigation passed')
 }finally{
  await browser.close()
  server.close()
 }
})().catch(e=>{console.error(e);process.exitCode=1})
