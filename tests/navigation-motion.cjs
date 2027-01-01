const assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
const {createDekoyServer}=require('../serve.cjs')

;(async()=>{
 const server=createDekoyServer()
 const browser=await chromium.launch({channel:'msedge'})
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'no-preference'})
  p.setDefaultTimeout(5000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.route('https://**/*',r=>r.abort())
  await p.addInitScript(()=>{
   window.runs=[]
   const start=document.startViewTransition.bind(document)
   document.startViewTransition=change=>{
    const t=start(change)
    t.ready.then(()=>requestAnimationFrame(()=>{
     const root=document.documentElement
     const read=k=>parseFloat(root.style.getPropertyValue('--dk-'+k))
     const moves=document.getAnimations()
     runs.push({
      x:Math.sign(read('x')),y:Math.sign(read('y')),
      paths:document.querySelectorAll('.dk-band path').length,
      bands:moves.filter(a=>a.effect.target?.classList.contains('dk-band')).length,
      timing:['dk-in','dk-out','dk-pulse'].map(name=>moves.find(a=>a.animationName===name)?.effect.getTiming().duration)
     })
    }),()=>{})
    return t
   }
  })
  await p.goto('http://127.0.0.1:'+server.address().port+'/#home')
  const count=()=>p.evaluate(()=>runs.length)
  const settle=()=>p.waitForFunction(()=>!document.querySelector('[data-swoosh],.dk-rush'))
  const click=sel=>sel==='Escape'?p.keyboard.press(sel):p.locator(sel).first().click()
  async function check(sel,x,y){
   const n=await count()
   await click(sel)
   await p.waitForFunction(i=>runs.length>i,n)
   await settle()
   const run=await p.evaluate(()=>runs.at(-1))
   assert.deepEqual(run,{x,y,paths:24,bands:3,timing:[270,270,234.9]},sel)
  }
  assert.equal(await count(),0)
  await check('.card-open',1,0)
  await check('Escape',-1,0)
  await check('[data-route=browse]',0,1)
  await check('#brand',0,-1)
  await check('[data-route=my-list]',0,1)
  await check('#db-settings',0,1)
  await check('[data-page="3"]',0,1)
  const appearance=()=>p.locator('.section-heading h2').evaluate(el=>{
   const s=getComputedStyle(el),r=el.getBoundingClientRect()
   return [el.textContent,s.font,s.color,s.backgroundColor,r.x,r.y,r.width,r.height]
  })
  await p.evaluate(()=>document.fonts.ready)
  const before=await appearance()
  await check('[data-page="10"]',1,0)
  await check('[data-page="3"]',-1,0)
  assert.deepEqual(await appearance(),before)
  await check('[data-route=profile]',0,1)
  const total=await count()
  await click('#db-history')
  await p.waitForSelector('#db-titles')
  for(const sel of ['#db-stats button:first-child','#db-edit']){
   await click(sel)
   await p.waitForSelector('.db-popup')
   await click('dialog .close')
   await p.waitForSelector('dialog[open]',{state:'hidden'})
  }
  await p.emulateMedia({reducedMotion:'reduce'})
  await click('#db-settings')
  await click('[data-page="10"]')
  await click('Escape')
  await p.waitForSelector('.studio',{state:'detached'})
  assert.equal(await count(),total)
  await p.emulateMedia({reducedMotion:'no-preference'})
  await p.setViewportSize({width:390,height:810})
  await check('#db-settings',0,-1)
  await check('[data-page="10"]',1,0)
  await click('[data-route=my-list]')
  await p.waitForSelector('.saved-page')
  await click('#brand')
  await p.waitForSelector('#hero')
  await settle()
  assert.deepEqual(errors,[])
  console.log('Navigation motion passed: titles, routes, Settings, Account, popup exclusions, reduced motion, compact layout and interruptions')
 }finally{await browser.close();server.close()}
})()
