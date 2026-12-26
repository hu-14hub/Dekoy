const assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
const {createDekoyServer}=require('../serve.cjs')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge'})
 const server=createDekoyServer()
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const p=await browser.newPage({viewport:{width:1440,height:900}})
  p.setDefaultTimeout(4000)
  const errors=[]
  p.on('pageerror',e=>{console.error(e);errors.push(e.message)})
  await p.route('https://**/*',r=>r.abort())
  await p.goto('http://127.0.0.1:'+server.address().port)
  await p.click('nav [aria-label=Profile]')
  await p.waitForSelector('#heat select')
  assert.equal(await p.locator('.squares button').count(),182)
  await p.selectOption('#heat select','13')
  assert.equal(await p.locator('.squares button').count(),91)
  await p.selectOption('#heat select','8')
  assert.equal(await p.locator('.squares button').count(),56)
  await p.focus('.squares button[tabindex="0"]')
  await p.keyboard.press('ArrowLeft')
  assert.equal(await p.locator('.squares button[tabindex="0"]:focus').count(),1)
  await p.click('#db-edit')
  await p.fill('dialog label input','My Profile')
  await p.click('dialog button.avatar:nth-child(2)')
  await p.click('dialog [type=submit]')
  await p.click('#weekly-goal')
  await p.fill('dialog input','6')
  await p.click('dialog form button')
  await p.evaluate(()=>{
   const ep={},now=Date.now()
   for(let i=0;i<61;i++)Dashboard.sample(ep,{state:'playing',position:i},now+i*1000)
   Dashboard.sample(ep,{state:'playing',position:300},now+61000)
   Dashboard.sample(ep,{state:'paused',position:300},now+62000)
   localStorage.wanoRecent='[7,5]'
   for(const [id,episode] of [[21519,1],[154587,7]]){
    const episodes={}
    for(let i=1;i<episode;i++)episodes[i]={done:true,duration:1440,position:0}
    episodes[episode]={position:900,duration:1440}
    localStorage.setItem('dekoy:progress:'+id,JSON.stringify({episodes,latest:episode}))
   }
  })
  await p.route('https://graphql.anilist.co',r=>r.fulfill({json:{data:{Page:{pageInfo:{hasNextPage:false},airingSchedules:[{mediaId:154587,episode:8,airingAt:Math.floor(Date.now()/1000)}]}}}}))
  await p.reload()
  await p.waitForSelector('#db-releases button')
  await p.waitForSelector('#db-series .db-play')
  assert.equal(await p.textContent('#dashboard h1'),'My Profile')
  assert.equal(await p.textContent('#week-total'),'0h 1m')
  assert.match(await p.textContent('#weekly-goal'),/6 h/)
  assert.match(await p.textContent('#db-series'),/6 of 28/)
  if(process.env.DASH_SCREEN)await p.screenshot({path:process.env.DASH_SCREEN,fullPage:true})
  for(const width of [1024,820,390,320]){
   await p.setViewportSize({width,height:840})
   assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth),'overflow at '+width)
  }
  await p.click('#db-settings')
  await p.waitForSelector('dialog .profile')
  await p.keyboard.press('Escape')
  await p.click('#db-series .db-play')
  await p.waitForSelector('.episode-list')
  assert.deepEqual(errors,[])
  console.log('Dashboard passed')
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
