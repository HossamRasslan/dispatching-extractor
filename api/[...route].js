const { readState, saveState, savePortalSession, getPortalSession, deletePortalSession } = require('../lib/db');
const { extractDrivers, extractTrips, inspectTripControls, saveTripChanges, authenticateDispatching } = require('../lib/scraper');
const { setAuthCookie, clearAuthCookie, getSession, checkOrigin } = require('../lib/auth');

const HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };
const FIELDS = ['Driver Name','Phone Number','Car Details','Has Ramp','Ramp Details','Airport Permit','Car Airport Permit','Shift Start','Shift End','Branch'];
function json(res,status,body){res.writeHead(status,HEADERS);res.end(JSON.stringify(body));}
function routeOf(req){return(req.url||'/').split('?')[0].replace(/^\/api\/?/,'').replace(/\/$/,'');}
function readBody(req){return new Promise((resolve,reject)=>{let data='';req.on('data',c=>{data+=c;if(data.length>16384)reject(new Error('Request body too large.'));});req.on('end',()=>{try{resolve(data?JSON.parse(data):{});}catch{reject(new Error('Invalid JSON body.'));}});req.on('error',reject);});}

module.exports=async function handler(req,res){
  const route=routeOf(req);
  let activeUsername=null;
  try{
    if(req.method==='GET' && route==='session'){
      const session=getSession(req);
      if(!session?.username)return json(res,200,{authenticated:false});
      return json(res,200,{authenticated:true,user:{username:session.username,role:'dispatcher'}});
    }
    if(req.method==='POST' && !checkOrigin(req))return json(res,403,{error:'Request origin rejected.'});
    if(req.method==='POST' && route==='login'){
      const body=await readBody(req);
      if(typeof body.username!=='string' || !/^[^\s]{2,100}$/.test(body.username.trim()) ||
         typeof body.password!=='string' || !body.password.length || body.password.length>200){
        return json(res,400,{error:'Enter your Dispatching username and password.'});
      }
      const authenticated=await authenticateDispatching(body.username.trim(),body.password);
      const expiresAt=new Date(Date.now()+8*60*60*1000).toISOString();
      await savePortalSession(authenticated.username,authenticated.storageState,expiresAt);
      const user={username:authenticated.username,role:'dispatcher'};
      setAuthCookie(res,user);
      return json(res,200,{ok:true,user});
    }
    if(req.method==='POST' && route==='logout'){
      const session=getSession(req);
      if(session?.username)await deletePortalSession(session.username);
      clearAuthCookie(res);
      return json(res,200,{ok:true});
    }
    const session=getSession(req);
    if(!session?.username)return json(res,401,{error:'Please sign in to Dispatching again.'});
    activeUsername=session.username;
    if(req.method==='GET' && route==='drivers')return json(res,200,await readState());
    if(req.method==='GET' && route==='export.csv'){
      const state=await readState(),cell=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
      const csv=[FIELDS,...state.drivers.map(d=>FIELDS.map(f=>d[f]??''))].map(r=>r.map(cell).join(',')).join('\\r\\n');
      res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="available-drivers.csv"','Cache-Control':'no-store'});
      return res.end('\\uFEFF'+csv);
    }
    if(req.method==='POST' && route==='trips/inspect'){
      const body=await readBody(req);
      const storageState=await getPortalSession(session.username);
      if(!storageState){clearAuthCookie(res);return json(res,401,{error:'Your Dispatching session has expired. Sign in again to continue.'});}
      const result=await inspectTripControls({storageState,ticketId:body.ticketId,driverName:body.driverName});
      return json(res,200,{...result,inspectedAt:new Date().toISOString()});
    }
    if(req.method==='POST' && route==='trips/save'){
      const body=await readBody(req);
      const storageState=await getPortalSession(session.username);
      if(!storageState){clearAuthCookie(res);return json(res,401,{error:'Your Dispatching session has expired. Sign in again to continue.'});}
      const result=await saveTripChanges({storageState,ticketId:body.ticketId,changes:{driver:body.driver,car:body.car,status:body.status,cancellationReason:body.cancellationReason,driverChangeReason:body.driverChangeReason},expected:body.expected});
      return json(res,200,{...result,savedAt:new Date().toISOString()});
    }
    if(req.method==='POST' && route==='trips/extract'){
      const storageState=await getPortalSession(session.username);
      if(!storageState){
        clearAuthCookie(res);
        return json(res,401,{error:'Your Dispatching session has expired. Sign in again to continue.'});
      }
      const result=await extractTrips({storageState});
      return json(res,200,{...result,extractedAt:new Date().toISOString(),count:result.trips.length});
    }
    if(req.method==='POST' && route==='extract'){
      const storageState=await getPortalSession(session.username);
      if(!storageState){
        clearAuthCookie(res);
        return json(res,401,{error:'Your Dispatching session has expired. Sign in again to continue.'});
      }
      const result=await extractDrivers({storageState});
      const saved={drivers:result.drivers,extractedAt:new Date().toISOString(),sourceUrl:process.env.DISPATCH_URL||'https://dispatching.londoncabeg.com/AGM/191/UsersAvailability',warnings:result.warnings};
      await saveState(saved);
      return json(res,200,{...saved,count:saved.drivers.length});
    }
    return json(res,404,{error:'API route not found.'});
  }catch(error){
    console.error('Dispatching API error:',{name:error?.name,code:error?.code});
    if(activeUsername && /sign.?in|session|login/i.test(error?.message||'')){
      await deletePortalSession(activeUsername).catch(()=>{});
      clearAuthCookie(res);
      return json(res,401,{error:'Your Dispatching session has expired. Sign in again to continue.'});
    }
    return json(res,500,{error:error?.message||'Unexpected server error.'});
  }
};
