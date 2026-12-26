// Only preloaded in a single-provider Desktop regression. Keep the real
// provider, mapping, matching, session, native player and AutoSync paths.
const engine=require('../streaming/subtitle-engine.cjs')
const create=engine.createSubtitleEngine
engine.createSubtitleEngine=(factories,options)=>{
 const service=create(factories,options)
 return {find:(id,...args)=>id===process.env.DEKOY_TEST_SUBTITLE_PROVIDER?service.find(id,...args):undefined}
}
