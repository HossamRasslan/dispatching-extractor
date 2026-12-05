const $ = id => document.getElementById(id);
let allDrivers = [];
let currentUser = null;

async function api(url, options={}) {
  const response = await fetch(url, { credentials:'same-origin', headers:{'Content-Type':'application/json', ...(options.headers||{})}, ...options });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function showLogin() { $('loginView').classList.remove('hidden'); $('appView').classList.add('hidden'); }
function showApp() { $('loginView').classList.add('hidden'); $('appView').classList.remove('hidden'); }
function renderBranchFilters(branches) {
  const select=$('branchFilter'), previous=select.value;
  select.innerHTML='<option value="">All branches</option>'+branches.map(b=>`<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
  if (branches.includes(previous)) select.value=previous;
}
function render() {
  const q=$('search').value.toLowerCase(), branch=$('branchFilter').value, ramp=$('rampFilter').value;
  const rows=allDrivers.filter(d => (!branch || d.Branch===branch) && (!ramp || d['Has Ramp']===ramp) && (!q || Object.values(d).join(' ').toLowerCase().includes(q)));
  $('driverRows').innerHTML=rows.map(d=>`<tr>
    <td><strong>${escapeHtml(d['Driver Name']) || '—'}</strong></td>
    <td>${escapeHtml(d['Phone Number']) || '—'}</td>
    <td>${escapeHtml(d['Car Details']) || '—'}</td>
    <td>${escapeHtml(d['Has Ramp']) || 'Unknown'}</td>
    <td>${escapeHtml(d['Ramp Details']) || '—'}</td>
    <td>${escapeHtml(d['Airport Permit']) || '—'}</td>
    <td>${escapeHtml(d['Car Airport Permit']) || '—'}</td>
    <td>${escapeHtml(d['Shift Start']) || '—'}</td>
    <td>${escapeHtml(d['Shift End']) || '—'}</td>
    <td>${escapeHtml(d.Branch) || '—'}</td></tr>`).join('');
  $('empty').classList.toggle('hidden', rows.length>0);
}
function update(data) {
  allDrivers=data.drivers||[];
  $('driverCount').textContent=allDrivers.length;
  $('rampCount').textContent=allDrivers.filter(d=>d['Has Ramp']==='Yes').length;
  $('lastExtract').textContent=data.extractedAt ? new Date(data.extractedAt).toLocaleString() : 'Never';
  renderBranchFilters([...new Set(allDrivers.map(d=>d.Branch).filter(Boolean))].sort());
  const warnings=data.warnings||[];
  $('warnings').textContent=warnings.join(' ');
  $('warnings').classList.toggle('hidden',!warnings.length);
  render();
}
async function load() { update(await api('/api/drivers')); }

$('loginForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const button=$('loginForm').querySelector('button[type=submit]');
  $('loginError').textContent='Signing in to Dispatching…';
  button.disabled=true;
  try {
    const result=await api('/api/login',{method:'POST',body:JSON.stringify({username:$('username').value.trim(),password:$('password').value})});
    currentUser=result.user;
    $('password').value='';
    showApp();
    await load();
  } catch(err) { $('loginError').textContent=err.message; }
  finally { button.disabled=false; }
});
$('extractBtn').addEventListener('click',async()=>{
  const btn=$('extractBtn'); btn.disabled=true; btn.textContent='Extracting…';
  $('status').textContent='Using your active Dispatching session to read available drivers…';
  try {
    const data=await api('/api/extract',{method:'POST',body:'{}'});
    update(data); $('status').textContent=`Extraction complete · ${data.count} driver record(s) saved.`;
  } catch(err) {
    $('status').textContent=`Extraction failed: ${err.message}`;
    if (/session has expired|sign in to Dispatching/i.test(err.message)) { currentUser=null; showLogin(); }
  } finally { btn.disabled=false; btn.textContent='↻ Extract Available Drivers'; }
});
$('exportBtn').addEventListener('click',()=>{location.href='/api/export.csv';});
$('logoutBtn').addEventListener('click',async()=>{
  try { await api('/api/logout',{method:'POST',body:'{}'}); }
  finally { currentUser=null; showLogin(); }
});
$('search').addEventListener('input',render);
$('rampFilter').addEventListener('change',render);
$('branchFilter').addEventListener('change',render);

(async()=>{
  try {
    const session=await api('/api/session');
    if(session.authenticated) { currentUser=session.user; showApp(); await load(); }
    else showLogin();
  } catch { showLogin(); }
})();
