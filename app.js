// Practice is fail-closed: never access production storage, auth or database client.
const PRACTICE_MODE=new URLSearchParams(location.search).has('practice');
const PRACTICE_ROOM=PRACTICE_MODE?(()=>{const raw=new URLSearchParams(location.search).get('practice');if(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw||''))return raw.toLowerCase();const id=crypto.randomUUID(),u=new URL(location.href);u.searchParams.set('practice',id);history.replaceState(null,'',u);return id;})():'';
const PRACTICE_CODES={admin:'2468','operator:A':'2461','operator:B':'2462','operator:C':'2463'};
const storageScope=PRACTICE_MODE?'ekiden_practice_v1_'+PRACTICE_ROOM:'ekiden_timer_v14';
const STORAGE_KEY=storageScope+'_state',QUEUE_KEY=storageScope+'_queue',DEVICE_KEY=storageScope+'_device';
const ROOT_PATH = (window.EKIDEN_APP_OPTIONS && window.EKIDEN_APP_OPTIONS.rootPath) || 'ekidenTimerV02';
const PASSAGE_WINDOW_MS = 2500;
const SPREAD_WARNING_MS = 500;
const LOCK_STALE_MS = 90000;
const HEARTBEAT_MS = 20000;
const DEFAULT_NOTICE = '開会式は、体育館で10時からとなっています。参加者は、5分前にはお集まりください。';
const DEFAULT_CODES = { admin:'1234' };
const APP_VERSION='1.1.25';
const weakRolePin=code=>!/^\d{4}$/.test(code)||code==='1234'||/^(\d)\1{3}$/.test(code);
const TEAM_COLORS={
  1:'#FA927E',2:'#78C7FC',3:'#F8CC76',4:'#9EE6B4',5:'#C1A6F9',
  6:'#F6AAD2',7:'#88E2DB',8:'#F3B180',9:'#A5BDF3',10:'#D2E58A'
};
function defaultTeamColor(no){const n=Number(String(no).replace(/[^0-9.-]/g,''));if(!Number.isFinite(n)||n<=0)return '#DCE8F1';return TEAM_COLORS[((Math.floor(n)-1)%10)+1]||'#DCE8F1';}
function validTeamColor(value){return typeof value==='string'&&/^#[0-9a-fA-F]{6}$/.test(value);}
function teamColor(no){const color=state.settings?.teamColors?.[String(no)];return validTeamColor(color)?color.toUpperCase():defaultTeamColor(no);}
function teamInk(no){const c=teamColor(no);const rgb=[1,3,5].map(i=>{const v=parseInt(c.slice(i,i+2),16)/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});return (.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2])>.179?'#000000':'#FFFFFF';}
function teamColorControl(no){return `<div class="team-color-control"><label>チームカラー <input type="color" aria-label="チーム${esc(no)}の色" data-team-color="${esc(no)}" value="${teamColor(no)}"></label><code>${teamColor(no)}</code><button type="button" class="tiny-btn" data-reset-team-color="${esc(no)}">標準色に戻す</button></div>`;}
function saveTeamColor(no,color){if(currentSession?.role!=='admin'||!getTeam(no))return;if(color!==null&&!validTeamColor(color))return;const colors={...(state.settings?.teamColors||{})};if(color===null)delete colors[String(no)];else colors[String(no)]=color.toUpperCase();queueWrite('settings',{...state.settings,teamColors:colors});toast('チームカラーを保存しました');}
function bindTeamColorControls(el){el.querySelectorAll('[data-team-color]').forEach(input=>input.addEventListener('change',()=>saveTeamColor(input.dataset.teamColor,input.value)));el.querySelectorAll('[data-reset-team-color]').forEach(btn=>btn.addEventListener('click',()=>saveTeamColor(btn.dataset.resetTeamColor,null)));}
function teamColorMark(no,extra=''){return `<span class="team-color-mark ${extra}" style="--team-color:${teamColor(no)}" aria-hidden="true"></span>`;}

const FUNRUN_ANIMALS={
  cheetah:{label:'チーター',file:'assets/medals/cheetah.png',footerBg:'#FAE3AD',accent:'#F0A000'},
  kangaroo:{label:'カンガルー',file:'assets/medals/kangaroo.png',footerBg:'#FFF1B8',accent:'#F0A000'},
  mouse:{label:'ネズミ',file:'assets/medals/mouse.png',footerBg:'#F9C4CD',accent:'#F02B59'},
  panda:{label:'パンダ',file:'assets/medals/panda.png',footerBg:'#CEECB8',accent:'#2AA617'},
  bear:{label:'クマ',file:'assets/medals/bear.png',footerBg:'#F0CDAD',accent:'#EA7D2E'},
  penguin:{label:'ペンギン',file:'assets/medals/penguin.png',footerBg:'#D5C1F2',accent:'#7D43DD'},
  dolphin:{label:'イルカ',file:'assets/medals/dolphin.png',footerBg:'#D7F3FF',accent:'#1598E3'},
  zebra:{label:'シマウマ',file:'assets/medals/zebra.png',footerBg:'#F1E1B4',accent:'#D7AA23'}
};
const FUNRUN_ANIMAL_KEYS=Object.keys(FUNRUN_ANIMALS);
function funRunAnimalKey(v){return FUNRUN_ANIMALS[v]?v:'cheetah';}
function funRunAnimalInfo(v){return FUNRUN_ANIMALS[funRunAnimalKey(v)];}
function funRunCategoryHiragana(v){return ({'未就学':'みしゅうがく','小学生':'しょうがくせい','中学生':'ちゅうがくせい','高校生':'こうこうせい','一般':'いっぱん'})[v]||String(v||'').replace(/歳/g,'さい');}


let practiceClient=null,practiceConnected=false,practiceRevision=-1,practiceFlushing=false,practiceReading=false,practiceConnecting=false,practicePollTimer=null;
let currentScreen = 'top';
let currentOperator = null;
let currentTeamNo = null;
let currentSession = null;
let csvPending = null;
let serverOffsetMs = 0;
let supabaseMode = false;
let supabaseReady = false;
let supabaseConnected = false;
let sb = null;
let supabaseUserId = null;
let realtimeChannel = null;
let publicStateRevision = 0;
let privateTeamCodes = {};
let serverTimeTimer = null;
let heartbeatTimer = null;
let selectedArchiveId = null;
let teamEditContext = {applicationId:null,teamNo:null};
let teamManagementDirty = false;
let pendingDeletedTeamNos = new Set();
let pendingDeletedApplicationIds = new Set();
let state = loadLocalState();
let pendingQueue = loadQueue();

function freshState(){
  return {
    meta:{ raceStatus:'before', startAt:null, finishAt:null, notice:DEFAULT_NOTICE, version:100, eventId:'legacy-current', eventYear:null },
    settings:{ eventName:'大豊学園駅伝大会', eventDate:'', entryDeadline:'', venue:'大豊学園', contact:'大会事務局', assemblyTime:'', ekidenEntryEnabled:true, entryOpen:true, funRunEnabled:true, funRunEntryOpen:true, funRunTitle:'ファンラン', funRunCertificateTitle:'がんばったで賞', legCount:15, legDistances:{}, teamColors:{}, certificate:{ organizerName:'', issuerName:'大会実行委員長', sealMode:'text', sealText:'大豊学園', sealImagePath:'', recordRanks:{overall:false,gender:false,category:false}, templates:{teamAward:'',teamRecordAward:'',individualAward:'',recordCertificate:'',funRunAward:''} }, production:{codesConfirmed:false,lastBackupAt:null} },
    applications:{},
    participants:{},
    funRunEntries:{},
    teams:{},
    officialMeasurements:{},
    teamMeasurements:{},
    adoptions:{},
    overrides:{},
    credentials:{ adminHash:'', operatorHashes:{} },
    locks:{ operators:{}, teams:{} },
    notices:{},
    awards:{ teamTopN:3, overallFastest:true, genderAwards:true, ageGroupAwards:true, ageGenderAwards:false, formalResultsPublished:false, individualAwardsPublished:false },
    eventArchives:{}
  };
}
function normalizeState(raw){
  const f=freshState();
  const r=raw||{};
  return {
    meta:{...f.meta,...(r.meta||{})},
    settings:{...f.settings,...(r.settings||{})},
    applications:r.applications||{},
    participants:r.participants||{},
    funRunEntries:r.funRunEntries||{},
    teams:r.teams||{},
    officialMeasurements:r.officialMeasurements||{},
    teamMeasurements:r.teamMeasurements||{},
    adoptions:r.adoptions||{},
    overrides:r.overrides||{},
    credentials:{...f.credentials,...(r.credentials||{}),operatorHashes:{...(r.credentials?.operatorHashes||{})}},
    locks:{operators:{...(r.locks?.operators||{})},teams:{...(r.locks?.teams||{})}},
    notices:r.notices||{},
    awards:{...f.awards,...(r.awards||{})},
    eventArchives:r.eventArchives||{}
  };
}
function loadLocalState(){
  try{const raw=localStorage.getItem(STORAGE_KEY);return raw?normalizeState(JSON.parse(raw)):(PRACTICE_MODE?practiceSeedState():freshState());}catch{return PRACTICE_MODE?practiceSeedState():freshState();}
}
function saveLocalSnapshot(){
  localStorage.setItem(STORAGE_KEY,JSON.stringify(state));
  window.dispatchEvent(new CustomEvent('ekiden-local-change'));
}
function loadQueue(){
  try{return JSON.parse(localStorage.getItem(QUEUE_KEY)||'[]');}catch{return [];}
}
function saveQueue(){localStorage.setItem(QUEUE_KEY,JSON.stringify(pendingQueue)); renderSyncStatus();}
function getDeviceId(){
  let id=localStorage.getItem(DEVICE_KEY);
  if(!id){id='d_'+cryptoRandom(18);localStorage.setItem(DEVICE_KEY,id);} return id;
}
const DEVICE_ID=getDeviceId();

function cryptoRandom(len=12){
  const a=new Uint8Array(len); crypto.getRandomValues(a); return [...a].map(x=>(x%36).toString(36)).join('');
}
function makeId(prefix='x'){return `${prefix}_${syncedNow()}_${cryptoRandom(8)}`;}
function syncedNow(){return Date.now()+serverOffsetMs;}
function fmtClock(ms){
  if(ms==null||ms<0)return '00:00:00.00';
  const cs=Math.floor(ms/10)%100,s=Math.floor(ms/1000)%60,m=Math.floor(ms/60000)%60,h=Math.floor(ms/3600000);
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(cs).padStart(2,'0')}`;
}
function fmtTimeOfDay(ts){
  if(!ts)return '---';
  const d=new Date(ts); return d.toLocaleTimeString('ja-JP',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'})+'.'+String(Math.floor(d.getMilliseconds()/10)).padStart(2,'0');
}
function parseTimeOfDay(text,baseTs){
  const m=String(text||'').trim().match(/^(\d{1,2}):(\d{2}):(\d{2})(?:[.:](\d{1,3}))?$/); if(!m)return null;
  const d=new Date(baseTs||Date.now()); d.setHours(Number(m[1]),Number(m[2]),Number(m[3]),Number(String(m[4]||'0').padEnd(3,'0'))); return d.getTime();
}
function esc(s=''){return String(s).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));}
function toast(msg){const el=document.getElementById('toast');el.textContent=msg;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),1900);}
function teamKey(v){return String(v).trim().replace(/[.#$\/[\]]/g,'_');}
function teamList(){return Object.values(state.teams||{}).sort((a,b)=>naturalCompare(a.teamNo,b.teamNo));}
function naturalCompare(a,b){return String(a).localeCompare(String(b),'ja',{numeric:true,sensitivity:'base'});}
function getTeam(no){return state.teams[teamKey(no)]||teamList().find(t=>String(t.teamNo)===String(no));}
function statusLabel(){return state.meta.raceStatus==='running'?'計測中':state.meta.raceStatus==='finished'?'終了':'開始前';}
function getLegCount(){const n=Number(state.settings?.legCount||15);return Math.max(1,Math.min(30,Number.isFinite(n)?Math.round(n):15));}
function getLegDistance(leg){
  const raw=state.settings?.legDistances?.[String(leg)];const n=Number(raw);return Number.isFinite(n)&&n>0?n:null;
}
function formatDistanceKm(v){const n=Number(v);if(!Number.isFinite(n)||n<=0)return '';return `${Number(n.toFixed(3))}km`;}
function legDistanceLabel(leg){const d=getLegDistance(leg);return d?formatDistanceKm(d):'';}
function legLabel(leg){const d=legDistanceLabel(leg);return `第${leg}区間${d?`（${d}）`:''}`;}
function courseDistanceSummary(){
  const count=getLegCount(),vals=Array.from({length:count},(_,i)=>getLegDistance(i+1)),set=vals.filter(v=>v!=null),total=set.reduce((a,b)=>a+b,0);
  return {count,setCount:set.length,total,complete:set.length===count&&count>0};
}

// ---------- Annual event management ----------
function inferredEventYear(settings=state.settings){
  const date=String(settings?.eventDate||'');const m=date.match(/^(\d{4})-/);if(m)return Number(m[1]);
  const n=String(settings?.eventName||'').match(/(20\d{2})/);if(n)return Number(n[1]);
  return new Date().getFullYear();
}
function currentEventId(){return String(state.meta?.eventId||'legacy-current');}
function currentEventYear(){const n=Number(state.meta?.eventYear);return Number.isFinite(n)&&n>0?n:inferredEventYear();}
function eventArchiveList(){return Object.values(state.eventArchives||{}).filter(Boolean).sort((a,b)=>(Number(b.year)||0)-(Number(a.year)||0)||(b.archivedAt||0)-(a.archivedAt||0));}
function cleanArchiveApplications(apps){
  const out=structuredClone(apps||{});Object.values(out).forEach(a=>{if(a&&typeof a==='object')delete a.issuedAccessCode;});return out;
}
function currentResultSummary(){
  return {
    teamResults:formalTeamResults().map(r=>({rank:r.rank,teamNo:String(r.team.teamNo),teamName:r.team.teamName,total:r.total,legs:r.legs})),
    individualAwards:individualAwardGroups().map(g=>({key:g.key,label:g.label,winners:g.winners.map(w=>({...w}))})),
    personalRecords:personalBestRecords().map(r=>({...r,distanceKm:getLegDistance(r.leg)}))
  };
}
function buildCurrentEventArchive(){
  return {
    id:currentEventId(),year:currentEventYear(),name:state.settings?.eventName||'駅伝大会',status:'archived',createdAt:state.meta?.eventCreatedAt||null,archivedAt:syncedNow(),
    settings:structuredClone(state.settings||{}),awards:structuredClone(state.awards||{}),notices:structuredClone(state.notices||{}),
    applications:cleanArchiveApplications(state.applications),participants:structuredClone(state.participants||{}),funRunEntries:structuredClone(state.funRunEntries||{}),teams:structuredClone(state.teams||{}),officialMeasurements:structuredClone(state.officialMeasurements||{}),teamMeasurements:structuredClone(state.teamMeasurements||{}),adoptions:structuredClone(state.adoptions||{}),overrides:structuredClone(state.overrides||{}),
    meta:structuredClone(state.meta||{}),resultSummary:currentResultSummary(),
    counts:{applications:Object.keys(state.applications||{}).length,participants:Object.keys(state.participants||{}).length,funRunEntries:Object.keys(state.funRunEntries||{}).length,funRunAttended:funRunEntryList().filter(x=>x.attended).length,teams:teamList().length,passes:computedPasses().length}
  };
}
function makeNewEventId(year){return `evt_${year}_${cryptoRandom(8)}`;}
async function persistEventArchive(archive){
  const path=`eventArchives/${archive.id}`;
  if(supabaseMode&&supabaseReady&&sb){const {error}=await sb.from('ekiden_kv').upsert({path,value:archive,updated_at:new Date().toISOString()},{onConflict:'path'});if(error){console.error(error);return false;}}
  setByPath(state,path,archive);saveLocalSnapshot();renderCurrent();return true;
}
async function deleteEventArchive(id){
  const a=state.eventArchives?.[id];if(!a)return;
  if(supabaseMode&&!supabaseConnected){toast('過去大会の削除はSupabaseがONLINEのときに行ってください');return;}
  if(pendingQueue.length){toast('未送信データがあります。同期が完了してから削除してください');return;}
  const label=`${a.year||''}年度 ${a.name||'過去大会'}`.trim();
  if(!confirm(`「${label}」を過去大会から完全に削除しますか？\n\nこの操作は元に戻せません。現在運用中の大会には影響しません。`))return;
  let assetCleanupFailed=false;
  if(supabaseMode&&supabaseReady&&sb){
    const safeEvent=String(id).replace(/[^a-zA-Z0-9_-]/g,'_'),cert=a.settings?.certificate||{};
    const paths=[cert.sealImagePath,...Object.values(cert.templates||{})].filter(p=>typeof p==='string'&&p.startsWith(`certificates/${safeEvent}/`));
    if(paths.length){const {error}=await sb.storage.from(CERT_BUCKET).remove([...new Set(paths)]);if(error){console.warn('archive asset cleanup failed',error);assetCleanupFailed=true;}}
    const {error}=await sb.from('ekiden_kv').delete().eq('path',`eventArchives/${id}`);if(error){console.error(error);toast('過去大会の削除に失敗しました');return;}
  }
  removeByPath(state,`eventArchives/${id}`);if(selectedArchiveId===id)selectedArchiveId=null;saveLocalSnapshot();renderCurrent();
  toast(assetCleanupFailed?'過去大会を削除しました（証書画像の整理のみ未完了）':'過去大会を削除しました');
}
function copySettingsForNewEvent(source,name){
  const base=freshState().settings,src=source?.settings||null;
  if(!src)return {...base,eventName:name,eventDate:'',entryDeadline:'',entryOpen:false,funRunEntryOpen:false,legDistances:{},certificate:structuredClone(base.certificate),production:{...base.production,lastBackupAt:null}};
  return {...base,...structuredClone(src),eventName:name,eventDate:'',entryDeadline:'',assemblyTime:'',entryOpen:false,funRunEntryOpen:false,legDistances:structuredClone(src.legDistances||{}),certificate:structuredClone(src.certificate||base.certificate),production:{...base.production,...(src.production||{}),lastBackupAt:null}};
}
function copyAwardsForNewEvent(source){
  const base=freshState().awards,src=source?.awards||null,next={...base,...(src?structuredClone(src):{})};next.formalResultsPublished=false;next.individualAwardsPublished=false;return next;
}
function formatArchiveDate(v){if(!v)return '未設定';const d=new Date(`${v}T00:00:00`);return Number.isNaN(d.getTime())?String(v):d.toLocaleDateString('ja-JP',{year:'numeric',month:'long',day:'numeric'});}
function renderEventManager(){
  const current=document.getElementById('currentEventSummary'),list=document.getElementById('eventArchiveList'),detail=document.getElementById('eventArchiveDetail');if(!current||!list)return;
  const year=currentEventYear(),summary=courseDistanceSummary();
  current.innerHTML=`<div><small>現在の大会</small><strong>${esc(state.settings?.eventName||'駅伝大会')}</strong><span>${year}年度 ・ ${formatArchiveDate(state.settings?.eventDate)} ・ ${getLegCount()}区間${summary.setCount?` ・ 総距離 ${Number(summary.total.toFixed(3))}km`:''}</span></div><span class="current-event-badge">運用中</span>`;
  const y=document.getElementById('newEventYear'),n=document.getElementById('newEventName'),sel=document.getElementById('newEventCopySource');
  if(y&&!y.value)y.value=String(year+1);if(n&&!n.value)n.value=state.settings?.eventName||'駅伝大会';
  if(sel){const keep=sel.value;sel.innerHTML=`<option value="current">現在大会の設定をコピー</option><option value="none">設定をコピーしない</option>${eventArchiveList().map(a=>`<option value="archive:${esc(a.id)}">${esc(a.year||'')}年度 ${esc(a.name||'過去大会')} の設定</option>`).join('')}`;if([...sel.options].some(o=>o.value===keep))sel.value=keep;}
  const archives=eventArchiveList();
  if(!archives.length)list.innerHTML='<div class="empty-state">過去大会はまだありません。新しい大会を作成すると、現在大会が自動的にここへ保存されます。</div>';
  else list.innerHTML=`<table class="data-table"><thead><tr><th>年度</th><th>大会名</th><th>開催日</th><th>チーム</th><th>正式記録</th><th>保存日時</th><th>操作</th></tr></thead><tbody>${archives.map(a=>`<tr><td><b>${esc(a.year||'—')}</b></td><td>${esc(a.name||'')}</td><td>${esc(formatArchiveDate(a.settings?.eventDate))}</td><td>${Number(a.counts?.teams||Object.keys(a.teams||{}).length)}</td><td>${Number(a.resultSummary?.teamResults?.length||0)}チーム</td><td>${a.archivedAt?new Date(a.archivedAt).toLocaleString('ja-JP'):''}</td><td><button class="tiny-btn" data-view-archive="${esc(a.id)}">閲覧</button> <button class="tiny-btn" data-copy-archive="${esc(a.id)}">設定をコピー</button> <button class="text-btn" data-export-archive="${esc(a.id)}">結果CSV</button> <button class="tiny-btn red" data-delete-archive="${esc(a.id)}">削除</button></td></tr>`).join('')}</tbody></table>`;
  list.querySelectorAll('[data-view-archive]').forEach(b=>b.addEventListener('click',()=>{selectedArchiveId=b.dataset.viewArchive;renderEventManager();document.getElementById('eventArchiveDetail')?.scrollIntoView({behavior:'smooth',block:'nearest'});}));
  list.querySelectorAll('[data-copy-archive]').forEach(b=>b.addEventListener('click',()=>{if(sel)sel.value=`archive:${b.dataset.copyArchive}`;const a=state.eventArchives?.[b.dataset.copyArchive];if(a&&n)n.value=a.name||'';if(a&&y)y.value=String((Number(a.year)||year)+1);toast('コピー元に設定しました');}));
  list.querySelectorAll('[data-export-archive]').forEach(b=>b.addEventListener('click',()=>exportArchivedResults(b.dataset.exportArchive)));
  list.querySelectorAll('[data-delete-archive]').forEach(b=>b.addEventListener('click',()=>deleteEventArchive(b.dataset.deleteArchive)));
  if(detail){const a=selectedArchiveId&&state.eventArchives?.[selectedArchiveId];if(!a){detail.classList.add('hidden');detail.innerHTML='';}else{detail.classList.remove('hidden');detail.innerHTML=archiveDetailHtml(a);detail.querySelector('[data-close-archive]')?.addEventListener('click',()=>{selectedArchiveId=null;renderEventManager();});}}
}
function archiveDetailHtml(a){
  const teams=a.resultSummary?.teamResults||[],awards=a.resultSummary?.individualAwards||[],records=a.resultSummary?.personalRecords||[];
  const teamHtml=teams.length?`<table class="data-table"><thead><tr><th>順位</th><th>チーム</th><th>総合タイム</th></tr></thead><tbody>${teams.map(r=>`<tr><td>${r.rank}位</td><td>${esc(r.teamNo)} ${esc(r.teamName)}</td><td><b>${fmtClock(r.total)}</b></td></tr>`).join('')}</tbody></table>`:'<div class="empty-state">正式結果は保存されていません。</div>';
  const awardHtml=awards.length?`<div class="archive-awards">${awards.map(g=>`<div><strong>${esc(g.label)}</strong>${(g.winners||[]).map(w=>`<span>${esc(w.name)}（${esc(w.teamName)}・第${w.leg}区間） ${fmtClock(w.lap)}</span>`).join('')}</div>`).join('')}</div>`:'<div class="empty-state">個人賞データはありません。</div>';
  const recHtml=records.length?`<table class="data-table"><thead><tr><th>選手</th><th>チーム</th><th>区間</th><th>距離</th><th>記録</th></tr></thead><tbody>${records.map(r=>`<tr><td>${esc(r.name)}</td><td>${esc(r.teamName)}</td><td>第${r.leg}区間</td><td>${r.distanceKm?esc(formatDistanceKm(r.distanceKm)):'—'}</td><td>${fmtClock(r.lap)}</td></tr>`).join('')}</tbody></table>`:'<div class="empty-state">個人記録はありません。</div>';
  const funRows=Object.values(a.funRunEntries||{}).filter(Boolean).sort((x,y)=>(x.submittedAt||0)-(y.submittedAt||0));
  const funHtml=funRows.length?`<table class="data-table"><thead><tr><th>参加者</th><th>区分</th><th>状態</th></tr></thead><tbody>${funRows.map(r=>`<tr><td>${esc(r.name||'')}</td><td>${esc(r.category||'')}</td><td>${r.attended?'参加済み':'受付済み'}</td></tr>`).join('')}</tbody></table>`:'<div class="empty-state">ファンラン参加者はいません。</div>';
  return `<div class="archive-detail-head"><div><small>READ ONLY</small><h3>${esc(a.year||'')}年度 ${esc(a.name||'')}</h3><p>${esc(formatArchiveDate(a.settings?.eventDate))}　${esc(a.settings?.venue||'')}</p></div><button class="secondary-btn" data-close-archive>閉じる</button></div><div class="archive-detail-stats"><span>駅伝申込 <b>${Number(a.counts?.applications||Object.keys(a.applications||{}).length)}</b></span><span>ファンラン <b>${Number(a.counts?.funRunEntries||Object.keys(a.funRunEntries||{}).length)}</b></span><span>チーム <b>${Number(a.counts?.teams||Object.keys(a.teams||{}).length)}</b></span><span>区間 <b>${Number(a.settings?.legCount||15)}</b></span><span>通過記録 <b>${Number(a.counts?.passes||0)}</b></span></div><div class="archive-detail-grid"><section><h4>チーム正式順位</h4>${teamHtml}</section><section><h4>個人賞</h4>${awardHtml}</section><section class="span-two"><h4>個人記録</h4>${recHtml}</section><section class="span-two"><h4>ファンラン参加者</h4>${funHtml}</section></div><p class="hint">過去大会は閲覧専用です。申込・チーム・計測データを現在大会へ戻すことはしません。</p>`;
}
function exportArchivedResults(id){
  const a=state.eventArchives?.[id];if(!a)return;const rows=[['record_type','rank_or_category','team_no','team_name','runner_name','leg','distance_km','time']];
  (a.resultSummary?.teamResults||[]).forEach(r=>rows.push(['team',r.rank,r.teamNo,r.teamName,'','','',fmtClock(r.total)]));
  (a.resultSummary?.personalRecords||[]).forEach(r=>rows.push(['runner','',r.teamNo,r.teamName,r.name,r.leg,r.distanceKm||'',fmtClock(r.lap)]));
  Object.values(a.funRunEntries||{}).filter(Boolean).forEach(r=>rows.push(['funrun',r.attended?'attended':'registered','','',r.name||'','','',r.category||'']));
  downloadText('\uFEFF'+rows.map(r=>r.map(csvEscape).join(',')).join('\r\n'),`ekiden_${a.year||'archive'}_results.csv`,'text/csv;charset=utf-8');
}
async function createNewAnnualEvent(){
  if(state.meta?.raceStatus==='running'){toast('計測中は新しい大会へ切り替えできません');return;}
  if(supabaseMode&&!supabaseConnected){toast('年度切替はSupabaseがONLINEのときに行ってください');return;}
  if(pendingQueue.length){toast('未送信データがあります。同期が完了してから年度切替してください');return;}
  const year=Math.max(2000,Math.min(2100,Number(document.getElementById('newEventYear')?.value)||0)),name=document.getElementById('newEventName')?.value.trim(),sourceKey=document.getElementById('newEventCopySource')?.value||'current';
  if(!year||!name){toast('新しい大会の年度と大会名を入力してください');return;}
  let source=null;if(sourceKey==='current')source={settings:structuredClone(state.settings),awards:structuredClone(state.awards)};else if(sourceKey.startsWith('archive:'))source=state.eventArchives?.[sourceKey.slice(8)]||null;
  const msg=`現在の「${state.settings?.eventName||'大会'}」を過去大会として保存し、${year}年度「${name}」へ切り替えます。\n\n駅伝申込者・ファンラン参加者・チーム・計測記録・結果は新大会へ引き継ぎません。開催日と申込締切も未設定になります。続けますか？`;
  if(!confirm(msg))return;
  const archive=buildCurrentEventArchive();if(!(await persistEventArchive(archive))){toast('現在大会のアーカイブ保存に失敗したため、年度切替を中止しました');return;}
  if(supabaseMode&&supabaseReady){const {error}=await sb.rpc('ekiden_prepare_new_event');if(error){console.error('ekiden_prepare_new_event failed',error);const msg=String(error.message||error.details||'').slice(0,120);toast(`年度切替の安全処理に失敗しました${msg?`：${msg}`:''}`);return;}}privateTeamCodes={};
  if(!(await purgeCurrentEventRows())){toast('旧大会データの整理に失敗しました。年度切替を中止しました');return;}
  const f=freshState(),newId=makeNewEventId(year),newSettings=copySettingsForNewEvent(source,name),newAwards=copyAwardsForNewEvent(source),newMeta={...f.meta,eventId:newId,eventYear:year,eventCreatedAt:syncedNow(),version:100,notice:DEFAULT_NOTICE};
  queueWrite('meta',newMeta);queueWrite('settings',newSettings);queueWrite('applications',{});queueWrite('participants',{});queueWrite('funRunEntries',{});queueWrite('teams',{});queueWrite('officialMeasurements',{});queueWrite('teamMeasurements',{});queueWrite('adoptions',{});queueWrite('overrides',{});queueWrite('locks',{operators:{},teams:{}});queueWrite('notices',{});queueWrite('awards',newAwards);
  certificateResolvedUrls={teamAward:'',teamRecordAward:'',individualAward:'',recordCertificate:'',funRunAward:'',seal:''};selectedArchiveId=null;
  const y=document.getElementById('newEventYear'),n=document.getElementById('newEventName');if(y)y.value='';if(n)n.value='';toast(`${year}年度の新しい大会を作成しました`);
}
function normalizeSex(value){return ['男','女'].includes(value)?value:'';}
function normalizeAgeGroup(value,age){
  const v=String(value||'').trim().replace(/([123456])･([123456])/g,'$1・$2');if(['未就学','小学低学年（1・2年）','小学中学年（3・4年）','小学高学年（5・6年）','中学生','高校生','一般（～29歳）','一般（30歳～）'].includes(v))return v;
  const a=Number(age);if(v==='40代'||v==='50代'||v==='60代以上')return '一般（30歳～）';
  if(v==='一般'){if(Number.isFinite(a)&&a>0)return a<=29?'一般（～29歳）':'一般（30歳～）';return '一般（30歳～）';}
  return v;
}
// Actual runner corrections are tied to this race start; the submitted order
// and raw tap records remain unchanged.
function actualCorrectionsFor(t){
  return state.meta?.raceStatus==='finished'&&state.meta?.startAt!=null&&t?.actualRunnerRaceStartAt===state.meta.startAt?(t.actualRunnerCorrections||{}):{};
}
function plannedRunnerFor(teamNo,leg){return getTeam(teamNo)?.runners?.find(r=>Number(r.leg)===Number(leg));}
function runnerFor(teamNo,leg){const t=getTeam(teamNo);return actualCorrectionsFor(t)[String(leg)]?.runner||plannedRunnerFor(teamNo,leg);}
function actualRunnerIdentity(t,r){
  if(!r?.name)return '';
  const id=certificateRunnerId(t,r);
  return id?'id:'+id:'legacy:'+certificateRunnerName(r.name);
}
function actualRunnerValue(r,leg,t){
  const v={leg:Number(leg),name:certificateRunnerName(r?.name),sex:normalizeSex(r?.sex),ageGroup:normalizeAgeGroup(r?.ageGroup,r?.age)||''};
  const id=certificateRunnerId(t,r);if(id)v.participantId=id;
  return v;
}
function actualRunnerOptions(t){
  const items=new Map();
  const add=(r,source)=>{
    if(!r?.name)return;
    const key=actualRunnerIdentity(t,r);if(!key||items.has(key))return;
    items.set(key,{key,runner:actualRunnerValue(r,0,t),source});
  };
  // Prefer the team's submitted runner snapshot and official member IDs.
  (t.runners||[]).forEach(r=>add(r,'予定走者'));
  (t.members||[]).forEach(m=>add({...m,participantId:m.id},'チームメンバー'));
  Object.values(actualCorrectionsFor(t)).forEach(v=>add(v.runner,'訂正済みの走者'));
  if(t.actualRunnerRaceStartAt===state.meta?.startAt)(t.actualRunnerPool||[]).forEach(r=>add(r,'追加代走者'));
  Object.values(state.participants||{}).forEach(p=>{if(p?.id&&p.name)add({...p,participantId:p.id},'名簿'+(p.teamNo?'・チーム'+p.teamNo:''));});
  return [...items.values()].sort((a,b)=>naturalCompare(a.runner.name,b.runner.name)||naturalCompare(a.key,b.key));
}
function actualReviewSignature(t){
  return JSON.stringify([currentEventId(),state.meta?.raceStatus,state.meta?.startAt,getLegCount(),t?.runners||[],actualCorrectionsFor(t),actualRunnerOptions(t),passesForTeam(t.teamNo).map(p=>[p.leg,p.eventId,p.officialAt])]);
}
let actualRunnerDraft=null,actualRunnerTeamNo='';
function makeActualRunnerDraft(t){
  return {teamNo:String(t.teamNo),eventId:currentEventId(),signature:actualReviewSignature(t),choices:{},newRunners:[]};
}
function hasActualRunnerChanges(){return !!(actualRunnerDraft&&actualRunnerDraft.eventId===currentEventId()&&(Object.keys(actualRunnerDraft.choices).length||actualRunnerDraft.newRunners.length));}
function confirmSavedActualRunners(){if(!hasActualRunnerChanges())return true;toast('実走者の訂正に未保存の変更があります。保存または変更を破棄してください');return false;}
function actualRunnerDraftOptions(t,draft){
  return [...actualRunnerOptions(t),...draft.newRunners.map(r=>({key:'id:'+r.participantId,runner:r,source:'新規代走者'}))];
}
function actualEditorState(){
  const t=getTeam(actualRunnerTeamNo),d=actualRunnerDraft;
  return {t,d,stale:!t||!d||d.eventId!==currentEventId()||d.signature!==actualReviewSignature(t)};
}
function actualRunnerOptionText(o){const r=o.runner;return r.name+'（'+[r.sex,r.ageGroup||'区分未設定',o.source].filter(Boolean).join('・')+'）';}
function renderActualRunnerEditor(force=false){
  const el=document.getElementById('actualRunnerEditor');if(!el)return;
  if(state.meta?.raceStatus!=='finished'||currentSession?.role!=='admin'){
    actualRunnerDraft=null;actualRunnerTeamNo='';el.innerHTML='<p class="hint">競技終了後に、実際に走った選手を訂正できます。競技中の変更は紙に控えておいてください。</p>';el.dataset.renderSig='';return;
  }
  const teams=teamList();
  if(!teams.length){el.innerHTML='<p class="hint">登録済みのチームがありません。</p>';return;}
  if(!getTeam(actualRunnerTeamNo))actualRunnerTeamNo=String(teams[0].teamNo);
  if(!actualRunnerDraft||actualRunnerDraft.eventId!==currentEventId()||actualRunnerDraft.teamNo!==String(actualRunnerTeamNo))actualRunnerDraft=makeActualRunnerDraft(getTeam(actualRunnerTeamNo));
  const {t,d,stale}=actualEditorState();
  if(stale&&!hasActualRunnerChanges()){actualRunnerDraft=makeActualRunnerDraft(t);return renderActualRunnerEditor(true);}
  const options=actualRunnerDraftOptions(t,d),passes=passesForTeam(t.teamNo),passed=new Map(passes.map(p=>[p.leg,p]));
  const saved=actualCorrectionsFor(t);
  const sig=JSON.stringify([d.signature,stale,d.choices,d.newRunners,teams.map(t=>[t.teamNo,t.teamName]),!!state.awards?.formalResultsPublished,!!state.awards?.individualAwardsPublished]);
  if(!force&&el.dataset.renderSig===sig)return;el.dataset.renderSig=sig;
  const rows=Array.from({length:getLegCount()},(_,i)=>{
    const leg=i+1,p=passed.get(leg),planned=plannedRunnerFor(t.teamNo,leg),current=runnerFor(t.teamNo,leg);
    const currentKey=saved[leg]?'keep':'planned',choice=d.choices[leg]??currentKey;
    const defaultOptions=(saved[leg]?`<option value="keep" ${choice==='keep'?'selected':''}>保存済みの実走者（${esc(current?.name||'未設定')}）</option>`:'')+`<option value="planned" ${choice==='planned'?'selected':''}>予定走者（${esc(planned?.name||'未登録')}）</option>`;
    return `<tr><th>第${leg}区間</th><td>${esc(planned?.name||'未登録')}</td><td>${esc(current?.name||'未登録')}${saved[leg]?'<small class="estimate-chip">訂正済み</small>':''}</td><td>${p?fmtClock(lapTime(p)):'未計測'}</td><td><select data-actual-leg="${leg}" ${!p||stale?'disabled':''} aria-label="第${leg}区間の実走者">${defaultOptions}${options.map(o=>`<option value="${esc(o.key)}" ${choice===o.key?'selected':''}>${esc(actualRunnerOptionText(o))}</option>`).join('')}</select></td></tr>`;
  }).join('');
  el.innerHTML=`<div class="actual-team-selector"><label>訂正するチーム<select id="actualRunnerTeamSelect">${teams.map(x=>`<option value="${esc(x.teamNo)}" ${String(x.teamNo)===String(t.teamNo)?'selected':''}>${esc(x.teamNo)} ${esc(x.teamName)}</option>`).join('')}</select></label><span class="mini-badge">${Object.keys(saved).length}区間 訂正済み</span></div>
    ${stale?'<p class="warning-box">他の端末または計測記録の変更を検出しました。再読み込みして選び直してください。</p>':''}
    ${state.awards?.formalResultsPublished||state.awards?.individualAwardsPublished?'<p class="warning-box">結果は公開済みです。訂正すると公開中の結果にも反映されます。発行済みの記録証・表彰状は再発行してください。</p>':''}
    <div class="table-wrap"><table class="data-table actual-runner-table"><thead><tr><th>区間</th><th>予定走者</th><th>保存済み実走者</th><th>タイム</th><th>今回の訂正</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="actual-new-runner"><strong>名簿にない代走者を追加</strong><div class="actual-new-fields"><input id="actualNewName" maxlength="60" placeholder="氏名（必須）" aria-label="代走者氏名"><select id="actualNewSex" aria-label="性別"><option value="">性別 未設定</option><option>男</option><option>女</option></select><select id="actualNewAge" aria-label="年齢区分"><option value="">年齢区分 未設定</option>${AGE_GROUPS.map(g=>`<option value="${esc(g)}">${esc(g)}</option>`).join('')}</select><button class="secondary-btn" type="button" data-add-actual-runner ${stale?'disabled':''}>選択肢に追加</button></div><small>追加後、上の該当区間でその選手を選択してください。同じ選手は複数区間で選べます。</small></div>
    <div class="action-row wrap"><button class="primary-btn" data-save-actual type="button" ${stale||!Object.keys(d.choices).length?'disabled':''}>実走者の訂正を保存</button><button class="secondary-btn" data-reset-actual type="button">変更を破棄・再読み込み</button><span class="hint">${hasActualRunnerChanges()?'未保存の変更があります':'予定走順・タイムは保持します'}</span></div>`;
  el.querySelector('#actualRunnerTeamSelect').addEventListener('change',e=>{
    if(hasActualRunnerChanges()&&!confirm('未保存の実走者訂正を破棄してチームを切り替えますか？')){e.target.value=actualRunnerTeamNo;return;}
    actualRunnerTeamNo=e.target.value;actualRunnerDraft=makeActualRunnerDraft(getTeam(actualRunnerTeamNo));renderActualRunnerEditor(true);
  });
  el.querySelectorAll('[data-actual-leg]').forEach(select=>select.addEventListener('change',()=>{
    const leg=select.dataset.actualLeg,base=saved[leg]?'keep':'planned';
    if(select.value===base)delete d.choices[leg];else d.choices[leg]=select.value;
    el.querySelector('[data-save-actual]').disabled=!Object.keys(d.choices).length||stale;
    el.dataset.renderSig=JSON.stringify([d.signature,stale,d.choices,d.newRunners,teams.map(t=>[t.teamNo,t.teamName]),!!state.awards?.formalResultsPublished,!!state.awards?.individualAwardsPublished]);
    const hint=el.querySelector('[data-save-actual]').parentElement.querySelector('.hint');if(hint)hint.textContent=hasActualRunnerChanges()?'未保存の変更があります':'予定走順・タイムは保持します';
  }));
  el.querySelector('[data-add-actual-runner]').addEventListener('click',()=>{
    const name=certificateRunnerName(el.querySelector('#actualNewName').value);if(!name){toast('代走者の氏名を入力してください');return;}
    if(options.some(o=>certificateRunnerName(o.runner.name)===name)&&!confirm('同名の選手が既に選択肢にいます。別人として追加しますか？同じ人なら既存の選択肢を使用してください。'))return;
    d.newRunners.push({participantId:makeId('actual'),name,sex:normalizeSex(el.querySelector('#actualNewSex').value),ageGroup:el.querySelector('#actualNewAge').value});renderActualRunnerEditor(true);
  });
  el.querySelector('[data-save-actual]').addEventListener('click',()=>saveActualRunnerReview(d));
  el.querySelector('[data-reset-actual]').addEventListener('click',()=>{if(hasActualRunnerChanges()&&!confirm('未保存の変更を破棄しますか？'))return;actualRunnerDraft=makeActualRunnerDraft(t);renderActualRunnerEditor(true);});
}
function buildActualRunnerCorrection(t,d){
  const options=new Map(actualRunnerDraftOptions(t,d).map(o=>[o.key,o.runner])),recorded=new Set(passesForTeam(t.teamNo).map(p=>String(p.leg)));
  const corrections=structuredClone(actualCorrectionsFor(t)),changes=[];
  for(const [leg,choice] of Object.entries(d.choices)){
    if(!recorded.has(leg))return null;
    const before=runnerFor(t.teamNo,leg),planned=plannedRunnerFor(t.teamNo,leg);
    if(choice==='keep')continue;
    if(choice==='planned'){if(!corrections[leg])continue;delete corrections[leg];changes.push({leg,before:before?.name||'未登録',after:planned?.name||'未登録'});continue;}
    const runner=options.get(choice);if(!runner?.name)return null;
    const next=actualRunnerValue(runner,leg,t);
    const prev=before?actualRunnerValue(before,leg,t):null;
    if(JSON.stringify(next)===JSON.stringify(prev))continue;
    if(planned&&JSON.stringify(next)===JSON.stringify(actualRunnerValue(planned,leg,t)))delete corrections[leg];
    else corrections[leg]={runner:next,changedAt:syncedNow()};
    changes.push({leg,before:before?.name||'未登録',after:next.name});
  }
  const used=new Set(Object.values(corrections).map(v=>v.runner?.participantId).filter(Boolean));
  const pool=[...(t.actualRunnerRaceStartAt===state.meta?.startAt?t.actualRunnerPool||[]:[]),...d.newRunners.filter(r=>used.has(r.participantId))];
  return {corrections,pool,changes};
}
function saveActualRunnerReview(d){
  if(currentSession?.role!=='admin'||state.meta?.raceStatus!=='finished'||d!==actualRunnerDraft)return;
  const t=getTeam(d.teamNo);if(!t||d.signature!==actualReviewSignature(t)){toast('記録が変更されました。再読み込みしてください');return;}
  const result=buildActualRunnerCorrection(t,d);if(!result||!result.changes.length){toast('変更する区間を選んでください');return;}
  const msg=result.changes.map(c=>'第'+c.leg+'区間 '+c.before+' → '+c.after).join('\n');
  if(!confirm('実際に走った選手として保存しますか？\n'+msg+'\n予定走順と通過時刻は変更しません。表彰候補・個人記録証・Excelに反映されます。'+(state.awards?.formalResultsPublished||state.awards?.individualAwardsPublished?'\n公開済み結果にも反映されます。証書は再発行してください。':'')))return;
  const latest=getTeam(d.teamNo);if(!latest||d.signature!==actualReviewSignature(latest)){toast('記録が更新されたため保存しませんでした');return;}
  actualRunnerDraft=null;
  queueWrite('teams',{...state.teams,[teamKey(t.teamNo)]:{...latest,actualRunnerRaceStartAt:state.meta.startAt,actualRunnerCorrections:result.corrections,actualRunnerPool:result.pool}});
  actualRunnerTeamNo=String(t.teamNo);actualRunnerDraft=makeActualRunnerDraft(getTeam(t.teamNo));renderActualRunnerEditor(true);toast('実走者を訂正しました。記録・順位・証書に反映しました');
}


function audienceLabel(v){return ({all:'全体',participants:'参加者向け',ekiden:'駅伝参加チーム',funrun:'ファンラン'})[v]||'全体';}
function priorityLabel(v){return v==='important'?'重要':'通常';}
function fmtNoticeTime(ts){if(!ts)return '';const d=new Date(ts);return d.toLocaleString('ja-JP',{hour12:false,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});}
function noticeList(includeHidden=false){
  const arr=Object.values(state.notices||{}).filter(Boolean);
  const visible=arr.filter(n=>includeHidden || n.visible!==false);
  if(!visible.length&&state.meta.notice){
    return [{id:'legacy_notice',title:'大会からのお知らせ',body:state.meta.notice,audience:'all',priority:'important',pinned:true,visible:true,createdAt:state.meta.startAt||0,updatedAt:state.meta.startAt||0,legacy:true}];
  }
  return visible.sort((a,b)=>(Number(!!b.pinned)-Number(!!a.pinned))||((b.updatedAt||b.createdAt||0)-(a.updatedAt||a.createdAt||0)));
}
function clearNoticeForm(){
  const ti=document.getElementById('noticeTitleInput'),bi=document.getElementById('noticeBodyInput'),ai=document.getElementById('noticeAudienceInput'),pi=document.getElementById('noticePriorityInput'),fi=document.getElementById('noticePinInput');
  if(ti)ti.value=''; if(bi)bi.value=''; if(ai)ai.value='all'; if(pi)pi.value='important'; if(fi)fi.checked=false;
}
function createNoticeFromForm(){
  const title=document.getElementById('noticeTitleInput')?.value.trim()||'大会からのお知らせ';
  const body=document.getElementById('noticeBodyInput')?.value.trim()||'';
  if(!body){toast('本文を入力してください');return null;}
  return {id:makeId('notice'),title,body,audience:document.getElementById('noticeAudienceInput')?.value||'all',priority:document.getElementById('noticePriorityInput')?.value||'important',pinned:!!document.getElementById('noticePinInput')?.checked,visible:true,createdAt:syncedNow(),updatedAt:syncedNow()};
}
function renderNoticeBoardAdmin(){
  const el=document.getElementById('noticeBoardAdmin'); if(!el)return;
  const rows=noticeList(true);
  if(!rows.length){el.innerHTML='<div class="notice-empty">まだ掲示板の投稿はありません。</div>';return;}
  el.innerHTML=rows.map(n=>`<div class="notice-card ${n.pinned?'pinned':''} ${n.visible===false?'hidden-notice':''}"><div class="notice-card-head"><div><div class="notice-card-title">${esc(n.title||'大会からのお知らせ')}</div><div class="notice-tags"><span class="notice-tag audience">${esc(audienceLabel(n.audience))}</span><span class="notice-tag ${n.priority==='important'?'important':''}">${esc(priorityLabel(n.priority))}</span>${n.pinned?'<span class="notice-tag pinned">固定表示</span>':''}${n.visible===false?'<span class="notice-tag hidden">非公開</span>':''}</div></div><div class="notice-card-meta">${esc(fmtNoticeTime(n.updatedAt||n.createdAt))}</div></div><div class="notice-body">${esc(n.body||'').replace(/\n/g,'<br>')}</div><div class="notice-actions">${n.legacy?'':`<button class="tiny-btn" data-toggle-notice="${esc(n.id)}">${n.visible===false?'公開する':'非公開にする'}</button> <button class="tiny-btn" data-pin-notice="${esc(n.id)}">${n.pinned?'固定解除':'上部に固定'}</button> <button class="tiny-btn red" data-delete-notice="${esc(n.id)}">削除</button>`}</div></div>`).join('');
  el.querySelectorAll('[data-toggle-notice]').forEach(b=>b.addEventListener('click',()=>{const n=state.notices?.[b.dataset.toggleNotice];if(!n)return;queueWrite(`notices/${n.id}`,{...n,visible:n.visible===false?true:false,updatedAt:syncedNow()});toast(n.visible===false?'お知らせを公開しました':'お知らせを非公開にしました');}));
  el.querySelectorAll('[data-pin-notice]').forEach(b=>b.addEventListener('click',()=>{const n=state.notices?.[b.dataset.pinNotice];if(!n)return;queueWrite(`notices/${n.id}`,{...n,pinned:!n.pinned,updatedAt:syncedNow()});toast(!n.pinned?'上部に固定しました':'固定を解除しました');}));
  el.querySelectorAll('[data-delete-notice]').forEach(b=>b.addEventListener('click',()=>{const n=state.notices?.[b.dataset.deleteNotice];if(!n)return;if(confirm('このお知らせを削除しますか？')){queueWrite(`notices/${n.id}`,null,true);toast('お知らせを削除しました');}}));
}
// Participant accordions: preserve expansion by event and item ID, not by list position.
const participantDisclosureCache=new WeakMap();
function updateParticipantDisclosureList(el,html){
  const eventId=currentEventId(),previous=participantDisclosureCache.get(el);
  if(previous?.eventId===eventId&&previous.html===html)return;
  const opened=new Set(previous?.eventId===eventId?[...el.querySelectorAll('details[open][data-disclosure-id]')].map(d=>d.dataset.disclosureId):[]);
  const focused=document.activeElement?.closest('details[data-disclosure-id]');
  const focusId=focused&&el.contains(focused)&&previous?.eventId===eventId?focused.dataset.disclosureId:null;
  el.innerHTML=html;
  el.querySelectorAll('details[data-disclosure-id]').forEach(d=>{
    d.open=opened.has(d.dataset.disclosureId);
    if(d.dataset.disclosureId===focusId)d.querySelector('summary')?.focus({preventScroll:true});
  });
  participantDisclosureCache.set(el,{eventId,html});
}
function renderParticipantNotices(){
  const el=document.getElementById('participantNoticeBoard'); if(!el)return;
  const rows=noticeList(false).filter(n=>n.visible!==false);
  const count=document.getElementById('participantNoticeCount'); if(count)count.textContent=`${rows.length}件`;
  if(!rows.length){updateParticipantDisclosureList(el,'<div class="notice-empty">現在、お知らせはありません。</div>');return;}
  updateParticipantDisclosureList(el,rows.map(n=>`<details data-disclosure-id="${esc(n.id)}" class="participant-notice-item ${n.priority==='important'?'important':''} ${n.pinned?'pinned':''}"><summary><div class="participant-notice-summary-main"><div class="notice-card-title">${esc(n.title||'大会からのお知らせ')}</div><div class="notice-tags"><span class="notice-tag audience">${esc(audienceLabel(n.audience))}</span><span class="notice-tag ${n.priority==='important'?'important':''}">${esc(priorityLabel(n.priority))}</span>${n.pinned?'<span class="notice-tag pinned">固定</span>':''}</div></div><div class="participant-notice-summary-side"><span>${esc(fmtNoticeTime(n.updatedAt||n.createdAt))}</span><b class="disclosure-mark">＋</b></div></summary><div class="participant-notice-body">${esc(n.body||'').replace(/\n/g,'<br>')}</div></details>`).join(''));
}

async function sha256(text){
  const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(text))); return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function verifyCode(kind,code,operator=null){
  if(PRACTICE_MODE)return String(code)===PRACTICE_CODES[kind==='operator'?'operator:'+operator:kind];
  if(kind==='admin'){
    const hash=state.credentials.adminHash; return hash?await sha256(code)===hash:String(code)===DEFAULT_CODES.admin;
  }
  if(kind==='operator'){
    const hash=state.credentials.operatorHashes?.[operator]; return !weakRolePin(code)&&!!hash&&await sha256(code)===hash;
  }
  return false;
}

function pathParts(path){return path.split('/').filter(Boolean);}
function setByPath(obj,path,value){
  const parts=pathParts(path); let cur=obj;
  for(let i=0;i<parts.length-1;i++){if(!cur[parts[i]]||typeof cur[parts[i]]!=='object')cur[parts[i]]={};cur=cur[parts[i]];}
  cur[parts.at(-1)]=value;
}
function removeByPath(obj,path){
  const parts=pathParts(path); let cur=obj;
  for(let i=0;i<parts.length-1;i++){cur=cur?.[parts[i]];if(!cur)return;} delete cur[parts.at(-1)];
}
function mergePending(raw){
  let copy=structuredClone(raw||{}); pendingQueue.forEach(op=>{if(PRACTICE_MODE&&op.eventId&&op.eventId!==String(copy.meta?.eventId||''))return;if(PRACTICE_MODE&&op.path==='@reset')copy=structuredClone(op.value);else if(op.remove)removeByPath(copy,op.path);else setByPath(copy,op.path,op.value);}); return copy;
}
function localApply(path,value,remove=false){
  if(remove)removeByPath(state,path);else setByPath(state,path,value); saveLocalSnapshot(); renderCurrent();
}
function sanitizeRemoteValue(path,value){
  if(value==null||typeof value!=='object')return value;
  const v=structuredClone(value);
  const scrubTeam=t=>{if(!t||typeof t!=='object')return t;delete t.accessCode;delete t.representative;return t;};
  if(path==='teams')Object.values(v).forEach(scrubTeam);
  else if(path.startsWith('teams/'))scrubTeam(v);
  if(path==='officialMeasurements')Object.values(v).forEach(x=>{if(x)delete x.deviceId;});
  else if(path.startsWith('officialMeasurements/'))delete v.deviceId;
  if(path==='teamMeasurements')Object.values(v).forEach(bucket=>Object.values(bucket||{}).forEach(x=>{if(x)delete x.deviceId;}));
  else if(path.startsWith('teamMeasurements/'))delete v.deviceId;
  return v;
}
function queueWrite(path,value,remove=false){
  if(PRACTICE_MODE){enqueuePracticeWrite(path,value,remove);return;}
  if(!supabaseMode){localApply(path,value,remove);return;}
  if(remove)removeByPath(state,path);else setByPath(state,path,value); saveLocalSnapshot(); renderCurrent();
  const op={id:makeId('q'),path,value:sanitizeRemoteValue(path,value),remove};pendingQueue.push(op);saveQueue();sendQueuedOp(op);
}
const inFlightWritePaths=new Set();
async function sendQueuedOp(op){
  if(PRACTICE_MODE||!supabaseReady||!sb||inFlightWritePaths.has(op.path))return;
  if(pendingQueue.find(x=>x.path===op.path)?.id!==op.id)return;
  inFlightWritePaths.add(op.path);let succeeded=false;
  try{
    let error=null;
    if(op.remove){({error}=await sb.from('ekiden_kv').delete().eq('path',op.path));}
    else if(op.path.startsWith('applications/')&&currentSession?.role!=='admin'){({error}=await sb.rpc('ekiden_submit_application',{p_path:op.path,p_value:op.value}));}
    else if(op.path.startsWith('funRunEntries/')&&currentSession?.role!=='admin'){({error}=await sb.rpc('ekiden_submit_funrun',{p_path:op.path,p_value:op.value}));}
    else {
      if(op.path==='teams'&&currentSession?.role==='admin'){
        const cleanup=await sb.from('ekiden_kv').delete().like('path','teams/%');
        if(cleanup.error)throw cleanup.error;
      }
      ({error}=await sb.from('ekiden_kv').upsert({path:op.path,value:op.value,updated_at:new Date().toISOString()},{onConflict:'path'}));
    }
    if(error)throw error;
    pendingQueue=pendingQueue.filter(x=>x.id!==op.id);saveQueue();succeeded=true;
  }catch(err){console.warn('Supabase write pending',op.path,err?.message||err);}
  finally{inFlightWritePaths.delete(op.path);if(succeeded){const next=pendingQueue.find(x=>x.path===op.path);if(next)void sendQueuedOp(next);}}
}
function flushQueue(){if(PRACTICE_MODE){flushPracticeQueue();return;}pendingQueue.slice().forEach(sendQueuedOp);}
async function purgeCurrentEventRows(){
  const prefixes=['applications','participants','funRunEntries','teams','officialMeasurements','teamMeasurements','adoptions','overrides','locks','notices'];
  if(!supabaseMode||!supabaseReady||!sb){prefixes.forEach(k=>{state[k]=k==='locks'?{operators:{},teams:{}}:{};});saveLocalSnapshot();return true;}
  for(const prefix of prefixes){
    let r=await sb.from('ekiden_kv').delete().eq('path',prefix);if(r.error){console.error(r.error);return false;}
    r=await sb.from('ekiden_kv').delete().like('path',`${prefix}/%`);if(r.error){console.error(r.error);return false;}
  }
  return true;
}
function stateFromRows(rows,includePending=true){const next=freshState();for(const row of [...(rows||[])].sort((a,b)=>a.path.split('/').length-b.path.split('/').length||a.path.localeCompare(b.path))){if(row?.path)setByPath(next,row.path,structuredClone(row.value));}return normalizeState(includePending?mergePending(next):next);}
async function refreshRemoteState(){
  if(!supabaseReady||!sb)return;
  const rows=[];for(let offset=0;;offset+=500){const {data,error}=await sb.from('ekiden_kv').select('path,value').order('path').range(offset,offset+499);if(error||!Array.isArray(data)){console.warn('Supabase state read failed',error);return;}rows.push(...data);if(data.length<500)break;}
  state=stateFromRows(rows);saveLocalSnapshot();renderCurrent();
}
// Public-page refresh: realtime remains the primary source; a pull or button reads a fresh snapshot.
const PUBLIC_REFRESH_SCREENS=new Set(['top','participant','participant-flow']);
let publicRefreshTask=null,publicRefreshEpoch=0;
function canPublicRefresh(){return PUBLIC_REFRESH_SCREENS.has(currentScreen)&&!currentSession;}
function updatePublicRefreshAvailability(){document.documentElement.classList.toggle('public-refresh-enabled',canPublicRefresh());}
async function fetchPublicSnapshot(){
  if(!canPublicRefresh())return 'cancelled';
  if(PRACTICE_MODE){if(practiceClient&&practiceConnected)return await readPracticeRoom()?'ok':'error';state=loadLocalState();renderCurrent();return 'local';}
  if(!supabaseMode||!supabaseReady||!sb){
    if(window.EKIDEN_SUPABASE_CONFIG?.url&&window.EKIDEN_SUPABASE_CONFIG?.publishableKey)return 'error';
    state=loadLocalState();renderCurrent();return 'local';
  }
  const epoch=publicRefreshEpoch;
  const stillPublic=()=>canPublicRefresh()&&epoch===publicRefreshEpoch;
  // If a realtime event arrives during the read, retry rather than overwrite a newer state.
  for(let attempt=0;attempt<3;attempt++){
    const rev=publicStateRevision,rows=[];
    for(let offset=0;;offset+=500){
      const {data,error}=await sb.from('ekiden_kv').select('path,value').order('path').range(offset,offset+499);
      if(!stillPublic())return 'cancelled';
      if(error||!Array.isArray(data)){console.warn('Public refresh failed',error);return 'error';}
      rows.push(...data);if(data.length<500)break;
    }
    if(rev!==publicStateRevision)continue;
    state=stateFromRows(rows);saveLocalSnapshot();renderCurrent();return 'ok';
  }
  return 'busy';
}
function requestPublicRefresh(){
  if(!canPublicRefresh())return Promise.resolve('cancelled');
  if(!publicRefreshTask){
    publicRefreshTask=fetchPublicSnapshot().catch(err=>{console.warn('Public refresh failed',err);return 'error';}).finally(()=>{publicRefreshTask=null;});
  }
  return publicRefreshTask;
}
let pullIndicatorTimer=null;
function showPullIndicator(text,visible=true){
  clearTimeout(pullIndicatorTimer);
  const el=document.getElementById('pullRefreshIndicator');if(!el)return;
  el.textContent=text;el.classList.toggle('hidden',!visible);
}
let manualPublicRefreshBusy=false;
async function manualPublicRefresh(){
  if(manualPublicRefreshBusy||!canPublicRefresh())return;
  manualPublicRefreshBusy=true;showPullIndicator('↻ 更新中…');
  const buttons=[...document.querySelectorAll('[data-public-refresh]')];buttons.forEach(b=>b.disabled=true);
  try{
    const result=await requestPublicRefresh();
    if(!canPublicRefresh()||result==='cancelled'){showPullIndicator('',false);return;}
    const text={ok:'✓ 最新情報に更新しました',local:'✓ 端末内の情報を更新しました（ローカル）',busy:'自動同期中です。もう一度お試しください',error:'更新できません。通信状態を確認してください'}[result];
    showPullIndicator(text||'更新できませんでした');
    pullIndicatorTimer=setTimeout(()=>showPullIndicator('',false),2200);
  }finally{manualPublicRefreshBusy=false;buttons.forEach(b=>b.disabled=false);}
}
function bindPublicRefresh(){
  document.querySelectorAll('[data-public-refresh]').forEach(b=>b.addEventListener('click',manualPublicRefresh));
  let touch=null;
  const atTop=()=>Math.max(window.scrollY||0,document.documentElement.scrollTop||0,document.body.scrollTop||0)<=1;
  const reset=()=>{touch=null;if(!manualPublicRefreshBusy)showPullIndicator('',false);};
  document.addEventListener('touchstart',e=>{
    if(!canPublicRefresh()||manualPublicRefreshBusy||!atTop()||e.touches.length!==1||e.target.closest('button,input,select,textarea,a,[contenteditable]')){touch=null;return;}
    const t=e.touches[0];touch={x:t.clientX,y:t.clientY,armed:false};
  },{passive:true});
  document.addEventListener('touchmove',e=>{
    if(!touch)return;
    if(!canPublicRefresh()||e.touches.length!==1||!atTop()){reset();return;}
    const t=e.touches[0],dx=t.clientX-touch.x,dy=t.clientY-touch.y;
    if(dy< -8||Math.abs(dx)>Math.max(18,dy)){reset();return;}
    if(dy>0&&e.cancelable)e.preventDefault();
    touch.armed=dy>=72;
    if(dy>=18)showPullIndicator(touch.armed?'指を離して更新':'↓ 下に引いて更新');else showPullIndicator('',false);
  },{passive:false});
  document.addEventListener('touchend',()=>{if(!touch)return;const armed=touch.armed;reset();if(armed)manualPublicRefresh();},{passive:true});
  document.addEventListener('touchcancel',reset,{passive:true});
  window.addEventListener('online',()=>{if(canPublicRefresh())requestPublicRefresh();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&canPublicRefresh())requestPublicRefresh();});
  updatePublicRefreshAvailability();
}
async function syncServerTime(){
  if(!supabaseReady||!sb)return;
  try{const before=Date.now();const {data,error}=await sb.rpc('ekiden_server_time_ms');const after=Date.now();if(error)throw error;serverOffsetMs=Number(data)-Math.round((before+after)/2);renderSyncStatus();}catch(err){console.warn('Supabase time sync failed',err);}
}
async function loadPrivateTeamCodes(){
  privateTeamCodes={};if(!supabaseReady||currentSession?.role!=='admin')return;
  const {data,error}=await sb.rpc('ekiden_list_team_codes');if(error){console.warn(error);return;}
  for(const row of data||[])privateTeamCodes[String(row.team_no)]=String(row.access_code||'');
  renderCurrent();
}
async function setTeamSecret(teamNo,code){
  if(!supabaseReady||!sb)return false;
  const {error}=await sb.rpc('ekiden_set_team_code',{p_team_no:String(teamNo),p_code:String(code)});if(error){console.error(error);toast('チームコードの保存に失敗しました');return false;}
  privateTeamCodes[String(teamNo)]=String(code);return true;
}
async function deleteTeamSecret(teamNo){
  if(!supabaseReady||!sb)return false;
  const {error}=await sb.rpc('ekiden_delete_team_code',{p_team_no:String(teamNo)});if(error){console.error(error);return false;}delete privateTeamCodes[String(teamNo)];return true;
}
async function supabaseRoleLogin(role,identifier,passcode){
  if(!supabaseReady||!sb)return false;
  const {data,error}=await sb.rpc('ekiden_sign_in',{p_role:role,p_identifier:identifier||'',p_passcode:String(passcode||'')});
  if(data?.rate_limited){return false;}
  if(error||!data?.ok)return false;
  currentSession={role,id:data.identifier||identifier||role};await refreshRemoteState();if(role==='admin')await loadPrivateTeamCodes();return true;
}
function practiceSeedState(){
  const f=freshState();f.meta.eventId='practice-'+PRACTICE_ROOM;f.meta.notice='練習用のお知らせです。本番の記録には反映されません。';
  f.settings.eventName='【練習】大豊学園駅伝大会';f.settings.contact='練習用事務局';f.settings.production.codesConfirmed=true;
  for(let i=1;i<=12;i++){
    const no=String(i),letter=String.fromCharCode(64+i),name='練習'+letter+'チーム',members=Array.from({length:5},(_,j)=>({id:'practice-'+i+'-'+(j+1),name:'練習'+letter+'選手'+(j+1),sex:j%2?'女':'男',ageGroup:'小学高学年（5・6年）'}));
    f.teams[no]={teamNo:no,teamName:name,provisionalName:name,accessCode:String(1000+i),source:'lottery',isDemo:true,members,setupStatus:'approved',runners:Array.from({length:15},(_,j)=>({...members[j%5],participantId:members[j%5].id,leg:j+1}))};
    members.forEach(m=>{f.participants[m.id]={...m,teamNo:no,absent:false,isDemo:true};});
  }
  return f;
}
function modeAppUrl(screen='',room=PRACTICE_MODE?PRACTICE_ROOM:''){
  const u=new URL(location.href);u.search='';u.hash='';if(room)u.searchParams.set('practice',room);if(screen)u.searchParams.set('screen',screen);return u;
}
function launchPractice(){window.open(modeAppUrl('',crypto.randomUUID()).href,'_blank','noopener');}
function enqueuePracticeWrite(path,value,remove=false){
  if(!PRACTICE_MODE)return;
  const eventId=currentEventId();
  if(path==='@reset')state=normalizeState(structuredClone(value));else if(remove)removeByPath(state,path);else setByPath(state,path,value);
  pendingQueue.push({id:makeId('pq'),eventId,path,value:structuredClone(value??null),remove});
  saveQueue();saveLocalSnapshot();renderCurrent();void flushPracticeQueue();
}
function applyPracticeSnapshot(data){
  if(!PRACTICE_MODE||!data?.state||!Number.isFinite(Number(data.revision))||Number(data.revision)<practiceRevision)return;
  const previousEvent=currentEventId();practiceRevision=Number(data.revision);state=normalizeState(mergePending(data.state));saveLocalSnapshot();if(previousEvent!==currentEventId()&&currentSession){currentSession=null;currentOperator=null;currentTeamNo=null;clearInterval(heartbeatTimer);go('top');toast('練習がリセットされました。再ログインしてください');}else renderCurrent();
}
async function flushPracticeQueue(){
  if(!PRACTICE_MODE||!practiceClient||!practiceConnected||practiceFlushing)return;
  practiceFlushing=true;
  try{
    while(pendingQueue.length){
      const op=pendingQueue[0];
      const {data,error}=await practiceClient.rpc('ekiden_practice_write_v116',{p_room_id:PRACTICE_ROOM,p_operation_id:op.id,p_event_id:op.eventId||currentEventId(),p_path:op.path,p_value:op.value??null,p_remove:!!op.remove});
      if(error||!data?.state)throw error||new Error('練習同期エラー');
      pendingQueue=pendingQueue.filter(x=>x.id!==op.id);saveQueue();applyPracticeSnapshot(data);if(data.stale)toast('リセット前の練習操作は送信されませんでした');
    }
  }catch(err){practiceConnected=false;console.warn('Practice write pending',err);}
  finally{practiceFlushing=false;renderSyncStatus();}
}
async function readPracticeRoom(){
  if(!PRACTICE_MODE||!practiceClient||practiceReading||practiceFlushing)return false;
  practiceReading=true;
  try{
    const {data,error}=await practiceClient.rpc('ekiden_practice_read_v116',{p_room_id:PRACTICE_ROOM,p_revision:practiceRevision});
    if(error||!data)throw error||new Error('練習データを取得できません');
    practiceConnected=true;applyPracticeSnapshot(data);void flushPracticeQueue();return true;
  }catch(err){practiceConnected=false;console.warn('Practice read unavailable',err);return false;}
  finally{practiceReading=false;renderSyncStatus();}
}
async function initPracticeRoom(){
  if(!PRACTICE_MODE||practiceConnecting)return;
  const config=window.EKIDEN_SUPABASE_CONFIG;
  if(!config?.url||!config?.publishableKey||!window.supabase){renderSyncStatus();return;}
  practiceConnecting=true;
  try{
    if(!practiceClient){
      practiceClient=window.supabase.createClient(config.url,config.publishableKey,{auth:{persistSession:false,autoRefreshToken:true,detectSessionInUrl:false,storageKey:'school-events-ekiden-practice-auth-'+PRACTICE_ROOM}});
      const {error}=await practiceClient.auth.signInAnonymously();if(error){practiceClient=null;throw error;}
    }
    const {data,error}=await practiceClient.rpc('ekiden_practice_open_v116',{p_room_id:PRACTICE_ROOM,p_initial:practiceSeedState()});
    if(error||!data?.state)throw error||new Error('練習ルームがありません');
    practiceConnected=true;applyPracticeSnapshot(data);void flushPracticeQueue();
  }catch(err){practiceConnected=false;console.warn('Practice connection unavailable',err);}
  finally{practiceConnecting=false;renderSyncStatus();}
  if(!practicePollTimer)practicePollTimer=setInterval(()=>{if(document.hidden)return;if(practiceConnected||practiceClient&&practiceRevision>=0)void readPracticeRoom();else void initPracticeRoom();},3000);
}
function startPracticeRace(){
  if(!PRACTICE_MODE||state.meta.raceStatus!=='before')return;
  queueWrite('meta',{...state.meta,raceStatus:'running',startAt:syncedNow(),finishAt:null,timingSafetyVersion:1});toast('練習レースを開始しました');
}
function resetPracticeRoom(){
  if(!PRACTICE_MODE||!confirm('この練習ルームのチーム・記録をリセットします。同じ練習URLを開いているスタッフにも反映されます。本番には影響しません。'))return;
  const seed=practiceSeedState();seed.meta.eventId+='-'+cryptoRandom(8);enqueuePracticeWrite('@reset',seed);resetRecordVideoSettings();currentSession=null;currentOperator=null;currentTeamNo=null;clearInterval(heartbeatTimer);go('top');toast('練習データをリセットしました');
}
function renderPracticeUi(){
  if(!PRACTICE_MODE)return;
  const status=document.getElementById('practiceRaceStatus');if(status)status.textContent=statusLabel();
  const start=document.getElementById('practiceStartBtn');if(start)start.disabled=state.meta.raceStatus!=='before';
  const finish=document.getElementById('practiceFinishBtn');if(finish)finish.disabled=state.meta.raceStatus!=='running';
}
function initPracticeUi(){
  document.documentElement.classList.toggle('practice-mode',PRACTICE_MODE);
  document.querySelectorAll('[data-open-practice]').forEach(b=>b.addEventListener('click',launchPractice));
  if(!PRACTICE_MODE)return;
  document.title='【練習】駅伝大会運営システム';
  const url=modeAppUrl().href,field=document.getElementById('practiceShareUrl');if(field)field.value=url;
  const qr=document.getElementById('practiceRoomQr');if(qr&&window.QRCode)try{new window.QRCode(qr,{text:url,width:132,height:132});}catch(e){}
  document.getElementById('practiceCopyBtn')?.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(url);toast('練習用URLをコピーしました');}catch(e){field?.select();toast('URLを選択しました。コピーしてください');}});
  document.getElementById('practiceExitBtn')?.addEventListener('click',()=>location.assign(modeAppUrl('','').href));
  document.getElementById('practiceStartBtn')?.addEventListener('click',startPracticeRace);
  document.getElementById('practiceFinishBtn')?.addEventListener('click',()=>{if(PRACTICE_MODE&&state.meta.raceStatus==='running')queueWrite('meta',{...state.meta,raceStatus:'finished',finishAt:syncedNow()});});
  document.getElementById('practiceResetBtn')?.addEventListener('click',resetPracticeRoom);
  renderPracticeUi();
}

async function initSupabase(){
  if(PRACTICE_MODE){await initPracticeRoom();return;}
  const config=window.EKIDEN_SUPABASE_CONFIG;
  if(!config?.url||!config?.publishableKey||!window.supabase){supabaseMode=false;supabaseReady=false;renderSyncStatus();return;}
  supabaseMode=true;
  try{
    sb=window.supabase.createClient(config.url,config.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,storageKey:'school-events-ekiden-auth'}});
    let {data:{session}}=await sb.auth.getSession();
    if(!session){const {data,error}=await sb.auth.signInAnonymously();if(error)throw error;session=data.session;}
    supabaseUserId=session?.user?.id||null;supabaseReady=true;supabaseConnected=true;
    await syncServerTime();await refreshRemoteState();
    realtimeChannel=sb.channel('ekiden-kv-changes').on('postgres_changes',{event:'*',schema:'public',table:'ekiden_kv'},payload=>{
      const row=payload.eventType==='DELETE'?payload.old:payload.new;if(!row?.path)return;publicStateRevision++;const beforeEvent=currentEventId();
      if(payload.eventType==='DELETE')removeByPath(state,row.path);else setByPath(state,row.path,row.value);
      // Preserve a later local correction while its earlier measurement is echoed by realtime.
      for(const op of pendingQueue){if(op.path===row.path||op.path.startsWith(row.path+'/')||row.path.startsWith(op.path+'/')){if(op.remove)removeByPath(state,op.path);else setByPath(state,op.path,op.value);}}
      if(row.path==='meta'&&currentEventId()!==beforeEvent&&currentSession&&currentSession.role!=='admin'){
        currentSession=null;currentOperator=null;currentTeamNo=null;clearInterval(heartbeatTimer);go('top');toast('大会が切り替わりました。必要に応じて再ログインしてください');
      }
      saveLocalSnapshot();renderCurrent();
    }).subscribe(status=>{supabaseConnected=status==='SUBSCRIBED';renderSyncStatus();if(supabaseConnected){flushQueue();if(canPublicRefresh())requestPublicRefresh();}});
    serverTimeTimer=setInterval(syncServerTime,60000);renderSyncStatus();flushQueue();
  }catch(err){console.error(err);supabaseMode=false;supabaseReady=false;supabaseConnected=false;toast('Supabase接続に失敗。ローカルモードで続行します');renderSyncStatus();}
}

function renderSyncStatus(){
  const badge=document.getElementById('syncBadge'),cb=document.getElementById('connectionBadge'),cd=document.getElementById('connectionDetail'),pc=document.getElementById('pendingCount'),so=document.getElementById('serverOffsetLabel');
  if(PRACTICE_MODE){const label=practiceConnected?'練習・共有同期中':'練習・端末内のみ';if(badge)badge.textContent=label;if(cb){cb.textContent=practiceConnected?'練習 ONLINE':'練習 LOCAL';cb.className='mini-badge '+(practiceConnected?'online':'warning');}if(cd)cd.textContent=practiceConnected?'同じ練習用URLの端末だけで共有。本番とは完全に別です。':'練習データのみ端末に保存中。共有するには追加SQLと通信を確認してください。';if(pc)pc.textContent=String(pendingQueue.length);if(so)so.textContent='0 ms';const info=document.getElementById('practiceSyncText');if(info)info.textContent=label;const cs=document.getElementById('clockStatus');if(cs)cs.textContent='練習用の端末時刻';return;}
  if(badge)badge.textContent=supabaseMode?(supabaseConnected?'Supabase同期中':'Supabase待機中'):'ローカルモード';
  if(cb){cb.textContent=supabaseMode?(supabaseConnected?'ONLINE':'OFFLINE'):'LOCAL';cb.className='mini-badge '+(supabaseConnected?'online':'');}
  if(cd)cd.textContent=supabaseMode?(supabaseConnected?'複数端末でSupabaseリアルタイム同期しています。':'通信復旧後に未送信データを再送します。'):'同一ブラウザ内のみ。Supabase設定後に複数端末同期します。';
  if(pc)pc.textContent=String(pendingQueue.length);if(so)so.textContent=`${Math.round(serverOffsetMs)} ms`;
  const cs=document.getElementById('clockStatus');if(cs)cs.textContent=supabaseMode?`Supabase基準の時刻補正：${Math.round(serverOffsetMs)} ms`:'端末時刻で計測（ローカルモード）';
}

// ---------- Screen navigation ----------
const screens=[...document.querySelectorAll('.screen')];
function go(name){
  hideRoleCodes();
  const loginTab=name==='team-login'?'team':name==='timer-login'?'official':null;
  if(name==='team-login')name='timer-login';
  if(name==='team-setup')teamSetupRenderKey='';
  if(!PUBLIC_REFRESH_SCREENS.has(name))publicRefreshEpoch++;
  currentScreen=name; updatePublicRefreshAvailability();if(!canPublicRefresh())showPullIndicator('',false); screens.forEach(s=>s.classList.toggle('active',s.id===`screen-${name}`));
  document.getElementById('appTopbar').classList.toggle('hidden',name==='top');
  const titles={'entry':'参加申込','entry-complete':'申込完了','funrun-entry':'ファンラン受付','funrun-complete':'ファンラン受付完了','admin-login':'管理者ログイン','timer-login':'計測係ログイン','admin':'管理者画面','timer':'運営計測','team-setup':'チーム出走登録','team-timer':'チーム参考計測','participant':'参加者・閲覧画面','participant-flow':'大会当日の流れ','team-detail':'チーム詳細・編集'};
  document.getElementById('topbarTitle').textContent=titles[name]||'駅伝大会運営システム';
  if(loginTab)selectLoginTab(loginTab);
  renderCurrent(); window.scrollTo({top:0,behavior:'smooth'});
  if(canPublicRefresh()&&supabaseReady)requestPublicRefresh();
}
function renderCurrent(){
  renderSyncStatus();
  renderTopStatus();renderPracticeUi();
  if(currentScreen==='timer-login')renderTeamLoginOptions();
  if(currentScreen==='entry')renderEntry();
  if(currentScreen==='funrun-entry')renderFunRunEntry();
  if(currentScreen==='admin')renderAdmin();
  if(currentScreen==='timer')renderTimer();
  if(currentScreen==='team-setup')renderTeamSetup();
  if(currentScreen==='team-timer')renderTeamTimer();
  if(currentScreen==='participant')renderParticipant();
  if(currentScreen==='participant-flow')renderParticipantFlow();
  if(currentScreen==='team-detail')renderTeamDetail();
}
document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.go)));
document.getElementById('homeBtn').addEventListener('click',async()=>{await releaseCurrentLock();go('top');});
document.getElementById('menuBtn').addEventListener('click',async()=>{await releaseCurrentLock();go('top');});

// ---------- Login ----------
document.getElementById('adminLoginBtn').addEventListener('click',async()=>{
  const code=document.getElementById('adminPin').value.trim();if(!/^\d{4}$/.test(code)){toast('管理者コードは半角数字4桁です');return;}const ok=supabaseMode?await supabaseRoleLogin('admin','admin',code):await verifyCode('admin',code);if(ok){document.getElementById('adminPin').value='';if(!supabaseMode)currentSession={role:'admin'};go('admin');}else toast('アクセスコードが違うか、試行制限中です');
});
let pendingQrTeamNo=new URLSearchParams(location.search).get('team')||'';
let teamLoginListSignature='';
function renderTeamLoginOptions(){
  const select=document.getElementById('teamLoginNo'),hint=document.getElementById('teamLoginNoHint'),button=document.getElementById('teamEnterBtn');if(!select)return;
  const teams=teamList(),items=teams.map(t=>{const no=String(t.teamNo),label=t.provisionalName|| (t.source==='lottery'?provisionalTeamName(no):'');const formal=t.teamName||'';return [no,`${no}番${label?'｜'+label:''}${formal&&formal!==label?'｜'+formal:''}`];});
  const previous=select.value,signature=JSON.stringify(items);
  if(signature!==teamLoginListSignature){select.innerHTML='<option value="">チームを選択</option>'+items.map(([no,label])=>`<option value="${esc(no)}">${esc(label)}</option>`).join('');teamLoginListSignature=signature;}
  const wanted=previous||pendingQrTeamNo;
  if(wanted&&items.some(([no])=>no===wanted)){select.value=wanted;if(pendingQrTeamNo===wanted)pendingQrTeamNo='';}
  else select.value='';
  if(previous&&previous!==select.value)document.getElementById('teamLoginCode').value='';
  button.disabled=!select.value;
  hint.textContent=!items.length?'チームがまだ表示されていません。本部のチーム作成・通信同期をお待ちください。':pendingQrTeamNo?'QRのチームが見つかりません。同期を待つか、本部の用紙の番号を選んでください。':'本部から受け取った用紙のチーム番号を選択してください。';
}
document.getElementById('teamLoginNo').addEventListener('change',()=>{pendingQrTeamNo='';document.getElementById('teamLoginCode').value='';renderTeamLoginOptions();});
function selectLoginTab(tab){
  const official=tab==='official';
  document.querySelectorAll('[data-login-tab]').forEach(x=>{const active=x.dataset.loginTab===tab;x.classList.toggle('active',active);x.setAttribute('aria-selected',String(active));});
  document.getElementById('officialLoginPane').classList.toggle('active',official);document.getElementById('teamLoginPane').classList.toggle('active',!official);
  if(!official)renderTeamLoginOptions();
  const title=official?'計測係ログイン':'チーム出走登録 ログイン';document.getElementById('sharedLoginHeading').textContent=title;document.getElementById('topbarTitle').textContent=title;
}
document.querySelectorAll('[data-login-tab]').forEach(btn=>btn.addEventListener('click',()=>selectLoginTab(btn.dataset.loginTab)));
document.querySelectorAll('#operatorSelector button').forEach(btn=>btn.addEventListener('click',()=>{
  currentOperator=btn.dataset.op; document.querySelectorAll('#operatorSelector button').forEach(b=>b.classList.toggle('selected',b===btn));document.getElementById('timerEnterBtn').disabled=false;
}));
document.getElementById('timerEnterBtn').addEventListener('click',async()=>{
  if(!currentOperator)return;const code=document.getElementById('operatorPin').value.trim();if(weakRolePin(code)){toast('事務局から案内された本番用の数字4桁を入力してください');return;}const ok=supabaseMode?await supabaseRoleLogin('operator',currentOperator,code):await verifyCode('operator',code,currentOperator);if(!ok){toast('アクセスコードが違うか、試行制限中です。事務局に確認してください');return;}document.getElementById('operatorPin').value='';if(!supabaseMode)currentSession={role:'operator',id:currentOperator};if(!(await claimLock('operators',currentOperator))){if(supabaseMode)await sb.rpc('ekiden_sign_out');toast(`計測係${currentOperator}は別端末で使用中です`);return;}startHeartbeat();go('timer');
});
document.getElementById('teamEnterBtn').addEventListener('click',async()=>{
  const no=document.getElementById('teamLoginNo').value.trim();const code=document.getElementById('teamLoginCode').value.trim();const t=getTeam(no);
  if(!t){toast('チーム番号が見つかりません');return;}const ok=supabaseMode?await supabaseRoleLogin('team',String(t.teamNo),code):String(t.accessCode||'')===String(code);if(!ok){toast('チーム用アクセスコードが違います');return;}currentTeamNo=String(t.teamNo);if(!supabaseMode)currentSession={role:'team',id:String(t.teamNo)};if(!(await claimLock('teams',String(t.teamNo)))){if(supabaseMode)await sb.rpc('ekiden_sign_out');toast('このチーム画面は別端末で使用中です');return;}document.getElementById('teamLoginCode').value='';startHeartbeat();go('team-setup');
});

async function claimLock(kind,id){
  const path=`locks/${kind}/${id}`;const now=syncedNow();const val={deviceId:DEVICE_ID,lastSeen:now};
  if(supabaseMode&&supabaseReady){const {data,error}=await sb.rpc('ekiden_claim_lock',{p_kind:kind,p_identifier:String(id),p_device_id:DEVICE_ID});if(error){console.warn(error);return false;}return !!data;}
  const cur=state.locks?.[kind]?.[id];if(cur&&cur.deviceId!==DEVICE_ID&&now-cur.lastSeen<LOCK_STALE_MS)return false;if(PRACTICE_MODE)queueWrite(path,val);else localApply(path,val);return true;
}
function startHeartbeat(){clearInterval(heartbeatTimer);heartbeatTimer=setInterval(async()=>{if(!currentSession||!['operator','team'].includes(currentSession.role))return;const kind=currentSession.role==='operator'?'operators':'teams';if(supabaseMode&&supabaseReady)await sb.rpc('ekiden_claim_lock',{p_kind:kind,p_identifier:String(currentSession.id),p_device_id:DEVICE_ID});else queueWrite(`locks/${kind}/${currentSession.id}`,{deviceId:DEVICE_ID,lastSeen:syncedNow()});},HEARTBEAT_MS);}
async function releaseCurrentLock(){
  actualRunnerDraft=null;actualRunnerTeamNo='';recordRankDraft=null;resetRecordVideoSettings();legacyCleanupReview=null;const cleanupList=document.getElementById('legacyCleanupList');if(cleanupList)cleanupList.innerHTML='';const cleanupSummary=document.getElementById('legacyCleanupSummary');if(cleanupSummary)cleanupSummary.textContent='';const cleanupBtn=document.getElementById('executeLegacyCleanupBtn');if(cleanupBtn)cleanupBtn.disabled=true;
  hideRoleCodes();
  clearInterval(heartbeatTimer);heartbeatTimer=null;
  if(currentSession&&['operator','team'].includes(currentSession.role)){const kind=currentSession.role==='operator'?'operators':'teams';if(supabaseMode&&supabaseReady)await sb.rpc('ekiden_release_lock',{p_kind:kind,p_identifier:String(currentSession.id),p_device_id:DEVICE_ID});else {const path=`locks/${kind}/${currentSession.id}`;const cur=kind==='operators'?state.locks.operators?.[currentSession.id]:state.locks.teams?.[currentSession.id];if(cur?.deviceId===DEVICE_ID)queueWrite(path,null,true);}}
  if(supabaseMode&&supabaseReady&&currentSession){await sb.rpc('ekiden_sign_out');privateTeamCodes={};}
  currentSession=null;currentOperator=null;currentTeamNo=null;if(supabaseMode&&supabaseReady)await refreshRemoteState();
}

// ---------- Data computation ----------
function activeOfficialMeasurements(teamNo=null){
  return Object.values(state.officialMeasurements||{}).filter(m=>m&&m.status!=='deleted'&&(teamNo==null||String(m.teamNo)===String(teamNo))).sort((a,b)=>a.at-b.at);
}
function activeTeamMeasurements(teamNo=null){
  const flat=[];Object.values(state.teamMeasurements||{}).forEach(bucket=>Object.values(bucket||{}).forEach(m=>{if(m&&m.status!=='deleted'&&(teamNo==null||String(m.teamNo)===String(teamNo)))flat.push(m);}));return flat.sort((a,b)=>a.at-b.at);
}
function clusterRows(rows,keyFn){
  const groups=[];for(const row of rows){const key=keyFn(row);let g=groups.at(-1);if(!g||g.key!==key||row.at-g.lastAt>PASSAGE_WINDOW_MS){g={key,rows:[],lastAt:row.at};groups.push(g);}g.rows.push(row);g.lastAt=row.at;}return groups;
}
function officialGroups(teamNo){
  const rows=activeOfficialMeasurements(teamNo);const rawGroups=clusterRows(rows,r=>String(r.teamNo));
  return rawGroups.map(g=>{
    const byOp={};g.rows.forEach(r=>{if(!byOp[r.operator]||r.at<byOp[r.operator].at)byOp[r.operator]=r;});const uniq=Object.values(byOp).sort((a,b)=>a.at-b.at);const times=uniq.map(r=>r.at).sort((a,b)=>a-b);
    let at=times[0];if(times.length===2)at=Math.round((times[0]+times[1])/2);if(times.length>=3)at=times[Math.floor(times.length/2)];const spread=times.length>1?times.at(-1)-times[0]:0;
    return {eventId:`off_${g.rows[0].id}`,source:'official',teamNo:String(g.rows[0].teamNo),rawIds:g.rows.map(r=>r.id),usedRows:uniq,at,spread,count:uniq.length,review:spread>SPREAD_WARNING_MS};
  });
}
function teamGroups(teamNo){
  const rows=activeTeamMeasurements(teamNo);const rawGroups=clusterRows(rows,r=>String(r.teamNo));
  return rawGroups.map(g=>({eventId:`team_${g.rows[0].id}`,source:'team',teamNo:String(g.rows[0].teamNo),rawIds:g.rows.map(r=>r.id),at:g.rows[0].at,count:1,spread:0,review:false}));
}
function isTeamGroupMatched(tg){return officialGroups(tg.teamNo).some(og=>Math.abs(og.at-tg.at)<=PASSAGE_WINDOW_MS);}
function timingSafetyEnabled(){return Number(state.meta?.timingSafetyVersion)===1;}
const SAFE_MIN_PACE_MS_PER_KM=150000;
function timingSafetyAnalysis(teamNo){
  const count=getLegCount(),events=officialGroups(teamNo).slice();
  teamGroups(teamNo).forEach(g=>{if(state.adoptions?.[g.eventId]?.active)events.push({...g,source:'team-adopted'});});
  events.sort((a,b)=>a.at-b.at);
  const accepted=[],pending=[];
  let last=state.meta?.startAt??null;
  for(const e of events){
    const leg=accepted.length+1,officialAt=state.overrides?.[e.eventId]?.officialAt??e.at;
    const distance=getLegDistance(leg),limit=distance?Math.round(distance*SAFE_MIN_PACE_MS_PER_KM):5000;
    const elapsed=last!=null?officialAt-last:null;
    const short=elapsed!=null&&elapsed<limit;
    const manual=e.source==='team-adopted'||e.rawIds.some(id=>state.officialMeasurements?.[id]?.manualConfirmed===true);
    const reasons=[];
    if(leg>count)reasons.push('全区間完了後の追加計測');
    if(e.source==='official'&&!manual){if(e.count<2)reasons.push('1人のみ計測');if(short)reasons.push('短すぎるタイム（基準 '+fmtClock(limit)+'）');}
    if(elapsed!=null&&elapsed<=0)reasons.push('通過時刻の前後関係');
    if(reasons.length){pending.push({...e,leg,officialAt,elapsed,limit,short,reason:reasons.join('・'),extra:leg>count,manual});continue;}
    accepted.push({...e,leg,officialAt,override:!!state.overrides?.[e.eventId]});last=officialAt;
  }
  return {accepted,pending};
}
function timingReviewList(){return timingSafetyEnabled()?teamList().flatMap(t=>timingSafetyAnalysis(t.teamNo).pending).sort((a,b)=>a.at-b.at):[];}
function computedPasses(teamNo=null){
  const teams=teamNo!=null?[getTeam(teamNo)].filter(Boolean):teamList();const all=[];
  for(const t of teams){
    if(timingSafetyEnabled()){all.push(...timingSafetyAnalysis(t.teamNo).accepted.map(e=>({...e,teamName:t.teamName})));continue;}
    let events=officialGroups(t.teamNo).slice();
    teamGroups(t.teamNo).forEach(g=>{if(state.adoptions?.[g.eventId]?.active)events.push({...g,source:'team-adopted'});});
    events=events.sort((a,b)=>a.at-b.at).slice(0,getLegCount());
    events.forEach((e,i)=>{const ov=state.overrides?.[e.eventId];all.push({...e,teamName:t.teamName,leg:i+1,officialAt:ov?.officialAt??e.at,override:!!ov});});
  }
  return all;
}
function passesForTeam(teamNo){return computedPasses(teamNo).sort((a,b)=>a.leg-b.leg);}
function teamProgress(teamNo){return passesForTeam(teamNo).length;}
function teamTotal(teamNo){const p=passesForTeam(teamNo).at(-1);return p&&state.meta.startAt?p.officialAt-state.meta.startAt:null;}
function lapTime(pass){if(!pass||!state.meta.startAt)return null;const prev=passesForTeam(pass.teamNo).find(x=>x.leg===pass.leg-1);return pass.officialAt-(prev?.officialAt??state.meta.startAt);}

function isEstimatedPass(eventId){return state.overrides?.[eventId]?.estimated===true;}
function lapHasEstimatedPass(pass,passes=null){
  if(!pass)return false;
  const prev=(passes||passesForTeam(pass.teamNo)).find(x=>String(x.teamNo)===String(pass.teamNo)&&x.leg===pass.leg-1);
  return isEstimatedPass(pass.eventId)||!!(prev&&isEstimatedPass(prev.eventId));
}
// The issuance check is independent of the live timing safety mode; it also scans old races.
const CERT_CHECK_MIN_PACE=150000,CERT_CHECK_MAX_PACE=510000;
// Pair analysis is advisory only. A late/early middle crossing transfers time
// between the two adjacent laps; preserve their sum and never change raw taps.
const PAIR_RELATIVE_DEVIATION=0.20,PAIR_TOTAL_TOLERANCE=0.30;
function pairMedian(values){
  const a=values.slice().sort((x,y)=>x-y),m=Math.floor(a.length/2);
  return a.length?(a.length%2?a[m]:(a[m-1]+a[m])/2):null;
}
function pairPaceNormal(pace){return Number.isFinite(pace)&&pace>=CERT_CHECK_MIN_PACE&&pace<=CERT_CHECK_MAX_PACE;}
function pairKey(no,leg){return JSON.stringify([String(no),Number(leg)]);}
function pairLapRows(passes){
  const map=new Map(passes.map(p=>[pairKey(p.teamNo,p.leg),p]));
  return passes.map(p=>{
    const prev=map.get(pairKey(p.teamNo,p.leg-1)),start=prev?.officialAt??(p.leg===1?state.meta?.startAt:null);
    const lap=Number.isFinite(start)&&Number.isFinite(p.officialAt)?p.officialAt-start:null,distance=getLegDistance(p.leg);
    const pace=distance&&Number.isFinite(lap)?lap/distance:null;
    const extreme=Number.isFinite(pace)&&pace>0?(pace<CERT_CHECK_MIN_PACE?'fast':pace>CERT_CHECK_MAX_PACE?'slow':''):'';
    const runner=runnerFor(p.teamNo,p.leg)||{},runnerId=certificateRunnerId(getTeam(p.teamNo),runner);
    return {p,prev,start,lap,distance,pace,extreme,runnerName:runner.name||'',runnerId,
      corrected:!!(p.override||prev?.override),estimated:lapHasEstimatedPass(p,passes)};
  });
}
function pairReference(target,referenceRows){
  // Use only verified participant IDs; do not identify two people by name alone.
  const own=target.runnerId?referenceRows.filter(r=>r.runnerId===target.runnerId):[];
  if(own.length)return {pace:pairMedian(own.map(r=>r.pace)),count:own.length,kind:'person',label:'同じ選手の他区間（'+own.length+'件の中央値）'};
  const nearby=referenceRows.filter(r=>String(r.p.teamNo)===String(target.p.teamNo)).sort((a,b)=>Math.abs(a.p.leg-target.p.leg)-Math.abs(b.p.leg-target.p.leg)||a.p.leg-b.p.leg).slice(0,4);
  if(nearby.length>=2)return {pace:pairMedian(nearby.map(r=>r.pace)),count:nearby.length,kind:'team',label:'同チームの近い正常区間（'+nearby.length+'件の中央値）'};
  return null;
}
function adjacentTimingPairs(rows,pending){
  const map=new Map(rows.map(r=>[pairKey(r.p.teamNo,r.p.leg),r]));
  const pendingTeams=new Set(pending.map(g=>String(g.teamNo)));
  // Exclude both the obvious outliers and their immediate neighbours from
  // reference data: a faulty boundary may contaminate the neighbouring lap.
  const safeReferenceRows=rows.filter(r=>pairPaceNormal(r.pace)&&!r.corrected&&!r.estimated&&
    !map.get(pairKey(r.p.teamNo,r.p.leg-1))?.extreme&&!map.get(pairKey(r.p.teamNo,r.p.leg+1))?.extreme);
  const out=[];
  for(const left of rows){
    const right=map.get(pairKey(left.p.teamNo,left.p.leg+1));
    if(!right||!left.distance||!right.distance||!(left.lap>0&&right.lap>0)||(!left.extreme&&!right.extreme))continue;
    if(right.prev?.eventId!==left.p.eventId)continue;
    const opposite=!!(left.extreme&&right.extreme&&left.extreme!==right.extreme);
    if(left.extreme&&right.extreme&&!opposite)continue;
    const refs=safeReferenceRows.filter(r=>r.p.eventId!==left.p.eventId&&r.p.eventId!==right.p.eventId);
    const leftRef=pairReference(left,refs),rightRef=pairReference(right,refs);
    const expLeft=leftRef?leftRef.pace*left.distance:null,expRight=rightRef?rightRef.pace*right.distance:null;
    const total=left.lap+right.lap,average=total/(left.distance+right.distance);
    const aggregateNormal=pairPaceNormal(average);
    const expectedTotal=expLeft!=null&&expRight!=null?expLeft+expRight:null;
    const aggregateNear=expectedTotal!=null&&Math.abs(total/expectedTotal-1)<=PAIR_TOTAL_TOLERANCE;
    // A lone absolute outlier is only paired when the other leg deviates in
    // the opposite direction from its reference, and the combined time fits.
    const relative=!!(!opposite&&expLeft&&expRight&&aggregateNormal&&aggregateNear&&(
      (left.extreme==='fast'&&!right.extreme&&right.lap>=expRight*(1+PAIR_RELATIVE_DEVIATION))||
      (left.extreme==='slow'&&!right.extreme&&right.lap<=expRight*(1-PAIR_RELATIVE_DEVIATION))||
      (right.extreme==='fast'&&!left.extreme&&left.lap>=expLeft*(1+PAIR_RELATIVE_DEVIATION))||
      (right.extreme==='slow'&&!left.extreme&&left.lap<=expLeft*(1-PAIR_RELATIVE_DEVIATION))
    ));
    if(!opposite&&!relative)continue;
    const single=left.p.source==='official'&&Number(left.p.count)===1;
    const priority=opposite?(aggregateNormal?(single?'非常に高い':'高い'):'高い'):'参考候補';
    const reasons=[opposite?'前後で速すぎる・遅すぎる記録が連続':'一方が異常範囲、もう一方も基準より逆方向に20%以上ずれている',
      aggregateNormal?'2区間の合計ペースは基準範囲内':'2区間の合計ペースも基準範囲外',
      ...(expectedTotal!=null?[aggregateNear?'比較記録から見ても合計が近い（±30%以内）':'比較記録から見た合計との差が大きい']:[]),
      ...(single?['境界の通過は1人のみ計測']:[])];
    let propose=null,blocked='';
    if(!aggregateNormal||!aggregateNear)blocked='2区間の合計が比較記録から見て妥当と判断できないため、推定案なし';
    if(!leftRef||!rightRef)blocked='同じ選手・同チームの比較記録が不足しているため、推定案なし';
    if(!blocked){
      const newLeft=Math.round(total*expLeft/expectedTotal),newRight=total-newLeft;
      const proposeAt=left.start+newLeft;
      if(newLeft>0&&newRight>0&&pairPaceNormal(newLeft/left.distance)&&pairPaceNormal(newRight/right.distance)&&proposeAt!==left.p.officialAt){
        propose={left:newLeft,right:newRight,at:proposeAt};
      }else blocked='前後とも妥当なペースになる補正案を計算できません';
    }
    // Do not overwrite a previously corrected endpoint or infer a boundary
    // while a team has unconfirmed crossings; use normal manual review.
    if(left.corrected||right.corrected){propose=null;blocked='前後に修正済みの通過時刻があるため、計測管理で個別確認してください';}
    const applyBlocked=state.meta?.raceStatus!=='finished'?'大会終了後に適用できます（競技中は生計測を確認してください）':
      pendingTeams.has(String(left.p.teamNo))?'このチームに未確定の通過があるため、先に計測管理で確認してください':'';
    const key=left.p.eventId;
    const signature=JSON.stringify([state.meta?.eventId??null,state.meta?.startAt,left.p.eventId,right.p.eventId,left.start,left.p.officialAt,right.p.officialAt,left.distance,right.distance,leftRef,rightRef,propose,blocked,applyBlocked]);
    out.push({key,signature,left,right,total,average,leftRef,rightRef,propose,blocked,applyBlocked,opposite,single,priority,reasons});
  }
  const level=p=>p.priority==='非常に高い'?0:p.priority==='高い'?1:2;
  return out.sort((a,b)=>level(a)-level(b)||naturalCompare(a.left.p.teamNo,b.left.p.teamNo)||a.left.p.leg-b.left.p.leg);
}
function pairExactDuration(ms){
  if(!Number.isFinite(ms)||ms<0)return '未算出';
  return fmtClock(ms).split('.')[0]+'.'+String(Math.round(ms)%1000).padStart(3,'0');
}
function pairTitle(pair){return 'チーム'+pair.left.p.teamNo+' '+(pair.left.p.teamName||'')+'・第'+pair.left.p.leg+'〜'+pair.right.p.leg+'区間';}
function pairProposalSummary(pair){
  return ['第'+pair.left.p.leg+'区間 '+pairExactDuration(pair.left.lap)+' → '+pairExactDuration(pair.propose.left),
    '第'+pair.right.p.leg+'区間 '+pairExactDuration(pair.right.lap)+' → '+pairExactDuration(pair.propose.right),
    '2区間の合計 '+pairExactDuration(pair.total)+'（変更なし）',
    '第'+pair.left.p.leg+'区間の正式通過時刻 '+recordExcelStamp(pair.left.p.officialAt)+' → '+recordExcelStamp(pair.propose.at)+' JST'].join('\n');
}
function applyAdjacentTimingProposal(key,shownSignature){
  if(!confirmSavedActualRunners())return;
  if(currentSession?.role!=='admin'){toast('管理者としてログインしてください');return;}
  let pair=certificateTimeCheck().pairs.find(p=>p.key===key);
  if(!pair||pair.signature!==shownSignature||!pair.propose||pair.applyBlocked){toast('記録または補正案が更新されました。もう一度確認してください');return;}
  if(!confirm(pairTitle(pair)+'\n'+pairProposalSummary(pair)+'\n\nこれは実測ではなく推定値です。生計測を照合したうえで、正式記録に採用しますか？\n該当2区間の記録証に推定補正の注記が付きます。'))return;
  // Recompute after acknowledgement, and never overwrite an existing override.
  pair=certificateTimeCheck().pairs.find(p=>p.key===key);
  if(!pair||pair.signature!==shownSignature||!pair.propose||pair.applyBlocked||state.overrides?.[key]){toast('記録が更新されたため適用しませんでした');return;}
  const {left,right,propose}=pair;
  queueWrite('overrides/'+key,{officialAt:propose.at,updatedAt:syncedNow(),estimated:true,
    estimateProposal:{method:'adjacent-v122',originalAt:left.p.officialAt,officialAt:propose.at,previousAt:left.start,nextAt:right.p.officialAt,
      before:[left.lap,right.lap],after:[propose.left,propose.right],reference:[pair.leftRef,pair.rightRef]}});
  toast('推定補正案を採用しました（2区間の合計タイムは変更なし）');
}
function isActiveAdjacentProposal(override){
  return override?.estimated===true&&override.estimateProposal?.method==='adjacent-v122'&&override.officialAt===override.estimateProposal.officialAt;
}
function undoAdjacentTimingProposal(key){
  if(currentSession?.role!=='admin'||state.meta?.raceStatus!=='finished')return;
  const saved=state.overrides?.[key];
  if(!isActiveAdjacentProposal(saved))return;
  const canUndo=()=>{
    const p=computedPasses().find(x=>x.eventId===key);if(!p)return false;
    const passes=passesForTeam(p.teamNo),prev=passes.find(x=>x.leg===p.leg-1),next=passes.find(x=>x.leg===p.leg+1),audit=saved.estimateProposal;
    return p.at===audit.originalAt&&(prev?.officialAt??state.meta?.startAt)===audit.previousAt&&next?.officialAt===audit.nextAt&&!timingReviewList().some(g=>String(g.teamNo)===String(p.teamNo));
  };
  if(!canUndo()){toast('前後の記録が変更されているため、計測管理で個別に修正してください');return;}
  if(!confirm('この推定補正案の採用を取り消し、元の計測による正式時刻に戻しますか？'))return;
  if(state.overrides?.[key]!==saved||!isActiveAdjacentProposal(state.overrides?.[key])||!canUndo()){toast('記録が更新されたため取り消しませんでした');return;}
  queueWrite('overrides/'+key,null,true);toast('推定補正案の採用を取り消しました');
}
function adjacentTimingPairHtml(pair){
  const {left,right,propose}=pair;
  const row=(lap,newLap)=>`<tr><th>第${lap.p.leg}区間${lap.runnerName?' '+esc(lap.runnerName):''}</th><td>${pairExactDuration(lap.lap)}</td>${propose?`<td><strong>${pairExactDuration(newLap)}</strong></td>`:''}</tr>`;
  return `<section class="pair-review-card ${pair.opposite?'pair-review-high':''}"><div class="pair-review-heading"><strong>${esc(pairTitle(pair))}</strong><span class="pair-priority">${esc(pair.priority==='参考候補'?'参考候補':'計測ミスの疑い：'+pair.priority)}</span></div>
    <ul class="pair-reasons">${pair.reasons.map(r=>`<li>${esc(r)}</li>`).join('')}</ul>
    <table class="data-table pair-time-table"><thead><tr><th>区間</th><th>現在のタイム</th>${propose?'<th>推定補正案</th>':''}</tr></thead><tbody>${row(left,propose?.left)}${row(right,propose?.right)}<tr><th>2区間合計</th><td>${pairExactDuration(pair.total)}</td>${propose?`<td>${pairExactDuration(pair.total)}（不変）</td>`:''}</tr></tbody></table>
    ${propose?`<div class="pair-ref"><b>推定根拠：</b>第${left.p.leg}区間：${esc(pair.leftRef.label)}／第${right.p.leg}区間：${esc(pair.rightRef.label)}<br>2区間合計を基準ペース×距離の比で配分。<br>補正する通過時刻：${esc(recordExcelStamp(left.p.officialAt))} → ${esc(recordExcelStamp(propose.at))} JST</div>`:''}
    ${pair.blocked?`<p class="hint">${esc(pair.blocked)}</p>`:''}${propose&&pair.applyBlocked?`<p class="hint">${esc(pair.applyBlocked)}</p>`:''}
    ${propose&&!pair.applyBlocked?`<button class="secondary-btn pair-apply-btn" type="button" data-apply-pair="${esc(pair.key)}">確認して推定補正案を採用</button>`:''}</section>`;
}
function certificateTimeCheck(){
  const passes=computedPasses().sort((a,b)=>naturalCompare(a.teamNo,b.teamNo)||a.leg-b.leg);
  const rows=pairLapRows(passes),pending=timingReviewList(),anomalies=[],missingDistances=new Set(),estimated=[];
  for(const r of rows){
    const {p,lap,distance,pace}=r;
    if(r.estimated)estimated.push(p);
    if(!distance)missingDistances.add(p.leg);
    let reason='';
    if(!Number.isFinite(lap))reason='タイムを算出できません';
    else if(lap<=0)reason='通過時刻の前後関係';
    else if(pace!=null&&pace<CERT_CHECK_MIN_PACE)reason='速すぎる可能性';
    else if(pace!=null&&pace>CERT_CHECK_MAX_PACE)reason='遅すぎる可能性';
    if(reason)anomalies.push({p,lap,distance,pace,reason});
  }
  return {anomalies,missingDistances:[...missingDistances].sort((a,b)=>a-b),pending,estimated,passCount:passes.length,pairs:adjacentTimingPairs(rows,pending)};
}
function certificateCheckLabel(row){
  const {p,lap,distance,pace,reason}=row;
  return `チーム${p.teamNo} ${p.teamName||''} 第${p.leg}区間${runnerFor(p.teamNo,p.leg)?.name?' '+runnerFor(p.teamNo,p.leg).name:''}：${Number.isFinite(lap)?(lap<0?'-':'')+fmtClock(Math.abs(lap)):'未算出'}${distance?'（'+formatDistanceKm(distance)+'）':''}／${reason}${pace>0?'・'+fmtClock(pace)+'/km':''}`;
}
function renderCertificateTimeCheck(){
  const check=certificateTimeCheck();
  for(const id of ['certificateTimeCheck','adminPairTimeCheck'])renderCertificateTimeCheckPanel(id,check);
}
function renderCertificateTimeCheckPanel(id,check){
  const el=document.getElementById(id);if(!el)return;
  const {anomalies,pending,missingDistances,estimated,passCount,pairs}=check;
  const hasWarnings=anomalies.length||pending.length||missingDistances.length||pairs.length;
  el.classList.toggle('has-warnings',!!hasWarnings);
  el.innerHTML=`<div class="certificate-check-heading"><strong>${hasWarnings?'⚠ 発行前に記録を確認してください':passCount?'✓ タイムの目安チェック：異常候補なし':'正式通過記録はまだありません'}</strong><small>速い目安：2分30秒/km未満　遅い目安：8分30秒/km超</small></div>
    ${pairs.length?`<h3 class="pair-review-title">前後の区間を分析した計測ミス候補（${pairs.length}組）</h3><p class="hint">推定案は実測値ではありません。生計測を確認してから1組ずつ採用してください。2区間の合計は変更しません。</p><div class="pair-review-list">${pairs.map(adjacentTimingPairHtml).join('')}</div>`:''}
    ${anomalies.length?`<ul class="certificate-check-list">${anomalies.map(r=>`<li>${esc(certificateCheckLabel(r))}</li>`).join('')}</ul>`:''}
    ${pending.length?`<p>未確定の通過候補：${pending.length}件（計測管理で確認・確定または取消）</p>`:''}
    ${missingDistances.length?`<p>距離未設定の区間：${esc(missingDistances.join('、'))}（速度判定できません）</p>`:''}
    ${estimated.length?`<p>推定補正を含む区間：${estimated.length}件（該当する個人記録証に注記）</p>`:''}
    <p class="hint">数値は確認の目安であり、実測の正しい記録を除外するものではありません。発行時にも再確認します。</p>
    ${id==='certificateTimeCheck'&&(hasWarnings||estimated.length)?`<button class="secondary-btn" type="button" data-open-timing-check>計測管理で記録を確認する</button>`:''}`;
  el.querySelectorAll('[data-apply-pair]').forEach(b=>{
    const pair=pairs.find(p=>p.key===b.dataset.applyPair);
    if(pair)b.addEventListener('click',()=>applyAdjacentTimingProposal(pair.key,pair.signature));
  });
  el.querySelector('[data-open-timing-check]')?.addEventListener('click',()=>{
    setAdminCategoryTab('timing');document.getElementById('adminPassLog')?.parentElement?.scrollIntoView({block:'start',behavior:'smooth'});
  });
}
function confirmCertificateTimeCheck(){
  const {anomalies,pending,missingDistances,pairs}=certificateTimeCheck();
  if(!anomalies.length&&!pending.length&&!missingDistances.length&&!pairs.length)return true;
  const lines=['発行前の記録チェックで、確認が必要な項目があります。'];
  if(pairs.length){
    lines.push('前後の区間の計測ミス候補：'+pairs.length+'組',...pairs.slice(0,4).map(p=>pairTitle(p)+'（'+p.priority+'）'));
    if(pairs.length>4)lines.push('ほか'+(pairs.length-4)+'組（発行前チェックで確認）');
  }
  if(anomalies.length){
    lines.push('異常タイム候補：'+anomalies.length+'件',...anomalies.slice(0,8).map(certificateCheckLabel));
    if(anomalies.length>8)lines.push('ほか'+(anomalies.length-8)+'件（発行前チェック欄で全件確認できます）');
  }
  if(pending.length)lines.push('未確定の通過候補：'+pending.length+'件');
  if(missingDistances.length)lines.push('距離未設定の区間：'+missingDistances.join('、')+'（速度判定不可）');
  lines.push('計測管理で正しい記録であることを確認しましたか？','OK：確認済みとして今回の発行を続行　キャンセル：発行せず確認に戻る');
  const ok=confirm(lines.join('\n\n'));if(!ok)document.getElementById('certificateTimeCheck')?.scrollIntoView({block:'center',behavior:'smooth'});
  return ok;
}

function formalTeamResults(){
  const rows=teamList().map(t=>({team:t,legs:teamProgress(t.teamNo),total:teamTotal(t.teamNo)})).filter(x=>x.legs>=getLegCount()&&x.total!=null).sort((a,b)=>a.total-b.total||naturalCompare(a.team.teamNo,b.team.teamNo));
  let lastTime=null,lastRank=0;
  return rows.map((r,i)=>{const rank=r.total===lastTime?lastRank:i+1;lastTime=r.total;lastRank=rank;return {...r,rank};});
}
function personalBestRecords(){
  const map=new Map();
  computedPasses().forEach(p=>{
    const runner=runnerFor(p.teamNo,p.leg)||{};const lap=lapTime(p);
    if(!runner.name||lap==null||lap<=0)return;
    const id=certificateRunnerId(getTeam(p.teamNo),runner),personKey=id?`participant::${id}`:`${p.teamNo}::${certificateRunnerName(runner.name)}`;
    const rec={personKey,teamNo:String(p.teamNo),teamName:p.teamName,leg:p.leg,name:runner.name,sex:normalizeSex(runner.sex),ageGroup:normalizeAgeGroup(runner.ageGroup,runner.age),age:runner.age??null,lap};
    if(!map.has(personKey)||lap<map.get(personKey).lap)map.set(personKey,rec);
  });
  return [...map.values()].sort((a,b)=>a.lap-b.lap||naturalCompare(a.teamNo,b.teamNo)||naturalCompare(a.name,b.name));
}
function tiedFastest(rows){if(!rows.length)return[];const best=rows[0].lap;return rows.filter(r=>r.lap===best);}
function uniqueAwardWinners(candidates,used){
  const available=candidates.filter(r=>!used.has(r.personKey));
  if(!available.length)return[];
  const best=available[0].lap,winners=available.filter(r=>r.lap===best);
  winners.forEach(r=>used.add(r.personKey));
  return winners;
}
function individualAwardGroups(){
  const cfg=state.awards||freshState().awards,rows=personalBestRecords(),groups=[],used=new Set();
  const add=(key,label,candidates)=>{const winners=uniqueAwardWinners(candidates,used);if(winners.length)groups.push({key,label,winners});};
  // 優先順：大会個人最速 → 男女別 → 年代別 → 年代×男女別。全個人表彰を通して1人1回だけ受賞。
  if(cfg.overallFastest) add('overall','大会個人最速',rows);
  // 性別・年代の両方が登録されている走者だけカテゴリー別表彰の対象とする。
  const categoryRows=rows.filter(r=>normalizeSex(r.sex)&&AGE_GROUPS.includes(r.ageGroup));
  if(cfg.genderAwards){['男','女'].forEach(sex=>add(`sex-${sex}`,`${sex==='男'?'男子':'女子'} 最速`,categoryRows.filter(r=>r.sex===sex)));}
  if(cfg.ageGroupAwards){AGE_GROUPS.forEach(g=>add(`age-${g}`,`${g} 最速`,categoryRows.filter(r=>r.ageGroup===g)));}
  if(cfg.ageGenderAwards){AGE_GROUPS.forEach(g=>['男','女'].forEach(sex=>add(`age-sex-${g}-${sex}`,`${g}・${sex==='男'?'男子':'女子'} 最速`,categoryRows.filter(r=>r.ageGroup===g&&r.sex===sex))));}
  return groups;
}
function awardTeamRows(){const n=Math.max(1,Math.min(10,Number(state.awards?.teamTopN||3)));return formalTeamResults().filter(r=>r.rank<=n);}
function renderFormalTeamTable(rows,compact=false){
  if(!rows.length)return '<div class="empty-state">完走チームの正式記録がまだありません。</div>';
  const topN=Math.max(1,Math.min(10,Number(state.awards?.teamTopN||3)));
  if(compact)return `<div class="formal-ranking-list">${rows.map(r=>`<div class="formal-rank-row ${r.rank<=topN?'team-award-row':''}" style="--team-color:${teamColor(r.team.teamNo)}"><span class="formal-rank-num">${r.rank}位</span><strong>${teamColorMark(r.team.teamNo)}${esc(r.team.teamName)}${r.rank<=topN?' <em class="award-label">表彰</em>':''}</strong><span>チーム ${esc(r.team.teamNo)}</span><b>${fmtClock(r.total)}</b></div>`).join('')}</div>`;
  return `<table class="data-table"><thead><tr><th>順位</th><th>チーム</th><th>総合タイム</th><th>完走区間</th><th>表彰</th></tr></thead><tbody>${rows.map(r=>`<tr><td><b>${r.rank}位</b></td><td>${teamColorMark(r.team.teamNo)}${esc(r.team.teamNo)} ${esc(r.team.teamName)}</td><td><b>${fmtClock(r.total)}</b></td><td>${r.legs}/${getLegCount()}</td><td>${r.rank<=topN?'<span class="status-chip approved">対象</span>':'—'}</td></tr>`).join('')}</tbody></table>`;
}
function renderAwardCards(groups,compact=false){
  if(!groups.length)return '<div class="empty-state">現在の設定で該当する個人賞はありません。</div>';
  return `<div class="award-card-list ${compact?'compact':''}">${groups.map(g=>`<div class="award-result-card"><div class="award-result-title">${esc(g.label)}</div>${g.winners.map(w=>`<div class="award-winner"><div><strong>${esc(w.name)}</strong><span>${esc(w.teamName)}・${esc(legLabel(w.leg))}${w.ageGroup?`・${esc(w.ageGroup)}`:''}${w.sex?`・${esc(w.sex)}`:''}</span></div><b>${fmtClock(w.lap)}</b></div>`).join('')}</div>`).join('')}</div>`;
}
function renderAwardsAdmin(){
  const cfg=state.awards||freshState().awards;
  const topN=document.getElementById('awardTeamTopN');if(topN)topN.value=cfg.teamTopN||3;
  const map=[['awardOverallFastest','overallFastest'],['awardGender','genderAwards'],['awardAgeGroup','ageGroupAwards'],['awardAgeGender','ageGenderAwards']];map.forEach(([id,k])=>{const el=document.getElementById(id);if(el)el.checked=!!cfg[k];});
  const f=document.getElementById('formalResultsBadge');if(f){f.textContent=cfg.formalResultsPublished?'正式結果 公開中':'正式結果 非公開';f.className='mini-badge '+(cfg.formalResultsPublished?'online':'');}
  const i=document.getElementById('individualAwardsBadge');if(i){i.textContent=cfg.individualAwardsPublished?'個人賞 公開中':'個人賞 非公開';i.className='mini-badge '+(cfg.individualAwardsPublished?'online':'');}
  const tf=document.getElementById('toggleFormalResultsBtn');if(tf)tf.textContent=cfg.formalResultsPublished?'正式結果を非公開':'正式結果を公開';
  const ti=document.getElementById('toggleIndividualAwardsBtn');if(ti){ti.textContent=cfg.individualAwardsPublished?'個人賞を非公開':'個人賞を公開';ti.disabled=!cfg.formalResultsPublished&&!cfg.individualAwardsPublished;}
  const teamEl=document.getElementById('adminFormalTeamResults');if(teamEl)teamEl.innerHTML=renderFormalTeamTable(formalTeamResults());
  const awardEl=document.getElementById('adminAwardResults');if(awardEl)awardEl.innerHTML=renderAwardCards(individualAwardGroups(),true);
}

// ---------- Certificates / templates ----------
const CERT_BUCKET='ekiden-assets';
const CERT_DEFAULTS={
  organizerName:'',issuerName:'大会実行委員長',sealMode:'text',sealText:'大豊学園',sealImagePath:'',
  recordRanks:{overall:false,gender:false,category:false},
  templates:{teamAward:'',teamRecordAward:'',individualAward:'',recordCertificate:'',funRunAward:''}
};
const CERT_TEMPLATE_FILES={teamAward:'assets/templates/team-award.png',teamRecordAward:'assets/templates/team-record-award.png',individualAward:'assets/templates/individual-award.png',recordCertificate:'assets/templates/record-certificate.png',funRunAward:'assets/templates/funrun-award.png'};
const CERT_TEMPLATE_NAMES={teamAward:'team_award_template.png',teamRecordAward:'team_record_award_template.png',individualAward:'individual_award_template.png',recordCertificate:'record_certificate_template.png',funRunAward:'funrun_award_template.png'};
let certificateResolvedUrls={teamAward:'',teamRecordAward:'',individualAward:'',recordCertificate:'',funRunAward:'',seal:''};
function certificateConfig(){
  const raw=state.settings?.certificate||{};
  return {...CERT_DEFAULTS,...raw,recordRanks:normalizeRecordRankVisibility(raw.recordRanks),templates:{...CERT_DEFAULTS.templates,...(raw.templates||{})}};
}
function absoluteAppUrl(path){try{return new URL(path,location.href).href;}catch{return path;}}
function certificateTemplateUrl(kind){const cfg=certificateConfig();return (cfg.templates?.[kind]&&certificateResolvedUrls[kind])||absoluteAppUrl(CERT_TEMPLATE_FILES[kind]||CERT_TEMPLATE_FILES.recordCertificate);}
function saveCertificateConfig(patch){
  const cur=certificateConfig(),next={...cur,...patch,recordRanks:normalizeRecordRankVisibility({...cur.recordRanks,...(patch.recordRanks||{})}),templates:{...cur.templates,...(patch.templates||{})}};
  queueWrite('settings',{...(state.settings||{}),certificate:next});
}
const RECORD_RANK_FIELDS=[
  {key:'overall',value:'legRank',label:'区間順位',short:'総合'},
  {key:'gender',value:'genderRank',label:'男女別順位',short:'男女'},
  {key:'category',value:'categoryRank',label:'カテゴリー別順位',short:'区分'}
];
function normalizeRecordRankVisibility(raw){
  return {overall:raw?.overall===true,gender:raw?.gender===true,category:raw?.category===true};
}
let recordRankDraft=null;
function currentRecordRankDraft(){
  if(recordRankDraft?.eventId!==currentEventId())recordRankDraft=null;
  return recordRankDraft;
}
function renderRecordRankSettings(){
  const draft=currentRecordRankDraft(),values=draft?.values||certificateConfig().recordRanks;
  RECORD_RANK_FIELDS.forEach(f=>{const e=document.getElementById(`recordRank-${f.key}`);if(e)e.checked=values[f.key];});
  const save=document.getElementById('saveRecordRankSettingsBtn');if(save)save.disabled=!draft;
  const status=document.getElementById('recordRankSettingsStatus');if(status)status.textContent=draft?'未保存の変更があります':'保存済みの設定で発行されます';
}
function editRecordRankSettings(){
  if(currentSession?.role!=='admin')return;
  const values=Object.fromEntries(RECORD_RANK_FIELDS.map(f=>[f.key,document.getElementById(`recordRank-${f.key}`)?.checked===true]));
  const saved=certificateConfig().recordRanks;
  recordRankDraft=RECORD_RANK_FIELDS.some(f=>values[f.key]!==saved[f.key])?{eventId:currentEventId(),values}:null;
  renderRecordRankSettings();
}
function saveRecordRankSettings(){
  if(currentSession?.role!=='admin')return;
  const draft=currentRecordRankDraft();if(!draft)return;
  recordRankDraft=null;
  saveCertificateConfig({recordRanks:draft.values});
  renderRecordRankSettings();toast('個人記録証の順位表示設定を保存しました');
}
function confirmSavedRecordRanks(){
  if(!currentRecordRankDraft())return true;
  toast('個人記録証の順位表示設定を保存してから発行してください');return false;
}
// Video URLs are intentionally private to this admin's current tab/session.
// Shared settings (including certificate settings) are readable by public app users.
const RECORD_VIDEO_DEFAULT_CAPTION='QRコードを読み取ると、大会当日の動画をご覧いただけます。';
let recordVideoDraft=null;
function recordVideoState(){
  if(currentSession?.role!=='admin')return {enabled:false,url:'',caption:RECORD_VIDEO_DEFAULT_CAPTION};
  if(recordVideoDraft?.eventId!==currentEventId()){
    recordVideoDraft={eventId:currentEventId(),enabled:false,url:'',caption:RECORD_VIDEO_DEFAULT_CAPTION};
    clearRecordVideoPreview();
  }
  return recordVideoDraft;
}
function clearRecordVideoPreview(){
  const box=document.getElementById('recordVideoQrPreview');if(box){box.replaceChildren();box.hidden=true;}
}
function resetRecordVideoSettings(){
  recordVideoDraft=null;clearRecordVideoPreview();
  const enabled=document.getElementById('recordVideoEnabled'),url=document.getElementById('recordVideoUrl'),caption=document.getElementById('recordVideoCaption');
  if(enabled)enabled.checked=false;if(url)url.value='';if(caption)caption.value=RECORD_VIDEO_DEFAULT_CAPTION;
  const fields=document.getElementById('recordVideoFields');if(fields)fields.hidden=true;
}
function canonicalRecordVideoUrl(value){
  try{
    const u=new URL(String(value||'').trim());
    if(u.protocol!=='https:'||u.username||u.password||u.port)return '';
    const host=u.hostname.toLowerCase(),parts=u.pathname.split('/').filter(Boolean);let id='';
    if(host==='youtu.be'&&parts.length===1)id=parts[0];
    else if(['youtube.com','www.youtube.com','m.youtube.com'].includes(host)){
      if(u.pathname==='/watch')id=u.searchParams.get('v')||'';
      else if(parts.length===2&&['shorts','live','embed'].includes(parts[0]))id=parts[1];
    }
    // Drop tracking parameters and encode just the video, never an arbitrary URL.
    return /^[A-Za-z0-9_-]{11}$/.test(id)?'https://youtu.be/'+id:'';
  }catch{return '';}
}
function renderRecordVideoSettings(){
  const v=recordVideoState(),enabled=document.getElementById('recordVideoEnabled'),url=document.getElementById('recordVideoUrl'),caption=document.getElementById('recordVideoCaption'),fields=document.getElementById('recordVideoFields');
  if(enabled)enabled.checked=v.enabled;if(fields)fields.hidden=!v.enabled;
  if(url&&url.value!==v.url)url.value=v.url;
  if(caption&&caption.value!==v.caption)caption.value=v.caption;
}
function editRecordVideoSettings(){
  if(currentSession?.role!=='admin')return;
  const v=recordVideoState();
  v.enabled=document.getElementById('recordVideoEnabled')?.checked===true;
  v.url=document.getElementById('recordVideoUrl')?.value||'';
  v.caption=document.getElementById('recordVideoCaption')?.value||'';
  clearRecordVideoPreview();renderRecordVideoSettings();
}
function prepareRecordVideo(){
  const v=recordVideoState();if(!v.enabled)return null;
  const url=canonicalRecordVideoUrl(v.url);
  if(!url){toast('YouTube動画の共有URL（https://youtu.be/… または https://www.youtube.com/watch?v=…）を入力してください');return false;}
  const caption=v.caption.trim().replace(/\s+/g,' ');
  if(Array.from(caption).length>50){toast('動画の説明文は50文字以内で入力してください');return false;}
  const qr=makeQrDataUrl(url,480,'#000000');
  if(!qr||!qr.startsWith('data:image/png;')){toast('動画QRコードを生成できません。通信状態を確認して再読み込みし、URLを再入力してください');return false;}
  return {url,qr,caption:caption||RECORD_VIDEO_DEFAULT_CAPTION};
}
function previewRecordVideoQr(){
  const video=prepareRecordVideo();if(!video)return;
  const box=document.getElementById('recordVideoQrPreview');if(!box)return;
  box.innerHTML=`<img src="${esc(video.qr)}" alt="大会当日の動画QRコード"><div><strong>動画QRコード</strong><p>${esc(video.caption)}</p><a href="${esc(video.url)}" target="_blank" rel="noopener noreferrer">動画を別タブで確認</a><small>別のスマートフォンでも読み取りをお試しください。</small></div>`;
  box.hidden=false;
}
function recordVideoCertificateHtml(video,level){
  if(!video)return '';
  const heading=level==='young'?'たいかいの どうが':!recordUsesRuby(level)?'大会当日の動画':recordRuby('大会','たいかい')+recordRuby('当日','とうじつ')+'の'+recordRuby('動画','どうが');
  // Preserve custom descriptions verbatim; only the built-in text gets an age-specific reading.
  let caption=esc(video.caption);
  if(video.caption===RECORD_VIDEO_DEFAULT_CAPTION){
    if(level==='young')caption='QRコードを よみとると、大会の どうがを 見られます。';
    else if(level==='middle')caption='QRコードを読み取ると、当日の'+recordRuby('動画','どうが')+'を見ることができます。';
  }
  return `<div class="cert-video"><a class="cert-video-qr" href="${esc(video.url)}" target="_blank" rel="noopener noreferrer" aria-label="YouTube動画を開く"><img src="${esc(video.qr)}" alt="大会動画のQRコード" /></a><div class="cert-video-copy"><strong>${heading}</strong><span>YouTube</span><p>${caption}</p></div></div>`;
}
function renderCertificateSettings(){
  const cfg=certificateConfig();
  const set=(id,v)=>{const e=document.getElementById(id);if(e)e.value=v??'';};
  set('certificateOrganizerName',cfg.organizerName);set('certificateIssuerName',cfg.issuerName);set('certificateSealMode',cfg.sealMode||'text');set('certificateSealText',cfg.sealText||'');
  renderRecordRankSettings();
  renderRecordVideoSettings();
  renderCertificateTimeCheck();
  ['teamAward','teamRecordAward','individualAward','recordCertificate','funRunAward'].forEach(kind=>{
    const img=document.getElementById(`${kind}TemplatePreview`),st=document.getElementById(`${kind}TemplateStatus`);if(img)img.src=certificateTemplateUrl(kind);if(st)st.textContent=cfg.templates?.[kind]?'アップロード済みテンプレート':'標準テンプレート';
  });
  const box=document.getElementById('certificateSealPreview');if(box){
    if(cfg.sealMode==='none')box.innerHTML='<span class="seal-none">なし</span>';
    else if(cfg.sealMode==='image'&&cfg.sealImagePath&&certificateResolvedUrls.seal)box.innerHTML=`<img src="${esc(certificateResolvedUrls.seal)}" alt="印画像" />`;
    else if(cfg.sealMode==='image'&&cfg.sealImagePath)box.innerHTML='<span class="seal-none">画像読込中</span>';
    else box.innerHTML=certificateTextSealMarkup(cfg.sealText||'印','seal-text-mini');
  }
  const needsSigned=(cfg.sealImagePath&&!certificateResolvedUrls.seal)||(['teamAward','teamRecordAward','individualAward','recordCertificate','funRunAward'].some(k=>cfg.templates?.[k]&&!certificateResolvedUrls[k]));
  if(needsSigned&&currentSession?.role==='admin')refreshCertificateAssetUrls();
}
async function refreshCertificateAssetUrls(){
  const cfg=certificateConfig();if(!supabaseReady||!sb||currentSession?.role!=='admin')return;
  const entries=[['teamAward',cfg.templates?.teamAward],['teamRecordAward',cfg.templates?.teamRecordAward],['individualAward',cfg.templates?.individualAward],['recordCertificate',cfg.templates?.recordCertificate],['funRunAward',cfg.templates?.funRunAward],['seal',cfg.sealImagePath]];
  for(const [key,path] of entries){
    if(!path){certificateResolvedUrls[key]='';continue;}
    const {data,error}=await sb.storage.from(CERT_BUCKET).createSignedUrl(path,3600);
    if(!error&&data?.signedUrl)certificateResolvedUrls[key]=data.signedUrl;
  }
  ['teamAward','teamRecordAward','individualAward','recordCertificate','funRunAward'].forEach(kind=>{const img=document.getElementById(`${kind}TemplatePreview`);if(img)img.src=certificateTemplateUrl(kind);});
  const box=document.getElementById('certificateSealPreview');if(box&&cfg.sealMode==='image'&&certificateResolvedUrls.seal)box.innerHTML=`<img src="${esc(certificateResolvedUrls.seal)}" alt="印画像" />`;
}
function downloadCertificateTemplate(kind){
  const a=document.createElement('a');a.href=absoluteAppUrl(CERT_TEMPLATE_FILES[kind]);a.download=CERT_TEMPLATE_NAMES[kind]||'certificate_template.png';document.body.appendChild(a);a.click();a.remove();
}
// A4 portrait coordinates (mm), based on certificatePrintStyles; reserve extra space for longer names and wrapping.
const CERT_GUIDE_LABELS={teamAward:'チーム表彰状',teamRecordAward:'チーム記録賞',individualAward:'個人賞表彰状',recordCertificate:'個人記録証',funRunAward:'ファンラン参加証（オリジナル背景用）'};
function certificateGuideZones(kind){
 const title=[24,38,162,21,'タイトル（表彰状・記録賞）'];
 const foot=[[30,230,150,11,'日付'],[40,241,144,26,'主催者・発行者・印（右側）']];
 const recipient=[33,90,144,22,'チーム名・敬称（下線を含む）'];
 if(kind==='teamAward'||kind==='teamRecordAward')return [title,[24,65,162,15,'順位・完走記録'],recipient,[27,123,156,17,'総合記録'],[28,149,154,48,'表彰本文（大会名を含む）'],...(kind==='teamRecordAward'?[[28,213,154,10,'総合記録が推定値の場合の注記']]:[]),...foot];
 if(kind==='individualAward')return [title,[24,65,162,18,'個人賞カテゴリー'],[33,90,144,22,'選手氏名・敬称（下線を含む）'],[27,112,156,10,'チーム名・区間'],[27,123,156,17,'記録'],[28,149,154,48,'表彰本文（大会名を含む）'],...foot];
 if(kind==='recordCertificate')return [[24,44,162,21,'タイトル（記録証）'],[27,71,156,12,'チーム名'],[33,86,144,24,'選手氏名・敬称'],[32,116,146,66,'全出走区間の記録表（区間・距離・タイム・選択した順位）'],[28,187,154,9,'推定補正がある場合の注記'],[28,201,154,31,'本文（年代別・ふりがなを含む）'],[30,234,150,11,'日付'],...(recordVideoState().enabled?[[24,246,74,34,'動画QR＋説明（任意）'],[101,246,83,34,'主催者・発行者・印']]:[[40,246,144,26,'主催者・発行者・印（右側）']])];
 if(kind==='funRunAward')return [[36,23,138,9,'英字見出し'],[24,33,162,23,'タイトル（がんばったで賞等）'],[27,66,156,15,'ファンラン名'],[32,89,146,24,'参加者氏名・敬称（下線を含む）'],[26,127,158,50,'本文'],[28,229,154,13,'日付'],[32,243,156,26,'主催者・発行者・印（右側）']];
 return [];
}
function downloadCertificateGuide(kind){
 const zones=certificateGuideZones(kind);if(!zones.length)return;
 const canvas=document.createElement('canvas');canvas.width=2480;canvas.height=3508;const ctx=canvas.getContext('2d');if(!ctx){toast('画像を生成できませんでした');return;}
 ctx.scale(canvas.width/210,canvas.height/297);ctx.fillStyle='#ffffff';ctx.fillRect(0,0,210,297);ctx.strokeStyle='#64748b';ctx.lineWidth=.35;ctx.strokeRect(.5,.5,209,296);
 ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#172b3c';ctx.font='bold 4.2px sans-serif';ctx.fillText(CERT_GUIDE_LABELS[kind],105,7,194);ctx.font='3px sans-serif';ctx.fillText('A4縦 210 × 297 mm / 2480 × 3508 px　文字配置ガイド（完成時は削除）',105,13,196);
 for(const [x,y,w,h,label] of zones){ctx.fillStyle='#e0f2fe';ctx.fillRect(x,y,w,h);ctx.strokeStyle='#0369a1';ctx.lineWidth=.4;ctx.setLineDash([1.5,1]);ctx.strokeRect(x,y,w,h);ctx.setLineDash([]);ctx.fillStyle='#075985';ctx.font='bold 4px sans-serif';ctx.fillText(label,x+w/2,y+h/2,w-4);}
 ctx.fillStyle='#475569';ctx.font='3.2px sans-serif';ctx.fillText('青い範囲は文字・表・印用の目安。装飾を避け、余裕を持たせてください。',105,281,198);ctx.fillText('Canvaで背景を作り、ガイド画像を削除してPNGで出力してください。',105,287,198);
 canvas.toBlob(blob=>{if(!blob){toast('ガイドPNGを生成できませんでした');return;}const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${kind}_文字配置ガイド_A4.png`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);},'image/png');
}
function certificateBackgroundDimensions(file){return new Promise((resolve,reject)=>{const url=URL.createObjectURL(file),img=new Image();img.onload=()=>{const dims={width:img.naturalWidth,height:img.naturalHeight};URL.revokeObjectURL(url);resolve(dims);};img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('画像を読み込めません'));};img.src=url;});}
function certFileOk(file){
  if(!file)return false;if(!['image/png','image/jpeg','image/webp'].includes(file.type)){toast('PNG・JPG・WebP画像を選んでください');return false;}if(file.size>3*1024*1024){toast('画像は3MB以下にしてください');return false;}return true;
}
async function uploadCertificateAsset(kind,file){
  if(!certFileOk(file))return;
  if(!supabaseMode||!supabaseReady||!sb){toast('テンプレート画像の共有保存にはSupabase接続が必要です');return;}
  if(currentSession?.role!=='admin'){toast('管理者ログインが必要です');return;}
  if(kind!=='seal'){try{const {width,height}=await certificateBackgroundDimensions(file);if(!width||!height||Math.abs((width/height)/(210/297)-1)>.02){toast('A4縦（210×297mm）と同じ縦横比の画像を選んでください');return;}}catch(e){toast('背景画像を読み込めませんでした');return;}}
  const safeEvent=currentEventId().replace(/[^a-zA-Z0-9_-]/g,'_');const objectName=`certificates/${safeEvent}/${kind}`;
  const {error}=await sb.storage.from(CERT_BUCKET).upload(objectName,file,{upsert:true,contentType:file.type,cacheControl:'3600'});
  if(error){console.error(error);toast('画像アップロードに失敗しました。証書用Storage設定を確認してください');return;}
  certificateResolvedUrls[kind==='seal'?'seal':kind]='';
  if(kind==='seal')saveCertificateConfig({sealImagePath:objectName,sealMode:'image'});else saveCertificateConfig({templates:{[kind]:objectName}});
  await refreshCertificateAssetUrls();toast(kind==='seal'?'印画像を安全に保存しました':'テンプレートを保存しました');
}
function certificateTextSealMarkup(text,cls='cert-seal-text'){
  const chars=Array.from(String(text||'印').replace(/\s+/g,'')).slice(0,9);
  const cols=chars.length<=1?1:chars.length<=4?2:3;
  const rows=Math.ceil(chars.length/cols);
  const glyphs=chars.map((ch,i)=>{const sourceCol=Math.floor(i/rows),row=(i%rows)+1,col=cols-sourceCol;return `<i style="grid-column:${col};grid-row:${row}">${esc(ch)}</i>`;}).join('');
  return `<span class="${cls}" style="--seal-cols:${cols};--seal-rows:${rows}"><span class="seal-glyph-grid">${glyphs}</span></span>`;
}
function certificateSealHtml(cfg){
  if(cfg.sealMode==='none')return '';
  if(cfg.sealMode==='image'&&cfg.sealImagePath&&certificateResolvedUrls.seal)return `<img class="cert-seal-image" src="${esc(certificateResolvedUrls.seal)}" alt="印" />`;
  return certificateTextSealMarkup(cfg.sealText||'印');
}
function certificateDateText(){
  const s=state.settings?.eventDate;
  if(!s){
    const d=new Date();
    return `${d.getFullYear()}年${d.getMonth()+1}月${d.getDate()}日`;
  }
  const d=new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime())?s:`${d.getFullYear()}年${d.getMonth()+1}月${d.getDate()}日`;
}

function certificateRankLabel(rank){return Number(rank)===1?'優勝':Number(rank)===2?'準優勝':`第${rank}位`;}
function certificateCommonFoot(cfg){
  const org=cfg.organizerName||state.settings?.eventName||'大会実行委員会',issuer=cfg.issuerName||'大会実行委員長';
  return `<div class="cert-date">${esc(certificateDateText())}</div><div class="cert-issuer"><span>${esc(org)}</span><strong>${esc(issuer)}</strong>${certificateSealHtml(cfg)}</div>`;
}
// Keep all of a runner's leg records inside the existing A4/Canva guide area.
function recordCertificateTableHtml(data,visibility=certificateConfig().recordRanks){
  const records=Array.isArray(data.records)&&data.records.length?data.records:[data],flags=normalizeRecordRankVisibility(visibility);
  const ranks=RECORD_RANK_FIELDS.filter(f=>flags[f.key]&&records.some(r=>r[f.value]&&r[f.value]!=='—'));
  if(records.length===1){
    const r=records[0],fields=[['出場区間',(r.legLabel||'第1区間')+(r.estimated?' ※':'')],['区間距離',r.distance||'未設定'],['記録',r.lap||'--:--:--'],...ranks.map(f=>[f.label,r[f.value]])];
    const rowHeight=Math.min(15,62/fields.length);
    return `<div class="record-table" style="--record-single-row:${rowHeight.toFixed(3)}mm">${fields.map(([label,value])=>`<div><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('')}</div>`;
  }
  const split=records.length>12,mid=split?Math.ceil(records.length/2):records.length;
  const columns=split?[records.slice(0,mid),records.slice(mid)]:[records];
  const legend=ranks.length?`<div class="record-rank-legend">順位：${ranks.map(f=>esc(f.key==='overall'?'総合＝区間順位':f.key==='gender'?'男女＝男女別順位':'区分＝年代×性別')).join('　')}</div>`:'';
  const rowHeight=Math.min(10,(legend?57:62)/(mid+1));
  const fontSize=Math.min(split?(ranks.length===3?2.75:ranks.length===2?3.0:3.2):4.2,rowHeight*.71);
  const multipleTeams=new Set(records.map(r=>String(r.teamNo??''))).size>1;
  const weights=[18,20,28,...ranks.map(()=>12)],weightSum=weights.reduce((a,b)=>a+b,0);
  const table=rows=>`<table class="record-leg-list"><colgroup>${weights.map(w=>`<col style="width:${(w/weightSum*100).toFixed(4)}%">`).join('')}</colgroup><thead><tr><th scope="col">${multipleTeams?'区間・組':'区間'}</th><th scope="col">距離</th><th scope="col">記録</th>${ranks.map(f=>`<th scope="col" title="${esc(f.label)}">${esc(f.short)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr><th scope="row">${esc(r.leg!=null?`第${r.leg}区間`:r.legLabel||'—')}${multipleTeams?`<small>（${esc(r.teamNo)}）</small>`:''}${r.estimated?'<sup class="record-estimate-mark">※</sup>':''}</th><td>${esc(r.distance||'未設定')}</td><td><strong>${esc(r.lap||'--:--:--')}</strong></td>${ranks.map(f=>`<td>${esc(r[f.value]||'—')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  return `<div class="record-multi-region${split?' two-columns':''}" style="--record-row-height:${rowHeight.toFixed(3)}mm;--record-font:${fontSize.toFixed(3)}mm">${legend}<div class="record-tables">${columns.map(table).join('')}</div></div>`;
}
// Deliberately do not guess readings for personal names or arbitrary event names.
function recordWordingLevel(ageGroup){
  const a=normalizeAgeGroup(ageGroup,null);
  if(a==='未就学'||a==='小学低学年（1・2年）')return 'young';
  if(a==='小学中学年（3・4年）'||a==='小学生')return 'middle';
  if(a==='小学高学年（5・6年）')return 'upper';
  if(a==='中学生')return 'junior';
  return 'adult'; // including an unspecified category, high school and adults
}
function recordRuby(base,reading){return '<ruby>'+esc(base)+'<rt>'+esc(reading)+'</rt></ruby>';}
function recordUsesRuby(level){return level==='middle'||level==='upper';}
function recordCertificateWording(data,eventName){
  const level=recordWordingLevel(data.ageGroup);
  // Only the known generic term is converted; do not guess personal or event name readings.
  const event=esc(eventName).replace(/駅伝大会/g,level==='young'?'えきでん大会':recordUsesRuby(level)?recordRuby('駅伝大会','えきでんたいかい'):'駅伝大会');
  const variants={
    young:['「'+event+'」で、力いっぱい 走りました。','なかまと たすきを つないだ がんばりを たたえ、','あなたの きろくを ここに のこします。'],
    middle:['「'+event+'」で、自分の力を出して走りました。',recordRuby('仲間','なかま')+'とたすきをつないだ'+recordRuby('努力','どりょく')+'とがんばりをたたえ、','あなたの'+recordRuby('記録','きろく')+'をここに'+recordRuby('証','しょう')+'します。'],
    upper:['あなたは「'+event+'」で、力いっぱい走りました。','仲間とたすきをつなぎ、'+recordRuby('挑戦','ちょうせん')+'した努力をたたえ、','その'+recordRuby('健闘','けんとう')+'と記録をここに'+recordRuby('証','しょう')+'します。'],
    junior:['あなたは「'+event+'」において、力を尽くして走りました。','仲間とたすきをつないだ挑戦と健闘をたたえ、','その記録をここに証します。'],
    adult:['あなたは「'+event+'」において、力を尽くして走られました。','仲間とたすきをつないだご努力とご健闘をたたえ、','ここにその記録を証します。']
  };
  // Keep the official title with a reading for the youngest participants.
  return {level,title:level==='young'||recordUsesRuby(level)?recordRuby('記録証','きろくしょう'):'記録証',honorific:level==='young'||level==='middle'||level==='upper'?'さん':'殿',body:variants[level].join('<br>')};
}

function certificatePageHtml(kind,data,recordVideo=null){
  const cfg=certificateConfig(),eventName=state.settings?.eventName||'駅伝大会',bg=certificateTemplateUrl(kind);
  if(kind==='teamAward')return `<section class="cert-page"><img class="cert-bg" src="${esc(bg)}" /><div class="cert-content team-award"><div class="cert-title">表彰状</div><div class="cert-subtitle">${esc(certificateRankLabel(data.rank||1))}</div><div class="cert-recipient">${esc(data.teamName||'チーム名')} <small>殿</small></div><div class="cert-record">総合記録　${esc(data.total||'--:--:--')}</div><div class="cert-body">あなたのチームは「${esc(eventName)}」において<br>頭書の成績を収められました<br>よってその健闘をたたえ ここに表彰します</div>${certificateCommonFoot(cfg)}</div></section>`;
  if(kind==='teamRecordAward')return `<section class="cert-page"><img class="cert-bg" src="${esc(bg)}" /><div class="cert-content team-award team-record-award"><div class="cert-title">記録賞</div><div class="cert-subtitle">完走記録</div><div class="cert-recipient">${esc(data.teamName||'チーム名')} <small>殿</small></div><div class="cert-record">総合記録　${esc(data.total||'--:--:--')}</div><div class="cert-body">あなたのチームは「${esc(eventName)}」を<br>力を合わせて完走しました<br>その記録と健闘をたたえ ここに証します</div>${data.estimatedTotal?'<div class="cert-estimate-note team-estimate-note">※総合記録には推定補正値を使用しています。</div>':''}${certificateCommonFoot(cfg)}</div></section>`;
  if(kind==='individualAward')return `<section class="cert-page"><img class="cert-bg" src="${esc(bg)}" /><div class="cert-content individual-award"><div class="cert-title">表彰状</div><div class="cert-subtitle">${esc(data.category||'個人賞')}</div><div class="cert-recipient">${esc(data.name||'選手名')} <small>殿</small></div><div class="cert-detail">${esc(data.teamName||'')}　${esc(data.legLabel||'')}</div><div class="cert-record">記録　${esc(data.lap||'--:--:--')}</div><div class="cert-body">あなたは「${esc(eventName)}」において<br>優秀な成績を収められました<br>よってその健闘をたたえ ここに表彰します</div>${certificateCommonFoot(cfg)}</div></section>`;
  if(kind==='funRunAward'){
    const custom=!!cfg.templates?.funRunAward;
    if(!custom)return `<section class="cert-page"><img class="cert-bg" src="${esc(bg)}" /><div class="cert-content funrun-award funrun-standard"><div class="cert-recipient">${esc(data.name||'さんかしゃ')} <small>さん</small></div>${certificateCommonFoot(cfg)}</div></section>`;
    return `<section class="cert-page"><img class="cert-bg" src="${esc(bg)}" /><div class="cert-content funrun-award"><div class="funrun-kicker">FUN RUN CERTIFICATE</div><div class="cert-title">${esc(state.settings?.funRunCertificateTitle||'がんばったで賞')}</div><div class="cert-team">${esc(state.settings?.funRunTitle||'ファンラン')}</div><div class="cert-recipient">${esc(data.name||'さんかしゃ')} <small>さん</small></div><div class="cert-body">げんきいっぱい はしって<br>さいごまで よく がんばりました<br>すてきな ちょうせんを ここに たたえます</div>${certificateCommonFoot(cfg)}</div></section>`;
  }
  const wording=recordCertificateWording(data,eventName);
  return `<section class="cert-page"><img class="cert-bg" src="${esc(bg)}" /><div class="cert-content record-certificate record-wording-${wording.level}${recordVideo?' record-with-video':''}"><div class="cert-title">${wording.title}</div><div class="cert-team">${esc(data.teamName||'チーム名')}</div><div class="cert-recipient">${esc(data.name||'選手名')} <small>${wording.honorific}</small></div>${recordCertificateTableHtml(data,cfg.recordRanks)}${(data.records||[data]).some(r=>r.estimated)?'<div class="cert-estimate-note">※印の区間タイムは、計測記録等に基づく推定補正値です。</div>':''}<div class="cert-body compact">${wording.body}</div>${recordVideoCertificateHtml(recordVideo,wording.level)}${certificateCommonFoot(cfg)}</div></section>`;
}
function certificatePrintStyles(){return `
@page{size:A4 portrait;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#e7edf3;font-family:"Yu Mincho","Hiragino Mincho ProN","Noto Serif JP",serif;color:#172b3c;-webkit-print-color-adjust:exact;print-color-adjust:exact}.toolbar{position:sticky;top:0;z-index:5;padding:10px;background:#102b47;color:#fff;text-align:center;font-family:sans-serif}.toolbar button{border:0;border-radius:8px;padding:9px 18px;font-weight:800;cursor:pointer}.cert-page{width:210mm;height:297mm;position:relative;margin:12px auto;background:#fff;overflow:hidden;page-break-after:always;box-shadow:0 8px 28px #0002}.cert-page:last-child{page-break-after:auto}.cert-bg{position:absolute;inset:0;width:210mm;height:297mm;object-fit:fill}.cert-content{position:absolute;inset:0;text-align:center}.cert-title{position:absolute;top:40mm;left:24mm;right:24mm;height:17mm;display:flex;align-items:center;justify-content:center;font-size:13.5mm;font-weight:700;line-height:1;letter-spacing:.13em;color:#1e3550}.cert-subtitle{position:absolute;top:67mm;left:25mm;right:25mm;font-size:8mm;font-weight:700;color:#9b752d}.cert-recipient{position:absolute;top:92mm;left:35mm;right:35mm;min-height:16mm;display:flex;align-items:center;justify-content:center;font-size:9.2mm;font-weight:700;border-bottom:.3mm solid #788795;padding-bottom:1.8mm}.cert-recipient small{font-size:4.5mm;font-weight:500;margin-left:2mm}.cert-detail{position:absolute;top:113mm;left:28mm;right:28mm;font-size:4.6mm}.cert-record{position:absolute;top:125mm;left:28mm;right:28mm;font-size:6.8mm;font-weight:700;color:#183d63}.cert-body{position:absolute;top:151mm;left:30mm;right:30mm;font-size:5.8mm;line-height:2.0}.team-award .cert-body,.individual-award .cert-body{font-size:6.7mm;line-height:2.1}.cert-body.compact{top:205mm;font-size:5.9mm}.cert-date{position:absolute;top:232mm;left:30mm;right:30mm;font-size:4.2mm}.cert-issuer{position:absolute;top:243mm;left:42mm;right:28mm;min-height:22mm;font-size:4.6mm;display:flex;align-items:center;justify-content:flex-end;gap:4mm}.cert-issuer span{font-size:4mm}.cert-issuer strong{font-size:4.8mm}.cert-seal-image{width:18mm;height:18mm;object-fit:contain}.cert-seal-text{--seal-cols:2;--seal-rows:2;position:relative;width:18mm;height:18mm;border:.9mm solid #a91f25;color:#a91f25;display:grid;place-items:center;font-family:"Yu Mincho","Hiragino Mincho ProN",serif;font-size:4.1mm;font-weight:900;line-height:1;background:rgba(255,255,255,.18);box-shadow:inset 0 0 0 .4mm #a91f25;padding:1.6mm}.cert-seal-text:after{content:"";position:absolute;inset:.75mm;border:.25mm solid rgba(169,31,37,.8);pointer-events:none}.seal-glyph-grid{width:100%;height:100%;display:grid;grid-template-columns:repeat(var(--seal-cols),1fr);grid-template-rows:repeat(var(--seal-rows),1fr);align-items:center;justify-items:center}.seal-glyph-grid i{font-style:normal;line-height:1}.cert-team{position:absolute;top:74mm;left:28mm;right:28mm;font-size:5.2mm}.record-certificate{font-family:"Yu Gothic","Hiragino Sans",sans-serif;color:#163d62}.record-certificate .cert-title{top:46mm;height:17mm;font-size:13mm;letter-spacing:.11em;color:#173f65}.record-certificate .cert-team{top:73mm;font-size:5.4mm;font-weight:800;color:#3d6f99}.record-certificate .cert-recipient{top:88mm;left:34mm;right:34mm;font-family:"Yu Mincho","Hiragino Mincho ProN",serif;color:#152f49;font-size:8.8mm;border-bottom:none;padding-bottom:0}.record-table{position:absolute;top:118mm;left:34mm;right:34mm;font-size:4.5mm;text-align:left;border:.32mm solid #a9cbea;border-radius:4mm;overflow:hidden;background:rgba(255,255,255,.82)}.record-table>div{display:grid;grid-template-columns:1fr 1.35fr;gap:7mm;padding:1.2mm 4mm;min-height:var(--record-single-row,15mm);align-items:center}.record-table>div+div{border-top:.22mm solid #c7dceb}.record-table strong{text-align:right;font-size:5mm;color:#113e68}/* Multiple legs: one row per recorded leg. Up to 30 legs fit in the same guide region. */
.record-multi-region{position:absolute;top:118mm;left:34mm;right:34mm;height:64mm;display:flex;flex-direction:column;justify-content:center;gap:.7mm;font-size:var(--record-font);line-height:1.06;font-variant-numeric:tabular-nums}
.record-rank-legend{font-size:2.8mm;line-height:1.2;text-align:center;font-weight:600;white-space:nowrap}
.record-tables{display:flex;align-items:flex-start;justify-content:center;gap:3mm;width:100%;min-width:0}
.record-leg-list{width:100%;table-layout:fixed;border-collapse:collapse;background:rgba(255,255,255,.88);border:.32mm solid #a9cbea}
.record-multi-region.two-columns .record-leg-list{width:calc(50% - 1.5mm)}
.record-multi-region.two-columns{justify-content:flex-start;padding-top:1mm}
.record-leg-list th,.record-leg-list td{height:var(--record-row-height);padding:.15mm .3mm;text-align:center;vertical-align:middle;border:.22mm solid #c7dceb;white-space:nowrap}
.record-leg-list thead th{font-weight:700;background:#e8f3fb;color:#173f65}
.record-leg-list tbody th{font-weight:600}
.record-leg-list strong{font-weight:800;color:#113e68}
.record-leg-list small{font-size:.75em;font-weight:400}
.cert-estimate-note{position:absolute;top:188mm;left:28mm;right:28mm;font-size:3.1mm;line-height:1.3;text-align:center;color:#43586b}.team-estimate-note{top:214mm}.record-estimate-mark{font-size:.7em;line-height:0;vertical-align:super}.record-certificate .cert-body.compact{top:203mm;bottom:65mm;font-size:4.45mm;line-height:1.65;display:block;overflow-wrap:anywhere}.record-certificate .cert-body.compact rt{font-size:.47em;line-height:1}.record-wording-young .cert-title,.record-wording-middle .cert-title,.record-wording-upper .cert-title{font-size:11.5mm;line-height:1.12;top:44mm;height:21mm}.record-certificate .cert-title rt{font-size:.4em;letter-spacing:0}.record-certificate .cert-date{top:236mm}.record-certificate .cert-issuer{top:247mm}.record-with-video .cert-issuer{left:101mm;right:26mm;top:246mm;min-height:32mm;display:grid;grid-template-columns:minmax(0,1fr) 18mm;grid-template-rows:auto auto;gap:1mm 3mm;align-content:center;align-items:center;text-align:right;overflow-wrap:anywhere}.record-with-video .cert-issuer>span:not(.cert-seal-text),.record-with-video .cert-issuer>strong{grid-column:1;font-size:3.7mm;min-width:0;line-height:1.25}.record-with-video .cert-issuer>span:not(.cert-seal-text){grid-row:1}.record-with-video .cert-issuer>strong{grid-row:2}.record-with-video .cert-seal-image,.record-with-video .cert-seal-text{grid-column:2;grid-row:1 / span 2}.record-with-video .cert-issuer:not(:has(.cert-seal-image,.cert-seal-text)){grid-template-columns:minmax(0,1fr)}.record-with-video .cert-video{position:absolute;top:246mm;left:24mm;width:74mm;height:32mm;display:grid;grid-template-columns:32mm 1fr;align-items:center;gap:3mm;text-align:left;font-family:"Yu Gothic","Hiragino Sans",sans-serif;color:#173e60}.cert-video-qr{display:block;width:32mm;height:32mm;padding:4.5mm;background:#fff;box-sizing:border-box}.cert-video-qr img{display:block;width:100%;height:100%;image-rendering:pixelated}.cert-video-copy{min-width:0;font-size:3.05mm;line-height:1.35;overflow-wrap:anywhere}.cert-video-copy strong{display:block;font-size:3.35mm;line-height:1.2}.cert-video-copy rt{font-size:.48em}.cert-video-copy span{display:block;font-size:2.7mm;color:#43586b;margin:.6mm 0}.cert-video-copy p{margin:0;line-height:1.35}.funrun-kicker{position:absolute;top:25mm;left:38mm;right:38mm;font-family:Arial,sans-serif;font-size:3mm;font-weight:700;letter-spacing:.24em;color:#668f79}.funrun-award{font-family:"Yu Gothic","Hiragino Sans",sans-serif;color:#38584a}.funrun-award .cert-title{top:35mm;height:19mm;font-family:"Yu Mincho","Hiragino Mincho ProN",serif;font-size:15mm;color:#3e765e;letter-spacing:.035em}.funrun-award .cert-team{top:68mm;font-size:5.8mm;color:#7c6b3d;letter-spacing:.10em;font-weight:800}.funrun-award .cert-recipient{top:91mm;left:34mm;right:34mm;font-family:"Yu Mincho","Hiragino Mincho ProN",serif;font-size:10.8mm;border-bottom:.35mm solid #9fb5a7;color:#284f3d}.funrun-award .cert-body{top:129mm;left:28mm;right:28mm;font-size:7.1mm;line-height:2.05;font-weight:600}.funrun-award .cert-date{top:231mm;font-size:5.2mm;font-weight:700}.funrun-award .cert-issuer{top:245mm;left:34mm;right:24mm;font-size:5.2mm}.funrun-award .cert-issuer span{font-size:4.8mm}.funrun-award .cert-issuer strong{font-size:5.6mm}.funrun-standard .cert-recipient{top:101mm;left:30mm;right:30mm;min-height:20mm;font-size:11.2mm;border-bottom:none;padding-bottom:0;color:#0f5a35;font-family:"Yu Mincho","Hiragino Mincho ProN",serif}.funrun-standard .cert-recipient small{font-size:5.5mm;color:#0f5a35}.funrun-standard .cert-date{top:216mm;font-size:5.8mm;font-weight:700;color:#0f5a35}.funrun-standard .cert-issuer{top:237mm;left:28mm;right:26mm;min-height:25mm;color:#0f5a35;gap:5mm}.funrun-standard .cert-issuer span{font-size:5.4mm;font-weight:700}.funrun-standard .cert-issuer strong{font-size:5.8mm;font-weight:800}.funrun-standard .cert-seal-image,.funrun-standard .cert-seal-text{width:19mm;height:19mm}@media print{body{background:#fff}.toolbar{display:none}.cert-page{margin:0;box-shadow:none}}`}
function openCertificatePages(pages,title='証書プレビュー'){
  if(PRACTICE_MODE){title='【練習】'+title;pages=pages.map(page=>page.replace('<section class="cert-page">','<section class="cert-page"><div style="position:absolute;z-index:9;right:12mm;top:12mm;border:2px solid #b45309;color:#b45309;padding:2mm;font:bold 14pt sans-serif">練習用・配布不可</div>'));}
  if(!pages.length){toast('出力できるデータがありません');return;}const w=window.open('','_blank');if(!w){toast('ポップアップを許可してください');return;}w.document.open();w.document.write(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${certificatePrintStyles()}</style></head><body><div class="toolbar"><button onclick="window.print()">PDF・印刷</button>　${esc(title)}（${pages.length}枚）</div>${pages.join('')}</body></html>`);w.document.close();
}
function sampleCertificateData(kind){
  if(kind==='funRunAward')return {name:'おおとよ はな',category:'未就学'};
  if(kind==='teamAward')return {rank:1,teamName:'サンプルチーム',total:'01:12:34.56'};
  if(kind==='teamRecordAward')return {teamName:'サンプルチーム',total:'01:12:34.56'};
  if(kind==='individualAward')return {category:'中学生・男子 最速',name:'大豊 太郎',teamName:'サンプルチーム',legLabel:legLabel(1),lap:'00:08:24.00'};
  return {name:'大豊 花子',teamName:'サンプルチーム',legLabel:legLabel(1),distance:legDistanceLabel(1)||'2.5km',lap:'00:09:12.00',legRank:'3位',genderRank:'2位',categoryRank:'1位'};
}
// Use a participant ID when present; legacy records can be linked to a unique
// matching ID in their own team. Never merge distinct IDs or same names across teams.
function certificateRunnerName(name){return String(name??'').trim().replace(/\s+/g,' ');}
function certificateRunnerId(team,runner){
  if(runner?.participantId!=null&&String(runner.participantId).trim())return String(runner.participantId);
  const name=certificateRunnerName(runner?.name);if(!name)return '';
  const matches=new Set();
  (team?.members||[]).forEach(m=>{if(m?.id!=null&&String(m.id).trim()&&certificateRunnerName(m.name)===name)matches.add(String(m.id));});
  (team?.runners||[]).forEach(r=>{if(r?.participantId!=null&&String(r.participantId).trim()&&certificateRunnerName(r.name)===name)matches.add(String(r.participantId));});
  return matches.size===1?[...matches][0]:'';
}
function multiRecordCertificateSample(){
  const sample=sampleCertificateData('recordCertificate');
  const count=Math.min(3,getLegCount());
  return {...sample,records:Array.from({length:count},(_,i)=>({leg:i+1,legLabel:legLabel(i+1),distance:legDistanceLabel(i+1)||'2.5km',lap:['00:09:12.00','00:10:28.40','00:08:56.20'][i],legRank:['3位','5位','2位'][i],genderRank:['2位','3位','1位'][i],categoryRank:['1位','2位','1位'][i],estimated:i===1}))};
}
async function previewCertificate(kind){
  if(kind==='recordCertificate'&&!confirmSavedRecordRanks())return;
  await refreshCertificateAssetUrls();
  if(kind==='recordCertificate'&&!confirmSavedRecordRanks())return;
  const samples=kind==='recordCertificate'?['小学低学年（1・2年）','小学中学年（3・4年）','小学高学年（5・6年）','中学生',''].map(ageGroup=>({...sampleCertificateData(kind),ageGroup})): [sampleCertificateData(kind)];
  if(kind==='recordCertificate'&&getLegCount()>1)samples.push({...multiRecordCertificateSample(),ageGroup:'小学高学年（5・6年）'});
  const video=kind==='recordCertificate'?prepareRecordVideo():null;if(video===false)return;
  openCertificatePages(samples.map(data=>certificatePageHtml(kind,data,video)),'証書サンプル');
}
function allRunnerCertificateRecords(){
  const passes=computedPasses().slice().sort((a,b)=>naturalCompare(a.teamNo,b.teamNo)||a.leg-b.leg),rankBuckets=new Map(),groups=new Map();
  const timed=passes.map(p=>({p,lap:lapTime(p),runner:runnerFor(p.teamNo,p.leg)||{},legRank:'',genderRank:'',categoryRank:''}));
  const addRank=(kind,key,row)=>{const bucketKey=JSON.stringify([kind,...key]);if(!rankBuckets.has(bucketKey))rankBuckets.set(bucketKey,{kind,rows:[]});rankBuckets.get(bucketKey).rows.push(row);};
  timed.forEach(row=>{
    const {p,lap,runner}=row;
    if(!Number.isFinite(lap)||lap<=0)return;
    addRank('legRank',[p.leg],row);
    // Same eligibility rule as category awards: both sex and a valid age category required.
    const sex=normalizeSex(runner.sex),age=normalizeAgeGroup(runner.ageGroup,runner.age);
    if(!certificateRunnerName(runner.name)||!sex||!AGE_GROUPS.includes(age))return;
    addRank('genderRank',[p.leg,sex],row);
    addRank('categoryRank',[p.leg,sex,age],row);
  });
  rankBuckets.forEach(({kind,rows})=>{
    rows.sort((a,b)=>a.lap-b.lap);let last=null,rank=0;
    rows.forEach((row,i)=>{if(row.lap!==last)rank=i+1;last=row.lap;row[kind]=`${rank}位`;});
  });
  timed.forEach(({p,lap,runner,legRank,genderRank,categoryRank})=>{
    const name=certificateRunnerName(runner.name),id=certificateRunnerId(getTeam(p.teamNo),runner);
    const key=JSON.stringify(id?['participant',id]:name?['legacy',String(p.teamNo),name]:['unregistered',String(p.teamNo),p.leg]);
    if(!groups.has(key))groups.set(key,{name:runner.name||'走者未登録',teamNames:new Map(),records:[],ageGroups:new Set()});
    const group=groups.get(key);group.teamNames.set(String(p.teamNo),p.teamName||`チーム${p.teamNo}`);const age=normalizeAgeGroup(runner.ageGroup,runner.age);if(age)group.ageGroups.add(age);
    group.records.push({teamNo:String(p.teamNo),leg:p.leg,legLabel:legLabel(p.leg),distance:legDistanceLabel(p.leg)||'未設定',lap:Number.isFinite(lap)&&lap>0?fmtClock(lap):'--:--:--',legRank,genderRank,categoryRank,estimated:lapHasEstimatedPass(p,passes)});
  });
  return [...groups.values()].map(g=>({name:g.name,ageGroup:g.ageGroups.size===1?[...g.ageGroups][0]:'',teamName:[...g.teamNames.values()].join(' / '),records:g.records.sort((a,b)=>a.leg-b.leg||naturalCompare(a.teamNo,b.teamNo))}));
}
async function printAwardCertificates(){
  if(!confirmSavedActualRunners())return;await refreshCertificateAssetUrls();if(!confirmSavedActualRunners()||!confirmCertificateTimeCheck())return;const pages=[];awardTeamRows().forEach(r=>pages.push(certificatePageHtml('teamAward',{rank:r.rank,teamName:r.team.teamName,total:fmtClock(r.total)})));
  individualAwardGroups().forEach(g=>g.winners.forEach(w=>pages.push(certificatePageHtml('individualAward',{category:g.label,name:w.name,teamName:w.teamName,legLabel:legLabel(w.leg),lap:fmtClock(w.lap)}))));
  if(!pages.length){pages.push(certificatePageHtml('teamAward',sampleCertificateData('teamAward')),certificatePageHtml('individualAward',sampleCertificateData('individualAward')));toast('正式結果がないためサンプルを出力します');}openCertificatePages(pages,'表彰状');
}
async function printTeamRecordCertificates(){
  await refreshCertificateAssetUrls();if(!confirmCertificateTimeCheck())return;let rows=formalTeamResults();if(!rows.length){rows=[{team:{teamName:'サンプルチーム'},total:null}];toast('完走チームの正式記録がないためサンプルを出力します');}
  openCertificatePages(rows.map(r=>certificatePageHtml('teamRecordAward',{teamName:r.team?.teamName||'サンプルチーム',total:r.total!=null?fmtClock(r.total):'01:12:34.56',estimatedTotal:r.team?.teamNo!=null&&isEstimatedPass(passesForTeam(r.team.teamNo).at(-1)?.eventId)})),'チーム記録賞');
}
async function printRecordCertificates(){
  if(!confirmSavedActualRunners()||!confirmSavedRecordRanks())return;
  await refreshCertificateAssetUrls();if(!confirmSavedActualRunners()||!confirmSavedRecordRanks())return;const video=prepareRecordVideo();if(video===false||!confirmCertificateTimeCheck())return;let records=allRunnerCertificateRecords();if(!records.length){records=[sampleCertificateData('recordCertificate')];toast('正式記録がないためサンプルを出力します');}openCertificatePages(records.map(r=>certificatePageHtml('recordCertificate',r,video)),'個人記録証');
}

async function printFunRunCertificates(onlyAttended=true){
  await refreshCertificateAssetUrls();let rows=funRunEntryList().filter(x=>!onlyAttended||x.attended);if(!rows.length){rows=[sampleCertificateData('funRunAward')];toast(onlyAttended?'参加済みのファンラン参加者がいないためサンプルを出力します':'ファンラン参加者がいないためサンプルを出力します');}
  openCertificatePages(rows.map(r=>certificatePageHtml('funRunAward',r)),state.settings?.funRunCertificateTitle||'がんばったで賞');
}
async function printOneFunRunCertificate(id){const r=state.funRunEntries?.[id];if(!r)return;await refreshCertificateAssetUrls();openCertificatePages([certificatePageHtml('funRunAward',r)],state.settings?.funRunCertificateTitle||'がんばったで賞');}


function funRunMedalStyles(){return `
@page{size:A4 portrait;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#eef2f5;font-family:"Yu Gothic","Hiragino Sans",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.toolbar{position:sticky;top:0;z-index:5;padding:9px;background:#173d61;color:#fff;text-align:center}
.toolbar button{border:0;border-radius:8px;padding:8px 18px;font-weight:800}
.medal-sheet{width:210mm;height:297mm;background:#fff;margin:10px auto;padding:12mm 0 10mm;display:flex;flex-direction:column;gap:3mm;page-break-after:always;box-shadow:0 5px 22px #0002;overflow:hidden}
.medal-sheet:last-child{page-break-after:auto}
.medal-row{width:210mm;height:66mm;display:grid;grid-template-columns:105mm 105mm;align-items:center}
.medal-half{width:105mm;height:66mm;display:flex;align-items:center;justify-content:center;overflow:visible}
.medal-front,.medal-back{position:relative;width:64mm;height:64mm;flex:0 0 auto}
.medal-front{display:flex;align-items:center;justify-content:center}
.medal-front img{display:block;width:64mm;height:64mm;object-fit:contain}
.medal-front-cleanup{display:none}
.medal-back{clip-path:polygon(28% 0,72% 0,100% 28%,100% 72%,72% 100%,28% 100%,0 72%,0 28%);background:var(--medal-accent);display:flex;align-items:center;justify-content:center}
.medal-back-inner{width:calc(100% - 2.2mm);height:calc(100% - 2.2mm);clip-path:inherit;background:linear-gradient(160deg,#fffdf6 0%,var(--medal-soft) 100%);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:7mm 5.5mm;text-align:center;color:#173f65}
.medal-back-name{width:100%;font-size:5.6mm;font-weight:900;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:3.2mm}
.medal-back-name.blank{height:7.5mm;border-bottom:.4mm solid var(--medal-accent);color:transparent}
.medal-back-event{width:100%;font-size:2.9mm;font-weight:800;line-height:1.2;color:#303030;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:2.2mm}
.medal-back-date{font-size:3.7mm;font-weight:900;line-height:1.1;color:#303030;white-space:nowrap}
.medal-fold-guide{position:fixed;top:2mm;left:50%;transform:translateX(-50%);font-size:2.5mm;color:#aab3ba;letter-spacing:.12em}
@media print{body{background:#fff}.toolbar{display:none}.medal-sheet{margin:0;box-shadow:none}.medal-fold-guide{display:none}}
`}
function funRunMedalPairHtml(row){
  const key=funRunAnimalKey(row?.animal),info=funRunAnimalInfo(key),eventName=String(state.settings?.eventName||'駅伝大会').trim(),date=certificateDateText();
  const medalName=String(row?.name||'').trim();
  return `<div class="medal-row"><div class="medal-half"><div class="medal-front"><img src="${esc(absoluteAppUrl(info.file))}" alt="${esc(info.label)}"></div></div><div class="medal-half"><div class="medal-back" style="--medal-accent:${esc(info.accent||'#1A9AD6')};--medal-soft:${esc(info.footerBg||'#F6F7F8')}"><div class="medal-back-inner"><div class="medal-back-name${medalName?'':' blank'}">${medalName?esc(medalName):'なまえ'}</div><div class="medal-back-event">${esc(eventName)}</div><div class="medal-back-date">${esc(date)}</div></div></div></div></div>`;
}
function openFunRunMedalSheets(rows,title='ファンランメダル'){
  const sourceRows=Array.isArray(rows)?rows:[];
  const printableRows=sourceRows.length?sourceRows:[{}];
  const w=window.open('','_blank');if(!w){toast('ポップアップを許可してください');return;}
  const pages=[];
  for(let i=0;i<printableRows.length;i+=4){
    const chunk=printableRows.slice(i,i+4),cells=[...chunk];
    while(cells.length<4)cells.push({name:'',animal:FUNRUN_ANIMAL_KEYS[cells.length%FUNRUN_ANIMAL_KEYS.length]});
    pages.push(`<section class="medal-sheet">${cells.map(r=>funRunMedalPairHtml(r)).join('')}</section>`);
  }
  w.document.open();w.document.write(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${funRunMedalStyles()}</style></head><body><div class="toolbar"><button onclick="window.print()">A4・表裏4組でPDF／印刷</button>　${esc(title)}（${sourceRows.length}人）</div><div class="medal-fold-guide">中央で折る</div>${pages.join('')}</body></html>`);w.document.close();
}
function printFunRunMedals(onlyAttended=true){const rows=funRunEntryList().filter(x=>!onlyAttended||x.attended);openFunRunMedalSheets(rows,'がんばったで賞 メダル');}
function printOneFunRunMedal(id){const r=state.funRunEntries?.[id];if(!r)return;openFunRunMedalSheets([r],`${r.name||''}さん メダル`);}

function renderParticipantFormalResults(){
  const cfg=state.awards||freshState().awards,panel=document.getElementById('participantFormalResultsPanel');if(!panel)return;
  panel.classList.toggle('hidden',!cfg.formalResultsPublished);if(!cfg.formalResultsPublished)return;
  const teams=document.getElementById('participantFormalTeams');if(teams)teams.innerHTML=renderFormalTeamTable(formalTeamResults(),true);
  const wrap=document.getElementById('participantAwardsWrap');if(wrap)wrap.classList.toggle('hidden',!cfg.individualAwardsPublished);
  const awards=document.getElementById('participantAwards');if(awards&&cfg.individualAwardsPublished)awards.innerHTML=renderAwardCards(individualAwardGroups(),true);
  const st=document.getElementById('participantFormalStatus');if(st)st.textContent=cfg.individualAwardsPublished?'結果・個人賞 公開':'正式結果 公開';
}
function generateDemoFormalResults(){
  if(!PRACTICE_MODE){toast('ダミー正式結果は練習モードでのみ生成できます');return;}
  if(!teamList().length){toast('先にデモチームまたは申込チームを登録してください');return;}
  if(!confirm('現在の計測記録を初期化して、全チーム完走のダミー正式結果を生成します。よろしいですか？'))return;
  const teams=teamList(),legs=getLegCount(),start=syncedNow()-60*60*1000;const measurements={};
  teams.forEach((t,ti)=>{let at=start;for(let leg=1;leg<=legs;leg++){const lap=150000+(ti*1250)+((leg*1700+ti*430)%21000);at+=lap;const id=`demo_${ti+1}_${leg}_${start}`;measurements[id]={id,teamNo:String(t.teamNo),teamName:t.teamName,operator:'A',at,localAt:at,deviceId:'demo-results',status:'active'};}});
  queueWrite('officialMeasurements',measurements);queueWrite('teamMeasurements',{});queueWrite('adoptions',{});queueWrite('overrides',{});queueWrite('meta',{...state.meta,raceStatus:'finished',startAt:start,finishAt:Math.max(...Object.values(measurements).map(m=>m.at))});toast('ダミー正式結果を生成しました');
}

// ---------- Entry / operations (v0.3) ----------
const AGE_GROUPS=['未就学','小学低学年（1・2年）','小学中学年（3・4年）','小学高学年（5・6年）','中学生','高校生','一般（～29歳）','一般（30歳～）'];
let lastReceiptId='';

function localDayNumber(dateLike){
  if(!dateLike)return null;
  const parts=String(dateLike).split('-').map(Number); if(parts.length!==3||parts.some(Number.isNaN))return null;
  return Math.floor(Date.UTC(parts[0],parts[1]-1,parts[2])/86400000);
}
function todayDayNumber(){const d=new Date();return Math.floor(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000);}
function daysUntil(dateLike){const n=localDayNumber(dateLike);return n==null?null:n-todayDayNumber();}
function formatShortDate(dateLike){if(!dateLike)return '';const p=String(dateLike).split('-').map(Number);if(p.length!==3)return '';return `${p[0]}年${p[1]}月${p[2]}日`;}
function entryIsOpenNow(){if(state.settings?.ekidenEntryEnabled===false||!state.settings?.entryOpen)return false;const d=daysUntil(state.settings?.entryDeadline);return d==null||d>=0;}
function countdownText(days,kind){
  if(days==null)return kind==='event'?'日程未設定':'締切未設定';
  if(kind==='event')return days>0?`あと ${days}日`:days===0?'本日開催':'開催済み';
  return days>0?`あと ${days}日`:days===0?'本日締切':'受付終了';
}
function renderTopImportantNotices(){
  const sec=document.getElementById('topImportantSection'),el=document.getElementById('topImportantNotices'); if(!sec||!el)return;
  const rows=noticeList(false).filter(n=>n.visible!==false&&n.priority==='important').slice(0,3);
  sec.classList.toggle('hidden',!rows.length);
  if(!rows.length){el.innerHTML='';return;}
  el.innerHTML=rows.map(n=>`<div class="top-important-item"><div class="top-important-item-head"><span>${esc(n.title||'重要なお知らせ')}</span>${n.pinned?'<em>固定</em>':''}</div><p>${esc(n.body||'').replace(/\n/g,'<br>')}</p></div>`).join('');
}

function renderTopStatus(){
  const cfg=state.settings||{},entryEnabled=cfg.ekidenEntryEnabled!==false,open=entryIsOpenNow(),entryDays=daysUntil(cfg.entryDeadline);
  const deadlinePassed=entryDays!=null&&entryDays<0;
  const entryWrap=document.getElementById('entryTopWrap');if(entryWrap)entryWrap.classList.toggle('hidden',!entryEnabled);
  const qrPanel=document.getElementById('entryQrPanel');if(qrPanel)qrPanel.classList.toggle('hidden',!entryEnabled);
  const button=document.getElementById('entryTopButton'),title=document.getElementById('entryTopTitle'),status=document.getElementById('entryTopStatus'),icon=document.getElementById('entryTopIcon'),arrow=document.getElementById('entryTopArrow');
  const contact=String(cfg.contact||'大会事務局').trim()||'大会事務局';
  if(deadlinePassed){
    if(title)title.textContent='申し込みは終了しました。';
    if(status)status.textContent=`何かあれば${contact}へ連絡してください。`;
    if(icon)icon.textContent='✓';
    if(arrow)arrow.textContent='';
    if(button){button.disabled=true;button.classList.add('closed');button.setAttribute('aria-disabled','true');}
  }else{
    if(title)title.textContent='駅伝 参加申込';
    if(status)status.textContent=open?'申込受付中・フォームはこちら':`現在、受付を停止しています。何かあれば${contact}へ連絡してください。`;
    if(icon)icon.textContent='📝';
    if(arrow)arrow.textContent='›';
    if(button){button.disabled=!open;button.classList.toggle('closed',!open);button.setAttribute('aria-disabled',open?'false':'true');}
  }
  const eventDays=daysUntil(cfg.eventDate);
  const eventEl=document.getElementById('eventCountdown'),entryEl=document.getElementById('entryCountdown');
  const eventDateEl=document.getElementById('eventDateLabel'),entryDateEl=document.getElementById('entryDeadlineLabel');
  if(eventEl)eventEl.textContent=countdownText(eventDays,'event');
  if(entryEl)entryEl.textContent=!entryEnabled?'申込機能未使用':cfg.entryOpen?countdownText(entryDays,'entry'):'受付停止中';
  if(eventDateEl)eventDateEl.textContent=cfg.eventDate?formatShortDate(cfg.eventDate):'';
  if(entryDateEl)entryDateEl.textContent=cfg.entryDeadline?formatShortDate(cfg.entryDeadline):'';
  const fw=document.getElementById('funRunTopWrap'),ft=document.getElementById('funRunTopTitle'),fs=document.getElementById('funRunTopStatus');
  if(fw)fw.classList.toggle('hidden',cfg.funRunEnabled===false);if(ft)ft.textContent=`${cfg.funRunTitle||'ファンラン'} 参加受付`;if(fs)fs.textContent=cfg.funRunEntryOpen===false?'現在、受付停止中':'締切なし・当日まで受付';
  renderTopImportantNotices();
}
function initEntryRows(){
  const body=document.getElementById('entryRunnerRows'); if(!body)return;
  const count=getLegCount();
  if(Number(body.dataset.legCount)===count && body.children.length===count)return;
  const previous=[...body.querySelectorAll('tr')].map(row=>({
    name:row.querySelector('[data-runner-name]')?.value||'',
    sex:normalizeSex(row.querySelector('[data-runner-sex]')?.value),
    ageGroup:normalizeAgeGroup(row.querySelector('[data-runner-group]')?.value,null)
  }));
  const sexOpts='<option value="">未設定</option>'+['男','女'].map(v=>`<option>${v}</option>`).join('');
  const ageOpts='<option value="">未設定</option>'+AGE_GROUPS.map(v=>`<option>${v}</option>`).join('');
  body.innerHTML=Array.from({length:count},(_,i)=>`<tr data-entry-leg="${i+1}"><td data-label="区間" class="runner-leg"><span class="runner-leg-label">${esc(legLabel(i+1))}</span><span class="runner-leg-number">${i+1}</span></td><td data-label="氏名"><input data-runner-name maxlength="60" placeholder="走者氏名" /></td><td data-label="性別"><select data-runner-sex>${sexOpts}</select></td><td data-label="区分"><select data-runner-group>${ageOpts}</select></td></tr>`).join('');
  body.dataset.legCount=String(count);
  [...body.querySelectorAll('tr')].forEach((row,i)=>{const p=previous[i];if(!p)return;row.querySelector('[data-runner-name]').value=p.name;row.querySelector('[data-runner-sex]').value=p.sex;row.querySelector('[data-runner-group]').value=normalizeAgeGroup(p.ageGroup,null);});
}
function renderEntry(){
  initEntryRows();
  const cfg=state.settings||{};
  const legLegend=document.getElementById('entryLegLegend');if(legLegend){const ds=courseDistanceSummary();legLegend.textContent=`${getLegCount()}区間${ds.complete?`・全${Number(ds.total.toFixed(3))}km`:''}の走者`;}
  document.getElementById('entryEventName').textContent=`${cfg.eventName||'大豊学園駅伝大会'} 参加申込`;
  const open=entryIsOpenNow(),badge=document.getElementById('entryOpenBadge'),closed=document.getElementById('entryClosedMessage'),btn=document.getElementById('entrySubmitBtn');
  badge.textContent=open?'受付中':'受付停止中';badge.className='status-pill '+(open?'running':'finished');
  const entryDays=daysUntil(cfg.entryDeadline),deadlinePassed=entryDays!=null&&entryDays<0,contact=String(cfg.contact||'大会事務局').trim()||'大会事務局';
  closed.classList.toggle('hidden',open);closed.textContent=open?'':cfg.ekidenEntryEnabled===false?`この大会ではアプリの駅伝申込機能を使用していません。申込方法については${contact}へお問い合わせください。`:deadlinePassed?`申し込みは終了しました。何かあれば${contact}へ連絡してください。`:`現在、駅伝の参加申込は受け付けていません。何かあれば${contact}へ連絡してください。`;
  btn.disabled=!open;
}
function entryRows(){return [...document.querySelectorAll('#entryRunnerRows tr')];}
function fillDemoEntry(){
  if(!PRACTICE_MODE){toast('ダミー入力は練習モードでのみ利用できます');return;}
  const n=Math.floor(Math.random()*900)+100;
  document.getElementById('entryTeamName').value=`ダミーチーム${n}`;
  document.getElementById('entryRepName').value=`代表者${n}`;
  document.getElementById('entryPhone').value='090-0000-0000';
  document.getElementById('entryEmail').value=`dummy${n}@example.com`;
  document.getElementById('entryContactPref').value=['email','phone','fax','postal','student'][n%5];
  document.getElementById('entryFax').value=n%5===2?'0887-00-0000':'';
  document.getElementById('entryAddress').value=n%5===3?'高知県長岡郡大豊町 ダミー住所':'';
  document.getElementById('entryStudentName').value=n%5===4?'大豊学園 児童生徒（ダミー）':'';
  const names=['青木','井上','上田','大西','岡田','加藤','川村','小松','佐々木','田中'];
  entryRows().forEach((row,i)=>{
    const who=i===7?2:i%names.length;
    row.querySelector('[data-runner-name]').value=`${names[who]} ${i===7?'光':'選手'+(who+1)}`;
    row.querySelector('[data-runner-sex]').value=i%2?'女':'男';
    row.querySelector('[data-runner-group]').value=['小学低学年（1・2年）','中学生','一般（～29歳）','一般（30歳～）'][i%4];
  });
  document.getElementById('entryNotes').value='開発用ダミーデータです。';
  document.getElementById('entryAgree').checked=true;
}
function copyPrevRunner(){
  const rows=entryRows();
  for(let i=1;i<rows.length;i++){
    const cur=rows[i].querySelector('[data-runner-name]'),prev=rows[i-1].querySelector('[data-runner-name]');
    if(!cur.value.trim()&&prev.value.trim()){
      ['name','sex','group'].forEach(k=>{const a=rows[i].querySelector(`[data-runner-${k}]`),b=rows[i-1].querySelector(`[data-runner-${k}]`);if(a&&b)a.value=b.value;});
      toast(`第${i+1}区間へ直前の走者をコピーしました`);return;
    }
  }
  toast('コピーできる空欄がありません');
}
function validateContact(pref,data){
  if(pref==='email'&&!data.email)return '希望連絡方法がメールの場合、メールアドレスを入力してください。';
  if(pref==='fax'&&!data.fax)return '希望連絡方法がFAXの場合、FAX番号を入力してください。';
  if(pref==='postal'&&!data.address)return '希望連絡方法が郵送の場合、郵送先住所を入力してください。';
  if(pref==='student'&&!data.studentName)return '児童生徒経由の場合、受取可能な児童生徒名等を入力してください。';
  return '';
}
function receiptNumber(id,ts){const d=new Date(ts);return `E${String(d.getFullYear()).slice(-2)}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}-${id.slice(-5).toUpperCase()}`;}

initEntryRows();
document.getElementById('fillDemoEntryBtn').addEventListener('click',fillDemoEntry);
document.getElementById('copyPrevRunnerBtn').addEventListener('click',copyPrevRunner);
document.getElementById('entryForm').addEventListener('submit',e=>{
  e.preventDefault(); if(!entryIsOpenNow()){toast('現在、申込受付は終了しています');return;}
  const contact={
    repName:document.getElementById('entryRepName').value.trim(),repType:document.getElementById('entryRepType').value,
    phone:document.getElementById('entryPhone').value.trim(),email:document.getElementById('entryEmail').value.trim(),fax:document.getElementById('entryFax').value.trim(),
    address:document.getElementById('entryAddress').value.trim(),contactPref:document.getElementById('entryContactPref').value,studentName:document.getElementById('entryStudentName').value.trim()
  };
  const err=validateContact(contact.contactPref,contact);if(err){toast(err);return;}
  const runners=entryRows().map((row,i)=>({leg:i+1,name:row.querySelector('[data-runner-name]').value.trim(),sex:row.querySelector('[data-runner-sex]').value,ageGroup:row.querySelector('[data-runner-group]').value}));
  const missing=runners.find(r=>!r.name);if(missing){toast(`第${missing.leg}区間の走者名を入力してください`);return;}
  const at=syncedNow(),id=makeId('app');
  const app={id,eventId:currentEventId(),receiptNo:receiptNumber(id,at),teamName:document.getElementById('entryTeamName').value.trim(),contact,runners,notes:document.getElementById('entryNotes').value.trim(),status:'pending',submittedBy:supabaseMode?(supabaseUserId||''):'local',submittedAt:at,updatedAt:at};
  if(!app.teamName||!contact.repName||!contact.phone){toast('必須項目を確認してください');return;}
  document.getElementById('entrySubmitBtn').disabled=true;queueWrite(`applications/${id}`,app);lastReceiptId=id;
  document.getElementById('entryReceiptNo').textContent=app.receiptNo;document.getElementById('entryCompleteText').textContent=`「${app.teamName}」の申込内容を大会事務局で確認します。`;e.target.reset();entryRows().forEach(row=>{row.querySelector('[data-runner-sex]').value='';row.querySelector('[data-runner-group]').value='';});go('entry-complete');
});


// ---------- Fun run entry ----------
function funRunEntryList(){return Object.values(state.funRunEntries||{}).filter(Boolean).sort((a,b)=>(b.submittedAt||0)-(a.submittedAt||0));}
function funRunIsOpen(){return state.settings?.funRunEnabled!==false&&state.settings?.funRunEntryOpen!==false;}
function funRunReceiptNumber(id,ts){const d=new Date(ts);return `F${String(d.getFullYear()).slice(-2)}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}-${id.slice(-5).toUpperCase()}`;}
function renderFunRunAnimalChoices(){
  const box=document.getElementById('funRunAnimalChoices');if(!box)return;
  const selected=document.getElementById('funRunAnimal')?.value||'';
  box.innerHTML=FUNRUN_ANIMAL_KEYS.map(key=>{const a=FUNRUN_ANIMALS[key];return `<label class="animal-choice ${selected===key?'selected':''}"><input type="radio" name="funRunAnimalRadio" value="${key}" ${selected===key?'checked':''}><img src="${esc(a.file)}" alt="${esc(a.label)}"><span>${esc(a.label)}</span></label>`;}).join('');
  box.querySelectorAll('input[name="funRunAnimalRadio"]').forEach(r=>r.addEventListener('change',()=>{const hidden=document.getElementById('funRunAnimal');if(hidden)hidden.value=r.value;box.querySelectorAll('.animal-choice').forEach(x=>x.classList.toggle('selected',x.querySelector('input')?.checked));}));
}
function renderFunRunEntry(){
  const cfg=state.settings||{},open=funRunIsOpen();
  const title=document.getElementById('funRunEntryTitle'),badge=document.getElementById('funRunOpenBadge'),closed=document.getElementById('funRunClosedMessage'),btn=document.getElementById('funRunSubmitBtn');
  if(title)title.textContent=`${cfg.eventName||'駅伝大会'} ${cfg.funRunTitle||'ファンラン'} 参加受付`;
  if(badge){badge.textContent=open?'受付中':'受付停止中';badge.className='status-pill '+(open?'running':'finished');}
  if(closed){closed.classList.toggle('hidden',open);closed.textContent=open?'':`現在、${cfg.funRunTitle||'ファンラン'}の参加受付は停止しています。${cfg.contact?` お問い合わせ：${cfg.contact}`:''}`;}
  if(btn)btn.disabled=!open;
  renderFunRunAnimalChoices();
}
document.getElementById('funRunEntryForm')?.addEventListener('submit',e=>{
  e.preventDefault();if(!funRunIsOpen()){toast('現在、ファンランの受付は停止しています');return;}
  const name=document.getElementById('funRunName').value.trim(),category=document.getElementById('funRunCategory').value,animal=document.getElementById('funRunAnimal')?.value||'';
  if(!name){toast('参加者氏名を確認してください');return;}
  if(!FUNRUN_ANIMALS[animal]){toast('メダルのどうぶつを選んでください');return;}
  const at=syncedNow(),id=makeId('funrun');
  const row={id,eventId:currentEventId(),receiptNo:funRunReceiptNumber(id,at),name,category,animal,guardian:document.getElementById('funRunGuardian').value.trim(),phone:document.getElementById('funRunPhone').value.trim(),notes:document.getElementById('funRunNotes').value.trim(),attended:false,source:'web',submittedBy:supabaseMode?(supabaseUserId||''):'local',submittedAt:at,updatedAt:at};
  document.getElementById('funRunSubmitBtn').disabled=true;queueWrite(`funRunEntries/${id}`,row);
  document.getElementById('funRunReceiptNo').textContent=row.receiptNo;document.getElementById('funRunCompleteText').textContent=`${name}さんの${state.settings?.funRunTitle||'ファンラン'}参加を受け付けました。`;
  e.target.reset();document.getElementById('funRunCategory').value='未就学';document.getElementById('funRunAnimal').value='';renderFunRunAnimalChoices();go('funrun-complete');
});

function funRunUrl(){return modeAppUrl('funrun').toString();}
function renderFunRunQr(){
  const text=funRunUrl(),label=document.getElementById('funRunUrlText'),box=document.getElementById('funRunQrBox');if(label)label.textContent=text;if(!box)return;box.innerHTML='';
  if(window.QRCode){new window.QRCode(box,{text,width:220,height:220,colorDark:'#126c67',colorLight:'#ffffff',correctLevel:window.QRCode.CorrectLevel.M});}else{box.innerHTML='<div class="empty-state">QRライブラリ読込待ち</div>';}
}
document.getElementById('refreshFunRunQrBtn')?.addEventListener('click',()=>{renderFunRunQr();toast('ファンラン受付QRを更新しました');});
document.getElementById('downloadFunRunQrBtn')?.addEventListener('click',()=>{renderFunRunQr();setTimeout(()=>{const box=document.getElementById('funRunQrBox'),c=box?.querySelector('canvas'),img=box?.querySelector('img'),a=document.createElement('a');a.download='funrun_entry_qr.png';a.href=c?c.toDataURL('image/png'):img?.src||'';if(a.href)a.click();else toast('QR画像を保存できませんでした');},50);});

function makeFunRunEntry(name,category='未就学',source='admin',animal='cheetah'){
  const at=syncedNow(),id=makeId('funrun');return {id,eventId:currentEventId(),receiptNo:funRunReceiptNumber(id,at),name:String(name||'').trim(),category:category||'未就学',animal:funRunAnimalKey(animal),guardian:'',phone:'',notes:'',attended:source==='admin',source,submittedBy:source==='admin'?'admin':(supabaseUserId||''),submittedAt:at,updatedAt:at};
}
function renderFunRunAdmin(){
  const rows=funRunEntryList(),attended=rows.filter(r=>r.attended).length,stats=document.getElementById('funRunStats'),list=document.getElementById('funRunList');
  if(stats)stats.innerHTML=`<div class="application-stat"><strong>${rows.length}</strong><small>受付総数</small></div><div class="application-stat"><strong>${attended}</strong><small>参加済み</small></div><div class="application-stat"><strong>${rows.length-attended}</strong><small>未参加確認</small></div>`;
  if(!list)return;if(!rows.length){list.innerHTML='<div class="empty-state">ファンラン参加者はまだいません。当日受付またはスタッフ練習モードで確認できます。</div>';return;}
  list.innerHTML=`<table class="data-table"><thead><tr><th>受付</th><th>参加者</th><th>区分・メダル</th><th>連絡・備考</th><th>状態</th><th>操作</th></tr></thead><tbody>${rows.map(r=>{const animal=funRunAnimalInfo(r.animal);return `<tr><td>${esc(r.receiptNo||'')}<br><small>${r.submittedAt?new Date(r.submittedAt).toLocaleString('ja-JP'):''}</small></td><td><strong>${esc(r.name||'')}</strong></td><td>${esc(r.category||'')}<br><small>メダル：${esc(animal.label)}</small></td><td>${esc(r.guardian||'')}${r.guardian&&r.phone?'<br>':''}${esc(r.phone||'')}<div class="app-detail">${esc(r.notes||'')}</div></td><td><span class="status-chip ${r.attended?'approved':'pending'}">${r.attended?'参加済み':'受付済み'}</span></td><td><button class="tiny-btn ${r.attended?'':'green'}" data-toggle-funrun="${esc(r.id)}">${r.attended?'参加取消':'参加済みにする'}</button> <button class="tiny-btn" data-print-funrun="${esc(r.id)}">参加証</button> <button class="tiny-btn" data-print-medal="${esc(r.id)}">メダル</button> <button class="tiny-btn red" data-delete-funrun="${esc(r.id)}">削除</button></td></tr>`;}).join('')}</tbody></table>`;
  list.querySelectorAll('[data-toggle-funrun]').forEach(b=>b.addEventListener('click',()=>{const r=state.funRunEntries?.[b.dataset.toggleFunrun];if(!r)return;queueWrite(`funRunEntries/${r.id}`,{...r,attended:!r.attended,attendedAt:!r.attended?syncedNow():null,updatedAt:syncedNow()});toast(!r.attended?'参加済みにしました':'参加済みを取り消しました');}));
  list.querySelectorAll('[data-print-funrun]').forEach(b=>b.addEventListener('click',()=>printOneFunRunCertificate(b.dataset.printFunrun)));
  list.querySelectorAll('[data-print-medal]').forEach(b=>b.addEventListener('click',()=>printOneFunRunMedal(b.dataset.printMedal)));
  list.querySelectorAll('[data-delete-funrun]').forEach(b=>b.addEventListener('click',()=>{const r=state.funRunEntries?.[b.dataset.deleteFunrun];if(r&&confirm(`${r.name}さんのファンラン受付を削除しますか？`)){queueWrite(`funRunEntries/${r.id}`,null,true);toast('ファンラン受付を削除しました');}}));
}
document.getElementById('adminAddFunRunBtn')?.addEventListener('click',()=>{const name=document.getElementById('adminFunRunName').value.trim(),category=document.getElementById('adminFunRunCategory').value,animal=document.getElementById('adminFunRunAnimal')?.value||'cheetah';if(!name){toast('氏名を入力してください');return;}const row=makeFunRunEntry(name,category,'admin',animal);queueWrite(`funRunEntries/${row.id}`,row);document.getElementById('adminFunRunName').value='';toast('当日受付を追加し、参加済みにしました');});
document.getElementById('loadDemoFunRunBtn')?.addEventListener('click',()=>{if(!PRACTICE_MODE)return;const merged={...(state.funRunEntries||{})};[['大豊 はな','未就学','mouse'],['大杉 そら','未就学','kangaroo'],['豊永 りく','未就学','panda'],['清流 ゆい','小学生','dolphin']].forEach((x,i)=>{const r=makeFunRunEntry(x[0],x[1],'admin',x[2]);r.attended=i<3;r.isDemo=true;merged[r.id]=r;});queueWrite('funRunEntries',merged);toast('ダミー参加者を4名追加しました');});
document.getElementById('exportFunRunBtn')?.addEventListener('click',()=>{const out=[['receipt_no','name','category','medal_animal','guardian','phone','notes','attended','submitted_at']];funRunEntryList().forEach(r=>out.push([r.receiptNo||'',r.name||'',r.category||'',funRunAnimalInfo(r.animal).label,r.guardian||'',r.phone||'',r.notes||'',r.attended?'yes':'no',r.submittedAt?new Date(r.submittedAt).toISOString():'']));downloadText('\uFEFF'+out.map(r=>r.map(csvEscape).join(',')).join('\r\n'),'funrun_participants_v1_0_6.csv','text/csv;charset=utf-8');});
document.getElementById('printFunRunAttendedBtn')?.addEventListener('click',()=>printFunRunCertificates(true));
document.getElementById('printFunRunMedalsBtn')?.addEventListener('click',()=>printFunRunMedals(true));

function readLegDistanceDraft(){
  const out={...(state.settings?.legDistances||{})};
  document.querySelectorAll('[data-leg-distance]').forEach(inp=>{const leg=String(inp.dataset.legDistance),v=String(inp.value||'').trim();if(!v){delete out[leg];return;}const n=Number(v);if(Number.isFinite(n)&&n>0)out[leg]=Number(n.toFixed(3));});
  return out;
}
function updateLegDistanceSummary(){
  const el=document.getElementById('legDistanceSummary');if(!el)return;const inputs=[...document.querySelectorAll('[data-leg-distance]')];const vals=inputs.map(i=>Number(i.value)).filter(n=>Number.isFinite(n)&&n>0),total=vals.reduce((a,b)=>a+b,0);
  el.textContent=vals.length===inputs.length&&inputs.length?`全${inputs.length}区間設定済み・総距離 ${Number(total.toFixed(3))}km`:`${vals.length}/${inputs.length}区間設定済み${vals.length?`・設定分合計 ${Number(total.toFixed(3))}km`:''}`;
}
function renderLegDistanceInputs(count,preserve=false){
  const box=document.getElementById('legDistanceInputs');if(!box)return;const source=preserve?readLegDistanceDraft():{...(state.settings?.legDistances||{})};
  box.innerHTML=Array.from({length:count},(_,i)=>{const leg=i+1,v=source[String(leg)]??'';return `<label><span>第${leg}区間</span><div class="distance-input-wrap"><input data-leg-distance="${leg}" type="number" min="0.01" max="100" step="0.01" inputmode="decimal" value="${esc(v)}" placeholder="未設定" /><em>km</em></div></label>`;}).join('');
  box.querySelectorAll('[data-leg-distance]').forEach(i=>i.addEventListener('input',updateLegDistanceSummary));updateLegDistanceSummary();
}
function renderEventSettings(){
  const x=state.settings||{};
  document.getElementById('settingEventName').value=x.eventName||'';document.getElementById('settingEventDate').value=x.eventDate||'';document.getElementById('settingEntryDeadline').value=x.entryDeadline||'';document.getElementById('settingVenue').value=x.venue||'';document.getElementById('settingContact').value=x.contact||'';document.getElementById('settingAssemblyTime').value=x.assemblyTime||'';document.getElementById('settingLegCount').value=getLegCount();document.getElementById('settingEkidenEntryEnabled').checked=x.ekidenEntryEnabled!==false;document.getElementById('settingEntryOpen').checked=!!x.entryOpen;document.getElementById('settingFunRunEnabled').checked=x.funRunEnabled!==false;document.getElementById('settingFunRunEntryOpen').checked=x.funRunEntryOpen!==false;document.getElementById('settingFunRunTitle').value=x.funRunTitle||'ファンラン';document.getElementById('settingFunRunCertificateTitle').value=x.funRunCertificateTitle||'がんばったで賞';renderLegDistanceInputs(getLegCount());
}
document.getElementById('saveEventSettingsBtn').addEventListener('click',()=>{
  const oldCount=getLegCount();const legCount=Math.max(1,Math.min(30,Number(document.getElementById('settingLegCount').value)||15));
  if(legCount<oldCount&&(teamList().some(t=>(t.runners||[]).some(r=>Number(r.leg)>legCount))||computedPasses().some(p=>p.leg>legCount))&&!confirm(`区間数を${oldCount}から${legCount}へ減らします。第${legCount+1}区間以降の既存データは削除せず保存されますが、画面・計測対象から外れます。続けますか？`))return;
  const legDistances=readLegDistanceDraft();const x={...(state.settings||{}),eventName:document.getElementById('settingEventName').value.trim()||'大豊学園駅伝大会',eventDate:document.getElementById('settingEventDate').value,entryDeadline:document.getElementById('settingEntryDeadline').value,venue:document.getElementById('settingVenue').value.trim(),contact:document.getElementById('settingContact').value.trim(),assemblyTime:document.getElementById('settingAssemblyTime').value,ekidenEntryEnabled:document.getElementById('settingEkidenEntryEnabled').checked,entryOpen:document.getElementById('settingEntryOpen').checked,funRunEnabled:document.getElementById('settingFunRunEnabled').checked,funRunEntryOpen:document.getElementById('settingFunRunEntryOpen').checked,funRunTitle:document.getElementById('settingFunRunTitle').value.trim()||'ファンラン',funRunCertificateTitle:document.getElementById('settingFunRunCertificateTitle').value.trim()||'がんばったで賞',legCount,legDistances};
  queueWrite('settings',x);const ds=Object.values(legDistances).filter(v=>Number(v)>0);toast(`大会・申込設定を保存しました（${legCount}区間${ds.length?`・距離設定あり`:''}）`);
});
document.getElementById('settingLegCount')?.addEventListener('input',()=>{const n=Math.max(1,Math.min(30,Number(document.getElementById('settingLegCount').value)||15));renderLegDistanceInputs(n,true);});
document.getElementById('applySameDistanceBtn')?.addEventListener('click',()=>{const v=Number(document.getElementById('settingAllLegDistance')?.value);if(!Number.isFinite(v)||v<=0){toast('一括設定する距離を入力してください');return;}document.querySelectorAll('[data-leg-distance]').forEach(i=>i.value=String(Number(v.toFixed(3))));updateLegDistanceSummary();toast('表示中の全区間に同じ距離を入力しました');});

document.getElementById('saveAwardSettingsBtn')?.addEventListener('click',()=>{
  const cfg={...(state.awards||freshState().awards),teamTopN:Math.max(1,Math.min(10,Number(document.getElementById('awardTeamTopN').value)||3)),overallFastest:document.getElementById('awardOverallFastest').checked,genderAwards:document.getElementById('awardGender').checked,ageGroupAwards:document.getElementById('awardAgeGroup').checked,ageGenderAwards:document.getElementById('awardAgeGender').checked};queueWrite('awards',cfg);toast('表彰設定を保存しました');
});
document.getElementById('toggleFormalResultsBtn')?.addEventListener('click',()=>{
  if(!confirmSavedActualRunners())return;const cfg=state.awards||freshState().awards,next=!cfg.formalResultsPublished;if(next&&timingReviewList().length){toast('確認待ちの計測を計測管理で解決してから公開してください');return;}if(next&&state.meta.raceStatus!=='finished'&&!confirm('競技終了前ですが、正式結果を公開しますか？'))return;queueWrite('awards',{...cfg,formalResultsPublished:next,individualAwardsPublished:next?cfg.individualAwardsPublished:false});toast(next?'正式結果を公開しました':'正式結果を非公開にしました');
});
document.getElementById('toggleIndividualAwardsBtn')?.addEventListener('click',()=>{
  if(!confirmSavedActualRunners())return;const cfg=state.awards||freshState().awards;if(!cfg.formalResultsPublished){toast('先に正式結果を公開してください');return;}const next=!cfg.individualAwardsPublished;queueWrite('awards',{...cfg,individualAwardsPublished:next});toast(next?'個人賞を公開しました':'個人賞を非公開にしました');
});
document.getElementById('generateDemoResultsBtn')?.addEventListener('click',()=>generateDemoFormalResults());

function entryUrl(){return modeAppUrl('entry').toString();}
function renderEntryQr(){
  const text=entryUrl(),label=document.getElementById('entryUrlText'),box=document.getElementById('entryQrBox');if(label)label.textContent=text;if(!box)return;box.innerHTML='';
  if(window.QRCode){new window.QRCode(box,{text,width:220,height:220,colorDark:'#102d48',colorLight:'#ffffff',correctLevel:window.QRCode.CorrectLevel.M});}else{box.innerHTML='<div class="empty-state">QRライブラリ読込待ち</div>';}
}
document.getElementById('refreshQrBtn').addEventListener('click',()=>{renderEntryQr();toast('申込QRを更新しました');});
document.getElementById('downloadQrBtn').addEventListener('click',()=>{renderEntryQr();setTimeout(()=>{const box=document.getElementById('entryQrBox'),c=box.querySelector('canvas'),img=box.querySelector('img'),a=document.createElement('a');a.download='ekiden_entry_qr.png';a.href=c?c.toDataURL('image/png'):img?.src||'';if(a.href)a.click();else toast('QR画像を保存できませんでした');},50);});

function applicationList(){return Object.values(state.applications||{}).filter(Boolean).sort((a,b)=>(b.submittedAt||0)-(a.submittedAt||0));}
function contactPrefLabel(v){return ({email:'メール',phone:'電話',fax:'FAX',postal:'郵送',student:'児童生徒経由'})[v]||v||'—';}
function renderApplications(){
  const apps=applicationList(),pending=apps.filter(a=>a.status==='pending').length,approved=apps.filter(a=>a.status==='approved').length,returned=apps.filter(a=>a.status==='returned').length;
  document.getElementById('applicationStats').innerHTML=`<div class="application-stat"><strong>${apps.length}</strong><small>申込総数</small></div><div class="application-stat"><strong>${pending}</strong><small>未確認</small></div><div class="application-stat"><strong>${approved}</strong><small>承認済</small></div>`;
  const el=document.getElementById('applicationList');if(!apps.length){el.innerHTML='<div class="empty-state">申込はまだありません。スタッフ練習モードで画面確認できます。</div>';return;}
  el.innerHTML=`<table class="data-table"><thead><tr><th>受付</th><th>チーム</th><th>代表者・連絡</th><th>選手</th><th>状態</th><th>発行情報</th><th>操作</th></tr></thead><tbody>${apps.map(a=>{
    const c=a.contact||{},status=a.status||'pending',chip=status==='approved'?'approved':status==='returned'?'returned':'pending',statusText=status==='approved'?'承認済':status==='returned'?'差戻し':'未確認';
    const runnerCount=(a.runners||[]).filter(r=>r?.name).length;
    const issued=status==='approved'?`チーム${esc(a.issuedTeamNo||'')} / <span class="team-code-inline">${esc(a.issuedAccessCode||'')}</span>`:'—';
    const detailBtn=`<button class="tiny-btn blue" data-edit-application="${esc(a.id)}">詳細・編集</button>`;
    const actions=status==='pending'?`${detailBtn} <button class="tiny-btn green" data-approve-app="${esc(a.id)}">承認</button> <button class="tiny-btn" data-return-app="${esc(a.id)}">差戻し</button>`:status==='returned'?`${detailBtn} <button class="tiny-btn" data-reopen-app="${esc(a.id)}">未確認へ戻す</button>`:detailBtn;
    return `<tr><td>${esc(a.receiptNo||'')}<br><small>${a.submittedAt?new Date(a.submittedAt).toLocaleString('ja-JP'):''}${a.source==='admin-manual'?'<br>外部申込':''}</small></td><td><strong>${esc(a.teamName||'（未入力）')}</strong><div class="app-detail">${esc(a.notes||'')}</div></td><td>${esc(c.repName||'')}<div class="app-detail">${esc(c.phone||'')} / ${esc(c.email||'')}<br>希望：${esc(contactPrefLabel(c.contactPref))}${c.studentName?`<br>${esc(c.studentName)}`:''}</div></td><td><strong>${runnerCount}/${getLegCount()}区間</strong><div class="app-detail">詳細画面で確認・修正</div></td><td><span class="status-chip ${chip}">${statusText}</span></td><td>${issued}</td><td>${actions} <button class="tiny-btn red" data-delete-app="${esc(a.id)}">削除</button></td></tr>`;
  }).join('')}</tbody></table>`;
  el.querySelectorAll('[data-approve-app]').forEach(b=>b.addEventListener('click',()=>approveApplication(b.dataset.approveApp)));
  el.querySelectorAll('[data-return-app]').forEach(b=>b.addEventListener('click',()=>setApplicationStatus(b.dataset.returnApp,'returned')));
  el.querySelectorAll('[data-reopen-app]').forEach(b=>b.addEventListener('click',()=>setApplicationStatus(b.dataset.reopenApp,'pending')));
  el.querySelectorAll('[data-delete-app]').forEach(b=>b.addEventListener('click',()=>deleteApplication(b.dataset.deleteApp)));
  el.querySelectorAll('[data-edit-application]').forEach(b=>b.addEventListener('click',()=>openApplicationDetail(b.dataset.editApplication)));
}
function nextTeamNumber(){const used=new Set(teamList().map(t=>String(t.teamNo)));let n=1;while(used.has(String(n)))n++;return String(n);}
async function approveApplication(id){
  const a=state.applications?.[id];if(!a||a.status==='approved')return;
  const filled=(a.runners||[]).filter(r=>String(r?.name||'').trim()).length;
  const displayName=String(a.teamName||'').trim()||'（チーム名未設定）';
  const incomplete=filled<getLegCount()||!String(a.teamName||'').trim();
  const msg=incomplete?`「${displayName}」は未入力項目があります（走者 ${filled}/${getLegCount()}区間）。
このまま仮承認してチーム番号とアクセスコードを発行しますか？
後から詳細・編集で追記できます。`:`「${displayName}」を承認し、チーム番号とアクセスコードを発行しますか？`;
  if(!confirm(msg))return;
  const no=nextTeamNumber(),code=randomNumericCode(),team={teamNo:no,teamName:displayName,runners:(a.runners||[]).map(r=>({...r,leg:Number(r.leg)})),sourceApplicationId:id};
  if(!supabaseMode){team.accessCode=code;team.representative={name:a.contact?.repName||'',phone:a.contact?.phone||'',email:a.contact?.email||'',contactPref:a.contact?.contactPref||''};}
  if(supabaseMode&&!(await setTeamSecret(no,code)))return;
  queueWrite('teams',{...(state.teams||{}),[teamKey(no)]:team});
  queueWrite(`applications/${id}`,{...a,status:'approved',issuedTeamNo:no,issuedAccessCode:code,approvedAt:syncedNow(),updatedAt:syncedNow()});toast(`チーム${no}として承認しました`);
}
function setApplicationStatus(id,status){const a=state.applications?.[id];if(!a)return;queueWrite(`applications/${id}`,{...a,status,updatedAt:syncedNow()});toast(status==='returned'?'差戻しにしました':'未確認へ戻しました');}
function deleteApplication(id){const a=state.applications?.[id];if(!a)return;if(a.status==='approved'){toast('承認済み申込は先に登録チームを確認してください');return;}if(confirm(`申込「${a.teamName}」を削除しますか？`)){queueWrite(`applications/${id}`,null,true);toast('申込を削除しました');}}

function renderTeamManagement(){
  updateTeamManagementSaveUi();
  const teams=teamList(),el=document.getElementById('teamManagementList');if(!teams.length){el.innerHTML='<div class="empty-state">登録チームはありません。</div>';return;}
  el.innerHTML=`<table class="data-table"><thead><tr><th>No.</th><th>チーム名</th><th>代表者</th><th>走者</th><th>アクセスコード</th><th>操作</th></tr></thead><tbody>${teams.map(t=>`<tr><td>${teamColorMark(t.teamNo,'large')}${esc(t.teamNo)}</td><td>${esc(t.teamName)}${teamColorControl(t.teamNo)}</td><td>${esc(state.applications?.[t.sourceApplicationId]?.contact?.repName||t.representative?.name||'—')}</td><td>${(t.runners||[]).filter(r=>Number(r.leg)<=getLegCount()).length}/${getLegCount()}区間</td><td><span class="team-code-inline">${esc(privateTeamCodes[String(t.teamNo)]||t.accessCode||'未設定')}</span></td><td><button class="tiny-btn blue" data-edit-team="${esc(t.teamNo)}">詳細・編集</button> <button class="tiny-btn" data-regenerate-code="${esc(t.teamNo)}">4桁コード再発行</button> <button class="tiny-btn green" data-print-team="${esc(t.teamNo)}">参加案内</button> <button class="tiny-btn purple" data-print-app-notice="${esc(t.teamNo)}">アプリ登録案内</button> <button class="tiny-btn red" data-delete-team="${esc(t.teamNo)}">削除</button></td></tr>`).join('')}</tbody></table>`;
  bindTeamColorControls(el);
  el.querySelectorAll('[data-edit-team]').forEach(b=>b.addEventListener('click',()=>openRegisteredTeamDetail(b.dataset.editTeam)));
  el.querySelectorAll('[data-regenerate-code]').forEach(b=>b.addEventListener('click',()=>regenerateTeamCode(b.dataset.regenerateCode)));
  el.querySelectorAll('[data-print-team]').forEach(b=>b.addEventListener('click',()=>printTeamGuide([b.dataset.printTeam])));
  el.querySelectorAll('[data-print-app-notice]').forEach(b=>b.addEventListener('click',()=>printTeamAppRegistrationNotices([b.dataset.printAppNotice])));
  el.querySelectorAll('[data-delete-team]').forEach(b=>b.addEventListener('click',()=>deleteTeam(b.dataset.deleteTeam)));
}

function openApplicationDetail(id){
  const a=state.applications?.[id];if(!a)return;teamEditContext={applicationId:id,teamNo:a.issuedTeamNo?String(a.issuedTeamNo):null};go('team-detail');
}
function openRegisteredTeamDetail(no){
  const t=getTeam(no);if(!t)return;teamEditContext={applicationId:t.sourceApplicationId||null,teamNo:String(t.teamNo)};go('team-detail');
}
function teamDetailData(){
  const app=teamEditContext.applicationId?state.applications?.[teamEditContext.applicationId]:null;
  const team=teamEditContext.teamNo?getTeam(teamEditContext.teamNo):null;
  return {app,team,runners:(team?.runners||app?.runners||[]).map(r=>({...r,leg:Number(r.leg)}))};
}
function renderTeamDetail(){
  const {app,team,runners}=teamDetailData();if(!app&&!team){document.getElementById('teamDetailHeading').textContent='チームが見つかりません';return;}
  const c=app?.contact||{},teamName=team?.teamName||app?.teamName||'',status=app?.status||'登録チーム';
  document.getElementById('teamDetailHeading').textContent=teamName||'チーム詳細・編集';
  document.getElementById('teamDetailStatusLabel').textContent=team?`登録チーム No.${team.teamNo}`:app?.source==='admin-manual'?`外部申込 ${app?.receiptNo||''}`:`申込 ${app?.receiptNo||''}`;
  document.getElementById('teamDetailMeta').innerHTML=`<span>状態 <b>${esc(status==='approved'?'承認済':status==='returned'?'差戻し':status==='pending'?'未確認':'登録済')}</b></span>${team?`<span>チーム番号 <b>${esc(team.teamNo)}</b></span>`:''}${app?.submittedAt?`<span>受付 <b>${esc(new Date(app.submittedAt).toLocaleString('ja-JP'))}</b></span>`:''}`;
  document.getElementById('teamDetailTeamName').value=teamName;
  document.getElementById('teamDetailRepName').value=c.repName||team?.representative?.name||'';
  document.getElementById('teamDetailPhone').value=c.phone||team?.representative?.phone||'';
  document.getElementById('teamDetailEmail').value=c.email||team?.representative?.email||'';
  document.getElementById('teamDetailNotes').value=app?.notes||'';
  const byLeg=new Map(runners.map(r=>[Number(r.leg),r])),sexOptions=['','男','女'],groupOptions=['',...AGE_GROUPS];
  const body=document.getElementById('teamDetailRunnerRows');
  body.innerHTML=Array.from({length:getLegCount()},(_,i)=>{const leg=i+1,r=byLeg.get(leg)||{};return `<tr data-team-detail-leg="${leg}"><td><b>${esc(legLabel(leg))}</b></td><td>${esc(legDistanceLabel(leg)||'未設定')}</td><td><input data-detail-runner-name maxlength="60" value="${esc(r.name||'')}" placeholder="走者氏名" /></td><td><select data-detail-runner-sex>${sexOptions.map(v=>`<option value="${esc(v)}" ${v===normalizeSex(r.sex)?'selected':''}>${esc(v||'未設定')}</option>`).join('')}</select></td><td><select data-detail-runner-group>${(r.ageGroup==='小学生'?[...groupOptions,'小学生']:groupOptions).map(v=>`<option value="${esc(v)}" ${v===(r.ageGroup||'')?'selected':''}>${esc(v==='小学生'?'旧：小学生（学年要確認）':v||'未設定')}</option>`).join('')}</select></td></tr>`;}).join('');
  const orderLocked=!!team&&(state.meta?.raceStatus!=='before'||hasAnyRaceMeasurement());
  body.querySelectorAll('input,select').forEach(e=>e.disabled=orderLocked);
  document.getElementById('teamDetailRunnerCount').textContent=`${runners.filter(r=>r.name).length}/${getLegCount()}区間${orderLocked?'（予定走順・ロック中。競技後は結果・表彰の実走者訂正へ）':''}`;
}
function saveTeamDetail(){
  const {app,team,runners:previousRunners}=teamDetailData();if(!app&&!team)return;
  const teamName=document.getElementById('teamDetailTeamName').value.trim();
  const rows=[...document.querySelectorAll('#teamDetailRunnerRows tr')],previousByLeg=new Map(previousRunners.map(r=>[r.leg,r]));
  const runners=team&&(state.meta?.raceStatus!=='before'||hasAnyRaceMeasurement())?previousRunners:rows.map(row=>{
    const next={leg:Number(row.dataset.teamDetailLeg),name:row.querySelector('[data-detail-runner-name]').value.trim(),sex:row.querySelector('[data-detail-runner-sex]').value,ageGroup:row.querySelector('[data-detail-runner-group]').value};
    const previous=previousByLeg.get(next.leg);
    if(team&&next.name){const id=certificateRunnerId(team,certificateRunnerName(previous?.name)===certificateRunnerName(next.name)?previous:next);if(id)next.participantId=id;}
    return next;
  });
  if(app){const contact={...(app.contact||{}),repName:document.getElementById('teamDetailRepName').value.trim(),phone:document.getElementById('teamDetailPhone').value.trim(),email:document.getElementById('teamDetailEmail').value.trim()};queueWrite(`applications/${app.id}`,{...app,teamName,contact,runners,notes:document.getElementById('teamDetailNotes').value.trim(),updatedAt:syncedNow()});}
  if(team){const nextTeams={...(state.teams||{}),[teamKey(team.teamNo)]:{...team,teamName:teamName||team.teamName||'（チーム名未設定）',runners}};queueWrite('teams',nextTeams);}
  const filled=runners.filter(r=>r.name).length;
  toast(`チーム情報を保存しました（走者 ${filled}/${getLegCount()}区間）`);renderTeamDetail();
}
function backFromTeamDetail(){try{localStorage.setItem(PRACTICE_MODE?'ekiden_practice_admin_category_v1':'ekiden_admin_category_v1','entries');}catch(e){}go('admin');setAdminCategoryTab('entries',false);}

function printEscape(s=''){return String(s).replace(/[&<>\"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[c]||c));}
function formatEventDateForGuide(v){
  if(!v)return '未設定';
  const d=new Date(`${v}T00:00:00`);if(Number.isNaN(d.getTime()))return v;
  return d.toLocaleDateString('ja-JP',{year:'numeric',month:'long',day:'numeric',weekday:'short'});
}
function teamGuideHtml(teamNo){
  const t=getTeam(teamNo);if(!t)return '';
  const app=t.sourceApplicationId?state.applications?.[t.sourceApplicationId]:null;
  const c=app?.contact||{};const cfg=state.settings||{};
  const code=privateTeamCodes[String(t.teamNo)]||t.accessCode||app?.issuedAccessCode||'未設定';
  const runners=(t.runners||[]).slice().sort((a,b)=>Number(a.leg)-Number(b.leg));
  const legCount=getLegCount(),split=Math.ceil(legCount/2);
  const runnerRow=(leg)=>{const r=runners.find(x=>Number(x.leg)===leg)||{},d=legDistanceLabel(leg);return `<div class="runner-item"><b>第${leg}区間${d?`<em>${printEscape(d)}</em>`:''}</b><span>${printEscape(r.name||'—')}</span><small>${printEscape([normalizeSex(r.sex),normalizeAgeGroup(r.ageGroup,r.age)].filter(Boolean).join(' / '))}</small></div>`;};
  const runnerColumns=`<div>${Array.from({length:split},(_,i)=>runnerRow(i+1)).join('')}</div><div>${Array.from({length:legCount-split},(_,i)=>runnerRow(split+i+1)).join('')}</div>`;
  return `<section class="team-sheet">
    <header class="sheet-head">
      <img src="assets/logo-kanji.png" alt="駅伝" />
      <div><div class="sheet-kicker">${printEscape(cfg.eventName||'大豊学園駅伝大会')}</div><h1>チーム参加案内</h1></div>
    </header>
    <div class="credential-box">
      <div><small>チーム番号</small><strong>${printEscape(t.teamNo)}</strong></div>
      <div><small>チーム用アクセスコード</small><strong>${printEscape(code)}</strong></div>
    </div>
    <table class="summary"><tbody>
      <tr><th>チーム名</th><td>${printEscape(t.teamName)}</td><th>代表者</th><td>${printEscape(c.repName||t.representative?.name||'—')}</td></tr>
      <tr><th>開催日</th><td>${printEscape(formatEventDateForGuide(cfg.eventDate))}</td><th>会場</th><td>${printEscape(cfg.venue||'未設定')}</td></tr>
      <tr><th>事務局</th><td colspan="3">${printEscape(cfg.contact||'大会事務局')}</td></tr>
    </tbody></table>
    <div class="guide-note"><strong>チームアプリについて</strong><br>上記のチーム番号とアクセスコードでログインし、本部から割り当てられたメンバーを確認して、チーム名・全区間の走順・出走回数を登録してください。提出後、本部が承認すると出走準備完了です。チーム参考計測を使う場合も同じログインを使用します。</div>
    <h2>登録走者（全${legCount}区間）</h2>
    <div class="runner-grid">${runnerColumns}</div>
    <p class="sheet-foot">この用紙はチーム内で保管してください。アクセスコードを第三者へ公開しないでください。</p>
  </section>`;
}
function printTeamGuide(teamNos){
  const nos=(teamNos||[]).map(String).filter(no=>getTeam(no));if(!nos.length){toast('印刷するチームがありません');return;}
  const w=window.open('','_blank');if(!w){toast('ポップアップを許可してください');return;}
  const sheets=nos.map(teamGuideHtml).join('').replaceAll('src="assets/logo-kanji.png"',`src="${new URL('assets/logo-kanji.png',location.href).href}"`);
  w.document.open();w.document.write(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>駅伝 チーム参加案内</title><style>
    @page{size:A4 portrait;margin:8mm}*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Hiragino Kaku Gothic ProN","Yu Gothic",Meiryo,sans-serif;color:#132b45;background:#fff}.team-sheet{page-break-after:always;height:279mm;max-height:279mm;overflow:hidden;padding:1mm}.team-sheet:last-child{page-break-after:auto}.sheet-head{display:flex;align-items:center;gap:10px;border-bottom:2px solid #167fd7;padding-bottom:6px}.sheet-head img{width:70px;height:48px;object-fit:contain}.sheet-kicker{font-size:9px;color:#5f7890;font-weight:700}.sheet-head h1{font-size:19px;margin:2px 0}.credential-box{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0}.credential-box>div{border:1.5px solid #1686e8;border-radius:10px;padding:6px;text-align:center;background:#f4f9ff}.credential-box small{display:block;color:#60788f;font-weight:700;font-size:9px}.credential-box strong{display:block;font-size:24px;letter-spacing:.06em;margin-top:1px}.summary{width:100%;border-collapse:collapse;margin:6px 0;font-size:9.5px}.summary th,.summary td{border:1px solid #cfdde9;padding:4px 5px}.summary th{background:#eef6fc;text-align:left;width:14%}.guide-note{border-left:4px solid #ff8a21;background:#fff7eb;padding:6px 8px;line-height:1.45;font-size:9.5px;margin:7px 0}h2{font-size:12px;margin:7px 0 4px}.runner-grid{display:grid;grid-template-columns:1fr 1fr;gap:3px 10px}.runner-grid>div{min-width:0}.runner-item{display:grid;grid-template-columns:64px 1fr auto;align-items:center;gap:5px;border-bottom:1px solid #d9e4ed;padding:2.5px 3px;font-size:9px;min-height:19px}.runner-item b{color:#174d7a}.runner-item b em{display:block;font-size:7px;font-style:normal;color:#6b8194;font-weight:700;margin-top:1px}.runner-item span{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.runner-item small{font-size:7.8px;color:#60788f;white-space:nowrap}.sheet-foot{font-size:8px;color:#6a8094;margin-top:5px}@media print{button{display:none}}
  </style></head><body>${sheets}<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),350));<\/script></body></html>`);w.document.close();
}

function teamAppLoginUrl(teamNo=''){
  const u=modeAppUrl('timer-login');u.searchParams.set('role','team');if(teamNo)u.searchParams.set('team',String(teamNo));return u.toString();
}
function makeQrDataUrl(text,size=220,colorDark='#123c62'){
  if(!window.QRCode)return '';
  const box=document.createElement('div');box.style.position='fixed';box.style.left='-10000px';box.style.top='-10000px';document.body.appendChild(box);
  try{
    new window.QRCode(box,{text:String(text),width:size,height:size,colorDark,colorLight:'#ffffff',correctLevel:window.QRCode.CorrectLevel.M});
    const canvas=box.querySelector('canvas'),img=box.querySelector('img');return canvas?.toDataURL('image/png')||img?.src||'';
  }catch(e){console.warn('QR generation failed',e);return '';}finally{box.remove();}
}
function teamAppRegistrationNoticeHtml(teamNo,qrData,provisional=false){
  const t=getTeam(teamNo);if(!t)return '';
  const app=t.sourceApplicationId?state.applications?.[t.sourceApplicationId]:null;
  const cfg=state.settings||{},code=privateTeamCodes[String(t.teamNo)]||t.accessCode||app?.issuedAccessCode||'未設定';
  const appUrl=teamAppLoginUrl(t.teamNo);
  return `<section class="app-notice-sheet">
    <header class="app-notice-head"><img src="${printEscape(absoluteAppUrl('assets/logo-kanji.png'))}" alt="駅伝"><div><div class="app-notice-event">${printEscape(cfg.eventName||'駅伝大会')}</div><h1>${provisional?'仮チーム用紙':'駅伝アプリ 登録・ログインのお知らせ'}</h1></div></header>
    <p class="app-notice-lead">${provisional?'くじ引き前に本部が発行する用紙です。くじ引き後、指定された仮チームに集まり、代表者が下のQRから登録してください。':'大会当日のチーム名・走順登録と、必要に応じたチーム参考計測に使用する駅伝アプリのご案内です。'} アクセスコードはチーム内で大切に保管してください。</p>
    <div class="app-notice-team" style="border-left:5mm solid ${teamColor(t.teamNo)}"><span>${provisional?'仮チーム名':'チーム名'}</span><strong>${printEscape(provisional?(t.provisionalName||provisionalTeamName(t.teamNo)):(t.teamName||'—'))}</strong><small>色：${teamColor(t.teamNo)}</small></div>
    <div class="app-notice-main">
      <div class="app-notice-qr">${qrData?`<img src="${qrData}" alt="駅伝アプリQR">`:`<div class="qr-fallback">QRを表示できませんでした<br><small>${printEscape(appUrl)}</small></div>`}<b>駅伝アプリを開く</b><small>${printEscape(appUrl)}</small></div>
      <div class="app-notice-credentials"><div><small>チーム番号</small><strong>${printEscape(t.teamNo)}</strong></div><div><small>チーム用アクセスコード</small><strong>${printEscape(code)}</strong></div></div>
    </div>
    <section class="app-notice-steps"><h2>利用方法</h2><ol><li>QRコードをスマートフォン等で読み取り、駅伝アプリを開きます。</li><li>トップの「チーム出走登録」を選びます。QRから開いた場合は、チームログイン画面が表示されます。</li><li>上記の<strong>チーム番号</strong>と<strong>アクセスコード</strong>を選択・入力してログインします。</li><li>本部から割り当てられたメンバーを確認し、チーム名・全区間の走順・出走回数を登録して本部へ提出します。</li><li>本部から正式チーム用紙を受け取り、全員で走順と出走回数を確認します。本部へ確認完了を伝え、承認されると「出走準備完了」になります。</li><li>必要に応じて、ブラウザのメニューから「ホーム画面に追加」または「アプリをインストール」を行うと、次回から開きやすくなります。</li></ol></section>
    <div class="app-notice-caution"><strong>ご注意</strong><ul><li>このアクセスコードは、チーム関係者以外には知らせないでください。</li><li>走順は本部承認後に確定します。変更が必要な場合は大会本部へ申し出てください。</li><li>チーム側で計測したタイムはバックアップ用の参考記録です。正式記録は大会運営側の計測を使用します。</li><li>アクセスできない場合やコードを紛失した場合は、大会事務局へご連絡ください。</li></ul></div>
    <table class="app-notice-info"><tbody><tr><th>開催日</th><td>${printEscape(formatEventDateForGuide(cfg.eventDate))}</td><th>会場</th><td>${printEscape(cfg.venue||'未設定')}</td></tr><tr><th>大会事務局</th><td colspan="3">${printEscape(cfg.contact||'大会事務局')}</td></tr></tbody></table>
    <footer>この文書は ${printEscape(cfg.eventName||'駅伝大会')} のチーム用案内です。</footer>
  </section>`;
}
function printTeamAppRegistrationNotices(teamNos,provisional=false){
  const nos=(teamNos||[]).map(String).filter(no=>getTeam(no));if(!nos.length){toast('印刷するチームがありません');return;}
  const w=window.open('','_blank');if(!w){toast('ポップアップを許可してください');return;}
  const sheets=nos.map(no=>teamAppRegistrationNoticeHtml(no,makeQrDataUrl(teamAppLoginUrl(no),240),provisional)).join('');
  w.document.open();w.document.write(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${provisional?'仮チーム用紙':'駅伝アプリ 登録・ログインのお知らせ'}</title><style>
    @page{size:A4 portrait;margin:10mm}*{box-sizing:border-box}body{margin:0;background:#fff;color:#17324d;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Hiragino Kaku Gothic ProN","Yu Gothic",Meiryo,sans-serif}.app-notice-sheet{page-break-after:always;padding:1mm 3mm}.app-notice-sheet:last-child{page-break-after:auto}.app-notice-head{display:flex;align-items:center;gap:5mm;border-bottom:1.2mm solid #2280c6;padding-bottom:4mm}.app-notice-head img{width:27mm;height:18mm;object-fit:contain}.app-notice-event{font-size:3.3mm;font-weight:800;color:#57758f}.app-notice-head h1{font-size:6.5mm;margin:1mm 0 0}.app-notice-lead{font-size:3.7mm;line-height:1.55;margin:3mm 1mm}.app-notice-team{display:flex;align-items:center;gap:5mm;border-radius:4mm;background:#eef7ff;padding:4mm 6mm;margin-bottom:5mm}.app-notice-team span{font-size:3.7mm;font-weight:800;color:#5d7890}.app-notice-team strong{font-size:6.2mm}.app-notice-main{display:grid;grid-template-columns:70mm 1fr;gap:8mm;align-items:center}.app-notice-qr{text-align:center;font-size:3.7mm}.app-notice-qr img{width:52mm;height:52mm;display:block;margin:0 auto 2mm}.app-notice-qr>b{display:block}.app-notice-qr>small{display:block;margin-top:1.5mm;font-size:2.3mm;color:#6a7f91;overflow-wrap:anywhere}.qr-fallback{width:52mm;height:52mm;border:1px dashed #9eb5c6;display:flex;align-items:center;justify-content:center;flex-direction:column;margin:0 auto 2mm;font-size:3mm}.app-notice-credentials{display:grid;gap:5mm}.app-notice-credentials>div{border:1mm solid #2387d3;border-radius:4mm;background:#f6fbff;padding:5mm;text-align:center}.app-notice-credentials small{display:block;font-size:3.4mm;font-weight:800;color:#5b7890}.app-notice-credentials strong{display:block;font-size:10mm;letter-spacing:.08em;margin-top:1mm}.app-notice-steps{margin-top:6mm}.app-notice-steps h2{font-size:5mm;margin:0 0 2mm}.app-notice-steps ol{margin:0;padding-left:7mm;font-size:3.5mm;line-height:1.5}.app-notice-caution{margin-top:5mm;background:#fff7ea;border-left:1.5mm solid #f29328;border-radius:1mm;padding:3.5mm 5mm;font-size:3.5mm;line-height:1.55}.app-notice-caution ul{margin:1.5mm 0 0;padding-left:6mm}.app-notice-info{width:100%;border-collapse:collapse;margin-top:5mm;font-size:3.4mm}.app-notice-info th,.app-notice-info td{border:.3mm solid #cbdbe8;padding:2.5mm 3mm}.app-notice-info th{background:#eef5fa;text-align:left;width:16%}.app-notice-sheet footer{text-align:right;font-size:2.8mm;color:#718697;margin-top:4mm}@media print{body{background:#fff}}
  </style></head><body>${sheets}<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),350));<\/script></body></html>`);w.document.close();
}

function markTeamManagementDirty(message='未保存の変更があります'){
  teamManagementDirty=true;updateTeamManagementSaveUi();if(message)toast(message);
}
function updateTeamManagementSaveUi(){
  const btn=document.getElementById('saveTeamManagementBtn'),badge=document.getElementById('teamManagementDirtyBadge');
  if(btn)btn.disabled=!teamManagementDirty;
  if(badge){badge.textContent=teamManagementDirty?'未保存':'保存済み';badge.className='mini-badge '+(teamManagementDirty?'warning':'online');}
}
function renameTeam(no){
  const t=getTeam(no);if(!t)return;const name=prompt('新しいチーム名を入力してください。',t.teamName);if(!name?.trim())return;
  const nextTeams={...(state.teams||{}),[teamKey(no)]:{...t,teamName:name.trim()}};state.teams=nextTeams;saveLocalSnapshot();markTeamManagementDirty('チーム名を変更しました。「変更を保存」で確定してください');renderCurrent();
}
async function regenerateTeamCode(no){const t=getTeam(no);if(!t||!confirm(`${t.teamName}のチーム用アクセスコードを再発行しますか？`))return;const code=randomNumericCode();if(supabaseMode){if(!(await setTeamSecret(no,code)))return;}else {const nextTeams={...(state.teams||{}),[teamKey(no)]:{...t,accessCode:code}};queueWrite('teams',nextTeams);}if(t.sourceApplicationId&&state.applications?.[t.sourceApplicationId]){const a=state.applications[t.sourceApplicationId];queueWrite(`applications/${t.sourceApplicationId}`,{...a,issuedAccessCode:code,updatedAt:syncedNow()});}toast(`新しいコード：${code}`);renderCurrent();}
function stageTeamDeletion(no){
  const t=getTeam(no);if(!t)return false;
  const nextTeams={...(state.teams||{})};delete nextTeams[teamKey(no)];state.teams=nextTeams;
  if(t.sourceApplicationId&&state.applications?.[t.sourceApplicationId]){const a=state.applications[t.sourceApplicationId];state.applications={...(state.applications||{}),[t.sourceApplicationId]:{...a,status:'pending',issuedTeamNo:null,issuedAccessCode:null,approvedAt:null,updatedAt:syncedNow()}};pendingDeletedApplicationIds.add(String(t.sourceApplicationId));}
  const nextParticipants=structuredClone(state.participants||{});Object.values(nextParticipants).forEach(p=>{if(String(p?.teamNo||'')===String(no))p.teamNo='';});state.participants=nextParticipants;pendingDeletedTeamNos.add(String(no));saveLocalSnapshot();teamManagementDirty=true;renderCurrent();updateTeamManagementSaveUi();return true;
}
async function deleteTeam(no){
  const t=getTeam(no);if(!t)return;if(teamProgress(no)>0){toast('計測記録があるチームは削除できません');return;}
  if(!confirm(`チーム${no}「${t.teamName}」を削除予定にしますか？\n「変更を保存」を押すまでSupabaseには反映されません。`))return;
  if(stageTeamDeletion(no))toast('削除予定にしました。「変更を保存」で確定してください');
}
function hasAnyRaceMeasurement(){return Object.keys(state.officialMeasurements||{}).length>0||Object.values(state.teamMeasurements||{}).some(bucket=>Object.keys(bucket||{}).length>0)||computedPasses().length>0;}
function bulkDeleteRegisteredTeams(){
  const teams=teamList();if(!teams.length){toast('登録チームはありません');return;}
  if(hasAnyRaceMeasurement()){toast('計測記録があるため一括削除できません。ダミーは「データ管理」→「既存のダミーデータだけを削除」を使用してください');return;}
  if(!confirm(`登録中の${teams.length}チームをすべて削除予定にしますか？\n申込データは残し、承認状態だけ未確認へ戻します。`))return;
  if(!confirm('本当に全チームを削除しますか？\nこの操作は「変更を保存」を押すまで確定しません。'))return;
  for(const t of teams){pendingDeletedTeamNos.add(String(t.teamNo));if(t.sourceApplicationId&&state.applications?.[t.sourceApplicationId]){const a=state.applications[t.sourceApplicationId];state.applications[t.sourceApplicationId]={...a,status:'pending',issuedTeamNo:null,issuedAccessCode:null,approvedAt:null,updatedAt:syncedNow()};pendingDeletedApplicationIds.add(String(t.sourceApplicationId));}}
  state.teams={};const nextParticipants=structuredClone(state.participants||{});Object.values(nextParticipants).forEach(p=>{if(p)p.teamNo='';});state.participants=nextParticipants;saveLocalSnapshot();teamManagementDirty=true;renderCurrent();updateTeamManagementSaveUi();toast('全チームを削除予定にしました。「変更を保存」で確定してください');
}
async function saveTeamManagementChanges(){
  if(!teamManagementDirty){toast('保存する変更はありません');return;}
  const btn=document.getElementById('saveTeamManagementBtn');if(btn)btn.disabled=true;
  try{
    if(supabaseMode){
      if(!supabaseReady||!sb){throw new Error('Supabaseに接続できていません');}
      for(const no of pendingDeletedTeamNos){const ok=await deleteTeamSecret(no);if(!ok)throw new Error(`チーム${no}のアクセスコード削除に失敗しました`);}
      let r=await sb.from('ekiden_kv').delete().like('path','teams/%');if(r.error)throw r.error;
      r=await sb.from('ekiden_kv').upsert({path:'teams',value:sanitizeRemoteValue('teams',state.teams||{}),updated_at:new Date().toISOString()},{onConflict:'path'});if(r.error)throw r.error;
      r=await sb.from('ekiden_kv').upsert({path:'participants',value:state.participants||{},updated_at:new Date().toISOString()},{onConflict:'path'});if(r.error)throw r.error;
      for(const appId of pendingDeletedApplicationIds){
        const app=state.applications?.[appId];
        if(app){const rr=await sb.from('ekiden_kv').upsert({path:`applications/${app.id}`,value:app,updated_at:new Date().toISOString()},{onConflict:'path'});if(rr.error)throw rr.error;}
      }
    }
    pendingDeletedTeamNos.clear();pendingDeletedApplicationIds.clear();teamManagementDirty=false;saveLocalSnapshot();updateTeamManagementSaveUi();toast('登録チームの変更をSupabaseへ保存しました');await refreshRemoteState();
  }catch(err){console.error(err);teamManagementDirty=true;updateTeamManagementSaveUi();toast(`保存に失敗しました：${err?.message||err}`);}
}

function addManualApplication(){
  const at=syncedNow(),id=makeId('manual');
  const app={id,eventId:currentEventId(),receiptNo:receiptNumber(id,at),teamName:'',contact:{repName:'',repType:'',phone:'',email:'',fax:'',address:'',contactPref:'',studentName:''},runners:Array.from({length:getLegCount()},(_,i)=>({leg:i+1,name:'',sex:'',ageGroup:''})),notes:'外部申込・事務局登録',status:'pending',source:'admin-manual',submittedBy:'admin',submittedAt:at,updatedAt:at};
  queueWrite(`applications/${id}`,app);teamEditContext={applicationId:id,teamNo:null};go('team-detail');toast('外部申込の仮登録を作成しました');
}
document.getElementById('addManualApplicationBtn')?.addEventListener('click',addManualApplication);

function makeDummyApplication(seed){
  const groups=['小学低学年（1・2年）','中学生','一般（～29歳）','一般（30歳～）'];const surnames=['山田','佐藤','高橋','小川','西村','森','岡本','藤田'];const submittedAt=syncedNow()-seed*60000,id=makeId(`dummy${seed}`),pref=['email','phone','fax','postal','student'][seed%5];
  return {id,receiptNo:receiptNumber(id,submittedAt),teamName:['大豊ファミリー','杉の子ランナーズ','吉野川スマイル','おおとよフレンズ','山びこチーム','れいほくスターズ'][seed%6]+seed,contact:{repName:`代表 ${surnames[seed%surnames.length]}`,repType:seed%2?'保護者':'大豊学園児童・生徒',phone:'090-0000-'+String(1000+seed),email:pref==='email'?`dummy${seed}@example.com`:'',fax:pref==='fax'?'0887-00-0000':'',address:pref==='postal'?'高知県長岡郡大豊町（ダミー）':'',contactPref:pref,studentName:pref==='student'?'大豊学園 児童生徒（ダミー）':''},runners:Array.from({length:getLegCount()},(_,i)=>{const same=(i===8?2:i);return {leg:i+1,name:`${surnames[(same+seed)%surnames.length]} 選手${(same%7)+1}`,sex:(i+seed)%2?'女':'男',ageGroup:groups[(i+seed)%groups.length]};}),notes:'開発用ダミー申込',isDemo:true,status:'pending',submittedAt,updatedAt:submittedAt};
}
document.getElementById('loadDemoApplicationsBtn').addEventListener('click',()=>{if(!PRACTICE_MODE)return;const merged={...(state.applications||{})};for(let i=1;i<=6;i++){const a=makeDummyApplication(i);merged[a.id]=a;}queueWrite('applications',merged);toast('ダミー申込を6件追加しました');});
document.getElementById('printAllTeamsBtn')?.addEventListener('click',()=>printTeamGuide(teamList().map(t=>t.teamNo)));
document.getElementById('printAllAppNoticesBtn')?.addEventListener('click',()=>printTeamAppRegistrationNotices(teamList().map(t=>t.teamNo)));
document.getElementById('saveTeamManagementBtn')?.addEventListener('click',saveTeamManagementChanges);
document.getElementById('bulkDeleteTeamsBtn')?.addEventListener('click',bulkDeleteRegisteredTeams);
document.getElementById('exportApplicationsBtn').addEventListener('click',()=>{
  const out=[['receipt_no','status','team_name','representative','phone','email','fax','address','contact_preference','student_contact','notes','submitted_at','issued_team_no','issued_access_code']];applicationList().forEach(a=>{const c=a.contact||{};out.push([a.receiptNo||'',a.status||'',a.teamName||'',c.repName||'',c.phone||'',c.email||'',c.fax||'',c.address||'',contactPrefLabel(c.contactPref),c.studentName||'',a.notes||'',a.submittedAt?new Date(a.submittedAt).toISOString():'',a.issuedTeamNo||'',a.issuedAccessCode||'']);});downloadText('\uFEFF'+out.map(r=>r.map(csvEscape).join(',')).join('\r\n'),'ekiden_application_list.csv','text/csv;charset=utf-8');
});


// ---------- v1.1.1 participant roster / lottery team setup ----------
function participantRosterList(){return Object.values(state.participants||{}).filter(Boolean).sort((a,b)=>naturalCompare(a.name,b.name)||naturalCompare(a.id,b.id));}
function teamMembers(t){
  if(Array.isArray(t?.members))return t.members;
  const map=new Map();(t?.runners||[]).forEach(r=>{if(!r?.name)return;const id=r.participantId||`legacy_${String(r.name).trim()}`;if(!map.has(id))map.set(id,{id,name:r.name,sex:normalizeSex(r.sex),ageGroup:r.ageGroup||''});});return [...map.values()];
}
function teamSetupStatusKey(t){
  if(!t)return 'none';
  if(t.setupStatus)return t.setupStatus;
  if(!Array.isArray(t.members))return 'approved'; // legacy/imported teams remain race-ready
  return t.members.length?'assigned':'formed';
}
function teamSetupStatusLabel(t){return ({formed:'チーム枠作成済',assigned:'編成済',draft:'入力中',submitted:'提出済',approved:'出走準備完了',returned:'差戻し'})[teamSetupStatusKey(t)]||'未設定';}
function isTeamReadyForRace(t){return teamSetupStatusKey(t)==='approved';}
function participantTeamName(no){const t=getTeam(no);return t?`チーム${t.teamNo}${t.teamName?` ${t.teamName}`:''}`:'未所属';}
function participantMemberSignature(list){return (list||[]).map(x=>x.id).sort().join('|');}
function updateParticipantRecord(id,patch){
  const cur=state.participants?.[id];if(!cur)return;
  const next={...(state.participants||{}),[id]:{...cur,...patch,updatedAt:syncedNow()}};
  queueWrite('participants',next);syncTeamsFromParticipantAssignments(next);
}
function syncTeamsFromParticipantAssignments(participants=state.participants){
  if(state.meta?.raceStatus!=='before'||hasAnyRaceMeasurement())return;
  const all=Object.values(participants||{}).filter(Boolean),nextTeams=structuredClone(state.teams||{});
  Object.values(nextTeams).forEach(t=>{
    if(!t||!Array.isArray(t.members))return;
    const members=all.filter(p=>!p.absent&&String(p.teamNo||'')===String(t.teamNo)).map(p=>({id:p.id,name:p.name,sex:normalizeSex(p.sex),ageGroup:p.ageGroup||''}));
    const oldSig=participantMemberSignature(t.members),newSig=participantMemberSignature(members);const valid=new Set(members.map(m=>m.id));
    t.members=members;
    const memberMap=new Map(members.map(m=>[m.id,m]));
    t.runners=(t.runners||[]).filter(r=>!r.participantId||valid.has(r.participantId)).map(r=>{const m=r.participantId?memberMap.get(r.participantId):null;return m?{...r,name:m.name,sex:normalizeSex(m.sex),ageGroup:m.ageGroup||''}:r;});
    if(oldSig!==newSig){
      if(['approved','submitted'].includes(t.setupStatus)){t.setupStatus='returned';t.setupApprovedAt=null;t.setupSubmittedAt=null;t.setupReturnReason='本部でチームメンバーが変更されました。走順を確認して再提出してください。';}
      else if(!t.setupStatus||t.setupStatus==='formed')t.setupStatus=members.length?'assigned':'formed';
      t.setupUpdatedAt=syncedNow();
    }
  });
  queueWrite('teams',nextTeams);
}
function renderParticipantRosterAdmin(){
  const rows=participantRosterList(),el=document.getElementById('participantRosterList'),badge=document.getElementById('participantRosterCount');if(!el)return;
  if(badge)badge.textContent=`${rows.length}人`;
  const teams=teamList();
  if(!rows.length){el.innerHTML='<div class="empty-state">参加者名簿はまだありません。Excelまたは上の入力欄から登録してください。</div>';return;}
  el.innerHTML=`<table class="data-table participant-roster-table"><thead><tr><th>氏名</th><th>性別</th><th>年齢区分</th><th>くじ引き後の所属</th><th>状態</th><th>操作</th></tr></thead><tbody>${rows.map(p=>`<tr><td><input data-part-name="${esc(p.id)}" value="${esc(p.name||'')}" /></td><td><select data-part-sex="${esc(p.id)}"><option value="">未設定</option>${['男','女'].map(v=>`<option ${p.sex===v?'selected':''}>${v}</option>`).join('')}</select></td><td><select data-part-group="${esc(p.id)}"><option value="">未設定</option>${p.ageGroup==='小学生'?'<option value="小学生" selected>旧：小学生（学年要確認）</option>':''}${AGE_GROUPS.map(v=>`<option ${p.ageGroup===v?'selected':''}>${esc(v)}</option>`).join('')}</select></td><td><select data-part-team="${esc(p.id)}"><option value="">未所属</option>${teams.map(t=>`<option value="${esc(t.teamNo)}" ${String(p.teamNo||'')===String(t.teamNo)?'selected':''}>チーム${esc(t.teamNo)}${t.teamName?` ${esc(t.teamName)}`:''}</option>`).join('')}</select></td><td><label class="compact-check"><input type="checkbox" data-part-absent="${esc(p.id)}" ${p.absent?'checked':''}/> 欠席</label></td><td><button class="tiny-btn red" data-delete-participant="${esc(p.id)}">削除</button></td></tr>`).join('')}</tbody></table>`;
  el.querySelectorAll('[data-part-name]').forEach(x=>x.addEventListener('change',()=>updateParticipantRecord(x.dataset.partName,{name:x.value.trim()})));
  el.querySelectorAll('[data-part-sex]').forEach(x=>x.addEventListener('change',()=>updateParticipantRecord(x.dataset.partSex,{sex:x.value})));
  el.querySelectorAll('[data-part-group]').forEach(x=>x.addEventListener('change',()=>updateParticipantRecord(x.dataset.partGroup,{ageGroup:x.value})));
  el.querySelectorAll('[data-part-team]').forEach(x=>x.addEventListener('change',()=>updateParticipantRecord(x.dataset.partTeam,{teamNo:x.value,absent:false})));
  el.querySelectorAll('[data-part-absent]').forEach(x=>x.addEventListener('change',()=>updateParticipantRecord(x.dataset.partAbsent,{absent:x.checked,teamNo:x.checked?'':(state.participants?.[x.dataset.partAbsent]?.teamNo||'')})));
  el.querySelectorAll('[data-delete-participant]').forEach(b=>b.addEventListener('click',()=>{const r=state.participants?.[b.dataset.deleteParticipant];if(!r)return;if(!confirm(`${r.name||'この参加者'}を名簿から削除しますか？`))return;const next={...(state.participants||{})};delete next[r.id];queueWrite('participants',next);syncTeamsFromParticipantAssignments(next);toast('参加者を削除しました');}));
}
function addParticipantFromAdmin(){
  const name=document.getElementById('participantNameInput')?.value.trim();if(!name){toast('氏名を入力してください');return;}
  const id=makeId('p'),row={id,name,sex:document.getElementById('participantSexInput')?.value||'',ageGroup:document.getElementById('participantGroupInput')?.value||'',teamNo:'',absent:false,createdAt:syncedNow(),updatedAt:syncedNow()};
  queueWrite('participants',{...(state.participants||{}),[id]:row});document.getElementById('participantNameInput').value='';document.getElementById('participantSexInput').value='';document.getElementById('participantGroupInput').value='';toast('参加者を追加しました');
}
// Keep the original validated workbook embedded: no network request or external library is needed to download it.
const PARTICIPANT_XLSX_MIME='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PARTICIPANT_TEMPLATE_BASE64='UEsDBBQAAAAIADRDjV2LuWuU1wAAAC0BAAAPAAAAeGwvd29ya2Jvb2sueG1sjY9BbsIwEEWvYs2+OFRR1URJ2LBhyw2MMyEWsSfyGMgSVWKDVLVH6BF6A04T0WPU0KpsO6s//49G7xezwXZih54NuRKmkwQEOk21cesStqF5eIZZVQz5nvxmRbQR8d5xPpTQhtDnUrJu0SqeUI8uZg15q0Jc/Vpy71HV3CIG28nHJHmSVhkH1383l/+UcMpiCePby3j6+Docx/fXy+cZxC1c1JEMhM9NFEuVXmeaqUxnKa5S+EXy/0GipjEa56S3Fl34YfLYqRDrc2t6BiGrQt755L169Q1QSwMEFAAAAAgANEONXbMq4KymAQAAhQYAAA0AAAB4bC9zdHlsZXMueG1s5VXJboMwEP0Vy/fGgapRG5VEaSSkXnJJD70aMMSSF2SbCPL1tc2aLmpSqYeqXDzv4XkzY2bM47rmDByJ0lSKCAazOQREpDKjoohgZfKbe7hePdZLbRpG9gdCDLAeQi/rCB6MKZcI6fRAONYzWRJh3+VScWwsVAXSpSI4086NMxTO5wvEMRXQKeZSGA1SWQkTwXCgfLATOGJm0wkgQI4QmJOW2mLFqJGeR6NHvybt/g8CqWRSAVUkEYy75zLpztA+CGVsyPgW9pRbS2wMUSK2EHT2S1OSCAopyKDYbf7WqVC4CcK7q/20ZDRr8yq204qDeBFvHnq9if9EvzN8pYlUme2J86/Tku2pjTYadvtzJoztXau85oN34L3rHIiKx9w8ZxG0XeZOtTdt2M5spTrQqk8l+xAT9cVP1et8DHO9QDARwGXJml3FE6Ji3/z+tWdjKabIKo3oyYt5fGkK4Vc1/HIKwX9JweMNo4XgZOxd3BPgIBU9WSl3X6SWIKpv0zr/m9nbu9/Q9PN60DBtZ7P9brIHHri7NII7lzw7H7DpHGsPxx/K6g1QSwMEFAAAAAgANEONXfpcAVn8AgAA2g0AABMAAAB4bC90aGVtZS90aGVtZTEueG1stVfZUtswFP0Vj9+LvC8ZAsOStA/ttFP4AcWWlyLLHksh8PeVFS+yHYWwJMyAJZ1zz7Hu1VW4vH4psPaMapqXZKmbF4auIRKVcU7Spb5lybdAv766hAuWoQJpBBZoqd9lkH3/86hrnEvoAi71jLFqAQCNOArSi7JChK8lZV1Axod1CuIa7njMAgPLMDxQwJzofdwV5r8Io81EhOuH6IBYsxY/mc0f+krvcK09Q7zUedC43D2iF6ZrGFLGF5a6IT66Bq4uQc/CTEGWiGvx6YgtI36yBLFONz3TWFmBYw4K1l5hDlwFzc8QUSBgFPHXNWdg0/WMwOrAEmr/eCB66Jv2hCAp2HOF0Lu1nDHBHgjO/EXX4ereHROcgeDOCDeGdRvaY4I7ELwZwVnd+NZqTBCoDOfkaQ73/CDwOniPSUr84yA+9DzDv+/wAwxIpbYPQNio8H4nSR4hUXcF/FfWaw4QWYYsJxp7rVACo6ZAIc43da79zNOMCR24QPANQESPAsBEs8jJmwaOSB8R7eUGBSBvhtiagimPZJJj/MBeMfpJhTla4jxe80kxEKw+FVXGHzvBETCt4fBM21Ap1aqS8hLUlbFEB8kJ2895fnfq+SZti19l3Ba9aQwLFLJhwXClPtEriFFKZQ+uiHCiD99W+Bjkpj7sE32YxnuMBOa7jYRHjQApPfwYabC5JVynbbc0ghjFTcLaAKO0fkmKQ0f1RtZnt/aEFNMMxqiLa6icqIrNNL4wyZIVPzjsJAwVRqzjRj6cZDBvB5iMR9qu0fe7t/tQs6hqyu4hzfY4sdTfr0SSCXmVn1/GanbmfDJguocoSVDEFDPDkK+1UQ4ufxbdDMotQ/VDFu+0Dd7WfyEvCtc3+Z5rcU5ZlwA+qIfymX+/GOYhrjLYdvLRod3jxXOvKZkVdqbWwaGd2qTrL7mu3mZNupaq3frqk3iG+zGU7iWpf4SK/qHuqe6pnexd16bsQ7anbLS2wp59pkbrqQTP2FCnJQukr2NiNPkHqpu5+g9QSwMEFAAAAAgANUONXQ0euehnAAAAcwAAABQAAAB4bC9zaGFyZWRTdHJpbmdzLnhtbA3KQQ6EIAxA0auQ7scyszCGiJ6FaBUSKYR2Jhx/WP68v+49P+ZHTVJhD+/JgiE+ypn49vDV67XAvq3diagZK4vrHqJqdYhyRMpBplKJh12l5aAj241SG4VTIpHmBz/WzphDYjC4/QFQSwMEFAAAAAgANUONXR6w8FPVCgAA/2AAABgAAAB4bC93b3Jrc2hlZXRzL3NoZWV0MS54bWydnV1vIwcZhf+K5etl4/meiTap2hchkECqQCrXbjJJrHXsYE82W64qIaFFAspFL7hA5UMqSMBKi1qJFthfQ7OlV/0LzDjZ7Ob1OXkP3DTxY4+PvR+Psvbj6YM3Hp/OR4/a1Xq2XOyNk/uT8ahdHCwPZ4vjvfF5d/SNevzG/oPHuxfL1cP1Sdt2o/6AxXr38d74pOvOdnd21gcn7el0fX951i76646Wq9Np119cHe+sz1bt9HBz2Ol8J51Myp3T6WwxHu5wQ9+ZtRfrW5dGw9C7y+XD4cJ3DvfGk82tz6aLdvTeD87ms65/lONRtzz7bnvUWTuf743fTMej6UE3e9S+3d9sb/zusuuWp8P149G6m3Y9Olotf9wuxqOd/Qc7r63dvvTqkXxr8yTeXo0O26Pp+bz7/vLi2+3s+GQYLzb38nj3YDlfX38dnc4Wm4d1On28+XoxO+xO9sZpPh6dzA4P28XwPEYH5+v+cf3w6rrk1d1cHZ5eH57eHJ6U/8Ph2fXh2av1NDp859Wz2Dztb0676XBhtbwYrYYbbRaGb9/sD1jvjfvn3v8SrLvV5ppH+y+efXD5q18M9/Po6t5uDniLHPD+ny6ffIwOMHzA5eeffvX8D5c//8flk5/eOmxn8zBfe7TDs+0PTW+e6s3v2GtPI725++tfvs1jhdRu0629TNnL4B6klt29lyt7OdyD1PK79wplr4B7kFpx916p7JVwD1Ir796rlL0K7kFq1d17tbJXwz1Irb57r1H2GrgHqTV37yUTZXC4FVjE2Bze3kykzQRvQmwOb29KokmwaTA2h7c3Jdkk2DYYWxL4JpGEk2DjYGxJ4JxEkk6CrYOxJYF3Ekk8CTYPxpYE7kkk+STYPhhbEvgnkQSUYANhbEngoESSUIIthLElgYdSyUMp9hDGlgYeSiUPpdhDGFsaeCjVfuAhP/GQH3kCD6WSh1LsIYwtDTyUSh5KsYcwtjTwUCp5KMUewtjSwEOp5KEUewhjSwMPpZKHUuwhjC0NPJRKHkqxhzC2NPBQKnkoxR7C2NLAQ5nkoQx7CGPLAg9lkocy7CGMLQs8lEkeyrCHMDaHtze1f3yRf32Rf34FHsokD2XYQxhbFngokzyUYQ9hbFngoUzyUIY9hLFlgYcyyUMZ9hDGlgUeyiQPZdhDGFsWeCiTPJRhD2FsWeChXPJQjj2EseWBh3LJQzn2EMaWBx7KJQ/l2EMYm8Pbm5KHcuwhjC2PXgfSXggirwSRl4ICD+WSh3LsIYwtDzyUSx7KsYcwtjzwUC55KMcewtjywEO55KEcewhjywMP5ZKHcuwhjC0PPFRIHiqwhzC2IvBQIXmowB7C2IrAQ4XkoQJ7CGNzeHtT8lCBPYSxFYGHCslDBfYQxlZEr0lrL0qTV6XJy9KBhwrJQwX2EMZWBB4qJA8V2EMYWxF4qJA8VGAPYWxF4KFC8lCBPYSxFYGHSslDJfYQxlYGHiolD5XYQxhbGXiolDxUYg9hbA5vb0oeKrGHMLYy8FApeajEHsLYysBDpeShEnsIYyuj98e0N8jIO2TkLbLAQ6XkoRJ7CGMrAw+VkodK7CGMrQw8VEoeKrGHMLYy8FAleajCHsLYqsBDleShCnsIY6sCD1WShyrsIYzN4e1NyUMV9hDGVgUeqiQPVdhDGFsVeKiSPFRhD2FsVeChSvJQhT2EsVXRe/Xam/Xk3Xrydn3goUryUIU9hLFVgYcqyUMV9hDGVgUeqiUP1dhDGFsdeKiWPFRjD2FsdeChWvJQjT2EsTm8vSl5qMYewtjqwEO15KEaewhjqwMP1ZKHauwhjK0OPFRLHqqxhzC2OvBQLXmoxh7C2OqoG9LCIVIOkXQo8FAteajGHsLY6sBDjeShBnsIY2sCDzWShxrsIYytCTzUSB5qsIcwNoe3NyUPNdhDGFsTeKiRPNRgD2FsTeChRvJQgz2EsTWBhxrJQw32EMbWBB5qJA812EMYWxN4qJE81GAPYWxN4KFGixhJxUgyxrBjFENGVjKylDFqGSdazDghNSPm5jnYlYS0uRncxUryHOxqUeOEVI2Ym+dgVwsbJ6RsxNw8B7ta3DghdSPm5jnY1QLHCSkcMTfPwa4WOU5I5Yi5eQ52tdBxQkpHzM1zsKvFjhNSO2JunoMGWvMVK69Zeh2312J8zeprll9HvhIDbFZgswQ7bLDFCJtV2CzDDjtsMcRmJTZLscMWW4yxWY3NcuywxxaDbFZksyQ7bLLFKJtV2SzLDrtsMcxmZTZLs8M2W4yzWZ3N8uyoz060QDshhTbh5jnY1XxFKm3CzXOwq/mKlNqEm+dgV/MVqbUJN8/BruYrUmwTbp6DXc1XpNom3DwHu5qvSLlNuHkOdjVfkXqbcPMc7Gq+IgU34eY52NV8RSpuws1z8NkrzVek5CbcPAe7mq9IzU24eQ52NV+Roptw8xzsih9yY59yYx9zi3ylhd0JKbsJN8/BruYrUncTbp6DXc1XpPAm3DwHu5qvSOVNuHkOdjVfkdKbcPMc7Gq+IrU34eY5+Nym5itSfBNunoNdzVek+ibcPAe7mq9I+U24eQ52NV+R+ptw8xzsih/MZZ/MZR/NjXylReAJqcAJN8/BruYrUoITbp6DXc1XpAYn3DwHu5qvSBFOuHkOdjVfkSqccPN8e1cLwxNShhNunoNdzVekDifcPAe7mq9IIU64eQ52NV+RSpxw8xzsar4ipTjh5jnYFU8mwM4mwE4nEPlKC8YTUowTbp6DXc1XpBon3DwHu5qvSDlOuHkOdjVfkXqccPN8e1cLyBNSkBNunoNdzVekIifcPAe7mq9K4ivMzXOwq/mK1OSEm+dgV/MVKcoJN8/BruYrUpUTbp6DXfEEKOwMKOwUKJGvtLg8IXU54eY52NV8RQpzws1zsKv5ilTmhJvn27taaJ6Q0pxw8xzsar4itTnh5jnY1XxFinPCzXOwq/mKVOeEm+dgV/MVKc8JN8/BruYrUp8Tbp6DXc1XpEAn3DwHu+JJm9hZm9hpmyJfaSF6Qkp0ws1zsKv5itTohJvn27takJ6QIp1w8xzsar4iVTrh5jnY1XxFynTCzXOwq/mK1OmEm+dgV/MVKdQJN8/BruYrUqkTbp6DXc1XpFQn3DwHu5qvSK1OuHkOdsUTzbEzzbFTzUW+0qL1hFTrhJvn27tauJ6Qcp1w8xzsar4i9Trh5jnY1XxFCnbCzXOwq/mKVOyEm+dgV/MVKdkJN8/BruYrUrMTbp6DXc1XpGgn3DwHu5qvSNVOuHkOdjVfkbKdcPMc7Ionx2Rnx2SnxwzPjyn5KiV9O+HmOdjVTpJJ+nbCzfOXuzvunOaH/dd3pvNZ/3W2XKxHB8vzxfBgxttXjrr3ztq98Xy27saj6Xy+vHhrPl08HB7naP2jVXs0PJzdzSMaDh7OeH8+nyb74y8//Pu9y48/GQ/jN3S4cPv+/69FS3dte/HFb/58+exvl0//eO/y2Qf9ly+e/7L/7+Xnn379ryfJv3/yz3Tz7c9eXvvZ05trs/7a/Na1X/3l1zfXFv215fW1V0d9+eFv7/W3ePG73w/fffHZ+/958tf+hl8//yhtXjz95OqG1zCbDOT5Rz2Mfy220OZ89GfT4/Z709XxrP+tmrdH/e/U5H7/F3l19Qdm8323PNt81/vs6oz/Ly+dtNPDdjVc6tV+tFx2Nxeu/nzc/L8M9v8LUEsDBBQAAAAAADVDjV1h0icqKAEAACgBAAALAAAAX3JlbHMvLnJlbHPvu788P3htbCB2ZXJzaW9uPSIxLjAiIGVuY29kaW5nPSJ1dGYtOCI/PjxSZWxhdGlvbnNoaXBzIHhtbG5zPSJodHRwOi8vc2NoZW1hcy5vcGVueG1sZm9ybWF0cy5vcmcvcGFja2FnZS8yMDA2L3JlbGF0aW9uc2hpcHMiPjxSZWxhdGlvbnNoaXAgVHlwZT0iaHR0cDovL3NjaGVtYXMub3BlbnhtbGZvcm1hdHMub3JnL29mZmljZURvY3VtZW50LzIwMDYvcmVsYXRpb25zaGlwcy9vZmZpY2VEb2N1bWVudCIgVGFyZ2V0PSIveGwvd29ya2Jvb2sueG1sIiBJZD0iUmQwYjAyNWY1YTJmMTQxM2IiIC8+PC9SZWxhdGlvbnNoaXBzPlBLAwQUAAAACAA1Q41dbl3K8w4BAADyAgAAGgAAAHhsL19yZWxzL3dvcmtib29rLnhtbC5yZWxztZJBbsMgEEWvgtjXGAfZuIqTTTbdprnABA+2FRssIG1yti56pF6hpKkqu+qiG7MA8Yf5enz4eHtfby9DT17Q+c6aivIkpQSNsnVnmoqeg36QdLtZ77GHEE/4ths9iS3GV7QNYXxkzKsWB/CJHdHEirZugBC3rmEjqBM0yLI0zZmbetC5JzlcR/yPo9W6U7iz6jygCX8YMx+uPXpKDuAaDBVll/5bS6IXJU91RfepzBSuuORKFgIKTQlbDCjEXpzzfEn3mU+oJGQFrrQsSp0LXoolqXwLDuvn4OJD/05rWprgHTnwXGEuUwmizOSSeK/WnXyLGOZoP/LtAnGZpgfiNngJpSoFHu/psdnP3XwCUEsDBBQAAAAIADVDjV2NgtmpFQEAAFMDAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbK1TS07DMBC9SuQtip2yQAg16QLYAhJcwLInjVX/5JmW9mwsOBJXwHVQBAgpQu3GI9vzfv58vL0vV3tnqx0kNMG3bMEbVoFXQRu/btmW+vqarbrlyyECVrnVY8sGongjBKoBnEQeIvi804fkJOVpWoso1UauQVw2zZVQwRN4qunIwbrlHfRya6m63+flUTbDWXU79h2lWiZjtEZJytti5/UvkTr0vVGgg9q6DOEYE0iNAwA5y0vlThp/UYjFn5oJLP5P9CsVz8jSg4OJOEk85kNMRkP1JBM9SJf5xN4KpIMF5GdOWEjnpCnfD4zj4mQDhWY27CAT6GdK+fWcPfN37jkjryFtChBFKafn/2lm4p+MiPJFuk9QSwECFAMUAAAACAA0Q41di7lrlNcAAAAtAQAADwAAAAAAAAAAAAAApIEAAAAAeGwvd29ya2Jvb2sueG1sUEsBAhQDFAAAAAgANEONXbMq4KymAQAAhQYAAA0AAAAAAAAAAAAAAKSBBAEAAHhsL3N0eWxlcy54bWxQSwECFAMUAAAACAA0Q41d+lwBWfwCAADaDQAAEwAAAAAAAAAAAAAApIHVAgAAeGwvdGhlbWUvdGhlbWUxLnhtbFBLAQIUAxQAAAAIADVDjV0NHrnoZwAAAHMAAAAUAAAAAAAAAAAAAACkgQIGAAB4bC9zaGFyZWRTdHJpbmdzLnhtbFBLAQIUAxQAAAAIADVDjV0esPBT1QoAAP9gAAAYAAAAAAAAAAAAAACkgZsGAAB4bC93b3Jrc2hlZXRzL3NoZWV0MS54bWxQSwECFAMUAAAAAAA1Q41dYdInKigBAAAoAQAACwAAAAAAAAAAAAAApIGmEQAAX3JlbHMvLnJlbHNQSwECFAMUAAAACAA1Q41dbl3K8w4BAADyAgAAGgAAAAAAAAAAAAAApIH3EgAAeGwvX3JlbHMvd29ya2Jvb2sueG1sLnJlbHNQSwECFAMUAAAACAA1Q41djYLZqRUBAABTAwAAEwAAAAAAAAAAAAAApIE9FAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLBQYAAAAACAAIAAMCAACDFQAAAAA=';
function downloadParticipantWorkbook(bytes,filename){
  if(PRACTICE_MODE)filename='practice_'+filename;
  const url=URL.createObjectURL(new Blob([bytes],{type:PARTICIPANT_XLSX_MIME}));
  const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);
  try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
}
function downloadParticipantExcelTemplate(){
  try{const bytes=Uint8Array.from(atob(PARTICIPANT_TEMPLATE_BASE64),c=>c.charCodeAt(0));downloadParticipantWorkbook(bytes,'参加者名簿入力テンプレート.xlsx');}
  catch(e){console.error(e);toast('テンプレートをダウンロードできませんでした。ページを再読み込みしてください。');}
}

// Preserve all original workbook parts, headers, column widths, freeze pane and list validation.
// The new sheet uses inline strings, so Excel-like names such as "=1+1" remain literal text.
const PARTICIPANT_FILLED_PARTS={"xl/workbook.xml":"<?xml version=\"1.0\" encoding=\"utf-8\"?><x:workbook xmlns:x=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><x:sheets><x:sheet name=\"参加者名簿\" sheetId=\"1\" r:id=\"Ra4444419a9c94eb4\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" /></x:sheets></x:workbook>","xl/styles.xml":"<?xml version=\"1.0\" encoding=\"utf-8\"?><x:styleSheet xmlns:x=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><x:fonts count=\"2\"><x:font><x:sz val=\"11\" /><x:name val=\"Carlito\" /></x:font><x:font><x:b /><x:sz val=\"11\" /><x:color rgb=\"FFFFFFFF\" /><x:name val=\"Carlito\" /></x:font></x:fonts><x:fills count=\"3\"><x:fill><x:patternFill patternType=\"none\" /></x:fill><x:fill><x:patternFill patternType=\"gray125\" /></x:fill><x:fill><x:patternFill patternType=\"solid\"><x:fgColor rgb=\"FF1F6FA9\" /></x:patternFill></x:fill></x:fills><x:borders count=\"2\"><x:border /><x:border /></x:borders><x:cellStyleXfs count=\"1\"><x:xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" /></x:cellStyleXfs><x:cellXfs count=\"6\"><x:xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" /><x:xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"1\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" /><x:xf numFmtId=\"0\" fontId=\"0\" fillId=\"2\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" /><x:xf numFmtId=\"0\" fontId=\"1\" fillId=\"2\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" /><x:xf numFmtId=\"0\" fontId=\"1\" fillId=\"2\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\"><x:alignment horizontal=\"center\" /></x:xf><x:xf numFmtId=\"0\" fontId=\"1\" fillId=\"2\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\"><x:alignment horizontal=\"center\" vertical=\"center\" /></x:xf></x:cellXfs><x:cellStyles count=\"1\"><x:cellStyle name=\"Normal\" xfId=\"0\" /></x:cellStyles></x:styleSheet>","xl/theme/theme1.xml":"<?xml version=\"1.0\" encoding=\"utf-8\"?><a:theme name=\"ChatGPT\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\"><a:themeElements><a:clrScheme name=\"ChatGPT\"><a:dk1><a:sysClr val=\"windowText\" lastClr=\"000000\" /></a:dk1><a:lt1><a:sysClr val=\"window\" lastClr=\"FFFFFF\" /></a:lt1><a:dk2><a:srgbClr val=\"0E2841\" /></a:dk2><a:lt2><a:srgbClr val=\"E8E8E8\" /></a:lt2><a:accent1><a:srgbClr val=\"156082\" /></a:accent1><a:accent2><a:srgbClr val=\"E97132\" /></a:accent2><a:accent3><a:srgbClr val=\"196B24\" /></a:accent3><a:accent4><a:srgbClr val=\"0F9ED5\" /></a:accent4><a:accent5><a:srgbClr val=\"A02B93\" /></a:accent5><a:accent6><a:srgbClr val=\"4EA72E\" /></a:accent6><a:hlink><a:srgbClr val=\"467886\" /></a:hlink><a:folHlink><a:srgbClr val=\"96607D\" /></a:folHlink></a:clrScheme><a:fontScheme name=\"Office\"><a:majorFont><a:latin typeface=\"Calibri Light\" /><a:ea typeface=\"Calibri Light\" /><a:cs typeface=\"Calibri Light\" /></a:majorFont><a:minorFont><a:latin typeface=\"Calibri\" /><a:ea typeface=\"Calibri\" /><a:cs typeface=\"Calibri\" /></a:minorFont></a:fontScheme><a:fmtScheme name=\"ChatGPT\"><a:fillStyleLst><a:solidFill><a:schemeClr val=\"phClr\" /></a:solidFill><a:gradFill><a:gsLst><a:gs pos=\"0\"><a:schemeClr val=\"phClr\"><a:tint val=\"67000\" /><a:lumMod val=\"110000\" /><a:satMod val=\"105000\" /></a:schemeClr></a:gs><a:gs pos=\"50000\"><a:schemeClr val=\"phClr\"><a:tint val=\"73000\" /><a:lumMod val=\"105000\" /><a:satMod val=\"103000\" /></a:schemeClr></a:gs><a:gs pos=\"100000\"><a:schemeClr val=\"phClr\"><a:tint val=\"81000\" /><a:lumMod val=\"105000\" /><a:satMod val=\"109000\" /></a:schemeClr></a:gs></a:gsLst><a:lin ang=\"5400000\" scaled=\"0\" /></a:gradFill><a:gradFill><a:gsLst><a:gs pos=\"0\"><a:schemeClr val=\"phClr\"><a:tint val=\"94000\" /><a:lumMod val=\"102000\" /><a:satMod val=\"103000\" /></a:schemeClr></a:gs><a:gs pos=\"50000\"><a:schemeClr val=\"phClr\"><a:shade val=\"100000\" /><a:lumMod val=\"100000\" /><a:satMod val=\"110000\" /></a:schemeClr></a:gs><a:gs pos=\"100000\"><a:schemeClr val=\"phClr\"><a:shade val=\"78000\" /><a:lumMod val=\"99000\" /><a:satMod val=\"120000\" /></a:schemeClr></a:gs></a:gsLst><a:lin ang=\"5400000\" scaled=\"0\" /></a:gradFill></a:fillStyleLst><a:lnStyleLst><a:ln w=\"12700\"><a:solidFill><a:schemeClr val=\"phClr\" /></a:solidFill><a:prstDash val=\"solid\" /></a:ln><a:ln w=\"19050\"><a:solidFill><a:schemeClr val=\"phClr\" /></a:solidFill><a:prstDash val=\"solid\" /></a:ln><a:ln w=\"25400\"><a:solidFill><a:schemeClr val=\"phClr\" /></a:solidFill><a:prstDash val=\"solid\" /></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst /></a:effectStyle><a:effectStyle><a:effectLst /></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad=\"57150\" dist=\"19050\" dir=\"5400000\"><a:srgbClr val=\"000000\"><a:alpha val=\"63000\" /></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val=\"phClr\" /></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"><a:tint val=\"95000\" /><a:satMod val=\"170000\" /></a:schemeClr></a:solidFill><a:gradFill><a:gsLst><a:gs pos=\"0\"><a:schemeClr val=\"phClr\"><a:tint val=\"93000\" /><a:shade val=\"98000\" /><a:lumMod val=\"102000\" /><a:satMod val=\"150000\" /></a:schemeClr></a:gs><a:gs pos=\"50000\"><a:schemeClr val=\"phClr\"><a:tint val=\"98000\" /><a:shade val=\"90000\" /><a:lumMod val=\"103000\" /><a:satMod val=\"130000\" /></a:schemeClr></a:gs><a:gs pos=\"100000\"><a:schemeClr val=\"phClr\"><a:shade val=\"63000\" /><a:satMod val=\"120000\" /></a:schemeClr></a:gs></a:gsLst><a:lin ang=\"5400000\" scaled=\"0\" /></a:gradFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>","xl/sharedStrings.xml":"<?xml version=\"1.0\" encoding=\"utf-8\"?><x:sst xmlns:x=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" />","_rels/.rels":"﻿<?xml version=\"1.0\" encoding=\"utf-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"/xl/workbook.xml\" Id=\"Rd0b025f5a2f1413b\" /></Relationships>","xl/_rels/workbook.xml.rels":"﻿<?xml version=\"1.0\" encoding=\"utf-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"/xl/styles.xml\" Id=\"R082ce3181c874a7f\" /><Relationship Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme\" Target=\"/xl/theme/theme1.xml\" Id=\"R8a27e3f879f64194\" /><Relationship Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings\" Target=\"/xl/sharedStrings.xml\" Id=\"Rb1a16ce6808a4928\" /><Relationship Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"/xl/worksheets/sheet1.xml\" Id=\"Ra4444419a9c94eb4\" /></Relationships>","[Content_Types].xml":"﻿<?xml version=\"1.0\" encoding=\"utf-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\" /><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\" /><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\" /><Override PartName=\"/xl/theme/theme1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.theme+xml\" /><Override PartName=\"/xl/sharedStrings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml\" /><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\" /></Types>"};
const PARTICIPANT_FILLED_SHEET_PREFIX="<?xml version=\"1.0\" encoding=\"utf-8\"?><x:worksheet xmlns:x=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><x:sheetViews><x:sheetView workbookViewId=\"0\"><x:pane ySplit=\"1\" topLeftCell=\"A2\" activePane=\"bottomLeft\" state=\"frozen\" /></x:sheetView></x:sheetViews><x:sheetFormatPr defaultRowHeight=\"15\" /><x:cols><x:col min=\"1\" max=\"1\" width=\"24\" hidden=\"0\" customWidth=\"1\" /><x:col min=\"2\" max=\"2\" width=\"16\" hidden=\"0\" customWidth=\"1\" /><x:col min=\"3\" max=\"3\" width=\"22\" hidden=\"0\" customWidth=\"1\" /></x:cols><x:sheetData><x:row r=\"1\"><x:c r=\"A1\" s=\"5\" t=\"str\"><x:v>氏名</x:v></x:c><x:c r=\"B1\" s=\"5\" t=\"str\"><x:v>性別</x:v></x:c><x:c r=\"C1\" s=\"5\" t=\"str\"><x:v>年齢区分</x:v></x:c></x:row>";
const PARTICIPANT_FILLED_SHEET_SUFFIX="</x:sheetData><x:dataValidations count=\"2\"><x:dataValidation type=\"list\" allowBlank=\"1\" sqref=\"B2:B201\"><x:formula1>\"男,女\"</x:formula1></x:dataValidation><x:dataValidation type=\"list\" allowBlank=\"1\" sqref=\"C2:C201\"><x:formula1>\"未就学,小学低学年（1・2年）,小学中学年（3・4年）,小学高学年（5・6年）,中学生,高校生,一般（～29歳）,一般（30歳～）\"</x:formula1></x:dataValidation></x:dataValidations><x:pageMargins left=\"0.7\" right=\"0.7\" top=\"0.75\" bottom=\"0.75\" header=\"0.3\" footer=\"0.3\" /></x:worksheet>";
function participantTemplateXmlText(value){
  return String(value??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
// Small standards-based, uncompressed ZIP writer to avoid relying on the CDN or losing Excel dropdowns.
function participantTemplateZip(parts){
  const encoder=new TextEncoder(),locals=[],central=[];let offset=0,centralSize=0;
  const table=new Uint32Array(256);
  for(let i=0;i<256;i++){let c=i;for(let j=0;j<8;j++)c=(c&1)?(0xEDB88320^(c>>>1)):(c>>>1);table[i]=c>>>0;}
  for(const [name,xml] of Object.entries(parts)){
    const n=encoder.encode(name),data=encoder.encode(xml);
    let crc=0xFFFFFFFF;for(const b of data)crc=(crc>>>8)^table[(crc^b)&255];crc=(crc^0xFFFFFFFF)>>>0;
    const local=new Uint8Array(30+n.length),lv=new DataView(local.buffer);
    lv.setUint32(0,0x04034B50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x0800,true);lv.setUint16(12,0x0021,true);
    lv.setUint32(14,crc,true);lv.setUint32(18,data.length,true);lv.setUint32(22,data.length,true);lv.setUint16(26,n.length,true);local.set(n,30);
    const entry=new Uint8Array(46+n.length),ev=new DataView(entry.buffer);
    ev.setUint32(0,0x02014B50,true);ev.setUint16(4,20,true);ev.setUint16(6,20,true);ev.setUint16(8,0x0800,true);ev.setUint16(14,0x0021,true);
    ev.setUint32(16,crc,true);ev.setUint32(20,data.length,true);ev.setUint32(24,data.length,true);ev.setUint16(28,n.length,true);ev.setUint32(42,offset,true);entry.set(n,46);
    locals.push(local,data);central.push(entry);offset+=local.length+data.length;centralSize+=entry.length;
  }
  const end=new Uint8Array(22),v=new DataView(end.buffer);
  v.setUint32(0,0x06054B50,true);v.setUint16(8,central.length,true);v.setUint16(10,central.length,true);v.setUint32(12,centralSize,true);v.setUint32(16,offset,true);
  const bytes=new Uint8Array(offset+centralSize+22);let pos=0;for(const block of [...locals,...central,end]){bytes.set(block,pos);pos+=block.length;}return bytes;
}
function buildFilledParticipantTemplate(rows){
  if(rows.length>1048575)throw new Error('Excelの最大行数を超えています');
  const rowCount=Math.min(1048575,Math.max(200,rows.length+20)),lastRow=rowCount+1;
  const output=[];
  for(let i=0;i<rowCount;i++){
    const p=rows[i],r=i+2,values=p?[p.name||'',normalizeSex(p.sex),p.ageGroup||'']:['','',''];
    const cells=values.map((value,j)=>{const ref=String.fromCharCode(65+j)+r;return value?`<x:c r="${ref}" t="inlineStr"><x:is><x:t xml:space="preserve">${participantTemplateXmlText(value)}</x:t></x:is></x:c>`:`<x:c r="${ref}" t="str" />`;}).join('');
    output.push(`<x:row r="${r}" ht="20" customHeight="1">${cells}</x:row>`);
  }
  const suffix=PARTICIPANT_FILLED_SHEET_SUFFIX.replace(/([BC]2:[BC])201/g,(_,range)=>range+lastRow);
  return participantTemplateZip({...PARTICIPANT_FILLED_PARTS,'xl/worksheets/sheet1.xml':PARTICIPANT_FILLED_SHEET_PREFIX+output.join('')+suffix});
}
function downloadFilledParticipantExcelTemplate(){
  try{const rows=participantRosterList();downloadParticipantWorkbook(buildFilledParticipantTemplate(rows),'参加者名簿入力テンプレート（登録済み情報入り）.xlsx');}
  catch(e){console.error(e);toast(e?.message||'情報入りテンプレートをダウンロードできませんでした');}
}

function participantHeaderIndex(headers,candidates){for(const c of candidates){const i=headers.indexOf(c);if(i>=0)return i;}return -1;}
function participantRowsFromGrid(lines){
  if(!lines||lines.length<2)throw new Error('参加者データがありません');
  const headers=lines[0].map(x=>String(x??'').trim());
  const nameIdx=participantHeaderIndex(headers,['氏名','参加者氏名','participant_name']);
  const sexIdx=participantHeaderIndex(headers,['性別','sex']);
  const groupIdx=participantHeaderIndex(headers,['年齢区分','表彰区分','age_group']);
  if(nameIdx<0)throw new Error('「氏名」列が必要です');
  return lines.slice(1).filter(r=>Array.isArray(r)&&r.some(v=>String(v??'').trim())).map(r=>({
    name:String(r[nameIdx]??'').trim(),
    sex:sexIdx>=0?String(r[sexIdx]??'').trim():'',
    ageGroup:groupIdx>=0?String(r[groupIdx]??'').trim():''
  })).filter(r=>r.name);
}
async function importParticipantFile(file){
  if(!file)return;let rows=[];
  try{
    const ext=String(file.name||'').toLowerCase();
    if(!ext.endsWith('.xlsx'))throw new Error('Excel（.xlsx）形式のファイルを選択してください');
    if(!window.XLSX)throw new Error('Excel読込ライブラリを読み込めませんでした。通信を確認し、ページを再読み込みしてください。');
    const buf=await file.arrayBuffer(),wb=window.XLSX.read(buf,{type:'array'}),ws=wb.Sheets[wb.SheetNames[0]];
    if(!ws)throw new Error('Excelに入力シートがありません');
    rows=participantRowsFromGrid(window.XLSX.utils.sheet_to_json(ws,{header:1,defval:''}));
    if(!rows.length)throw new Error('氏名が入力された参加者がいません');
  }catch(e){toast(e?.message||'参加者ファイルを読み込めませんでした');return;}
  const validSex=new Set(['','男','女']),next={...(state.participants||{})};let added=0,adjusted=0;
  rows.forEach(r=>{const id=makeId('p'),sex=validSex.has(r.sex)?r.sex:'',ageGroup=AGE_GROUPS.includes(normalizeAgeGroup(r.ageGroup,null))?normalizeAgeGroup(r.ageGroup,null):'';if(sex!==r.sex||ageGroup!==r.ageGroup)adjusted++;next[id]={id,name:r.name,sex,ageGroup,teamNo:'',absent:false,createdAt:syncedNow(),updatedAt:syncedNow()};added++;});
  queueWrite('participants',next);toast(`${added}人を参加者名簿に追加しました${adjusted?`（選択肢外の値 ${adjusted}件は未設定にしました）`:''}`);
}
function exportParticipantRosterExcel(){
  try{
    if(!window.XLSX)throw new Error('Excel保存ライブラリを読み込めませんでした。通信を確認し、ページを再読み込みしてください。');
    const x=window.XLSX,out=[['氏名','性別','年齢区分','参加者ID','チーム番号','欠席']];
    participantRosterList().forEach(p=>out.push([p.name||'',normalizeSex(p.sex),p.ageGroup||'',p.id,p.teamNo||'',p.absent?'はい':'いいえ']));
    const wb=x.utils.book_new(),ws=x.utils.aoa_to_sheet(out);
    ws['!cols']=[{wch:24},{wch:14},{wch:20},{wch:28},{wch:12},{wch:10}];
    x.utils.book_append_sheet(wb,ws,'参加者名簿');
    downloadParticipantWorkbook(x.write(wb,{bookType:'xlsx',type:'array'}),'参加者名簿.xlsx');
  }catch(e){console.error(e);toast(e?.message||'参加者名簿を保存できませんでした');}
}
async function clearParticipantRosterOnly(){
  const rows=participantRosterList();if(!rows.length){toast('参加者名簿はすでに空です');return;}
  if(hasAnyRaceMeasurement()){toast('計測記録があるため、参加者名簿だけの削除はできません。ダミーは「データ管理」→「既存のダミーデータだけを削除」を使用してください');return;}
  if(supabaseMode&&!supabaseConnected){toast('SupabaseがONLINEのときに削除してください');return;}
  if(supabaseMode&&pendingQueue.length){toast('未送信データの同期完了後に削除してください');return;}
  const assigned=rows.filter(p=>p.teamNo&&!p.absent).length;
  const msg=`参加者名簿 ${rows.length}人をすべて削除しますか？${assigned?`\nうち${assigned}人はチームに振り分け済みです。所属・走順の割当も解除されます。`:''}\n\n大会設定・チーム枠・アクセスコード・申込・ファンランは残ります。`;
  if(!confirm(msg))return;
  if(prompt('誤操作防止のため「名簿削除」と入力してください。')!=='名簿削除'){toast('削除を中止しました');return;}
  const nextTeams=structuredClone(state.teams||{}),now=syncedNow();
  Object.values(nextTeams).forEach(t=>{
    if(!t||!(Array.isArray(t.members)||t.source==='lottery'))return;
    t.members=[];t.runners=[];t.setupStatus='formed';t.setupSubmittedAt=null;t.setupApprovedAt=null;t.setupReturnReason='';t.setupUpdatedAt=now;
  });
  try{
    if(supabaseMode){
      if(!supabaseReady||!sb)throw new Error('Supabaseに接続できていません');
      let r=await sb.from('ekiden_kv').delete().eq('path','participants');if(r.error)throw r.error;
      r=await sb.from('ekiden_kv').delete().like('path','participants/%');if(r.error)throw r.error;
      r=await sb.from('ekiden_kv').upsert({path:'participants',value:{},updated_at:new Date().toISOString()},{onConflict:'path'});if(r.error)throw r.error;
      r=await sb.from('ekiden_kv').delete().like('path','teams/%');if(r.error)throw r.error;
      r=await sb.from('ekiden_kv').upsert({path:'teams',value:sanitizeRemoteValue('teams',nextTeams),updated_at:new Date().toISOString()},{onConflict:'path'});if(r.error)throw r.error;
    }
    state.participants={};state.teams=nextTeams;saveLocalSnapshot();renderCurrent();
    toast(`参加者名簿 ${rows.length}人を削除しました`);
  }catch(err){console.error(err);toast(`参加者名簿の削除に失敗しました：${err?.message||err}`);if(supabaseMode)await refreshRemoteState();}
}
document.getElementById('clearParticipantRosterBtn')?.addEventListener('click',clearParticipantRosterOnly);
document.getElementById('clearParticipantRosterBtnMirror')?.addEventListener('click',clearParticipantRosterOnly);
function provisionalTeamName(no){let n=Number(no),letters='';if(!Number.isInteger(n)||n<1)return `チーム${no}`;while(n>0){n--;letters=String.fromCharCode(65+n%26)+letters;n=Math.floor(n/26);}return `${letters}チーム`;}
let creatingTeamShells=false;
async function createTeamShells(){
  if(creatingTeamShells)return;
  if(['running','finished'].includes(state.meta.raceStatus)){toast('競技開始後はチーム枠を変更できません');return;}
  if(teamManagementDirty){toast('先に登録チームの変更を保存してください');return;}
  const count=Number(document.getElementById('teamShellCount')?.value);if(!Number.isInteger(count)||count<1||count>30){toast('チーム数は1～30の整数で入力してください');return;}
  const existing=teamList();const outside=existing.filter(t=>!/^\d+$/.test(String(t.teamNo))||Number(t.teamNo)>count||Number(t.teamNo)<1||String(Number(t.teamNo))!==String(t.teamNo));
  if(outside.length){toast('指定チーム数を超える既存チームがあります。申込・参加者の登録チーム管理で確認・削除し、変更を保存してから再実行してください');return;}
  if(!confirm(`${count}チームの枠を準備します。既存の正式名・走順・アクセスコードは変更しません。よろしいですか？`))return;
  creatingTeamShells=true;const btn=document.getElementById('createTeamShellsBtn');btn.disabled=true;
  try{
    const next=structuredClone(state.teams||{});let created=0,renamed=0;
    for(let n=1;n<=count;n++){
      const no=String(n),key=teamKey(no),old=next[key];
      if(old){if(old.source==='lottery'){old.provisionalName=old.provisionalName||provisionalTeamName(no);if(!String(old.teamName||'').trim()){old.teamName=old.provisionalName;renamed++;}}continue;}
      const code=randomNumericCode(),label=provisionalTeamName(no);const team={teamNo:no,teamName:label,provisionalName:label,members:[],runners:[],setupStatus:'formed',source:'lottery',createdAt:syncedNow(),setupUpdatedAt:syncedNow()};
      if(!supabaseMode)team.accessCode=code;else if(!(await setTeamSecret(no,code)))throw new Error(`チーム${no}のコードを保存できませんでした`);
      next[key]=team;created++;
    }
    const all=participantRosterList();Object.values(next).forEach(t=>{if(Array.isArray(t.members)){t.members=all.filter(p=>!p.absent&&String(p.teamNo||'')===String(t.teamNo)).map(p=>({id:p.id,name:p.name,sex:normalizeSex(p.sex),ageGroup:p.ageGroup||''}));if(t.members.length&&t.setupStatus==='formed')t.setupStatus='assigned';}});
    queueWrite('teams',next);toast(`${count}チームの枠を準備しました（新規${created}、仮名更新${renamed}）`);
  }catch(e){console.error(e);toast(e.message||'チーム枠の作成に失敗しました');}finally{creatingTeamShells=false;btn.disabled=false;}
}
function renderTeamFormationAdmin(){
  const el=document.getElementById('teamFormationList'),badge=document.getElementById('teamFormationBadge');if(!el)return;const teams=teamList();const assigned=participantRosterList().filter(p=>p.teamNo&&!p.absent).length,total=participantRosterList().filter(p=>!p.absent).length;if(badge)badge.textContent=`${teams.length}チーム・${assigned}/${total}人 振分済`;
  if(!teams.length){el.innerHTML='<div class="empty-state">まずチーム数を入力して「仮チーム・アクセスコードを作成」を押してください。</div>';return;}
  el.innerHTML=teams.map(t=>{const members=teamMembers(t);return `<section class="formation-team-card" style="--team-color:${teamColor(t.teamNo)}"><div class="formation-team-head"><div>${teamColorMark(t.teamNo,'large')}<strong>${esc(t.source==='lottery'?(t.provisionalName||provisionalTeamName(t.teamNo)):'チーム')}（番号 ${esc(t.teamNo)}）</strong><span>${esc(t.teamName||'名称未設定')}${t.source==='lottery'&&!['submitted','approved'].includes(teamSetupStatusKey(t))?'（仮・登録前）':''}</span></div><div><span class="status-chip ${teamSetupStatusKey(t)==='approved'?'approved':'pending'}">${esc(teamSetupStatusLabel(t))}</span><small>コード ${esc(privateTeamCodes[String(t.teamNo)]||t.accessCode||'未取得')}</small><button class="tiny-btn purple" type="button" data-dayprep-app-notice="${esc(t.teamNo)}">仮チーム用紙（QR）</button></div></div>${teamColorControl(t.teamNo)}<div class="formation-members">${members.length?members.map(m=>`<span>${esc(m.name)}</span>`).join(''):'<em>まだメンバーが割り当てられていません</em>'}</div></section>`;}).join('');
  bindTeamColorControls(el);
  el.querySelectorAll('[data-dayprep-app-notice]').forEach(b=>b.addEventListener('click',()=>printDayprepAppNotices([b.dataset.dayprepAppNotice])));
}
function renderTeamSetupStatusAdmin(){
  const el=document.getElementById('teamSetupStatusList');if(!el)return;const teams=teamList();document.getElementById('printAllFormalTeamsBtn').disabled=!teams.some(canPrintFormalTeam);document.getElementById('printAllTeamRunOrderBtn').disabled=!teams.length;if(!teams.length){el.innerHTML='<div class="empty-state">チーム枠がありません。</div>';return;}
  el.innerHTML=`<table class="data-table"><thead><tr><th>チーム</th><th>メンバー</th><th>チーム名</th><th>走順</th><th>状態</th><th>操作</th></tr></thead><tbody>${teams.map(t=>{const st=teamSetupStatusKey(t),runners=(t.runners||[]).filter(r=>Number(r.leg)<=getLegCount()),members=teamMembers(t);return `<tr><td>${teamColorMark(t.teamNo)}<b>${esc(t.teamNo)}</b></td><td>${members.length}人</td><td>${esc(t.teamName||'未設定')}</td><td>${runners.length}/${getLegCount()}区間</td><td><span class="status-chip ${st==='approved'?'approved':st==='returned'?'returned':'pending'}">${esc(teamSetupStatusLabel(t))}</span></td><td>${st==='submitted'?`<button class="tiny-btn green" data-approve-setup="${esc(t.teamNo)}">配布・確認完了（承認）</button> <button class="tiny-btn" data-return-setup="${esc(t.teamNo)}">差戻し</button>`:''}<button class="tiny-btn blue" data-view-setup="${esc(t.teamNo)}">内容確認</button> <button class="tiny-btn purple" data-print-run-order="${esc(t.teamNo)}">出走順PDF</button> ${canPrintFormalTeam(t)?`<button class="tiny-btn purple" data-print-formal-team="${esc(t.teamNo)}">正式チーム用紙</button>`:''}</td></tr>`;}).join('')}</tbody></table>`;
  el.querySelectorAll('[data-approve-setup]').forEach(b=>b.addEventListener('click',()=>approveTeamSetup(b.dataset.approveSetup)));
  el.querySelectorAll('[data-return-setup]').forEach(b=>b.addEventListener('click',()=>returnTeamSetup(b.dataset.returnSetup)));
  el.querySelectorAll('[data-view-setup]').forEach(b=>b.addEventListener('click',()=>previewTeamSetup(b.dataset.viewSetup)));
  el.querySelectorAll('[data-print-formal-team]').forEach(b=>b.addEventListener('click',()=>printFormalTeamSheets([b.dataset.printFormalTeam])));
  el.querySelectorAll('[data-print-run-order]').forEach(b=>b.addEventListener('click',()=>printTeamRunOrderSheets([b.dataset.printRunOrder])));
}

// Printable run-order handout: no team access codes or personal contact details.
function teamRunOrderSheetHtml(t){
  const count=getLegCount(),cfg=state.settings||{},stateKey=teamSetupStatusKey(t);
  const byLeg=new Map();
  for(const r of (t.runners||[])){const leg=Number(r?.leg);if(Number.isInteger(leg)&&leg>=1&&leg<=count&&!byLeg.has(leg))byLeg.set(leg,r);}
  const filled=Array.from(byLeg.values()).filter(r=>String(r?.name||'').trim()).length;
  const members=teamMembers(t),memberLegs=m=>Array.from(byLeg.entries()).filter(([,r])=>String(r?.name||'').trim()&&(r.participantId?String(r.participantId)===String(m.id):r.name===m.name)).map(([leg])=>leg).sort((a,b)=>a-b);
  const table=(start,end)=>`<table class="run-order-table"><thead><tr><th>区間</th><th>走者氏名</th><th>距離</th></tr></thead><tbody>${Array.from({length:end-start+1},(_,i)=>{const n=start+i,r=byLeg.get(n)||{},name=String(r.name||'').trim();return `<tr${name?'':' class="unassigned"'}><td>第${n}区間</td><td>${esc(name||'未登録')}</td><td>${esc(legDistanceLabel(n)||'—')}</td></tr>`;}).join('')}</tbody></table>`;
  const split=count>16?Math.ceil(count/2):count;
  const memberRows=members.map(m=>{const legs=memberLegs(m);return `<div class="run-member"><div><strong>${esc(m.name||'氏名未設定')}</strong><small>${legs.length?'区間：'+esc(legs.join('・')):'割当なし'}</small></div><b>${legs.length}回</b></div>`;}).join('')||'<div class="run-empty">メンバー未登録</div>';
  const approved=stateKey==='approved'&&filled===count;
  const status=approved?'本部承認済':stateKey==='submitted'&&filled===count?'提出済・本部確認前':teamSetupStatusLabel(t)+(filled<count?'・走順未確定':'・未承認');
  const provisional=t.provisionalName||(t.source==='lottery'?provisionalTeamName(t.teamNo):'');
  return `<section class="run-sheet"><div class="run-sheet-content">
    <header class="run-sheet-head"><div><p class="run-event">${esc(cfg.eventName||'駅伝大会')}　／　${esc(formatEventDateForGuide(cfg.eventDate))}</p><h1>チーム出走順一覧${PRACTICE_MODE?'（練習用）':''}</h1></div><span class="run-status${approved?' approved':''}">${esc(status)}</span></header>
    <div class="run-team"><div class="run-number" style="border-left-color:${teamColor(t.teamNo)}"><small>チーム番号${provisional?'・仮チーム名':''}</small><strong>${esc(t.teamNo)}番${provisional?' '+esc(provisional):''}</strong></div><div class="run-name"><small>登録チーム名</small><strong>${esc(t.teamName||'未設定')}</strong></div></div>
    <div class="run-section-head"><h2>出走順</h2><span>登録 ${filled} / ${count} 区間</span></div>
    <div class="run-order${split<count?' two':''}">${table(1,split)}${split<count?table(split+1,count):''}</div>
    <div class="run-section-head"><h2>選手別の担当区間・出走回数</h2><span>${members.length}人</span></div>
    <div class="run-members">${memberRows}</div>
    <footer class="run-footer">${approved?'本部承認済みの登録内容です。':'現在の登録内容です。変更・確認は本部へお申し出ください。'}　発行：${esc(new Date().toLocaleString('ja-JP'))}</footer>
  </div></section>`;
}
function teamRunOrderDocument(teams){
  const pages=teams.map(teamRunOrderSheetHtml).join('');
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>チーム出走順一覧</title><style>
@page{size:A4 portrait;margin:10mm}
*{box-sizing:border-box}html{font-family:"Yu Gothic",Meiryo,"Noto Sans CJK JP",sans-serif;color:#18364d;background:#e7eef3}body{margin:0}.run-sheet{position:relative;width:190mm;height:276mm;margin:12px auto;background:white;overflow:hidden;break-after:page;page-break-after:always}.run-sheet:last-of-type{break-after:auto;page-break-after:auto}.run-sheet-content{position:absolute;top:0;left:0;width:100%;padding:1mm 0;transform-origin:top center}
.run-toolbar{width:190mm;max-width:100%;margin:12px auto;padding:10px;background:white;border-radius:10px;font-size:13px}.run-toolbar button{border:0;border-radius:8px;background:#176cab;color:#fff;padding:10px 16px;font-weight:bold}
.run-sheet-head{display:flex;align-items:center;justify-content:space-between;gap:3mm;border-bottom:2px solid #236a9a;padding-bottom:2mm}.run-sheet-head>div{min-width:0}.run-event{font-size:10pt;font-weight:bold;margin:0;overflow-wrap:anywhere}.run-sheet-head h1{font-size:22pt;line-height:1.25;margin:1mm 0 0;overflow-wrap:anywhere}.run-status{max-width:32%;border:1px solid #a96719;color:#82521b;padding:1.5mm 2mm;font-size:9pt;font-weight:bold;border-radius:1.5mm;overflow-wrap:anywhere}.run-status.approved{color:#126b40;border-color:#58a27a;background:#edf8f1}
.run-team{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:3mm;margin:3mm 0}.run-team>div{border:1px solid #b6cbd8;padding:2.5mm;min-width:0;overflow-wrap:anywhere}.run-team .run-number{border-left:5mm solid #84b8d4}.run-team small{display:block;font-size:9pt;color:#526d80}.run-team strong{display:block;font-size:16pt;line-height:1.3;margin-top:1mm}.run-name strong{font-size:19pt}
.run-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:2mm;margin:3mm 0 1.5mm}.run-section-head h2{font-size:13pt;margin:0}.run-section-head span{font-size:9pt;color:#516b80;font-weight:bold;white-space:nowrap}
.run-order{display:grid;grid-template-columns:minmax(0,1fr);gap:3mm}.run-order.two{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}.run-order-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11pt}.run-order-table th,.run-order-table td{border:1px solid #bdced9;padding:1.15mm 2mm;line-height:1.3;overflow-wrap:anywhere;vertical-align:middle}.run-order-table th{background:#e8f1f7;text-align:left;font-size:9pt}.run-order-table th:first-child{width:23%}.run-order-table th:last-child{width:21%}.run-order-table td:first-child{font-weight:bold;color:#285777;white-space:nowrap}.run-order-table td:nth-child(2){font-weight:bold}.run-order-table td:last-child{text-align:right;font-size:9pt}.run-order.two .run-order-table{font-size:10pt}.run-order.two .run-order-table th,.run-order.two .run-order-table td{padding:1mm}.run-order.two .run-order-table th:first-child{width:26%}.run-order-table .unassigned td:nth-child(2){color:#986015;background:#fff7e9;font-weight:normal}
.run-members{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1mm 3mm}.run-member{display:flex;justify-content:space-between;align-items:flex-start;gap:1mm;border-bottom:1px solid #cbd9e2;min-width:0;padding:1.3mm 0;font-size:10pt;overflow-wrap:anywhere}.run-member>div{min-width:0}.run-member small{display:block;color:#597284;font-size:8pt;margin-top:.5mm;line-height:1.2}.run-member b{white-space:nowrap;color:#174d7a}.run-empty{font-size:10pt;color:#597284}.run-footer{font-size:8pt;color:#5c7485;border-top:1px solid #d3e0e8;padding-top:1.5mm;margin-top:3mm;overflow-wrap:anywhere}
@media print{html,body{background:white;margin:0!important;padding:0!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}.run-toolbar{display:none!important}.run-sheet{margin:0;width:190mm;height:276mm;break-inside:avoid;page-break-inside:avoid}}
</style></head><body><div class="run-toolbar"><button type="button" id="runPrint">印刷・PDF保存</button>　A4・縦／1チーム1ページ</div>${pages}<script>
function fitRunSheets(){document.querySelectorAll('.run-sheet').forEach(sheet=>{const inner=sheet.querySelector('.run-sheet-content');inner.style.transform='none';const scale=Math.min(1,(sheet.clientHeight-2)/Math.max(1,inner.scrollHeight),sheet.clientWidth/Math.max(1,inner.scrollWidth));inner.style.transform='scale('+scale+')';});}
function printRunSheets(){fitRunSheets();window.print();}
document.getElementById('runPrint').addEventListener('click',printRunSheets);
window.addEventListener('beforeprint',fitRunSheets);
window.addEventListener('load',()=>{fitRunSheets();setTimeout(printRunSheets,250);});
<\/script></body></html>`;
}
function printTeamRunOrderSheets(nos){
  if(currentSession?.role!=='admin'){toast('管理者のみ発行できます');return;}
  const teams=(nos||[]).map(getTeam).filter(Boolean);
  if(!teams.length){toast('出力できるチームがありません');return;}
  const w=window.open('','_blank');if(!w){toast('ポップアップを許可してください');return;}
  w.document.open();w.document.write(teamRunOrderDocument(teams));w.document.close();
}
document.getElementById('printAllTeamRunOrderBtn')?.addEventListener('click',()=>printTeamRunOrderSheets(teamList().map(t=>t.teamNo)));

function canPrintFormalTeam(t){return !!t&&['submitted','approved'].includes(teamSetupStatusKey(t));}
function formalTeamSheetHtml(t){
  const cfg=state.settings||{},runners=t.runners||[],members=teamMembers(t),count=getLegCount();
  const byLeg=new Map(runners.map(r=>[Number(r.leg),r]));
  const rows=(start,end)=>Array.from({length:end-start+1},(_,i)=>{const leg=start+i,r=byLeg.get(leg)||{};return `<tr><td>${leg}</td><td>${esc(legDistanceLabel(leg)||'—')}</td><td>${esc(r.name||'未登録')}</td><td>□</td></tr>`;}).join('');
  const runCount=m=>runners.filter(r=>Number(r.leg)>=1&&Number(r.leg)<=count&&(r.participantId?String(r.participantId)===String(m.id):r.name===m.name)).length;
  const roster=members.map(m=>`<div class="formal-member"><span>${esc(m.name)}</span><b>${runCount(m)}回</b></div>`).join('')||'<p>メンバー未登録</p>';
  const table=(start,end)=>`<table><thead><tr><th>区間</th><th>距離</th><th>走者氏名</th><th>確認</th></tr></thead><tbody>${rows(start,end)}</tbody></table>`;
  const split=Math.ceil(count/2),approved=teamSetupStatusKey(t)==='approved',issued=new Date().toLocaleString('ja-JP');
  return `<section class="formal-sheet"><header><div>${esc(cfg.eventName||'駅伝大会')} ／ ${esc(formatEventDateForGuide(cfg.eventDate))}</div><h1>正式チーム用紙</h1><span class="formal-status">${approved?'本部承認済・再発行':'提出済・配布確認用（未承認）'}</span></header><div class="formal-team"><div style="border-left:5mm solid ${teamColor(t.teamNo)}"><small>チーム番号・仮チーム名 / 色：${teamColor(t.teamNo)}</small><strong>${esc(t.teamNo)}番 ${esc(t.provisionalName||(t.source==='lottery'?provisionalTeamName(t.teamNo):''))}</strong></div><div><small>正式チーム名</small><strong>${esc(t.teamName||'未設定')}</strong></div></div><p class="formal-guide">全員で氏名・走順・出走回数を確認してください。修正が必要なときは本部へ申し出て、修正後の用紙を受け取ってください。</p><h2>走順（全${count}区間）</h2><div class="formal-order">${table(1,split)}${split<count?table(split+1,count):''}</div><h2>メンバー・出走回数（${members.length}人）</h2><div class="formal-members">${roster}</div><section class="formal-check"><b>チーム内確認</b><div>□ チーム名・メンバー　 □ 全区間の走順　 □ 出走回数</div><div>代表者確認：＿＿＿＿＿＿＿＿　 本部確認：＿＿＿＿＿＿＿＿</div><p>確認が済んだら本部へ伝えてください。本部承認後、出走準備に進みます。</p></section><footer>発行：${esc(issued)}　｜　チーム内で共有してください。修正後は旧用紙を破棄してください。</footer></section>`;
}
function printFormalTeamSheets(nos){
  if(currentSession?.role!=='admin'){toast('管理者のみ発行できます');return;}
  const teams=(nos||[]).map(getTeam).filter(canPrintFormalTeam);if(!teams.length){toast('提出済・承認済のチームがありません');return;}
  const w=window.open('','_blank');if(!w){toast('ポップアップを許可してください');return;}
  w.document.open();w.document.write(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>正式チーム用紙</title><style>@page{size:A4 portrait;margin:10mm}*{box-sizing:border-box}body{margin:0;color:#17324d;background:#fff;font-family:"Yu Gothic",Meiryo,"Noto Sans CJK JP",sans-serif;font-size:10pt}.formal-sheet{break-after:page}.formal-sheet:last-of-type{break-after:auto}header{border-bottom:2px solid #2473ad;padding:0 0 2mm;position:relative}header div{font-size:10pt;font-weight:bold}h1{font-size:22pt;margin:1mm 0}h2{font-size:12pt;margin:3mm 0 1.5mm}.formal-status{font-size:10pt;font-weight:bold;border:1px solid #718da4;padding:1mm 2mm;display:inline-block}.formal-team{display:grid;grid-template-columns:1fr 2fr;gap:3mm;margin:3mm 0}.formal-team>div{border:1px solid #b3cadb;padding:3mm;overflow-wrap:anywhere}.formal-team small{display:block;font-size:9pt}.formal-team strong{display:block;font-size:16pt}.formal-guide{font-size:10pt;margin:2mm 0}.formal-order{display:grid;grid-template-columns:1fr 1fr;gap:3mm;align-items:start}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9pt}th,td{border:1px solid #b8cbd9;padding:1mm;overflow-wrap:anywhere;line-height:1.3}th{background:#eaf3fa;text-align:left}th:nth-child(1){width:12%}th:nth-child(2){width:19%}th:nth-child(4){width:12%}td:last-child{text-align:center}tr{break-inside:avoid}.formal-members{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1mm 3mm}.formal-member{display:flex;justify-content:space-between;gap:1mm;border-bottom:1px solid #d6e1e9;padding:1mm;font-size:9pt;overflow-wrap:anywhere;break-inside:avoid}.formal-member span{min-width:0}.formal-member b{white-space:nowrap}.formal-check{margin-top:3mm;border:1px solid #a8b7c6;padding:2mm 3mm;line-height:1.6;break-inside:avoid}.formal-check p{margin:0;font-size:9pt}footer{font-size:8pt;margin-top:2mm;color:#526c80}.print-controls{margin:8px} @media print{.print-controls{display:none}} </style></head><body><div class="print-controls"><button onclick="window.print()">印刷・PDF保存</button></div>${teams.map(formalTeamSheetHtml).join('')}<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),350));<\/script></body></html>`);w.document.close();
}
document.getElementById('printAllFormalTeamsBtn')?.addEventListener('click',()=>printFormalTeamSheets(teamList().filter(canPrintFormalTeam).map(t=>t.teamNo)));
function previewTeamSetup(no){const t=getTeam(no);if(!t)return;const runners=(t.runners||[]).slice().sort((a,b)=>Number(a.leg)-Number(b.leg));const text=[`チーム${t.teamNo} ${t.teamName||'（名称未設定）'}`,`状態：${teamSetupStatusLabel(t)}`,`メンバー：${teamMembers(t).map(m=>m.name).join('、')||'未登録'}`,'',...Array.from({length:getLegCount()},(_,i)=>{const r=runners.find(x=>Number(x.leg)===i+1);return `第${i+1}区間：${r?.name||'未登録'}`;})].join('\n');alert(text);}
function approveTeamSetup(no){const t=getTeam(no);if(!t||teamSetupStatusKey(t)!=='submitted')return;const filled=(t.runners||[]).filter(r=>r.name&&Number(r.leg)<=getLegCount()).length;if(filled<getLegCount()){toast('全区間の走者が登録されていません');return;}if(!confirm(`チーム${no}「${t.teamName||'名称未設定'}」の最新の正式チーム用紙を配布し、チーム全員が氏名・走順・出走回数を確認しましたか？\n\n修正がなければOKを押してください。出走準備完了になります。`))return;const next={...(state.teams||{}),[teamKey(no)]:{...t,setupStatus:'approved',setupApprovedAt:syncedNow(),setupUpdatedAt:syncedNow()}};queueWrite('teams',next);toast('出走準備完了にしました');}
function returnTeamSetup(no){const t=getTeam(no);if(!t)return;const reason=prompt('差戻し理由（任意）','走順・チーム名を確認してください')??null;if(reason===null)return;const next={...(state.teams||{}),[teamKey(no)]:{...t,setupStatus:'returned',setupReturnReason:reason,setupUpdatedAt:syncedNow()}};queueWrite('teams',next);toast('チームへ差し戻しました');}
let teamSetupRenderKey='';
function currentTeamSetupMembers(){const t=getTeam(currentTeamNo);return teamMembers(t);}
function renderTeamSetup(){
  const t=getTeam(currentTeamNo),noEl=document.getElementById('teamSetupNo'),head=document.getElementById('teamSetupHeading');if(!t){if(head)head.textContent='チームが見つかりません';return;}const st=teamSetupStatusKey(t),members=currentTeamSetupMembers(),raceLocked=state.meta?.raceStatus!=='before',locked=raceLocked||['submitted','approved'].includes(st);
  const renderKey=JSON.stringify([t.teamNo,t.teamName,t.provisionalName,st,raceLocked,t.setupReturnReason,members,t.runners,getLegCount(),Array.from({length:getLegCount()},(_,i)=>getLegDistance(i+1))]);
  if(renderKey===teamSetupRenderKey)return;teamSetupRenderKey=renderKey;
  noEl.textContent=t.source==='lottery'?`${t.provisionalName||provisionalTeamName(t.teamNo)}（番号 ${t.teamNo}）`:`チーム ${t.teamNo}`;head.textContent=t.teamName||'チーム名・走順の登録';const status=document.getElementById('teamSetupStatus');status.textContent=teamSetupStatusLabel(t);status.className='status-chip '+(st==='approved'?'approved':st==='returned'?'returned':'pending');
  const msg=document.getElementById('teamSetupMessage');msg.textContent=raceLocked?'競技開始後の予定走順は変更できません。走者変更は本部へ連絡してください。':st==='approved'?'本部承認済みです。出走準備完了です。':st==='submitted'?'本部へ提出済みです。正式チーム用紙を受け取ったら全員で内容を確認し、本部へ確認完了を伝えてください。':st==='returned'?`本部から差し戻されました。${t.setupReturnReason||'内容を確認して再提出してください。'}`:members.length?'仮チーム名を確認し、チームで相談して正式チーム名と全区間の走順を登録してください。':'本部がメンバーを振り分けるまでお待ちください。';
  const name=document.getElementById('teamSetupName');name.value=t.teamName||'';name.disabled=locked||!members.length;
  document.getElementById('teamMemberCount').textContent=`${members.length}人`;document.getElementById('teamMemberChips').innerHTML=members.length?members.map(m=>`<span>${esc(m.name)}<small>${esc([normalizeSex(m.sex),m.ageGroup].filter(Boolean).join('・'))}</small></span>`).join(''):'<div class="empty-state">まだメンバーが割り当てられていません。</div>';
  const byLeg=new Map((t.runners||[]).map(r=>[Number(r.leg),r])),rows=document.getElementById('teamRunOrderRows');rows.innerHTML=Array.from({length:getLegCount()},(_,i)=>{const leg=i+1,r=byLeg.get(leg)||{},opts=members.map(m=>`<option value="${esc(m.id)}" ${String(r.participantId||'')===String(m.id)?'selected':''}>${esc(m.name)}${m.ageGroup?`（${esc(m.ageGroup)}）`:''}</option>`).join('');return `<div class="team-run-order-row"><div><strong>${esc(legLabel(leg))}</strong><small>${esc(legDistanceLabel(leg)||'距離未設定')}</small></div><select data-team-runner-leg="${leg}" ${locked||!members.length?'disabled':''}><option value="">走者を選択</option>${opts}</select></div>`;}).join('');rows.querySelectorAll('[data-team-runner-leg]').forEach(x=>x.addEventListener('change',renderTeamRunCounts));
  renderTeamRunCounts();document.getElementById('saveTeamSetupDraftBtn').disabled=locked||!members.length;document.getElementById('submitTeamSetupBtn').disabled=locked||!members.length;document.getElementById('withdrawTeamSetupBtn').classList.toggle('hidden',raceLocked||st!=='submitted');document.getElementById('openTeamTimerBtn').classList.toggle('hidden',st!=='approved');
}
function teamSetupDraft(){const t=getTeam(currentTeamNo),members=teamMembers(t),map=new Map(members.map(m=>[String(m.id),m]));const runners=[...document.querySelectorAll('[data-team-runner-leg]')].map(sel=>{const m=map.get(String(sel.value));return m?{participantId:m.id,name:m.name,sex:normalizeSex(m.sex),ageGroup:m.ageGroup||'',leg:Number(sel.dataset.teamRunnerLeg)}:null;}).filter(Boolean);return {teamName:document.getElementById('teamSetupName')?.value.trim()||'',runners,members};}
function renderTeamRunCounts(){const box=document.getElementById('teamRunCounts');if(!box)return;const {runners,members}=teamSetupDraft(),counts=new Map(members.map(m=>[m.id,0]));runners.forEach(r=>counts.set(r.participantId,(counts.get(r.participantId)||0)+1));box.innerHTML=members.length?members.map(m=>`<span class="${(counts.get(m.id)||0)===0?'zero':''}"><b>${esc(m.name)}</b><strong>${counts.get(m.id)||0}回</strong></span>`).join(''):'<div class="empty-state">メンバー未登録</div>';}
async function saveTeamSetupAction(action){
  if(state.meta?.raceStatus!=='before'){toast('競技開始後の予定走順は変更できません。本部へ連絡してください');return;}
  const t=getTeam(currentTeamNo);if(!t)return;const d=teamSetupDraft();
  if(action==='submit'){
    if(!d.teamName){toast('チーム名を入力してください');return;}if(d.runners.length<getLegCount()){toast(`全${getLegCount()}区間の走者を登録してください`);return;}
    const dup=teamList().find(x=>String(x.teamNo)!==String(t.teamNo)&&String(x.teamName||'').trim()===d.teamName);if(dup&&!confirm(`「${d.teamName}」はチーム${dup.teamNo}と同じ名前です。このまま提出しますか？`))return;
    const zero=d.members.filter(m=>!d.runners.some(r=>r.participantId===m.id));if(zero.length&&!confirm(`出走回数0回のメンバーがいます：${zero.map(x=>x.name).join('、')}\nこのまま提出しますか？`))return;
  }
  if(supabaseMode){const {data,error}=await sb.rpc('ekiden_update_team_setup',{p_team_no:String(t.teamNo),p_team_name:d.teamName,p_runners:d.runners,p_action:action});if(error||!data){console.error(error);toast(error?.message?.includes('function')?'Supabaseのv1.1.0パッチSQLを実行してください':'保存に失敗しました');return;}await refreshRemoteState();}
  else {const nextStatus=action==='submit'?'submitted':action==='withdraw'?'draft':'draft';const next={...(state.teams||{}),[teamKey(t.teamNo)]:{...t,teamName:d.teamName,runners:d.runners,setupStatus:nextStatus,setupSubmittedAt:action==='submit'?syncedNow():null,setupUpdatedAt:syncedNow()}};queueWrite('teams',next);}
  toast(action==='submit'?'本部へ出走登録を提出しました':action==='withdraw'?'提出を取り下げました':'下書きを保存しました');renderCurrent();
}
function participantFlowHtml(){
 const cfg=state.settings||{},date=cfg.eventDate?formatShortDate(cfg.eventDate):'開催日未設定',assembly=cfg.assemblyTime||'時刻未設定',venue=cfg.venue||'会場未設定';
 const steps=[
 ['全員','集合・受付','大会案内で集合時刻・場所を確認し、受付で参加を伝えます。'],
 ['全員','くじ引き・チーム決定','くじを引き、指定された仮チームに集まります。本部がくじ引き前に用意した仮チーム用紙を受け取ります。'],
 ['チーム代表者','アプリにログイン','仮チーム用紙のQRを読み、番号を確認してアクセスコードを入力します。トップの「チーム出走登録」から番号を選択しても入れます。'],
 ['チーム全員＋代表者','チーム名・走順を決めて提出','みんなで正式チーム名と全'+getLegCount()+'区間の走者を決めます。代表者が入力し、選手別出走回数を確認して「出走登録を提出」を押します。同じ人が複数区間を走っても構いません。'],
 ['代表者・本部','正式チーム用紙を確認','本部から正式チーム用紙を受け取り、全員で氏名・走順・出走回数を確認。本部に確認完了を伝え、「出走準備完了」を確認します。修正は本部へ。'],
 ['全員','スタートに備える','担当区間と前後の走者を確認し、準備運動を行います。第1区間の走者は係の指示でスタート位置へ。'],
 ['全員','レース・タスキリレー','前走者の状況を確認し、タスキを受け渡します。必要に応じて「チーム参考計測へ」から参考タイムを記録できます。正式記録は本部が計測します。'],
 ['全員','結果確認・表彰・解散','アプリの「参加者・閲覧者」で公開された正式結果を確認。表彰・記録証は本部の案内に従い、閉会後に解散します。']];
 return `<article class="day-flow"><header class="flow-header"><p class="flow-kicker">RACE DAY GUIDE / 参加者・参加チーム向け</p><h1>大会当日の流れ</h1><p class="flow-event">${esc(cfg.eventName||'駅伝大会')}</p><p class="flow-meta">${esc(date)}　｜　集合 ${esc(assembly)}　｜　会場 ${esc(venue)}</p></header><p class="flow-intro">受付から解散まで、上から順に確認しましょう。（当日くじ引き方式）</p><ol class="flow-list">${steps.map(([role,title,desc],i)=>`<li class="flow-item"><span class="flow-number" aria-hidden="true">${i+1}</span><div><span class="flow-role">${esc(role)}</span><h2>${esc(title)}</h2><p class="flow-desc">${esc(desc)}</p></div></li>`).join('')}</ol><p class="flow-note"><b>チーム代表者へ：</b> コードはチーム内だけで共有してください。ログインやメンバー登録で困ったら本部へ。性別・年代が未登録でも出走できますが、カテゴリー別表彰の対象外となります。事前編成済みのチームは本部の案内に従ってください。</p><p class="flow-footer">お問い合わせ：${esc(cfg.contact||'大会事務局')}　｜　${esc(modeAppUrl().href)}</p></article>`;
}
function renderParticipantFlow(){const el=document.getElementById('participantFlowContent');if(el)el.innerHTML=participantFlowHtml();}
function printParticipantFlow(){const w=window.open('','_blank');if(!w){toast('ポップアップを許可してください');return;}const css=document.getElementById('participantFlowStyles')?.textContent||'';w.document.open();w.document.write(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>参加者向け大会フロー</title><style>@page{size:A4 portrait;margin:10mm} ${css} body{background:#eef6fc;margin:0;padding:16px}.day-flow-actions button{border:0;border-radius:10px;padding:12px;background:#143b5b;color:#fff;font:inherit;cursor:pointer}@media print{body.flow-print-body{padding:0}}</style></head><body class="flow-print-body">${participantFlowHtml()}<div class="day-flow-actions"><button type="button" onclick="window.print()">印刷・PDF保存</button></div></body></html>`);w.document.close();}

document.getElementById('addParticipantBtn')?.addEventListener('click',addParticipantFromAdmin);
document.getElementById('downloadParticipantExcelBtn')?.addEventListener('click',downloadParticipantExcelTemplate);
document.getElementById('downloadFilledParticipantExcelBtn')?.addEventListener('click',downloadFilledParticipantExcelTemplate);
document.getElementById('participantExcelInput')?.addEventListener('change',async e=>{const f=e.target.files?.[0];if(f)await importParticipantFile(f);e.target.value='';});
document.getElementById('exportParticipantExcelBtn')?.addEventListener('click',exportParticipantRosterExcel);
document.getElementById('createTeamShellsBtn')?.addEventListener('click',createTeamShells);
function printDayprepAppNotices(nos){if(!nos.length){toast('先に仮チームを作成してください');return;}if(nos.some(no=>{const t=getTeam(no);return !t||!(privateTeamCodes[String(no)]||t.accessCode||state.applications?.[t.sourceApplicationId]?.issuedAccessCode);})){toast('チームコードを取得できません。同期状態を確認してください');return;}printTeamAppRegistrationNotices(nos,true);}
document.getElementById('printDayprepAppNoticesBtn')?.addEventListener('click',()=>printDayprepAppNotices(teamList().map(t=>t.teamNo)));
document.getElementById('printParticipantFlowBtn')?.addEventListener('click',printParticipantFlow);
document.querySelectorAll('[data-print-participant-flow]').forEach(b=>b.addEventListener('click',printParticipantFlow));
document.getElementById('saveTeamSetupDraftBtn')?.addEventListener('click',()=>saveTeamSetupAction('draft'));
document.getElementById('submitTeamSetupBtn')?.addEventListener('click',()=>saveTeamSetupAction('submit'));
document.getElementById('withdrawTeamSetupBtn')?.addEventListener('click',()=>saveTeamSetupAction('withdraw'));
document.getElementById('openTeamTimerBtn')?.addEventListener('click',()=>go('team-timer'));
document.getElementById('teamSetupLogoutBtn')?.addEventListener('click',async()=>{await releaseCurrentLock();go('top');});


// ---------- v1.1.6 printable operations manuals ----------
function manualSection(title,items){return {title,items};}
function manualDocument(detailed,cfg,legs,version,appUrl){
  const sec=manualSection;
  const quick=[{title:'当日の運営チェックリスト',sub:'本部・計測係・チーム代表者',sections:[
    sec('01　事前練習（本番とは別）',['本部の1台で「スタッフ練習モード」を開き、練習URL・QRを各スタッフに共有。各人は自分の端末で同じURLを開き、共有同期中を確認。','本部がトップの「練習スタート」を押す → 各計測係は自分の担当A/B/Cでログイン → 同じチームをほぼ同時に1回ずつ計測。練習終了後は「練習終了」。']),
    sec('02　当日・出走準備',['本部：名簿確認・欠席処理 → 仮チーム作成 → チーム色・QR付き仮用紙印刷 → くじ引き → 選手振分。','チーム：番号とコードでログイン → 正式名・全区間の走者を入力 → 提出。本部：正式用紙を配布し確認後に承認。']),
    sec('03　競技・計測',['本部：概要の「一斉スタート」を実際の合図に合わせて1回押す。計測係：各自の端末で担当A/B/Cにログインし、状態が計測中になったら通過瞬間に該当チームを1回押す。','誤タップは最近の計測から取消・復元・チーム修正。単独・短すぎる通過は確認待ち。走順変更・代走は紙に控える。']),
    sec('04　競技終了後・結果',['本部：「競技終了」→ 計測管理で確認待ち・異常記録を照合 → 結果・表彰で実走者を訂正 → 表彰候補を確認。推定補正は根拠と合計を確認して承認。','順位表示設定を保存し、正式結果・個人賞を必要に応じて公開。表彰状・記録証を発行（動画QRは必要な場合のみ設定）し、Excel・JSONを最終保存。'])],note:'すべての端末で未送信0件を確認。本番用URLと練習用URLを混同しない。性別・年齢区分は任意。両方が登録された選手のみカテゴリー別表彰の対象。'}];
  const full=[
    {title:'事前準備と大会設定',sub:'01 / 本部・管理者',sections:[
      sec('大会の準備',['管理者コードでログイン → 大会設定 → 年度別大会管理で対象大会を確認。新年度のみ新大会を作成する。旧大会は過去大会として保存される。','大会・申込設定で大会名・日付・集合・会場・事務局・区間数（1～30）・区間距離を保存。駅伝申込、ファンラン機能は運営方式に合わせる。']),
      sec('アクセスコード・帳票',['大会設定で管理者・計測A/B/Cの4桁コードを確認・変更。初期コードを変更し、別端末でログイン確認後に「初期コード変更済みを確認」。','マニュアルタブの計測係専用用紙（本人のコード・QR付き）を各担当者へ個別配布。共通マニュアルでは本番コードを公開しない。','結果・表彰で表彰項目と個人記録証の順位表示を別々に設定。証書テンプレート・主催名・発行者・印を設定。Canvaで背景を作る場合は文字配置ガイドPNGを用いる。動画QRを載せるならQR表示をオンにしてガイドを取得。']),
      sec('事前チェック',['概要の本番前チェック、同期、未送信、端末時刻補正を確認。全端末を更新し、次ページの練習を実施。現在大会のJSONバックアップを保存。'])],note:'新大会作成・初期化は本番データに影響する。実際の練習にはスタッフ練習モードを使用し、ダミーデータを本番に入れない。'},
    {title:'スタッフ練習モード（端末ごとの操作）',sub:'02 / リハーサル専用',sections:[
      sec('手順1　本部が練習ルームを1つ作る',['本番トップの下部「スタッフ練習モードを開く」を本部の1台だけで押す。別タブの「スタッフ練習モード」表示を確認する。初期状態には練習用チームが用意されている。','練習ルームのQRを各係に読み取ってもらう、または練習専用URLをコピーして送る。スタッフが各自で本番トップの練習ボタンを押すと別のルームになるので注意。']),
      sec('手順2　各自の端末で同じ練習用URLを開く',['本部・計測A・B・Cはそれぞれ別の端末を使用する。「練習・共有同期中」を確認。「練習・端末内のみ」のままでは他端末と同期されない。','練習用コード：管理者2468／計測A2461／B2462／C2463。初期チーム1～12は1001～1012。本番のコードとは別。']),
      sec('手順3　先にタイマーをスタートさせる',['本部は練習トップにある「練習スタート」を1回押す。状態が「計測中」になったことを確認して係に合図する。','各計測端末でトップ → 計測係 → 運営計測係 → 自分の担当を選び、練習用コードで「運営計測画面へ」。すでにログイン済みなら計測中への切替を待つ。'])
    ],note:'1台ずつ個別に練習する場合も、練習トップで開始してから役割にログインする。実名・本番データは使わない。'},
    {title:'スタッフ練習モード（計測・確認・終了）',sub:'03 / リハーサル専用',sections:[
      sec('手順4　A・B・Cがそれぞれ計測',['同じチームを通過させる想定で、A・B・Cの端末で該当チームのボタンを各1回押す。近い時刻（約2.5秒のまとまり）の複数計測が正式候補になる。','1名のみの計測や短すぎるタイムは確認待ち。次の走者へ進んだことを確認して次を計測する。短時間に連続タップしない。','あえて誤ったチームを押し、最近の計測の取消・復元・チーム修正を体験する。管理者の計測管理でも生計測・正式通過・確認待ちを照合する。']),
      sec('手順5　練習を終える',['本部は練習トップの「練習終了」を押す。管理者でログインし、計測管理で記録確認、結果・表彰で実走者訂正・推定補正・記録証の発行を試す。','練習データをやり直すときだけ「練習だけリセット」。同じ練習URLの全端末に反映される。リセット後は再ログイン。','本番に戻るときは「本番に戻る」または本番タブに切り替え、大会名と練習表示がないことを確認。'])],note:'練習用証書は配布不可。本番当日に練習する場合も、本番と練習のタブ・URL・コードを必ず区別する。'},
    {title:'受付・チーム編成',sub:'04 / 本部・受付係',sections:[
      sec('事前参加者名簿',['管理者 → 当日・出走準備 → ① 事前参加者名簿。Excelテンプレート（空欄／登録済み情報入り）をダウンロードできる。読み込みは新規追加のため、登録済みの行を重複して読み込まない。','手入力では氏名を追加。性別・年代は任意。年代は未就学、小学低学年（1・2年）、中学年（3・4年）、高学年（5・6年）、中学生、高校生、一般（～29歳）、一般（30歳～）。旧区分「小学生」は学年を確認。']),
      sec('当日の編成',['欠席者と当日参加者を確認。② 本部でチーム編成でチーム数（1～30）を指定し「仮チーム・アクセスコードを作成」。既存チームがある場合は変更前に確認する。','くじ引き前に各チームの実物のゼッケン・テープに合わせて色を設定し、仮チーム用紙（QR・コード付き）を印刷する。','くじ引き後、名簿の所属をチーム番号で割り当てる。各チームのメンバーを確認し、仮用紙を代表者に配布。'])],note:'氏名だけ登録しても計測・記録証発行は可能。性別・年代の両方が有効な選手のみカテゴリー別表彰の対象。'},
    {title:'チーム出走登録と本部承認',sub:'05 / チーム代表者・本部',sections:[
      sec('各チームの操作',['配布されたQR、またはトップの「チーム出走登録」からチーム番号を選び、そのチームのアクセスコードでログイン。','メンバーを確認し、相談して正式チーム名とすべての区間の走者を選択。同一選手を複数区間に設定できる。出走回数を確認。','途中で「下書きを保存」、入力完了後「出走登録を提出」。未承認なら取り下げ・修正可能。承認後は本部へ連絡。']),
      sec('本部の確認',['③ 出走準備・本部承認で提出状況を確認。出走順PDF（1チームA4・1枚）または正式チーム用紙を印刷し、配布。','チーム全員が予定走順を確認したら「配布・確認完了（承認）」。修正が必要なら差戻し、再提出・再印刷・再承認。','全チームが出走準備完了であることを確認。参考計測する場合はチーム代表端末で「チーム参考計測へ」。'])],note:'各チームの予定走順は競技前に確認する。競技中に交代した場合は紙に控え、終了後に管理者が実走者を訂正する。'},
    {title:'本番スタートと計測',sub:'06 / 本部・計測A/B/C',sections:[
      sec('本部がスタート',['概要で全チームの承認、計測スタッフの担当、端末同期・充電、計測地点を確認。「一斉スタート」を実際の号砲と合わせて1回押す。計測状態が「計測中」になったことを確認。']),
      sec('各計測係が自分の端末で操作',['トップ → 計測係 → 運営計測係 → 担当A・B・C選択 → 本人のコード → 運営計測画面へ。スタート前にログイン済みでも構わない。計測中になるまで押さない。','通過するチーム番号・色を確認し、通過した瞬間に該当チームのボタンを1回押す。A/B/Cが全チームを独立して計測する。3名＝中央値、2名＝平均。新大会では1名のみ・短すぎる記録は確認待ち。','誤タップは最近の計測で取消・復元・チーム修正。正しい通過の確認待ちのみ本人または本部が確定する。']),
      sec('参考計測・終了',['チーム参考計測は正式記録とは別保存。必要時のみ本部が採用。途中で走順や選手が変わった場合はチーム番号・区間・実走者を紙に控え、計測はチーム番号で継続。','全チームの終了を確認し、全端末が記録送信済みであることを確認して本部が「競技終了」。'])],note:'通信不良時はアプリを閉じたりデータを消したりせず、紙に通過時刻・チーム番号を記録し本部に報告する。'},
    {title:'競技終了後の走者・タイムの訂正',sub:'07 / 本部・記録担当',sections:[
      sec('実際に走った選手へ訂正',['結果・表彰 → 競技終了後の実走者訂正。チームを選び、予定走者・保存済み実走者・区間タイムを比較する。','変更区間で実際に走った選手を選択。名簿にない代走者は氏名・任意の性別／年代を入力して選択肢に追加し、該当区間で選ぶ。同じ人を複数区間に設定できる。','「実走者の訂正を保存」で内容を承認。予定走順・計測時刻は保護し、個人記録・表彰・証書・Excelに反映。元へ戻すには予定走者を選んで保存する。']),
      sec('計測記録の照合・補正',['計測管理で確認待ちを確定または取消。生計測ログでチーム誤選択を修正、欠落は参考計測を照合して採用。正式通過の時刻修正はHH:MM:SS.mmmで入力。','結果・表彰と計測管理の発行前チェックに、速すぎる／遅すぎる候補、前後区間の異常、推定補正案が表示される。同じ選手の他区間、近い正常区間、距離を参考にする。','推定案は実測ではない。大会終了後に照合し「確認して推定補正案を採用」で承認。2区間合計・チーム総合は不変。推定補正の注記が証書にも入る。'])],note:'先に実走者を訂正すると、個人の比較記録を用いた補正案にも正しく反映される。公開済みの場合は訂正後に結果を確認し、証書を再発行。'},
    {title:'結果・表彰・記録証の発行',sub:'08 / 本部・記録担当',sections:[
      sec('正式結果と表彰候補',['結果・表彰でチーム正式順位・個人表彰候補を確認。表彰設定では表彰する賞を選択。個人賞は選手ごとの最速区間1本を使用し、全個人賞で1人1回のみ。同タイムは同順位。','性別・年齢区分の両方が有効な走者がカテゴリー別表彰対象。全体個人最速・チーム表彰は未設定でも対象。']),
      sec('証書の発行',['個人記録証は複数区間でも1人1枚。発行ボタンの直前「個人記録証の順位表示」で区間順位・男女別順位・カテゴリー別順位をそれぞれ選択し保存。表彰項目とは別設定。','未就学・小1～2はひらがな交じりの本文（表題にふりがな）、小3～4はふりがな付き、小5～6は難しい漢字のみふりがな、中学生以上はふりがななし。年代未設定は大人向け。','動画QRを載せる場合は、個人記録証の大会動画QRでオンにし、YouTubeの共有URLと説明文を入力。QRを確認し、文字入りプレビューで左下と発行者欄を確認。URLは共有データに保存せず、ログアウト・再読込で消える。','発行前タイムチェックを確認。必要に応じて正式結果・個人賞を公開し、表彰状、チーム記録賞、個人記録証を一括PDF・印刷。']),
      sec('最終保存',['計測記録Excel出力（総合・区間・個人最速・生計測・参考計測・修正情報・実走者訂正）と現在大会JSONバックアップを保存。全端末未送信0件を確認し、最終版を保管。'])],note:'公開前に誤記録・欠落・走者・表彰対象を確認。証書は印刷プレビューで用紙A4縦・余白・ヘッダーとフッターOFFを確認。個人情報は適切に管理する。'},
    {title:'補助機能・トラブル対応',sub:'09 / 本部・全係',sections:[
      sec('お知らせ・ファンラン',['お知らせタブから対象・表示種別・本文を設定し掲示板に投稿。参加者・閲覧者はお知らせ・速報・公開された正式結果を閲覧。下に引いて更新も可能。','駅伝の従来申込方式を使う場合は申込・参加者から承認・差戻し。くじ引き方式と重複しないようにする。ファンランは受付QRまたは当日受付から登録して参加済みとし、参加証・メダルを発行。']),
      sec('よくあるトラブル',['ログイン不可：担当・コード・通信を確認。連続誤入力の制限時は本部へ連絡。計測係は同じ担当を複数端末で使わない。','計測できない：本部で一斉スタートしたか、計測中か、チームが承認済みかを確認。練習の場合は同じ練習URLと共有同期状態を確認。','通信不良：紙の記録を残し、アプリを閉じず再接続を待つ。未送信0件を確認。印刷不可：ポップアップを許可し、PCのブラウザからPDF保存。']),
      sec('保存・年度切替',['大会を変更する前にJSONとExcelを保存。過去大会は閲覧専用。復元と初期化は現在大会に影響する。ダミーデータ削除は対象だけを選び、バックアップ後に実行。'])],note:'不具合時は端末、画面、時刻、チーム番号を控えて事務局へ。アプリ更新後は最新マニュアルを再発行する。'}
  ];
  const pages=detailed?full:quick;
  const edition=detailed?'詳細版':'簡易版';
  const event=cfg.eventName||'駅伝大会';
  const date=cfg.eventDate||'未設定', assembly=cfg.assemblyTime||'未設定', venue=cfg.venue||'未設定', contact=cfg.contact||'大会事務局';
  const metadata=`<div class="meta"><span>開催日：${esc(date)}</span><span>集合：${esc(assembly)}</span><span>会場：${esc(venue)}</span><span>区間数：${esc(legs)}</span></div>`;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(event)} 大会運営マニュアル ${edition}</title><style>
@page{size:A4 portrait;margin:11mm 12mm}*{box-sizing:border-box}body{margin:0;color:#173249;background:#e8edf1;font-family:"Noto Sans CJK JP","Yu Gothic","Hiragino Sans",Meiryo,sans-serif;font-size:11pt;line-height:1.53;overflow-wrap:anywhere}.toolbar{position:sticky;top:0;z-index:5;background:#173249;color:white;padding:12px;display:flex;align-items:center;justify-content:center;gap:14px;flex-wrap:wrap}.toolbar button{font:inherit;font-weight:bold;background:white;color:#173249;border:0;border-radius:8px;padding:10px 16px;cursor:pointer}.sheet{width:210mm;min-height:297mm;padding:11mm 12mm;background:white;margin:12px auto;box-shadow:0 2px 12px #0002;display:flex;flex-direction:column}.eyebrow{font-size:9pt;font-weight:700;letter-spacing:.08em;color:#216d92}.header{border-bottom:2px solid #216d92;padding-bottom:3mm;margin-bottom:3mm}.header h1{font-size:17pt;margin:1mm 0;line-height:1.25}.header h2{font-size:14pt;margin:1mm 0;color:#214f69}.meta{display:flex;flex-wrap:wrap;gap:1mm 4mm;font-size:9pt;color:#40596b}.block{margin:0 0 2.6mm;break-inside:avoid}.block h3{font-size:12pt;background:#e9f2f6;border-left:3px solid #216d92;margin:0 0 1.2mm;padding:1.5mm 2mm}.block ul{margin:0;padding-left:5mm}.block li{padding-left:.6mm;margin:0 0 1.2mm}.note{border:1px solid #acbdc7;padding:2mm 3mm;background:#f6f8fa;font-size:10pt;margin-top:1mm;break-inside:avoid}.footer{border-top:1px solid #b7c6d1;padding-top:2mm;margin-top:auto;font-size:8pt;color:#40596b}.foot-row{display:flex;justify-content:space-between;gap:4mm;flex-wrap:wrap}.footer a{color:inherit}.quick{font-size:10.5pt}.quick .block{margin-bottom:2.8mm}.quick .block li{margin-bottom:1.2mm}.quick .header h1{font-size:20pt}.quick .header h2{font-size:15pt}@media screen and (max-width:850px){.sheet{width:100%;min-height:0;padding:18px;margin:10px auto}.footer{margin-top:16px}.toolbar{font-size:12px}}@media print{body{background:white;-webkit-print-color-adjust:exact;print-color-adjust:exact}.toolbar{display:none!important}.sheet{width:auto;min-height:274mm;margin:0;padding:0;box-shadow:none;break-after:page}.sheet:last-child{break-after:auto}.block{break-inside:avoid}.header{break-after:avoid}}
</style></head><body><div class="toolbar"><button type="button" id="manualPrint">印刷・PDF保存</button><span>A4縦・ヘッダーとフッターOFF推奨</span></div>${pages.map((page,i)=>`<article class="sheet ${detailed?'detail':'quick'}"><header class="header"><div class="eyebrow">EKIDEN / 大会運営マニュアル ${edition}　${esc(page.sub)}</div><h1>${esc(event)}</h1><h2>${esc(page.title)}</h2>${metadata}</header>${page.sections.map(b=>`<section class="block"><h3>${esc(b.title)}</h3><ul>${b.items.map(item=>`<li>${esc(item)}</li>`).join('')}</ul></section>`).join('')}<aside class="note"><b>確認・注意：</b>${esc(page.note)}</aside><footer class="footer"><div>お問い合わせ：${esc(contact)}</div><div class="foot-row"><span>アプリ：${esc(appUrl)}</span><span>v${esc(version)} ｜ ${i+1} / ${pages.length}</span></div></footer></article>`).join('')}</body></html>`;
}
function openOperationsManual(detailed){
  if(currentSession?.role!=='admin'){toast('管理者ログインが必要です');return;}
  const w=window.open('','_blank');if(!w){toast('ポップアップを許可してください');return;}
  const appUrl=modeAppUrl().href;
  w.document.open();w.document.write(manualDocument(detailed,state.settings||{},getLegCount(),APP_VERSION,appUrl));w.document.close();
  w.document.getElementById('manualPrint').addEventListener('click',()=>w.print());
  // No credential, roster or team data is passed to the printable document.
  try{w.opener=null;}catch(e){}
}
document.getElementById('printQuickManualBtn')?.addEventListener('click',()=>openOperationsManual(false));
document.getElementById('printDetailedManualBtn')?.addEventListener('click',()=>openOperationsManual(true));

// ---------- v1.1.11 admin-only PIN display and operator handouts ----------
let roleCodeRevealTimer=null,roleCodeRevealRequest=0;
const ROLE_CODE_LABELS={'admin':'管理者','operator:A':'計測A','operator:B':'計測B','operator:C':'計測C'};
function hideRoleCodes(){
  roleCodeRevealRequest++;clearTimeout(roleCodeRevealTimer);roleCodeRevealTimer=null;
  const el=document.getElementById('currentRoleCodes');if(el)el.textContent='安全のため非表示にしています。';
  document.getElementById('hideRoleCodesBtn')?.classList.add('hidden');
  document.getElementById('revealRoleCodesBtn')?.removeAttribute('disabled');
}
async function readRoleCodes(role=null){
  if(currentSession?.role!=='admin'||currentScreen!=='admin')throw new Error('管理者ログインが必要です');
  if(PRACTICE_MODE)return {...PRACTICE_CODES};
  if(!supabaseMode||!supabaseReady||!sb)throw new Error('Supabaseに接続してから操作してください');
  const {data,error}=await sb.rpc('ekiden_read_access_codes',{p_role:role});
  if(error||!data||typeof data!=='object')throw new Error('コードを取得できません。追加SQLの適用・通信状態・管理者ログインを確認してください');
  return data;
}
async function revealRoleCodes(){
  hideRoleCodes();const ticket=roleCodeRevealRequest,session=currentSession;
  const el=document.getElementById('currentRoleCodes'),btn=document.getElementById('revealRoleCodesBtn');btn.disabled=true;el.textContent='確認中…';
  try{
    const codes=await readRoleCodes();
    if(ticket!==roleCodeRevealRequest||currentScreen!=='admin'||currentSession!==session)return;
    el.innerHTML=Object.entries(ROLE_CODE_LABELS).map(([key,label])=>{const pin=codes[key],valid=typeof pin==='string'&&!weakRolePin(pin);return `<div><small>${esc(label)}</small><strong class="${valid?'':'unavailable'}">${valid?esc(pin):'未登録・再設定が必要'}</strong></div>`;}).join('');
    document.getElementById('hideRoleCodesBtn').classList.remove('hidden');roleCodeRevealTimer=setTimeout(hideRoleCodes,60000);
  }catch(e){if(ticket===roleCodeRevealRequest)el.textContent=e.message||'取得できませんでした';}
  finally{if(ticket===roleCodeRevealRequest)btn.disabled=false;}
}
document.getElementById('revealRoleCodesBtn')?.addEventListener('click',revealRoleCodes);
document.getElementById('hideRoleCodesBtn')?.addEventListener('click',hideRoleCodes);
document.addEventListener('visibilitychange',()=>{if(document.hidden)hideRoleCodes();});
function operatorGuideDocument(operators,codes,cfg,legs,version,url,qr){
  const event=esc(cfg.eventName||'駅伝大会');
  const steps=[['ログイン・準備','QRを読み取るか下記URLを開く。「計測係」→「運営計測係」を選び、担当の記号と4桁コードを入力。「運営計測画面へ」を押す。'],['スタート前','担当・チーム番号・色・走順を確認。端末の充電と通信状態を確認。本部の一斉スタートで「計測中」となってから計測する。ログインは開始前でも可能。練習では同じ練習URLを各自の端末で開き、本部が先に練習スタートする。'],['通過を計測する','選手が計測地点を通過した瞬間に、該当するチームのボタンを1回押す。チーム番号を声に出して確認し、他チームと取り違えない。'],['誤操作・記録確認','「最近の計測」の取消・復元・チーム修正で自分の記録を修正。1名のみ・短すぎる通過は確認待ち。正しい通過だけ本人または本部が確定する。'],['競技終了','最終走者の通過まで計測。通信と記録の送信状況を本部に確認してもらい、本部の指示後にログアウトする。']];
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>計測係専用操作案内</title><style>
  @page{size:A4 portrait;margin:11mm 12mm}*{box-sizing:border-box}body{margin:0;background:#e9eef3;color:#173249;font:11pt/1.45 "Noto Sans CJK JP","Yu Gothic",Meiryo,sans-serif;overflow-wrap:anywhere}.toolbar{position:sticky;top:0;background:#173249;color:white;text-align:center;padding:12px;z-index:2}.toolbar button{font:inherit;font-weight:bold;padding:7px 16px;border:0;border-radius:6px;cursor:pointer}.sheet{width:210mm;min-height:297mm;margin:12px auto;padding:11mm 12mm;background:white;box-shadow:0 2px 10px #0002}.eyebrow{font-size:9pt;color:#35677b;font-weight:bold;letter-spacing:.09em}h1{font-size:17pt;margin:1mm 0}h2{font-size:20pt;margin:1mm 0 2mm;line-height:1.2}.meta{font-size:9pt;border-bottom:2px solid #246c78;padding-bottom:3mm}.login{display:grid;grid-template-columns:1fr 1fr;gap:5mm;margin:4mm 0;align-items:center}.qr{text-align:center;font-size:9pt}.qr img{width:36mm;height:36mm;display:block;margin:0 auto 1mm}.pin{border:2px solid #246c78;border-radius:3mm;background:#f1f8f8;text-align:center;padding:3mm}.pin b{display:block;font-size:28pt;letter-spacing:.12em;line-height:1.35}.pin strong{display:block;font-size:15pt}.url{font-size:8pt;color:#395b6b;margin:1mm 0 3mm;overflow-wrap:anywhere}.step{display:grid;grid-template-columns:8mm 1fr;gap:2mm;margin:2mm 0;break-inside:avoid}.num{background:#246c78;color:white;border-radius:2mm;text-align:center;align-self:start;font-weight:bold;padding:1mm 0}.step h3{font-size:11pt;margin:0 0 .4mm}.step p{margin:0;font-size:10pt}.note{font-size:9.5pt;border-left:3px solid #b46a24;background:#fff6e9;padding:2mm 3mm;margin:3mm 0;break-inside:avoid}.footer{border-top:1px solid #b7c6d1;font-size:8pt;padding-top:2mm;display:flex;justify-content:space-between;gap:4mm}.private{font-size:9pt;font-weight:bold;color:#994820}@media screen and (max-width:800px){.sheet{width:100%;min-height:0;padding:16px;margin:8px 0}}@media print{body{background:white;-webkit-print-color-adjust:exact;print-color-adjust:exact}.toolbar{display:none}.sheet{width:auto;min-height:0;margin:0;padding:0;box-shadow:none;break-after:page}.sheet:last-child{break-after:auto}}
  </style></head><body><div class="toolbar"><button id="operatorGuidePrint">印刷・PDF保存</button>　担当者本人にのみ配布</div>${operators.map(op=>`<article class="sheet"><header><div class="eyebrow">EKIDEN / 計測係専用・取扱注意</div><h1>${event}</h1><h2>計測係 ${esc(op)} 操作・ログイン案内</h2><div class="meta">開催日：${esc(cfg.eventDate||'未設定')}　集合：${esc(cfg.assemblyTime||'未設定')}　会場：${esc(cfg.venue||'未設定')}　全${esc(legs)}区間</div></header><div class="login"><div class="qr">${qr?`<img src="${esc(qr)}" alt="計測係ログインQR">`:'QRを生成できませんでした。下記URLを開いてください。'}ログイン用QR（コードは含みません）</div><div class="pin"><strong>担当：${esc(op)}</strong>アクセスコード<b>${esc(codes['operator:'+op])}</b><span class="private">本人以外に共有しない</span></div></div><div class="url">アプリ：${esc(url)}</div>${steps.map(([title,body],i)=>`<section class="step"><span class="num">${i+1}</span><div><h3>${esc(title)}</h3><p>${esc(body)}</p></div></section>`).join('')}<aside class="note"><b>通信トラブル：</b>アプリを閉じたりデータを消したりせず、紙に通過時刻・チーム番号を控えて本部へ連絡。再接続後の送信を確認。ログインに失敗したら繰り返し試さず本部に確認。</aside><aside class="note"><b>計測の考え方：</b>A・B・Cは全チームをそれぞれ独立して計測。3名の記録は中央値、2名は平均、新大会では1名または短すぎる記録は確認待ち。本部が記録を確認します。走者変更は紙に控え、競技終了後に本部が実走者を訂正します。</aside><footer class="footer"><span>事務局：${esc(cfg.contact||'大会事務局')}</span><span>v${esc(version)} ｜ 計測${esc(op)}専用</span></footer></article>`).join('')}</body></html>`;
}
async function openOperatorGuide(which){
  if(currentSession?.role!=='admin'||currentScreen!=='admin'){toast('管理者ログインが必要です');return;}
  const operators=which==='all'?['A','B','C']:[which];if(operators.some(op=>!['A','B','C'].includes(op)))return;
  if(!confirm('本人用アクセスコードを記載した用紙を発行します。担当者以外に配布しないでください。'))return;
  const session=currentSession,w=window.open('','_blank');if(!w){toast('ポップアップを許可してください');return;}
  w.document.body.textContent='アクセスコードを確認中…';
  try{
    const codes=await readRoleCodes(which==='all'?null:'operator:'+which);
    if(currentSession!==session||currentScreen!=='admin'||w.closed){w.close();return;}
    const missing=operators.filter(op=>typeof codes['operator:'+op]!=='string'||weakRolePin(codes['operator:'+op]));
    if(missing.length)throw new Error('計測'+missing.join('・')+'のコードを大会設定から再入力・更新してから発行してください');
    const u=modeAppUrl('timer-login');const url=u.href,qr=makeQrDataUrl(url,240);
    w.document.open();w.document.write(operatorGuideDocument(operators,codes,state.settings||{},getLegCount(),APP_VERSION,url,qr));w.document.close();
    w.document.getElementById('operatorGuidePrint').addEventListener('click',()=>w.print());try{w.opener=null;}catch(e){}
  }catch(e){w.close();toast(e.message||'発行できませんでした');}
}
document.querySelectorAll('[data-print-operator-guide]').forEach(b=>b.addEventListener('click',()=>openOperatorGuide(b.dataset.printOperatorGuide)));

// ---------- v1.0 production readiness / backup ----------
function productionReadiness(){
  const cfg=state.settings||{},prod=cfg.production||{},ds=courseDistanceSummary();
  const items=[
    {key:'sync',label:'Supabase同期',ok:!supabaseMode||supabaseConnected,detail:supabaseMode?(supabaseConnected?'ONLINE':'OFFLINE'):'LOCAL'},
    {key:'event',label:'大会名・開催日・会場',ok:!!String(cfg.eventName||'').trim()&&!!cfg.eventDate&&!!String(cfg.venue||'').trim(),detail:cfg.eventDate||'開催日未設定'},
    {key:'entry',label:'駅伝申込',ok:cfg.ekidenEntryEnabled===false||!!cfg.entryDeadline||cfg.entryOpen===false,detail:cfg.ekidenEntryEnabled===false?'アプリ申込未使用':cfg.entryOpen?(cfg.entryDeadline||'未設定'):'受付停止中'},
    {key:'course',label:'区間数・区間距離',ok:getLegCount()>0&&ds.complete,detail:`${getLegCount()}区間 / 距離 ${ds.setCount}/${getLegCount()}区間設定`},
    {key:'teams',label:'チーム登録',ok:teamList().length>0,detail:`${teamList().length}チーム`},
    {key:'team-ready',label:'当日出走準備',ok:teamList().length>0&&teamList().every(isTeamReadyForRace),detail:`${teamList().filter(isTeamReadyForRace).length}/${teamList().length}チーム 承認済`},
    {key:'codes',label:'管理者・計測係コード',ok:!!prod.codesConfirmed,detail:prod.codesConfirmed?'変更済み確認':'初期コードから変更したか未確認'},
    {key:'awards',label:'表彰設定',ok:Number(state.awards?.teamTopN||0)>0,detail:`チーム上位${Number(state.awards?.teamTopN||3)}位`},
    {key:'certificate',label:'証書・発行者設定',ok:!!String(certificateConfig().issuerName||'').trim(),detail:certificateConfig().issuerName||'未設定'},
    {key:'queue',label:'未送信データ',ok:pendingQueue.length===0,detail:`${pendingQueue.length}件`},
    {key:'backup',label:'最新バックアップ',ok:!!prod.lastBackupAt,detail:prod.lastBackupAt?new Date(prod.lastBackupAt).toLocaleString('ja-JP'):'未作成'}
  ];
  const done=items.filter(x=>x.ok).length;return {items,done,complete:done===items.length};
}
function renderProductionChecklist(){
  const box=document.getElementById('productionChecklist');if(!box)return;const r=productionReadiness(),score=document.getElementById('productionScore'),badge=document.getElementById('productionBadge');
  if(score)score.textContent=`${r.done}/${r.items.length}`;if(badge){badge.textContent=r.complete?'本番準備完了':'要確認';badge.className='mini-badge '+(r.complete?'online':'warning');}
  box.innerHTML=r.items.map(x=>`<div class="production-check ${x.ok?'ok':'warn'}"><span class="production-check-icon">${x.ok?'✓':'!'}</span><div><strong>${esc(x.label)}</strong><small>${esc(x.detail)}</small></div></div>`).join('');
}
function safeBackupState(){
  const s=structuredClone(state);delete s.credentials;s.locks={operators:{},teams:{}};delete s.eventArchives;
  return s;
}
function exportBackupJson(){
  if(currentSession?.role!=='admin'){toast('管理者ログインが必要です');return;}
  const prod={...(state.settings?.production||{}),lastBackupAt:syncedNow()};queueWrite('settings',{...(state.settings||{}),production:prod});
  const payload={schema:'otoyo-ekiden-timer-backup',mode:PRACTICE_MODE?'practice':'production',version:1,appVersion:APP_VERSION,exportedAt:new Date().toISOString(),eventId:currentEventId(),eventName:state.settings?.eventName||'',state:safeBackupState(),teamCodes:{...privateTeamCodes}};
  const date=new Date().toISOString().slice(0,10).replaceAll('-','');downloadText(JSON.stringify(payload,null,2),`ekiden_backup_${date}.json`,'application/json;charset=utf-8');toast('現在大会のバックアップを保存しました');
}
function exportTeamsCsv(){
  const out=[['team_no','team_name','runner_leg','runner_name','sex','age_group','distance_km']];teamList().forEach(t=>(t.runners||[]).filter(r=>Number(r.leg)<=getLegCount()).sort((a,b)=>a.leg-b.leg).forEach(r=>out.push([t.teamNo,t.teamName,r.leg,r.name||'',normalizeSex(r.sex),normalizeAgeGroup(r.ageGroup,r.age),getLegDistance(r.leg)??''])));downloadText('\uFEFF'+out.map(r=>r.map(csvEscape).join(',')).join('\r\n'),'ekiden_teams_v1.csv','text/csv;charset=utf-8');
}
async function restoreBackupFile(file){
  if(!file)return;let payload;try{payload=JSON.parse(await file.text());}catch{toast('JSONファイルを読み込めませんでした');return;}
  if(payload?.schema!=='otoyo-ekiden-timer-backup'||!payload.state){toast('駅伝アプリのバックアップ形式ではありません');return;}
  if(PRACTICE_MODE!==(payload.mode==='practice')){toast('本番と練習のバックアップは相互に復元できません');return;}
  if(state.meta?.raceStatus==='running'){toast('計測中は復元できません');return;}if(supabaseMode&&!supabaseConnected){toast('SupabaseがONLINEのときに復元してください');return;}if(pendingQueue.length){toast('未送信データの同期完了後に復元してください');return;}
  const name=payload.eventName||payload.state?.settings?.eventName||'大会';if(!confirm(`バックアップ「${name}」を現在大会へ復元しますか？\n\n現在大会の申込・チーム・計測記録は置き換わります。過去大会アーカイブと管理者・計測係コードは残ります。`))return;
  const typed=prompt('誤操作防止のため「復元」と入力してください。');if(typed!=='復元'){toast('復元を中止しました');return;}
  if(supabaseMode&&supabaseReady){const {error}=await sb.rpc('ekiden_prepare_new_event');if(error){console.error(error);toast('復元前の端末セッション整理に失敗しました');return;}}
  privateTeamCodes={};if(!(await purgeCurrentEventRows())){toast('現在大会データの整理に失敗しました');return;}
  const incoming=normalizeState(payload.state);incoming.eventArchives=state.eventArchives||{};incoming.credentials=state.credentials||freshState().credentials;incoming.locks={operators:{},teams:{}};incoming.meta={...incoming.meta,version:100};
  const roots=['meta','settings','applications','participants','funRunEntries','teams','officialMeasurements','teamMeasurements','adoptions','overrides','locks','notices','awards'];roots.forEach(k=>queueWrite(k,incoming[k]));
  if(supabaseMode){for(const [no,code] of Object.entries(payload.teamCodes||{})){if(code)await setTeamSecret(no,code);}}
  toast('バックアップを復元しました。同期完了を確認してください');
}
// ---------- Admin ----------
function renderAdmin(){
  const passes=computedPasses();document.getElementById('adminTeamCount').textContent=teamList().length;document.getElementById('adminLegCount').textContent=getLegCount();document.getElementById('adminPassCount').textContent=passes.length;
  const pill=document.getElementById('raceStatusPill');pill.textContent=statusLabel();pill.className='status-pill '+(state.meta.raceStatus==='running'?'running':state.meta.raceStatus==='finished'?'finished':'');
  document.getElementById('startRaceBtn').disabled=state.meta.raceStatus!=='before'||hasAnyRaceMeasurement();document.getElementById('finishRaceBtn').disabled=state.meta.raceStatus!=='running';
  renderEventSettings();renderEntryQr();renderFunRunQr();renderApplications();renderFunRunAdmin();renderTeamManagement();renderParticipantRosterAdmin();renderTeamFormationAdmin();renderTeamSetupStatusAdmin();
  renderActualRunnerEditor();renderTeamCodes();renderTimingReview('admin');renderAdminPassLog();renderRawOfficialLog();renderTeamBackupLog();renderNoticeBoardAdmin();renderAwardsAdmin();renderCertificateSettings();renderEventManager();renderSyncStatus();renderProductionChecklist();
}
document.getElementById('createNewEventBtn')?.addEventListener('click',()=>createNewAnnualEvent());
document.getElementById('startRaceBtn').addEventListener('click',()=>{
  if(hasAnyRaceMeasurement()||state.meta.raceStatus!=='before'){toast('既存の大会記録を保護するため再スタートできません。新しい大会を作成してください');return;}
  if(!teamList().length&&!confirm('チーム登録がありません。このまま開始しますか？'))return;
  const notReady=teamList().filter(t=>!isTeamReadyForRace(t));if(notReady.length&&!confirm(`出走準備未完了のチームが${notReady.length}チームあります。\n${notReady.map(t=>`チーム${t.teamNo} ${t.teamName||''}`).join('\n')}\n\nこのまま開始しますか？`))return;
  const ready=productionReadiness();if(!ready.complete&&!confirm(`本番前チェックが ${ready.done}/${ready.items.length} 項目です。未完了項目がありますが、計測を開始しますか？`))return;
  if(!confirm('全チーム一斉スタートとして計測を開始します。開始時刻はこの操作で確定します。よろしいですか？'))return;
  queueWrite('meta',{...state.meta,raceStatus:'running',startAt:syncedNow(),finishAt:null,timingSafetyVersion:1});toast('一斉スタートしました');
});
document.getElementById('finishRaceBtn').addEventListener('click',()=>{if(!confirm('競技を終了しますか？終了すると計測ボタンが無効になります。'+(timingReviewList().length?'\n確認待ちが '+timingReviewList().length+'件あります。終了後に計測管理で確認してください。':'')))return;queueWrite('meta',{...state.meta,raceStatus:'finished',finishAt:syncedNow()});toast('競技終了にしました');});
document.getElementById('saveNoticeBtn').addEventListener('click',()=>{const notice=createNoticeFromForm(); if(!notice)return; queueWrite(`notices/${notice.id}`,notice); queueWrite('meta/notice',notice.body); toast('掲示板に投稿しました'); clearNoticeForm();});
document.getElementById('clearNoticeFormBtn').addEventListener('click',()=>clearNoticeForm());
document.getElementById('saveAccessCodesBtn').addEventListener('click',async()=>{
  if(currentSession?.role!=='admin'||currentScreen!=='admin')return;if(PRACTICE_MODE){toast('練習用コードは固定です。本番用コードは変更されません');return;}hideRoleCodes();
  const a=document.getElementById('newAdminCode').value.trim(),A=document.getElementById('newOpACode').value.trim(),B=document.getElementById('newOpBCode').value.trim(),C=document.getElementById('newOpCCode').value.trim();
  if(a&&!/^\d{4}$/.test(a)){toast('管理者コードは半角数字4桁にしてください');return;}
  if([a,A,B,C].some(code=>code&&weakRolePin(code))){toast('各コードは半角数字4桁（初期コード・同一数字4桁を除く）にしてください');return;}
  if(!a&&!A&&!B&&!C){toast('変更するコードを入力してください');return;}
  if(supabaseMode&&!supabaseReady){toast('Supabaseへ接続してから変更してください');return;}
  if(supabaseMode&&supabaseReady){const {error}=await sb.rpc('ekiden_update_access_codes',{p_admin:a||null,p_a:A||null,p_b:B||null,p_c:C||null});if(error){console.error(error);toast('アクセスコード更新に失敗しました');return;}}
  else {const cred=structuredClone(state.credentials||{adminHash:'',operatorHashes:{}});cred.operatorHashes=cred.operatorHashes||{};if(a)cred.adminHash=await sha256(a);if(A)cred.operatorHashes.A=await sha256(A);if(B)cred.operatorHashes.B=await sha256(B);if(C)cred.operatorHashes.C=await sha256(C);queueWrite('credentials',cred);}
  const changed=!!(a||A||B||C);['newAdminCode','newOpACode','newOpBCode','newOpCCode'].forEach(id=>document.getElementById(id).value='');if(changed){const prod={...(state.settings?.production||{}),codesConfirmed:false,codesConfirmedAt:null};queueWrite('settings',{...(state.settings||{}),production:prod});}toast('アクセスコードを更新しました。再ログインして確認してください');
});
document.getElementById('confirmCodesBtn')?.addEventListener('click',()=>{if(!confirm('管理者・計測係A/B/Cのコードが初期値ではないことを確認しましたか？'))return;const prod={...(state.settings?.production||{}),codesConfirmed:true,codesConfirmedAt:syncedNow()};queueWrite('settings',{...(state.settings||{}),production:prod});toast('本番コード設定済みとして確認しました');});
document.getElementById('exportBackupBtn')?.addEventListener('click',exportBackupJson);
document.getElementById('exportTeamsCsvBtn')?.addEventListener('click',exportTeamsCsv);
document.getElementById('restoreBackupInput')?.addEventListener('change',async e=>{const f=e.target.files?.[0];if(f)await restoreBackupFile(f);e.target.value='';});

function renderTeamCodes(){
  const el=document.getElementById('teamCodeList'),teams=teamList();if(!teams.length){el.innerHTML='<div class="empty-state">チーム未登録</div>';return;}
  el.innerHTML=`<table class="data-table"><thead><tr><th>チーム</th><th>コード</th></tr></thead><tbody>${teams.map(t=>`<tr><td>${teamColorMark(t.teamNo)}${esc(t.teamNo)} ${esc(t.teamName)}</td><td><code>${esc(privateTeamCodes[String(t.teamNo)]||t.accessCode||'未設定')}</code></td></tr>`).join('')}</tbody></table>`;
}
function renderAdminPassLog(){
  const rows=computedPasses().sort((a,b)=>b.officialAt-a.officialAt),el=document.getElementById('adminPassLog');if(!rows.length){el.innerHTML='<div class="empty-state">まだ正式通過記録はありません。</div>';return;}
  el.innerHTML=`<table class="data-table"><thead><tr><th>チーム</th><th>区間</th><th>走者</th><th>正式通過</th><th>区間タイム</th><th>根拠</th><th>状態</th><th>操作</th></tr></thead><tbody>${rows.map(p=>{
    const reason=p.source==='official'?p.usedRows.map(r=>`${r.operator}:${fmtTimeOfDay(r.at)}`).join(' / '):'チーム参考記録';const status=p.source==='team-adopted'?'参考記録採用':p.review?`差 ${p.spread}ms`:`${p.count}名計測`;
    return `<tr><td>${teamColorMark(p.teamNo)}${esc(p.teamNo)} ${esc(p.teamName)}</td><td>${p.leg}/${getLegCount()}</td><td>${esc(runnerFor(p.teamNo,p.leg)?.name||'')}${actualCorrectionsFor(getTeam(p.teamNo))[String(p.leg)]?'<br><span class="estimate-chip">実走者訂正</span>':''}</td><td>${fmtTimeOfDay(p.officialAt)}${p.override?' *':''}</td><td>${fmtClock(lapTime(p))}${lapHasEstimatedPass(p,rows)?'<br><span class="estimate-chip">推定補正</span>':''}</td><td>${esc(reason)}</td><td>${esc(status)}${isEstimatedPass(p.eventId)?'<br><span class="estimate-chip">推定通過時刻</span>':''}</td><td><div class="pass-edit-actions"><button class="text-btn" data-edit-time="${esc(p.eventId)}">時刻修正</button><button class="text-btn" data-estimate-time="${esc(p.eventId)}">推定として修正</button>${p.override?`<button class="text-btn" data-toggle-estimate="${esc(p.eventId)}">${isEstimatedPass(p.eventId)?'推定注記を解除':'推定注記を付ける'}</button>`:''}${isActiveAdjacentProposal(state.overrides?.[p.eventId])&&state.meta?.raceStatus==='finished'?`<button class="text-btn" data-undo-pair="${esc(p.eventId)}">推定案の採用を取消</button>`:''}</div>${p.source==='team-adopted'?` <button class="text-btn" data-unadopt="${esc(p.eventId)}">採用取消</button>`:''}</td></tr>`;
  }).join('')}</tbody></table>`;
  el.querySelectorAll('[data-edit-time]').forEach(b=>b.addEventListener('click',()=>editPassTime(b.dataset.editTime)));
  el.querySelectorAll('[data-estimate-time]').forEach(b=>b.addEventListener('click',()=>editPassTime(b.dataset.estimateTime,true)));
  el.querySelectorAll('[data-toggle-estimate]').forEach(b=>b.addEventListener('click',()=>toggleEstimatedPass(b.dataset.toggleEstimate)));
  el.querySelectorAll('[data-undo-pair]').forEach(b=>b.addEventListener('click',()=>undoAdjacentTimingProposal(b.dataset.undoPair)));
  el.querySelectorAll('[data-unadopt]').forEach(b=>b.addEventListener('click',()=>{const id=b.dataset.unadopt;queueWrite(`adoptions/${id}`,null,true);queueWrite(`overrides/${id}`,null,true);toast('チーム参考記録の採用を取り消しました');}));
}
function exactPassTimeOfDay(ts){return fmtTimeOfDay(ts).split('.')[0]+'.'+String(new Date(ts).getMilliseconds()).padStart(3,'0');}
function editPassTime(eventId,estimated=false){
  if(currentSession?.role!=='admin')return;
  const p=computedPasses().find(x=>x.eventId===eventId);if(!p)return;
  const val=prompt((estimated?'推定補正する':'修正する')+'正式通過時刻を HH:MM:SS.mmm で入力してください。\nこの区間と次の区間のタイムに反映されます。',exactPassTimeOfDay(p.officialAt));if(val==null)return;
  const ts=parseTimeOfDay(val,state.meta.startAt||p.officialAt);if(!ts){toast('時刻形式を確認してください');return;}
  const passes=passesForTeam(p.teamNo),prev=passes.find(x=>x.leg===p.leg-1),next=passes.find(x=>x.leg===p.leg+1);
  if(ts<=(prev?.officialAt??state.meta.startAt??-Infinity)||(next&&ts>=next.officialAt)){toast('前後の正式通過時刻の間で入力してください');return;}
  const old=state.overrides?.[eventId]||{};
  if(estimated&&!confirm('推定補正値として保存します。この通過時刻で計算する当該区間・次区間の個人記録証に注記が付きます。よろしいですか？'))return;
  queueWrite(`overrides/${eventId}`,{...old,officialAt:ts,updatedAt:syncedNow(),estimated:estimated||old.estimated===true});toast(estimated?'推定補正として保存しました':'正式時刻を修正しました');
}
function toggleEstimatedPass(eventId){
  if(currentSession?.role!=='admin')return;
  const old=state.overrides?.[eventId];if(!old||!computedPasses().some(p=>p.eventId===eventId))return;
  const estimated=old.estimated!==true;
  if(!confirm(estimated?'時刻を変更せず、この修正値を推定補正として注記しますか？当該区間と次の区間の記録証に反映されます。':'この推定補正の注記を解除しますか？時刻は変更しません。'))return;
  queueWrite(`overrides/${eventId}`,{...old,estimated,estimateMarkedAt:syncedNow()});toast(estimated?'推定注記を付けました':'推定注記を解除しました');
}
function canEditMeasurement(m){return !!m&&(currentSession?.role==='admin'||(currentSession?.role==='operator'&&m.operator===currentOperator));}
function patchMeasurement(id,patch){
  const m=state.officialMeasurements?.[id];if(!canEditMeasurement(m)){toast('自分が計測した記録のみ修正できます');return false;}
  queueWrite(`officialMeasurements/${id}`,{...m,...patch});return true;
}
function cancelMeasurement(id){
  const m=state.officialMeasurements?.[id];if(!m||m.status==='deleted')return;
  if(patchMeasurement(id,{status:'deleted',manualConfirmed:false,cancelledAt:syncedNow(),cancelledBy:currentSession?.role==='admin'?'admin':currentOperator}))toast('計測を取り消しました（元の記録は保管）');
}
function restoreMeasurement(id){
  const m=state.officialMeasurements?.[id];if(!m||m.status!=='deleted')return;
  if(patchMeasurement(id,{status:'active',manualConfirmed:false,restoredAt:syncedNow()}))toast('計測を復元しました');
}
function moveMeasurement(id,no){
  const m=state.officialMeasurements?.[id],t=getTeam(no);if(!m||m.status==='deleted'||!t||String(m.teamNo)===String(no))return;
  if(!canEditMeasurement(m))return;
  if(!confirm(`記録時刻を保持して、チーム${m.teamNo}からチーム${t.teamNo}「${t.teamName}」へ修正しますか？`))return;
  // The original tap time and original team remain in the audit record.
  const previous=officialGroups(t.teamNo).find(g=>Math.abs(g.at-m.at)<=PASSAGE_WINDOW_MS);
  const leg=previous?Math.max(1,computedPasses(t.teamNo).find(p=>p.eventId===previous.eventId)?.leg||teamProgress(t.teamNo)+1):Math.max(1,computedPasses(t.teamNo).filter(p=>p.at<m.at).length+1);
  if(patchMeasurement(id,{teamNo:String(t.teamNo),teamName:t.teamName,leg,runnerName:(t.runners||[]).find(r=>Number(r.leg)===leg)?.name||'',originalTeamNo:m.originalTeamNo??m.teamNo,originalTeamName:m.originalTeamName??m.teamName,manualConfirmed:false,correctedAt:syncedNow()}))toast('チームを修正しました。時刻はそのままです');
}
function measurementTeamOptions(no){return teamList().map(t=>`<option value="${esc(t.teamNo)}" ${String(t.teamNo)===String(no)?'selected':''}>${esc(t.teamNo)} ${esc(t.teamName)}</option>`).join('');}
function renderRawOfficialLog(){
  const el=document.getElementById('rawOfficialLog'),filter=document.getElementById('rawMeasurementTeamFilter');
  if(filter){const selected=filter.value;const sig=JSON.stringify(teamList().map(t=>[t.teamNo,t.teamName]));if(filter.dataset.sig!==sig){filter.dataset.sig=sig;filter.innerHTML='<option value="">全チーム</option>'+measurementTeamOptions('');filter.value=selected;}}
  const rows=Object.values(state.officialMeasurements||{}).filter(m=>m&&(!filter?.value||String(m.teamNo)===filter.value)).sort((a,b)=>b.at-a.at);
  const signature=JSON.stringify([filter?.value,rows,teamList().map(t=>[t.teamNo,t.teamName]),timingReviewList().map(g=>g.rawIds)]);if(el.dataset.sig===signature)return;el.dataset.sig=signature;
  if(!rows.length){el.innerHTML='<div class="empty-state">運営側の生計測はありません。</div>';return;}
  const pendingIds=new Set(timingReviewList().flatMap(g=>g.rawIds));
  el.innerHTML=`<table class="data-table"><thead><tr><th>時刻</th><th>計測係</th><th>チーム</th><th>状態・操作</th></tr></thead><tbody>${rows.map(m=>`<tr><td>${fmtTimeOfDay(m.at)}</td><td>${esc(m.operator)}</td><td>${m.status==='deleted'?esc(m.teamNo+' '+(m.teamName||'')):`<select class="inline-select" data-raw-team="${esc(m.id)}">${measurementTeamOptions(m.teamNo)}</select>`}</td><td>${m.status==='deleted'?'<span class="status-chip returned">取消済</span> <button class="tiny-btn" data-restore-raw="'+esc(m.id)+'">復元</button>':`<span class="status-chip ${pendingIds.has(m.id)?'pending':'approved'}">${pendingIds.has(m.id)?'確認待ち':'有効'}</span> <button class="tiny-btn" data-save-raw="${esc(m.id)}">変更</button> <button class="tiny-btn red" data-delete-raw="${esc(m.id)}">取消</button>`}${m.originalTeamNo!=null?' <small>元チーム '+esc(m.originalTeamNo)+'</small>':''}</td></tr>`).join('')}</tbody></table>`;
  el.querySelectorAll('[data-save-raw]').forEach(b=>b.addEventListener('click',()=>moveMeasurement(b.dataset.saveRaw,el.querySelector(`[data-raw-team="${CSS.escape(b.dataset.saveRaw)}"]`)?.value)));
  el.querySelectorAll('[data-delete-raw]').forEach(b=>b.addEventListener('click',()=>{if(confirm('この生計測のみ取り消しますか？復元できます。'))cancelMeasurement(b.dataset.deleteRaw);}));
  el.querySelectorAll('[data-restore-raw]').forEach(b=>b.addEventListener('click',()=>{if(confirm('この記録を復元しますか？'))restoreMeasurement(b.dataset.restoreRaw);}));
}
document.getElementById('rawMeasurementTeamFilter')?.addEventListener('change',renderRawOfficialLog);
function confirmTimingGroup(id){
  if(!timingSafetyEnabled())return;
  const g=timingReviewList().find(x=>x.eventId===id);if(!g||g.extra||g.elapsed!=null&&g.elapsed<=0)return;
  const row=g.usedRows?.find(m=>canEditMeasurement(m));if(!row){toast('記録した計測係か管理者が確定してください');return;}
  if(!confirm(`チーム${g.teamNo}・第${g.leg}区間の通過 ${fmtTimeOfDay(g.at)} を確認済みとして確定しますか？`))return;
  if(patchMeasurement(row.id,{manualConfirmed:true,confirmedAt:syncedNow(),confirmedBy:currentSession?.role==='admin'?'admin':currentOperator}))toast('通過記録を確定しました');
}
function editPendingTimingTime(id){
  if(currentSession?.role!=='admin')return;
  const g=timingReviewList().find(x=>x.eventId===id);if(!g)return;
  const input=prompt('通過時刻を HH:MM:SS.cc で入力してください。',fmtTimeOfDay(g.officialAt));if(input==null)return;
  const ts=parseTimeOfDay(input,state.meta.startAt||g.at);if(!ts){toast('時刻形式を確認してください');return;}
  queueWrite(`overrides/${id}`,{...(state.overrides?.[id]||{}),officialAt:ts,updatedAt:syncedNow()});toast('確認待ち通過の時刻を修正しました');
}
function renderTimingReview(kind){
  const el=document.getElementById(kind==='admin'?'adminTimingReview':'operatorTimingReview');if(!el)return;
  const groups=timingReviewList(),signature=JSON.stringify([timingSafetyEnabled(),groups,currentOperator,kind,currentSession?.role]);
  if(el.dataset.sig===signature)return;el.dataset.sig=signature;
  if(!timingSafetyEnabled()){el.innerHTML='<p class="hint">既存大会の計測・順位は従来方式を維持します。新しい大会の一斉スタートから誤作動防止が有効になります。</p>';return;}
  if(!groups.length){el.innerHTML='<p class="hint">確認待ちの通過記録はありません。</p>';return;}
  el.innerHTML=groups.map(g=>{
    const mine=g.usedRows?.find(m=>canEditMeasurement(m)),t=getTeam(g.teamNo);
    const confirmable=mine&&!g.extra&&!(g.elapsed!=null&&g.elapsed<=0);
    return `<div class="timing-review-row"><div><strong>${esc(g.teamNo)} ${esc(t?.teamName||'')}　${fmtTimeOfDay(g.at)}</strong><small>第${g.leg}区間候補 ／ ${esc(g.reason)} ／ ${g.count}人　${g.elapsed!=null?'候補タイム '+fmtClock(g.elapsed):''}</small></div><div class="timing-review-actions">${confirmable?`<button class="tiny-btn green" data-confirm-timing="${esc(g.eventId)}">確認・確定</button>`:''}${kind==='admin'?`<button class="tiny-btn red" data-reject-timing="${esc(g.eventId)}">この通過を取消</button> <button class="tiny-btn" data-time-timing="${esc(g.eventId)}">時刻修正</button>`:mine?`<button class="tiny-btn red" data-cancel-mine="${esc(mine.id)}">自分の計測を取消</button>`:''}</div></div>`;
  }).join('');
  el.querySelectorAll('[data-confirm-timing]').forEach(b=>b.addEventListener('click',()=>confirmTimingGroup(b.dataset.confirmTiming)));
  el.querySelectorAll('[data-cancel-mine]').forEach(b=>b.addEventListener('click',()=>cancelMeasurement(b.dataset.cancelMine)));
  el.querySelectorAll('[data-time-timing]').forEach(b=>b.addEventListener('click',()=>editPendingTimingTime(b.dataset.timeTiming)));
  el.querySelectorAll('[data-reject-timing]').forEach(b=>b.addEventListener('click',()=>{if(currentSession?.role!=='admin')return;const g=timingReviewList().find(x=>x.eventId===b.dataset.rejectTiming);if(!g)return;if(g.source==='team-adopted'){if(confirm('このチーム参考記録の採用を取り消しますか？')){queueWrite(`adoptions/${g.eventId}`,null,true);queueWrite(`overrides/${g.eventId}`,null,true);}return;}if(!confirm('この通過候補の全運営計測を取り消しますか？生計測ログで復元できます。'))return;g.rawIds.forEach(cancelMeasurement);}));
}
function renderTeamBackupLog(){
  const groups=teamList().flatMap(t=>teamGroups(t.teamNo)).sort((a,b)=>b.at-a.at),el=document.getElementById('teamBackupLog');if(!groups.length){el.innerHTML='<div class="empty-state">チーム参考計測はまだありません。</div>';return;}
  el.innerHTML=`<table class="data-table"><thead><tr><th>チーム</th><th>参考時刻</th><th>状態</th><th>操作</th></tr></thead><tbody>${groups.map(g=>{const adopted=!!state.adoptions?.[g.eventId]?.active,matched=isTeamGroupMatched(g);return `<tr><td>${teamColorMark(g.teamNo)}${esc(g.teamNo)} ${esc(getTeam(g.teamNo)?.teamName||'')}</td><td>${fmtTimeOfDay(g.at)}</td><td>${adopted?'正式記録に採用済':matched?'運営記録あり':'未照合'}</td><td>${adopted?`<button class="text-btn" data-backup-unadopt="${esc(g.eventId)}">採用取消</button>`:matched?'—':`<button class="text-btn" data-backup-adopt="${esc(g.eventId)}">正式記録に採用</button>`}</td></tr>`;}).join('')}</tbody></table>`;
  el.querySelectorAll('[data-backup-adopt]').forEach(b=>b.addEventListener('click',()=>{if(confirm('このチーム参考記録を正式記録の補完として採用しますか？')){queueWrite(`adoptions/${b.dataset.backupAdopt}`,{active:true,adoptedAt:syncedNow()});toast('正式記録に採用しました');}}));
  el.querySelectorAll('[data-backup-unadopt]').forEach(b=>b.addEventListener('click',()=>{queueWrite(`adoptions/${b.dataset.backupUnadopt}`,null,true);toast('採用を取り消しました');}));
}

// ---------- CSV temporary entry ----------
document.getElementById('downloadCsvBtn').addEventListener('click',()=>{
  const rows=[['team_no','team_name','team_code','runner_name','sex','age_group','leg'],['1','大豊A','1001','山田 太郎','男','中学生','1'],['1','大豊A','1001','佐藤 花子','女','一般（～29歳）','2']];downloadText('\uFEFF'+rows.map(r=>r.join(',')).join('\r\n'),'ekiden_entry_template_v1.csv','text/csv;charset=utf-8');
});
document.getElementById('csvInput').addEventListener('change',async e=>{const f=e.target.files?.[0];if(!f)return;try{csvPending=parseEntryCsv(await f.text());renderCsvPreview(csvPending);document.getElementById('commitCsvBtn').disabled=!csvPending.valid;}catch(err){csvPending=null;document.getElementById('csvPreview').innerHTML=`<b>読み込みエラー：</b>${esc(err.message)}`;document.getElementById('commitCsvBtn').disabled=true;}});
document.getElementById('commitCsvBtn').addEventListener('click',async()=>{if(!csvPending?.valid)return;if(supabaseMode){for(const t of Object.values(csvPending.teams)){if(!(await setTeamSecret(t.teamNo,t.accessCode)))return;}}queueWrite('teams',csvPending.teams);clearRaceMeasurements();csvPending=null;document.getElementById('commitCsvBtn').disabled=true;toast('チームデータを登録しました');});
function parseEntryCsv(text){
  const lines=parseCsv(text.replace(/^\uFEFF/,''));if(lines.length<2)throw new Error('データ行がありません。');const headers=lines[0].map(x=>x.trim());const req=['team_no','team_name','runner_name','sex','age_group','leg'];req.forEach(h=>{if(!headers.includes(h))throw new Error(`列「${h}」がありません。`);});const idx=Object.fromEntries(headers.map((h,i)=>[h,i]));const hasCode=headers.includes('team_code'),errors=[],rows=[];
  lines.slice(1).filter(r=>r.some(v=>String(v).trim())).forEach((r,n)=>{const row=Object.fromEntries(req.map(h=>[h,(r[idx[h]]??'').trim()]));row.team_code=hasCode?(r[idx.team_code]??'').trim():'';row.team_no=zenToHan(row.team_no);row.leg=zenToHan(row.leg);if(!row.team_no||!row.team_name||!row.runner_name||!row.leg)errors.push(`${n+2}行目：必須項目が空欄です。`);if(/[.#$\/[\]]/.test(row.team_no))errors.push(`${n+2}行目：team_noに使用できない記号があります。`);if(!(Number(row.leg)>=1&&Number(row.leg)<=getLegCount()))errors.push(`${n+2}行目：legは1〜${getLegCount()}で入力してください。`);rows.push(row);});
  const teams={};rows.forEach(r=>{const k=teamKey(r.team_no);if(!teams[k])teams[k]={teamNo:r.team_no,teamName:r.team_name,accessCode:r.team_code||randomNumericCode(),runners:[]};if(r.team_code&&teams[k].accessCode!==r.team_code)errors.push(`チーム${r.team_no}：team_codeが行によって異なります。`);teams[k].runners.push({name:r.runner_name,sex:normalizeSex(r.sex),ageGroup:normalizeAgeGroup(r.age_group,null),leg:Number(r.leg)});});
  Object.values(teams).forEach(t=>{const legs=t.runners.map(r=>r.leg),dup=legs.find((x,i)=>legs.indexOf(x)!==i);if(dup)errors.push(`チーム${t.teamNo}：第${dup}区間が重複しています。`);});return {valid:!errors.length,errors,rows,teams};
}
function zenToHan(s){return String(s).replace(/[０-９]/g,x=>String.fromCharCode(x.charCodeAt(0)-0xFEE0));}
function randomNumericCode(){const a=new Uint32Array(1);crypto.getRandomValues(a);return String(1000+(a[0]%9000));}
function parseCsv(text){const out=[];let row=[],cell='',q=false;for(let i=0;i<text.length;i++){const c=text[i];if(q){if(c==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(c==='"')q=false;else cell+=c;}else{if(c==='"')q=true;else if(c===','){row.push(cell);cell='';}else if(c==='\n'){row.push(cell.replace(/\r$/,''));out.push(row);row=[];cell='';}else cell+=c;}}row.push(cell.replace(/\r$/,''));if(row.some(v=>v!==''))out.push(row);return out;}
function renderCsvPreview(x){const el=document.getElementById('csvPreview');el.classList.remove('empty');if(x.errors.length){el.innerHTML=`<b>${x.errors.length}件のエラー</b><ul>${x.errors.slice(0,10).map(e=>`<li>${esc(e)}</li>`).join('')}</ul>`;return;}el.innerHTML=`<b>登録可能：</b>${Object.keys(x.teams).length}チーム / ${x.rows.length}区間分<br><small>チーム用コードが空欄の場合は4桁で自動発行します。</small>`;}
function clearRaceMeasurements(){queueWrite('officialMeasurements',{});queueWrite('teamMeasurements',{});queueWrite('adoptions',{});queueWrite('overrides',{});queueWrite('meta',{...state.meta,raceStatus:'before',startAt:null,finishAt:null});}

// ---------- Official timer ----------
function operatorTimingTarget(teamNo,now=syncedNow()){
  const leg=teamProgress(teamNo)+1,count=getLegCount();
  if(!timingSafetyEnabled())return {leg,blocked:leg>count,hint:''};
  const groups=officialGroups(teamNo),last=groups.at(-1),recent=last&&now-last.usedRows.at(-1).at>=-1000&&now-last.usedRows.at(-1).at<=PASSAGE_WINDOW_MS;
  const pending=timingSafetyAnalysis(teamNo).pending;
  if(recent){
    const accepted=passesForTeam(teamNo).find(p=>p.eventId===last.eventId);
    const candidate=pending.find(p=>p.eventId===last.eventId);
    const target=accepted?.leg||candidate?.leg||leg;
    if(last.usedRows.some(r=>r.operator===currentOperator))return {leg:target,blocked:true,hint:'自分は計測済み（連打防止）'};
    return {leg:target,blocked:target>count,hint:'同じ通過を計測'};
  }
  return {leg,blocked:leg>count,hint:pending.length?'確認待ち '+pending.length+'件':''};
}
function renderTimer(){
  document.getElementById('operatorLabel').textContent=`計測係 ${currentOperator||'-'}`;document.getElementById('racePhaseLabel').textContent=statusLabel();
  document.getElementById('timerNote').textContent=state.meta.raceStatus==='running'?(timingSafetyEnabled()?'1人目は確認待ち。2人以上で通常の通過は確定します。短すぎるタイムは確認が必要です。誤入力は下の最近の計測からすぐ修正できます。':'接近するチームを声かけで押し分けてください。複数人の計測値は自動統合されます。'):state.meta.raceStatus==='finished'?'競技は終了しています。':'管理者が一斉スタートを押すと計測できます。';
  const wrap=document.getElementById('teamButtons'),teams=teamList().filter(isTeamReadyForRace),keys=JSON.stringify(teams.map(t=>String(t.teamNo)));
  if(wrap.dataset.keys!==keys){wrap.dataset.keys=keys;wrap.innerHTML=teams.length?teams.map(t=>`<button type="button" class="team-btn" data-team="${esc(t.teamNo)}"><strong></strong><span class="team-name"></span><span class="leg"></span><span class="runner"></span><small class="timer-team-hint"></small></button>`).join(''):'<div class="empty-state" style="grid-column:1/-1">出走準備完了のチームがありません。</div>';wrap.querySelectorAll('[data-team]').forEach(b=>b.addEventListener('click',()=>recordOfficialMeasurement(b.dataset.team)));}
  teams.forEach(t=>{const b=wrap.querySelector(`[data-team="${CSS.escape(String(t.teamNo))}"]`),target=operatorTimingTarget(t.teamNo),leg=target.leg,count=getLegCount(),runner=(t.runners||[]).find(r=>Number(r.leg)===leg);if(!b)return;b.classList.toggle('finished',leg>count);b.style.setProperty('--team-color',teamColor(t.teamNo));b.style.setProperty('--team-ink',teamInk(t.teamNo));b.disabled=state.meta.raceStatus!=='running'||target.blocked;
    b.querySelector('strong').textContent=t.teamNo;b.querySelector('.team-name').textContent=t.teamName;b.querySelector('.leg').textContent=leg>count?'完走':legLabel(leg);b.querySelector('.runner').textContent=leg>count?'—':runner?.name||'走者未登録';b.querySelector('.timer-team-hint').textContent=target.hint;
  });
  renderTimingReview('operator');renderTimerLog();
}
function recordOfficialMeasurement(teamNo){
  if(state.meta.raceStatus!=='running'||!currentOperator)return;
  const t=getTeam(teamNo);if(!t)return;
  const at=syncedNow(),target=operatorTimingTarget(teamNo,at),leg=target.leg;
  if(target.blocked||leg>getLegCount()){toast('この通過は計測済みです');return;}
  const runner=(t.runners||[]).find(r=>Number(r.leg)===leg);
  const id=makeId('om'),rec={id,teamNo:String(t.teamNo),teamName:t.teamName,leg,runnerName:runner?.name||'',operator:currentOperator,at,localAt:Date.now(),deviceId:DEVICE_ID,status:'active'};
  queueWrite(`officialMeasurements/${id}`,rec);toast(`${t.teamName} ${runner?.name?'／'+runner.name:''} を記録`);
}
function renderTimerLog(){
  const all=Object.values(state.officialMeasurements||{}).filter(m=>m&&m.operator===currentOperator).sort((a,b)=>b.at-a.at);
  const mine=all.slice(0,10),active=all.filter(m=>m.status!=='deleted');document.getElementById('operatorRecordCount').textContent=`${active.length}件`;document.getElementById('undoBtn').disabled=!active.length;
  const el=document.getElementById('timerLog'),signature=JSON.stringify([mine,teamList().map(t=>[t.teamNo,t.teamName])]);if(el.dataset.sig===signature)return;el.dataset.sig=signature;
  el.innerHTML=mine.length?`<div class="log-list">${mine.map(m=>`<div class="timer-correction-row"><div class="log-item"><span class="log-time">${fmtTimeOfDay(m.at)}</span><span>${esc(m.teamName)}${m.runnerName?`<small class="log-runner">${esc(m.runnerName)}</small>`:''}</span><span class="measure-badge">${esc(m.operator)}</span></div><div class="timer-correction-actions">${m.status==='deleted'?`<span>取消済</span><button class="tiny-btn" data-op-restore="${esc(m.id)}">復元</button>`:`<select aria-label="修正先チーム" data-op-team="${esc(m.id)}">${measurementTeamOptions(m.teamNo)}</select><button class="tiny-btn" data-op-move="${esc(m.id)}">チーム修正</button><button class="tiny-btn red" data-op-cancel="${esc(m.id)}">取消</button>`}</div></div>`).join('')}</div>`:'<div class="empty-state">まだ記録がありません。</div>';
  el.querySelectorAll('[data-op-cancel]').forEach(b=>b.addEventListener('click',()=>cancelMeasurement(b.dataset.opCancel)));
  el.querySelectorAll('[data-op-restore]').forEach(b=>b.addEventListener('click',()=>restoreMeasurement(b.dataset.opRestore)));
  el.querySelectorAll('[data-op-move]').forEach(b=>b.addEventListener('click',()=>moveMeasurement(b.dataset.opMove,el.querySelector(`[data-op-team="${CSS.escape(b.dataset.opMove)}"]`)?.value)));
}
document.getElementById('undoBtn').addEventListener('click',()=>{const last=activeOfficialMeasurements().filter(m=>m.operator===currentOperator).at(-1);if(last)cancelMeasurement(last.id);});
document.getElementById('timerLogoutBtn').addEventListener('click',async()=>{await releaseCurrentLock();go('top');});

// ---------- Team backup timer ----------
function renderTeamTimer(){
  const t=getTeam(currentTeamNo);if(!t){document.getElementById('teamTimerName').textContent='未登録';return;}const teamHeader=document.querySelector('#screen-team-timer .timer-header-card'),teamPass=document.getElementById('teamPassBtn');if(teamHeader){teamHeader.style.setProperty('--team-color',teamColor(t.teamNo));teamHeader.style.setProperty('--team-ink',teamInk(t.teamNo));}if(teamPass){teamPass.style.setProperty('--team-color',teamColor(t.teamNo));teamPass.style.setProperty('--team-ink',teamInk(t.teamNo));}document.getElementById('teamTimerNo').textContent=`チーム ${t.teamNo}`;document.getElementById('teamTimerName').textContent=t.teamName;const groups=teamGroups(t.teamNo);const next=groups.length+1,count=getLegCount();document.getElementById('teamPassLeg').textContent=next>count?'FINISH':legLabel(next);document.getElementById('teamPassBtn').disabled=state.meta.raceStatus!=='running'||next>count;document.getElementById('teamTimerNote').textContent=state.meta.raceStatus==='running'?'自チームの選手が計測地点を通過した瞬間に押してください。':state.meta.raceStatus==='finished'?'競技は終了しています。':'管理者が一斉スタートを押すと計測できます。';document.getElementById('teamRecordCount').textContent=`${groups.length}件`;document.getElementById('teamTimerLog').innerHTML=groups.length?`<div class="log-list">${groups.slice().reverse().slice(0,getLegCount()).map((g,i)=>`<div class="log-item"><span class="log-time">${fmtTimeOfDay(g.at)}</span><span>${esc(t.teamName)}</span><span class="measure-badge">参考</span></div>`).join('')}</div>`:'<div class="empty-state">まだ参考記録がありません。</div>';document.getElementById('teamUndoBtn').disabled=!groups.length;
}
document.getElementById('teamPassBtn').addEventListener('click',()=>{const t=getTeam(currentTeamNo);if(!t||state.meta.raceStatus!=='running')return;const id=makeId('tm'),rec={id,teamNo:String(t.teamNo),teamName:t.teamName,at:syncedNow(),localAt:Date.now(),deviceId:DEVICE_ID,status:'active'};queueWrite(`teamMeasurements/${teamKey(t.teamNo)}/${id}`,rec);toast('チーム参考タイムを記録しました');});
document.getElementById('teamUndoBtn').addEventListener('click',()=>{const rows=activeTeamMeasurements(currentTeamNo).sort((a,b)=>b.at-a.at);const last=rows[0];if(!last)return;queueWrite(`teamMeasurements/${teamKey(currentTeamNo)}/${last.id}`,null,true);toast('直前の参考記録を取り消しました');});
document.getElementById('teamLogoutBtn').addEventListener('click',async()=>{await releaseCurrentLock();go('top');});

// ---------- Participant ----------
function renderParticipant(){
  renderParticipantNotices();renderParticipantFormalResults();
  const ranking=teamList().filter(isTeamReadyForRace).map(t=>({team:t,legs:teamProgress(t.teamNo),total:teamTotal(t.teamNo),passes:passesForTeam(t.teamNo)})).sort((a,b)=>b.legs-a.legs||((a.total??Infinity)-(b.total??Infinity))||naturalCompare(a.team.teamNo,b.team.teamNo));
  const el=document.getElementById('participantTeamList'); if(!el)return;
  if(!ranking.length){updateParticipantDisclosureList(el,'<div class="empty-state">出走準備完了のチームはまだありません。</div>');return;}
  updateParticipantDisclosureList(el,ranking.map((r,i)=>{
    const progress=r.legs===0?'未通過':r.legs>=getLegCount()?'FINISH':`第${r.legs}区間`;
    const records=r.passes.length?r.passes.map(p=>{const runner=runnerFor(p.teamNo,p.leg)||{};return `<div class="team-record-row"><span class="record-leg">${esc(legLabel(p.leg))}</span><span class="record-runner">${esc(runner.name||'走者未登録')}</span><span class="record-lap">${fmtClock(lapTime(p))}</span><span class="record-total">累積 ${state.meta.startAt?fmtClock(p.officialAt-state.meta.startAt):'--:--'}</span></div>`;}).join(''):'<div class="team-record-empty">まだ通過記録はありません。</div>';
    return `<details data-disclosure-id="${esc(r.team.teamNo)}" class="participant-team-item" style="--team-color:${teamColor(r.team.teamNo)}"><summary><div class="team-rank-badge">${i+1}<small>位</small></div><div class="team-summary-name"><strong>${teamColorMark(r.team.teamNo)}${esc(r.team.teamName)}</strong><span>チーム ${esc(r.team.teamNo)}</span></div><div class="team-summary-progress"><span>${progress}</span><strong>${r.total!=null?fmtClock(r.total):'--:--'}</strong></div><b class="disclosure-mark">＋</b></summary><div class="team-record-body">${records}</div></details>`;
  }).join(''));
}


document.getElementById('teamDetailBackBtn')?.addEventListener('click',backFromTeamDetail);
document.getElementById('teamDetailBackBtnBottom')?.addEventListener('click',backFromTeamDetail);
document.getElementById('saveTeamDetailBtn')?.addEventListener('click',saveTeamDetail);
document.getElementById('saveTeamDetailBtnBottom')?.addEventListener('click',saveTeamDetail);

// Certificate settings / template controls
RECORD_RANK_FIELDS.forEach(f=>document.getElementById(`recordRank-${f.key}`)?.addEventListener('change',editRecordRankSettings));
document.getElementById('saveRecordRankSettingsBtn')?.addEventListener('click',saveRecordRankSettings);
document.getElementById('recordVideoEnabled')?.addEventListener('change',editRecordVideoSettings);
['recordVideoUrl','recordVideoCaption'].forEach(id=>document.getElementById(id)?.addEventListener('input',editRecordVideoSettings));
document.getElementById('previewRecordVideoQrBtn')?.addEventListener('click',previewRecordVideoQr);
const saveCertBtn=document.getElementById('saveCertificateSettingsBtn');
if(saveCertBtn)saveCertBtn.addEventListener('click',()=>{saveCertificateConfig({organizerName:document.getElementById('certificateOrganizerName')?.value.trim()||'',issuerName:document.getElementById('certificateIssuerName')?.value.trim()||'大会実行委員長',sealMode:document.getElementById('certificateSealMode')?.value||'text',sealText:document.getElementById('certificateSealText')?.value.trim()||'大豊学園'});toast('証書設定を保存しました');});
document.getElementById('certificateSealUpload')?.addEventListener('change',e=>{const f=e.target.files?.[0];if(f)uploadCertificateAsset('seal',f);e.target.value='';});
document.getElementById('clearCertificateSealBtn')?.addEventListener('click',()=>{certificateResolvedUrls.seal='';saveCertificateConfig({sealImagePath:'',sealMode:'text'});toast('印画像を解除し、文字印へ戻しました');});
document.querySelectorAll('[data-download-cert-template]').forEach(b=>b.addEventListener('click',()=>downloadCertificateTemplate(b.dataset.downloadCertTemplate)));
document.querySelectorAll('[data-download-cert-guide]').forEach(b=>b.addEventListener('click',()=>downloadCertificateGuide(b.dataset.downloadCertGuide)));
document.querySelectorAll('[data-upload-cert-template]').forEach(inp=>inp.addEventListener('change',e=>{const f=e.target.files?.[0];if(f)uploadCertificateAsset(inp.dataset.uploadCertTemplate,f);e.target.value='';}));
document.querySelectorAll('[data-reset-cert-template]').forEach(b=>b.addEventListener('click',()=>{certificateResolvedUrls[b.dataset.resetCertTemplate]='';saveCertificateConfig({templates:{[b.dataset.resetCertTemplate]:''}});toast('標準テンプレートへ戻しました');}));
document.querySelectorAll('[data-preview-cert]').forEach(b=>b.addEventListener('click',()=>previewCertificate(b.dataset.previewCert)));
document.getElementById('printAwardCertificatesBtn')?.addEventListener('click',printAwardCertificates);
document.getElementById('printTeamRecordCertificatesBtn')?.addEventListener('click',printTeamRecordCertificates);
document.getElementById('printRecordCertificatesBtn')?.addEventListener('click',printRecordCertificates);
document.getElementById('printFunRunCertificatesBtn')?.addEventListener('click',()=>printFunRunCertificates(false));

// Legacy production dummy cleanup: snapshot review, explicit selection, atomic server commit.
const CLEANUP_ROOTS=new Set(['meta','settings','awards','teams','participants','applications','funRunEntries','officialMeasurements','teamMeasurements','adoptions','overrides','locks']);
let legacyCleanupReview=null,legacyCleanupBusy=false;
function cleanupEntries(obj){return Object.entries(obj||{}).filter(([,v])=>v&&typeof v==='object');}
function legacyDemoApplication(row){return row?.isDemo===true||['開発用ダミー申込','開発用ダミーデータです。'].includes(row?.notes);}
function legacyDemoTeam(row,source){
  if(row?.isDemo===true||legacyDemoApplication(source.applications?.[row?.sourceApplicationId]))return true;
  const names=['大豊A','大杉A','豊永A','清流A','北山A','南風A','桜丘A','みどりA','希望A','つばさA','大豊B','大杉B'];
  const runners=row?.runners||[];
  return names[Number(row?.teamNo)-1]===row?.teamName&&runners.length>0&&runners.every(r=>r.name==='選手'+Number(r.leg));
}
function legacyDemoFunRun(row){
  return row?.isDemo===true||row?.source==='admin'&&!row.guardian&&!row.phone&&!row.notes&&[['大豊 はな','未就学','mouse'],['大杉 そら','未就学','kangaroo'],['豊永 りく','未就学','panda'],['清流 ゆい','小学生','dolphin']].some(([n,c,a])=>row.name===n&&row.category===c&&row.animal===a);
}
function isGeneratedDemoMeasurement(id,m){return m?.isDemo===true||m?.deviceId==='demo-results'||/^demo_\d+_\d+_\d+$/.test(String(m?.id||id));}
function buildLegacyCleanupPlan(snapshot,selection){
  const next=structuredClone(snapshot),deletedTeams=new Set(selection.deleteTeams||[]),clearTeams=new Set([...(selection.clearTeams||[]),...deletedTeams]),deleteApps=new Set(selection.applications||[]),deletePeople=new Set(selection.participants||[]),deleteFun=new Set(selection.funRunEntries||[]);
  const teamNos=new Set(cleanupEntries(snapshot.teams).map(([,t])=>String(t.teamNo)));
  if([...clearTeams].some(no=>!teamNos.has(no)))throw new Error('選択したチームが変更されています。再確認してください。');
  const keptTeams=cleanupEntries(snapshot.teams).filter(([,t])=>!deletedTeams.has(String(t.teamNo)));
  for(const [id,a] of cleanupEntries(snapshot.applications)){
    if(deleteApps.has(id)&&keptTeams.some(([,t])=>String(t.sourceApplicationId||'')===id||String(a.issuedTeamNo||'')===String(t.teamNo)))throw new Error('削除する申込に残すチームがひも付いています。チームの扱いも確認してください。');
  }
  for(const [id,m] of cleanupEntries(snapshot.participants)){
    if(deletePeople.has(id)&&(keptTeams.some(([,t])=>String(m.teamNo||'')===String(t.teamNo)||(t.members||[]).some(x=>String(x.id)===id)||(t.runners||[]).some(x=>String(x.participantId||'')===id))))throw new Error('削除する参加者が残すチームに所属しています。所属を確認してください。');
  }
  let official=0,reference=0,corrections=0,detached=0,returned=0;
  const affectedIds=new Set(),selectedOfficial=new Set(selection.selectedOfficial||[]),selectedReferences=new Set(selection.selectedReferences||[]);
  for(const [id,m] of cleanupEntries(next.officialMeasurements)){
    if(clearTeams.has(String(m.teamNo))||selectedOfficial.has(id)||selection.generated&&isGeneratedDemoMeasurement(id,m)){
      delete next.officialMeasurements[id];official++;affectedIds.add('off_'+id);if(m.id)affectedIds.add('off_'+m.id);
    }
  }
  for(const [bucket,rows] of cleanupEntries(next.teamMeasurements)){
    for(const [id,m] of cleanupEntries(rows)){
      if(clearTeams.has(String(m.teamNo??bucket))||clearTeams.has(String(bucket))||selectedReferences.has(JSON.stringify([bucket,id]))){
        delete rows[id];reference++;affectedIds.add('team_'+id);if(m.id)affectedIds.add('team_'+m.id);
      }
    }
    if(!Object.keys(rows).length)delete next.teamMeasurements[bucket];
  }
  for(const root of ['adoptions','overrides'])for(const id of affectedIds){if(Object.prototype.hasOwnProperty.call(next[root]||{},id)){delete next[root][id];corrections++;}}
  for(const [key,t] of cleanupEntries(next.teams))if(deletedTeams.has(String(t.teamNo)))delete next.teams[key];
  for(const [id,a] of cleanupEntries(next.applications)){
    if(deleteApps.has(id)){delete next.applications[id];continue;}
    const linked=cleanupEntries(snapshot.teams).some(([,t])=>deletedTeams.has(String(t.teamNo))&&String(t.sourceApplicationId||'')===id);
    if(linked||deletedTeams.has(String(a.issuedTeamNo||''))){next.applications[id]={...a,status:'pending',issuedTeamNo:null,issuedAccessCode:null,approvedAt:null};returned++;}
  }
  for(const [id,m] of cleanupEntries(next.participants)){
    if(deletePeople.has(id)){delete next.participants[id];continue;}
    if(deletedTeams.has(String(m.teamNo||''))){next.participants[id]={...m,teamNo:''};detached++;}
  }
  for(const id of deleteFun)delete next.funRunEntries[id];
  for(const key of Object.keys(next.locks?.teams||{}))if(deletedTeams.has(String(key)))delete next.locks.teams[key];
  const remaining=cleanupEntries(next.officialMeasurements).length+cleanupEntries(next.teamMeasurements).reduce((n,[,rows])=>n+cleanupEntries(rows).length,0);
  const reset=selection.resetClock&&remaining===0&&(snapshot.meta.raceStatus!=='before'||snapshot.meta.startAt!=null||snapshot.meta.finishAt!=null||snapshot.awards.formalResultsPublished||snapshot.awards.individualAwardsPublished);
  if(reset){next.meta={...next.meta,raceStatus:'before',startAt:null,finishAt:null};next.awards={...next.awards,formalResultsPublished:false,individualAwardsPublished:false};}
  const replacements={};for(const root of ['teams','participants','applications','funRunEntries','officialMeasurements','teamMeasurements','adoptions','overrides','locks','meta','awards'])if(JSON.stringify(snapshot[root])!==JSON.stringify(next[root]))replacements[root]=next[root];
  return {next,replacements,removedTeamNos:[...deletedTeams],counts:{teams:deletedTeams.size,applications:deleteApps.size,participants:deletePeople.size,funRun:deleteFun.size,official,reference,corrections,detached,returned,remaining,reset:!!reset}};
}
async function loadLegacyCleanupReview(){
  if(PRACTICE_MODE||currentSession?.role!=='admin'||legacyCleanupBusy)return;
  if(window.EKIDEN_SUPABASE_CONFIG?.url&&(!supabaseMode||!supabaseConnected||!sb)){toast('本番のSupabaseがONLINEの状態で確認してください');return;}
  if(pendingQueue.length||teamManagementDirty){toast('未送信データの同期とチーム変更の保存を完了してください');return;}
  legacyCleanupBusy=true;
  try{
    const rows=[];
    if(supabaseMode){
      for(let offset=0;;offset+=500){const {data,error}=await sb.from('ekiden_kv').select('path,value').order('path').range(offset,offset+499);if(error||!Array.isArray(data))throw error||new Error('データ取得失敗');rows.push(...data);if(data.length<500)break;}
    }
    if(currentSession?.role!=='admin'||pendingQueue.length||teamManagementDirty)throw new Error('管理者の状態が変わりました。再確認してください。');
    const snapshot=supabaseMode?stateFromRows(rows,false):structuredClone(state);
    if(snapshot.meta.raceStatus==='running')throw new Error('競技が計測中です。全端末で計測を終了してから「競技終了」を行い、再確認してください。');
    legacyCleanupReview={snapshot,expected:Object.fromEntries(rows.filter(r=>CLEANUP_ROOTS.has(r.path.split('/')[0])).map(r=>[r.path,r.value])),eventId:String(snapshot.meta.eventId||'legacy-current')};
    renderLegacyCleanupReview();
  }catch(e){legacyCleanupReview=null;document.getElementById('legacyCleanupList').innerHTML='';document.getElementById('legacyCleanupSummary').textContent='';toast(e.message||'確認に失敗しました');}
  finally{legacyCleanupBusy=false;if(legacyCleanupReview)updateCleanupSummary();}
}
function renderLegacyCleanupReview(){
  if(!legacyCleanupReview)return;
  const data=legacyCleanupReview.snapshot,el=document.getElementById('legacyCleanupList');
  const teams=cleanupEntries(data.teams).sort((a,b)=>naturalCompare(a[1].teamNo,b[1].teamNo));
  const official=cleanupEntries(data.officialMeasurements),references=cleanupEntries(data.teamMeasurements).flatMap(([,v])=>cleanupEntries(v));
  const tag=hint=>hint?'<span class="cleanup-candidate">ダミー候補</span>':'';
  const items=(root,label,render,candidate)=>'<details class="cleanup-group"><summary>'+label+'（'+cleanupEntries(data[root]).length+'件）</summary><button type="button" class="tiny-btn" data-cleanup-all="'+root+'">この一覧をすべて選択</button><div class="cleanup-rows">'+cleanupEntries(data[root]).map(([id,r])=>'<label class="cleanup-row"><input type="checkbox" data-cleanup-kind="'+root+'" value="'+esc(id)+'" data-candidate="'+(candidate(r)?'1':'0')+'"><span>'+render(r)+tag(candidate(r))+'</span></label>').join('')+'</div></details>';
  el.innerHTML='<p class="hint"><b>'+esc(data.settings.eventName||'大会')+'</b>　現在の登録を確認してください。候補表示だけでは削除されません。</p>'+
    '<details class="cleanup-group" open><summary>駅伝チーム（'+teams.length+'件）</summary><div class="cleanup-rows">'+teams.map(([,t])=>{
      const no=String(t.teamNo),n=official.filter(([,m])=>String(m.teamNo)===no).length,ref=references.filter(([,m])=>String(m.teamNo)===no).length,hint=legacyDemoTeam(t,data);
      return '<div class="cleanup-team"><div><strong>'+esc(no)+' '+esc(t.teamName||'名称未設定')+'</strong> '+tag(hint)+'<small>運営計測 '+n+'件 ／ 参考計測 '+ref+'件</small></div><select aria-label="'+esc(no)+'の削除対象" data-cleanup-team="'+esc(no)+'" data-candidate="'+(hint?'1':'0')+'"><option value="">残す</option><option value="records">記録だけ削除</option><option value="team">チームと記録を削除</option></select></div>';
    }).join('')+'</div></details>'+
    items('participants','参加者名簿',r=>'<strong>'+esc(r.name||'氏名未設定')+'</strong> <small>所属 '+esc(r.teamNo||'未所属')+'</small>',r=>r.isDemo===true)+
    items('applications','駅伝申込',r=>'<strong>'+esc(r.teamName||'名称未設定')+'</strong> <small>'+esc(r.receiptNo||'')+'</small>',legacyDemoApplication)+
    items('funRunEntries','ファンラン受付',r=>'<strong>'+esc(r.name||'氏名未設定')+'</strong> <small>'+esc(r.receiptNo||'')+'</small>',legacyDemoFunRun)+
    '<details class="cleanup-group"><summary>個別の運営計測（'+official.length+'件）</summary><div class="cleanup-rows">'+official.map(([id,m])=>'<label class="cleanup-row"><input type="checkbox" data-cleanup-official value="'+esc(id)+'"><span>'+esc(m.teamNo||'')+' '+esc(m.teamName||'')+' ／ '+esc(fmtTimeOfDay(m.at))+' ／ 計測'+esc(m.operator||'')+' '+esc(m.runnerName||'')+tag(isGeneratedDemoMeasurement(id,m))+'</span></label>').join('')+'</div></details>'+
    '<details class="cleanup-group"><summary>個別の参考計測（'+references.length+'件）</summary><div class="cleanup-rows">'+cleanupEntries(data.teamMeasurements).flatMap(([bucket,rows])=>cleanupEntries(rows).map(([id,m])=>'<label class="cleanup-row"><input type="checkbox" data-cleanup-reference value="'+esc(JSON.stringify([bucket,id]))+'"><span>'+esc(m.teamNo||bucket)+' '+esc(m.teamName||'')+' ／ '+esc(fmtTimeOfDay(m.at))+'</span></label>')).join('')+'</div></details>'+
    '<label class="cleanup-row"><input id="cleanupGenerated" type="checkbox"> <span>旧「ダミー正式結果を生成」で作られた運営計測だけ削除（'+official.filter(([id,m])=>isGeneratedDemoMeasurement(id,m)).length+'件）</span></label>'+
    '<label class="cleanup-row"><input id="cleanupResetClock" type="checkbox" checked> <span>残る計測が0件の場合のみ、スタート・終了時刻を開始前へ戻し、結果公開を解除する</span></label>'+
    '<div class="action-row wrap"><button class="secondary-btn" type="button" id="chooseCleanupCandidates">ダミー候補を選択</button><button class="secondary-btn" type="button" id="clearCleanupSelection">選択解除</button></div>';
  el.querySelectorAll('input,select').forEach(x=>x.addEventListener('change',updateCleanupSummary));
  el.querySelectorAll('[data-cleanup-all]').forEach(b=>b.addEventListener('click',()=>{if(!confirm('この一覧のすべてがダミーデータであることを確認しましたか？'))return;el.querySelectorAll('[data-cleanup-kind="'+b.dataset.cleanupAll+'"]').forEach(x=>x.checked=true);updateCleanupSummary();}));
  document.getElementById('chooseCleanupCandidates').addEventListener('click',()=>{el.querySelectorAll('[data-cleanup-team][data-candidate="1"]').forEach(x=>x.value='team');el.querySelectorAll('[data-cleanup-kind][data-candidate="1"]').forEach(x=>x.checked=true);updateCleanupSummary();});
  document.getElementById('clearCleanupSelection').addEventListener('click',()=>{el.querySelectorAll('[data-cleanup-team]').forEach(x=>x.value='');el.querySelectorAll('[data-cleanup-kind],[data-cleanup-official],[data-cleanup-reference],#cleanupGenerated').forEach(x=>x.checked=false);updateCleanupSummary();});
  updateCleanupSummary();
}
function getCleanupSelection(){
  const el=document.getElementById('legacyCleanupList'),selects=[...el.querySelectorAll('[data-cleanup-team]')];
  return {selectedOfficial:[...el.querySelectorAll('[data-cleanup-official]:checked')].map(x=>x.value),selectedReferences:[...el.querySelectorAll('[data-cleanup-reference]:checked')].map(x=>x.value),deleteTeams:selects.filter(x=>x.value==='team').map(x=>x.dataset.cleanupTeam),clearTeams:selects.filter(x=>x.value==='records').map(x=>x.dataset.cleanupTeam),...Object.fromEntries(['participants','applications','funRunEntries'].map(k=>[k,[...el.querySelectorAll('[data-cleanup-kind="'+k+'"]:checked')].map(x=>x.value)])),generated:!!document.getElementById('cleanupGenerated')?.checked,resetClock:!!document.getElementById('cleanupResetClock')?.checked};
}
function cleanupSummaryText(c){
  return 'チーム '+c.teams+'件、運営計測 '+c.official+'件、参考計測 '+c.reference+'件、修正・採用 '+c.corrections+'件、名簿 '+c.participants+'人、申込 '+c.applications+'件、ファンラン '+c.funRun+'件を削除。残す計測 '+c.remaining+'件。残す参加者の所属解除 '+c.detached+'人、残す申込の未確認戻し '+c.returned+'件。'+(c.reset?'計測時計・公開状態を開始前に戻します。':'大会の計測時計は変更しません。');
}
function updateCleanupSummary(){
  const box=document.getElementById('legacyCleanupSummary'),btn=document.getElementById('executeLegacyCleanupBtn');btn.disabled=true;
  if(!legacyCleanupReview){box.textContent='';return;}
  try{const plan=buildLegacyCleanupPlan(legacyCleanupReview.snapshot,getCleanupSelection());box.textContent=cleanupSummaryText(plan.counts);btn.disabled=!Object.keys(plan.replacements).length||legacyCleanupBusy;}
  catch(e){box.textContent=e.message;}
}
async function executeLegacyCleanup(){
  if(PRACTICE_MODE||currentSession?.role!=='admin'||!legacyCleanupReview||legacyCleanupBusy)return;
  if(pendingQueue.length||state.meta.raceStatus==='running'||currentEventId()!==legacyCleanupReview.eventId||teamManagementDirty){toast('計測終了・未送信0件・チーム変更保存を確認し、対象を再確認してください');return;}
  let plan;try{plan=buildLegacyCleanupPlan(legacyCleanupReview.snapshot,getCleanupSelection());}catch(e){toast(e.message);return;}
  if(!Object.keys(plan.replacements).length){toast('削除対象がありません');return;}
  if(!confirm(cleanupSummaryText(plan.counts)+'\n\n選択対象がダミーであること、全ての計測端末で送信が完了しログアウトしたことを確認してください。本番の大会設定・過去大会は残します。'))return;
  if(prompt('実行する場合は「ダミー削除」と入力してください。')!=='ダミー削除')return;
  legacyCleanupBusy=true;document.getElementById('executeLegacyCleanupBtn').disabled=true;
  try{
    if(supabaseMode){
      if(!supabaseConnected||!sb)throw new Error('Supabaseへ再接続してください');
      const {data:codes,error:codeError}=await sb.rpc('ekiden_list_team_codes');if(codeError)throw codeError;
      if(currentSession?.role!=='admin'||!legacyCleanupReview||pendingQueue.length||state.meta.raceStatus==='running'||currentEventId()!==legacyCleanupReview.eventId)throw new Error('大会の状態が変わりました。再確認してください。');
      const backup=structuredClone(legacyCleanupReview.snapshot);delete backup.credentials;delete backup.eventArchives;backup.locks={operators:{},teams:{}};
      downloadText(JSON.stringify({schema:'otoyo-ekiden-timer-backup',mode:'production',version:1,appVersion:APP_VERSION,exportedAt:new Date().toISOString(),eventId:legacyCleanupReview.eventId,eventName:backup.settings.eventName,state:backup,teamCodes:Object.fromEntries((codes||[]).map(r=>[String(r.team_no),String(r.access_code||'')]))},null,2),'ekiden_before_dummy_cleanup_'+Date.now()+'.json','application/json;charset=utf-8');
      const edits=plan.replacements;
      const {data,error}=await sb.rpc('ekiden_cleanup_demo_v116',{p_expected:legacyCleanupReview.expected,p_replacements:edits,p_removed_team_nos:plan.removedTeamNos});
      if(error||data!==true)throw new Error(error?.message||'削除に失敗しました。追加SQLを確認してください。');
      await refreshRemoteState();await loadPrivateTeamCodes();
    }else{
      if(window.EKIDEN_SUPABASE_CONFIG?.url)throw new Error('本番Supabase未接続です');
      for(const root of CLEANUP_ROOTS)if(JSON.stringify(state[root])!==JSON.stringify(legacyCleanupReview.snapshot[root]))throw new Error('データが変わりました。対象を再確認してください。');
      downloadText(JSON.stringify({schema:'otoyo-ekiden-timer-backup',mode:'production',version:1,eventName:state.settings.eventName,state:safeBackupState(),teamCodes:{}},null,2),'ekiden_before_dummy_cleanup_'+Date.now()+'.json','application/json;charset=utf-8');
      state=plan.next;saveLocalSnapshot();renderCurrent();
    }
    legacyCleanupReview=null;document.getElementById('legacyCleanupList').innerHTML='';document.getElementById('legacyCleanupSummary').textContent='指定したダミーデータの削除が完了しました。大会設定は保持しました。';toast('指定したデータのみ削除しました');
  }catch(e){console.error(e);legacyCleanupReview=null;document.getElementById('legacyCleanupList').innerHTML='';document.getElementById('legacyCleanupSummary').textContent='削除を完了できませんでした。対象を再確認してください：'+(e.message||'通信エラー');toast('削除を完了できませんでした。確認してください');}
  finally{legacyCleanupBusy=false;}
}
document.getElementById('reviewLegacyCleanupBtn')?.addEventListener('click',loadLegacyCleanupReview);
document.getElementById('executeLegacyCleanupBtn')?.addEventListener('click',executeLegacyCleanup);

// ---------- Demo / reset / export ----------
const demoNames=['大豊A','大杉A','豊永A','清流A','北山A','南風A','桜丘A','みどりA','希望A','つばさA','大豊B','大杉B'];
function demoTeams(){const obj={};demoNames.forEach((name,i)=>{const no=String(i+1);obj[teamKey(no)]={teamNo:no,teamName:name,accessCode:String(1001+i),runners:Array.from({length:getLegCount()},(_,j)=>({name:`選手${j+1}`,sex:j%2?'女':'男',ageGroup:j%4===0?'小学高学年（5・6年）':j%4===1?'中学生':j%4===2?'一般（～29歳）':'一般（30歳～）',leg:j+1}))};});return obj;}
document.getElementById('loadDemoBtn').addEventListener('click',()=>{if(!PRACTICE_MODE){toast('ダミーチームは練習モードでのみ利用できます');return;}resetPracticeRoom();});
document.getElementById('resetBtn').addEventListener('click',async()=>{
  if(PRACTICE_MODE){resetPracticeRoom();return;}
  if(!confirm('現在大会の駅伝申込・ファンラン受付・チーム・計測記録・設定を初期化します。過去大会アーカイブと管理者・計測係コードは残ります。よろしいですか？'))return;if(prompt('誤操作防止のため「初期化」と入力してください。')!=='初期化'){toast('初期化を中止しました');return;}
  if(supabaseMode&&!supabaseConnected){toast('SupabaseがONLINEのときに初期化してください');return;}if(pendingQueue.length){toast('未送信データの同期完了後に初期化してください');return;}
  if(supabaseMode&&supabaseReady){const {error}=await sb.rpc('ekiden_prepare_new_event');if(error){console.error('ekiden_prepare_new_event failed',error);const msg=String(error.message||error.details||'').slice(0,120);toast(`端末セッションの整理に失敗しました${msg?`：${msg}`:''}`);return;}}privateTeamCodes={};
  if(!(await purgeCurrentEventRows())){toast('現在大会データの整理に失敗しました');return;}
  resetRecordVideoSettings();const f=freshState(),keep={eventId:currentEventId(),eventYear:currentEventYear(),eventCreatedAt:state.meta?.eventCreatedAt||syncedNow()};
  queueWrite('meta',{...f.meta,...keep,version:100});queueWrite('settings',f.settings);queueWrite('applications',{});queueWrite('participants',{});queueWrite('funRunEntries',{});queueWrite('teams',{});queueWrite('officialMeasurements',{});queueWrite('teamMeasurements',{});queueWrite('adoptions',{});queueWrite('overrides',{});queueWrite('locks',f.locks);queueWrite('notices',{});queueWrite('awards',f.awards);toast('現在大会を初期化しました');
});
// ---------- v1.1.12: offline-capable Excel record snapshot ----------
// All values are snapshots, not live formulas. No credentials or device IDs are exported.
function recordExcelStamp(ts){
  if(ts==null||!Number.isFinite(Number(ts))||Number(ts)<=0)return '';
  return new Date(Number(ts)+9*3600000).toISOString().replace('T',' ').replace('Z','');
}
function recordExcelDuration(ms){
  if(ms==null||!Number.isFinite(Number(ms)))return null;
  if(Number(ms)<0)return `要確認：${Number(ms)} ms`;
  return {duration:Number(ms)/86400000};
}
function buildRecordExcelSnapshot(exportedAt=Date.now()){
  const teams=teamList(),legs=getLegCount(),start=state.meta?.startAt,finish=state.meta?.finishAt;
  const passes=computedPasses(),ranking=formalTeamResults(),rankByNo=new Map(ranking.map(r=>[String(r.team.teamNo),r]));
  const passMap=new Map(passes.map(p=>[`${p.teamNo}:${p.leg}`,p]));
  const allOfficial=Object.entries(state.officialMeasurements||{}).filter(([,m])=>m&&typeof m==='object').map(([id,m])=>({...m,id:m.id||id})).sort((a,b)=>Number(a.at)-Number(b.at));
  const allReference=Object.entries(state.teamMeasurements||{}).flatMap(([no,bucket])=>Object.entries(bucket||{}).filter(([,m])=>m&&typeof m==='object').map(([id,m])=>({...m,teamNo:m.teamNo??no,id:m.id||id}))).sort((a,b)=>Number(a.at)-Number(b.at));
  const refState=new Map();teams.forEach(t=>teamGroups(t.teamNo).forEach(g=>g.rawIds.forEach(id=>refState.set(id,state.adoptions?.[g.eventId]?.active?'正式採用':isTeamGroupMatched(g)?'運営記録あり':'未照合'))));
  const sync=supabaseMode?(supabaseConnected?'ONLINE（リアルタイム接続）':'OFFLINE（端末内の記録）'):'LOCAL（端末内の記録）';
  const publish=state.awards?.formalResultsPublished?'公開済':'未公開';
  const summary=`${currentEventYear()}年度｜${state.settings?.eventName||'駅伝大会'}｜開催日：${state.settings?.eventDate||'未設定'}`;
  const stamp=`出力：${recordExcelStamp(exportedAt)} JST｜${statusLabel()}・正式結果 ${publish}`;
  const syncNote=`${sync}｜この端末の未送信 ${pendingQueue.length}件｜端末内の取得済み記録の控え`;
  const sheets=[];
  const add=(name,headers,widths,rows)=>sheets.push({name,headers,widths,rows,summary,stamp,syncNote});
  const elapsed=at=>start&&at!=null?recordExcelDuration(Number(at)-Number(start)):null;
  const rankOrder=[...ranking.map(r=>r.team),...teams.filter(t=>!rankByNo.has(String(t.teamNo)))];
  add('チーム総合記録',['順位','チーム番号','チーム名','完了区間','全区間','状況','累積／総合タイム','最終通過時刻 JST'],[8,12,28,12,10,17,22,29],rankOrder.map(t=>{
    const no=String(t.teamNo),last=passes.filter(p=>p.teamNo===no).at(-1),n=passes.filter(p=>p.teamNo===no).length;
    return [rankByNo.get(no)?.rank??null,no,t.teamName||'',n,legs,n>=legs?'全区間記録あり':n?'途中記録':'未計測',elapsed(last?.officialAt),recordExcelStamp(last?.officialAt)];
  }));
  add('区間別記録',['チーム番号','チーム名','区間','走者','距離 km','区間タイム','累積タイム','正式通過時刻 JST','根拠・状態','計測人数','最大差 ms'],[11,22,8,20,10,18,18,28,25,11,12],teams.flatMap(t=>Array.from({length:legs},(_,i)=>{
    const no=String(t.teamNo),leg=i+1,p=passMap.get(`${no}:${leg}`),r=runnerFor(no,leg)||{};
    const source=p?(p.source==='team-adopted'?'参考採用':'運営計測')+(p.override?'・時刻修正':'')+(lapHasEstimatedPass(p,passes)?'・推定補正':'')+(actualCorrectionsFor(t)[String(leg)]?'・実走者訂正':'')+(p.review?'・要確認':''):'未計測';
    return [no,t.teamName||'',leg,r.name||'',getLegDistance(leg),p?recordExcelDuration(lapTime(p)):null,elapsed(p?.officialAt),recordExcelStamp(p?.officialAt),source,p?(p.source==='team-adopted'?null:p.count):null,p&&p.source==='official'?p.spread:null];
  })));
  add('個人最速記録',['選手氏名','チーム番号','チーム名','性別','年齢区分','区間','距離 km','最速区間タイム'],[23,12,25,10,24,9,11,23],personalBestRecords().map(r=>[r.name,r.teamNo,r.teamName,r.sex,r.ageGroup,r.leg,getLegDistance(r.leg),recordExcelDuration(r.lap)]));
  const pendingIds=new Set(timingReviewList().flatMap(g=>g.rawIds));
  add('運営側生計測',['計測時刻 JST','担当','チーム番号','チーム名（記録時）','区間（記録時）','走者（記録時）','状態','計測ID','端末時刻 JST','修正前チーム','修正時刻 JST','取消時刻 JST','手動確定'],[28,9,12,24,14,20,12,34,28,14,28,28,12],allOfficial.map(m=>[recordExcelStamp(m.at),m.operator||'',String(m.teamNo??''),m.teamName||'',m.leg??null,m.runnerName||'',m.status==='deleted'?'取消済':pendingIds.has(m.id)?'確認待ち':'有効',m.id,recordExcelStamp(m.localAt),m.originalTeamNo??'',recordExcelStamp(m.correctedAt),recordExcelStamp(m.cancelledAt),m.manualConfirmed?'はい':'']));
  if(timingSafetyEnabled())add('確認待ち記録',['チーム番号','区間候補','計測時刻 JST','候補区間タイム','計測人数','理由','計測担当'],[12,12,28,20,12,45,18],timingReviewList().map(g=>[g.teamNo,g.leg,recordExcelStamp(g.at),recordExcelDuration(g.elapsed),g.count,g.reason,(g.usedRows||[]).map(r=>r.operator).join('・')]));
  add('チーム参考計測',['計測時刻 JST','チーム番号','チーム名（記録時）','照合・採用状態','計測ID','端末時刻 JST'],[28,12,27,23,36,28],allReference.map(m=>[recordExcelStamp(m.at),String(m.teamNo??''),m.teamName||'',m.status==='deleted'?'削除扱い':refState.get(m.id)||'未照合',m.id,recordExcelStamp(m.localAt)]));
  const corrections=[...Object.entries(state.overrides||{}).filter(([,v])=>v).map(([id,v])=>{
    const active=isActiveAdjacentProposal(v),audit=active?v.estimateProposal:null;
    return ['正式時刻修正',id,recordExcelStamp(v.officialAt),recordExcelStamp(v.updatedAt),active?'推定補正値（前後区間の推定案採用）':v.estimated===true?'推定補正値':'現在の修正値',
      audit?recordExcelStamp(audit.originalAt):'',audit?(audit.reference||[]).map(r=>r?.label||'').join('／'):''];
  }),...Object.entries(state.adoptions||{}).filter(([,v])=>v).map(([id,v])=>['参考記録採用',id,'',recordExcelStamp(v.adoptedAt),v.active?'採用中':'無効','',''])];
  const actualRows=teams.flatMap(t=>Object.entries(actualCorrectionsFor(t)).map(([leg,v])=>[String(t.teamNo),t.teamName,Number(leg),plannedRunnerFor(t.teamNo,leg)?.name||'',v.runner?.name||'',v.runner?.sex||'',v.runner?.ageGroup||'',recordExcelStamp(v.changedAt)]));
  add('実走者訂正',['チーム番号','チーム名','区間','予定走者','実走者','性別','年齢区分','訂正日時 JST'],[12,26,10,24,24,12,24,30],actualRows);
  add('修正・採用情報',['種類','通過イベントID','修正後時刻 JST','更新・採用時刻 JST','状態','推定案採用前の通過時刻 JST','推定案の参考記録'],[22,43,29,29,32,32,52],corrections);
  add('保存情報',['項目','内容'],[30,104],[['大会名',state.settings?.eventName||''],['年度',currentEventYear()],['開催日',state.settings?.eventDate||''],['出力日時 JST',recordExcelStamp(exportedAt)],['アプリバージョン',APP_VERSION],['競技状態',statusLabel()],['正式結果の公開状態',publish],['開始時刻 JST',recordExcelStamp(start)],['終了時刻 JST',recordExcelStamp(finish)],['通信状態',sync],['この端末の未送信件数',pendingQueue.length],['チーム数',teams.length],['区間数',legs],['正式通過記録数',passes.length],['運営側生計測件数',allOfficial.length],['チーム参考計測件数',allReference.length],['注意','端末が取得済みのデータの控えです。未同期の他端末の記録や完全に削除された記録は含まれません。取消済みの生計測は保管します。'],['注意','正式結果公開前・競技中の出力は暫定記録です。全端末同期後に再出力してください。'],['注意','未計測のタイムは空欄。タイムはミリ秒精度のExcel時間値。負値は要確認として表示。'],['保管','氏名を含むため事務局で保管。アクセスコード・連絡先は含みません。復元用には別途JSONを保存してください。']]);
  return sheets;
}
// Minimal OOXML writer with uncompressed ZIP, independent of CDNs; browser-only and read-only.
function recordExcelXml(v){return String(v??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');}
function recordExcelColumn(i){let s='';for(i++;i>0;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s;}
function recordExcelSheetXml(s){
  const end=recordExcelColumn(s.headers.length-1),last=Math.max(5,s.rows.length+5);
  const cell=(v,col,row,style)=>{const ref=`${recordExcelColumn(col)}${row}`;if(v&&typeof v==='object'&&Number.isFinite(v.duration))return `<c r="${ref}" s="5"><v>${v.duration}</v></c>`;if(typeof v==='number'&&Number.isFinite(v))return `<c r="${ref}" s="${style}"><v>${v}</v></c>`;if(v==null||v==='')return `<c r="${ref}" s="${style}"/>`;return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${recordExcelXml(v)}</t></is></c>`;};
  const row=(values,r,style,height)=>`<row r="${r}" ht="${height}" customHeight="1">${values.map((v,i)=>cell(v,i,r,style)).join('')}</row>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${end}${last}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A6" sqref="A6"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${s.widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${row([s.name],1,1,28)}${row([s.summary],2,2,24)}${row([s.stamp],3,2,24)}${row([s.syncNote],4,2,24)}${row(s.headers,5,3,30)}${s.rows.map((v,i)=>row(v,i+6,4,s.name==='保存情報'?32:26)).join('')}</sheetData>${s.rows.length&&s.name!=='保存情報'?`<autoFilter ref="A5:${end}${last}"/>`:''}<mergeCells count="4">${[1,2,3,4].map(r=>`<mergeCell ref="A${r}:${end}${r}"/>`).join('')}</mergeCells><printOptions horizontalCentered="1"/><pageMargins left="0.28" right="0.28" top="0.35" bottom="0.35" header="0.15" footer="0.15"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L事務局保管用&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>`;
}
function recordExcelZip(files){
  const enc=new TextEncoder(),chunks=[],central=[];let offset=0,centralSize=0;
  const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=(n&1)?0xEDB88320^(n>>>1):n>>>1;return n>>>0;});
  const crc=bytes=>{let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
  const header=n=>{const a=new Uint8Array(n),v=new DataView(a.buffer);return {a,u16:(i,x)=>v.setUint16(i,x,true),u32:(i,x)=>v.setUint32(i,x,true)};};
  for(const [name,xml] of files){const path=enc.encode(name),data=enc.encode(xml),sum=crc(data),h=header(30),c=header(46);h.u32(0,0x04034b50);h.u16(4,20);h.u16(6,0x800);h.u16(12,33);h.u32(14,sum);h.u32(18,data.length);h.u32(22,data.length);h.u16(26,path.length);chunks.push(h.a,path,data);c.u32(0,0x02014b50);c.u16(4,20);c.u16(6,20);c.u16(8,0x800);c.u16(14,33);c.u32(16,sum);c.u32(20,data.length);c.u32(24,data.length);c.u16(28,path.length);c.u32(42,offset);central.push(c.a,path);centralSize+=c.a.length+path.length;offset+=h.a.length+path.length+data.length;}
  const e=header(22);e.u32(0,0x06054b50);e.u16(8,files.length);e.u16(10,files.length);e.u32(12,centralSize);e.u32(16,offset);const out=new Uint8Array(offset+centralSize+22);let pos=0;for(const a of [...chunks,...central,e.a]){out.set(a,pos);pos+=a.length;}return out;
}
function buildRecordExcelWorkbook(sheets){
  const root='http://schemas.openxmlformats.org',ns=`${root}/spreadsheetml/2006/main`,rel=`${root}/officeDocument/2006/relationships`,pkg=`${root}/package/2006/relationships`,pre='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const types=`${pre}<Types xmlns="${root}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
  const workbook=`${pre}<workbook xmlns="${ns}" xmlns:r="${rel}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s,i)=>`<sheet name="${recordExcelXml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets><definedNames>${sheets.map((s,i)=>`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${recordExcelXml(s.name)}'!$1:$5</definedName>`).join('')}</definedNames></workbook>`;
  const styles=`${pre}<styleSheet xmlns="${ns}"><numFmts count="1"><numFmt numFmtId="164" formatCode="[h]:mm:ss.000"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Meiryo"/></font><font><b/><sz val="18"/><color rgb="FFFFFFFF"/><name val="Meiryo"/></font><font><sz val="10"/><color rgb="FF334155"/><name val="Meiryo"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Meiryo"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF173B5B"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF276785"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD4DDE5"/></left><right style="thin"><color rgb="FFD4DDE5"/></right><top style="thin"><color rgb="FFD4DDE5"/></top><bottom style="thin"><color rgb="FFD4DDE5"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const files=[['[Content_Types].xml',types],['_rels/.rels',`${pre}<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],['xl/workbook.xml',workbook],['xl/_rels/workbook.xml.rels',`${pre}<Relationships xmlns="${pkg}">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],['xl/styles.xml',styles],...sheets.map((s,i)=>[`xl/worksheets/sheet${i+1}.xml`,recordExcelSheetXml(s)])];
  return recordExcelZip(files);
}
function exportRecordExcel(){
  if(!confirmSavedActualRunners())return;
  if(currentSession?.role!=='admin'){toast('管理者としてログインしてください');return;}
  try{
    const now=Date.now();const sheets=buildRecordExcelSnapshot(now),bytes=buildRecordExcelWorkbook(sheets);
    const name=String(state.settings?.eventName||'駅伝大会').replace(/[\\/:*?"<>|\x00-\x1F]/g,'_').slice(0,60);
    const stamp=recordExcelStamp(now).slice(0,19).replace(/[-:]/g,'').replace(' ','_');
    downloadParticipantWorkbook(bytes,`${name}_計測記録_${stamp}.xlsx`);
    toast((supabaseMode&&!supabaseConnected)||pendingQueue.length?'端末内の記録を出力しました。同期後に再出力してください':'計測記録Excelを出力しました');
  }catch(e){console.error('record Excel export failed',e);toast('計測記録Excelの出力に失敗しました');}
}
['exportRecordExcelBtn','exportRecordExcelResultsBtn','exportRecordExcelDataBtn'].forEach(id=>document.getElementById(id)?.addEventListener('click',exportRecordExcel));

document.getElementById('exportResultsBtn').addEventListener('click',()=>{
  const out=[['team_no','team_name','leg','distance_km','runner_name','sex','age_group','lap_time','total_time','source']];computedPasses().sort((a,b)=>naturalCompare(a.teamNo,b.teamNo)||a.leg-b.leg).forEach(p=>{const r=runnerFor(p.teamNo,p.leg)||{};out.push([p.teamNo,p.teamName,p.leg,getLegDistance(p.leg)??'',r.name||'',normalizeSex(r.sex),normalizeAgeGroup(r.ageGroup,r.age),fmtClock(lapTime(p)),fmtClock(p.officialAt-state.meta.startAt),p.source]);});downloadText('\uFEFF'+out.map(r=>r.map(csvEscape).join(',')).join('\r\n'),'ekiden_results_v1.csv','text/csv;charset=utf-8');
});
function csvEscape(v){const s=String(v??'');return /[",\n]/.test(s)?`"${s.replace(/"/g,'""')}"`:s;}
function downloadText(text,name,type){if(PRACTICE_MODE&&!name.startsWith('practice_'))name='practice_'+name;const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}

// ---------- Clocks / cross-tab ----------
function renderElapsed(){
  const end=state.meta.raceStatus==='finished'&&state.meta.finishAt?state.meta.finishAt:syncedNow();const v=state.meta.startAt?fmtClock(Math.max(0,end-state.meta.startAt)):'00:00:00.00';const a=document.getElementById('elapsedClock'),b=document.getElementById('teamElapsedClock');if(a)a.textContent=v;if(b)b.textContent=v;
}
setInterval(renderElapsed,250);
setInterval(()=>{if(currentScreen==='timer'&&timingSafetyEnabled()&&state.meta.raceStatus==='running')renderTimer();},500);
setInterval(()=>{if(!PRACTICE_MODE&&supabaseConnected&&pendingQueue.length)flushQueue();},4000);
window.addEventListener('storage',e=>{if(supabaseMode||(PRACTICE_MODE&&practiceConnected))return;if(e.key===STORAGE_KEY){state=loadLocalState();renderCurrent();}});
window.addEventListener('beforeunload',()=>{});

initPracticeUi();bindPublicRefresh();renderElapsed();renderSyncStatus();initSupabase();
const initialParams=new URLSearchParams(location.search),initialScreen=initialParams.get('screen');if(initialScreen==='participant-flow')go('participant-flow');else if(initialScreen==='entry')go('entry');else if(initialScreen==='funrun')go('funrun-entry');else if(initialScreen==='timer-login'){go(initialParams.get('role')==='team'?'team-login':'timer-login');}else renderTopStatus();


// ---------- 管理画面カテゴリタブ (v1.0.7) ----------
const ADMIN_TAB_KEY=PRACTICE_MODE?'ekiden_practice_admin_category_v1':'ekiden_admin_category_v1';
const ADMIN_TAB_CAPTIONS={overview:'大会状況・同期状態・本番前チェック',settings:'年度切替・アクセスコード・大会設定',entries:'申込受付・ファンラン・従来方式のチーム登録・QR',dayprep:'事前参加者名簿・当日チーム編成・各チーム出走登録・本部承認',results:'正式結果・表彰設定・表彰状・記録証・ファンランメダル',timing:'計測コード・正式通過・生計測ログ・参考計測',notices:'参加者向けのお知らせを作成・管理',data:'バックアップ・Excel/CSV出力・テスト・初期化',manual:'簡易版・詳細版の大会運営マニュアルを発行'};
function setAdminCategoryTab(tab,save=true){if(tab!=='settings')hideRoleCodes();const valid=ADMIN_TAB_CAPTIONS[tab]?tab:'overview';document.querySelectorAll('.admin-category-tab').forEach(btn=>{const active=btn.dataset.adminTab===valid;btn.classList.toggle('active',active);btn.setAttribute('aria-selected',active?'true':'false');});document.querySelectorAll('.admin-tab-panel').forEach(panel=>panel.classList.toggle('admin-tab-visible',panel.dataset.adminCategory===valid));const caption=document.getElementById('adminTabCaption');if(caption)caption.textContent=ADMIN_TAB_CAPTIONS[valid];if(save){try{localStorage.setItem(ADMIN_TAB_KEY,valid);}catch(e){}}}
function initAdminCategoryTabs(){const tabs=document.getElementById('adminCategoryTabs');if(!tabs)return;tabs.querySelectorAll('.admin-category-tab').forEach(btn=>btn.addEventListener('click',()=>setAdminCategoryTab(btn.dataset.adminTab)));let saved='overview';try{saved=localStorage.getItem(ADMIN_TAB_KEY)||'overview';}catch(e){}setAdminCategoryTab(saved,false);}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initAdminCategoryTabs);else initAdminCategoryTabs();
