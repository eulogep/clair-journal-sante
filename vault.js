// The encrypted envelope replaces all queued photos in one IndexedDB transaction.
// The localStorage marker keeps the app gated across crashes during either transition.
(() => {
  const stateKey="clair-vault-state",recordId="clair-vault-envelope",storeName="pending-uploads";
  const $=id=>document.getElementById(id);
  const encoder=new TextEncoder();
  function openDatabase(){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open("clair-progress-photos-v1",1);
      req.onupgradeneeded=()=>req.result.createObjectStore(storeName,{keyPath:"localClientId"});
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error);
    });
  }
  function transaction(db,mode,operation){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(storeName,mode);
      const result=operation(tx.objectStore(storeName));
      tx.oncomplete=()=>resolve(result?.result);
      tx.onabort=()=>reject(tx.error||new Error("Stockage indisponible"));
    });
  }
  async function derive(secret,salt){
    const material=await crypto.subtle.importKey("raw",encoder.encode(secret),"PBKDF2",false,["deriveKey"]);
    return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600000,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  }
  async function seal(key,bytes,label){
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encoder.encode(label)},key,bytes);
    return {iv,data};
  }
  function unseal(key,item,label){
    return crypto.subtle.decrypt({name:"AES-GCM",iv:item.iv,additionalData:encoder.encode(label)},key,item.data);
  }
  function keys(){return Object.keys(localStorage).filter(k=>k.startsWith("clair-")&&k!==stateKey)}
  function clearPlaintext(){
    for(const key of keys())localStorage.removeItem(key);
    for(const key of Object.keys(sessionStorage).filter(k=>k.startsWith("clair-")))sessionStorage.removeItem(key);
  }
  async function lock(db,secret){
    const rows=await transaction(db,"readonly",store=>store.getAll());
    if(rows.some(row=>row.localClientId===recordId))throw new Error("Coffre déjà fermé.");
    const salt=crypto.getRandomValues(new Uint8Array(16)),key=await derive(secret,salt);
    const local=Object.fromEntries(keys().map(k=>[k,localStorage.getItem(k)]));
    const photos=[],files=[];
    for(const {blob,...meta} of rows){
      photos.push({...meta,blobType:blob.type});
      files.push(await seal(key,await blob.arrayBuffer(),meta.localClientId));
    }
    const header=await seal(key,encoder.encode(JSON.stringify({local,photos})),"journal-v1");
    localStorage.setItem(stateKey,"sealing");
    await transaction(db,"readwrite",store=>{
      store.clear();return store.put({localClientId:recordId,version:1,salt,header,files});
    });
    clearPlaintext();
    localStorage.setItem(stateKey,"locked");
  }
  async function unlock(db,envelope,secret){
    const key=await derive(secret,envelope.salt);
    const {local,photos}=JSON.parse(new TextDecoder().decode(await unseal(key,envelope.header,"journal-v1")));
    const records=[];
    for(const [i,{blobType,...meta}] of photos.entries()){
      const bytes=await unseal(key,envelope.files[i],meta.localClientId);
      records.push({...meta,blob:new Blob([bytes],{type:blobType})});
    }
    localStorage.setItem(stateKey,"opening");
    for(const [name,value] of Object.entries(local))localStorage.setItem(name,value);
    await transaction(db,"readwrite",store=>{
      store.delete(recordId);for(const record of records)store.put(record);
    });
    localStorage.removeItem(stateKey);
  }
  async function exclusive(action){
    return navigator.locks.request("clair-workspace",{ifAvailable:true},async lease=>{
      if(!lease)throw new Error("Ferme les autres onglets de Clair avant de continuer.");
      const db=await openDatabase();
      try{return await action(db)}finally{db.close()}
    });
  }
  function display(locked){
    $("confirmField").hidden=locked;$("confirmSecret").required=!locked;
    $("returnJournal").hidden=locked;
    $("secret").autocomplete=locked?"current-password":"new-password";
    $("submitVault").textContent=locked?"Déverrouiller":"Chiffrer et verrouiller";
    $("vaultHelp").textContent=locked?"Le journal et les photos en attente sont chiffrés sur cet appareil.":"Le verrouillage manuel chiffre le journal et les photos en attente. Choisis au moins 12 caractères. Garde ce code en lieu sûr, il est indispensable pour rouvrir le coffre. Après ouverture, le journal reste lisible sur cet appareil jusqu’au prochain verrouillage.";
  }
  async function recover(db){
    const envelope=await transaction(db,"readonly",store=>store.get(recordId));
    if(envelope){clearPlaintext();localStorage.setItem(stateKey,"locked")}
    else localStorage.removeItem(stateKey);
    display(Boolean(envelope));return envelope;
  }
  display(Boolean(localStorage.getItem(stateKey)));
  if(!navigator.locks||!crypto.subtle||!window.indexedDB){
    $("submitVault").disabled=true;$("vaultStatus").textContent="Ce navigateur ne fournit pas le chiffrement et le verrouillage inter-onglets requis.";return;
  }
  exclusive(recover).catch(error=>{$("vaultStatus").textContent=error.message});
  $("vaultForm").onsubmit=async event=>{
    event.preventDefault();const secret=$("secret").value;
    $("submitVault").disabled=true;$("vaultStatus").textContent="Traitement sur cet appareil…";
    try{
      await exclusive(async db=>{
        const expectedLocked=localStorage.getItem(stateKey)!==null;
        const envelope=await recover(db);
        if(expectedLocked!==Boolean(envelope))throw new Error("État du coffre actualisé. Réessaie.");
        if(envelope){await unlock(db,envelope,secret);location.replace("index.html");return}
        if(secret!==$("confirmSecret").value)throw new Error("Les deux codes diffèrent.");
        await lock(db,secret);display(true);$("vaultStatus").textContent="Coffre verrouillé.";
      });
    }catch(error){$("vaultStatus").textContent=error.name==="OperationError"?"Code incorrect ou coffre illisible.":error.message}
    finally{$("submitVault").disabled=false;$("vaultForm").reset()}
  };
})();
