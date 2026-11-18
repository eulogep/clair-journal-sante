// Drafts exist only in memory. Typing and adjusting a draft never calls the API.
(() => {
  const {$,reportLocked,parse,info,findFoodDefinition,round,shiftDate,get,date,repeatedFoodEntry,audit,save,render,maybeSync,toast}=window.ClairJournal;
  const fields = {
    sleep: ["hours", "Sommeil (h)"], activity: ["minutes", "Durée (min)"],
    weight: ["kg", "Poids (kg)"], hydration: ["ml", "Volume (ml)"],
    wellbeing: ["score", "Énergie (sur 5)"], food: ["grams", "Portion (g)"]
  };
  let draft;
  let edited=false;
  $("draftPreview").addEventListener("input",()=>{edited=true});
  function inputField(label, control) {
    const wrapper=document.createElement("label");
    wrapper.append(document.createTextNode(label),control);
    return wrapper;
  }
  function preview() {
    const text=$("naturalEntry").value.trim();
    const root=$("draftPreview");
    root.replaceChildren();
    $("remoteAnalysis").checked=false;
    draft=null;edited=false;
    if(!text || /^(nouveau jour|supprime|retire|en fait|cette séance)/i.test(text))return;
    const parsed=parse(text);
    draft={text,entries:parsed.entries,uncertain:parsed.uncertain};
    parsed.entries.forEach(entry=>{
      const details=document.createElement("details"), caption=document.createElement("summary");
      const controls=document.createElement("div");
      controls.className="draft-controls";
      const category=document.createElement("select");
      for(const [key,[name]] of Object.entries(info))category.add(new Option(name,key));
      category.value=entry.category;
      const title=document.createElement("input");
      title.maxLength=500;title.value=entry.title;
      const time=document.createElement("input");
      time.type="time";
      const mentioned=parsed.entries.length===1?text.match(/(?:^|\s)à\s+(\d{1,2})\s*(?:h|:)\s*(\d{2})?\b/i):null;
      if(mentioned && +mentioned[1]<24 && +(mentioned[2]||0)<60)entry.values.observedTime=mentioned[1].padStart(2,"0")+":"+(mentioned[2]||"00");
      time.value=entry.values.observedTime||"";
      function describe(){
        const label=info[entry.category][0];
        caption.textContent=(entry.title.startsWith(label)?entry.title:label+" · "+entry.title)+(time.value?" · "+time.value:"");
      }
      function configure(){
        controls.replaceChildren(inputField("Catégorie",category),inputField("Libellé",title),inputField("Heure déclarée",time));
        const metric=fields[entry.category];
        if(metric){
          const [key,label]=metric,amount=document.createElement("input");
          amount.type="number";amount.step=key==="score"?"1":"any";amount.min=key==="score"?"1":"0";
          if(key==="score")amount.max="5";
          if(key==="hours")amount.max="24";
          amount.value=entry.values[key]??"";
          amount.oninput=()=>{
            if(!amount.validity.valid)return;
            const value=amount.value===""?null:amount.valueAsNumber;
            entry.values[key]=value;
            if(key==="grams"){
              const food=findFoodDefinition(entry);
              ["calories","protein","carbs","fat"].forEach((name,i)=>{
                entry.values[name]=food&&value!==null?round(food[3+i]*value/100,i===0?0:1):null;
              });
              entry.values.confidence=food&&value!==null?"moyenne":"non précisée";
              if(food)title.value=value===null?food[1]:value+" g de "+food[1];
            }else if(value!==null)title.value=info[entry.category][0]+" · "+value+" "+({hours:"h",kg:"kg",minutes:"min",ml:"ml",score:"/5"}[key]);
            entry.title=title.value;describe();
          };
          controls.append(inputField(label,amount));
        }
        describe();
      }
      category.onchange=()=>{
        entry.category=category.value;entry.estimated=entry.category==="food";
        entry.values=time.value?{observedTime:time.value}:{};
        entry.title=title.value=info[entry.category][0];configure();
      };
      title.oninput=()=>{entry.title=title.value.trim()||info[entry.category][0];describe()};
      time.oninput=()=>{entry.values.observedTime=time.value||null;describe()};
      configure();details.append(caption,controls);root.append(details);
    });
  }
  function takeDraft(text){
    if(draft?.text!==text)return null;
    for(const field of $("draftPreview").querySelectorAll("input")){
      if(!field.validity.valid){
        field.closest("details").open=true;field.reportValidity();return false;
      }
    }
    return {entries:draft.entries,uncertain:draft.entries.filter(e=>e.category==="food"&&!Number.isFinite(e.values.calories)).map(e=>e.title+" · nutrition inconnue")};
  }
  function pairedInsight(days,end){
    const start=shiftDate(end,-29),groups=[[],[]];
    for(const [dayKey,day] of Object.entries(days)){
      if(dayKey<start||dayKey>end)continue;
      const hours=day.entries.filter(e=>e.category==="sleep").map(e=>e.values?.hours).filter(v=>Number.isFinite(v)&&v>0&&v<=24);
      const scores=day.entries.filter(e=>e.category==="wellbeing").map(e=>e.values?.score).filter(v=>Number.isFinite(v)&&v>=1&&v<=5);
      if(hours.length!==1||!scores.length)continue;
      groups[Number(hours[0]>7.5)].push(scores.reduce((a,b)=>a+b,0)/scores.length);
    }
    const mean=group=>(group.reduce((a,b)=>a+b,0)/group.length).toLocaleString("fr-FR",{maximumFractionDigits:1});
    if(groups.some(group=>group.length<3))return "Sur 30 jours, il faut au moins trois journées de chaque côté de 7 h 30 de sommeil, avec une durée et une énergie renseignées. Journées disponibles : "+groups[0].length+" et "+groups[1].length+".";
    return "Énergie moyenne déclarée sur 5 : "+mean(groups[1])+" après plus de 7 h 30 de sommeil ("+groups[1].length+" jours), et "+mean(groups[0])+" pour 7 h 30 ou moins ("+groups[0].length+" jours). Chaque journée compte une fois. Cette comparaison décrit tes saisies.";
  }
  function refresh(){
    if(!$("naturalEntry").value||$("naturalEntry").disabled){draft=null;$("draftPreview").replaceChildren()}
    const store=get();
    $("pairedInsight").textContent=pairedInsight(store.days,date());
    const root=$("conflictCopies");
    root.replaceChildren();
    for(const conflict of store.conflicts||[]){
      const row=document.createElement("details"),title=document.createElement("summary"),body=document.createElement("pre");
      title.textContent=conflict.dayDate+" · Copie locale de "+conflict.entry.title;
      body.textContent=JSON.stringify(conflict.entry,null,2);row.append(title,body);root.append(row);
    }
    $("conflictSection").hidden=!root.childElementCount;
  }
  function meals(){
    const select=$("mealHistory");select.replaceChildren();
    const choices=new Map();
    for(const [dayKey,day] of Object.entries(get().days).sort(([a],[b])=>b.localeCompare(a))){
      const groups=new Map();
      for(const entry of day.entries.filter(e=>e.category==="food")){
        const key=entry.mealId||entry.createdAt?.slice(0,16)+"|"+(entry.source||entry.id);
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(entry);
      }
      for(const group of groups.values()){
        const label=dayKey+" · "+group.map(e=>e.title).join(", ");
        select.add(new Option(label,group[0].id));choices.set(group[0].id,group);
      }
    }
    $("useMeal").disabled=!select.length||reportLocked(get().days[date()]);
    $("mealMessage").textContent=select.length?"":"Les aliments d’une même saisie apparaîtront ici.";
    $("useMeal").onclick=()=>{
      const store=get(),dayKey=date();
      if(reportLocked(store.days[dayKey]))return;
      const group=choices.get(select.value);if(!group)return;
      const day=store.days[dayKey]||={date:dayKey,status:"draft",entries:[],timezone:"Europe/Paris"};
      for(const original of group){
        const copy=repeatedFoodEntry(original);delete copy.values.observedTime;
        day.entries.push(copy);audit(store,"create",copy);
      }
      day.updatedAt=new Date().toISOString();save(store);$("mealsDialog").close();render();maybeSync();toast("Repas ajouté");
    };
    $("mealsDialog").showModal();
  }
  $("naturalEntry").addEventListener("input",preview);
  $("mealsBtn").onclick=meals;
  $("dismissMeals").onclick=()=>$("mealsDialog").close();
  $("goalTemplate").onchange=event=>{
    const sets={daily:["Tenir mon journal","Ajouter une observation","daily"],weekly:["Faire le point","Relire le bilan de la semaine","weekly"]};
    const values=sets[event.target.value];if(!values)return;
    [$("goalTitle").value,$("goalTaskTitle").value,$("goalTaskFrequency").value]=values;
  };
  window.ClairStudio={takeDraft,refresh,preview,pairedInsight,edited:()=>edited};
  refresh();
})();
