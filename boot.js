(() => {
  function mount(){
    if(localStorage.getItem("clair-vault-state")){
      location.replace("vault.html");
      return;
    }
    for(const src of ["api-client.js","progress-photos.js","progress-charts.js","ai-summaries.js","barcode-polyfill-loader.js","barcode-scanner.js","app.js","studio.js","rythme.js","fil-loom.js"]){
      const script=document.createElement("script");
      script.async=false;script.src=src;
      script.onerror=()=>{document.getElementById("parserNotice").textContent="Chargement incomplet. Rouvre Clair pour réessayer."};
      document.body.append(script);
    }
    // Hold a shared lease while this document can access the journal or photo queue.
    return new Promise(()=>{});
  }
  if(navigator.locks)navigator.locks.request("clair-workspace", {mode:"shared"}, mount);
  else mount();
  window.addEventListener("pageshow",event=>{if(event.persisted)location.reload()});
})();
