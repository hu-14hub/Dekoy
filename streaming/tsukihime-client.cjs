const {createJsonClient,ProviderError}=require('./json-client.cjs')

function createClient(options){
 return createJsonClient({base:'https://api.tsukihime.org/v1',name:'TsukiHime'},options)
}
module.exports={createClient,ProviderError}
