const $ = id => document.getElementById(id);
let allDrivers = [];
async function api(url, options={}) { const response = await fetch(url, { credentials:'same-origin', headers:{'Content-Type':'application/json', ...(options.headers||{})}, ...options }); const data = await response.json().catch(()=>({})); if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`); return data; }
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function showLogin() { $('loginView').classList.remove('hidden'); $('appView').classList.add('hidden'); }
function showApp() { $('loginView').classList.add('hidden'); $('appView').classList.remove('hidden'); }
function render() {
  const q=$('search').value.toLowerCase(), branches=[...$('branchFilter').selectedOptions].map(o=>o.value), ramp=$('rampFilter').value;
  const rows=allDrivers.filter(d => (!branches.length || branches.includes(d.Branch)) && (!ramp || d['Has Ramp']===ramp) && (!q || Object.values(d).join(' ').toLowerCase().includes(q)));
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
    <td>${escapeHtml(d.Branch) || '—'}</td>
  </tr>`).join('');
  $('empty').classList.toggle('hidden', rows.length>0);
}
function update(data) {
  allDrivers=data.drivers||[]; $('driverCount').textContent=allDrivers.length; $('rampCount').textContent=allDrivers.filter(d=>d['Has Ramp']==='Yes').length;
  $('lastExtract').textContent=data.extractedAt ? new Date(data.extractedAt).toLocaleString() : 'Never';
  const branches=[...new Set(allDrivers.map(d=>d.Branch).filter(Boolean))].sort(); const selected=[...$('branchFilter').selectedOptions].map(o=>o.value);
  $('branchFilter').innerHTML=branches.map(b=>`<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
  for (const option of $('branchFilter').options) option.selected=selected.includes(option.value);
  const warnings=data.warnings||[]; $('warnings').textContent=warnings.join(' '); $('warnings').classList.toggle('hidden',!warnings.length); render();
}
async function load() { const data=await api('/api/drivers'); update(data); }
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();$('loginError').textContent='Signing in…';try{await api('/api/login',{method:'POST',body:JSON.stringify({password:$('password').value})});$('password').value='';showApp();await load();}catch(err){$('loginError').textContent=err.message;}});
$('extractBtn').addEventListener('click',async()=>{const btn=$('extractBtn');btn.disabled=true;btn.textContent='Extracting…';$('status').textContent='Launching secure browser and reading available driver records…';try{const data=await api('/api/extract',{method:'POST',body:'{}'});update(data);$('status').textContent=`Extraction complete · ${data.count} driver record(s) saved.`;}catch(err){$('status').textContent=`Extraction failed: ${err.message}`;}finally{btn.disabled=false;btn.textContent='↻ Extract Available Drivers';}});
$('exportBtn').addEventListener('click',()=>{window.location.href='/api/export.csv';});
$('logoutBtn').addEventListener('click',async()=>{try{await api('/api/logout',{method:'POST',body:'{}'});}finally{showLogin();}});
['search','branchFilter','rampFilter'].forEach(id=>$(id).addEventListener(id==='search'?'input':'change',render));
(async()=>{try{const s=await api('/api/session');if(s.authenticated){showApp();await load();}else showLogin();}catch{showLogin();}})();
