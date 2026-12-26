const SESSION_SECONDS = 8 * 60 * 60;
const OTP_SECONDS = 5 * 60;
const LOCK_SECONDS = 3600;
const ADMIN_PAGE = "/archive-07-console";
const ADMIN_ASSET = "/archive-07-console.html";
const API = "/api/ops-7f3c";
const BANGLADESH_COUNTRY = "BD";
function requestCountry(req){return String(req.cf?.country||"").trim().toUpperCase();}
function isAdminResource(path){return path===ADMIN_PAGE||path===ADMIN_PAGE+"/"||path===ADMIN_ASSET||path===API||path.startsWith(API+"/")||path==="/record-room.css"||path==="/record-room.js"||path==="/api/movie-processing-event"||path==="/api/pipeline-status";}
function isContactResource(path){return path==="/contact"||path==="/contact/"||path==="/contact.html"||path==="/api/contact";}
function isPublicSettingsRead(req,url){return url.pathname==="/api/public-settings"&&req.method==="GET";}
function isContributionAutomationRoute(req,url){return (url.pathname==="/api/contribution-intake"&&req.method==="GET")||(url.pathname==="/api/contribution-results"&&req.method==="POST")||(url.pathname==="/api/catalog-sync"&&req.method==="POST");}
function territoryBlocked(req,url){return !isAdminResource(url.pathname)&&!isContactResource(url.pathname)&&!isPublicSettingsRead(req,url)&&!isContributionAutomationRoute(req,url)&&requestCountry(req)!==BANGLADESH_COUNTRY;}
function territoryBlockedResponse(){return new Response("<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><meta name='robots' content='noindex,nofollow'><title>Bangladesh access only — Cinema Watcher</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;background:#090b10;color:#f4f6fb;font:16px system-ui;text-align:center}.box{max-width:560px}.muted{color:#9aa4b5;line-height:1.7}</style></head><body><main class='box'><h1>Cinema Watcher is available only in Bangladesh</h1><p class='muted'>Access to the film library and streaming service is limited to visitors whose connection is located in Bangladesh.</p><p class='muted'>Need to report a problem or copyright concern? <a href='/contact' style='color:#b7f36b'>Contact Cinema Watcher</a>.</p></main></body></html>",{status:451,headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","x-robots-tag":"noindex, nofollow"}});}
const DEFAULT_SETTINGS = { categories:["Action","Comedy","Drama","Horror","Documentary","Animation"], tags:["Silent Film","B&W","Classic","Short Film"], dailyLimit:2, dailySearchLimit:2, dailyQueryLimit:2, automationEnabled:true, featuredFilmIds:[] };
function json(data,status=200,headers={}){return new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...headers}});}
function notFound(){return new Response("<!doctype html><html><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>404 — Not Found</title><style>body{margin:0;background:#0b0d11;color:#d9dde5;font:15px system-ui;display:grid;min-height:100vh;place-items:center}.box{text-align:center;padding:32px}.code{font-size:64px;font-weight:700;letter-spacing:5px;color:#8b929e}p{color:#8b929e}</style></head><body><main class=box><div class=code>404</div><h1>Page not found</h1><p>The requested resource could not be located.</p></main></body></html>",{status:404,headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store"}});}
function randomHex(n=32){const a=new Uint8Array(n);crypto.getRandomValues(a);return [...a].map(x=>x.toString(16).padStart(2,"0")).join("");}
async function sha256(v){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("");}
function safeEqual(a,b){const x=new TextEncoder().encode(String(a)),y=new TextEncoder().encode(String(b));let d=x.length^y.length;for(let i=0;i<Math.max(x.length,y.length);i++)d|=(x[i]||0)^(y[i]||0);return d===0;}
function esc(v){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function originAllowed(r){const o=r.headers.get("Origin");return !!o&&o===new URL(r.url).origin;}
async function bodyJson(r,max=12000){const s=await r.text();if(new TextEncoder().encode(s).byteLength>max)throw Error("too large");return JSON.parse(s);}
async function mail(env,to,subject,html,replyTo){if(!env.RESEND_API_KEY||!env.RESEND_FROM_EMAIL||!to)return false;const p={from:env.RESEND_FROM_EMAIL,to:[to],subject,html};if(replyTo)p.reply_to=replyTo;const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{authorization:"Bearer "+env.RESEND_API_KEY,"content-type":"application/json"},body:JSON.stringify(p)});return r.ok;}
async function clientKey(r,env,p){return p+":"+await sha256((r.headers.get("CF-Connecting-IP")||"unknown")+":"+(env.SESSION_SECRET||env.ADMIN_PASSWORD||"cinema-watcher"));}
async function rateLimit(env,key,limit,window){const now=Math.floor(Date.now()/1000),row=await env.DB.prepare("SELECT window_started,request_count FROM rate_limits WHERE rate_key=?").bind(key).first();if(!row||now-row.window_started>=window){await env.DB.prepare("INSERT INTO rate_limits(rate_key,window_started,request_count) VALUES(?,?,1) ON CONFLICT(rate_key) DO UPDATE SET window_started=excluded.window_started,request_count=1").bind(key,now).run();return true;}if(row.request_count>=limit)return false;await env.DB.prepare("UPDATE rate_limits SET request_count=request_count+1 WHERE rate_key=?").bind(key).run();return true;}
async function lockState(env){const r=await env.DB.prepare("SELECT failed_attempts,window_started,locked_until FROM admin_security WHERE id=1").first(),now=Math.floor(Date.now()/1000);if(!r)return{locked:false,remaining:0};if(r.locked_until>now)return{locked:true,remaining:r.locked_until-now};if(r.window_started&&now-r.window_started>=LOCK_SECONDS){await env.DB.prepare("UPDATE admin_security SET failed_attempts=0,window_started=?,locked_until=NULL WHERE id=1").bind(now).run();}return{locked:false,remaining:0};}
async function failedAttempt(req,env,identity,reason){const now=Math.floor(Date.now()/1000),ip=req.headers.get("CF-Connecting-IP")||"Unavailable",ua=req.headers.get("User-Agent")||"Unavailable",country=req.headers.get("CF-IPCountry")||"Unavailable",city=req.headers.get("CF-IPCity")||"Unavailable";await env.DB.prepare("INSERT INTO admin_security(id,window_started,failed_attempts,locked_until) VALUES(1,?,1,NULL) ON CONFLICT(id) DO UPDATE SET failed_attempts=CASE WHEN window_started IS NULL OR ?-window_started>=3600 THEN 1 ELSE failed_attempts+1 END,window_started=CASE WHEN window_started IS NULL OR ?-window_started>=3600 THEN ? ELSE window_started END,locked_until=CASE WHEN window_started IS NULL OR ?-window_started>=3600 THEN NULL WHEN failed_attempts+1>=3 THEN ? ELSE locked_until END").bind(now,now,now,now,now,now+LOCK_SECONDS).run();const state=await env.DB.prepare("SELECT failed_attempts,locked_until FROM admin_security WHERE id=1").first();await env.DB.prepare("INSERT INTO security_events(id,event_type,attempted_identity,ip_address,country,city,user_agent,details,created_at) VALUES(?,'failed_login',?,?,?,?,?,?,?)").bind(crypto.randomUUID(),String(identity||"").slice(0,254),ip,country,city,ua.slice(0,1000),reason,new Date().toISOString()).run();if(state.failed_attempts>=3&&state.locked_until>now){await mail(env,env.ADMIN_EMAIL,"Security alert: admin entrance locked","<h2>Site-wide admin lockout</h2><p>Three failed sign-in attempts occurred within one hour. Everyone, including you, will see a 404 page for one hour.</p><ul><li><b>Attempted email:</b> "+esc(identity||"Not supplied")+"</li><li><b>IP:</b> "+esc(ip)+"</li><li><b>Approximate network location:</b> "+esc([city,country].filter(x=>x!=="Unavailable").join(", ")||"Unavailable")+"</li><li><b>Browser/device:</b> "+esc(ua)+"</li><li><b>Time UTC:</b> "+new Date(now*1000).toISOString()+"</li><li><b>Reason:</b> "+esc(reason)+"</li></ul><p>These details identify a connection and browser, not necessarily a person's identity.</p>");}return state;}
async function contact(req,env){if(!originAllowed(req))return json({ok:false,error:"Origin rejected"},403);if(!await rateLimit(env,await clientKey(req,env,"contact"),5,3600))return json({ok:false,error:"Please wait before sending another message."},429);let b;try{b=await bodyJson(req);}catch{return json({ok:false,error:"Invalid request."},400);}if(b.website)return json({ok:true});const name=String(b.name||"").trim(),email=String(b.email||"").trim(),message=String(b.message||"").trim();if(!name||name.length>100||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!message||message.length>5000)return json({ok:false,error:"Please check your details."},400);await env.DB.prepare("INSERT INTO contact_messages(id,name,email,message) VALUES(?,?,?,?)").bind(crypto.randomUUID(),name,email,message).run();const sent=await mail(env,env.ADMIN_EMAIL,"New Cinema Watcher contact message","<h2>New contact message</h2><p><b>Name:</b> "+esc(name)+"</p><p><b>Email:</b> "+esc(email)+"</p><p>"+esc(message).replace(/\n/g,"<br>")+"</p>",email).catch(()=>false);return json({ok:true,saved:true,notificationSent:sent});}
async function adminLogin(req,env){if(!originAllowed(req))return json({ok:false,error:"Origin rejected"},403);if((await lockState(env)).locked)return notFound();if(!env.ADMIN_EMAIL||!env.ADMIN_PASSWORD||!env.RESEND_API_KEY||!env.RESEND_FROM_EMAIL)return json({ok:false,error:"Admin sign-in is not configured."},503);let b;try{b=await bodyJson(req,3000);}catch{return json({ok:false,error:"Invalid request."},400);}const email=String(b.email||"").trim().toLowerCase(),pass=String(b.password||"");if(!safeEqual(email,env.ADMIN_EMAIL.trim().toLowerCase())||!safeEqual(pass,env.ADMIN_PASSWORD)){const s=await failedAttempt(req,env,email,"Incorrect email or password");return s.locked_until>Math.floor(Date.now()/1000)?notFound():json({ok:false,error:"Email or password is incorrect."},401);}const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,"0"),id=crypto.randomUUID(),pepper=env.SESSION_SECRET||env.ADMIN_PASSWORD,hash=await sha256(id+":"+code+":"+pepper),expiry=new Date(Date.now()+OTP_SECONDS*1000).toISOString();await env.DB.prepare("DELETE FROM login_challenges WHERE email=?").bind(env.ADMIN_EMAIL.toLowerCase()).run();await env.DB.prepare("INSERT INTO login_challenges(id,email,code_hash,expires_at) VALUES(?,?,?,?)").bind(id,env.ADMIN_EMAIL.toLowerCase(),hash,expiry).run();if(!await mail(env,env.ADMIN_EMAIL,"Your Cinema Watcher sign-in code","<p>Your one-time code:</p><p style='font-size:30px;letter-spacing:8px;font-weight:bold'>"+code+"</p><p>Expires in five minutes.</p>").catch(()=>false)){await env.DB.prepare("DELETE FROM login_challenges WHERE id=?").bind(id).run();return json({ok:false,error:"Could not send verification email."},502);}return json({ok:true,challengeId:id});}
async function adminVerify(req,env){if(!originAllowed(req))return json({ok:false},403);if((await lockState(env)).locked)return notFound();let b;try{b=await bodyJson(req,2000);}catch{return json({ok:false,error:"Invalid request."},400);}const id=String(b.challengeId||""),code=String(b.code||"");if(!/^[0-9a-f-]{36}$/i.test(id)||!/^\d{6}$/.test(code))return json({ok:false,error:"Enter the six-digit code."},400);const row=await env.DB.prepare("SELECT id,email,code_hash,attempts,expires_at FROM login_challenges WHERE id=?").bind(id).first();if(!row||Date.parse(row.expires_at)<Date.now()||row.attempts>=5){if(row)await env.DB.prepare("DELETE FROM login_challenges WHERE id=?").bind(id).run();return json({ok:false,error:"Code expired. Sign in again."},401);}if(!safeEqual(await sha256(id+":"+code+":"+(env.SESSION_SECRET||env.ADMIN_PASSWORD)),row.code_hash)){await env.DB.prepare("UPDATE login_challenges SET attempts=attempts+1 WHERE id=?").bind(id).run();const s=await failedAttempt(req,env,row.email,"Incorrect one-time verification code");return s.locked_until>Math.floor(Date.now()/1000)?notFound():json({ok:false,error:"Incorrect verification code."},401);}await env.DB.prepare("DELETE FROM login_challenges WHERE id=?").bind(id).run();await env.DB.prepare("UPDATE admin_security SET failed_attempts=0,window_started=NULL,locked_until=NULL WHERE id=1").run();const token=randomHex(),expiry=new Date(Date.now()+SESSION_SECONDS*1000).toISOString();await env.DB.prepare("INSERT INTO admin_sessions(token_hash,expires_at) VALUES(?,?)").bind(await sha256(token),expiry).run();return json({ok:true},200,{"set-cookie":"cw_admin="+token+"; HttpOnly; Secure; SameSite=Strict; Path="+API+"; Max-Age="+SESSION_SECONDS});}
function cookie(req){const v=(req.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("cw_admin="));return v?v.slice(9):"";}
async function authorized(req,env){const t=cookie(req);return !!t&&!!(await env.DB.prepare("SELECT token_hash FROM admin_sessions WHERE token_hash=? AND expires_at>?").bind(await sha256(t),new Date().toISOString()).first());}
async function settings(env){const r=await env.DB.prepare("SELECT value_json FROM admin_settings WHERE setting_key='main'").first();try{return r?{...DEFAULT_SETTINGS,...JSON.parse(r.value_json)}:DEFAULT_SETTINGS;}catch{return DEFAULT_SETTINGS;}}
async function publicSettingsResponse(env){const s=await settings(env);return json({categories:s.categories,tags:s.tags,dailyLimit:s.dailyLimit,dailySearchLimit:s.dailySearchLimit??2,dailyQueryLimit:s.dailyQueryLimit??2,automationEnabled:s.automationEnabled,featuredFilmIds:s.featuredFilmIds||[]});}
function https(v){try{return new URL(v).protocol==="https:";}catch{return false;}}
async function importedId(movie){if(movie?.id)return String(movie.id);return "import-"+(await sha256([movie.title||"",movie.year||"",movie.magnet_uri||movie.torrent_url||"",movie.source_url||""].join("|"))).slice(0,32);}
async function readImported(env,path){const a=await env.ASSETS.fetch(new Request(new URL(path,"https://assets.invalid")));if(!a.ok)return[];const d=await a.json();return Array.isArray(d)?d:(d.movies||[]);}
async function readPublishedMovies(env){
  const active=await env.DB.prepare("SELECT active_generation FROM catalogue_state WHERE id=1").first();
  if(!active?.active_generation)return[];
  const rows=await env.DB.prepare("SELECT id,movie_json,magnet_uri FROM published_movies WHERE generation_id=? ORDER BY id ASC").bind(active.active_generation).all();
  return(rows.results||[]).map(row=>{let movie={};try{movie=JSON.parse(row.movie_json||"{}");}catch{}return{...movie,id:row.id,magnet_uri:row.magnet_uri};});
}
async function readCandidates(env){const a=await env.ASSETS.fetch(new Request(new URL("/data/discovery-candidates.json","https://assets.invalid")));if(!a.ok)return[];const d=await a.json();return Array.isArray(d.candidates)?d.candidates:[];}
async function contributionIntake(req,env){
  if(!env.CONTRIBUTION_INTAKE_TOKEN||!safeEqual(req.headers.get("Authorization")||"","Bearer "+env.CONTRIBUTION_INTAKE_TOKEN))return json({ok:false,error:"Contribution intake is not authorized."},401);
  const cursor=new URL(req.url).searchParams.get("cursor")||"";
  const r=await env.DB.prepare("SELECT id,title,year,details_json,result_json,created_at,updated_at FROM movie_contributions WHERE id>? ORDER BY id ASC LIMIT 100").bind(cursor).all();
  const rows=r.results||[];
  return json({ok:true,contributions:rows.map(x=>{
    let details={},result=null;
    try{details=JSON.parse(x.details_json||"{}");}catch{}
    try{result=x.result_json?JSON.parse(x.result_json):null;}catch{}
    return{id:x.id,title:x.title,year:x.year,details,result,created_at:x.created_at,updated_at:x.updated_at};
  }),next_cursor:rows.length===100?rows[rows.length-1].id:null});
}
async function writeCatalogueSync(req,env){
  if(!env.CONTRIBUTION_INTAKE_TOKEN||!safeEqual(req.headers.get("Authorization")||"","Bearer "+env.CONTRIBUTION_INTAKE_TOKEN))return json({ok:false,error:"Catalogue sync is not authorized."},401);
  let body;try{body=await bodyJson(req,300000);}catch{return json({ok:false,error:"Invalid catalogue payload."},400);}
  const generation=String(body.generation_id||"");
  if(!/^[a-zA-Z0-9-]{1,80}$/.test(generation))return json({ok:false,error:"Invalid catalogue generation."},400);
  const movies=Array.isArray(body.movies)?body.movies:[];
  if(movies.length>25)return json({ok:false,error:"Submit no more than 25 catalogue records per batch."},400);
  const statements=[];
  for(const item of movies){
    const id=String(item?.id||"");
    const movie=item?.movie;
    const magnet=String(item?.magnet_uri||"");
    if(!/^import-[0-9a-f]{32}$/i.test(id)||!movie||typeof movie!=="object"||Array.isArray(movie)||!String(movie.title||"").trim())return json({ok:false,error:"A catalogue record is missing its movie ID or title."},400);
    const torrentUrl=(()=>{try{const u=new URL(magnet);return u.protocol==="https:"&&u.pathname.toLowerCase().endsWith(".torrent");}catch{return false;}})();
    if(!validMagnet(magnet)&&!torrentUrl)return json({ok:false,error:"A published movie must have a valid magnet or HTTPS .torrent URL."},400);
    for(const field of ["poster_url","subtitle_url","source_url"]){
      if(movie[field]){try{if(new URL(String(movie[field])).protocol!=="https:")return json({ok:false,error:field+" must be HTTPS."},400);}catch{return json({ok:false,error:field+" must be a valid HTTPS URL."},400);}}
    }
    const safeMovie={
      title:String(movie.title).slice(0,200),
      year:String(movie.year||"").slice(0,4),
      language:String(movie.language||"").slice(0,80),
      director:String(movie.director||"").slice(0,200),
      category:String(movie.category||"Classic").slice(0,80),
      tags:Array.isArray(movie.tags)?movie.tags.slice(0,30).map(x=>String(x).slice(0,80)):[],
      description:String(movie.description||"").slice(0,3000),
      poster_url:String(movie.poster_url||"").slice(0,2000),
      subtitle_url:String(movie.subtitle_url||"").slice(0,2000),
      license:String(movie.license||"").slice(0,200),
      source_name:String(movie.source_name||"").slice(0,200),
      source_url:String(movie.source_url||"").slice(0,2000),
      release_date:String(movie.release_date||"").slice(0,10)
    };
    statements.push(env.DB.prepare("INSERT INTO published_movies(generation_id,id,movie_json,magnet_uri,created_at) VALUES(?,?,?,?,?) ON CONFLICT(generation_id,id) DO UPDATE SET movie_json=excluded.movie_json,magnet_uri=excluded.magnet_uri")
      .bind(generation,id,JSON.stringify(safeMovie),magnet,new Date().toISOString()));
  }
  if(statements.length)await env.DB.batch(statements);
  if(body.finalize===true){
    if(movies.length)return json({ok:false,error:"Finalize catalogue with an empty movie batch."},400);
    const now=new Date().toISOString();
    await env.DB.prepare("INSERT INTO catalogue_state(id,active_generation,updated_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET active_generation=excluded.active_generation,updated_at=excluded.updated_at").bind(generation,now).run();
    await env.DB.prepare("DELETE FROM published_movies WHERE generation_id<>?").bind(generation).run();
  }
  return json({ok:true,stored:statements.length,finalized:body.finalize===true});
}
async function writeContributionResults(req,env){
  if(!env.CONTRIBUTION_INTAKE_TOKEN||!safeEqual(req.headers.get("Authorization")||"","Bearer "+env.CONTRIBUTION_INTAKE_TOKEN))return json({ok:false,error:"Contribution results are not authorized."},401);
  let body;try{body=await bodyJson(req,100000);}catch{return json({ok:false,error:"Invalid result payload."},400);}
  const items=Array.isArray(body.contributions)?body.contributions:[];
  if(!items.length||items.length>10)return json({ok:false,error:"Submit between 1 and 10 contribution results per request."},400);
  const statements=[];
  for(const item of items){
    const id=String(item?.id||"");
    const result=item?.result;
    if(!/^[0-9a-f-]{36}$/i.test(id)||!result||typeof result!=="object"||Array.isArray(result))return json({ok:false,error:"Invalid contribution result entry."},400);
    const resultJson=JSON.stringify(result);
    if(resultJson.length>20000)return json({ok:false,error:"A contribution result is too large."},413);
    const status=String(result.status||"queued").slice(0,40);
    const message=String(result.message||"").slice(0,2000);
    statements.push(env.DB.prepare("UPDATE movie_contributions SET status=?,result_message=?,result_json=? WHERE id=?")
      .bind(status,message,resultJson,id));
  }
  const results=await env.DB.batch(statements);
  const updated=results.reduce((total,item)=>total+(item.meta?.changes||0),0);
  return json({ok:true,updated});
}
function validMagnet(value){try{const raw=String(value||"");if(!raw.startsWith("magnet:?"))return false;const params=new URLSearchParams(raw.slice(8));const xt=params.get("xt")||"";return /^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(xt);}catch{return false;}}
function contributionStatus(result){const status=String(result?.status||"queued"),step=String(result?.step||"");if(status==="published")return{step:"publication_verification",state:"published"};if(status==="rejected")return{step:step||"rights_review",state:"rejected"};if(status==="scheduled"||status==="submitted_to_importer")return{step:"import_queue",state:"pending"};if(status==="ready_to_publish")return{step:"catalogue_generation",state:"pending"};if(status==="needs_more_information")return{step:step||"rights_review",state:"needs_human_review"};if(status==="searching"||status==="retry")return{step:step||"metadata",state:"running"};return{step:step||"submission",state:"pending"};}
async function saveContribution(req,env){
  if(!originAllowed(req))return json({ok:false,error:"Origin rejected"},403);
  if(!await rateLimit(env,await clientKey(req,env,"contribution"),12,3600))return json({ok:false,error:"Please wait before submitting more contributions."},429);
  let b;try{b=await bodyJson(req,20000);}catch{return json({ok:false,error:"Invalid contribution details."},400);}
  const title=String(b.title||"").trim().slice(0,200),year=String(b.year||"").trim();
  if(!title)return json({ok:false,error:"Enter a movie title."},400);
  if(year&&!/^\d{4}$/.test(year))return json({ok:false,error:"Year must contain four digits."},400);
  const type=String(b.contribution_type||"title");
  if(!["title","torrent","source","metadata","rights","complete"].includes(type))return json({ok:false,error:"Choose a valid contribution type."},400);
  const urlFields=["source_url","poster_url","subtitle_url","rights_evidence_url","video_rights_evidence_url","audio_rights_evidence_url","restoration_rights_evidence_url","distribution_rights_evidence_url","source_access_evidence_url"];
  const textFields=["director","language","category","tags","description","source_name","audio_track_description","video_rights_status","audio_rights_status","restoration_rights_status","distribution_scope","source_access_status","file_name","file_sha256","license","release_date","notes"];
  const details={contribution_type:type};
  for(const key of textFields){if(b[key]!==undefined&&String(b[key]).trim())details[key]=String(b[key]).trim().slice(0,key==="description"||key==="notes"?3000:1000);}
  for(const key of urlFields){if(b[key]!==undefined&&String(b[key]).trim()){const value=String(b[key]).trim();details[key]=value.slice(0,2000);}}
  if(b.torrent_url!==undefined&&String(b.torrent_url).trim()){details.torrent_url=String(b.torrent_url).trim().slice(0,2000);}
  if(b.magnet_uri!==undefined&&String(b.magnet_uri).trim()){details.magnet_uri=String(b.magnet_uri).trim().slice(0,4000);}
  if(b.rights_attestation!==undefined)details.rights_attestation=b.rights_attestation===true;
  if(type==="torrent"&&!details.magnet_uri&&!details.torrent_url)return json({ok:false,error:"For a torrent contribution, enter a magnet link or HTTPS torrent-file URL."},400);
  if(type==="source"&&!details.source_url)return json({ok:false,error:"For a source contribution, enter its HTTPS page URL."},400);
  const baseNormalized=title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
  if(!baseNormalized)return json({ok:false,error:"Enter a usable movie title."},400);
  const normalized=baseNormalized+(year?"|"+year:"");
  let old=await env.DB.prepare("SELECT id,details_json,result_json FROM movie_contributions WHERE normalized_title=?").bind(normalized).first();
  if(!old&&year)old=await env.DB.prepare("SELECT id,details_json,result_json FROM movie_contributions WHERE normalized_title=? AND (year IS NULL OR year='') ORDER BY created_at DESC LIMIT 1").bind(baseNormalized).first();
  if(!old&&!year){
    const matches=await env.DB.prepare("SELECT id,details_json,result_json FROM movie_contributions WHERE normalized_title LIKE ? ORDER BY updated_at DESC LIMIT 2").bind(baseNormalized+"|%").all();
    if((matches.results||[]).length===1)old=matches.results[0];
  }
  const id=old?.id||crypto.randomUUID();let merged={},priorResult=null;
  try{merged=old?JSON.parse(old.details_json||"{}"):{};}catch{}
  try{priorResult=old?.result_json?JSON.parse(old.result_json):null;}catch{}
  merged={...merged,...details};
  const rightsSensitiveFields=["source_url","magnet_uri","torrent_url","video_rights_status","video_rights_evidence_url","audio_track_description","audio_rights_status","audio_rights_evidence_url","restoration_rights_status","restoration_rights_evidence_url","distribution_scope","distribution_rights_evidence_url","source_access_status","source_access_evidence_url","file_name","file_sha256"];
  const rightsEvidenceChanged=rightsSensitiveFields.some(key=>b[key]!==undefined&&String(b[key]).trim()!=="");
  if(rightsEvidenceChanged||type==="rights"||type==="complete")merged.rights_attestation=details.rights_attestation===true;
  const now=new Date().toISOString();
  if(priorResult){
    priorResult.status="queued";
    priorResult.step="submission";
    priorResult.message="Additional information received. The automatic process will re-check this movie.";
    priorResult.source_updated_at="";
    priorResult.timeline=Array.isArray(priorResult.timeline)?priorResult.timeline:[];
    priorResult.timeline.push({step:"intake",status:"queued",message:"Additional information received; queued for automatic reprocessing.",created_at:now});
    priorResult.timeline=priorResult.timeline.slice(-50);
  }
  if(old){
    await env.DB.prepare("UPDATE movie_contributions SET normalized_title=?,title=?,year=CASE WHEN ?<>'' THEN ? ELSE year END,details_json=?,status='queued',result_message=?,result_json=?,updated_at=? WHERE id=?")
      .bind(normalized,title,year,year,JSON.stringify(merged),priorResult?.message||null,priorResult?JSON.stringify(priorResult):null,now,id).run();
  }else{
    await env.DB.prepare("INSERT INTO movie_contributions(id,normalized_title,title,year,details_json,status,created_at,updated_at) VALUES(?,?,?,?,?,'queued',?,?)")
      .bind(id,normalized,title,year,JSON.stringify(merged),now,now).run();
  }
  const fieldsAdded=Object.keys(details).filter(k=>k!=="contribution_type");
  await env.DB.prepare("INSERT INTO movie_contribution_events(id,contribution_id,event_type,status,message,created_at) VALUES(?,?,?,'queued',?,?)")
    .bind(crypto.randomUUID(),id,type,"Contribution received. Added: "+(fieldsAdded.join(", ")||"movie title")+". The next automatic cycle will process it.",now).run();
  await recordMovie(env,{id:"contribution-"+id,title,year,source:"manual",step:"submission",state:"pending",message:"Contribution received ("+type+"). Waiting for the automatic discovery and eligibility checks."});
  return json({ok:true,id,title,status:"queued",message:"Contribution saved. The automatic process will take it from here."},201);
}
async function pipelineUpdate(req,env){if(!env.SESSION_SECRET||!safeEqual(req.headers.get("Authorization")||"","Bearer "+env.SESSION_SECRET))return json({ok:false},401);let b;try{b=await bodyJson(req,4000);}catch{return json({ok:false},400);}const status=["running","success","failed","cancelled","skipped"].includes(b.status)?b.status:"running";const runId=String(b.runId||"").slice(0,40),runUrl=String(b.runUrl||"").startsWith("https://github.com/")?String(b.runUrl).slice(0,500):"";await env.DB.prepare("INSERT INTO pipeline_status(id,status,step,message,run_id,run_url,updated_at) VALUES(1,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,step=excluded.step,message=excluded.message,run_id=excluded.run_id,run_url=excluded.run_url,updated_at=excluded.updated_at").bind(status,String(b.step||"Workflow").slice(0,100),String(b.message||"").slice(0,500),runId,runUrl,new Date().toISOString()).run();return json({ok:true});}
async function readPipelineHistory(){const headers={accept:"application/vnd.github+json","user-agent":"Cinema-Watcher-Archive-07"};const runsResponse=await fetch("https://api.github.com/repos/tariquzzaman3/cinema/actions/workflows/467244487/runs?per_page=1",{headers,cf:{cacheTtl:300}});if(!runsResponse.ok)throw new Error("GitHub Actions history is unavailable ("+runsResponse.status+").");const runs=(await runsResponse.json()).workflow_runs||[],entries=[];for(const run of runs){const jobsResponse=await fetch("https://api.github.com/repos/tariquzzaman3/cinema/actions/runs/"+run.id+"/jobs?per_page=10",{headers,cf:{cacheTtl:120}});if(!jobsResponse.ok)continue;const jobs=(await jobsResponse.json()).jobs||[];for(const job of jobs)for(const step of job.steps||[])entries.push({id:String(run.id)+"-"+String(job.id)+"-"+String(step.number),workflow:run.name||"Publishing workflow",step:step.name||job.name,status:step.conclusion||step.status||run.status,message:"Job: "+job.name+". Workflow result: "+(run.conclusion||run.status)+".",run_id:String(run.id),run_url:String(run.html_url||""),created_at:step.completed_at||step.started_at||run.updated_at||run.created_at});}entries.sort((a,b)=>Date.parse(b.created_at||0)-Date.parse(a.created_at||0));return entries.slice(0,10);}


async function readDiscoveryStatus(){
  const headers={accept:"application/vnd.github+json","user-agent":"Cinema-Watcher-Archive-07"};
  try{
    const response=await fetch("https://api.github.com/repos/tariquzzaman3/cinema/actions/workflows/466077280/runs?per_page=1",{headers,cf:{cacheTtl:60}});
    if(!response.ok)return {status:"unavailable",step:"Discovery workflow",message:"GitHub Actions discovery history is unavailable ("+response.status+")."};
    const runs=(await response.json()).workflow_runs||[];
    const run=runs[0];
    if(!run)return {status:"idle",step:"No discovery run yet",message:"No automated movie-discovery run has been recorded."};
    let steps=[];
    const jobResponse=await fetch("https://api.github.com/repos/tariquzzaman3/cinema/actions/runs/"+run.id+"/jobs?per_page=10",{headers,cf:{cacheTtl:60}});
    if(jobResponse.ok){
      const jobs=(await jobResponse.json()).jobs||[];
      for(const job of jobs)for(const step of job.steps||[])steps.push({name:step.name,status:step.status,conclusion:step.conclusion});
    }
    const failed=steps.find(step=>step.conclusion==="failure");
    const running=steps.find(step=>step.status==="in_progress");
    const status=run.status==="completed"?(run.conclusion||"completed"):run.status;
    const message=failed
      ?"Search was not completed. Failed at: "+failed.name+"."
      :running
        ?"Currently running: "+running.name+"."
        :run.conclusion==="success"
          ?"Discovery workflow finished successfully. Check the candidate queue for any films found."
          :"Latest discovery run: "+(run.conclusion||run.status)+".";
    return {status,step:failed?failed.name:(running?running.name:run.name),message,run_id:String(run.id),run_url:run.html_url,created_at:run.created_at,steps};
  }catch(error){
    console.error("GitHub discovery status lookup failed",error);
    return {status:"unavailable",step:"Discovery workflow",message:"Could not read the latest automated discovery result."};
  }
}

const PROCESS_STEPS = ["submission","metadata","rights_review","source_verification","human_approval","import_queue","catalogue_generation","deployment","publication_verification"];
async function recordMovie(env,m){
  const id=String(m.id||"").slice(0,100),title=String(m.title||"Untitled movie").slice(0,200);
  if(!id)return;
  const year=String(m.year||"").slice(0,4),source=String(m.source||"manual");
  const step=String(m.step||"submission"),state=String(m.state||"pending");
  const message=String(m.message||"").slice(0,1000),runId=String(m.run_id||"").slice(0,40);
  const runUrl=String(m.run_url||"").startsWith("https://github.com/")?String(m.run_url).slice(0,500):"";
  const now=new Date().toISOString();
  const old=await env.DB.prepare("SELECT current_step,status,title,year,source_type FROM movie_processing WHERE id=?").bind(id).first();
  const latest=await env.DB.prepare("SELECT step_key,status,message,run_id,run_url FROM movie_processing_events WHERE movie_id=? ORDER BY rowid DESC LIMIT 1").bind(id).first();
  const changed=!old || old.current_step!==step || old.status!==state || old.title!==title || old.year!==year;
  const newEvent=!latest || latest.step_key!==step || latest.status!==state || latest.message!==message || latest.run_id!==runId || latest.run_url!==runUrl;
  await env.DB.prepare("INSERT INTO movie_processing(id,title,year,source_type,current_step,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,year=excluded.year,source_type=excluded.source_type,current_step=excluded.current_step,status=excluded.status,updated_at=CASE WHEN ?=1 OR ?=1 THEN excluded.updated_at ELSE movie_processing.updated_at END").bind(id,title,year,source,step,state,now,now,changed?1:0,newEvent?1:0).run();
  if(!old){
    const firstLabel=source==="discovery"?"Discovered":"Submitted manually";
    await env.DB.prepare("INSERT INTO movie_processing_events(id,movie_id,step_key,step_label,status,message,run_id,run_url,created_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),id,"submission",firstLabel,"success","A movie record was created in the processing ledger.",runId,runUrl,now).run();
    await env.DB.prepare("INSERT INTO movie_processing_events(id,movie_id,step_key,step_label,status,message,run_id,run_url,created_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),id,"metadata","Metadata collected","success","Movie title and available year/source metadata were recorded.",runId,runUrl,now).run();
  }
  if(changed || newEvent){
    await env.DB.prepare("INSERT INTO movie_processing_events(id,movie_id,step_key,step_label,status,message,run_id,run_url,created_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),id,step,({submission:"Submitted / discovered",metadata:"Metadata collected",rights_review:"Rights verification",source_verification:"Source verification",human_approval:"Human approval",import_queue:"Import queue",catalogue_generation:"Catalogue generated",deployment:"Website deployment",publication_verification:"Publication verification"})[step]||step,state,message,runId,runUrl,now).run();
  }
}
async function syncMovieProcessing(env){
  const processingAsset=await env.ASSETS.fetch(new Request(new URL("/data/movie-processing.json","https://assets.invalid")));
  let trackedMovies=[];if(processingAsset.ok){const payload=await processingAsset.json();trackedMovies=Array.isArray(payload.movies)?payload.movies:[];}
  const trackedMap=new Map();
  for(const movie of trackedMovies){await recordMovie(env,movie);trackedMap.set(String(movie.id),movie);}
  const candidates=await readCandidates(env);
  for(const c of candidates){
    const id="discovery-"+String(c.identifier||await sha256([c.title,c.year,c.source_url].join("|"))).slice(0,80);
    await recordMovie(env,{id,title:c.title,year:c.year,source:"discovery",step:"rights_review",state:"needs_human_review",message:"Discovered candidate. Metadata is available, but uploader licence and age are not proof of rights. Exact edition, soundtrack, restoration, source permission and territory require human review."});
  }
  const [manual,waiting,catalog]=await Promise.all([
    env.DB.prepare("SELECT id,title,year,status,rights_status,rights_evidence_url,source_url,distribution_scope FROM admin_films ORDER BY created_at DESC").all(),
    readImported(env,"/data/waiting.json"),readPublishedMovies(env)
  ]);
  for(const f of manual.results||[]){
    let step="rights_review",state="needs_human_review",message="Manual submission saved. Rights and exact media have not been verified.";
    if(f.status==="published"){step="publication_verification";state="published";message="Published status is recorded for this manually managed film.";}
    else if(f.status==="removed"||f.status==="hidden"||f.status==="unpublished"){step="human_approval";state=f.status;message="Catalogue moderation status: "+f.status+".";}
    else if(f.rights_status==="rejected"){step="rights_review";state="rejected";message="Rights review rejected this candidate.";}
    else if(f.rights_status==="cleared"){step="human_approval";state="needs_human_review";message="Rights marked cleared. Separate human publication approval and exact source checks remain required.";}
    await recordMovie(env,{id:"manual-"+f.id,title:f.title,year:f.year,source:"manual",step,state,message});
  }
  const contributionRows=await env.DB.prepare("SELECT id,title,year,status,result_message,result_json FROM movie_contributions ORDER BY updated_at DESC").all();
  const catalogImportIds=new Set(await Promise.all(catalog.map(importedId)));
  const waitingImportIds=new Set(await Promise.all(waiting.map(importedId)));
  for(const contribution of contributionRows.results||[]){
    let result={};try{result=contribution.result_json?JSON.parse(contribution.result_json):{};}catch{}
    let effectiveStatus=result.status||contribution.status||"queued";
    if(result.import_id&&["ready_to_publish","scheduled","submitted_to_importer"].includes(effectiveStatus)){
      if(catalogImportIds.has(result.import_id))effectiveStatus="published";
      else if(waitingImportIds.has(result.import_id))effectiveStatus="scheduled";
    }
    const mapped=contributionStatus({status:effectiveStatus,step:result.step});
    const msg=effectiveStatus==="published"?"Verified: the submitted movie is present in the public catalogue.":effectiveStatus==="scheduled"?"The submitted movie passed importer checks and is scheduled for release.":result.message||contribution.result_message||"Contribution saved. Waiting for its next automatic processing cycle.";
    await recordMovie(env,{id:"contribution-"+contribution.id,title:contribution.title,year:contribution.year,source:"manual",step:mapped.step,state:mapped.state,message:msg,run_id:result.run_id,run_url:result.run_url});
  }
  const mods=await env.DB.prepare("SELECT movie_id,status FROM waiting_moderation").all(),modMap=new Map((mods.results||[]).map(x=>[x.movie_id,x.status]));
  const catalogIds=new Set();for(const movie of catalog)catalogIds.add(await importedId(movie));
  const seen=new Set();
  for(const m of [...waiting,...catalog]){
    const id=await importedId(m);if(seen.has(id))continue;seen.add(id);
    const isPublic=catalogIds.has(id);
    const moderation=modMap.get(id);
    let step="import_queue",state="pending",message="Rights-cleared import is waiting for its scheduled release.";
    if(isPublic && moderation!=="hidden" && moderation!=="unpublished" && moderation!=="removed"){step="publication_verification";state="published";message="Verified: this movie is present in the public catalogue.";}
    else if(moderation && moderation!=="waiting"){step="human_approval";state=moderation;message="Import queue moderation status: "+moderation+".";}
    else if(isPublic){step="publication_verification";state="published";message="Verified: this movie is present in the public catalogue.";}
    const tracked=trackedMap.get(id);await recordMovie(env,{id,title:m.title,year:m.year,source:"imported",step,state,message,run_id:tracked?.run_id,run_url:tracked?.run_url});
  }
}


async function processingEvent(req,env){
  if(!env.ADMIN_PASSWORD||!safeEqual(req.headers.get("Authorization")||"","Bearer "+env.ADMIN_PASSWORD))return json({ok:false},401);
  let b;try{b=await bodyJson(req,5000);}catch{return json({ok:false,error:"Invalid event."},400);}
  const allowedSteps=["submission","metadata","rights_review","source_verification","human_approval","import_queue","catalogue_generation","deployment","publication_verification"];
  const allowedStates=["pending","running","success","failed","needs_human_review","published","rejected","hidden","unpublished","removed"];
  if(!b||!String(b.id||"").trim()||!String(b.title||"").trim()||!allowedSteps.includes(b.step)||!allowedStates.includes(b.status))return json({ok:false,error:"Invalid movie processing event."},400);
  await recordMovie(env,{id:b.id,title:b.title,year:b.year,source:["manual","discovery","imported"].includes(b.source)?b.source:"imported",step:b.step,state:b.status,message:b.message,run_id:b.run_id,run_url:b.run_url});
  return json({ok:true});
}

async function adminApi(req,env,url){const p=url.pathname.slice(API.length)||"/";if(p==="/login"&&req.method==="POST")return adminLogin(req,env);if(p==="/verify"&&req.method==="POST")return adminVerify(req,env);if(p==="/logout"&&req.method==="POST"){if(!originAllowed(req))return json({ok:false},403);const t=cookie(req);if(t)await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash=?").bind(await sha256(t)).run();return json({ok:true},200,{"set-cookie":"cw_admin=; HttpOnly; Secure; SameSite=Strict; Path="+API+"; Max-Age=0"});}if(!await authorized(req,env))return json({ok:false,error:"Please sign in again."},401);
if(p==="/messages"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,name,email,message,status,created_at FROM contact_messages ORDER BY created_at DESC LIMIT 200").all();return json({ok:true,messages:r.results||[]});}
const mm=p.match(/^\/messages\/([0-9a-f-]{36})$/i);if(mm&&req.method==="PATCH"){if(!originAllowed(req))return json({ok:false},403);let b;try{b=await bodyJson(req,1000);}catch{return json({ok:false},400);}if(!["new","read","replied","archived"].includes(b.status))return json({ok:false,error:"Invalid status"},400);await env.DB.prepare("UPDATE contact_messages SET status=?,updated_at=? WHERE id=?").bind(b.status,new Date().toISOString(),mm[1]).run();return json({ok:true});}if(mm&&req.method==="DELETE"){if(!originAllowed(req))return json({ok:false},403);await env.DB.prepare("DELETE FROM contact_messages WHERE id=?").bind(mm[1]).run();return json({ok:true});}
if(p==="/candidates"&&req.method==="GET")return json({ok:true,candidates:await readCandidates(env)});
if(p==="/contributions"&&req.method==="GET"){
  const [rows,events,catalog,waiting]=await Promise.all([
    env.DB.prepare("SELECT id,title,year,details_json,status,result_message,result_json,created_at,updated_at FROM movie_contributions ORDER BY updated_at DESC LIMIT 200").all(),
    env.DB.prepare("SELECT contribution_id,event_type,status,message,created_at FROM movie_contribution_events ORDER BY created_at ASC").all(),
    readPublishedMovies(env),readImported(env,"/data/waiting.json")
  ]);
  const eventMap=new Map();
  for(const event of events.results||[]){if(!eventMap.has(event.contribution_id))eventMap.set(event.contribution_id,[]);eventMap.get(event.contribution_id).push(event);}
  const contributions=await Promise.all((rows.results||[]).map(async row=>{
    let details={};try{details=JSON.parse(row.details_json||"{}");}catch{}
    let result={};try{result=row.result_json?JSON.parse(row.result_json):{};}catch{}
    let status=result.status||row.status||"queued",message=result.message||row.result_message||"Waiting for automatic processing.";
    if(["ready_to_publish","scheduled","submitted_to_importer"].includes(status)){
      const match=movie=>String(movie.title||"").toLowerCase()===row.title.toLowerCase()&&(!row.year||String(movie.year||"")===String(row.year));
      const exactMatch=movie=>result.import_id?importedId(movie).then(id=>id===result.import_id):Promise.resolve(match(movie));
      const [isLive,isWaiting]=await Promise.all([
        Promise.all(catalog.map(exactMatch)).then(values=>values.some(Boolean)),
        Promise.all(waiting.map(exactMatch)).then(values=>values.some(Boolean))
      ]);
      if(isLive){
        status="published";
        message="Verified: the matching movie record is present in the live catalogue.";
        if(result.status!=="published"){
          const createdAt=new Date().toISOString();
          const event={step:"publication_verification",status:"published",message,created_at:createdAt};
          result={...result,status:"published",step:"publication_verification",message,timeline:[...(Array.isArray(result.timeline)?result.timeline:[]),event].slice(-50)};
          await env.DB.prepare("UPDATE movie_contributions SET status='published',result_message=?,result_json=? WHERE id=?").bind(message,JSON.stringify(result),row.id).run();
        }
      }else if(isWaiting){
        status="scheduled";
        message="The importer approved the matching record. It is in the scheduled release queue.";
        if(result.status!=="scheduled"){
          const createdAt=new Date().toISOString();
          const event={step:"import_queue",status:"scheduled",message,created_at:createdAt};
          result={...result,status:"scheduled",step:"import_queue",message,timeline:[...(Array.isArray(result.timeline)?result.timeline:[]),event].slice(-50)};
          await env.DB.prepare("UPDATE movie_contributions SET status='scheduled',result_message=?,result_json=? WHERE id=?").bind(message,JSON.stringify(result),row.id).run();
        }
      }
    }
    const timeline=[...(eventMap.get(row.id)||[]),...(Array.isArray(result.timeline)?result.timeline:[])];
    return {id:row.id,title:row.title,year:row.year,details,status,message,result,created_at:row.created_at,updated_at:row.updated_at,timeline};
  }));
  for(const item of contributions){
    const mapped=contributionStatus({status:item.status,step:item.result.step});
    await recordMovie(env,{id:"contribution-"+item.id,title:item.title,year:item.year,source:"manual",step:mapped.step,state:mapped.state,message:item.message,run_id:item.result.run_id,run_url:item.result.run_url});
  }
  return json({ok:true,contributions});
}
if(p==="/contributions"&&req.method==="POST")return saveContribution(req,env);
if(p==="/movie-log"&&req.method==="GET"){const r=await env.DB.prepare("SELECT e.id,e.movie_id,m.title AS movie_title,m.year AS movie_year,e.step_key,e.step_label,e.status,e.message,e.run_id,e.run_url,e.created_at FROM movie_processing_events e LEFT JOIN movie_processing m ON m.id=e.movie_id ORDER BY e.created_at DESC,e.rowid DESC LIMIT 100").all();return json({ok:true,events:r.results||[]});}
if(p==="/movie-processing"&&req.method==="GET"){
  try{
    await syncMovieProcessing(env);
    const rows=await env.DB.prepare("SELECT mp.id,mp.title,mp.year,mp.source_type,mp.current_step,mp.status,mp.created_at,mp.updated_at,af.rights_status,af.human_reviewed_at,af.status AS film_status,CASE WHEN af.id IS NOT NULL AND af.rights_status='cleared' AND af.rights_evidence_url LIKE 'https://%' AND af.source_url LIKE 'https://%' AND LOWER(TRIM(COALESCE(af.distribution_scope,'')))='bangladesh only' AND af.magnet_uri LIKE 'magnet:?%' THEN 1 ELSE 0 END AS publication_ready FROM movie_processing mp LEFT JOIN admin_films af ON mp.id='manual-'||af.id ORDER BY mp.updated_at DESC").all();
    return json({ok:true,movies:rows.results||[]});
  }catch(e){console.error("Movie processing sync failed",e);return json({ok:false,error:"Movie processing history is temporarily unavailable."},500);}
}
const reviewMatch=p.match(/^\/movie-processing\/(manual-[0-9a-f-]{36})\/review$/i);
if(reviewMatch&&req.method==="POST"){
  if(!originAllowed(req))return json({ok:false,error:"Origin rejected"},403);
  const filmId=reviewMatch[1].slice("manual-".length);
  const f=await env.DB.prepare("SELECT * FROM admin_films WHERE id=?").bind(filmId).first();
  if(!f)return json({ok:false,error:"This manual film record was not found."},404);
  if(f.status==="removed")return json({ok:false,error:"Restore this removed film to review before publishing."},400);
  const missing=[];
  if(f.rights_status!=="cleared")missing.push("Rights status must be Cleared");
  if(!https(f.rights_evidence_url))missing.push("HTTPS rights-evidence URL");
  if(!https(f.source_url))missing.push("HTTPS source page URL");
  if(String(f.distribution_scope||"").trim().toLowerCase()!=="bangladesh only")missing.push("distribution scope must be Bangladesh only");
  if(!String(f.magnet_uri||"").startsWith("magnet:?"))missing.push("valid magnet URI");
  if(missing.length)return json({ok:false,error:"Publication checks are incomplete: "+missing.join("; ")+". Update the candidate details and try again.",requirements:missing},400);
  if(f.status==="published")return json({ok:true,status:"published",message:"This movie is already published."});
  const now=new Date().toISOString();
  await env.DB.prepare("UPDATE admin_films SET status='published',human_reviewed_at=?,updated_at=? WHERE id=?").bind(now,now,filmId).run();
  await env.DB.prepare("INSERT INTO film_history(id,movie_id,movie_title,source,action,previous_status,new_status,note,created_at) VALUES(?,?,?,'manual','human_reviewed_and_published',?,?,?,?)").bind(crypto.randomUUID(),filmId,f.title,f.status,"published","Administrator reviewed the complete timeline and confirmed the publication checks.",now).run();
  const current=await settings(env);
  let movieTags=[];try{const parsed=JSON.parse(f.tags_json||"[]");if(Array.isArray(parsed))movieTags=parsed.map(x=>String(x).trim()).filter(Boolean);}catch{}
  const categories=[...new Set([...(current.categories||[]),String(f.category||"").trim()].filter(Boolean))].slice(0,100);
  const tags=[...new Set([...(current.tags||[]),...movieTags])].slice(0,250);
  const next={...current,categories,tags};
  await env.DB.prepare("INSERT INTO admin_settings(setting_key,value_json,updated_at) VALUES('main',?,?) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at").bind(JSON.stringify(next),now).run();
  await recordMovie(env,{id:"manual-"+filmId,title:f.title,year:f.year,source:"manual",step:"human_approval",state:"success",message:"Administrator marked the complete movie timeline reviewed. Automated publication checks passed."});
  await recordMovie(env,{id:"manual-"+filmId,title:f.title,year:f.year,source:"manual",step:"publication_verification",state:"published",message:"Published to the public catalogue after human review."});
  return json({ok:true,status:"published",humanReviewedAt:now});
}
const pm=p.match(/^\/movie-processing\/([a-zA-Z0-9_-]{1,100})$/);
if(pm&&req.method==="GET"){
  const movie=await env.DB.prepare("SELECT id,title,year,source_type,current_step,status,created_at,updated_at FROM movie_processing WHERE id=?").bind(pm[1]).first();
  if(!movie)return json({ok:false,error:"Movie record not found."},404);
  const events=await env.DB.prepare("SELECT step_key,step_label,status,message,run_id,run_url,created_at FROM movie_processing_events WHERE movie_id=? ORDER BY created_at ASC").bind(pm[1]).all();
  return json({ok:true,movie,events:events.results||[]});
}
if(p==="/pipeline-history"&&req.method==="GET"){try{return json({ok:true,history:await readPipelineHistory()});}catch(e){console.error("GitHub workflow history lookup failed",e);return json({ok:false,error:"Publishing history is temporarily unavailable."},502);}}
if(p==="/waiting"&&req.method==="GET"){const [waiting,catalog,mods]=await Promise.all([readImported(env,"/data/waiting.json"),readImported(env,"/data/catalog.json"),env.DB.prepare("SELECT movie_id,status,note,updated_at FROM waiting_moderation").all()]);const map=new Map((mods.results||[]).map(x=>[x.movie_id,x])),seen=new Set(),rows=[];for(const m of [...waiting,...catalog]){const id=await importedId(m);if(seen.has(id))continue;seen.add(id);const mod=map.get(id);rows.push({...m,id,catalogue_status:catalog.some(x=>x.title===m.title&&x.year===m.year),moderation_status:mod?.status||(catalog.includes(m)?"published":"waiting"),moderation_note:mod?.note||""});}return json({ok:true,movies:rows});}
const wm=p.match(/^\/waiting\/([a-z0-9-]{8,80})$/i);if(wm&&req.method==="PATCH"){if(!originAllowed(req))return json({ok:false},403);let b;try{b=await bodyJson(req,1500);}catch{return json({ok:false},400);}if(!["waiting","hidden","unpublished","removed"].includes(b.status))return json({ok:false,error:"Invalid moderation status"},400);const previous=await env.DB.prepare("SELECT status FROM waiting_moderation WHERE movie_id=?").bind(wm[1]).first();if(b.status==="waiting"){await env.DB.prepare("DELETE FROM waiting_moderation WHERE movie_id=?").bind(wm[1]).run();}else{await env.DB.prepare("INSERT INTO waiting_moderation(movie_id,status,note,updated_at) VALUES(?,?,?,?) ON CONFLICT(movie_id) DO UPDATE SET status=excluded.status,note=excluded.note,updated_at=excluded.updated_at").bind(wm[1],b.status,String(b.note||"").slice(0,500),new Date().toISOString()).run();}await env.DB.prepare("INSERT INTO film_history(id,movie_id,movie_title,source,action,previous_status,new_status,note,created_at) VALUES(?,?,?,'imported','moderation',?,?,?,?)").bind(crypto.randomUUID(),wm[1],String(b.title||wm[1]).slice(0,200),previous?.status||"visible",b.status,String(b.note||"").slice(0,500),new Date().toISOString()).run();return json({ok:true,status:b.status});}
if(p==="/catalog"&&req.method==="GET"){const [catalog,waiting,manual]=await Promise.all([readImported(env,"/data/catalog.json"),readImported(env,"/data/waiting.json"),env.DB.prepare("SELECT id,title,year,language,category,tags_json,poster_url,source_url,magnet_uri,subtitle_url,rights_status AS license,release_date,status FROM admin_films").all()]);const mods=await env.DB.prepare("SELECT movie_id,status FROM waiting_moderation").all(),map=new Map((mods.results||[]).map(x=>[x.movie_id,x.status])),rows=[];for(const m of catalog){const id=await importedId(m);rows.push({...m,id,origin:"imported",status:map.get(id)||"published"});}for(const m of waiting){const id=await importedId(m);if(!rows.some(x=>x.id===id))rows.push({...m,id,origin:"imported",status:map.get(id)||"waiting"});}for(const f of manual.results||[])rows.push({...f,tags:JSON.parse(f.tags_json||"[]"),origin:"manual"});return json({ok:true,movies:rows});}
if(p==="/films"&&req.method==="GET"){const r=await env.DB.prepare("SELECT * FROM admin_films ORDER BY created_at DESC").all();return json({ok:true,films:(r.results||[]).map(f=>({...f,tags:JSON.parse(f.tags_json||"[]")}))});}
if(p==="/films"&&req.method==="POST"){if(!originAllowed(req))return json({ok:false},403);let b;try{b=await bodyJson(req,15000);}catch{return json({ok:false,error:"Invalid details"},400);}const title=String(b.title||"").trim(),magnet=String(b.magnet_uri||"").trim();if(!title||title.length>200||(!magnet.startsWith("magnet:?")&&!https(magnet)))return json({ok:false,error:"Enter a title and valid magnet or HTTPS torrent URL."},400);const id=crypto.randomUUID();await env.DB.prepare("INSERT INTO admin_films(id,title,year,language,category,tags_json,poster_url,source_url,magnet_uri,subtitle_url,rights_status,rights_evidence_url,distribution_scope,file_name,file_sha256,release_date,status,notes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,title,String(b.year||"").slice(0,4),String(b.language||"").slice(0,40),String(b.category||"Classic").slice(0,60),JSON.stringify(Array.isArray(b.tags)?b.tags.slice(0,20):[]),String(b.poster_url||""),String(b.source_url||""),magnet,String(b.subtitle_url||""),String(b.rights_status||"review"),String(b.rights_evidence_url||""),String(b.distribution_scope||""),String(b.file_name||""),String(b.file_sha256||""),String(b.release_date||""),b.status==="waiting"?"waiting":"review",String(b.notes||"").slice(0,4000)).run();await env.DB.prepare("INSERT INTO film_history(id,movie_id,movie_title,source,action,previous_status,new_status,note,created_at) VALUES(?,?,?,'manual','created',NULL,?,?,?)").bind(crypto.randomUUID(),id,title,"review",String(b.notes||"").slice(0,500),new Date().toISOString()).run();return json({ok:true,id});}
const fm=p.match(/^\/films\/([0-9a-f-]{36})$/i);if(fm&&req.method==="DELETE"){if(!originAllowed(req))return json({ok:false},403);const f=await env.DB.prepare("SELECT title,status FROM admin_films WHERE id=?").bind(fm[1]).first();if(f)await env.DB.prepare("INSERT INTO film_history(id,movie_id,movie_title,source,action,previous_status,new_status,note,created_at) VALUES(?,?,?,'manual','deleted',?,NULL,'Permanently deleted by administrator',?)").bind(crypto.randomUUID(),fm[1],f.title,f.status,new Date().toISOString()).run();await env.DB.prepare("DELETE FROM admin_films WHERE id=?").bind(fm[1]).run();return json({ok:true});}if(fm&&req.method==="PATCH"){if(!originAllowed(req))return json({ok:false},403);let b;try{b=await bodyJson(req,8000);}catch{return json({ok:false},400);}const f=await env.DB.prepare("SELECT * FROM admin_films WHERE id=?").bind(fm[1]).first();if(!f)return json({ok:false,error:"Film not found"},404);const status=String(b.status||f.status),rights=String(b.rights_status||f.rights_status);if(status==="published"&&f.status!=="published"&&!f.human_reviewed_at)return json({ok:false,error:"Publishing requires the Reviewed & publish action beside View complete timeline in Movie Processing History."},400);if(status==="published"&&(rights!=="cleared"||!https(b.rights_evidence_url||f.rights_evidence_url)||String(b.distribution_scope||f.distribution_scope||"").trim().toLowerCase()!=="bangladesh only"||!https(b.source_url||f.source_url)||!String(b.magnet_uri||f.magnet_uri||"").startsWith("magnet:?")))return json({ok:false,error:"Publishing blocked: clear rights, Bangladesh-only distribution evidence, source URL and a valid magnet link are required."},400);if(!["review","waiting","published","hidden","unpublished","removed"].includes(status))return json({ok:false,error:"Invalid status"},400);await env.DB.prepare("UPDATE admin_films SET language=?,category=?,tags_json=?,rights_status=?,rights_evidence_url=?,distribution_scope=?,file_name=?,file_sha256=?,release_date=?,status=?,human_reviewed_at=CASE WHEN ?='published' THEN human_reviewed_at ELSE NULL END,updated_at=? WHERE id=?").bind(String(b.language??f.language??"").slice(0,40),String(b.category||f.category).slice(0,60),JSON.stringify(Array.isArray(b.tags)?b.tags:JSON.parse(f.tags_json||"[]")),rights,String(b.rights_evidence_url||f.rights_evidence_url),String(b.distribution_scope||f.distribution_scope),String(b.file_name||f.file_name),String(b.file_sha256||f.file_sha256),String(b.release_date||f.release_date),status,status,new Date().toISOString(),fm[1]).run();if(status!==f.status)await env.DB.prepare("INSERT INTO film_history(id,movie_id,movie_title,source,action,previous_status,new_status,note,created_at) VALUES(?,?,?,'manual','status_changed',?,?,?,?)").bind(crypto.randomUUID(),fm[1],f.title,f.status,status,String(b.notes||"").slice(0,500),new Date().toISOString()).run();return json({ok:true,status});}
if(p==="/settings"&&req.method==="GET")return json({ok:true,settings:await settings(env)});if(p==="/settings"&&req.method==="PUT"){if(!originAllowed(req))return json({ok:false},403);let b;try{b=await bodyJson(req,6000);}catch{return json({ok:false},400);}const s=await settings(env),n={...s};if(Array.isArray(b.categories))n.categories=[...new Set(b.categories.map(String).map(x=>x.trim()).filter(Boolean))].slice(0,30);if(Array.isArray(b.tags))n.tags=[...new Set(b.tags.map(String).map(x=>x.trim()).filter(Boolean))].slice(0,50);if(Number.isInteger(b.dailyLimit))n.dailyLimit=Math.max(1,Math.min(10,b.dailyLimit));if(Number.isInteger(b.dailySearchLimit))n.dailySearchLimit=Math.max(1,Math.min(10,b.dailySearchLimit));if(Number.isInteger(b.dailyQueryLimit))n.dailyQueryLimit=Math.max(1,Math.min(10,b.dailyQueryLimit));if(typeof b.automationEnabled==="boolean")n.automationEnabled=b.automationEnabled;if(Array.isArray(b.featuredFilmIds))n.featuredFilmIds=b.featuredFilmIds.map(String).slice(0,20);await env.DB.prepare("INSERT INTO admin_settings(setting_key,value_json,updated_at) VALUES('main',?,?) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at").bind(JSON.stringify(n),new Date().toISOString()).run();return json({ok:true,settings:n});}
if(p==="/history"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,movie_id,movie_title,source,action,previous_status,new_status,note,created_at FROM film_history ORDER BY created_at DESC LIMIT 200").all();return json({ok:true,history:r.results||[]});}
if(p==="/security"&&req.method==="GET"){const [e,l]=await Promise.all([env.DB.prepare("SELECT event_type,attempted_identity,ip_address,country,city,user_agent,details,created_at FROM security_events ORDER BY created_at DESC LIMIT 50").all(),lockState(env)]);return json({ok:true,events:e.results||[],lock:l});}
if(p==="/overview"&&req.method==="GET"){const [f,m,waiting]=await Promise.all([env.DB.prepare("SELECT status,COUNT(*) AS total FROM admin_films GROUP BY status").all(),env.DB.prepare("SELECT COUNT(*) AS total FROM contact_messages WHERE status='new'").first(),env.DB.prepare("SELECT COUNT(*) AS total FROM waiting_moderation WHERE status IN ('hidden','unpublished','removed')").first()]);let pipeline={status:"idle",step:"No recent workflow",message:"GitHub Actions workflow information is not currently available."};try{const gh=await fetch("https://api.github.com/repos/tariquzzaman3/cinema/actions/workflows/467244487/runs?per_page=1",{headers:{accept:"application/vnd.github+json","user-agent":"Cinema-Watcher-Archive-07"},cf:{cacheTtl:60}});if(gh.ok){const runs=(await gh.json()).workflow_runs||[];if(runs[0]){const run=runs[0],jr=await fetch("https://api.github.com/repos/tariquzzaman3/cinema/actions/runs/"+run.id+"/jobs?per_page=10",{headers:{accept:"application/vnd.github+json","user-agent":"Cinema-Watcher-Archive-07"},cf:{cacheTtl:60}});let steps=[];if(jr.ok){const jobs=(await jr.json()).jobs||[];for(const job of jobs)for(const step of job.steps||[])steps.push({name:step.name,status:step.status,conclusion:step.conclusion});}const active=steps.find(x=>x.status==="in_progress"),last=[...steps].reverse().find(x=>x.status==="completed");pipeline={status:run.status==="completed"?(run.conclusion||"completed"):run.status,step:active?.name||(last?.name||run.name),message:active?"Currently running: "+active.name:(run.conclusion==="success"?"All workflow steps completed successfully.":run.status==="completed"?"Workflow finished: "+run.conclusion:"Workflow is "+run.status+"."),run_id:String(run.id),run_url:run.html_url,updated_at:run.updated_at,steps};}}}catch(e){console.error("GitHub pipeline lookup failed",e);}const discovery=await readDiscoveryStatus();return json({ok:true,counts:Object.fromEntries((f.results||[]).map(x=>[x.status,x.total])),newMessages:m?.total||0,moderatedWaiting:waiting?.total||0,pipeline,discovery});}return json({ok:false,error:"Not found"},404);}
export default {async fetch(req,env){const url=new URL(req.url);try{if(url.pathname==="/api/public-settings"&&req.method==="GET")return publicSettingsResponse(env);if(url.pathname==="/api/contribution-intake"&&req.method==="GET")return contributionIntake(req,env);if(url.pathname==="/api/contribution-results"&&req.method==="POST")return writeContributionResults(req,env);if(url.pathname==="/api/catalog-sync"&&req.method==="POST")return writeCatalogueSync(req,env);if(territoryBlocked(req,url))return territoryBlockedResponse();if(url.pathname==="/")return env.ASSETS.fetch(new Request(new URL("/index.html",url),req));if(url.pathname==="/data/movie-processing.json"||url.pathname==="/data/discovery-candidates.json"||url.pathname==="/data/contribution-results.json"||url.pathname==="/data/catalog.json"||url.pathname==="/data/waiting.json")return notFound();if(url.pathname==="/contact"||url.pathname==="/contact/")return env.ASSETS.fetch(new Request(new URL("/contact.html",url),req));if(url.pathname===ADMIN_PAGE||url.pathname===ADMIN_PAGE+"/"||url.pathname===ADMIN_ASSET){if((await lockState(env)).locked)return notFound();return env.ASSETS.fetch(new Request(new URL(ADMIN_ASSET,url),req));}if(url.pathname===API||url.pathname.startsWith(API+"/")){if((await lockState(env)).locked)return notFound();return adminApi(req,env,url);}if(url.pathname==="/api/movie-processing-event"&&req.method==="POST")return processingEvent(req,env);if(url.pathname==="/api/pipeline-status"&&req.method==="POST")return pipelineUpdate(req,env);if(url.pathname==="/api/contact"&&req.method==="POST")return contact(req,env);if(url.pathname==="/api/territory"&&req.method==="GET")return json({ok:true,allowed:true,country:BANGLADESH_COUNTRY});if(url.pathname==="/api/catalog"&&req.method==="GET"){
  const [base,mods,manual]=await Promise.all([
    readPublishedMovies(env),
    env.DB.prepare("SELECT movie_id,status FROM waiting_moderation WHERE status!='waiting'").all(),
    env.DB.prepare("SELECT id,title,year,language,category,tags_json,poster_url,magnet_uri,subtitle_url,rights_status,release_date,distribution_scope FROM admin_films").all()
  ]);
  const blocked=new Set((mods.results||[]).map(x=>x.movie_id)),visible=[];
  for(const movie of base){const id=await importedId(movie);if(!blocked.has(id))visible.push({...movie,id});}
  const extra=(manual.results||[]).filter(f=>String(f.distribution_scope||"").trim().toLowerCase()==="bangladesh only"&&f.status==="published").map(f=>({id:f.id,title:f.title,year:f.year,language:f.language||"",category:f.category,tags:JSON.parse(f.tags_json||"[]"),poster_url:f.poster_url,magnet_uri:f.magnet_uri,subtitle_url:f.subtitle_url,license:f.rights_status,release_date:f.release_date}));
  return json({movies:[...visible,...extra]});
}if(url.pathname.startsWith("/api/"))return json({ok:false,error:"API endpoint not found"},404);return env.ASSETS.fetch(req);}catch(e){console.error("Cinema Watcher request failed:",e);return json({ok:false,error:"A server error occurred."},500);}}};
