// Smoke test so stubmi (bez siete a bez npm závislostí): node tools/smoke-test.js

process.env.ENCRYPTION_KEY='testkey'; process.env.QUIET_LOGS='1';
const Module=require('module'); const path=require('path');
const ROOT=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const H1='a'.repeat(40), H2='b'.repeat(40), H3='c'.repeat(40);
const H4='f'.repeat(40), H5='1'.repeat(40), H6='2'.repeat(40), H7='3'.repeat(40), H8='4'.repeat(40), H9='9'.repeat(40);
const CSFD_LUCKY='https://www.csfd.cz/film/999';
const calls=[];
const route=(url,method,opts)=>{
  calls.push(method+' '+url);
  if(/v3-cinemeta.*\/meta\/movie\/tt7777777/.test(url)) return {data:{meta:{name:'Rychle a zbesile 2',year:'2003'}}};
  if(/v3-cinemeta.*\/meta\/movie\/tt7777781/.test(url)) return {data:{meta:{name:'Kmotr II',year:'1974'}}};
  if(/v3-cinemeta.*\/meta\/movie\/tt7777782/.test(url)) return {data:{meta:{name:'Saw II',year:'2005'}}};
  if(/v3-cinemeta.*\/meta\/movie\/tt7777783/.test(url)) return {data:{meta:{name:'Star Wars: Episode I - The Phantom Menace',year:'1999'}}};
  if(/v3-cinemeta.*\/meta\/movie\/tt7777784/.test(url)) return {data:{meta:{name:'The Matrix Reloaded',year:'2003'}}};
  if(/v3-cinemeta.*\/meta\/series\/tt0310443/.test(url)) return {data:{meta:{name:'Dinotopia',year:'2002-2003',videos:[1,2,3].map(n=>({season:0,episode:n,name:'Miniseries Episode '+n}))}}};
  // Rovnaký názov, ale obyčajné špeciály.
  if(/v3-cinemeta.*\/meta\/series\/tt0310444/.test(url)) return {data:{meta:{name:'Dinotopia',year:'2002-2003',videos:[{season:0,episode:1,name:'Behind the Scenes'}]}}};
  // Wikidata pozná len Matrix Reloaded: 2. diel série QS, prvý diel Q1 má ČSFD 9499.
  if(/v3-cinemeta.*\/meta\/movie\/tt7777785/.test(url)) return {data:{meta:{name:'300: Rise of an Empire',year:'2014'}}};
  if(/wikidata/.test(url)&&(opts.params.srsearch||'').includes('tt7777785')) return {data:{query:{search:[{title:'Q3'}]}}};
  if(/wikidata/.test(url)&&opts.params.property==='P179'&&opts.params.entity==='Q3') return {data:{claims:{P179:[{mainsnak:{datavalue:{value:{id:'QT'}}},qualifiers:{P1545:[{datavalue:{value:'2'}}]}}]}}};
  if(/wikidata/.test(url)&&(opts.params.srsearch||'').includes('tt7777784')) return {data:{query:{search:[{title:'Q2'}]}}};
  if(/wikidata/.test(url)&&opts.params.property==='P179') return {data:{claims:{P179:[{mainsnak:{datavalue:{value:{id:'QS'}}},qualifiers:{P1545:[{datavalue:{value:'2'}}]}}]}}};
  if(/wikidata/.test(url)&&opts.params.property) return {data:{claims:{}}};
  if(/wikidata/.test(url)&&opts.params.ids) return {data:{entities:{
    Q3:{labels:{}}, QT:{labels:{en:{value:'300'}},claims:{P527:[{mainsnak:{datavalue:{value:{id:'QU'}}}}]}},
    QU:{labels:{en:{value:'300'}},claims:{P2529:[{mainsnak:{datavalue:{value:'777'}}}]}},
    Q2:{labels:{}}, QS:{labels:{en:{value:'The Matrix'}},claims:{P527:[{mainsnak:{datavalue:{value:{id:'Q1'}}}}]}},
    Q1:{labels:{en:{value:'The Matrix'}},claims:{P2529:[{mainsnak:{datavalue:{value:'9499'}}}]}}}}};
  if(/v3-cinemeta.*\/meta\/movie\//.test(url)) return {data:{meta:{name:'Test Movie',year:'2010'}}};
  if(/v3-cinemeta.*\/meta\/series\/tt0000009/.test(url)) return {data:{meta:{name:'Lucky',year:'2026-'}}};
  if(/v3-cinemeta.*\/meta\/series\/tt0168366/.test(url)) return {data:{meta:{name:'Pokémon',year:'1997-2023'}}};
  if(/v3-cinemeta.*\/meta\/series\//.test(url)) return {data:{meta:{name:'Test Show',year:'2015-2018'}}};
  if(/checkcached/.test(url)) return {data:{success:true,data:[{hash:H1}]}};
  if(/torbox.*mylist/.test(url)) return {data:{success:true,data:[{hash:H1,id:77,cached:true,files:[{id:5,name:'Test.Movie.2010.1080p.mkv',short_name:'Test.Movie.2010.1080p.mkv',size:4e9}]}]}};
  if(/requestdl/.test(url)) return {data:{data:'https://cdn.example/video.mkv'}};
  if(/createtorrent/.test(url)) return {data:{success:true,data:{torrent_id:99}}};
  if(/real-debrid.*\/torrents\?page/.test(url)) return {data:[]};
  if(/addMagnet/.test(url)) return {data:{id:'RD1'}};
  if(/torrents\/info/.test(url)) return {data:{status:'downloaded',progress:100,files:[{id:1,path:'/Test.Movie.2010.1080p.mkv',selected:1}],links:['l1']}};
  if(/selectFiles/.test(url)) return {status:204,data:''};
  if(/unrestrict/.test(url)) return {data:{download:'https://rd.example/dl'}};
  if(/thetvdb.*login/.test(url)) return {data:{data:{token:'T'}}};
  if(/thetvdb.*translations/.test(url)) return {data:{data:{name:'Test Show'}}};
  throw new Error('stub no route '+method+' '+url);
};
const axios=async()=>({});
axios.get=async(u,o)=>route(u,'GET',o); axios.post=async(u,d,o)=>route(u,'POST',o); axios.delete=async()=>({});
axios.create=()=>({get:async(u,o)=>route(u,'GET',o)});
const routes=[];
function express(){const app=function(){};for(const m of ['get','post','use','set','listen'])app[m]=(...a)=>{routes.push({m,a})};return app;}
express.json=()=>()=>{};
class FD{constructor(){this.f={}}append(k,v){this.f[k]=v}getHeaders(){return{}}}
const stubs={express,cors:()=>()=>{},dotenv:{config(){}},axios,'form-data':FD,cheerio:{load(){}},bncode:{},entities:{decode:s=>s},'@upstash/redis':{Redis:class{}},'playwright-core':{},'@sparticuz/chromium':{}};
const orig=Module._load;
Module._load=function(r,...a){ if(stubs[r]!==undefined) return stubs[r]; return orig.call(this,r,...a); };
const fake=(rel,exp)=>{const p=require.resolve(path.join(ROOT,rel));require.cache[p]={id:p,filename:p,loaded:true,exports:exp,children:[],paths:[]};};
const mk=(name,id,cat='Filmy',z=[])=>({name,id,size:'4 GB',seeds:10,category:cat,zanre:z,downloadUrl:'x'+id});
const HX=n=>String(n).repeat(20);
const BALIKY={
  'Kmotr':[[HX(51),'Filmy Kmotr 1.-3 filmů / The Godfather 1.-3 movie (1972-1990)(CZ)']],
  'Saw':[[HX(52),'Filmy Texas Chainsaw Massacre Kolekce (1974-2006)(CZ)'],[HX(53),'Filmy Saw: Trilogy (2004-2006)(CZ)']],
  'Star Wars':[[HX(54),'Filmy Star Wars 1-6 (1977-2005)(CZ)']],
  'https://www.csfd.cz/film/9499':[[HX(55),'Filmy Neo a Trinity Kolekce (1999-2003)(CZ)']],
  'https://www.csfd.cz/film/777':[[HX(59),'Filmy 300 kolekce 1-2 (2006-2014)(CZ)']],
  'Dinotopia':[[HX(56),'Seriál Dobrodružství v Dinotopii / Dinotopie / Dinotopia (2002)(EN/CZ/SK)[1080p]','Seriál'],[HX(57),'Seriál Dinotopia S01 (2003)(CZ)','Seriál'],[HX(58),'Seriál Dinotopie / Dinotopia (CZ)','Seriál']]};
const SUBORY={
  [HX(51)]:['Kmotr 3.avi','Kmotr 2.avi','Kmotr 1.avi'],
  [HX(52)]:['Texas Chainsaw Massacre (1974).avi','Texas Chainsaw Massacre (2003).avi','Texas Chainsaw Massacre (2006).avi'],
  [HX(53)]:['Saw 3.avi','Saw 2.avi','Saw 1.avi'],
  [HX(54)]:['Star Wars 4.avi','Star Wars 1.avi','Star Wars 2.avi','Star Wars 3.avi'],
  [HX(55)]:['Matrix (1999).avi','Matrix Reloaded (2003).avi','Animatrix (2002).avi'],
  [HX(56)]:[1,2,3].map(n=>`Dinotopia E${n} (2002)(EN.CZ.SK)[1080p BluRay x265.Panda].mkv`),
  [HX(58)]:['Dinotopie 1.avi'],
  [HX(59)]:['300 (2006).avi','300 Rise of an Empire (2014).avi'],
  [HX(57)]:['01.avi','02.avi','03.avi']};
fake('lib/sktorrent.js',{
  hladatTorrenty:async(q)=>{ if(BALIKY[q]) return BALIKY[q].map(([id,name,cat])=>mk('Stiahni si '+name,id,cat||'Filmy'));
     if(/Kmotr|Saw|Star Wars|Matrix|Dinotopia|300|csfd\.cz\/film\/777|csfd\.cz\/film\/9499/.test(q)) return [];
     if(/Rychle a zbesile$/i.test(q)) return [mk('Stiahni si Filmy Rychle a zbesile 1-8 (2001-2021)(CZ)[1080p][HEVC]',H9)];
     if(/Show|Relacia/.test(q)) return [mk('Stiahni si Serialy Test Show S01E02 1080p SK',H3,'Serialy'),mk('Stiahni si Serialy Test Show S02E02 1080p SK','d'.repeat(40),'Serialy')];
     if(q===CSFD_LUCKY) return [mk('Stiahni si Seriál Lucky S01E01 (2026)[1080p][WEB-DL][HEVC]',H4,'Serialy')];
     if(/^Lucky/i.test(q)) return [mk('Stiahni si Seriál Lucky S01E01 (2026)[1080p][WEB-DL][HEVC]',H4,'Serialy'),mk('Stiahni si Seriál Lucky Louie S01 1080p WEBRip CZ EN',H5,'Serialy'),mk('Stiahni si Seriál Klikař Hank / Lucky Hank S01 (CZ)[WebRip][1080p]',H6,'Serialy')];
     if(/^Pok[eé]mon/i.test(q)) return [mk('Stiahni si Seriál Pokemon 1.Serie Indigo League Part 1 (CZ/EN)[DVDRip][480p][AVC]',H7,'Serialy'),mk('Stiahni si Seriál Pokémon: Horizonty (E01-E45)(EN/CZ)[WEB-DL/1080p/ AAC 2.0]',H8,'Serialy')];
     return [mk('Stiahni si Filmy Test Movie 2010 1080p CZ',H1),mk('Stiahni si Filmy Test Movie 2010 WEB-DL 720p',H2),mk('Stiahni si xXx Test Movie 2010 erotika','e'.repeat(40),'xXx hry (18+)',['Eroticky'])]; },
  stiahnutTorrentData:async(u)=>{
    const balik=Object.keys(SUBORY).find(h=>u.includes(h));
    if(balik) return {infoHash:balik,files:SUBORY[balik].map((p,index)=>({path:p,index,length:4e9-index})),trackers:['http://tracker.example/announce']};
    const wrap=(hash,filePath)=>({infoHash:hash,files:[{path:filePath,index:0,length:4e9}],trackers:['http://tracker.example/announce']});
    if(u.includes(H4)) return wrap(H4,'Lucky 2026 S01E01 1080p WEB-DL HEVC.mkv');
    if(u.includes(H5)) return wrap(H5,'Lucky Louie S01E01 - Pilot 1080p WEBRip CZ EN.mkv');
    if(u.includes(H6)) return wrap(H6,'Lucky Hank_S01E01_Dil 1.mkv');
    if(u.includes(H7)) return wrap(H7,'1x36 Pokemon.mkv');
    if(u.includes(H8)) return wrap(H8,'Pokemon.Horizons.The.Series.S01.E36.1080p.NF.WEB-DL.AAC.2.0.H264.mkv');
    if(u.includes(H9)) return {infoHash:H9,files:[
      {path:'Rychle a zbesile 1 (2001).mkv',index:0,length:4e9},
      {path:'Rychle a zbesile 2 (2003).mkv',index:1,length:4e9},
      {path:'Rychle a zbesile 3 (2009).mkv',index:2,length:4e9}
    ],trackers:['http://tracker.example/announce']};
    if(u.includes(H2)) return wrap(H2,'Test.Movie.2010.720p.WEB-DL.mkv');
    return wrap(u.includes(H3)?H3:H1,u.includes(H3)?'Test.Show.S01E02.mkv':'Test.Movie.2010.1080p.mkv');},
  stiahnutSurovyTorrent:async()=>Buffer.alloc(200)});
fake('lib/csfd.js',{ziskatCsfdUrl:async(id,nazov)=>nazov==='Lucky'?CSFD_LUCKY:null,normalizujUrl:x=>x,vyberNajlepsiVysledok:()=>null});
const common=require(path.join(ROOT,'lib/common.js'));
const app=require(path.join(ROOT,'sktorrent-addon.js'));
const find=(m,p)=>routes.find(r=>r.m===m&&(Array.isArray(r.a[0])?r.a[0].includes(p):r.a[0]===p));
const mkres=()=>({statusCode:200,headers:{},body:null,setHeader(k,v){this.headers[k]=v},set(o){Object.assign(this.headers,o)},status(c){this.statusCode=c;return this},json(o){this.body=o;this.done=1},send(s){this.body=s;this.done=1},redirect(c,u){this.redir=[c,u];this.done=1},sendFile(p){this.file=p;this.done=1}});
const mkreq=(params,extra={})=>Object.assign({params,query:{},headers:{},protocol:'https',get:()=>'addon.test',originalUrl:'/x',ip:'1.1.1.1',body:{}},extra);
const call=async(m,p,req)=>{const r=find(m,p); if(!r) throw new Error('no route '+p); const h=r.a[r.a.length-1]; const res=mkres(); await h(req,res,(e)=>{if(e)throw e}); return res;};
const tok=(o)=>common.encodeConfig(o);
let fails=0; const ok=(c,msg)=>{console.log((c?'PASS ':'FAIL ')+msg); if(!c)fails++;};
(async()=>{
 // config-token
 let r=await call('post','/api/config-token',mkreq({}, {body:{uid:'1',pass:'p',debridProvider:'torbox',torbox:'K',evil:'x',lang:['sk']}}));
 ok(r.body&&r.body.token&&r.body.token.startsWith('e1.'),'config-token vráti šifrovaný token');
 const dec=common.decodeConfig(r.body.token); ok(dec&&dec.torbox==='K'&&!dec.evil,'token dekóduje a ignoruje cudzie kľúče');
 r=await call('post','/api/config-token',mkreq({}, {body:{}})); ok(r.statusCode===400,'prázdny config -> 400');
 // legacy base64
 const legacy=Buffer.from(JSON.stringify({uid:'1',pass:'p',torbox:'K'})).toString('base64url');
 ok(common.decodeConfig(legacy).torbox==='K','legacy base64 config sa číta');
 // configure + manifest
 r=await call('get','/configure',mkreq({})); ok(typeof r.body==='string'&&r.body.includes('/api/config-token')&&r.body.includes('realdebrid'),'configure page (Judzim UI + šifrovaný token)');
 r=await call('get','/manifest.json',mkreq({})); ok(r.body.idPrefixes.includes('tvdb')&&r.body.idPrefixes.includes('tmdb'),'manifest idPrefixes');
 // TorBox stream
 const tbCfg=tok({uid:'1',pass:'p',debridProvider:'torbox',torbox:'KEY'});
 r=await call('get','/:config/stream/:type/:id.json',mkreq({config:tbCfg,type:'movie',id:'tt0000001'}));
 let s=r.body.streams; console.log(' TB:',JSON.stringify(s.map(x=>x.name.split('\n')[0]+' '+(x.url||'').slice(0,60))));
 ok(s.length>=1&&s[0].name.startsWith('[TB ⚡]')&&s[0].url.includes('/play/'+H1),'TorBox: cached stream prvý, /play URL');
 ok(s.some(x=>x.name.startsWith('[TB ⏳]')&&x.url.includes('/download/')),'TorBox: uncached -> /download');
 // RD stream
 const rdCfg=tok({uid:'1',pass:'p',debridProvider:'realdebrid',realdebrid:'RDKEY',adult:['hide']});
 r=await call('get','/:config/stream/:type/:id.json',mkreq({config:rdCfg,type:'movie',id:'tt0000001'}));
 s=r.body.streams; console.log(' RD:',JSON.stringify(s.map(x=>x.name.split('\n')[0])));
 ok(s.length>=1&&s.some(x=>x.name.startsWith('[RD ❌]')),'RD: WEB-DL označené ❌');
 ok(!s.some(x=>/xxx/i.test(x.title||'')),'18+ filter skryl xXx');
 // P2P
 const p2pCfg=tok({uid:'1',pass:'p',debridProvider:'p2p'});
 r=await call('get','/:config/stream/:type/:id.json',mkreq({config:p2pCfg,type:'movie',id:'tt0000001'}));
 s=r.body.streams; ok(s.length>=1&&s[0].infoHash&&Array.isArray(s[0].sources)&&s[0].sources.length>=1&&s[0].name.startsWith('[P2P]'),'P2P: infoHash + trackery (sources)');
 // ČSFD link našiel výsledky -> nesmie to ale prepustiť "Lucky Louie"/"Lucky Hank" z title query
 r=await call('get','/:config/stream/:type/:id.json',mkreq({config:p2pCfg,type:'series',id:'tt0000009:1:1'}));
 s=r.body.streams; console.log(' LUCKY:',JSON.stringify(s.map(x=>(x.title||x.name||'').split('\n')[0])));
 ok(s.length>=1&&/Lucky S01E01/.test(JSON.stringify(s))&&!/Lucky Louie|Lucky Hank/.test(JSON.stringify(s)),'title filter: Lucky Louie/Hank vyradené, Lucky S01E01 ostal');
 // Pokémon: Horizonty je iný seriál (spin-off) -> nesmie sa zobraziť pri Pokémon S1E36
 r=await call('get','/:config/stream/:type/:id.json',mkreq({config:p2pCfg,type:'series',id:'tt0168366:1:36'}));
 s=r.body.streams; console.log(' POKEMON:',JSON.stringify(s.map(x=>(x.title||x.name||'').split('\n')[0])));
 ok(s.length>=1&&/Indigo League/.test(JSON.stringify(s))&&!/Horizonty/.test(JSON.stringify(s)),'title filter: Pokémon: Horizonty (spin-off) vyradený, Indigo League ostal');
 // Kolekcia: film 2 nájde pack 1-8 cez základ názvu a vyberie správny súbor
 r=await call('get','/:config/stream/:type/:id.json',mkreq({config:p2pCfg,type:'movie',id:'tt7777777'}));
 s=r.body.streams; console.log(' KOLEKCIA:',JSON.stringify(s.map(x=>x.title||x.name||'')));
 ok(s.length===1&&/Rychle a zbesile 2 \(2003\)\.mkv/.test(JSON.stringify(s))&&!/Rychle a zbesile 1 \(2001\)/.test(JSON.stringify(s)),'kolekcia: diel 2 z packu 1-8 vyberie správny súbor');
 // Celý priechod kolekciami a minisériou: [typ, id, súbor, popis]
 for(const [type,id,subor,popis] of [
   ['movie','tt7777781','Kmotr 2.avi','Kmotr II: súbor podľa názvu série a čísla'],
   ['movie','tt7777782','Saw 2.avi','Saw II: balík Saw áno, Texas Chainsaw nie'],
   ['movie','tt7777783','Star Wars 1.avi','Epizóda I: hľadá balík a vyberie jednotku'],
   ['movie','tt7777784','Matrix Reloaded (2003).avi','balík cez ČSFD prvého dielu z Wikidát'],
   ['series','tt0310443:0:2','Dinotopia E2 (2002)','Dinotopia: minisériu nájde aj medzi špeciálmi, S01 ani samotný 1. diel nie'],
   ['movie','tt7777785','300 Rise of an Empire (2014).avi','300: balík cez prvý diel, aj keď je názov série len číslo'],
   ['series','tt0310444:0:1',null,'obyčajný špeciál nedostane diel minisérie']]){
   r=await call('get','/:config/stream/:type/:id.json',mkreq({config:p2pCfg,type,id}));
   s=r.body.streams; const t=JSON.stringify(s.map(x=>x.title||x.name||''));
   const sedi=subor===null?!t.includes('Súbor: '):s.length===1&&t.includes('Súbor: '+subor);
   ok(sedi,popis+(sedi?'':' '+t));
 }
 // legacy ZASA config (torbox bez debridProvider)
 const legCfg=tok({uid:'1',pass:'p',torbox:'KEY',showUncached:true,sizeOrder:'desc',qualityOrder:[4,3,2,1,0]});
 r=await call('get','/:config/stream/:type/:id.json',mkreq({config:legCfg,type:'movie',id:'tt0000001'}));
 ok(r.body.streams.length>=1&&r.body.streams[0].name.startsWith('[TB'),'Legacy ZASA config funguje');
 // TVDB id serial
 const tvCfg=tok({debridProvider:'torbox',torbox:'KEY',tvdb:'TVDBKEY',uid:'',pass:''});
 r=await call('get','/:config/stream/:type/:id.json',mkreq({config:tvCfg,type:'series',id:'tvdb:466037:official:1:2'}));
 s=r.body.streams; console.log(' TVDB:',JSON.stringify(s.map(x=>x.name.split('\n')[0]+' '+(x.title||'').split('\n')[1])));
 ok(s.length===1&&/S01E02|Epiz/.test(JSON.stringify(s)) ,'tvdb:...:official:1:2 -> iba S01E02');
 // serial tt id
 r=await call('get','/:config/stream/:type/:id.json',mkreq({config:p2pCfg,type:'series',id:'tt0000002:1:2'}));
 ok(r.body.streams.length===1,'tt serial S01E02 filter (S02E02 vyradené)');
 // play TorBox
 r=await call('get','/:config/play/:hash/:seria/:epizoda/:fileName',mkreq({config:tbCfg,hash:H1,seria:'0',epizoda:'0',fileName:'Test.Movie.2010.1080p.mkv'}));
 ok(r.redir&&r.redir[1]==='https://cdn.example/video.mkv',`play TorBox redirect (${JSON.stringify(r.redir||r.body)})`);
 // play RD
 r=await call('get','/:config/play/:hash/:seria/:epizoda/:fileName',mkreq({config:rdCfg,hash:H1,seria:'0',epizoda:'0',fileName:'Test.Movie.2010.1080p.mkv'}));
 ok(r.redir&&r.redir[1]==='https://rd.example/dl',`play RD redirect (${JSON.stringify(r.redir||r.body)})`);
 // download TorBox + RD
 r=await call('get','/:config/download/:hash/:sktId',mkreq({config:tbCfg,hash:H2,sktId:H2}));
 ok(r.redir&&r.redir[1]==='https://cdn.example/video.mkv'||r.redir&&r.redir[1]==='/info-video',`download TorBox (${JSON.stringify(r.redir||r.body)})`);
 r=await call('get','/:config/download/:hash/:sktId',mkreq({config:rdCfg,hash:H2,sktId:H2}));
 ok(r.redir&&r.redir[0]===302,`download RD (${JSON.stringify(r.redir||r.body)})`);
 console.log(fails?('FAILS '+fails):'ALL OK'); process.exit(fails?1:0);
})().catch(e=>{console.error('CRASH',e);process.exit(2)});
