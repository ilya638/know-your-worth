'use strict';
const http=require('node:http');
const assert=require('node:assert/strict');
const catalog=require('./catalog.cjs');
const boards=['VeoliaEnvironnementSA','EnviriCorporation','PilotCompany','knobelsdorffenterprises','AsburyCommunities','Wabtec','REXEL1','Expeditors'];
const base='https://api.smartrecruiters.com/v1/companies/';
const cache=new Map(), pending=new Map(), limits=new Map();
const clean=s=>String(s||'').replace(/<\/(?:p|li|div|h[1-6])>|<br\s*\/?>/gi,'\n').replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/&ndash;|&#8211;/gi,'–').replace(/&mdash;|&#8212;/gi,'—').replace(/&#36;|&dollar;/gi,'$').replace(/&quot;/gi,'"').replace(/[ \t]+/g,' ').trim();
function payFrom(s){
 const n='([0-9][0-9,]*(?:\\.[0-9]{1,2})?)';
 const unit='(per\\s+hour|an\\s+hour|hourly|\\/\\s*(?:hr|hour)|per\\s+week|weekly|\\/\\s*(?:wk|week)|per\\s+year|annually|annual(?:ly)?|\\/\\s*(?:yr|year)|a\\s+year)';
 const rx=new RegExp('\\$\\s*'+n+'\\s*(?:k\\b)?(?:\\s*(?:–|—|-|to)\\s*\\$?\\s*'+n+'\\s*(?:k\\b)?)?\\s*'+unit+'\\b','gi');
 const choices=[];
 for(const m of s.matchAll(rx)){
  const prev=s.slice(Math.max(0,m.index-95),m.index);const nearby=s.slice(Math.max(0,m.index-40),m.index+m[0].length+35);
  if(/(?:bonus|per diem|allowance|reimburse|stipend|overtime premium|deductible|insurance premium)\s*(?:of|:|is|up to)?\s*$/i.test(prev)||/\b(?:sign-on|sign on|referral)\s+bonus\b/i.test(nearby))continue;
  let lo=Number(m[1].replace(/,/g,'')),hi=m[2]?Number(m[2].replace(/,/g,'')):lo;
  const u=m[3].toLowerCase(),period=/hour|\/\s*hr/.test(u)?'hour':/week|\/\s*wk/.test(u)?'week':'year';
  if(period==='year'&&/\d\s*k\b/i.test(m[0])){if(lo<1000)lo*=1000;if(hi<1000)hi*=1000;}
  if(lo<=0||hi<lo||(period==='hour'&&(lo<7||hi>500))||(period==='week'&&(lo<150||hi>30000))||(period==='year'&&(lo<10000||hi>3000000)))continue;
  choices.push({min:lo,max:hi,period,score:/\b(?:base|pay|wage|salary|compensation|starting|rate)\b/i.test(prev)?2:1});
 }
 // Handle a clearly labelled annual salary range without a trailing unit.
 if(!choices.length){const re=/\b(?:annual (?:base )?salary|annual (?:base )?pay|base salary|salary range)\s*[:\-]?\s*\$\s*([\d,]+)\s*(?:[-–—]|to)\s*\$?\s*([\d,]+)/gi;for(const m of s.matchAll(re)){const lo=Number(m[1].replace(/,/g,'')),hi=Number(m[2].replace(/,/g,''));if(lo>=10000&&hi>=lo&&hi<=3000000)choices.push({min:lo,max:hi,period:'year',score:2});}}
 if(!choices.length)return null;
 choices.sort((a,b)=>b.score-a.score);const {min,max,period}=choices[0];return {min,max,period};
}
function hoursFrom(s){const found=[...s.matchAll(/\b(\d{1,2})\s*(?:[-–—]|to)\s*(\d{1,2})\s*(?:hours|hrs)\s*(?:per|a|\/)\s*week\b/gi)];if(found.length)return null;
 const arr=[...s.matchAll(/\b(\d{1,2})\s*(?:hours|hrs)\s*(?:per|a|\/)\s*week\b/gi)].map(m=>Number(m[1])).filter(n=>n>0&&n<=100);
 return arr.length&&arr.every(x=>x===arr[0])?arr[0]:null;}
function conditions(s){const a=[];for(const [label,pattern] of [
 ['Home daily',/\bhome (?:daily|every night|each night)\b/i],['Monday–Friday',/\bMonday\s*(?:through|to|[-–—])\s*Friday\b/i],['Weekends required or discussed',/\b(?:weekend work|work weekends|weekends required|occasional weekends)\b/i],['Overnight travel mentioned',/\b(?:overnight travel|overnight stays|overnights per week|nights away)\b/i],['Overtime mentioned',/\bovertime\b/i],['Health insurance mentioned',/\b(?:health insurance|medical insurance|medical, dental|medical and dental)\b/i],['401(k) mentioned',/\b401\s*\(?k\)?/i],['Paid time off mentioned',/\b(?:paid time off|paid vacation|PTO)\b/i],['CDL Class A mentioned',/\b(?:class\s+a\s+(?:commercial|CDL)|CDL[- ]?A|class\s+a\s+driver)\b/i],['CDL Class B mentioned',/\b(?:class\s+b\s+(?:commercial|CDL)|CDL[- ]?B)\b/i]]){if(pattern.test(s))a.push(label);}return a.slice(0,6);}
function queryFor(q){if(/\b(?:cdl|truck driver|tractor.trailer|flatbed driver|tanker driver)\b/i.test(q))return 'driver';if(/\b(?:automotive mechanic|auto mechanic)\b/i.test(q))return 'mechanic';return q;}
function relevant(title,q){const t=title.toLowerCase();const x=queryFor(q).toLowerCase();if(x==='driver')return /\b(?:driver|truck operator)\b/i.test(t);const tokens=x.split(/[^a-z0-9]+/).filter(w=>w.length>2&&!['senior','junior','journeyman','the','and','level'].includes(w));return tokens.length?tokens.every(w=>t.includes(w.replace(/s$/,''))):t.includes(x);}
async function get(url){const r=await fetch(url,{headers:{accept:'application/json','user-agent':'KnowYourWorth/0.3 public job search'},signal:AbortSignal.timeout(8500)});if(!r.ok)throw Error('Upstream '+r.status);return r.json();}
const stateCodes={alabama:'AL',alaska:'AK',arizona:'AZ',arkansas:'AR',california:'CA',colorado:'CO',connecticut:'CT',delaware:'DE',florida:'FL',georgia:'GA',hawaii:'HI',idaho:'ID',illinois:'IL',indiana:'IN',iowa:'IA',kansas:'KS',kentucky:'KY',louisiana:'LA',maine:'ME',maryland:'MD',massachusetts:'MA',michigan:'MI',minnesota:'MN',mississippi:'MS',missouri:'MO',montana:'MT',nebraska:'NE',nevada:'NV','new hampshire':'NH','new jersey':'NJ','new mexico':'NM','new york':'NY','north carolina':'NC','north dakota':'ND',ohio:'OH',oklahoma:'OK',oregon:'OR',pennsylvania:'PA','rhode island':'RI','south carolina':'SC','south dakota':'SD',tennessee:'TN',texas:'TX',utah:'UT',vermont:'VT',virginia:'VA',washington:'WA','west virginia':'WV',wisconsin:'WI',wyoming:'WY','district of columbia':'DC'};
const norm=s=>String(s||'').trim().replace(/\s+/g,' ').toLowerCase();
function parsePlace(value){const pieces=value.split(',').map(x=>x.trim());const city=pieces[0], region=pieces[1]||'';if(pieces.length>2||!city&&region)throw Error('Enter a city, optionally followed by a state.');const state=region?(stateCodes[norm(region)]||region.toUpperCase()):'';if(state&&!Object.values(stateCodes).includes(state))throw Error('Use a valid U.S. state, e.g. WA.');return {city,state};}
function matchesPlace(loc,place){if(!place.city)return true;return norm(loc?.city)===norm(place.city)&&(!place.state||(stateCodes[norm(loc?.region)]||String(loc?.region||'').toUpperCase())===place.state);}
async function liveSearch(q,place){
 const searchTerm=queryFor(q), lists=await Promise.allSettled(boards.map(async b=>{const u=new URL(base+b+'/postings');u.search=new URLSearchParams({q:searchTerm,country:'us',destination:'PUBLIC',limit:'40'});if(place.city)u.searchParams.set('city',place.city);if(place.state)u.searchParams.set('region',place.state);const j=await get(u);if(!Array.isArray(j.content))throw Error('Invalid feed');return {board:b,items:j.content.filter(p=>String(p.location?.country||'').toLowerCase()==='us'&&matchesPlace(p.location,place)&&relevant(p.name||'',q)).slice(0,5)};}));
 const good=lists.filter(x=>x.status==='fulfilled').map(x=>x.value);
 if(!good.length)throw Error('Employer feeds unavailable');
 const tasks=good.flatMap(g=>g.items.map(p=>({b:g.board,p}))).slice(0,40);
 const result=[];
 // Limit concurrent requests to protect employer feeds.
 for(let i=0;i<tasks.length;i+=10){const group=await Promise.allSettled(tasks.slice(i,i+10).map(async ({b,p})=>{
  const d=await get(base+b+'/postings/'+encodeURIComponent(p.id));if(d.active===false)return null;
  const sections=d.jobAd?.sections||{};const description=clean([sections.jobDescription?.text,sections.additionalInformation?.text,sections.qualifications?.text].filter(Boolean).join('\n'));
  const title=d.name||p.name||'';const loc=d.location||p.location||{};
  if(String(loc.country||'').toLowerCase()!=='us'||!matchesPlace(loc,place))return null;
  if(/\b(?:class\s*a|cdl[- ]?a)\b/i.test(q)&&!/\b(?:class\s*a|cdl[- ]?a)\b/i.test(title+' '+description))return null;
  if(/\b(?:class\s*b|cdl[- ]?b)\b/i.test(q)&&!/\b(?:class\s*b|cdl[- ]?b)\b/i.test(title+' '+description))return null;
  const url='https://jobs.smartrecruiters.com/'+encodeURIComponent(b)+'/'+encodeURIComponent(p.id);
  return {title,company:d.company?.name||p.company?.name||b,location:[loc.city,loc.region].filter(Boolean).join(', ')||'United States',type:d.typeOfEmployment?.label||p.typeOfEmployment?.label||null,pay:payFrom(description),hours:hoursFrom(description),conditions:conditions(description),url,date:d.releasedDate||p.releasedDate||null};
 }));for(const x of group)if(x.status==='fulfilled'&&x.value)result.push(x.value);}
 return {jobs:result,boardsChecked:good.length,boardsTotal:boards.length,detailsAttempted:tasks.length,checkedAt:new Date().toISOString(),scope:'Selected employer career pages; not all U.S. vacancies.'};
}
async function search(q,place){
 const [live,stored]=await Promise.allSettled([liveSearch(q,place),catalog.find(q,place)]);
 if(live.status!=='fulfilled'&&stored.status!=='fulfilled')throw Error('All job feeds unavailable');
 const a=live.status==='fulfilled'?live.value:{jobs:[],boardsChecked:0,boardsTotal:boards.length};
 const b=stored.status==='fulfilled'?stored.value:{jobs:[],count:0,sources:{},updatedAt:null};
 const seen=new Set(),jobs=[];
 for(const j of [...a.jobs,...b.jobs]){const id=j.id||j.url;if(seen.has(id))continue;seen.add(id);jobs.push(j);}
 return {...a,jobs,catalogCount:b.count,catalogSources:b.sources,catalogUpdatedAt:b.updatedAt,catalogUnavailable:stored.status!=='fulfilled',liveUnavailable:live.status!=='fulfilled'};
}
function cacheKey(q,place){return JSON.stringify([norm(q),norm(place.city),place.state]);}
async function cached(q,place){const k=cacheKey(q,place),now=Date.now();const old=cache.get(k);if(old&&now-old.time<5*60*1000)return old.data;if(pending.has(k))return pending.get(k);const p=search(q,place).then(data=>{if(cache.size>=60)cache.delete(cache.keys().next().value);cache.set(k,{time:Date.now(),data});return data;}).finally(()=>pending.delete(k));pending.set(k,p);return p;}
const origin='https://know-your-worth.onrender.com';
function reply(req,res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':origin,'Vary':'Origin','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));}
if(process.argv.includes('--test')){
 assert.deepEqual(payFrom('Pay Range: $26 to $28 per hour'),{min:26,max:28,period:'hour'});
 assert.deepEqual(payFrom('Pay starting at $30.00 - $32.00 hourly'),{min:30,max:32,period:'hour'});
 assert.deepEqual(payFrom('Base salary range: $80,000 – $100,000 per year'),{min:80000,max:100000,period:'year'});
 assert.equal(payFrom('Bonus: $500 per week'),null);
 assert.equal(hoursFrom('40 hours per week'),40);assert.equal(hoursFrom('40-50 hours per week'),null);
 assert.equal(queryFor('CDL Class A truck driver'),'driver');assert.deepEqual(parsePlace('Seattle, Washington'),{city:'Seattle',state:'WA'});assert(matchesPlace({city:'Seattle',region:'WA'},parsePlace('seattle, WA')));assert(!matchesPlace({city:'Seattle',region:'WA'},parsePlace('Seattle, TX')));assert(matchesPlace({city:'Boston',region:'MA'},parsePlace('')));assert.notEqual(cacheKey('driver',parsePlace('Seattle')),cacheKey('driver',parsePlace('Boston')));console.log('Pay and location tests passed');
}else http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://localhost');if(req.method!=='GET')return reply(req,res,405,{error:'Method not allowed'});
 if(u.pathname==='/health'||u.pathname==='/')return reply(req,res,200,{ok:true,boards:boards.length});
 if(u.pathname!=='/api/jobs')return reply(req,res,404,{error:'Not found'});
 const q=(u.searchParams.get('q')||'').trim().replace(/\s+/g,' ');if(q.length<2||q.length>100||!/^[\p{L}\p{N} .+&'\/-]+$/u.test(q))return reply(req,res,400,{error:'Enter a profession, 2–100 characters.'});
 const city=(u.searchParams.get('city')||'').trim();if(city.length>100||!/^[\p{L}\p{N} .,'-]*$/u.test(city))return reply(req,res,400,{error:'Enter a U.S. city, e.g. Seattle, WA.'});let place;try{place=parsePlace(city);}catch(e){return reply(req,res,400,{error:e.message});}
 const now=Date.now();for(const [k,v] of limits)if(v.reset<now)limits.delete(k);const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',')[0].trim();const l=limits.get(ip)||{n:0,reset:now+60000};if(l.n>=10)return reply(req,res,429,{error:'Too many searches. Try again shortly.'});l.n++;if(limits.size<10000||limits.has(ip))limits.set(ip,l);
 if(pending.size>=8&&!pending.has(cacheKey(q,place)))return reply(req,res,503,{error:'Search is busy. Try again shortly.'});
 try{return reply(req,res,200,await cached(q,place));}catch{return reply(req,res,503,{error:'Employer job feeds are temporarily unavailable. Try again shortly.'});}
}).listen(Number(process.env.PORT)||10000,'0.0.0.0');
