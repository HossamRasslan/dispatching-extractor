const $ = id => document.getElementById(id);
let allDrivers = [];
let selectedBranches = null;
let selectedRamps = null;
let selectedTripProvinces = null;
let tripProvinceOptions = [];
let selectedTripStatuses = null;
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
  const q=$('search').value.toLowerCase();
  const rows=allDrivers.filter(d =>
    (!selectedBranches || selectedBranches.includes(d.Branch)) &&
    (!selectedRamps || selectedRamps.includes(d['Has Ramp'])) &&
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
  renderRampFilters();
  const warnings=data.warnings||[];
  $('warnings').textContent=warnings.join(' ');
  $('warnings').classList.toggle('hidden',!warnings.length);
  render();
}
document.addEventListener('click',e=>{
  [['rampDropdown','rampMenu','rampDropdownButton'],['tripProvinceDropdown','tripProvinceMenu','tripProvinceButton'],['tripStatusDropdown','tripStatusMenu','tripStatusButton']].forEach(([wrap,menu,button])=>{
    if($(wrap) && !$(wrap).contains(e.target)) { $(menu).classList.add('hidden'); $(button).setAttribute('aria-expanded','false'); }
  });
});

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
function renderRampFilters() {
  const values=['Yes','No','Unknown'];
  const selected=!selectedRamps || selectedRamps.length===values.length;
  $('rampMenu').innerHTML=`
    <label class="branch-choice all"><input type="checkbox" data-ramp-all ${selected?'checked':''}> All ramp options</label>
    ${values.map(v=>`<label class="branch-choice"><input type="checkbox" data-ramp="${v}" ${selected || selectedRamps.includes(v)?'checked':''}> ${v}</label>`).join('')}
  `;
  $('rampDropdownButton').innerHTML=`${selected?'Ramp: all':selectedRamps.length===0?'No ramp options':selectedRamps.length+' selected'} <span aria-hidden="true">▾</span>`;
}
$('rampDropdownButton').addEventListener('click',()=>{
  const menu=$('rampMenu'), opening=menu.classList.contains('hidden');
  menu.classList.toggle('hidden',!opening);
  $('rampDropdownButton').setAttribute('aria-expanded',String(opening));
});
$('rampMenu').addEventListener('change',e=>{
  const values=['Yes','No','Unknown'];
  if(e.target.matches('[data-ramp-all]')) selectedRamps=e.target.checked?null:[];
  else if(e.target.matches('[data-ramp]')) {
    selectedRamps=[...$('rampMenu').querySelectorAll('[data-ramp]:checked')].map(x=>x.dataset.ramp);
    if(selectedRamps.length===values.length) selectedRamps=null;
  }
  renderRampFilters(); render();
});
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


let allTrips = [];
let tripHeaders = [];
let visibleTripHeaders = [];
let tripDiagnostics = null;
let tripsLoadedAt = null;
const fieldMatch = (record, pattern) => {
  const key = Object.keys(record || {}).find(name => pattern.test(name));
  return key ? String(record[key] || '') : '';
};
function normalizeMatchText(value) {
  return String(value || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}
function tripDisplayValue(trip, key) {
  const value=String(trip[key] || '').trim();
  if (!/^assigned car$/i.test(key) || !value) return value || '—';
  const assignedDriver=fieldMatch(trip,/^assigned driver$/i).trim();
  if (!assignedDriver) return value;
  const carText=normalizeMatchText(value), driverText=normalizeMatchText(assignedDriver);
  // Dispatching sometimes fills the Assigned Car grid cell with the driver's name.
  // Resolve that value against the saved Driver Availability extract and display
  // the actual vehicle details instead.
  if (carText!==driverText && !carText.startsWith(driverText) && !driverText.startsWith(carText)) return value;
  let matches=allDrivers.filter(d=>normalizeMatchText(d['Driver Name'])===driverText);
  if (!matches.length) matches=allDrivers.filter(d=>{
    const name=normalizeMatchText(d['Driver Name']);
    return name && (name.startsWith(driverText) || driverText.startsWith(name));
  });
  matches=matches.filter(d=>String(d['Car Details']||'').trim());
  return matches.length===1 ? String(matches[0]['Car Details']).trim() : 'Vehicle not found in Driver Availability';
}
function renderTrips() {
  const q=$('tripSearch').value.trim().toLowerCase();
  const from=$('tripFrom').value ? new Date($('tripFrom').value).getTime() : null;
  const to=$('tripTo').value ? new Date($('tripTo').value).getTime() : null;
  const rows=allTrips.filter(trip=>{
    if(q && !Object.entries(trip).filter(([k])=>k!=='__detailsUrl').map(([,v])=>v).join(' ').toLowerCase().includes(q)) return false;
    const p=fieldMatch(trip,/province|governorate|المحافظة/i);
    const s=fieldMatch(trip,/status|الحالة/i);
    const pickup=fieldMatch(trip,/pick.?up.*date|pickup.*time|موعد.*استلام|تاريخ.*الاستلام/i);
    if(selectedTripProvinces && !selectedTripProvinces.includes(p)) return false;
    if(selectedTripStatuses && !selectedTripStatuses.includes(s)) return false;
    if(from || to) {
      const stamp=Date.parse(pickup);
      if(!Number.isFinite(stamp)) return false;
      if(from && stamp<from) return false;
      if(to && stamp>to) return false;
    }
    return true;
  });
  $('visibleTripCount').textContent=rows.length.toLocaleString();
  $('tripHead').innerHTML='<tr>'+visibleTripHeaders.map(h=>'<th>'+escapeHtml(h.replace(/^Column (\d+)$/,'Additional field $1'))+'</th>').join('')+'<th>Details</th></tr>';
  $('tripRows').innerHTML=rows.map(trip=>{
    const originalIndex=allTrips.indexOf(trip);
    return '<tr data-trip-index="'+originalIndex+'">'+visibleTripHeaders.map(h=>'<td>'+escapeHtml(tripDisplayValue(trip,h))+'</td>').join('')+'<td><button type="button" class="secondary trip-open" data-trip-index="'+originalIndex+'">View</button></td></tr>';
  }).join('');
  $('tripsEmpty').classList.toggle('hidden',rows.length>0);
  $('tripsEmpty').innerHTML=allTrips.length?'<strong>No matching trips</strong>Adjust the filters to see more results.':'<strong>No trips loaded</strong>Use “Load Trips” to read the current Trips List from Dispatching.';
  $('tripsStatus').textContent=tripsLoadedAt ? rows.length+' of '+allTrips.length+' trips · Read at '+new Date(tripsLoadedAt).toLocaleString() : 'Trips have not been loaded yet.';
}
function renderTripCheckboxFilter(kind, values) {
  const province=kind==='province';
  const menu=$(province?'tripProvinceMenu':'tripStatusMenu');
  const button=$(province?'tripProvinceButton':'tripStatusButton');
  const selectedValues=province?selectedTripProvinces:selectedTripStatuses;
  const allSelected=!selectedValues || selectedValues.length===values.length;
  const label=province?'provinces':'statuses';
  const key=province?'province':'status';
  menu.innerHTML=`
    <label class="branch-choice all"><input type="checkbox" data-trip-all="${key}" ${allSelected?'checked':''}> All ${label}</label>
    ${values.map(v=>`<label class="branch-choice"><input type="checkbox" data-trip-value="${key}" value="${escapeHtml(v)}" ${allSelected || selectedValues.includes(v)?'checked':''}> ${escapeHtml(v)}</label>`).join('')}
  `;
  const count=allSelected?values.length:(selectedValues||[]).length;
  button.innerHTML=`${allSelected?'All '+label:count===0?'None selected':count+' selected'} <span aria-hidden="true">▾</span>`;
}
function populateTripFilters(portalProvinces = []) {
  tripProvinceOptions=[...new Set([...(portalProvinces||[]),...allTrips.map(t=>fieldMatch(t,/province|governorate|المحافظة/i)).filter(Boolean)])].sort();
  const provinces=tripProvinceOptions;
  const statuses=[...new Set(allTrips.map(t=>fieldMatch(t,/status|الحالة/i)).filter(Boolean))].sort();
  if(selectedTripProvinces) selectedTripProvinces=selectedTripProvinces.filter(v=>provinces.includes(v));
  if(selectedTripStatuses) selectedTripStatuses=selectedTripStatuses.filter(v=>statuses.includes(v));
  if(selectedTripProvinces?.length===provinces.length) selectedTripProvinces=null;
  if(selectedTripStatuses?.length===statuses.length) selectedTripStatuses=null;
  renderTripCheckboxFilter('province',provinces);
  renderTripCheckboxFilter('status',statuses);
}
async function loadTripPortalOptions(index) {
  const trip=allTrips[index];
  const ticketId=trip&&fieldMatch(trip,/ticket.?id|ticket.?number|trip.?id/i);
  if(!ticketId) return;
  const status=$('tripInspectStatus'),output=$('tripInspectOutput');
  status.textContent='Loading driver and car options from Dispatching…';
  try {
    const result=await api('/api/trips/inspect',{method:'POST',body:JSON.stringify({ticketId})});
    const snapshot=result.detailsSnapshot;
    if(!result.openedDetails || !snapshot || !/\/AGM\/181\/Tickets\/Details\//i.test(snapshot.url||'')) {
      throw new Error(result.detailsNavigationError||'Could not read the real Dispatching Ticket Details page.');
    }
    const options=snapshot.comboOptions||{};
    const portalCars=options.Cars||[];
    const portalDrivers=options.AllDrivers||[];
    const portalStatuses=options.TicketStatus||[];
    const cancelReasons=options.CancellationReason||options.CancellationReasons||[];
    const cancelSelect=$('cancellationReasonSelect');
    if(cancelSelect && cancelReasons.length){
      cancelSelect.innerHTML='<option value="">Select a reason</option>'+cancelReasons.map(value=>'<option value="'+escapeHtml(value)+'">'+escapeHtml(value)+'</option>').join('');
      cancelSelect.disabled=false;cancelSelect.dataset.source='dispatching';cancelSelect.dataset.originalValue=cancelSelect.value;
    }
    const carSelect=$('carsListSelect');
    if(carSelect && portalCars.length) {
      carSelect.innerHTML='<option value="">Select a car</option>'+portalCars.map(value=>'<option value="'+escapeHtml(value)+'">'+escapeHtml(value)+'</option>').join('');
      carSelect.disabled=false;
      carSelect.dataset.source='dispatching';
      carSelect.dataset.originalValue=carSelect.value;
    }
    const driverSelect=$('allDriversSelect');
    if(driverSelect && portalDrivers.length) {
      driverSelect.innerHTML='<option value="">Select a driver</option>'+portalDrivers.map(value=>'<option value="'+escapeHtml(value)+'">'+escapeHtml(value)+'</option>').join('');
      driverSelect.disabled=false;
      driverSelect.dataset.source='dispatching';
      driverSelect.dataset.originalValue=driverSelect.value;
    }
    const statusSelect=$('ticketStatusSelect');
    if(statusSelect && portalStatuses.length) {
      statusSelect.innerHTML=portalStatuses.map(value=>'<option value="'+escapeHtml(value)+'" '+(/^opened$/i.test(value)?'selected':'')+'>'+escapeHtml(value)+'</option>').join('');
      statusSelect.disabled=false;
      statusSelect.dataset.source='dispatching';
      statusSelect.dataset.originalValue=statusSelect.value;
    }
    const assignedDriver=fieldMatch(trip,/^assigned driver$/i).trim();
    const assignedCar=fieldMatch(trip,/^assigned car$/i).trim();
    const currentStatus=fieldMatch(trip,/^ticket status$|^status$/i).trim();
    if(driverSelect && assignedDriver && [...driverSelect.options].some(o=>o.value===assignedDriver)){driverSelect.value=assignedDriver;driverSelect.dataset.originalValue=assignedDriver;}
    if(statusSelect && currentStatus && [...statusSelect.options].some(o=>o.value===currentStatus)){statusSelect.value=currentStatus;statusSelect.dataset.originalValue=currentStatus;}
    if(carSelect && assignedCar && [...carSelect.options].some(o=>o.value===assignedCar)){carSelect.value=assignedCar;carSelect.dataset.originalValue=assignedCar;}
    const saveButton=$('saveTripChangesBtn');
    if(saveButton) { saveButton.disabled=true; saveButton.dataset.ticketId=String(ticketId); saveButton.textContent='Save changes'; }
    output.textContent=JSON.stringify({ticketId,detailsUrl:snapshot.url,carOptions:portalCars,driverOptions:portalDrivers.length,statusOptions:portalStatuses,cancellationReasons:cancelReasons},null,2);
    output.classList.remove('hidden');
    status.textContent='Dispatching options loaded. No changes were made.';
  } catch(error) {
    status.textContent='Could not load Dispatching options: '+error.message;
  }
}
function openTripDetails(index) {
  const trip=allTrips[index]; if(!trip) return;
  $('tripDetailsTitle').textContent='Trip '+(fieldMatch(trip,/ticket.?id|ticket.?number|trip.?id/i)||'details');
  $('tripDetailsBody').innerHTML=Object.entries(trip).filter(([k,v])=>k!=='__detailsUrl' && k!=='Column 18' && String(v||'').trim()).map(([key,value])=>'<div class="trip-detail"><small>'+escapeHtml(key.replace(/^Column (\d+)$/,'Additional field $1'))+'</small><strong>'+escapeHtml(tripDisplayValue(trip,key))+'</strong></div>').join('');
  const driverSelect=$('allDriversSelect');
  if(driverSelect){
    const drivers=[...new Map(allDrivers.filter(d=>d['Driver Name']).map(d=>[String(d['Driver Name']).trim(),d])).values()];
    driverSelect.innerHTML='<option value="">Select a driver</option>'+drivers.map(d=>'<option>'+escapeHtml(d['Driver Name'])+'</option>').join('');
  }
  const carSelect=$('carsListSelect');
  if(carSelect){
    const cars=[...new Set(allDrivers.map(d=>String(d['Car Details']||'').trim()).filter(Boolean))].sort();
    carSelect.innerHTML='<option value="">Select a car</option>'+cars.map(car=>'<option>'+escapeHtml(car)+'</option>').join('');
  }
  const statusSelect=$('ticketStatusSelect');
  if(statusSelect){
    const statuses=[...new Set(allTrips.map(t=>fieldMatch(t,/status|الحالة/i)).filter(Boolean))].sort();
    statusSelect.innerHTML='<option value="">Select a status</option>'+statuses.map(status=>'<option>'+escapeHtml(status)+'</option>').join('');
  }
  const cancelSelect=$('cancellationReasonSelect'); if(cancelSelect){cancelSelect.innerHTML='<option value="">Select a reason</option>';cancelSelect.disabled=true;}
  const saveButton=$('saveTripChangesBtn'); if(saveButton){saveButton.disabled=true;saveButton.dataset.ticketId='';}
  ['allDriversSelect','carsListSelect','ticketStatusSelect'].forEach(id=>{const el=$(id);if(el)el.dataset.originalValue='';});
  $('tripDetailsModal').dataset.tripIndex=String(index); $('tripInspectStatus').textContent=''; $('tripInspectOutput').classList.add('hidden'); $('tripDetailsModal').classList.remove('hidden');
  if(driverSelect) driverSelect.disabled=true;
  if(carSelect) carSelect.disabled=true;
  if(statusSelect) statusSelect.disabled=true;
  loadTripPortalOptions(index);
  ['allDriversSelect','carsListSelect','ticketStatusSelect','cancellationReasonSelect'].forEach(id=>$(id)?.addEventListener('change',updateTripSaveState,{once:false}));
}
function updateTripSaveState(){
  const button=$('saveTripChangesBtn'); if(!button?.dataset.ticketId)return;
  const changed=['allDriversSelect','carsListSelect','ticketStatusSelect','cancellationReasonSelect'].some(id=>{const el=$(id);return el&&!el.disabled&&el.value!==el.dataset.originalValue;});
  button.disabled=!changed;
  button.textContent=changed?'Save changes':'No changes';
}
async function loadTrips() {
  const button=$('refreshTripsBtn'); button.disabled=true; button.textContent='Loading…';
  $('tripsStatus').textContent='Reading the Trips List from Dispatching…';
  $('tripsWarnings').classList.add('hidden'); $('tripDiagnostics').classList.add('hidden');
  try {
    const data=await api('/api/trips/extract',{method:'POST',body:'{}'});
    allTrips=(data.trips||[]).map(trip=>{const clean={...trip};delete clean['Column 18'];return clean;});
    tripHeaders=allTrips.length?Object.keys(allTrips[0]).filter(h=>h!=='__detailsUrl' && h!=='Column 18'):(data.diagnostics?.grid?.headers||[]).filter(h=>h!=='Column 18');
    visibleTripHeaders=tripHeaders.filter(h=>allTrips.some(t=>String(t[h]??'').trim()!==''));
    tripDiagnostics=data.diagnostics||null;
    tripsLoadedAt=data.extractedAt||new Date().toISOString();
    populateTripFilters(data.provinces||[]); renderTrips();
    const warnings=data.warnings||[];
    $('tripsWarnings').textContent=warnings.join(' ');
    $('tripsWarnings').classList.toggle('hidden',!warnings.length);
    if(!allTrips.length && tripDiagnostics) {
      $('tripDiagnostics').textContent='Diagnostics: '+JSON.stringify(tripDiagnostics,null,2);
      $('tripDiagnostics').classList.remove('hidden');
    }
  } catch(err) {
    $('tripsStatus').textContent='Could not load trips: '+err.message;
    if(/session has expired|sign in to Dispatching/i.test(err.message)){currentUser=null;showLogin();}
  } finally {button.disabled=false;button.textContent='↻ Load Trips';}
}

$('saveTripChangesBtn')?.addEventListener('click',async()=>{
  const button=$('saveTripChangesBtn');
  const payload={ticketId:button.dataset.ticketId};
  [['allDriversSelect','driver'],['carsListSelect','car'],['ticketStatusSelect','status'],['cancellationReasonSelect','cancellationReason']].forEach(([id,key])=>{const el=$(id);if(el&&!el.disabled&&el.value&&el.value!==el.dataset.originalValue)payload[key]=el.value;});
  if(!payload.ticketId||Object.keys(payload).length===1)return;
  button.disabled=true;button.textContent='Saving…';$('tripInspectStatus').textContent='Applying changes to Dispatching and verifying…';
  try{
    const result=await api('/api/trips/save',{method:'POST',body:JSON.stringify(payload)});
    $('tripInspectStatus').textContent=result.verified?'Saved and verified in Dispatching.':'Save sent, but verification was inconclusive: '+(result.message||'');
    if(result.verified){button.textContent='Saved';['allDriversSelect','carsListSelect','ticketStatusSelect','cancellationReasonSelect'].forEach(id=>{const el=$(id);if(el)el.dataset.originalValue=el.value;});}
    else {button.textContent='Save changes';button.disabled=false;}
  }catch(error){$('tripInspectStatus').textContent='Save failed: '+error.message;button.textContent='Save changes';button.disabled=false;}
});

$('inspectTripBtn')?.addEventListener('click',async()=>{
  const trip=allTrips[Number($('tripDetailsModal').dataset.tripIndex)];
  const ticketId=trip&&fieldMatch(trip,/ticket.?id|ticket.?number|trip.?id/i);
  const button=$('inspectTripBtn'),status=$('tripInspectStatus'),output=$('tripInspectOutput');
  if(!ticketId){status.textContent='Ticket ID was not found for this trip.';return;}
  button.disabled=true;status.textContent='Reading controls from Dispatching…';output.classList.add('hidden');
  try{const result=await api('/api/trips/inspect',{method:'POST',body:JSON.stringify({ticketId})});output.textContent=JSON.stringify(result,null,2);output.classList.remove('hidden');status.textContent=result.found?'Inspection completed. No changes were made.':'Trip not found in Dispatching.';}
  catch(error){status.textContent='Inspection failed: '+error.message;}
  finally{button.disabled=false;}
});

$('refreshTripsBtn').addEventListener('click',loadTrips);
['tripSearch','tripFrom','tripTo'].forEach(id=>$(id).addEventListener(id==='tripSearch'?'input':'change',renderTrips));
function toggleTripMenu(kind) {
  const province=kind==='province';
  const menu=$(province?'tripProvinceMenu':'tripStatusMenu');
  const button=$(province?'tripProvinceButton':'tripStatusButton');
  const opening=menu.classList.contains('hidden');
  menu.classList.toggle('hidden',!opening);
  button.setAttribute('aria-expanded',String(opening));
}
$('tripProvinceButton').addEventListener('click',()=>toggleTripMenu('province'));
$('tripStatusButton').addEventListener('click',()=>toggleTripMenu('status'));
$('tripProvinceMenu').addEventListener('change',e=>{
  const values=tripProvinceOptions;
  if(e.target.matches('[data-trip-all="province"]')) selectedTripProvinces=e.target.checked?null:[];
  else if(e.target.matches('[data-trip-value="province"]')) {
    selectedTripProvinces=[...$('tripProvinceMenu').querySelectorAll('[data-trip-value="province"]:checked')].map(x=>x.value);
    if(selectedTripProvinces.length===values.length) selectedTripProvinces=null;
  }
  renderTripCheckboxFilter('province',values); renderTrips();
});
$('tripStatusMenu').addEventListener('change',e=>{
  const values=[...new Set(allTrips.map(t=>fieldMatch(t,/status|الحالة/i)).filter(Boolean))].sort();
  if(e.target.matches('[data-trip-all="status"]')) selectedTripStatuses=e.target.checked?null:[];
  else if(e.target.matches('[data-trip-value="status"]')) {
    selectedTripStatuses=[...$('tripStatusMenu').querySelectorAll('[data-trip-value="status"]:checked')].map(x=>x.value);
    if(selectedTripStatuses.length===values.length) selectedTripStatuses=null;
  }
  renderTripCheckboxFilter('status',values); renderTrips();
});
$('tripRows').addEventListener('click',e=>{
  const button=e.target.closest('[data-trip-index]');
  if(button) openTripDetails(Number(button.dataset.tripIndex));
});
$('closeTripDetails').addEventListener('click',()=>$('tripDetailsModal').classList.add('hidden'));
$('tripDetailsModal').addEventListener('click',e=>{if(e.target===$('tripDetailsModal'))$('tripDetailsModal').classList.add('hidden');});
