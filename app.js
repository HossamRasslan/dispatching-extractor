const $ = id => document.getElementById(id);
let allDrivers = [];
let selectedBranches = null;
let selectedRamps = null;
let selectedTripProvinces = null;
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
let tripEditorOriginal = null;
let tripEditorLoading = false;
const fieldMatch = (record, pattern) => {
  const key = Object.keys(record || {}).find(name => pattern.test(name));
  return key ? String(record[key] || '') : '';
};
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
  $('visibleTripCount').textContent=String(rows.length);
  $('tripHead').innerHTML='<tr>'+visibleTripHeaders.map(h=>'<th>'+escapeHtml(h.replace(/^Column (\d+)$/,'Additional field $1'))+'</th>').join('')+'<th>Details</th></tr>';
  $('tripRows').innerHTML=rows.map(trip=>{
    const originalIndex=allTrips.indexOf(trip);
    return '<tr data-trip-index="'+originalIndex+'">'+visibleTripHeaders.map(h=>'<td>'+escapeHtml(trip[h]||'—')+'</td>').join('')+'<td><button type="button" class="secondary trip-open" data-trip-index="'+originalIndex+'">View</button></td></tr>';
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
function populateTripFilters() {
  const provinces=[...new Set(allTrips.map(t=>fieldMatch(t,/province|governorate|المحافظة/i)).filter(Boolean))].sort();
  const statuses=[...new Set(allTrips.map(t=>fieldMatch(t,/status|الحالة/i)).filter(Boolean))].sort();
  if(selectedTripProvinces) selectedTripProvinces=selectedTripProvinces.filter(v=>provinces.includes(v));
  if(selectedTripStatuses) selectedTripStatuses=selectedTripStatuses.filter(v=>statuses.includes(v));
  if(selectedTripProvinces?.length===provinces.length) selectedTripProvinces=null;
  if(selectedTripStatuses?.length===statuses.length) selectedTripStatuses=null;
  renderTripCheckboxFilter('province',provinces);
  renderTripCheckboxFilter('status',statuses);
}
function normalizeText(value) {
  const text=String(value || '').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim().toLowerCase();
  return text==='select'?'':text;
}
function getPickupDate(trip) {
  const raw=fieldMatch(trip,/pick.?up.*date|pickup.*time|موعد.*استلام|تاريخ.*الاستلام/i).trim();
  const numeric=raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i);
  if(numeric){
    let hour=Number(numeric[4]||0);
    const meridiem=String(numeric[7]||'').toUpperCase();
    if(meridiem==='PM'&&hour<12)hour+=12;
    if(meridiem==='AM'&&hour===12)hour=0;
    const parsed=new Date(Number(numeric[3]),Number(numeric[2])-1,Number(numeric[1]),hour,Number(numeric[5]||0),Number(numeric[6]||0));
    return Number.isFinite(parsed.getTime())?parsed:null;
  }
  const parsed=Date.parse(raw);
  return Number.isFinite(parsed)?new Date(parsed):null;
}
function driverShiftCovers(driver,pickup) {
  if(!pickup)return false;
  const start=String(driver['Shift Start']||'').match(/(\d{1,2}):(\d{2})/);
  const end=String(driver['Shift End']||'').match(/(\d{1,2}):(\d{2})/);
  if(!start||!end)return false;
  const toMinutes=m=>Number(m[1])*60+Number(m[2]);
  const from=toMinutes(start),to=toMinutes(end),at=pickup.getHours()*60+pickup.getMinutes();
  const covered=from<=to?(at>=from&&at<=to):(at>=from||at<=to);
  if(!covered)return false;
  const dayNames=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
  const day=dayNames[pickup.getDay()];
  const arabicDays=['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
  const off=normalizeText(driver['Day Off']);
  if(off && (off===day || off.includes(day) || off.includes(normalizeText(arabicDays[pickup.getDay()]))))return false;
  return true;
}
function getSuggestedDrivers(trip) {
  const pickup=getPickupDate(trip);
  if(!pickup)return [];
  const fromArea=normalizeText(fieldMatch(trip,/from area|pickup area|pick.?up location|منطقة الاستلام|منطقة الصعود/i));
  const activeStatuses=new Set(['assigned','to customer','on the way','standby','at customer']);
  return allDrivers.filter(driver=>driver['Driver Name']&&driverShiftCovers(driver,pickup)).map(driver=>{
    const name=normalizeText(driver['Driver Name']);
    const sameTimeConflict=allTrips.some(other=>{
      if(other===trip)return false;
      const assigned=normalizeText(fieldMatch(other,/assigned driver|driver name|السائق/i));
      const status=normalizeText(fieldMatch(other,/ticket status|status|الحالة/i));
      const otherPickup=getPickupDate(other);
      return assigned===name && activeStatuses.has(status) && otherPickup &&
        otherPickup.toDateString()===pickup.toDateString() &&
        Math.abs(otherPickup.getTime()-pickup.getTime())<=60*60*1000;
    });
    const branch=normalizeText(driver.Branch);
    const branchMatch=!!(branch&&fromArea&&(fromArea.includes(branch)||branch.includes(fromArea)));
    return {...driver,_branchMatch:branchMatch,_sameTimeConflict:sameTimeConflict};
  }).filter(driver=>!driver._sameTimeConflict).sort((a,b)=>
    Number(b._branchMatch)-Number(a._branchMatch)||
    String(a['Driver Name']).localeCompare(String(b['Driver Name']))
  );
}
function setSelectOptions(select,values,placeholder,selectedValue='') {
  const unique=[...new Set((values||[]).map(v=>String(v||'').trim()).filter(Boolean))];
  select.innerHTML='<option value="">'+escapeHtml(placeholder)+'</option>'+
    unique.map(value=>'<option value="'+escapeHtml(value)+'">'+escapeHtml(value)+'</option>').join('');
  if(selectedValue && unique.includes(selectedValue))select.value=selectedValue;
}
function controlValue(snapshot,idPart) {
  const control=(snapshot?.controls||[]).find(item=>String(item.id||'').includes(idPart));
  return String(control?.value||'').trim();
}
function updateTripSaveButton() {
  const driver=$('allDriversSelect').value,car=$('carsListSelect').value,status=$('ticketStatusSelect').value;
  const changed=tripEditorOriginal && (
    normalizeText(driver)!==normalizeText(tripEditorOriginal.driver) ||
    normalizeText(car)!==normalizeText(tripEditorOriginal.car) ||
    normalizeText(status)!==normalizeText(tripEditorOriginal.status)
  );
  $('saveTripChangesBtn').disabled=!changed || tripEditorLoading;
}
async function loadTripCarOptions(driverName,clearSelection=true) {
  const trip=allTrips[Number($('tripDetailsModal').dataset.tripIndex)];
  const ticketId=trip&&fieldMatch(trip,/ticket.?id|ticket.?number|trip.?id/i);
  const carSelect=$('carsListSelect');
  carSelect.disabled=true;
  if(clearSelection)carSelect.innerHTML='<option value="">Loading Cars List for selected driver…</option>';
  $('tripInspectStatus').textContent='Loading the original Dispatching Cars List for '+driverName+'…';
  try{
    const result=await api('/api/trips/inspect',{method:'POST',body:JSON.stringify({ticketId,driverName})});
    const snapshot=result.detailsSnapshot;
    if(!result.openedDetails||!snapshot)throw new Error(result.detailsNavigationError||'Could not open the Dispatching Trip Details page.');
    const cars=snapshot.comboOptions?.Cars||[];
    const currentCar=controlValue(snapshot,'RadComboBox_Cars_Input');
    if(!cars.length)throw new Error('Dispatching did not return Cars List options for this driver.');
    const keepExistingCar=!clearSelection&&normalizeText(driverName)===normalizeText(tripEditorOriginal?.driver);
    setSelectOptions(carSelect,cars,'Select a car',keepExistingCar?currentCar:'');
    carSelect.disabled=false;
    $('tripInspectStatus').textContent=cars.length+' Cars List options loaded from Dispatching for '+driverName+'.';
  }catch(error){
    carSelect.innerHTML='<option value="">Cars List could not be loaded</option>';
    carSelect.disabled=true;
    $('tripInspectStatus').textContent='Cars List error: '+error.message;
  }
  updateTripSaveButton();
}
async function loadTripEditor(index) {
  const trip=allTrips[index];if(!trip)return;
  tripEditorLoading=true;
  $('tripDetailsModal').dataset.tripIndex=String(index);
  $('tripDetailsTitle').textContent='Trip '+(fieldMatch(trip,/ticket.?id|ticket.?number|trip.?id/i)||'details');
  $('tripDetailsBody').innerHTML=Object.entries(trip).filter(([k,v])=>k!=='__detailsUrl'&&String(v||'').trim()).map(([key,value])=>'<div class="trip-detail"><small>'+escapeHtml(key.replace(/^Column (\d+)$/,'Additional field $1'))+'</small><strong>'+escapeHtml(value)+'</strong></div>').join('');
  $('tripInspectStatus').textContent='Reading the original Ticket Details form from Dispatching…';
  $('tripInspectOutput').classList.add('hidden');
  $('saveTripChangesBtn').disabled=true;
  $('allDriversSelect').disabled=true;$('carsListSelect').disabled=true;$('ticketStatusSelect').disabled=true;
  $('driverChangeReason').value='';$('driverChangeReasonField').classList.add('hidden');
  $('carsListSelect').innerHTML='<option value="">Select a driver first</option>';
  $('tripDetailsModal').classList.remove('hidden');
  const ticketId=fieldMatch(trip,/ticket.?id|ticket.?number|trip.?id/i);
  try{
    const result=await api('/api/trips/inspect',{method:'POST',body:JSON.stringify({ticketId})});
    const snapshot=result.detailsSnapshot;
    if(!result.openedDetails||!snapshot)throw new Error(result.detailsNavigationError||'The original Ticket Details page was not reached.');
    const rawDriver=controlValue(snapshot,'RadComboBox_AllDrivers_Input');
    const rawCar=controlValue(snapshot,'RadComboBox_Cars_Input');
    const currentDriver=normalizeText(rawDriver)?rawDriver:'';
    const currentStatus=controlValue(snapshot,'RadComboBox_TicketStatus_Input');
    tripEditorOriginal={driver:rawDriver,car:rawCar,status:currentStatus};
    const candidates=getSuggestedDrivers(trip);
    const ranked=candidates.map((d,i)=>({name:String(d['Driver Name']).trim(),label:(i<5?'Recommended #'+(i+1)+' · ':'')+String(d['Driver Name']).trim()}));
    $('allDriversSelect').innerHTML='<option value="">Select an available driver</option>'+
      ranked.map(d=>'<option value="'+escapeHtml(d.name)+'">'+escapeHtml(d.label)+'</option>').join('')+
      (currentDriver&&!ranked.some(d=>normalizeText(d.name)===normalizeText(currentDriver))?'<option value="'+escapeHtml(currentDriver)+'">'+escapeHtml(currentDriver)+' · currently assigned</option>':'');
    $('allDriversSelect').value=currentDriver;
    $('allDriversSelect').disabled=!ranked.length&&!currentDriver;
    setSelectOptions($('ticketStatusSelect'),snapshot.comboOptions?.TicketStatus||[],'Select Ticket Status',currentStatus);
    $('ticketStatusSelect').disabled=!(snapshot.comboOptions?.TicketStatus||[]).length;
    $('driverSuggestionNote').textContent=candidates.length?
      candidates.length+' drivers cover the pickup shift. Same-time active assignments are excluded; the first five are ranked by branch match, then name.':
      'No driver recommendation: check the pickup date/time and refresh Driver Availability.';
    $('tripInspectStatus').textContent='Ticket Status and driver options loaded from Dispatching. Select a driver to load that driver’s Cars List.';
    $('allDriversSelect').disabled=false;
    if(currentDriver)await loadTripCarOptions(currentDriver,false);
  }catch(error){$('tripInspectStatus').textContent='Could not load assignment controls: '+error.message;}
  finally{tripEditorLoading=false;updateTripSaveButton();}
}
function openTripDetails(index) { loadTripEditor(index); }
async function loadTrips() {
  const button=$('refreshTripsBtn'); button.disabled=true; button.textContent='Loading…';
  $('tripsStatus').textContent='Reading the Trips List from Dispatching…';
  $('tripsWarnings').classList.add('hidden'); $('tripDiagnostics').classList.add('hidden');
  try {
    const data=await api('/api/trips/extract',{method:'POST',body:'{}'});
    allTrips=data.trips||[];
    tripHeaders=allTrips.length?Object.keys(allTrips[0]).filter(h=>h!=='__detailsUrl'):(data.diagnostics?.grid?.headers||[]);
    visibleTripHeaders=tripHeaders.filter(h=>allTrips.some(t=>String(t[h]??'').trim()!==''));
    tripDiagnostics=data.diagnostics||null;
    tripsLoadedAt=data.extractedAt||new Date().toISOString();
    populateTripFilters(); renderTrips();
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

$('inspectTripBtn')?.addEventListener('click',async()=>{
  await loadTripEditor(Number($('tripDetailsModal').dataset.tripIndex));
});
$('allDriversSelect').addEventListener('change',async()=>{
  const selected=$('allDriversSelect').value;
  $('driverChangeReasonField').classList.toggle('hidden',!selected||normalizeText(selected)===normalizeText(tripEditorOriginal?.driver));
  if(!selected){$('carsListSelect').disabled=true;$('carsListSelect').innerHTML='<option value="">Select a driver first</option>';updateTripSaveButton();return;}
  await loadTripCarOptions(selected,true);
});
['carsListSelect','ticketStatusSelect'].forEach(id=>$(id).addEventListener('change',updateTripSaveButton));
$('saveTripChangesBtn').addEventListener('click',async()=>{
  const trip=allTrips[Number($('tripDetailsModal').dataset.tripIndex)];
  const ticketId=trip&&fieldMatch(trip,/ticket.?id|ticket.?number|trip.?id/i);
  if(!trip||!tripEditorOriginal)return;
  const driver=$('allDriversSelect').value,car=$('carsListSelect').value,status=$('ticketStatusSelect').value;
  const driverChanged=normalizeText(driver)!==normalizeText(tripEditorOriginal.driver);
  if(driverChanged&&(!driver||!car)){$('tripInspectStatus').textContent='Select a driver and one of its Cars List options before saving.';return;}
  if(driverChanged&&!$('driverChangeReason').value.trim()){$('tripInspectStatus').textContent='Enter the reason for changing the driver.';return;}
  const changes={};
  if(driverChanged)changes.driver=driver;
  if(normalizeText(car)!==normalizeText(tripEditorOriginal.car))changes.car=car;
  if(normalizeText(status)!==normalizeText(tripEditorOriginal.status))changes.status=status;
  if(!Object.keys(changes).length){$('tripInspectStatus').textContent='No changes to save.';return;}
  const button=$('saveTripChangesBtn');button.disabled=true;button.textContent='Saving…';
  $('tripInspectStatus').textContent='Sending the staged changes to Dispatching…';
  try{
    const result=await api('/api/trips/save',{method:'POST',body:JSON.stringify({
      ticketId,changes,driverChangeReason:$('driverChangeReason').value.trim(),expected:tripEditorOriginal
    })});
    $('tripInspectStatus').textContent=result.verified?'Saved and verified in Dispatching.':'Save could not be verified.';
    if(result.verified){$('tripDetailsModal').classList.add('hidden');await loadTrips();}
  }catch(error){$('tripInspectStatus').textContent='Save failed: '+error.message;}
  finally{button.textContent='Save changes';updateTripSaveButton();}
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
  const values=[...new Set(allTrips.map(t=>fieldMatch(t,/province|governorate|المحافظة/i)).filter(Boolean))].sort();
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
