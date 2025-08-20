
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js";
import { getFirestore, enableIndexedDbPersistence, collection, addDoc, doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, query, where, orderBy, onSnapshot } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { firebaseConfig } from './firebase.js';

// PWA SW
if ('serviceWorker' in navigator) { addEventListener('load', ()=>navigator.serviceWorker.register('./sw.js')); }

// Firebase init
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
enableIndexedDbPersistence(db).catch(()=>{});

// Helpers
const $=q=>document.querySelector(q);
const $$=q=>document.querySelectorAll(q);
const toast=(m)=>{const t=$('#toast');t.textContent=m;t.classList.remove('hidden');setTimeout(()=>t.classList.add('hidden'),1500)};
const PASSWORD='COMI1234';
const deviceId = (localStorage.getItem('deviceId')||(()=>{const v='dev-'+Math.random().toString(36).slice(2,8); localStorage.setItem('deviceId',v); return v;})());
const USER = { email: deviceId }; // traccia minima senza login

// Tabs
function setTab(tab){ ['home','giro','riepilogo','storico','assort','export','cloud'].forEach(id=>document.getElementById(id).classList.toggle('hidden',id!==tab)); if(tab==='storico') renderStorico(); if(tab==='assort') renderAssort(); if(tab==='cloud') renderCloudStats(); }
$$('nav.bottom button').forEach(b=>b.onclick=()=>setTab(b.getAttribute('data-tab')));

// Collections
const colProducts=()=>collection(db,'products');
const colInventari=()=>collection(db,'inventari');
const colMovimenti=()=>collection(db,'movimenti');

// Data caches
let PRODUCTS=[], currentIndex=0, session=null;

// Live products
function loadProductsLive(){
  onSnapshot(colProducts(), snap=>{
    PRODUCTS = snap.docs.map(d=>({id:d.id, ...d.data()})).sort((a,b)=> (a.nome||'').localeCompare(b.nome||''));
    renderFamFilter(); renderProductList(); if(session) refreshGiro();
  });
}
loadProductsLive();

// Families
function families(){const s=new Set(PRODUCTS.map(p=>(p.famiglia||p.tipo||'').trim()).filter(Boolean));return [...s].sort();}
function renderFamFilter(){ const sel=$('#famFilter'); sel.innerHTML='<option value="">Tutte</option>'; for(const f of families()){ const o=document.createElement('option'); o.value=f; o.textContent=f; sel.appendChild(o);} }
$('#search').addEventListener('input',renderProductList); $('#famFilter').addEventListener('change',()=>{renderProductList();refreshGiro();});

function activeProducts(){return PRODUCTS.filter(p=>p.active!==false);}
function productMatches(p,term){term=(term||'').toLowerCase();return !term||p.nome?.toLowerCase().includes(term)||(p.codice||'').toLowerCase().includes(term)}

function renderProductList(){
  const list=$('#productList'); list.innerHTML='';
  const term=$('#search').value; const fam=$('#famFilter').value;
  const prods=activeProducts().filter(p=>productMatches(p,term)).filter(p=>!fam||(p.famiglia||p.tipo)===fam);
  for(const p of prods){
    const card=document.createElement('div'); card.className='card';
    const um=p.udm||p.um||'kg';
    card.innerHTML=`<div class="row" style="align-items:center"><div style="flex:2"><div class="product-name">${p.nome||p.name}</div><div class="muted">Famiglia: ${(p.famiglia||p.tipo)||'—'} • UM ${um} ${(p.codice?('• cod '+p.codice):'')}</div></div><div style="flex:1"><button class="btn btn-primary">✍️ Segna</button></div></div>`;
    card.querySelector('button').onclick=()=>openOnProduct(p.id);
    list.appendChild(card);
  }
}

// Sessions
function newSessionId(){const d=new Date();const pad=n=>String(n).padStart(2,'0');return `S${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;}
async function newSession(){
  const id=newSessionId();
  const s={id, dateISO:new Date().toISOString(), status:'open', name:`Giro inventario ${new Date().toLocaleString()}`, createdBy: USER.email, updatedBy: USER.email, updatedAt: Date.now()};
  await setDoc(doc(colInventari(), id), s);
  session=s; openFirstProduct(); setTab('giro');
}
async function continueSession(){
  const snap=await getDocs(query(colInventari(), orderBy('dateISO','desc')));
  const list=snap.docs.map(d=>d.data());
  if(!list.length){ toast('Nessun inventario'); return; }
  session=list.find(s=>s.status==='open')||list[0];
  setTab('giro'); openFirstProduct();
}
async function closeSession(id){ const ref=doc(colInventari(), id); const s=(await getDoc(ref)).data(); s.status='closed'; s.updatedBy=USER.email; s.updatedAt=Date.now(); await setDoc(ref,s); if(session&&session.id===id){session=s;} renderStorico(); }
async function reopenSession(id){ const ref=doc(colInventari(), id); const s=(await getDoc(ref)).data(); s.status='open'; s.updatedBy=USER.email; s.updatedAt=Date.now(); await setDoc(ref,s); session=s; setTab('giro'); openFirstProduct(); }
async function deleteSessionDeep(id){
  const pass = prompt('Password per eliminare?');
  if(pass!==PASSWORD){ toast('Password errata'); return; }
  const recs=await getDocs(query(colMovimenti(), where('inventarioId','==',id)));
  for(const r of recs.docs){ await deleteDoc(doc(colMovimenti(), r.id)); }
  await deleteDoc(doc(colInventari(), id));
  toast('Inventario eliminato'); renderStorico();
}

async function getRecordsBySession(sid){
  const snap=await getDocs(query(colMovimenti(), where('inventarioId','==',sid)));
  return snap.docs.map(d=>d.data()).sort((a,b)=> (a.productName||'').localeCompare(b.productName||'' ) || a.ts-b.ts);
}
async function getRecordsForProduct(sid,pid){
  const snap=await getDocs(query(colMovimenti(), where('inventarioId','==',sid)));
  return snap.docs.map(d=>d.data()).filter(r=>r.productId===pid);
}
async function saveRecord(data){
  const id = data.id || ('rec-'+Math.random().toString(36).slice(2)+Date.now().toString(36));
  await setDoc(doc(colMovimenti(), id), {...data, id});
  if(session){ await updateDoc(doc(colInventari(), session.id), {updatedBy: USER.email, updatedAt: Date.now()}); }
}

// Giro UI
function openFirstProduct(){ const prods=activeProducts(); currentIndex=0; if(prods.length){ openOnProduct(prods[0].id); } }
function openOnProduct(id){ const prods=activeProducts().filter(p=>!$('#famFilter').value||(p.famiglia||p.tipo)===$('#famFilter').value); const idx=prods.findIndex(p=>p.id===id); if(idx<0){toast('Prodotto non trovato o non attivo');return;} currentIndex=idx; setTab('giro'); refreshGiro(); }
async function refreshGiro(){
  const prods=activeProducts().filter(p=>!$('#famFilter').value||(p.famiglia||p.tipo)===$('#famFilter').value);
  const p=prods[currentIndex]; if(!p) return;
  $('#pName').textContent=p.nome||p.name; $('#pUM').textContent=p.udm||p.um||'kg'; $('#pTipo').textContent=(p.famiglia||p.tipo)?('Famiglia: '+(p.famiglia||p.tipo)):'';
  $('#um').value=p.udm||p.um||'kg'; $('#qty').value='0'; $('#notes').value=''; $('#sasBlock').classList.add('hidden');
  renderMovList();
}
async function renderMovList(){
  if(!session) return;
  const p=activeProducts().filter(x=>!$('#famFilter').value||(x.famiglia||x.tipo)===$('#famFilter').value)[currentIndex];
  const div=$('#movList'); const recs=await getRecordsForProduct(session.id,p.id);
  if(!recs.length){div.innerHTML='<span class="muted">Nessun movimento per questo prodotto</span>';return;}
  const table=document.createElement('table'); table.innerHTML='<thead><tr><th>Tipo</th><th>Q.tà</th><th>UM</th><th>Data SAS</th><th>Note</th><th>Ora</th><th>Utente</th><th></th></tr></thead>';
  const tb=document.createElement('tbody');
  for(const r of recs){const tr=document.createElement('tr'); tr.innerHTML=`<td>${r.type==='SAS'?'SAS':'Normale'}</td><td>${r.qty}</td><td>${r.um||'kg'}</td><td>${r.sasDate||''}</td><td>${r.notes||''}</td><td>${new Date(r.ts).toLocaleTimeString()}</td><td>${r.userEmail||''}</td><td><button data-id="${r.id}" class="edit">✏️</button> <button data-id="${r.id}" class="del">🗑️</button></td>`; tb.appendChild(tr);}
  table.appendChild(tb); div.innerHTML=''; div.appendChild(table); div.querySelectorAll('button.edit').forEach(b=>b.onclick=()=>openEdit(b.getAttribute('data-id'))); div.querySelectorAll('button.del').forEach(b=>b.onclick=()=>deleteRecord(b.getAttribute('data-id')));
}

// Buttons
$('#btnNormal').onclick=()=>$('#sasBlock').classList.add('hidden');
$('#btnSAS').onclick=()=>$('#sasBlock').classList.remove('hidden');
$('#btnPrev').onclick=()=>{const prods=activeProducts().filter(p=>!$('#famFilter').value||(p.famiglia||p.tipo)===$('#famFilter').value); if(currentIndex>0){currentIndex--;refreshGiro();}};
$('#btnNext').onclick=()=>{const prods=activeProducts().filter(p=>!$('#famFilter').value||(p.famiglia||p.tipo)===$('#famFilter').value); if(currentIndex<prods.length-1){currentIndex++;refreshGiro();}};
$('#btnSave').onclick=async()=>{
  if(!session){await newSession();}
  const p=activeProducts().filter(x=>!$('#famFilter').value|| (x.famiglia||x.tipo)===$('#famFilter').value)[currentIndex];
  const isSAS=!$('#sasBlock').classList.contains('hidden'); const qty=parseFloat($('#qty').value||'0'); if(isNaN(qty)){toast('Quantità non valida');return;}
  const rec={inventarioId:session.id, productId:p.id, productName:p.nome||p.name, qty, um:($('#um').value||'kg'), type:isSAS?'SAS':'NORMAL', sasDate:isSAS?($('#sasDate').value||null):null, notes:($('#notes').value||''), ts:Date.now(), userEmail: USER.email};
  await saveRecord(rec); toast('Movimento salvato'); renderMovList();
};

async function deleteRecord(id){ if(!confirm('Eliminare il movimento?')) return; await deleteDoc(doc(colMovimenti(), id)); toast('Eliminato'); renderMovList(); renderRiepilogo(); }

// Edit modal
const modalHTML = `
<div class="modal hidden" id="modal">
  <div class="box">
    <h3>Modifica movimento</h3>
    <div class="row"><label style="flex:1"><input type="radio" name="mtype" value="NORMAL"> Normale</label><label style="flex:1"><input type="radio" name="mtype" value="SAS"> SAS</label></div>
    <div class="row"><div><div class="muted">Quantità</div><input id="m_qty" type="number" step="0.01"></div><div><div class="muted">UM</div><input id="m_um"></div></div>
    <div id="m_sas_wrap" class="hidden"><div class="muted">Data SAS</div><input id="m_sasDate" type="date"></div>
    <div style="margin-top:6px"><div class="muted">Note</div><textarea id="m_notes"></textarea></div>
    <div class="row" style="margin-top:6px"><button class="btn btn-danger" id="m_delete">🗑️ Elimina</button><button class="btn btn-primary" id="m_save">💾 Salva</button></div>
    <button class="btn" id="m_close" style="background:#e5e7eb;color:#111">Chiudi</button>
  </div>
</div>
`;
document.body.insertAdjacentHTML('beforeend', modalHTML);
const showModal=(s)=>$('#modal').classList.toggle('hidden',!s);
document.querySelectorAll('input[name=mtype]').forEach(el=>el.addEventListener('change',()=>{$('#m_sas_wrap').classList.toggle('hidden',document.querySelector('input[name=mtype]:checked').value!=='SAS')}));
$('#m_close').onclick=()=>showModal(false);
$('#m_delete').onclick=async()=>{const id=window.__editId; if(!id) return; await deleteDoc(doc(colMovimenti(), id)); showModal(false); toast('Eliminato'); renderMovList(); renderRiepilogo();}
$('#m_save').onclick=async()=>{const id=window.__editId; if(!id) return; const dRef=doc(colMovimenti(), id); const snap=await getDoc(dRef); if(!snap.exists()){toast('Record non trovato');return;} const r=snap.data(); r.qty=parseFloat($('#m_qty').value||'0'); r.um=$('#m_um').value||'kg'; r.type=document.querySelector('input[name=mtype]:checked').value; r.sasDate=(r.type==='SAS')?($('#m_sasDate').value||null):null; r.notes=$('#m_notes').value||''; r.userEmail=USER.email; r.ts=Date.now(); await setDoc(dRef,r); showModal(false); toast('Salvato'); renderMovList(); renderRiepilogo();}
async function openEdit(id){ const docRef=doc(colMovimenti(), id); const snap=await getDoc(docRef); const r=snap.data(); if(!r){toast('Record non trovato');return;} window.__editId=id; document.querySelectorAll('input[name=mtype]').forEach(el=>el.checked=(el.value===(r.type||'NORMAL'))); $('#m_qty').value=r.qty; $('#m_um').value=r.um||'kg'; $('#m_notes').value=r.notes||''; $('#m_sasDate').value=r.sasDate||''; $('#m_sas_wrap').classList.toggle('hidden',(r.type!=='SAS')); showModal(true); }

// Riepilogo
async function renderRiepilogo(){
  if(!session){$('#summaryStats').textContent='Nessun inventario'; $('#summaryTable').innerHTML=''; return;}
  const recs=await getRecordsBySession(session.id); const tot=recs.length; const sas=recs.filter(r=>r.type==='SAS').length; const norm=tot-sas;
  $('#summaryStats').textContent=`${session.name} • Movimenti: ${tot} • Normali: ${norm} • SAS: ${sas}`;
  const map=new Map(); for(const r of recs){ if(!map.has(r.productId)) map.set(r.productId,{name:r.productName,normal:0,sas:0,firstSAS:null}); const a=map.get(r.productId); if(r.type==='SAS'){a.sas+=(+r.qty)||0; a.firstSAS=a.firstSAS||r.sasDate;}else{a.normal+=(+r.qty)||0;} }
  const rows=[...map.values()].sort((a,b)=>a.name.localeCompare(b.name));
  const table=document.createElement('table'); table.innerHTML='<thead><tr><th>Prodotto</th><th>Normale</th><th>SAS</th><th>Prima scadenza SAS</th></tr></thead>';
  const tb=document.createElement('tbody'); for(const r of rows){const tr=document.createElement('tr'); tr.innerHTML=`<td>${r.name}</td><td>${r.normal}</td><td>${r.sas}</td><td>${r.firstSAS||''}</td>`; tb.appendChild(tr);} table.appendChild(tb); $('#summaryTable').innerHTML=''; $('#summaryTable').appendChild(table);
}

// Storico
async function renderStorico(){
  const list=$('#sessionList'); list.innerHTML='';
  const snap=await getDocs(query(colInventari(), orderBy('dateISO','desc')));
  const allS=snap.docs.map(d=>d.data());
  if(!allS.length){ list.innerHTML='<span class="muted">Nessun inventario salvato</span>'; return; }
  for(const s of allS){
    const recs=await getRecordsBySession(s.id);
    const card=document.createElement('div'); card.className='card';
    card.innerHTML=`<div class="row" style="align-items:center"><div style="flex:2"><div><b>${s.name}</b> <span class="pill">${s.status}</span></div><div class="muted">${new Date(s.dateISO).toLocaleString()} • Movimenti: ${recs.length} • Ultima modifica: ${s.updatedBy||'-'} ${s.updatedAt?('('+new Date(s.updatedAt).toLocaleString()+')'):''}</div></div><div style="flex:1"><button class="btn btn-primary">Apri</button>${s.status==='open'?'<button class="btn btn-danger">Chiudi</button>':'<button class="btn btn-dark">Riapri</button>'} <button class="btn btn-danger">Elimina</button></div></div>`;
    const [btnOpen,btnState,btnDel]=card.querySelectorAll('button'); btnOpen.onclick=()=>{session=s; setTab('riepilogo'); renderRiepilogo();}; btnState.onclick=()=>{ if(s.status==='open') closeSession(s.id); else reopenSession(s.id); }; btnDel.onclick=()=>deleteSessionDeep(s.id);
    list.appendChild(card);
  }
}

// Assortimento (tabella + inline edit)
function renderAssort(){
  const famSel=$('#assFam'); famSel.innerHTML='<option value="">Tutte le famiglie</option>'; for(const f of families()){const opt=document.createElement('option');opt.value=f;opt.textContent=f;famSel.appendChild(opt);}
  const term=($('#assSearch').value||'').toLowerCase(); const fam=$('#assFam').value; const wrap=$('#assTable');
  const table=document.createElement('table'); table.innerHTML='<thead><tr><th>Attivo</th><th>Nome</th><th>UM</th><th>Codice</th><th>Famiglia</th><th>Ult. Modifica</th><th></th></tr></thead>'; const tb=document.createElement('tbody');
  for(const p of PRODUCTS){ if(fam&&((p.famiglia||p.tipo)!==fam)) continue; if(term&&!( (p.nome||'').toLowerCase().includes(term) || (p.codice||'').toLowerCase().includes(term))) continue; const tr=document.createElement('tr');
    const active=p.active!==false; tr.innerHTML=`<td><input type="checkbox" ${active?'checked':''} data-id="${p.id}" class="act"></td><td><input data-id="${p.id}" class="ed nome" value="${p.nome||''}"></td><td><input data-id="${p.id}" class="ed udm" value="${p.udm||'kg'}"></td><td><input data-id="${p.id}" class="ed codice" value="${p.codice||''}"></td><td><input data-id="${p.id}" class="ed famiglia" value="${(p.famiglia||p.tipo)||''}"></td><td class="muted">${p.updatedBy||''} ${p.updatedAt?('('+new Date(p.updatedAt).toLocaleString()+')'):''}</td><td><button class="btn btn-danger del" data-id="${p.id}">🗑️</button></td>`;
    tb.appendChild(tr);
  }
  table.appendChild(tb); wrap.innerHTML=''; wrap.appendChild(table);
  wrap.querySelectorAll('input.act').forEach(ch=> ch.onchange=async()=>{ const id=ch.getAttribute('data-id'); const p=PRODUCTS.find(x=>x.id===id); if(!p) return; p.active=ch.checked; p.updatedBy=USER.email; p.updatedAt=Date.now(); await setDoc(doc(colProducts(), id), p); toast(p.active?'Attivo':'Disattivato'); renderProductList(); });
  wrap.querySelectorAll('button.del').forEach(b=> b.onclick=async()=>{ const id=b.getAttribute('data-id'); if(!confirm('Eliminare questo prodotto?')) return; await deleteDoc(doc(colProducts(), id)); toast('Prodotto eliminato'); });
  wrap.querySelectorAll('input.ed').forEach(inp=> inp.onchange=async()=>{ const id=inp.getAttribute('data-id'); const p=PRODUCTS.find(x=>x.id===id); if(!p) return; p[inp.classList.contains('nome')?'nome': inp.classList.contains('udm')?'udm': inp.classList.contains('codice')?'codice':'famiglia'] = inp.value; p.updatedBy=USER.email; p.updatedAt=Date.now(); await setDoc(doc(colProducts(), id), p); toast('Salvato'); renderProductList(); });
}
$('#assSearch').addEventListener('input',renderAssort); $('#assFam').addEventListener('change',renderAssort);
$('#npSave').onclick=async()=>{ const nome=$('#npName').value.trim(); if(!nome){toast('Nome obbligatorio');return;} const prod={nome, udm:($('#npUM').value||'kg'), codice:($('#npCode').value||''), barcode:($('#npBarcode').value||''), famiglia:($('#npTipo').value||''), active:true, updatedBy: USER.email, updatedAt: Date.now()}; await addDoc(colProducts(), prod); toast('Prodotto aggiunto'); $('#npName').value=''; $('#npUM').value='kg'; $('#npCode').value=''; $('#npBarcode').value=''; $('#npTipo').value=''; };

// Import Excel (Assortimento)
$('#btnImportExcel').onclick=()=>$('#excelFile').click();
$('#excelFile').addEventListener('change', async (ev)=>{
  const file=ev.target.files?.[0]; if(!file){toast('Nessun file selezionato');return;}
  const buf=await file.arrayBuffer(); const wb=XLSX.read(buf,{type:'array'}); const ws=wb.Sheets[wb.SheetNames[0]]; const rows=XLSX.utils.sheet_to_json(ws,{defval:''});
  // Expect columns: Famiglia | Codice | Nome | UM
  const total=rows.length; let ok=0;
  for(const r of rows){
    const prod={ famiglia:String(r['Famiglia']||r['famiglia']||'').trim(), codice:String(r['Codice']||r['codice']||'').trim(), nome:String(r['Nome']||r['Prodotto']||'').trim(), udm:String(r['UM']||r['um']||'kg').trim(), active:true, updatedBy: USER.email, updatedAt: Date.now() };
    if(!prod.nome){ continue; }
    await addDoc(colProducts(), prod);
    ok++; const pct=Math.round(ok*100/total)||0; $('#importProgress').style.width=pct+'%'; $('#importLabel').textContent=`${ok}/${total} (${pct}%)`;
  }
  toast('Assortimento importato'); ev.target.value=''; renderAssort(); renderProductList();
});

// Template Excel (download)
$('#btnTemplate').onclick=()=>{
  const rows=[ ['Famiglia','Codice','Nome','UM'], ['Allevamento','390','BRANZINO ALL. 300/400 g F','kg'] ];
  const ws=XLSX.utils.aoa_to_sheet(rows); const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,'Assortimento'); XLSX.writeFile(wb,'assortimento_template.xlsx');
};

// Export Excel inventario
async function getRecordsForExcel(sid){ const s=(await getDoc(doc(colInventari(), sid))).data(); const snap=await getDocs(query(colMovimenti(), where('inventarioId','==',sid))); return {s, recs:snap.docs.map(d=>d.data())}; }
async function buildWorkbook(sid){ sid=sid||(session&&session.id); if(!sid) return null; const {s,recs}=await getRecordsForExcel(sid);
  const allRows=[['Inventario','Data','Prodotto','Quantità','UM','Tipo','Data SAS','Note','Ora','Utente']];
  const sasRows=[['Inventario','Data','Prodotto','Quantità','UM','Data SAS','Note','Utente']];
  const agg=new Map();
  for(const e of recs){ allRows.push([s.name,new Date(s.dateISO).toLocaleString(),e.productName,e.qty,e.um||'kg',e.type==='SAS'?'SAS':'Normale',e.sasDate||'',e.notes||'',new Date(e.ts).toLocaleTimeString(),e.userEmail||'']); if(e.type==='SAS') sasRows.push([s.name,new Date(s.dateISO).toLocaleString(),e.productName,e.qty,e.um||'kg',e.sasDate||'',e.notes||'',e.userEmail||'']); if(!agg.has(e.productName)) agg.set(e.productName,{normal:0,sas:0,firstSAS:null}); const a=agg.get(e.productName); if(e.type==='SAS'){a.sas+=(+e.qty)||0; a.firstSAS=a.firstSAS||e.sasDate;}else{a.normal+=(+e.qty)||0;} }
  const rie=[['Prodotto','Normale','SAS','Prima scadenza SAS']]; for(const [name,a] of [...agg.entries()].sort((x,y)=>x[0].localeCompare(y[0]))){ rie.push([name,a.normal,a.sas,a.firstSAS||'']); }
  const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(allRows),'Inventario'); XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(sasRows),'Solo SAS'); XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rie),'Riepilogo'); return wb;
}
async function exportXLSX(){ const wb=await buildWorkbook(); if(!wb){toast('Nessun inventario');return;} const fname=`${(session&&session.name)||'inventario'}.xlsx`.replace(/[:]/g,'').replace(/\s+/g,'_'); XLSX.writeFile(wb,fname); return fname;}
$('#btnXLSX').onclick=exportXLSX;

// Cloud status (approximate)
async function renderCloudStats(){
  const div=$('#cloudStats'); div.innerHTML='Calcolo…';
  const prodsSnap=await getDocs(colProducts()); const invSnap=await getDocs(colInventari()); const movSnap=await getDocs(colMovimenti());
  const counts = {products: prodsSnap.size, inventari: invSnap.size, movimenti: movSnap.size};
  let totalBytes=0;
  prodsSnap.forEach(d=> totalBytes += JSON.stringify(d.data()).length + d.id.length);
  invSnap.forEach(d=> totalBytes += JSON.stringify(d.data()).length + d.id.length);
  movSnap.forEach(d=> totalBytes += JSON.stringify(d.data()).length + d.id.length);
  const GB = 1024*1024*1024;
  const pct = Math.min(100, Math.round((totalBytes/GB)*100));
  div.innerHTML = `<p>Documenti: prodotti ${counts.products}, inventari ${counts.inventari}, movimenti ${counts.movimenti}</p>
  <p>Stima spazio usato: ${(totalBytes/1024/1024).toFixed(2)} MB ~ ${pct}% di 1 GB (stimato)</p>
  <div class="progress"><div style="width:${pct}%; background:${pct>80?'#ef4444':pct>60?'#f59e0b':'#22c55e'}"></div></div>
  <p class="muted">Nota: è una stima client-side. Per i dati ufficiali usa Firebase Console.</p>`;
}

// Home buttons
$('#btnNew').onclick=newSession; $('#btnContinue').onclick=continueSession; $('#btnSessions').onclick=()=>setTab('storico'); $('#btnAssort').onclick=()=>setTab('assort');

// Calc
let calcExpr='0'; const calcUpdate=()=>$('#calcDisplay').value=calcExpr;
function calcPress(k){ if(k==='C'){calcExpr='0';} else if(k==='del'){calcExpr=(calcExpr.length>1?calcExpr.slice(0,-1):'0');} else if(k==='='){ try{ const r=Function('return('+calcExpr.replace(/×/g,'*').replace(/÷/g,'/')+')')(); calcExpr=String(r);}catch{ toast('Errore calcolo'); } } else { if(calcExpr==='0'&&/[0-9.]/.test(k)) calcExpr=k; else calcExpr+=k; } calcUpdate(); }
$$('.calc button').forEach(b=>b.onclick=()=>calcPress(b.getAttribute('data-k')));
$('#btnMul').onclick=()=>calcPress('×'); $('#btnDiv').onclick=()=>calcPress('÷'); $('#btnSendToQty').onclick=()=>{ const v=parseFloat(calcExpr); if(!isNaN(v)){ $('#qty').value=v; toast('Quantità aggiornata'); } };

// Default tab
setTab('home');
