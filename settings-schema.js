// Shared by the Settings controls, backup reader and Node account service.
// Legacy autoplay, source and Smart Stream choices have dedicated v2 fields.
const SettingsSchema=(()=>{
const accents={White:'#ffffff','Jade Tide':'#56efbf','Sakura Noir':'#ff89b7','Blue Hour':'#58bfff',Ember:'#ff7956','Iris Moon':'#bb98ff'}
const groups=[
[['Starting playback',['resume','Rewind on resume','Replay a few seconds to catch the last line.','Off|5 seconds|10 seconds|15 seconds|30 seconds'],['full','Start in fullscreen','',false],['skip','Seek interval','Choose how far each skip moves.','10 seconds|5 seconds|15 seconds|30 seconds']],
['Episodes',['auto','Autoplay next episode','',true],['count','Next episode countdown','','5 seconds|10 seconds|15 seconds|30 seconds'],['intro','Opening credits','When timing is available.','Show skip button|Skip automatically|Always play'],['ending','Ending credits','','Show skip button|Skip automatically|Always play'],['stop','Stop after','Pause a long viewing session.','Never|1 episode|2 episodes|3 episodes|5 episodes']]],
[['Picture',['hdr','Cinematic HDR 2.2','Enhance contrast and highlights with Windows HDR off.',false],['anime','Anime4K 2.0','Choose the default upscaling preset.','Off|Automatic|Performance|Balanced|Quality|Ultra'],['fit','Video framing','Fill may crop the edges.','Fit|Fill']],
['Streaming',['quality','Preferred resolution','Prefer this resolution when Smart Stream ranks releases.','1080p|Automatic|720p|480p']]],
[['Language preferences',['audio','Audio language','Use this track when available.','Original|Japanese|English|Arabic'],['sub','Subtitle language','Use this track when available.','Automatic|Arabic|English|Off|Japanese|Spanish|Portuguese|French|German|Italian|Chinese|Korean|Russian|Hindi|Turkish|Indonesian|Thai|Vietnamese|Dutch|Polish|Persian'],['sync','Arabic AutoSync','Correct subtitle timing when dialogue drifts.',true]],
['Subtitle appearance',['font','Font','','Segoe UI|Arial|Georgia|Consolas'],['size','Text size','','Medium|Small|Large|Extra large'],['color','Text color','','White|Ivory|Yellow|Cyan'],['outline','Outline','','Medium|None|Thin|Heavy'],['bg','Dark background','Improve contrast on bright scenes.',false],['position','Position','','Bottom|Raised|Middle|High']]],
[['Theme',['accent','Accent color','Highlight the active page and primary buttons.',Object.keys(accents).join('|')]],
['Browsing',['spoiler','Hide spoilers','Blur artwork for unwatched episodes.',false],['plot','Hide episode summaries','Reveal each summary after watching.',false],['title','Title language','','English|Romaji|Original']],
['Motion',['opening','Startup animation','Play the DEKOY logo when the app opens.',true],['motion','Reduce motion','Limit transitions and animated effects.',false]]],
[['Source',['source','Default source','','Automatic|Smart Stream (P2P)']],['Providers',...['TsukiHime','AnimeTosho','Nyaa','nekoBT','AniRena'].map(n=>[n,n,'',true])]],
[['Arabic subtitles',...['OpenSubtitles','AnimeTosho','SubDL','SubSource','Wyzie'].map(n=>['subtitle_'+n.toLowerCase(),n,'',true])]],
[['Cinema Player',...Object.entries({'Play or pause':'Space / K','Fullscreen':'F11','Video output':'H','Subtitles':'C','Open local subtitles':'L','Cycle Anime4K':'F5','Playback statistics':'D','Reset subtitle timing':'Backspace'}).map(([n,k])=>[n,n,'',null,k])]]]

groups.push(
[['Home screen',['start','Open DEKOY on','','Home|My List|Discover|Profile'],['hero','Featured banner','Show a featured series at the top of Home.',true],['rotate','Rotate featured titles','','Every 10 sec|Every 20 sec|Off'],['top','First row','Choose what appears below the banner.','Continue Watching|My List|Trending'],['progress','Show progress bars','',true],['scores','Show ratings on cards','',true]],
['My List',['sort','Default order','','Recently added|Title A–Z|Highest rated'],['hide','Hide completed series','Keep finished titles in your library.',false],['watched','Mark episodes watched at','','100%|80%|90%|95%']]],
[['New episodes',['alerts','Episode reminders','In-app alerts for My List while DEKOY is open.',false],['when','Remind me','','At release|15 min before|1 hour before'],['season','New season announcements','Upcoming sequels linked to titles in My List.',false],['sound','Notification sound','',false]]],
[['Temporary storage',['limit','Cache limit','Share space between artwork and Smart Stream. Older unused videos are removed first.','5 GB|2 GB|10 GB|20 GB'],['clean','Clear cache on exit','Keep watch history, saved titles and local videos.',false],['images','Cache artwork','Reuse posters and banners across sessions.',true]],
['Network',['cap','Download speed limit','Applies to Smart Stream downloads.','Unlimited|2 MB/s|5 MB/s|10 MB/s'],['meter','Pause automatic loading on metered networks','Ask before streaming the next episode.',true],['buffer','Startup buffer','Automatic adjusts to Smart Stream speed.','Automatic|10 seconds|20 seconds|30 seconds'],
 ['preload','Preload next episode','Use P2P to buffer the next episode near the end of playback on unmetered connections.',false]]],
)
groups.push([],[])
const defaults={},allowed={}
for(const section of groups)for(const [, ...items] of section)for(const [id,,,options] of items){
 if(options===null)continue
 allowed[id]=typeof options==='string'?options.split('|'):[options,!options]
 defaults[id]=allowed[id][0]
}
const key='dekoy:settings:v1'
const portable=Object.keys(allowed).filter(id=>!['source','auto','TsukiHime','AnimeTosho','Nyaa','nekoBT','AniRena'].includes(id))
function clean(input){
 const result={}
 if(input&&typeof input==='object'&&!Array.isArray(input)){
  for(const id of portable)if(Object.hasOwn(input,id)&&allowed[id].includes(input[id]))result[id]=input[id]
 }
 return result
}
function read(store){
 try{return clean(JSON.parse(store.getItem(key)))}catch{return {}}
}
return {accents,groups,key,defaults,allowed,clean,read,portable}
})()
if(typeof module!=='undefined')module.exports=SettingsSchema
