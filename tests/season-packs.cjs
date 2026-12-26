// Opt-in Desktop test. Exercise the normal episode matcher on season packs
// when older single-episode releases have no connected peers.
const appRequire=require('node:module').createRequire(require('node:path').resolve('serve.cjs'))
const api=appRequire('./streaming/multi-provider.cjs')
const create=api.createMultiProvider
api.createMultiProvider=(...args)=>{
 const provider=create(...args)
 return {...provider,async discover(value,options){
  const result=await provider.discover(value,{...options,expand:true})
  const group=process.env.DEKOY_TEST_PACK_GROUP
  const releases=result.releases.filter(r=>r.batch&&(!group||r.name.includes('['+group+']')))
  return {...result,releases,total:releases.length}
 }}
}
