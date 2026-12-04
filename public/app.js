const $ = id => document.getElementById(id);
let allDrivers = [];
let selectedBranches = null;
let currentUser = null;
let resetToken = new URLSearchParams(location.search).get('token') || '';

async function api(url, options={}) {
  const response = await fetch(url, { credentials:'same-origin', headers:{'Content-Type':'application/json', ...(options.headers||{})}, ...options });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function showLogin() { $('loginView').classList.remove('hidden'); $('appView').classList.add('hidden'); $('resetView').classList.add('hidden'); }
function showApp() { $('loginView').classList.add('hidden'); $('resetView').classList.add('hidden'); $('appView').classList.remove('hidden'); $('adminBtn').classList.toggle('hidden', !['super_admin','admin'].includes(currentUser?.role)); $('extractBtn').classList.toggle('hidden', currentUser?.role==='viewer'); $('exportBtn').classList.toggle('hidden', currentUser?.role==='viewer'); }
function render() {
  const q=$('search').value.toLowerCase(), branches=selectedBranches, ramp=$('rampFilter').value;
  const rows=allDrivers.filter(d => (!branches || branches.includes(d.Branch)) && (!ramp || d['Has Ramp']===ramp) && (!q || Object.values(d).join(' ').toLowerCase().includes(q)));
  $('driverRows').innerHTML=rows.map(d=>`<tr><td><strong>${escapeHtml(d['Driver Name']) || '—'}</strong></td><td>${escapeHtml(d['Phone Number']) || '—'}</td><td>${escapeHtml(d['Car Details']) || '—'}</td><td>${escapeHtml(d['Has Ramp']) || 'Unknown'}</td><td>${escapeHtml(d['Ramp Details']) || '—'}</td><td>${escapeHtml(d['Airport Permit']) || '—'}</td><td>${escapeHtml(d['Car Airport Permit']) || '—'}</td><td>${escapeHtml(d['Shift Start']) || '—'}</td><td>${escapeHtml(d['Shift End']) || '—'}</td><td>${escapeHtml(d.Branch) || '—'}</td></tr>`).join('');
  $('empty').classList.toggle('hidden', rows.length>0);
}
function renderBranchFilters(branches) {
  const allChecked = !selectedBranches;
  $('branchFilter').innerHTML = `<label class="branch-option all-branches"><input type="checkbox" data-branch-all ${allChecked?'checked':''}> <strong>All branches</strong></label>
    ${branches.map(branch=>`<label class="branch-option"><input type="checkbox" data-branch="${escapeHtml(branch)}" ${allChecked || selectedBranches.includes(branch)?'checked':''}> ${escapeHtml(branch)}</label>`).join('')}`;
}
function update(data) {
  allDrivers=data.drivers||[]; $('driverCount').textContent=allDrivers.length; $('rampCount').textContent=allDrivers.filter(d=>d['Has Ramp']==='Yes').length;
  $('lastExtract').textContent=data.extractedAt ? new Date(data.extractedAt).toLocaleString() : 'Never';
  const branches=[...new Set(allDrivers.map(d=>d.Branch).filter(Boolean))].sort();
  if (selectedBranches && selectedBranches.some(b=>!branches.includes(b))) selectedBranches=selectedBranches.filter(b=>branches.includes(b));
  renderBranchFilters(branches);
  const warnings=data.warnings||[]; $('warnings').textContent=warnings.join(' '); $('warnings').classList.toggle('hidden',!warnings.length); render();
}
async function load() { update(await api('/api/drivers')); }
async function loadUsers() {
  const data=await api('/api/admin/users');
  $('userRows').innerHTML=data.users.map(u=>`<tr data-user-id="${escapeHtml(u.id)}"><td>${escapeHtml(u.email)}</td><td><select data-role><option value="admin" ${u.role==='admin'?'selected':''}>Admin</option><option value="dispatcher" ${u.role==='dispatcher'?'selected':''}>Dispatcher</option><option value="viewer" ${u.role==='viewer'?'selected':''}>Viewer</option><option value="super_admin" ${u.role==='super_admin'?'selected':''} disabled>Super Admin</option></select></td><td>${u.is_active?'Active':'Disabled'}</td><td>${new Date(u.created_at).toLocaleDateString()}</td><td><button class="secondary" data-reset>Send reset link</button> <button class="secondary" data-toggle>${u.is_active?'Disable':'Enable'}</button></td></tr>`).join('');
}
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();$('loginError').textContent='Signing in…';try{const result=await api('/api/login',{method:'POST',body:JSON.stringify({email:$('email').value,password:$('password').value})});currentUser=result.user;$('password').value='';showApp();await load();}catch(err){$('loginError').textContent=err.message;}});
$('forgotPasswordBtn').addEventListener('click',async()=>{const email=$('email').value.trim();if(!email){$('loginError').textContent='Enter your work email first.';return;}try{const result=await api('/api/password-reset-request',{method:'POST',body:JSON.stringify({email})});$('loginError').textContent=result.message;}catch(err){$('loginError').textContent=err.message;}});
$('resetForm').addEventListener('submit',async e=>{e.preventDefault();$('resetMessage').textContent='Saving…';try{await api('/api/password-reset-complete',{method:'POST',body:JSON.stringify({token:resetToken,password:$('newPassword').value})});$('resetMessage').textContent='Password updated. You can now sign in.';$('resetForm').classList.add('hidden');}catch(err){$('resetMessage').textContent=err.message;}});
$('extractBtn').addEventListener('click',()=>{ $('portalLoginPanel').classList.remove('hidden'); $('portalLoginError').textContent=''; $('portalUsername').value=''; $('portalPassword').value=''; $('portalUsername').focus(); });
$('cancelExtractBtn').addEventListener('click',()=>{ $('portalLoginPanel').classList.add('hidden'); $('portalPassword').value=''; });
$('portalLoginForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const btn=$('startExtractBtn'), username=$('portalUsername').value.trim(), password=$('portalPassword').value;
  btn.disabled=true; btn.textContent='Extracting…'; $('portalLoginError').textContent='Connecting to Dispatching and extracting drivers…';
  $('status').textContent='Extraction in progress…';
  try {
    const data=await api('/api/extract',{method:'POST',body:JSON.stringify({username,password})});
    update(data); $('status').textContent=`Extraction complete · ${data.count} driver record(s) saved.`;
    $('portalLoginPanel').classList.add('hidden'); $('portalLoginError').textContent='';
  } catch(err) {
    $('portalLoginError').textContent=err.message; $('status').textContent=`Extraction failed: ${err.message}`;
  } finally {
    $('portalPassword').value=''; btn.disabled=false; btn.textContent='Start Extraction';
  }
});
$('exportBtn').addEventListener('click',()=>{location.href='/api/export.csv';});
$('logoutBtn').addEventListener('click',async()=>{try{await api('/api/logout',{method:'POST',body:'{}'});}finally{currentUser=null;showLogin();}});
$('search').addEventListener('input',render); $('rampFilter').addEventListener('change',render);
$('branchFilter').addEventListener('change',e=>{if(e.target.matches('[data-branch-all]'))selectedBranches=e.target.checked?null:[];else if(e.target.matches('[data-branch]')){const boxes=[...$('branchFilter').querySelectorAll('[data-branch]')],checked=boxes.filter(x=>x.checked).map(x=>x.dataset.branch);selectedBranches=checked.length===boxes.length?null:checked;}const branches=[...new Set(allDrivers.map(d=>d.Branch).filter(Boolean))].sort();renderBranchFilters(branches);render();});
$('adminBtn').addEventListener('click',async()=>{ $('adminPanel').classList.remove('hidden');try{await loadUsers();$('adminMessage').textContent='';}catch(err){$('adminMessage').textContent=err.message;}});
$('closeAdminBtn').addEventListener('click',()=>$('adminPanel').classList.add('hidden'));
$('createUserForm').addEventListener('submit',async e=>{e.preventDefault();$('adminMessage').textContent='Creating user…';try{await api('/api/admin/users',{method:'POST',body:JSON.stringify({email:$('newUserEmail').value,role:$('newUserRole').value})});$('createUserForm').reset();$('adminMessage').textContent='User created. Password setup link sent by email.';await loadUsers();}catch(err){$('adminMessage').textContent=err.message;}});
$('userRows').addEventListener('change',async e=>{if(!e.target.matches('[data-role]'))return;const tr=e.target.closest('tr');try{await api('/api/admin/users/'+tr.dataset.userId,{method:'PATCH',body:JSON.stringify({role:e.target.value})});$('adminMessage').textContent='Role updated.';}catch(err){$('adminMessage').textContent=err.message;await loadUsers();}});
$('userRows').addEventListener('click',async e=>{const tr=e.target.closest('tr');if(!tr)return;try{if(e.target.matches('[data-reset]')){await api('/api/admin/users/'+tr.dataset.userId+'/reset-link',{method:'POST',body:'{}'});$('adminMessage').textContent='Password reset email sent.';}if(e.target.matches('[data-toggle]')){await api('/api/admin/users/'+tr.dataset.userId,{method:'PATCH',body:JSON.stringify({is_active:tr.querySelector('[data-toggle]').textContent==='Disable'?false:true})});await loadUsers();$('adminMessage').textContent='Account status updated.';}}catch(err){$('adminMessage').textContent=err.message;}});
(async()=>{if(resetToken){$('loginView').classList.add('hidden');$('appView').classList.add('hidden');$('resetView').classList.remove('hidden');return;}try{const s=await api('/api/session');if(s.authenticated){currentUser=s.user;showApp();await load();}else showLogin();}catch{showLogin();}})();
