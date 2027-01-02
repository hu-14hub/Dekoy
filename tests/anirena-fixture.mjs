import {createAniRenaClient} from '../streaming/anirena-client.cjs'
import {createAniRenaDiscovery} from '../streaming/anirena-discovery.cjs'

export const id='00112233-abcd-4567-89ab-0123456789ab'
export const feed=name=>'<rss version="2.0"><channel><item><title>[Anime &gt; Subtitle(s) and/or Audio(s)] '+name+
 '</title><link>https://www.anirena.com/torrent/'+id+'</link><enclosure type="application/x-bittorrent" url="https://www.anirena.com/torrents/'+id+'.torrent"/></item></channel></rss>'
export function fixtureProvider(src){
 const client=createAniRenaClient({request:async url=>new Response(url.endsWith('.torrent')?src.torrentFile:feed(src.name))})
 return createAniRenaDiscovery({client,identity:async()=>({titles:['Bench'],format:'TV'}),
  mapping:{mapEpisode:async value=>({...value,season:1,seasonEpisode:value.episode})}})
}
