import { deletionHandler } from './handler.mjs'
function key(name:string,legacy:string){
 return JSON.parse(Deno.env.get(name) || '{}').default || Deno.env.get(legacy)
}
Deno.serve(deletionHandler({
 url:Deno.env.get('SUPABASE_URL'),
 publicKey:key('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY'),
 adminKey:key('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY')
}))
