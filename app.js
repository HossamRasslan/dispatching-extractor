const $ = id => document.getElementById(id);
let allDrivers = [];
let selectedBranches = null;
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
function normalizeDriverRamp(driver) {
  const carDetails = String(driver['Car Details'] || '');
  const rampDetails = String(driver['Ramp Details'] || '');
  if (carDetails.includes('Ⓡ')) return { ...driver, 'Has Ramp': 'Yes' };
  if (rampDetails.includes('♿') || (rampDetails.includes('سلم صعود') && !rampDetails.includes('بدون'))) {
    return { ...driver, 'Has Ramp': 'Yes' };
  }
  if (rampDetails.includes('بدون') || rampDetails.includes('لا يوجد') || rampDetails.includes('ليس لديها')) {
    return { ...driver, 'Has Ramp': 'No' };
  }
  return { ...driver, 'Has Ramp': driver['Has Ramp'] || 'Unknown' };
}

function renderBranchFilters(branches) {
  const menu=$('branchMenu');
  const allSelected=!selectedBranches || selectedBranches.length===branches.length;
  menu.innerHTML=`
    <label class="branch-choice all"><input type="checkbox" data-branch-all ${allSelected?'checked':''}> All branches</label>
    ${branches.map(branch=>`<label class="branch-choice"><input type="checkbox" data-branch="${escapeHtml(branch)}" ${allSelected || selectedBranches.includes(branch)?'checked':''}> ${escapeHtml(branch)}</label>`).join('')}
  `;
  const selectedCount=allSelected?branches.length:(selectedBranches||[]).length;
  $('branchDropdownButton').innerHTML=`${allSelected?'All branches':selectedCount===0?'No branches':selectedCount+' branch(es)'} <span aria-hidden="true">▾</span>`;
}
function render() {
  const q=$('search').value.toLowerCase(), ramp=$('rampFilter').value;
  const rows=allDrivers.filter(d =>
    (!selectedBranches || selectedBranches.includes(d.Branch)) &&
    (!ramp || d['Has Ramp']===ramp) &&
    (!q || Object.values(d).join(' ').toLowerCase().includes(q))
  );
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
    <td>${escapeHtml(d['Day Off']) || '—'}</td>
    <td>${escapeHtml(d.Branch) || '—'}</td>
  </tr>`).join('');
  $('visibleDriverCount').textContent=rows.length;
  $('empty').classList.toggle('hidden', rows.length>0);
}
function update(data) {
  allDrivers=(data.drivers||[]).map(normalizeDriverRamp);
  $('driverCount').textContent=allDrivers.length;
  $('rampCount').textContent=allDrivers.filter(d=>d['Has Ramp']==='Yes').length;
  $('lastExtract').textContent=data.extractedAt ? new Date(data.extractedAt).toLocaleString() : 'Never';
  const branches=[...new Set(allDrivers.map(d=>d.Branch).filter(Boolean))].sort();
  if (selectedBranches) selectedBranches=selectedBranches.filter(branch=>branches.includes(branch));
  if (selectedBranches && selectedBranches.length===branches.length) selectedBranches=null;
  renderBranchFilters(branches);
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
$('branchDropdownButton').addEventListener('click',()=>{
  const menu=$('branchMenu'), opening=menu.classList.contains('hidden');
  menu.classList.toggle('hidden',!opening);
  $('branchDropdownButton').setAttribute('aria-expanded',String(opening));
});
$('branchMenu').addEventListener('change',e=>{
  const branches=[...new Set(allDrivers.map(d=>d.Branch).filter(Boolean))].sort();
  if(e.target.matches('[data-branch-all]')) {
    selectedBranches=e.target.checked?null:[];
  } else if(e.target.matches('[data-branch]')) {
    const checked=[...$('branchMenu').querySelectorAll('[data-branch]:checked')].map(input=>input.dataset.branch);
    selectedBranches=checked.length===branches.length?null:checked;
  }
  renderBranchFilters(branches);
  render();
});
document.addEventListener('click',e=>{
  if(!$('branchDropdown').contains(e.target)) {
    $('branchMenu').classList.add('hidden');
    $('branchDropdownButton').setAttribute('aria-expanded','false');
  }
});

(async()=>{
  try {
    const session=await api('/api/session');
    if(session.authenticated) { currentUser=session.user; showApp(); await load(); }
    else showLogin();
  } catch { showLogin(); }
})();


function switchWorkspace(tab) {
  const driversSelected = tab === 'drivers';
  $('driversPage').hidden = !driversSelected;
  $('tripsPage').hidden = driversSelected;
  $('driversTab').setAttribute('aria-selected', String(driversSelected));
  $('tripsTab').setAttribute('aria-selected', String(!driversSelected));
  $('workspaceHeading').textContent = driversSelected ? 'Driver Availability' : 'Live Trips';
}
$('driversTab').addEventListener('click', () => switchWorkspace('drivers'));
$('tripsTab').addEventListener('click', () => switchWorkspace('trips'));
