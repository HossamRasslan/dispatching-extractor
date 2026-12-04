const crypto = require('node:crypto');
const { readState, saveState, ensureInitialAdmin, hashPassword, verifyPassword, findUserByEmail,
  getUserById, listUsers, createUser, updateUser, saveResetToken, consumeResetToken } = require('../lib/db');
const { extractDrivers } = require('../lib/scraper');
const { setAuthCookie, clearAuthCookie, isAuthenticated, getSession, checkOrigin } = require('../lib/auth');

const HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };
const FIELDS = ['Driver Name','Phone Number','Car Details','Has Ramp','Ramp Details','Airport Permit','Car Airport Permit','Shift Start','Shift End','Branch'];
const ROLES = ['admin','dispatcher','viewer'];
function json(res,status,body){res.writeHead(status,HEADERS);res.end(JSON.stringify(body));}
function routeOf(req){return(req.url||'/').split('?')[0].replace(/^\/api\/?/,'').replace(/\/$/,'');}
function readBody(req){return new Promise((resolve,reject)=>{let data='';req.on('data',c=>{data+=c;if(data.length>16384)reject(new Error('Request body too large.'));});req.on('end',()=>{try{resolve(data?JSON.parse(data):{});}catch{reject(new Error('Invalid JSON body.'));}});req.on('error',reject);});}
function validEmail(email){return typeof email==='string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length<=254;}
function passwordOkay(password){return typeof password==='string' && password.length>=12 && password.length<=200;}
function admin(session){return session && ['super_admin','admin'].includes(session.role);}
async function sendResetEmail(email,token){
  const user=process.env.GMAIL_USER, appPassword=(process.env.GMAIL_APP_PASSWORD||'').replace(/\s+/g,'');
  const base=(process.env.APP_BASE_URL||'').replace(/\/$/,'');
  if(!user || !appPassword || !base) throw new Error('Password reset email is not configured. Set GMAIL_USER, GMAIL_APP_PASSWORD and APP_BASE_URL in Vercel.');
  const nodemailer=require('nodemailer');
  const transporter=nodemailer.createTransport({host:'smtp.gmail.com',port:465,secure:true,auth:{user,pass:appPassword}});
  const link=base+'/reset-password?token='+encodeURIComponent(token);
  await transporter.sendMail({
    from:'London Cab Drivers App <'+user+'>',
    to:email,
    subject:'Reset your London Cab dashboard password',
    html:'<div style="font-family:Arial,sans-serif;line-height:1.6"><h2>Password reset</h2><p>A password reset was requested for your London Cab Driver Availability account.</p><p><a href="'+link+'">Reset password</a></p><p>This link expires in 30 minutes and can only be used once. If you did not request this, ignore this email.</p></div>'
  });
  transporter.close();
}
module.exports=async function handler(req,res){
  const route=routeOf(req);
  let stage='initialization';
  try{
    await ensureInitialAdmin();
    if(req.method==='GET' && route==='session'){
      const session=getSession(req);
      if(!session)return json(res,200,{authenticated:false});
      const user=await getUserById(session.sub);
      if(!user || !user.is_active)return json(res,200,{authenticated:false});
      return json(res,200,{authenticated:true,user:{id:user.id,email:user.email,role:user.role}});
    }
    if(req.method==='POST' && !checkOrigin(req))return json(res,403,{error:'Request origin rejected.'});
    if(req.method==='POST' && route==='login'){
      const body=await readBody(req);
      if(!validEmail(body.email) || typeof body.password!=='string')return json(res,400,{error:'Enter a valid email and password.'});
      const user=await findUserByEmail(body.email.trim().toLowerCase());
      const valid=user && user.is_active && await verifyPassword(body.password,user.password_hash);
      if(!valid)return json(res,401,{error:'Incorrect email or password.'});
      setAuthCookie(res,user);
      return json(res,200,{ok:true,user:{id:user.id,email:user.email,role:user.role}});
    }
    if(req.method==='POST' && route==='logout'){
      clearAuthCookie(res);return json(res,200,{ok:true});
    }
    if(req.method==='POST' && route==='password-reset-request'){
      stage='password_reset_request_body';
      const body=await readBody(req);
      const emailIsValid=validEmail(body.email);
      console.info('password_reset_request_received',{email_valid:emailIsValid});
      if(emailIsValid){
        stage='password_reset_user_lookup';
        const user=await findUserByEmail(body.email.trim().toLowerCase());
        console.info('password_reset_user_lookup_complete',{user_found:Boolean(user),user_active:Boolean(user?.is_active)});
        if(user && user.is_active){
          stage='password_reset_token_save';
          const token=crypto.randomBytes(32).toString('base64url');
          const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
          await saveResetToken(user.id,tokenHash,new Date(Date.now()+30*60*1000).toISOString());
          stage='password_reset_email_send';
          await sendResetEmail(user.email,token);
          console.info('password_reset_email_sent');
        }
      }
      return json(res,200,{ok:true,message:'If the account exists, a password reset link has been sent.'});
    }
    if(req.method==='POST' && route==='password-reset-complete'){
      const body=await readBody(req);
      if(typeof body.token!=='string' || !passwordOkay(body.password))return json(res,400,{error:'Use a password with at least 12 characters.'});
      const hash=crypto.createHash('sha256').update(body.token).digest('hex');
      const changed=await consumeResetToken(hash,await hashPassword(body.password));
      if(!changed)return json(res,400,{error:'This reset link is invalid, expired, or already used.'});
      return json(res,200,{ok:true});
    }
    const session=getSession(req);
    if(!session)return json(res,401,{error:'Please sign in again.'});
    const currentUser=await getUserById(session.sub);
    if(!currentUser || !currentUser.is_active)return json(res,401,{error:'This account is disabled. Contact an administrator.'});
    if(req.method==='GET' && route==='drivers')return json(res,200,await readState());
    if(req.method==='GET' && route==='export.csv'){
      if(currentUser.role==='viewer')return json(res,403,{error:'Your role cannot export data.'});
      const state=await readState(),cell=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
      const csv=[FIELDS,...state.drivers.map(d=>FIELDS.map(f=>d[f]??''))].map(r=>r.map(cell).join(',')).join('\r\n');
      res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="available-drivers.csv"','Cache-Control':'no-store'});
      return res.end('\uFEFF'+csv);
    }
    if(req.method==='POST' && route==='extract'){
      if(!['super_admin','admin','dispatcher'].includes(currentUser.role))return json(res,403,{error:'Your role cannot run extraction.'});
      const body=await readBody(req);
      if(typeof body.email!=='string' || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(body.email.trim()) ||
         typeof body.password!=='string' || body.password.length<1 || body.password.length>200) {
        return json(res,400,{error:'Enter a valid Dispatching email and password.'});
      }
      const result=await extractDrivers({email:body.email.trim(),password:body.password});
      const saved={drivers:result.drivers,extractedAt:new Date().toISOString(),sourceUrl:process.env.DISPATCH_URL||'https://dispatching.londoncabegypt.com/AGM/191/UsersAvailability',warnings:result.warnings};
      await saveState(saved);return json(res,200,{...saved,count:saved.drivers.length});
    }
    if(route==='admin/users'){
      if(!admin(currentUser))return json(res,403,{error:'Administrator access required.'});
      if(req.method==='GET')return json(res,200,{users:await listUsers()});
      if(req.method==='POST'){
        const body=await readBody(req),email=String(body.email||'').trim().toLowerCase();
        if(!validEmail(email)||!ROLES.includes(body.role))return json(res,400,{error:'Enter a valid email and a supported role.'});
        if(body.role==='admin' && currentUser.role!=='super_admin')return json(res,403,{error:'Only the Super Admin can create Admin accounts.'});
        const generatedPassword=crypto.randomBytes(48).toString('base64url');
        const created=await createUser(email,generatedPassword,body.role);
        const token=crypto.randomBytes(32).toString('base64url'),tokenHash=crypto.createHash('sha256').update(token).digest('hex');
        await saveResetToken(created.id,tokenHash,new Date(Date.now()+30*60*1000).toISOString());
        await sendResetEmail(created.email,token);
        return json(res,201,{user:created,message:'User created and password setup link sent by email.'});
      }
    }
    if(route.startsWith('admin/users/') && req.method==='PATCH'){
      if(!admin(currentUser))return json(res,403,{error:'Administrator access required.'});
      const id=route.split('/')[2],body=await readBody(req);
      if(body.role!==undefined && !ROLES.includes(body.role))return json(res,400,{error:'Invalid role.'});
      if(body.is_active!==undefined && typeof body.is_active!=='boolean')return json(res,400,{error:'Invalid account status.'});
      const target=await getUserById(id);
      if(!target)return json(res,404,{error:'User not found.'});
      if(target.role==='super_admin' && currentUser.role!=='super_admin')return json(res,403,{error:'Only the Super Admin can manage the Super Admin account.'});
      if(body.role==='admin' && currentUser.role!=='super_admin')return json(res,403,{error:'Only the Super Admin can assign the Admin role.'});
      if(id===currentUser.id && body.is_active===false)return json(res,400,{error:'You cannot disable your own account.'});
      const updated=await updateUser(id,body.role??null,body.is_active??null);
      return updated?json(res,200,{user:updated}):json(res,404,{error:'User not found.'});
    }
    if(route.startsWith('admin/users/') && route.endsWith('/reset-link') && req.method==='POST'){
      if(!admin(currentUser))return json(res,403,{error:'Administrator access required.'});
      const id=route.split('/')[2],user=await getUserById(id);
      if(!user || !user.is_active)return json(res,404,{error:'Active user not found.'});
      const token=crypto.randomBytes(32).toString('base64url'),tokenHash=crypto.createHash('sha256').update(token).digest('hex');
      await saveResetToken(user.id,tokenHash,new Date(Date.now()+30*60*1000).toISOString());
      await sendResetEmail(user.email,token);
      return json(res,200,{ok:true,message:'Password reset link sent.'});
    }
    return json(res,404,{error:'API route not found.'});
  }catch(error){
    if(error && error.code==='23505')return json(res,409,{error:'A user with this email already exists.'});
    console.error('Dispatching API error:',{stage,name:error?.name,code:error?.code});
    return json(res,500,{error:error?.message||'Unexpected server error.'});
  }
};
