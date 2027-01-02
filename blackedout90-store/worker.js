const JSON_HEADERS={'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'};
const reply=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:JSON_HEADERS});
const articleId=x=>Number.isInteger(x)&&x>=1&&x<=10;
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const hash=async s=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
async function passwordHash(password,salt){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:100000,hash:'SHA-256'},key,256))}
const sessionToken=req=>(req.headers.get('cookie')||'').match(/(?:^|;\s*)ninety_session=([0-9a-f]{64})(?:;|$)/)?.[1];
async function identity(req,db){const t=sessionToken(req);if(!t)return null;const r=await db.prepare('SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>?').bind(await hash(t),Date.now()).first();return r?.user_id||null}
const cookie=(t,max)=>'ninety_session='+t+'; Path=/; Max-Age='+max+'; Secure; HttpOnly; SameSite=Lax';
async function session(db,id,handle){const t=random();await db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await hash(t),id,Date.now()+2592000000).run();return new Response(JSON.stringify({signedIn:true,profile:handle}),{headers:{...JSON_HEADERS,'set-cookie':cookie(t,2592000)}})}
let schemaReady;
function initialize(db){if(!schemaReady)schemaReady=db.batch([
 'CREATE TABLE IF NOT EXISTS profiles (user_id TEXT PRIMARY KEY, handle TEXT NOT NULL COLLATE NOCASE UNIQUE, created_at TEXT NOT NULL)',
 'CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, article INTEGER NOT NULL CHECK(article BETWEEN 1 AND 10), user_id TEXT NOT NULL REFERENCES profiles(user_id), parent_id TEXT REFERENCES comments(id), body TEXT NOT NULL, created_at TEXT NOT NULL)',
 'CREATE INDEX IF NOT EXISTS comments_article ON comments(article,created_at)',
 'CREATE TABLE IF NOT EXISTS views (article INTEGER PRIMARY KEY CHECK(article BETWEEN 1 AND 10), count INTEGER NOT NULL DEFAULT 0)',
 'CREATE TABLE IF NOT EXISTS credentials (user_id TEXT PRIMARY KEY REFERENCES profiles(user_id), salt TEXT NOT NULL, password_hash TEXT NOT NULL)',
 'CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES profiles(user_id), expires_at INTEGER NOT NULL)',
 'CREATE TABLE IF NOT EXISTS auth_limits (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL)',
 'INSERT OR IGNORE INTO views(article,count) VALUES(1,2),(6,1),(9,1),(10,1)'
 ].map(q=>db.prepare(q))).catch(e=>{schemaReady=null;throw e});return schemaReady}
async function auth(req,db,path){if(path==='/api/logout'){const t=sessionToken(req);if(t)await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await hash(t)).run();return new Response(JSON.stringify({ok:true}),{headers:{...JSON_HEADERS,'set-cookie':cookie('',0)}})}
 const d=await req.json(),handle=String(d.handle||'').trim(),password=String(d.password||'');
 if(!/^[A-Za-z0-9_.-]{3,24}$/.test(handle)||password.length<12||password.length>128)return reply({error:'Use a valid username and a password of 12–128 characters.'},400);
 const bucket=await hash((req.headers.get('cf-connecting-ip')||'unknown')+'|'+Math.floor(Date.now()/600000));
 let rate=await db.prepare('INSERT INTO auth_limits(bucket,count) VALUES(?,1) ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count').bind(bucket).first();if(rate.count>15)return reply({error:'Please try again in 10 minutes.'},429);
 if(path==='/api/register'){const id=crypto.randomUUID(),salt=random(),ph=await passwordHash(password,salt);try{await db.batch([db.prepare('INSERT INTO profiles(user_id,handle,created_at) VALUES(?,?,?)').bind(id,handle,new Date().toISOString()),db.prepare('INSERT INTO credentials(user_id,salt,password_hash) VALUES(?,?,?)').bind(id,salt,ph)])}catch{return reply({error:'This username is unavailable.'},409)}return session(db,id,handle)}
 const row=await db.prepare('SELECT p.user_id,p.handle,c.salt,c.password_hash FROM profiles p JOIN credentials c ON c.user_id=p.user_id WHERE p.handle=? COLLATE NOCASE').bind(handle).first();
 const ph=await passwordHash(password,row?.salt||'0'.repeat(64));if(!row||ph!==row.password_hash)return reply({error:'Incorrect username or password.'},401);return session(db,row.user_id,row.handle)}

const profile=(db,id)=>db.prepare('SELECT handle FROM profiles WHERE user_id=?').bind(id).first();
async function api(req,env,u){
 const db=env.DB,path=u.pathname;
 if(!db)return reply({error:'Database not connected'},503); await initialize(db); const id=await identity(req,db);
 if(req.method==='POST'){
  if(req.headers.get('origin')!==u.origin)return reply({error:'Invalid origin'},403);
  if(!req.headers.get('content-type')?.startsWith('application/json'))return reply({error:'Expected JSON'},415);
  if(Number(req.headers.get('content-length')||0)>12000)return reply({error:'Request too large'},413);
 }
 if(['/api/login','/api/register','/api/logout'].includes(path)&&req.method==='POST')return auth(req,db,path);
 if(path==='/api/me'&&req.method==='GET'){let p=id?await profile(db,id):null;return reply({signedIn:!!id,profile:p?.handle||null})}
 if(path==='/api/profile'&&req.method==='POST'){
  if(!id)return reply({error:'Please sign in first.'},401);
  let data=await req.json(),handle=String(data.handle||'').trim();
  if(!/^[A-Za-z0-9_.-]{3,24}$/.test(handle))return reply({error:'Use 3–24 letters, digits, dots, hyphens or underscores.'},400);
  let old=await profile(db,id);if(old)return reply({signedIn:true,profile:old.handle});
  try{await db.prepare('INSERT INTO profiles(user_id,handle,created_at) VALUES(?,?,?)').bind(id,handle,new Date().toISOString()).run()}catch{return reply({error:'This username is unavailable.'},409)}
  return reply({signedIn:true,profile:handle});
 }
 if(path==='/api/stats'&&req.method==='GET'){
  let vs=await db.prepare('SELECT article,count FROM views').all(),cs=await db.prepare('SELECT article,COUNT(*) AS count FROM comments GROUP BY article').all(),out={};
  for(let i=1;i<=10;i++)out[i]={views:0,comments:0};
  for(let v of vs.results)out[v.article].views=v.count;
  for(let c of cs.results)out[c.article].comments=c.count;return reply(out);
 }
 if(path==='/api/view'&&req.method==='POST'){
  let d=await req.json();if(!articleId(d.article))return reply({error:'Invalid article'},400);
  let token='tlv'+d.article;if((req.headers.get('cookie')||'').split(';').some(c=>c.trim().startsWith(token+'=')))return reply({ok:true});
  await db.prepare('INSERT INTO views(article,count) VALUES(?,1) ON CONFLICT(article) DO UPDATE SET count=count+1').bind(d.article).run();
  return new Response(JSON.stringify({ok:true}),{headers:{...JSON_HEADERS,'set-cookie':token+'=1; Path=/; Max-Age=1800; HttpOnly; Secure; SameSite=Lax'}});
 }
 if(path==='/api/comments'&&req.method==='GET'){
  let a=Number(u.searchParams.get('article'));if(!articleId(a))return reply({error:'Invalid article'},400);
  let d=await db.prepare('SELECT c.id,c.parent_id,c.body,c.created_at,p.handle,pp.handle AS parentHandle FROM comments c JOIN profiles p ON c.user_id=p.user_id LEFT JOIN comments pc ON c.parent_id=pc.id LEFT JOIN profiles pp ON pc.user_id=pp.user_id WHERE c.article=? ORDER BY c.created_at ASC LIMIT 300').bind(a).all();return reply(d.results);
 }
 if(path==='/api/comments'&&req.method==='POST'){
  if(!id)return reply({error:'Please sign in first.'},401);
  let p=await profile(db,id);if(!p)return reply({error:'Create your forum profile first.'},403);
  let d=await req.json(),body=String(d.body||'').trim(),parent=d.parent||null;
  if(/https?:\/\/|www\./i.test(body))return reply({error:'External links are not allowed in comments.'},400);
  if(!articleId(d.article)||body.length<2||body.length>1500)return reply({error:'Write a comment between 2 and 1500 characters.'},400);
  if(parent){let p=await db.prepare('SELECT article FROM comments WHERE id=?').bind(parent).first();if(!p||p.article!==d.article)return reply({error:'Invalid reply target.'},400)}
  let recent=await db.prepare('SELECT COUNT(*) AS n FROM comments WHERE user_id=? AND created_at>?').bind(id,new Date(Date.now()-60000).toISOString()).first();
  if(recent.n>=4)return reply({error:'Please wait before posting another comment.'},429);
  await db.prepare('INSERT INTO comments(id,article,user_id,parent_id,body,created_at) VALUES(?,?,?,?,?,?)').bind(crypto.randomUUID(),d.article,id,parent,body,new Date().toISOString()).run();
  return reply({ok:true},201)
 }
 return reply({error:'Not found'},404);
}
const __boOriginalWorker = {async fetch(req,env){
 const u=new URL(req.url);
 if(u.hostname==='www.blackedout90.store'||(u.hostname==='blackedout90.store'&&u.protocol!=='https:'))return Response.redirect('https://blackedout90.store'+u.pathname+u.search,308);
 try{
  if(u.pathname.startsWith('/api/'))return await api(req,env,u);
  let path=u.pathname;
  if(path.endsWith('/'))path+='index.html';
  if(/^\/article\/[a-z0-9-]+$/.test(path)||/^\/lang\/[a-z-]+(?:\/article\/[a-z0-9-]+)?$/.test(path))return Response.redirect(u.origin+path+'/',308);
  let asset=ASSETS[path];if(!asset)return new Response('Not found',{status:404});
  let body=asset.body;if(path.endsWith('.html')&&u.hostname==='blackedout90.store'){const g='G-4NDVQF5SZE';body=body.replace('</head>','<script async src="https://www.googletagmanager.com/gtag/js?id='+g+'"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag("js",new Date());gtag("config","'+g+'");</script></head>')}return new Response(body,{headers:{'content-type':asset.type,'cache-control':path.endsWith('.html')?'no-cache':'public,max-age=300','x-content-type-options':'nosniff','x-frame-options':'SAMEORIGIN',...(u.hostname==='blackedout90.store'?{}:{'x-robots-tag':'noindex'})}});
 }catch(e){console.error('Request failed',String(e));return reply({error:'The service is temporarily unavailable.'},500)}
}};


// UTM attribution for main-site product links only.
export default {...__boOriginalWorker, async fetch(req,env,ctx){
 const response=await __boOriginalWorker.fetch(req,env,ctx);
 if(req.method!=='GET'||!response.body||!(response.headers.get('content-type')||'').toLowerCase().includes('text/html'))return response;
 return new HTMLRewriter().on('a[href]',{element(el){try{const target=new URL(el.getAttribute('href'));if(target.protocol==='https:'&&target.hostname==='blackedout.io'&&target.pathname.startsWith('/product/')){target.searchParams.set('utm_source','blackedout90.store');target.searchParams.set('utm_medium','referral');target.searchParams.set('utm_campaign','blackedout_review_network');el.setAttribute('href',target.href);}}catch{}}}).transform(response);
}};
