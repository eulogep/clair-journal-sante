const KEY="clair-health-journal-v2",CONSENT_KEY="clair-local-consent-v1",SYNC_KEY="clair-sync-enabled-v1",$=id=>document.getElementById(id);
const SHARE_HASH=globalThis.window?.location?.hash||"",PUBLIC_SHARE_TOKEN=SHARE_HASH.startsWith("#share=")?decodeURIComponent(SHARE_HASH.slice(7)):"",INVITATION_TOKEN=SHARE_HASH.startsWith("#invite=")?decodeURIComponent(SHARE_HASH.slice(8)):"";
const foods=[
  [["œuf","oeuf"],"Œuf",60,143,12.5,.7,9.5,true],[["riz"],"Riz cuit",100,130,2.7,28,.3,false],
  [["poulet"],"Poulet",100,165,31,0,3.6,false],[["yaourt grec"],"Yaourt grec",100,97,9,3.9,5,false],
  [["banane"],"Banane",120,89,1.1,22.5,.3,true],[["pomme"],"Pomme",150,52,.3,14,.2,true],
  [["pain"],"Pain",100,265,9,49,3.2,false],[["saumon"],"Saumon",100,208,20,0,13,false],
  [["avoine","flocons"],"Flocons d’avoine",100,379,13,68,7,false],[["miel"],"Miel",20,304,.3,82.4,0,false]
];
const info={food:["Alimentation","◒"],activity:["Activité","↗"],sleep:["Sommeil","☾"],weight:["Mesure","◇"],wellbeing:["Bien-être","✦"],hydration:["Hydratation","≈"],digestion:["Digestion privée","◌"],symptom:["Symptôme privé","!"],note:["Note","·"]};
const coachPermissionLabels={can_view_nutrition:"Nutrition et repas",can_view_activity:"Activité",can_view_hydration:"Hydratation",can_view_sleep:"Sommeil",can_view_weight:"Poids",can_view_wellbeing:"Bien-être",can_view_digestion:"Digestion",can_view_symptoms:"Symptômes déclarés",can_view_notes:"Notes",can_view_progress_photos:"Photos de progression",can_comment:"Commentaires",can_assign_goals:"Objectifs"};
let deferredPrompt,editingId=null,syncInFlight=false,syncQueued=false,syncTimer=null,lastSyncMessage="",lastSyncError=false,selectedProduct=null,barcodeScanner=null,favoriteProducts=[],savedRecipes=[],recipeIngredients=[],selectedRecipe=null,addInFlight=false,sharedLinks=[],accountContext=null,invitationLoading=false,activeInvitationToken=INVITATION_TOKEN,selectedCoachReport=null;
const today=()=>{let d=new Date();return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
function shiftDate(dayKey,delta){const d=new Date(`${dayKey}T12:00:00`);d.setDate(d.getDate()+delta);return d.toISOString().slice(0,10)}
function resolveDate(text,baseDate){
  const value=text.toLowerCase();
  if(/\bavant[- ]hier\b/.test(value))return shiftDate(baseDate,-2);
  if(/\bhier\b/.test(value))return shiftDate(baseDate,-1);
  if(/\baujourd['’]hui\b|\bce matin\b|\bce soir\b/.test(value))return baseDate;
  const weekdays={dimanche:0,lundi:1,mardi:2,mercredi:3,jeudi:4,vendredi:5,samedi:6};
  const match=value.match(/\b(dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi)(?:\s+dernier)?\b/);
  if(match){
    const current=new Date(`${baseDate}T12:00:00`),wanted=weekdays[match[1]];let delta=(current.getDay()-wanted+7)%7;
    if(delta===0||value.includes("dernier"))delta=delta||7;
    return shiftDate(baseDate,-delta);
  }
  return baseDate;
}
const normalizeReportStatus=status=>({open:"draft",closed:"completed"}[status]||status||"draft");
const reportLocked=day=>["completed","reviewed"].includes(normalizeReportStatus(day?.status));
const get=()=>{try{const store=JSON.parse(localStorage.getItem(KEY))||{days:{}};for(const day of Object.values(store.days||{}))day.status=normalizeReportStatus(day.status);return store}catch{return{days:{}}}};
const save=v=>localStorage.setItem(KEY,JSON.stringify(v)),id=()=>crypto.randomUUID?.()||`${Date.now()}-${Math.random()}`,round=(v,n=1)=>Math.round(v*10**n)/10**n;
const make=(category,title,source,values)=>({id:id(),category,title,source,values,createdAt:new Date().toISOString(),estimated:category==="food"||Boolean(values?.confidence),syncState:"new"});
function toast(message){$("toast").textContent=message;$("toast").classList.add("show");setTimeout(()=>$("toast").classList.remove("show"),2200)}
function syncEnabled(){return localStorage.getItem(SYNC_KEY)==="yes"}
function detachRemoteMappings(store){
  for(const day of Object.values(store.days||{}))for(const entry of day.entries||[]){delete entry.remoteId;delete entry.remoteVersion;entry.syncState="new"}
  store.pendingDeletes=[];delete store.syncAccountEmail;
}
function updateAccountUi(){
  const connected=ClairApi.isAuthenticated(),enabled=connected&&syncEnabled();
  $("accountBtn").textContent=connected?ClairApi.email():"Se connecter";$("syncNowBtn").disabled=!connected||syncInFlight;
  $("syncNowBtn").textContent=enabled?"Synchroniser maintenant":"Activer et synchroniser";
  $("manageProfileBtn").classList.toggle("hidden",!connected||!accountContext);$("disableSyncBtn").classList.toggle("hidden",!enabled);$("logoutBtn").classList.toggle("hidden",!connected);$("changePasswordBtn").classList.toggle("hidden",!connected);$("deleteAccountBtn").classList.toggle("hidden",!connected);
  $("syncTitle").textContent=connected?`Compte connecté : ${ClairApi.email()}`:"Aucun compte connecté";
  const roleLabels={student:"Élève",coach:"Coach",admin:"Administrateur"},role=accountContext?.role;
  $("accountRole").textContent=role?`Rôle attribué par le serveur : ${roleLabels[role]||role}`:"";$("accountRole").classList.toggle("hidden",!role);
  $("coachDashboardNav").classList.toggle("hidden",role!=="coach");
  $("goalsNav").classList.toggle("hidden",!connected||!["student","coach"].includes(role));
  $("photosNav").classList.toggle("hidden",!connected||!["student","coach"].includes(role));
  $("studentCommentsCard").classList.toggle("hidden",!connected||role!=="student");
  const managesConnections=connected&&(role==="student"||role==="coach");$("connectionPanel").classList.toggle("hidden",!managesConnections);$("coachConnectionFields").classList.toggle("hidden",role!=="coach");$("studentConnectionFields").classList.toggle("hidden",role!=="student");
  $("notificationPanel").classList.toggle("hidden",!connected);
  $("syncDescription").textContent=enabled?"Les modifications locales sont répliquées vers le compte. En cas de panne, elles restent sur cet appareil et seront reprises.":"La connexion seule n’envoie aucune donnée. La migration vers le serveur demande une action séparée.";
  $("syncStatus").textContent=lastSyncMessage||(enabled?"Synchronisation activée":"Stockage local uniquement");$("syncIndicator").className=lastSyncError?"error":(enabled?"active":"");
  $("storageMode").innerHTML=enabled?"<span></span> Local + compte synchronisé":"<span></span> Privé sur cet appareil";
  $("journalPrivacyDetail").textContent=enabled
    ?"Enregistrées sur cet appareil et synchronisées avec ton compte."
    :"Stockées uniquement dans ce navigateur. Rien n’est partagé sans ton action.";
  if(!connected){accountContext=null;sharedLinks=[];$("connectionPanel").classList.add("hidden");const shareRoot=$("shareLinksList");if(shareRoot)shareRoot.textContent="Connecte-toi pour gérer les liens.";const notificationRoot=$("notificationsList");if(notificationRoot)notificationRoot.textContent="Connecte-toi pour voir les notifications."}
}
async function loadAccountContext(){
  if(!ClairApi.isAuthenticated()){accountContext=null;updateAccountUi();return null}
  try{accountContext=await ClairApi.me();updateAccountUi();loadConnections();loadNotifications();if(accountContext.role==="student")loadStudentComments();if(INVITATION_TOKEN)handleInvitationLink();return accountContext}
  catch{accountContext=null;updateAccountUi();return null}
}
const listFromInput=id=>$(id).value.split(",").map(item=>item.trim()).filter(Boolean);
const optionalNumber=id=>$(id).value===""?null:Number($(id).value);
function fillProfileInput(id,value){$(id).value=value??""}
async function openProfile(){
  const context=accountContext||await loadAccountContext();if(!context){toast("Le profil est temporairement indisponible.");return}
  const student=context.role==="student",coach=context.role==="coach",profile=student?context.student_profile:context.coach_profile;
  $("profileTitle").textContent=student?"Mon profil élève":coach?"Mon profil coach":"Mon compte administrateur";
  $("profileRoleNotice").textContent="Le rôle est attribué côté serveur et ne peut pas être modifié ici.";
  $("studentProfileFields").classList.toggle("hidden",!student);$("coachProfileFields").classList.toggle("hidden",!coach);$("saveProfile").classList.toggle("hidden",!student&&!coach);
  if(student){
    fillProfileInput("studentFirstName",profile?.first_name);fillProfileInput("studentLastName",profile?.last_name);fillProfileInput("studentBirthDate",profile?.birth_date);fillProfileInput("studentHeight",profile?.height_cm);fillProfileInput("studentTargetWeight",profile?.target_weight_kg);fillProfileInput("studentFitnessLevel",profile?.fitness_level);fillProfileInput("studentTrainingFrequency",profile?.training_frequency);fillProfileInput("studentGoals",(profile?.goals||[]).join(", "));fillProfileInput("studentDietaryPreferences",(profile?.dietary_preferences||[]).join(", "));fillProfileInput("studentAllergies",(profile?.allergies||[]).join(", "));fillProfileInput("studentPhysicalLimitations",(profile?.physical_limitations||[]).join(", "));
  }else if(coach){
    fillProfileInput("coachFirstName",profile?.first_name);fillProfileInput("coachLastName",profile?.last_name);fillProfileInput("coachProfessionalTitle",profile?.professional_title);fillProfileInput("coachPhone",profile?.phone);fillProfileInput("coachSpecialties",(profile?.specialties||[]).join(", "));fillProfileInput("coachBiography",profile?.biography);
  }
  $("profileError").textContent="";$("profileDialog").showModal();
}
async function saveProfile(){
  if(!accountContext)return;
  $("saveProfile").disabled=true;$("profileError").textContent="";
  try{
    if(accountContext.role==="student")accountContext.student_profile=await ClairApi.updateStudentProfile({
      first_name:$("studentFirstName").value,last_name:$("studentLastName").value,birth_date:$("studentBirthDate").value||null,height_cm:optionalNumber("studentHeight"),target_weight_kg:optionalNumber("studentTargetWeight"),fitness_level:$("studentFitnessLevel").value||null,goals:listFromInput("studentGoals"),dietary_preferences:listFromInput("studentDietaryPreferences"),allergies:listFromInput("studentAllergies"),physical_limitations:listFromInput("studentPhysicalLimitations"),training_frequency:optionalNumber("studentTrainingFrequency")
    });
    else if(accountContext.role==="coach")accountContext.coach_profile=await ClairApi.updateCoachProfile({
      first_name:$("coachFirstName").value,last_name:$("coachLastName").value,professional_title:$("coachProfessionalTitle").value,biography:$("coachBiography").value,specialties:listFromInput("coachSpecialties"),phone:$("coachPhone").value
    });
    else return;
    $("profileDialog").close();toast("Profil enregistré");
  }catch(error){$("profileError").textContent=error.message}
  finally{$("saveProfile").disabled=false}
}
const relationshipStatusLabel=status=>({accepted:"Active",revoked:"Révoquée",pending:"En attente",declined:"Refusée"}[status]||status);
function permissionSummary(permissions){
  const active=Object.entries(permissions||{}).filter(([,value])=>value).map(([key])=>coachPermissionLabels[key]||key);
  return active.length?active.join(" · "):"Aucune donnée autorisée";
}
function emptyRoot(root,message){root.innerHTML="";root.textContent=message}
const notificationTypeLabels={
  coach_invitation_received:"Invitation reçue",
  coach_invitation_accepted:"Invitation acceptée",
  coach_invitation_declined:"Invitation refusée",
  student_report_completed:"Rapport complété",
  coach_report_reviewed:"Rapport relu",
  coach_comment_added:"Commentaire ajouté",
  goal_assigned:"Objectif attribué",
  task_completed:"Tâche terminée",
  progress_photo_uploaded:"Photo ajoutée",
  onedrive_connection_lost:"Connexion OneDrive interrompue"
};
function renderNotifications(notifications,rootId="notificationsList"){
  const root=$(rootId);root.innerHTML="";
  if(!notifications.length){root.textContent="Aucune notification.";return}
  for(const notification of notifications){
    const card=document.createElement("article"),head=document.createElement("div"),copy=document.createElement("div"),title=document.createElement("h4"),dateLabel=document.createElement("small"),body=document.createElement("p");
    card.className="relationship-card";head.className="relationship-card-head";title.textContent=notificationTypeLabels[notification.type]||notification.title;dateLabel.textContent=new Date(notification.created_at).toLocaleString("fr-FR");body.textContent=notification.body;copy.append(title,dateLabel);head.append(copy);card.append(head,body);
    if(!notification.read_at){const button=document.createElement("button");button.className="button outline";button.textContent="Marquer comme lu";button.onclick=async()=>{button.disabled=true;try{await ClairApi.markNotificationRead(notification.id);if(rootId==="coachDashboardNotifications")await loadCoachDashboard();else await loadNotifications()}catch(error){toast(error.message)}};card.appendChild(button)}
    root.appendChild(card);
  }
}
async function loadNotifications(){
  if(!ClairApi.isAuthenticated())return;
  emptyRoot($("notificationsList"),"Chargement…");
  try{renderNotifications(await ClairApi.listNotifications())}catch(error){emptyRoot($("notificationsList"),error.message)}
}
const goalStatusLabels={draft:"Brouillon",active:"En cours",completed:"Terminé",cancelled:"Annulé",expired:"Expiré"};
const goalPriorityLabels={low:"Priorité basse",medium:"Priorité normale",high:"Priorité haute"};
const goalFrequencyLabels={once:"Une fois",daily:"Chaque jour",weekly:"Chaque semaine"};
function renderGoals(goals){
  const root=$("goalsList");root.innerHTML="";$("goalsCount").textContent=`${goals.length} objectif${goals.length>1?"s":""}`;
  if(!goals.length){root.innerHTML='<div class="empty-state">Aucun objectif partagé pour le moment.</div>';return}
  for(const goal of goals){
    const card=document.createElement("article"),head=document.createElement("div"),copy=document.createElement("div"),title=document.createElement("h3"),meta=document.createElement("small"),progress=document.createElement("div"),bar=document.createElement("span"),description=document.createElement("p"),tasks=document.createElement("div");
    card.className="goal-card";head.className="goal-card-head";title.textContent=goal.title;meta.textContent=[goalStatusLabels[goal.status]||goal.status,goalPriorityLabels[goal.priority],accountContext?.role==="coach"?goal.student_name:goal.coach_name,goal.target_date?`Échéance ${dashboardDate(goal.target_date)}`:null].filter(Boolean).join(" · ");copy.append(title,meta);head.append(copy);progress.className="goal-progress";bar.style.width=`${Math.max(0,Math.min(100,goal.progress_percent))}%`;progress.appendChild(bar);description.textContent=goal.description||"Aucune description.";tasks.className="goal-tasks";
    for(const task of goal.tasks){
      const row=document.createElement("article"),taskCopy=document.createElement("div"),taskTitle=document.createElement("strong"),taskMeta=document.createElement("small");row.className="goal-task";taskTitle.textContent=task.title;taskMeta.textContent=[goalFrequencyLabels[task.frequency]||task.frequency,task.target_value!=null?`${task.target_value}${task.unit?` ${task.unit}`:""}`:null,`${task.completion_count} validation${task.completion_count>1?"s":""}`].filter(Boolean).join(" · ");taskCopy.append(taskTitle,taskMeta);row.appendChild(taskCopy);
      if(accountContext?.role==="student"&&goal.status==="active"){const button=document.createElement("button");button.className="button outline";button.textContent=task.completed_today?"Validée aujourd’hui":"Valider aujourd’hui";button.disabled=task.completed_today;button.onclick=()=>completeGoalTask(task.id);row.appendChild(button)}
      tasks.appendChild(row);
    }
    if(!goal.tasks.length)tasks.textContent="Aucune tâche associée.";
    card.append(head,progress,description,tasks);
    if(accountContext?.role==="coach"&&["draft","active"].includes(goal.status)){const actions=document.createElement("div"),complete=document.createElement("button"),cancel=document.createElement("button");actions.className="goal-actions";complete.className="button outline";complete.textContent="Marquer terminé";complete.onclick=()=>changeGoalStatus(goal.id,"completed");cancel.className="button ghost";cancel.textContent="Annuler";cancel.onclick=()=>changeGoalStatus(goal.id,"cancelled");actions.append(complete,cancel);card.appendChild(actions)}
    root.appendChild(card);
  }
}
function populateGoalStudents(relationships){
  const select=$("goalStudent"),eligible=relationships.filter(item=>item.status==="accepted"&&item.permissions?.can_assign_goals);select.innerHTML="";
  for(const relationship of eligible){const option=document.createElement("option");option.value=relationship.student_id;option.textContent=relationship.student_name;select.appendChild(option)}
  $("createGoalBtn").disabled=!eligible.length;
  if(!eligible.length){const option=document.createElement("option");option.textContent="Aucun élève n’autorise les objectifs";option.value="";select.appendChild(option)}
}
async function loadGoals(){
  if(!ClairApi.isAuthenticated()||!["student","coach"].includes(accountContext?.role))return;
  $("refreshGoalsBtn").disabled=true;$("goalsError").textContent="";$("goalsList").textContent="Chargement…";
  const coach=accountContext.role==="coach";$("coachGoalComposer").classList.toggle("hidden",!coach);$("goalsLead").textContent=coach?"Attribue uniquement des objectifs pratiques aux élèves qui l’autorisent.":"Valide tes tâches à ton rythme. Aucun objectif ne remplace un avis professionnel.";$("goalsListTitle").textContent=coach?"Objectifs attribués":"Mes objectifs";
  try{
    if(coach){const [goals,relationships]=await Promise.all([ClairApi.listGoals(),ClairApi.listCoachRelationships()]);populateGoalStudents(relationships);renderGoals(goals)}
    else renderGoals(await ClairApi.listGoals());
  }catch(error){$("goalsError").textContent=error.message;$("goalsList").textContent="Objectifs temporairement indisponibles."}
  finally{$("refreshGoalsBtn").disabled=false}
}
async function createGoal(){
  const studentId=$("goalStudent").value,title=$("goalTitle").value.trim(),taskTitle=$("goalTaskTitle").value.trim();$("goalComposerError").textContent="";
  if(!studentId||!title||!$("goalStartDate").value){$("goalComposerError").textContent="Choisis un élève, un titre et une date de début.";return}
  $("createGoalBtn").disabled=true;
  try{
    const tasks=taskTitle?[{title:taskTitle,frequency:$("goalTaskFrequency").value,target_value:$("goalTaskValue").value===""?null:Number($("goalTaskValue").value),unit:$("goalTaskUnit").value.trim()||null}]:[];
    await ClairApi.createGoal({student_id:studentId,title,description:$("goalDescription").value.trim()||null,start_date:$("goalStartDate").value,target_date:$("goalTargetDate").value||null,priority:$("goalPriority").value,status:"active",tasks});
    ["goalTitle","goalDescription","goalTaskTitle","goalTaskValue","goalTaskUnit"].forEach(id=>$(id).value="");toast("Objectif attribué");await loadGoals();
  }catch(error){$("goalComposerError").textContent=error.message}
  finally{$("createGoalBtn").disabled=false}
}
async function completeGoalTask(taskId){
  try{await ClairApi.completeTask(taskId,{});toast("Tâche validée");await loadGoals()}catch(error){toast(error.message)}
}
async function changeGoalStatus(goalId,status){
  try{await ClairApi.updateGoal(goalId,{status});toast(status==="completed"?"Objectif terminé":"Objectif annulé");await loadGoals()}catch(error){toast(error.message)}
}
function renderReportComments(rootId,comments,{coach=false}={}){
  const root=$(rootId);root.innerHTML="";
  if(!comments.length){root.textContent="Aucun commentaire.";return}
  for(const comment of comments){
    const card=document.createElement("article"),head=document.createElement("div"),body=document.createElement("p"),meta=document.createElement("small");card.className="comment-card";head.className="comment-head";meta.textContent=`${comment.reply_to?"Réponse de l’élève":comment.coach_name} · ${new Date(comment.created_at).toLocaleString("fr-FR")}${comment.edited_at?" · modifié":""}`;const linked=coach?selectedCoachReport?.report?.entries?.find(e=>e.id===comment.entry_id):get().days[date()]?.entries?.find(e=>e.remoteId===comment.entry_id);
    if(comment.entry_id)meta.textContent+=" · "+(linked?.title||"Entrée du journal");
    body.textContent=comment.body;head.appendChild(meta);card.append(head,body);
    if(!coach&&!comment.reply_to){
      const button=document.createElement("button");button.className="button outline";button.textContent="Répondre";
      button.onclick=async()=>{
        const response=prompt("Répondre au coach au sujet de cette entrée")?.trim();if(!response)return;
        try{await ClairApi.replyToComment(comment.id,response);await loadStudentComments()}catch(error){toast(error.message)}
      };card.append(button);
    }
    if(coach&&!comment.reply_to){const actions=document.createElement("div"),edit=document.createElement("button"),remove=document.createElement("button");actions.className="comment-actions";edit.className="button ghost";edit.textContent="Modifier";edit.onclick=async()=>{const body=prompt("Modifier le commentaire",comment.body)?.trim();if(!body)return;try{await ClairApi.updateReportComment(comment.id,body);await loadCoachReportComments()}catch(error){toast(error.message)}};remove.className="button ghost";remove.textContent="Supprimer";remove.onclick=async()=>{if(!confirm("Supprimer ce commentaire ?"))return;try{await ClairApi.deleteReportComment(comment.id);await loadCoachReportComments()}catch(error){toast(error.message)}};actions.append(edit,remove);card.appendChild(actions)}
    root.appendChild(card);
  }
}
async function loadCoachReportComments(){
  const reportId=selectedCoachReport?.report?.id;if(!reportId)return;
  $("coachReportComments").textContent="Chargement…";$("coachCommentSection").classList.remove("hidden");
  try{renderReportComments("coachReportComments",await ClairApi.listReportComments(reportId),{coach:true});$("coachCommentBody").disabled=false;$("addCoachCommentBtn").disabled=false}
  catch{$("coachReportComments").textContent="Commentaires non autorisés pour ce rapport.";$("coachCommentBody").disabled=true;$("addCoachCommentBtn").disabled=true}
}
async function addCoachComment(){
  const reportId=selectedCoachReport?.report?.id,body=$("coachCommentBody").value.trim();if(!reportId||!body)return;
  $("addCoachCommentBtn").disabled=true;
  try{await ClairApi.createReportComment(reportId,body,$("coachCommentEntry").value||null);$("coachCommentBody").value="";toast("Commentaire ajouté");await loadCoachReportComments()}catch(error){toast(error.message)}
  finally{$("addCoachCommentBtn").disabled=false}
}
async function loadStudentComments(){
  if(accountContext?.role!=="student"||!ClairApi.isAuthenticated())return;
  $("studentReportComments").textContent="Chargement…";
  try{const day=await ClairApi.getDay(date());renderReportComments("studentReportComments",await ClairApi.listReportComments(day.id))}
  catch(error){$("studentReportComments").textContent=error.status===404?"Aucun rapport synchronisé pour cette journée.":"Commentaires temporairement indisponibles."}
}
function renderCoachReport(report){
  const select=$("coachCommentEntry");
  select.replaceChildren(new Option("Rapport entier",""));
  for(const entry of report.entries||[])select.add(new Option(entry.title,entry.id));
  const labels={draft:"Brouillon",completed:"Complété",reviewed:"Relu",reopened:"Rouvert"},lines=[`Statut : ${labels[report.status]||report.status}`,`Date : ${new Date(`${selectedCoachReport.date}T12:00:00`).toLocaleDateString("fr-FR")}`,"",`Calories estimées : ${nutrientLabel(report,"calories"," kcal")}`,`Protéines : ${nutrientLabel(report,"protein"," g")}`,"",...(report.entries||[]).map(entry=>`• ${entry.title}`)];
  $("coachReportTitle").textContent=selectedCoachReport.studentName;$("coachReportContent").textContent=lines.join("\n");$("reviewCoachReportBtn").disabled=report.status!=="completed";$("reviewCoachReportBtn").textContent=report.status==="reviewed"?"Déjà relu":"Marquer comme relu";
}
async function openCoachReport(relationship,dayDate){
  selectedCoachReport={studentId:relationship.student_id,studentName:relationship.student_name,date:dayDate,report:null};$("coachReportError").textContent="";$("coachReportContent").textContent="Chargement…";$("coachReportComments").textContent="";$("coachCommentBody").value="";$("reviewCoachReportBtn").disabled=true;$("coachReportDialog").showModal();
  try{selectedCoachReport.report=await ClairApi.getAuthorizedStudentDay(relationship.student_id,dayDate);renderCoachReport(selectedCoachReport.report);await loadCoachReportComments()}catch(error){$("coachReportError").textContent=error.message;$("coachReportContent").textContent="Rapport indisponible."}
}
async function reviewCoachReport(){
  if(!selectedCoachReport)return;
  $("reviewCoachReportBtn").disabled=true;$("coachReportError").textContent="";
  try{selectedCoachReport.report=await ClairApi.reviewStudentReport(selectedCoachReport.studentId,selectedCoachReport.date);renderCoachReport(selectedCoachReport.report);toast("Rapport marqué comme relu")}catch(error){$("coachReportError").textContent=error.message}
}
const coachReportStatusLabel=status=>({completed:"Complété",reviewed:"Relu"}[status]||status);
const dashboardDate=value=>value?new Date(`${value}T12:00:00`).toLocaleDateString("fr-FR"):"—";
function addDashboardValue(root,label,value){
  const item=document.createElement("div"),name=document.createElement("span"),content=document.createElement("strong");name.textContent=label;content.textContent=value;item.append(name,content);root.appendChild(item);
}
function renderCoachDashboard(dashboard,notifications){
  const summary=dashboard.summary,metrics=$("coachDashboardMetrics");metrics.innerHTML="";
  [["Élèves liés",summary.total_students],["Actifs sur 7 jours",summary.active_students_7],["Invitations en attente",summary.pending_invitations],["Rapports sur 7 jours",summary.completed_reports_7],["À consulter",summary.unreviewed_reports],["Notifications non lues",summary.unread_notifications]].forEach(([label,value])=>addDashboardValue(metrics,label,String(value)));
  $("coachStudentCount").textContent=`${dashboard.students.length} élève${dashboard.students.length>1?"s":""}`;
  const studentsRoot=$("coachDashboardStudents");studentsRoot.innerHTML="";
  if(!dashboard.students.length)studentsRoot.innerHTML='<div class="empty-state">Aucun élève lié. Crée une invitation depuis Confidentialité.</div>';
  for(const student of dashboard.students){
    const card=document.createElement("article"),head=document.createElement("div"),avatar=document.createElement("span"),copy=document.createElement("div"),title=document.createElement("h3"),state=document.createElement("small"),permissions=document.createElement("p"),stats=document.createElement("div");
    card.className="coach-student-card";head.className="coach-student-head";avatar.className="coach-student-avatar";avatar.textContent=student.student_name.split(/\s+/).map(part=>part[0]).join("").slice(0,2).toUpperCase();title.textContent=student.student_name;state.textContent=student.last_report?`${coachReportStatusLabel(student.last_report.status)} · ${dashboardDate(student.last_report.date)}`:"Aucun rapport finalisé accessible";copy.append(title,state);head.append(avatar,copy);permissions.className="coach-permission-copy";permissions.textContent=student.authorized_categories.length?`Autorisations : ${student.authorized_categories.map(category=>info[category]?.[0]||category).join(" · ")}`:"Aucune catégorie du journal autorisée";stats.className="coach-card-stats";
    if(student.can_view_reports)addDashboardValue(stats,"Régularité",`${student.completed_days_7}/7 jours`);
    if(student.last_weight)addDashboardValue(stats,"Dernier poids",`${student.last_weight.kg} kg · ${dashboardDate(student.last_weight.date)}`);
    if(student.average_sleep_hours_7!=null)addDashboardValue(stats,"Sommeil moyen",`${student.average_sleep_hours_7} h`);
    if(student.latest_activity)addDashboardValue(stats,"Dernière activité",`${student.latest_activity.title} · ${dashboardDate(student.latest_activity.date)}`);
    if(student.unread_report_notifications)addDashboardValue(stats,"À lire",`${student.unread_report_notifications} notification${student.unread_report_notifications>1?"s":""}`);
    card.append(head,permissions,stats);
    if(student.can_view_reports&&!student.has_completed_report_today){const alert=document.createElement("p");alert.className="dashboard-alert";alert.textContent="Aucun rapport finalisé aujourd’hui.";card.appendChild(alert)}
    if(student.last_report){const button=document.createElement("button");button.className="button outline";button.textContent="Consulter le dernier rapport";button.onclick=()=>openCoachReport(student,student.last_report.date);card.appendChild(button)}
    studentsRoot.appendChild(card);
  }
  const reportsRoot=$("coachDashboardReports");reportsRoot.innerHTML="";
  if(!dashboard.recent_reports.length)reportsRoot.textContent="Aucun rapport finalisé accessible.";
  for(const report of dashboard.recent_reports){
    const row=document.createElement("button"),copy=document.createElement("span"),status=document.createElement("small");row.className="dashboard-report-row";copy.textContent=`${report.student_name} · ${dashboardDate(report.date)}`;status.textContent=coachReportStatusLabel(report.status);row.append(copy,status);row.onclick=()=>openCoachReport(report,report.date);reportsRoot.appendChild(row);
  }
  renderNotifications(notifications,"coachDashboardNotifications");
}
async function loadCoachDashboard(){
  if(accountContext?.role!=="coach"||!ClairApi.isAuthenticated())return;
  $("refreshCoachDashboardBtn").disabled=true;$("coachDashboardError").textContent="";$("coachDashboardMetrics").textContent="Chargement…";$("coachDashboardStudents").textContent="Chargement…";$("coachDashboardReports").textContent="Chargement…";$("coachDashboardNotifications").textContent="Chargement…";
  try{const [dashboard,notifications]=await Promise.all([ClairApi.getCoachDashboard(),ClairApi.listNotifications(10)]);renderCoachDashboard(dashboard,notifications)}catch(error){$("coachDashboardError").textContent=error.message;$("coachDashboardMetrics").textContent="Dashboard temporairement indisponible."}
  finally{$("refreshCoachDashboardBtn").disabled=false}
}
function relationshipCard(relationship,owner){
  const card=document.createElement("article"),head=document.createElement("div"),copy=document.createElement("div"),title=document.createElement("h4"),status=document.createElement("small"),summary=document.createElement("p");
  card.className="relationship-card";head.className="relationship-card-head";title.textContent=owner==="coach"?relationship.student_name:relationship.coach_name;status.textContent=relationshipStatusLabel(relationship.status);summary.textContent=permissionSummary(relationship.permissions);copy.append(title,status);head.append(copy);card.append(head,summary);
  if(owner==="student"&&relationship.status==="accepted"){
    const editor=document.createElement("div");editor.className="permission-editor";
    for(const [key,label] of Object.entries(coachPermissionLabels)){
      const row=document.createElement("label"),checkbox=document.createElement("input");checkbox.type="checkbox";checkbox.dataset.permissionKey=key;checkbox.checked=Boolean(relationship.permissions[key]);row.append(checkbox,document.createTextNode(` ${label}`));editor.appendChild(row);
    }
    const actions=document.createElement("div"),saveButton=document.createElement("button"),revokeButton=document.createElement("button");actions.className="dialog-actions";saveButton.className="button primary";saveButton.textContent="Enregistrer les permissions";saveButton.onclick=async()=>{saveButton.disabled=true;try{const permissions={};editor.querySelectorAll("[data-permission-key]").forEach(input=>permissions[input.dataset.permissionKey]=input.checked);await ClairApi.updateCoachPermissions(relationship.id,permissions);toast("Permissions mises à jour");await loadConnections()}catch(error){toast(error.message)}finally{saveButton.disabled=false}};revokeButton.className="button danger";revokeButton.textContent="Révoquer";revokeButton.onclick=()=>revokeConnection(relationship,"student");actions.append(revokeButton,saveButton);card.append(editor,actions);
  }else if(owner==="coach"&&relationship.status==="accepted"){
    const actions=document.createElement("div"),dateInput=document.createElement("input"),viewButton=document.createElement("button"),revokeButton=document.createElement("button");actions.className="dialog-actions";dateInput.type="date";dateInput.value=today();dateInput.setAttribute("aria-label","Date du rapport");viewButton.className="button primary";viewButton.textContent="Consulter le rapport";viewButton.onclick=()=>openCoachReport(relationship,dateInput.value||today());revokeButton.className="button danger";revokeButton.textContent="Révoquer la relation";revokeButton.onclick=()=>revokeConnection(relationship,"coach");actions.append(dateInput,viewButton,revokeButton);card.appendChild(actions);
  }
  return card;
}
function renderRelationships(rootId,relationships,owner){
  const root=$(rootId);root.innerHTML="";
  if(!relationships.length){root.textContent=owner==="coach"?"Aucun élève lié.":"Aucun coach lié.";return}
  relationships.forEach(relationship=>root.appendChild(relationshipCard(relationship,owner)));
}
function renderCoachInvitations(invitations){
  const root=$("coachInvitationsList");root.innerHTML="";
  if(!invitations.length){root.textContent="Aucune invitation.";return}
  const labels={active:"Active",expired:"Expirée",accepted:"Acceptée",declined:"Refusée",revoked:"Révoquée"};
  for(const invitation of invitations){
    const card=document.createElement("article"),head=document.createElement("div"),copy=document.createElement("div"),title=document.createElement("h4"),state=document.createElement("small"),details=document.createElement("p");card.className="relationship-card";head.className="relationship-card-head";title.textContent=[invitation.invited_first_name,invitation.invited_last_name].filter(Boolean).join(" ")||invitation.invited_email;state.textContent=labels[invitation.status]||invitation.status;details.textContent=invitation.invited_email;copy.append(title,state);head.append(copy);card.append(head,details);
    if(invitation.status==="active"){const button=document.createElement("button");button.className="button danger";button.textContent="Révoquer";button.onclick=async()=>{button.disabled=true;try{await ClairApi.revokeCoachInvitation(invitation.id);toast("Invitation révoquée");await loadConnections()}catch(error){toast(error.message)}finally{button.disabled=false}};card.appendChild(button)}
    root.appendChild(card);
  }
}
async function loadConnections(){
  if(!accountContext||!ClairApi.isAuthenticated())return;
  if(accountContext.role==="coach"){
    emptyRoot($("coachInvitationsList"),"Chargement…");emptyRoot($("coachRelationshipsList"),"Chargement…");
    try{const [invitations,relationships]=await Promise.all([ClairApi.listCoachInvitations(),ClairApi.listCoachRelationships()]);renderCoachInvitations(invitations);renderRelationships("coachRelationshipsList",relationships,"coach")}catch(error){emptyRoot($("coachInvitationsList"),error.message);emptyRoot($("coachRelationshipsList"),"Relations temporairement indisponibles.")}
  }else if(accountContext.role==="student"){
    emptyRoot($("studentRelationshipsList"),"Chargement…");
    try{renderRelationships("studentRelationshipsList",await ClairApi.listStudentRelationships(),"student")}catch(error){emptyRoot($("studentRelationshipsList"),error.message)}
  }
}
async function createCoachInvitation(){
  const email=$("coachInviteEmail").value.trim();$("coachInviteError").textContent="";$("coachInviteResult").classList.add("hidden");
  if(!email){$("coachInviteError").textContent="Indique l’adresse e-mail de l’élève.";return}
  $("createCoachInviteBtn").disabled=true;
  try{
    const invitation=await ClairApi.createCoachInvitation({invited_email:email,invited_first_name:$("coachInviteFirstName").value,invited_last_name:$("coachInviteLastName").value,expires_in_days:Number($("coachInviteExpiry").value)});$("coachInviteLink").value=invitation.url;$("coachInviteResult").classList.remove("hidden");$("coachInviteEmail").value="";$("coachInviteFirstName").value="";$("coachInviteLastName").value="";await loadConnections();toast("Invitation créée — copie le lien maintenant");
  }catch(error){$("coachInviteError").textContent=error.message}
  finally{$("createCoachInviteBtn").disabled=false}
}
async function revokeConnection(relationship,owner){
  if(!confirm("Révoquer immédiatement cette relation et tous ses accès ?"))return;
  try{if(owner==="coach")await ClairApi.revokeCoachRelationship(relationship.id);else await ClairApi.revokeStudentRelationship(relationship.id);toast("Relation révoquée");await loadConnections()}catch(error){toast(error.message)}
}
function invitationPermissionValues(){
  const permissions={};document.querySelectorAll("#invitationPermissions [data-coach-permission]").forEach(input=>permissions[input.dataset.coachPermission]=input.checked);return permissions;
}
function clearInvitationHash(){activeInvitationToken="";history.replaceState(null,"",window.location.pathname+window.location.search)}
async function handleInvitationLink(){
  if(!activeInvitationToken||invitationLoading)return;
  if(!ClairApi.isAuthenticated()){if(!$("authDialog").open)$("authDialog").showModal();toast("Connecte-toi avec l’adresse invitée.");return}
  invitationLoading=true;$("invitationError").textContent="";$("acceptInvitationBtn").disabled=false;$("declineInvitationBtn").disabled=false;
  try{
    const invitation=await ClairApi.resolveCoachInvitation(activeInvitationToken);$("invitationTitle").textContent=`Invitation de ${invitation.coach_name}`;$("invitationDetails").textContent=[invitation.coach_professional_title,`Valable jusqu’au ${new Date(invitation.expires_at).toLocaleDateString("fr-FR")}.`].filter(Boolean).join(" · ");document.querySelectorAll("#invitationPermissions [data-coach-permission]").forEach(input=>input.checked=false);if(!$("invitationDialog").open)$("invitationDialog").showModal();
  }catch(error){$("invitationTitle").textContent="Invitation indisponible";$("invitationDetails").textContent="Ce lien est invalide, expiré, déjà utilisé ou ne correspond pas à ce compte.";$("invitationError").textContent=error.message;$("acceptInvitationBtn").disabled=true;$("declineInvitationBtn").disabled=true;if(!$("invitationDialog").open)$("invitationDialog").showModal()}
  finally{invitationLoading=false}
}
async function acceptInvitation(){
  $("invitationError").textContent="";$("acceptInvitationBtn").disabled=true;$("declineInvitationBtn").disabled=true;
  try{await ClairApi.acceptCoachInvitation(activeInvitationToken,invitationPermissionValues());$("invitationDialog").close();clearInvitationHash();toast("Invitation acceptée");await loadConnections()}catch(error){$("invitationError").textContent=error.message;$("acceptInvitationBtn").disabled=false;$("declineInvitationBtn").disabled=false}
}
async function declineInvitation(){
  $("invitationError").textContent="";$("acceptInvitationBtn").disabled=true;$("declineInvitationBtn").disabled=true;
  try{await ClairApi.declineCoachInvitation(activeInvitationToken);$("invitationDialog").close();clearInvitationHash();toast("Invitation refusée");await loadConnections()}catch(error){$("invitationError").textContent=error.message;$("acceptInvitationBtn").disabled=false;$("declineInvitationBtn").disabled=false}
}
function remoteEntry(entry){
  return{id:entry.id,remoteId:entry.id,remoteVersion:entry.updated_at,category:entry.category,title:entry.title,source:entry.source,values:entry.values||{},estimated:entry.estimated,confidence:entry.confidence,createdAt:entry.created_at,updatedAt:entry.updated_at,syncState:"synced"};
}
async function reopenRemoteReport(dayDate){
  try{return await ClairApi.reopenReport(dayDate)}catch(error){if(error.status!==404)throw error;return null}
}
// La synchronisation ne réécrit jamais un instantané : chaque résultat réseau est
// appliqué à l'état local le plus récent (lecture, modification et écriture sans
// attente intermédiaire). Les saisies faites pendant un appel lent sont donc conservées.
const SYNC_ABORTED="SYNC_ABORTED";
const pendingRemoteId=pending=>typeof pending==="string"?pending:pending?.remoteId;
const entryFingerprint=entry=>JSON.stringify([entry.category,entry.title,entry.source,entry.values||{},Boolean(entry.estimated),entry.confidence??null,entry.updatedAt||null]);
const findLocalEntry=(store,dayDate,entryId)=>store.days?.[dayDate]?.entries?.find(item=>item.id===entryId);
function syncCommitter(){
  const hadStore=localStorage.getItem(KEY)!==null,generation=get().generation||null,email=ClairApi.email();
  return mutate=>{
    // Données locales effacées ou remplacées (import) pendant la synchro : on n'y touche plus.
    if(email!==ClairApi.email()||!ClairApi.isAuthenticated()||(hadStore&&localStorage.getItem(KEY)===null))throw new Error(SYNC_ABORTED);
    const store=get();if((store.generation||null)!==generation)throw new Error(SYNC_ABORTED);
    store.pendingDeletes||=[];const result=mutate(store);save(store);return result;
  };
}
function mergeRemoteDays(store,remoteDays,pushedStatuses){
  const pendingIds=new Set(store.pendingDeletes.map(pendingRemoteId));
  for(const remoteDay of remoteDays){
    store.days[remoteDay.date]||={date:remoteDay.date,timezone:remoteDay.timezone,status:remoteDay.status,entries:[],createdAt:remoteDay.created_at};
    const localDay=store.days[remoteDay.date];localDay.entries||=[];
    const remoteEntries=remoteDay.entries.filter(entry=>!pendingIds.has(entry.id));
    const remoteIds=new Set(remoteEntries.map(entry=>entry.id));
    localDay.entries=localDay.entries.filter(local=>!local.remoteId||local.syncState==="dirty"||remoteIds.has(local.remoteId));
    for(const entry of remoteEntries){
      const local=localDay.entries.find(item=>item.remoteId===entry.id||item.id===entry.id);
      if(!local)localDay.entries.push(remoteEntry(entry));
      else if(local.syncState==="synced"&&!local.remoteVersion&&entry.updated_at===local.updatedAt)local.remoteVersion=entry.updated_at;
      else if(local.syncState!=="dirty"&&local.syncState!=="new"&&new Date(entry.updated_at).getTime()>new Date(local.updatedAt||local.createdAt||0).getTime()){
        const fresh=remoteEntry(entry),localId=local.id;Object.assign(local,fresh,{id:localId});
      }
    }
    const changedDuringSync=remoteDay.date in pushedStatuses&&normalizeReportStatus(localDay.status)!==pushedStatuses[remoteDay.date];
    if(!changedDuringSync)localDay.status=normalizeReportStatus(remoteDay.status);
    localDay.completedAt=remoteDay.completed_at;localDay.reviewedAt=remoteDay.reviewed_at;localDay.reviewedBy=remoteDay.reviewed_by;localDay.reopenedAt=remoteDay.reopened_at;localDay.updatedAt=remoteDay.updated_at;
  }
}
async function syncAll({silent=false}={}){
  if(!ClairApi.isAuthenticated())return;
  if(syncInFlight){syncQueued=true;return}
  syncInFlight=true;syncQueued=false;lastSyncMessage="Synchronisation en cours…";lastSyncError=false;updateAccountUi();
  const commit=syncCommitter();
  try{
    commit(store=>{if(store.syncAccountEmail&&store.syncAccountEmail!==ClairApi.email())detachRemoteMappings(store)});
    for(const pending of [...(get().pendingDeletes||[])]){
      const remoteId=pendingRemoteId(pending);let done=false;
      try{if(pending.date)await reopenRemoteReport(pending.date);await ClairApi.deleteEntry(remoteId,pending.remoteVersion);done=true}
      catch(error){
        if(error.status===404)done=true;
        if(error.status===409&&error.message==="entry_conflict"){
          commit(store=>{store.conflicts||=[];store.conflicts.push({dayDate:pending.date,entry:{title:"Suppression différée",remoteId,source:"La version distante a changé depuis la demande de suppression."}})});
          done=true;
        }
      }
      if(!done)throw new Error("Suppression distante en attente");
      if(done)commit(store=>{store.pendingDeletes=store.pendingDeletes.filter(item=>pendingRemoteId(item)!==remoteId)});
    }
    const snapshot=get(),pushedStatuses={};
    for(const [dayDate,day] of Object.entries(snapshot.days||{})){
      const status=normalizeReportStatus(day.status);pushedStatuses[dayDate]=status;
      const hasLocalChanges=(day.entries||[]).some(entry=>!entry.remoteId||entry.syncState==="dirty");
      if(hasLocalChanges)await reopenRemoteReport(dayDate);
      for(const entry of day.entries||[]){
        const pushed=entryFingerprint(entry);
        if(!entry.remoteId){
          const created=await ClairApi.createEntry(entry,dayDate,`local-${entry.id}-${dayDate}`.slice(0,200));
          commit(store=>{
            const local=findLocalEntry(store,dayDate,entry.id);
            if(!local){store.pendingDeletes.push({remoteId:created.id,date:dayDate,remoteVersion:created.updated_at});return}
            local.remoteId=created.id;local.remoteVersion=created.updated_at;local.syncState=entryFingerprint(local)===pushed?"synced":"dirty";
          });
        }else if(entry.syncState==="dirty"){
          try {
            if(!entry.remoteVersion){
              const conflict=new Error("entry_conflict");conflict.status=409;throw conflict;
            }
            const updated=await ClairApi.updateEntry(entry.remoteId,entry);
            commit(store=>{
              const local=findLocalEntry(store,dayDate,entry.id);
              if(local?.remoteId!==entry.remoteId)return;
              local.remoteVersion=updated?.updated_at;
              if(entryFingerprint(local)===pushed)local.syncState="synced";
            });
          } catch(error) {
            if(error.status!==404&&(error.status!==409||error.message!=="entry_conflict"))throw error;
            let remote;
            if(error.status!==404){
              try{remote=(await ClairApi.getDay(dayDate)).entries.find(item=>item.id===entry.remoteId)}
              catch(readError){if(readError.status!==404)throw readError}
            }
            commit(store=>{
              const local=findLocalEntry(store,dayDate,entry.id);
              if(!local)return;
              store.conflicts||=[];
              store.conflicts.push({dayDate,entry:structuredClone(local)});
              if(remote)Object.assign(local,remoteEntry(remote),{id:entry.id});
              else store.days[dayDate].entries=store.days[dayDate].entries.filter(item=>item.id!==local.id);
            });
          }
        }
      }
      if(status==="completed"){
        if(!day.entries?.length)await ClairApi.setDayStatus(dayDate,"draft");
        await ClairApi.completeReport(dayDate);
      }else if(status==="reopened")await reopenRemoteReport(dayDate);
    }
    const remoteDays=await ClairApi.listDays(100);
    commit(store=>{mergeRemoteDays(store,remoteDays,pushedStatuses);store.syncAccountEmail=ClairApi.email()});
    localStorage.setItem(SYNC_KEY,"yes");const conflicts=get().conflicts?.length||0;lastSyncMessage=conflicts?"À jour · "+conflicts+" copie(s) en conflit dans Confidentialité":"À jour";lastSyncError=false;render();if(!silent)toast("Journal synchronisé");
  }catch(error){
    if(error.message===SYNC_ABORTED){syncQueued=false;lastSyncMessage="Synchronisation interrompue : les données locales ont été remplacées";lastSyncError=false}
    else if(error.status===401){syncQueued=false}// message « session expirée » déjà affiché par l'événement dédié
    else{lastSyncMessage=error.message==="API_INDISPONIBLE"?"API indisponible — données conservées localement":error.message;lastSyncError=true;if(!silent)toast("Synchronisation reportée, aucune donnée locale perdue")}
  }finally{
    syncInFlight=false;updateAccountUi();
    if(syncQueued){syncQueued=false;maybeSync()}
  }
}
function maybeSync(){
  if(!syncEnabled()||!ClairApi.isAuthenticated())return;
  if(syncInFlight){syncQueued=true;return}
  clearTimeout(syncTimer);syncTimer=setTimeout(()=>syncAll({silent:true}),400);
}
function requestKey(text,dayKey){return`${dayKey}:${text.toLowerCase().trim().replace(/\s+/g," ")}`}
function isDuplicate(store,key){
  const timestamp=store.idempotency?.[key];
  return timestamp&&Date.now()-new Date(timestamp).getTime()<120000;
}
function rememberRequest(store,key){
  store.idempotency||={};store.idempotency[key]=new Date().toISOString();
  const cutoff=Date.now()-86400000;
  Object.keys(store.idempotency).forEach(item=>{if(new Date(store.idempotency[item]).getTime()<cutoff)delete store.idempotency[item]});
}
function validateImport(payload){
  if(!payload||typeof payload!=="object"||Array.isArray(payload)||!payload.days||typeof payload.days!=="object"||Array.isArray(payload.days))throw new Error("format");
  const dayKeys=Object.keys(payload.days);if(dayKeys.length>3660)throw new Error("volume");
  const days={};
  for(const dayKey of dayKeys){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(dayKey))throw new Error("date");
    const day=payload.days[dayKey];if(!day||!Array.isArray(day.entries)||day.entries.length>1000)throw new Error("entries");
    const entries=day.entries.map(entry=>{
      if(!entry||typeof entry!=="object"||typeof entry.id!=="string"||typeof entry.category!=="string"||typeof entry.source!=="string"||entry.source.length>10000)throw new Error("entry");
      if(entry.values&&typeof entry.values!=="object")throw new Error("values");
      return{id:entry.id.slice(0,200),mealId:typeof entry.mealId==="string"?entry.mealId.slice(0,100):undefined,category:entry.category.slice(0,50),title:String(entry.title||"").slice(0,500),source:entry.source,values:structuredClone(entry.values||{}),createdAt:String(entry.createdAt||new Date().toISOString()),updatedAt:entry.updatedAt?String(entry.updatedAt):undefined,estimated:Boolean(entry.estimated)};
    });
    const reportStatus=normalizeReportStatus(day.status);
    days[dayKey]={date:dayKey,timezone:"Europe/Paris",status:["draft","completed","reviewed","reopened"].includes(reportStatus)?reportStatus:"draft",entries,createdAt:day.createdAt?String(day.createdAt):undefined,updatedAt:day.updatedAt?String(day.updatedAt):undefined};
  }
  // Only restore catalogue data here. Session tokens and remote mutation queues belong to their original device.
  const products=Object.create(null);
  for(const product of Object.values(payload.products||{})){
    if(!product||!/^\d{8,14}$/.test(product.code)||typeof product.product_name!=="string")throw new Error("produit");
    products[product.code]={...product,product_name:product.product_name.slice(0,500)};
  }
  const recipes=(payload.recipes||[]).map(recipe=>{
    if(typeof recipe?.name!=="string"||!recipe.nutrition_per_serving||!Number.isInteger(recipe.servings)||recipe.servings<1||recipe.servings>100)throw new Error("recette");
    const nutrition={};
    for(const key of ["calories_estimated","protein_g","carbohydrates_g","fat_g","fiber_g","sodium_mg","calcium_mg"]){
      const value=recipe.nutrition_per_serving[key];
      if(value!=null&&(!Number.isFinite(value)||value<0))throw new Error("nutrition");
      nutrition[key]=value??null;
    }
    return {...recipe,id:String(recipe.id||id()).slice(0,200),name:recipe.name.slice(0,200),local:true,nutrition_per_serving:nutrition};
  });
  const conflicts=(payload.conflicts||[]).map(item=>{
    if(typeof item?.entry?.title!=="string"||typeof item.dayDate!=="string")throw new Error("copie");
    return {dayDate:item.dayDate,entry:structuredClone(item.entry)};
  });
  return{days,audit:[],generation:id(),products,recipes,conflicts};
}
function safetyMessage(text){
  const value=text.toLowerCase();
  const urgent=["douleur thoracique","difficulté à respirer","difficulte a respirer","perte de connaissance","sang dans les selles","vomissements persistants","malaise"];
  if(urgent.some(term=>value.includes(term)))return"Ce symptôme dépasse le cadre d’un journal de suivi. Une évaluation par un professionnel de santé est préférable. S’il est intense, inhabituel ou peut constituer une urgence, contacte immédiatement les services d’urgence de ton pays.";
  if(/douleur (?:intense|forte)|sympt[oô]me (?:persistant|répété)|déshydratation/.test(value))return"Ce symptôme mérite un avis professionnel, particulièrement s’il est intense, inhabituel ou persistant. Clair peut l’enregistrer, mais ne peut pas l’interpréter médicalement.";
  return"";
}
function audit(store,action,entry,before=null){
  store.audit||=[];
  store.audit.push({id:id(),action,entryId:entry?.id||null,category:entry?.category||null,before,after:entry?structuredClone(entry):null,at:new Date().toISOString()});
}
function yesterday(day){
  const d=new Date(`${day}T12:00:00`);d.setDate(d.getDate()-1);return d.toISOString().slice(0,10);
}
function findFoodDefinition(entry){
  const label=entry.title.toLowerCase();
  return foods.find(food=>food[0].some(key=>label.includes(key))||label.includes(food[1].toLowerCase()));
}
function command(text,store,dayKey){
  const normalized=text.toLowerCase().replace(/,/g,"."),day=store.days[dayKey];
  if(!day?.entries?.length)return null;

  let match=normalized.match(/^(?:supprime|retire|enlève|enleve)\s+(?:le |la |les |l['’])?(.+?)[.!]?$/);
  if(match){
    const target=match[1].trim().replace(/^(?:dernier|dernière|plus récent)\s+/,""),items=day.entries.map((entry,index)=>({entry,index})),titleMatches=items.filter(item=>item.entry.title.toLowerCase().includes(target)),matches=titleMatches.length?titleMatches:items.filter(item=>item.entry.source.toLowerCase().includes(target));
    if(!matches.length)return{ok:false,message:`Je n’ai pas trouvé « ${target} » dans cette journée.`};
    if(matches.length>1&&!/dernier|dernière|plus récent/.test(normalized))return{ok:false,message:`J’ai trouvé ${matches.length} entrées correspondant à « ${target} ». Précise « supprime le dernier ${target} » ou utilise le bouton × de l’entrée concernée.`};
    const index=matches.at(-1).index;
    const [removed]=day.entries.splice(index,1);if(removed.remoteId){store.pendingDeletes||=[];store.pendingDeletes.push({remoteId:removed.remoteId,date:dayKey,remoteVersion:removed.remoteVersion})}audit(store,"delete",removed,structuredClone(removed));
    return{ok:true,message:`${removed.title} a été supprimé.`};
  }

  if(/(?:c['’]était|c'etait|était|etait)\s+hier\b/.test(normalized)){
    let category=null;
    if(/séance|seance|activité|activite|entraînement|entrainement/.test(normalized))category="activity";
    if(/repas|mangé|mange|aliment/.test(normalized))category="food";
    const index=day.entries.findLastIndex(entry=>!category||entry.category===category);
    if(index<0)return{ok:false,message:"Je n’ai pas trouvé l’entrée à déplacer."};
    const [moved]=day.entries.splice(index,1),targetDate=yesterday(dayKey),before=structuredClone(moved);
    if(moved.remoteId){store.pendingDeletes||=[];store.pendingDeletes.push({remoteId:moved.remoteId,date:dayKey,remoteVersion:moved.remoteVersion});delete moved.remoteId}moved.syncState="new";
    store.days[targetDate]||={date:targetDate,status:"draft",entries:[]};
    moved.updatedAt=new Date().toISOString();store.days[targetDate].entries.push(moved);audit(store,"move",moved,{...before,date:dayKey});
    return{ok:true,message:`${moved.title} a été déplacé au ${new Date(`${targetDate}T12:00:00`).toLocaleDateString("fr-FR",{day:"numeric",month:"long"})}.`};
  }

  const correctionWords=/\b(?:en fait|corrige|correction|faisait|plutôt|plutot|mais)\b/;
  if(correctionWords.test(normalized)){
    const definition=foods.find(food=>food[0].some(key=>normalized.includes(key)));
    const grams=[...normalized.matchAll(/(\d+(?:\.\d+)?)\s*(kg|g)\b/g)];
    const quantity=grams.at(-1);
    if(quantity){
      const matches=day.entries.map((entry,index)=>({entry,index})).filter(item=>item.entry.category==="food"&&(!definition||findFoodDefinition(item.entry)===definition));
      if(!matches.length)return{ok:false,message:"Je n’ai pas trouvé l’aliment à corriger."};
      if(matches.length>1&&!/dernier|dernière|plus récent/.test(normalized))return{ok:false,message:`Plusieurs entrées peuvent correspondre à cette correction. Précise « le dernier ${definition?.[1]||"aliment"} » ou utilise le bouton modifier.`};
      const index=matches.at(-1).index;
      const entry=day.entries[index],before=structuredClone(entry),food=definition||findFoodDefinition(entry);
      if(!food)return{ok:false,message:"Cet aliment n’est pas encore calculable automatiquement."};
      const value=+quantity[1]*(quantity[2]==="kg"?1000:1),factor=value/100;
      entry.values={...entry.values,grams:round(value,0),calories:round(food[3]*factor,0),protein:round(food[4]*factor),carbs:round(food[5]*factor),fat:round(food[6]*factor),confidence:"moyenne"};
      entry.title=`${round(value,0)} g ${food[1]}`;entry.updatedAt=new Date().toISOString();entry.syncState=entry.remoteId?"dirty":"new";audit(store,"update",entry,before);
      return{ok:true,message:`Correction enregistrée : ${entry.title}.`};
    }
  }
  return null;
}
function parse(text){
  const s=text.toLowerCase().replace(/,/g,"."),entries=[],uncertain=[];
  let m=s.match(/(?:dormi|sommeil(?: de)?)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(?:h|heures?)/);if(m)entries.push(make("sleep",`Sommeil : ${m[1]} h`,text,{hours:+m[1],quality:/très bien|tres bien|réparateur/.test(s)?"bonne":/mal dormi|mauvais/.test(s)?"faible":null}));
  m=s.match(/(?:pèse|pese|poids(?: de)?)[^\d]{0,8}(\d+(?:\.\d+)?)\s*kg/);if(m)entries.push(make("weight",`Poids : ${m[1]} kg`,text,{kg:+m[1]}));
  m=s.match(/(\d+(?:\.\d+)?)\s*(l|ml)\s+(?:d['’]?)?eau/);if(m){let ml=m[2]==="l"?+m[1]*1000:+m[1];entries.push(make("hydration",`Eau : ${ml} ml`,text,{ml}))}
  m=s.match(/(?:fait|séance de|seance de|entraînement(?: de)?|entrainement(?: de)?)\s+(?:(\d+)\s*h\s*)?(?:(\d+)\s*(?:min|minutes)\s*)?(?:de\s+)?([^.!]+)/);
  if(m&&!/mang/.test(m[3])){
    const sets=s.match(/(\d+)\s*s[ée]ries?\s*(?:de|x)?\s*(\d+)?/),load=s.match(/(\d+(?:\.\d+)?)\s*kg\b/),distance=s.match(/(\d+(?:\.\d+)?)\s*km\b/);
    entries.push(make("activity",m[3].trim().replace(/^(?:pendant|durant)\s+/,""),text,{minutes:(+m[1]||0)*60+(+m[2]||0)||null,sets:sets?+sets[1]:null,repetitions:sets?.[2]?+sets[2]:null,loadKg:load?+load[1]:null,distanceKm:distance?+distance[1]:null,intensity:/intense|difficile|forte/.test(s)?"élevée":/facile|légère|legere/.test(s)?"faible":null}));
  }
  if(!entries.some(entry=>entry.category==="activity")){
    const timed=s.match(/(couru|marché|marche|nagé|pédalé)\s+(?:pendant\s+)?(\d+(?:\.\d+)?)\s*(min|h)/);
    if(timed)entries.push(make("activity","Activité · "+timed[0],text,{minutes:Number(timed[2])*(timed[3]==="h"?60:1)}));
  }
  foods.forEach(f=>{let match=f[0].map(key=>new RegExp(`(?<![a-zà-ÿœ])${key}s?(?![a-zà-ÿœ])`,"iu").exec(s)).find(Boolean);if(!match)return;let pos=match.index,before=s.slice(Math.max(0,pos-22),pos),q=before.match(/(\d+(?:\.\d+)?)\s*(kg|g)?(?:\s+(?:de|d['’]))?\s*$/),amount=q?+q[1]:1,hasMass=Boolean(q?.[2]);
    if(!hasMass&&!f[7]){entries.push(make("food",`${q?q[1]+" ":""}${f[1]} — quantité à confirmer`,text,{grams:null,calories:null,protein:null,carbs:null,fat:null,confidence:"très faible"}));uncertain.push(`${f[1]} : indique le poids réellement consommé`);return}
    let grams=hasMass?(q[2]==="kg"?amount*1000:amount):amount*f[2],factor=grams/100;
    entries.push(make("food",`${q?q[0].trim()+" ":""}${f[1]}`,text,{grams:round(grams,0),calories:round(f[3]*factor,0),protein:round(f[4]*factor),carbs:round(f[5]*factor),fat:round(f[6]*factor),confidence:hasMass?"moyenne":"faible"}));if(!q)uncertain.push(`${f[1]} : portion moyenne supposée`)});
  if(!entries.some(entry=>entry.category==="hydration")){
    m=s.match(/(\d+)\s*verres?\s+(?:d['’]?)?eau/);if(m)entries.push(make("hydration",`Eau : environ ${+m[1]*250} ml`,text,{ml:+m[1]*250,confidence:"faible"}));
  }
  m=s.match(/(\d+)?\s*(cafés?|cafes?)\b/);if(m){const count=+m[1]||1;entries.push(make("hydration",`${count} café${count>1?"s":""}`,text,{drink:"café",count,caffeineMgEstimated:count*80,confidence:"faible"}))}
  m=s.match(/(?:énergie|energie)[^\d]{0,8}([1-5])(?:\/5)?/);if(m)entries.push(make("wellbeing",`Énergie : ${m[1]}/5`,text,{score:+m[1]}));
  const digestionTerms=["ballonnement","reflux","transit","selles","digestion","ventre"];
  const foundDigestion=digestionTerms.filter(term=>s.includes(term));
  if(foundDigestion.length)entries.push(make("digestion","Observation digestive",text,{symptoms:foundDigestion,notes:text.trim(),privateByDefault:true}));
  const symptomTerms=["douleur","malaise","vomissement","respirer","déshydratation","deshydratation","sang dans les selles","perte de connaissance"];
  if(symptomTerms.some(term=>s.includes(term)))entries.push(make("symptom","Symptôme déclaré",text,{notes:text.trim(),privateByDefault:true}));
  if(!entries.some(entry=>entry.category==="wellbeing")&&/\b(?:fatigué|fatigue|stressé|stresse|faim|humeur|courbatures?)\b/.test(s))entries.push(make("wellbeing","Sensation déclarée",text,{fatigue:/fatigué|fatigue/.test(s),stress:/stressé|stresse/.test(s),hunger:/\bfaim\b/.test(s),soreness:/courbatures?/.test(s),notes:text.trim()}));
  if(!entries.length)entries.push(make("note",text.trim(),text,{}));return{entries,uncertain};
}
const date=()=>$("entryDate").value||today();
const journalDateFormat=new Intl.DateTimeFormat("fr-FR",{
  weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"UTC"
});
function nutrientLabel(day,key,unit=""){
  const foods=day.entries.filter(entry=>entry.category==="food");
  const known=foods.map(entry=>entry.values?.grams===null&&entry.values?.confidence==="très faible"?null:entry.values?.[key]).filter(Number.isFinite);
  if(!known.length)return "—";
  const sum=round(known.reduce((a,b)=>a+b,0),key==="calories"?0:1);
  return sum.toLocaleString("fr-FR")+unit+(known.length<foods.length?" (partiel)":"");
}
const totals=day=>(day?.entries||[]).reduce((a,e)=>{if(e.category==="food"){a.k+=e.values.calories||0;a.p+=e.values.protein||0;a.c+=e.values.carbs||0;a.f+=e.values.fat||0}return a},{k:0,p:0,c:0,f:0});
function entryDetail(entry){
  if(entry.category==="food"){
    const values=entry.values||{},known=["calories","protein","carbs","fat"].every(key=>Number.isFinite(values[key]));
    const minerals=values.source==="open_food_facts"||values.source==="recipe"?` · Sodium ${values.sodiumMg??"—"} mg · Calcium ${values.calciumMg??"—"} mg`:"";
    return (known?`${values.calories} kcal · ${values.protein} g protéines · ${values.carbs} g glucides · ${values.fat} g lipides`:"Quantité ou valeurs nutritionnelles à confirmer")+minerals;
  }
  return entry.values?.minutes?`${entry.values.minutes} minutes`:"Enregistré depuis ta saisie";
}
function render(){
  const selectedDate=date();
  const day=get().days[selectedDate]||{entries:[]};
  $("journalDate").dateTime=selectedDate;
  $("journalDate").textContent=journalDateFormat.format($("entryDate").valueAsDate||new Date(`${today()}T12:00:00Z`));
  const status=normalizeReportStatus(day.status),closed=reportLocked(day),statusLabels={draft:"En cours",completed:"Complété",reviewed:"Relu",reopened:"Rouvert"};
  $("toggleDayStatus").textContent=statusLabels[status]||"En cours";$("toggleDayStatus").classList.toggle("closed",closed);
  $("summaryEyebrow").textContent=closed?"BILAN DE LA JOURNÉE":"BILAN PROVISOIRE";
  $("naturalEntry").disabled=closed;$("analyzeBtn").disabled=closed;$("naturalEntry").placeholder=closed?"Ce rapport est terminé. Rouvre-le pour ajouter une information.":"Ex. J’ai mangé 3 œufs et 200 g de riz. J’ai dormi 7 h et fait 45 min de course…";
  document.querySelectorAll("[data-prompt]").forEach(button=>button.disabled=closed);
  $("totalCalories").textContent=nutrientLabel(day,"calories");
  $("totalProtein").textContent=nutrientLabel(day,"protein"," g");
  $("totalCarbs").textContent=nutrientLabel(day,"carbs"," g");
  $("totalFat").textContent=nutrientLabel(day,"fat"," g");
  $("entryCount").textContent=`${day.entries.length} entrée${day.entries.length>1?"s":""}`;
  let root=$("timeline");root.innerHTML="";if(!day.entries.length)root.innerHTML='<div class="empty-state">Rien pour le moment. Ajoute une phrase pour commencer la journée.</div>';
  [...day.entries].reverse().forEach(e=>{let n=$("timelineTemplate").content.firstElementChild.cloneNode(true),i=info[e.category]||info.note,repeat=n.querySelector(".repeat-entry");n.querySelector(".timeline-icon").textContent=i[1];n.querySelector(".timeline-category").textContent=i[0];n.querySelector("time").textContent=e.values?.observedTime||new Date(e.createdAt).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"});n.querySelector("h3").textContent=e.title;n.querySelector("p").textContent=entryDetail(e);n.querySelector("small").textContent=e.estimated?`Estimation · confiance ${e.values?.confidence||e.confidence||"non précisée"}`:"Déclaré par toi";repeat.classList.toggle("hidden",e.category!=="food");repeat.disabled=closed;repeat.onclick=()=>repeatFoodEntry(e.id);n.querySelector(".edit-entry").disabled=closed;n.querySelector(".delete-entry").disabled=closed;n.querySelector(".edit-entry").onclick=()=>openEdit(e.id);n.querySelector(".delete-entry").onclick=()=>remove(e.id);root.appendChild(n)});
  const signals=$("daySignals");
  signals.replaceChildren();
  for(const category of ["sleep","activity","weight"]){
    const entry=day.entries.find(item=>item.category===category);
    if(!entry)continue;
    const row=document.createElement("div");
    row.className="signal";
    row.textContent=entry.title;
    signals.append(row);
  }
  window.ClairStudio?.refresh();
  window.ClairFil?.refresh();

}
function openEdit(entryId){
  const entry=get().days[date()]?.entries.find(item=>item.id===entryId);if(!entry)return;
  editingId=entryId;$("editTitle").value=entry.title||"";$("editSource").value=entry.source||"";
  const food=entry.category==="food",metric={activity:["Durée (minutes)","minutes"],sleep:["Sommeil (heures)","hours"],weight:["Poids (kg)","kg"],hydration:["Hydratation (ml)","ml"],wellbeing:["Score (1 à 5)","score"]}[entry.category];
  $("editFoodFields").classList.toggle("hidden",!food);$("editMetricField").classList.toggle("hidden",!metric);
  if(food){$("editGrams").value=entry.values.grams??"";$("editCalories").value=entry.values.calories??"";$("editProtein").value=entry.values.protein??"";$("editCarbs").value=entry.values.carbs??"";$("editFat").value=entry.values.fat??""}
  if(metric){$("editMetricLabel").textContent=metric[0];$("editMetric").dataset.key=metric[1];$("editMetric").value=entry.values[metric[1]]??""}
  $("editDialog").showModal();
}
function saveEdit(){
  const store=get(),entry=store.days[date()]?.entries.find(item=>item.id===editingId);if(!entry)return;
  const before=structuredClone(entry);entry.title=$("editTitle").value.trim()||entry.title;entry.source=$("editSource").value.trim()||entry.source;
  const readNumber=field=>field.value===""?null:field.valueAsNumber;
  if(entry.category==="food"){
    for(const [key,name] of Object.entries({grams:"Grams",calories:"Calories",protein:"Protein",carbs:"Carbs",fat:"Fat"})){
      const input=$("edit"+name);if(!input.reportValidity())return;
      entry.values[key]=readNumber(input);
    }
    entry.values.confidence="saisie manuelle";
  }
  const field=$("editMetric"),key=field.dataset.key;
  if(!$("editMetricField").classList.contains("hidden")&&key){if(!field.reportValidity())return;entry.values[key]=readNumber(field)}
  entry.updatedAt=new Date().toISOString();entry.syncState=entry.remoteId?"dirty":"new";audit(store,"update",entry,before);store.days[date()].updatedAt=entry.updatedAt;save(store);$("editDialog").close();editingId=null;render();maybeSync();toast("Correction enregistrée et totaux recalculés");
}
function toggleDay(){
  const store=get();store.days[date()]||={date:date(),timezone:"Europe/Paris",status:"draft",entries:[],createdAt:new Date().toISOString()};
  const day=store.days[date()],completing=!reportLocked(day);day.status=completing?"completed":"reopened";day.updatedAt=new Date().toISOString();audit(store,completing?"complete_report":"reopen_report",{id:`day:${date()}`,category:"day",...day});save(store);render();maybeSync();toast(completing?"Rapport complété":"Rapport rouvert");
}
async function add(){
  const text=$("naturalEntry").value.trim();if(!text)return;
  if(addInFlight)return;
  let s=get();const isNewDay=/^\s*nouveau jour\b/i.test(text);
  if(isNewDay){
    const previous=date(),target=previous===today()?shiftDate(previous,1):today(),remaining=text.replace(/^\s*nouveau jour\s*[:;,.-]?\s*/i,"").trim();
    s.days[previous]||={date:previous,timezone:"Europe/Paris",status:"draft",entries:[],createdAt:new Date().toISOString()};s.days[previous].status="completed";s.days[previous].updatedAt=new Date().toISOString();
    s.days[target]||={date:target,timezone:"Europe/Paris",status:"draft",entries:[],createdAt:new Date().toISOString()};s.days[target].status="draft";save(s);$("entryDate").value=target;
    if(!remaining){$("naturalEntry").value="";render();toast(`Nouvelle fiche ouverte pour le ${new Date(`${target}T12:00:00`).toLocaleDateString("fr-FR",{day:"numeric",month:"long"})}`);return}
    $("naturalEntry").value=remaining;return add();
  }
  const baseDate=date(),key=requestKey(text,baseDate);
  if(isDuplicate(s,key)){$("parserNotice").textContent="Cette saisie vient déjà d’être enregistrée. Aucun doublon n’a été créé.";return}
  const result=command(text,s,date());
  if(result){
    if(result.ok){rememberRequest(s,key);s.days[date()].updatedAt=new Date().toISOString();save(s);$("naturalEntry").value="";
  if(typeof navigator!=="undefined"&&!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)navigator.vibrate?.(15);$("parserNotice").textContent="";$("healthWarning").classList.add("hidden");render();maybeSync();toast(result.message)}
    else $("parserNotice").textContent=result.message;
    return;
  }
  const draft=window.ClairStudio?.takeDraft(text);
  if(draft===false)return;
  let parsed=draft||parse(text),warning=safetyMessage(text),agentProvider="";
  if(ClairApi.isAuthenticated()&&syncEnabled()&&$("remoteAnalysis").checked&&!window.ClairStudio?.edited()){
    $("remoteAnalysis").checked=false;
    addInFlight=true;$("analyzeBtn").disabled=true;$("parserNotice").textContent="Analyse sécurisée en cours…";
    try{
      const result=await ClairApi.extractJournal(text,baseDate);
      parsed={
        entries:result.entries.map(item=>({
          ...make(item.category,item.title,item.source,item.values||{}),
          estimated:Boolean(item.estimated),
          confidence:item.confidence||null
        })),
        uncertain:result.uncertainties||[]
      };
      warning=result.safety_message||warning;agentProvider=result.provider==="deepseek"?"DeepSeek V4 Pro":result.provider==="openai"?"OpenAI":"analyse locale sécurisée";
    }catch{
      agentProvider="mode hors ligne";
    }finally{
      addInFlight=false;$("analyzeBtn").disabled=false;
    }
    // L'analyse distante peut durer plusieurs secondes : on repart de l'état local actuel
    // pour ne pas écraser une synchronisation ou une modification survenue entre-temps.
    s=get();
  }
  const targetDate=resolveDate(text,baseDate),targetKey=requestKey(text,targetDate);
  if(targetKey!==key&&isDuplicate(s,targetKey)){$("parserNotice").textContent="Cette saisie vient déjà d’être enregistrée pour hier. Aucun doublon n’a été créé.";return}
  if(reportLocked(s.days[targetDate])){toast("Rouvre le rapport avant de le modifier");return}
  s.days[targetDate]||={date:targetDate,status:"draft",timezone:"Europe/Paris",entries:[],createdAt:new Date().toISOString()};const captureId=id();for(const entry of parsed.entries)if(entry.category==="food")entry.mealId=captureId;
  s.days[targetDate].entries.push(...parsed.entries);parsed.entries.forEach(entry=>audit(s,"create",entry));s.days[targetDate].updatedAt=new Date().toISOString();rememberRequest(s,targetKey);save(s);$("naturalEntry").value="";
  if(typeof navigator!=="undefined"&&!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)navigator.vibrate?.(15);
  const dateNote=targetDate!==baseDate?` Enregistré au ${new Date(`${targetDate}T12:00:00`).toLocaleDateString("fr-FR",{day:"numeric",month:"long"})}.`:"";
  const providerNote=agentProvider?` Analyse : ${agentProvider}.`:"";
  $("parserNotice").textContent=(parsed.uncertain.length?`À confirmer : ${parsed.uncertain.join(" · ")}.`:"")+dateNote+providerNote;
  $("healthWarning").textContent=warning;$("healthWarning").classList.toggle("hidden",!warning);render();maybeSync();toast(`${parsed.entries.length} ajout${parsed.entries.length>1?"s":""} enregistré${parsed.entries.length>1?"s":""}`)
}
function remove(entryId){let s=get(),entry=s.days[date()]?.entries.find(e=>e.id===entryId);if(!entry){render();toast("Cette entrée a déjà été supprimée");return}s.days[date()].entries=s.days[date()].entries.filter(e=>e.id!==entryId);if(entry.remoteId){s.pendingDeletes||=[];s.pendingDeletes.push({remoteId:entry.remoteId,date:date(),remoteVersion:entry.remoteVersion})}audit(s,"delete",entry,structuredClone(entry));save(s);render();maybeSync();toast("Entrée supprimée")}
function repeatedFoodEntry(original){
  const repeated=structuredClone(original);repeated.id=id();repeated.createdAt=new Date().toISOString();repeated.syncState="new";repeated.values={...repeated.values,repeatedFrom:original.id};delete repeated.remoteVersion;delete repeated.remoteId;delete repeated.updatedAt;return repeated;
}
function repeatFoodEntry(entryId){
  const store=get(),day=store.days[date()],original=day?.entries.find(entry=>entry.id===entryId);
  if(!original||original.category!=="food"||reportLocked(day))return;
  const repeated=repeatedFoodEntry(original);
  day.entries.push(repeated);day.updatedAt=repeated.createdAt;audit(store,"create",repeated);save(store);render();maybeSync();toast(`${original.title} ajouté à nouveau`);
}
function summary(permissions=null){
  let d=get().days[date()]||{entries:[]},by=c=>d.entries.filter(e=>e.category===c),label=new Date(`${date()}T12:00:00`).toLocaleDateString("fr-FR",{dateStyle:"long"});
  const lines=[`Bilan du ${label}`,"","Alimentation",`• Calories estimées : ${nutrientLabel(d,"calories"," kcal")}`,`• Protéines : ${nutrientLabel(d,"protein"," g")}`,`• Glucides : ${nutrientLabel(d,"carbs"," g")}`,`• Lipides : ${nutrientLabel(d,"fat"," g")}`];
  if(permissions?.food_details)lines.push(`Détail : ${by("food").map(e=>e.title).join(", ")||"non renseigné"}`);
  if(!permissions||permissions.activity)lines.push("",`Activité : ${by("activity").map(e=>e.title).join(", ")||"non renseignée"}`);
  if(permissions?.hydration)lines.push(`Hydratation : ${by("hydration").map(e=>e.title).join(", ")||"non renseignée"}`);
  if(!permissions||permissions.sleep)lines.push(`Sommeil : ${by("sleep").map(e=>`${e.values.hours} h`).join(", ")||"non renseigné"}`);
  if(!permissions||permissions.weight)lines.push(`Poids : ${by("weight").map(e=>`${e.values.kg} kg`).join(", ")||"non renseigné"}`);
  if(permissions?.wellbeing)lines.push(`Bien-être : ${by("wellbeing").map(e=>e.title).join(", ")||"non renseigné"}`);
  if(permissions?.digestion)lines.push(`Digestion : ${by("digestion").map(e=>e.title).join(", ")||"non renseignée"}`);
  if(permissions?.symptoms)lines.push(`Symptômes : ${by("symptom").map(e=>e.title).join(", ")||"non renseignés"}`);
  if(permissions?.notes)lines.push(`Notes : ${by("note").map(e=>e.title).join(", ")||"non renseignées"}`);
  lines.push("",d.entries.length<3?"Les données de cette journée sont encore partielles.":"Le bilan reprend uniquement les informations enregistrées.","","Les valeurs nutritionnelles sont des estimations basées sur les informations enregistrées.");
  return lines.join("\n");
}
const sharingPermissions=()=>({daily_summary:true,food_details:$("shareFoodDetails").checked,activity:$("shareActivity").checked,hydration:$("shareHydration").checked,sleep:$("shareSleep").checked,weight:$("shareWeight").checked,wellbeing:$("shareWellbeing").checked,digestion:$("shareDigestion").checked,symptoms:$("shareSymptoms").checked,notes:$("shareNotes").checked});
function openSummary(){
  $("summaryText").textContent=summary();$("shareLinkName").value=`Bilan du ${new Date(`${date()}T12:00:00`).toLocaleDateString("fr-FR")}`;$("shareLinkResult").classList.add("hidden");$("shareLinkError").textContent="";
  const available=ClairApi.isAuthenticated()&&syncEnabled();$("createShareLinkBtn").disabled=!available;$("secureSharePanel").classList.toggle("is-disabled",!available);
  if(!available)$("shareLinkError").textContent="Connecte ton compte et active la synchronisation pour créer un lien révocable.";
  $("summaryDialog").showModal();
}
async function createSecureShare(){
  if(!ClairApi.isAuthenticated()||!syncEnabled())return;
  $("createShareLinkBtn").disabled=true;$("shareLinkError").textContent="Synchronisation et création du lien…";
  try{
    await syncAll({silent:true});
    if(lastSyncError)throw new Error("La synchronisation doit réussir avant le partage.");
    const result=await ClairApi.createShare({name:$("shareLinkName").value.trim()||"Bilan santé",date_from:date(),date_to:date(),expires_in_days:+$("shareExpiryDays").value,permissions:sharingPermissions()});
    $("shareLinkOutput").value=result.url;$("shareLinkResult").classList.remove("hidden");$("shareLinkError").textContent="Lien créé. Il ne sera plus affiché après fermeture de cette fenêtre.";
    await loadShareLinks();
    if(navigator.share){try{await navigator.share({title:result.name,text:"Bilan santé partagé depuis Clair",url:result.url})}catch{}}
    else{await navigator.clipboard.writeText(result.url);toast("Lien sécurisé copié")}
  }catch(error){$("shareLinkError").textContent=error.message}
  finally{$("createShareLinkBtn").disabled=false}
}
const shareStatusLabel=status=>({active:"Actif",expired:"Expiré",revoked:"Révoqué"}[status]||status);
async function loadShareLinks(){
  const root=$("shareLinksList");
  if(!ClairApi.isAuthenticated()){sharedLinks=[];root.textContent="Connecte-toi pour gérer les liens.";return}
  root.textContent="Chargement…";
  try{sharedLinks=await ClairApi.listShares();renderShareLinks()}catch(error){root.textContent=error.message}
}
function renderShareLinks(){
  const root=$("shareLinksList");root.innerHTML="";
  if(!sharedLinks.length){root.textContent="Aucun lien de partage créé.";return}
  for(const link of sharedLinks){
    const card=document.createElement("article"),copy=document.createElement("div"),name=document.createElement("strong"),meta=document.createElement("small"),actions=document.createElement("div"),history=document.createElement("button"),revoke=document.createElement("button"),accesses=document.createElement("ul");
    card.className="share-link-card";name.textContent=link.name;meta.textContent=`${shareStatusLabel(link.status)} · expire le ${new Date(link.expires_at).toLocaleDateString("fr-FR")} · ${link.access_count} accès`;copy.append(name,meta);actions.className="share-link-actions";history.className="button outline";history.textContent="Voir les accès";history.onclick=()=>showShareAccesses(link.id,accesses);actions.append(history);
    if(link.status==="active"){revoke.className="button danger";revoke.textContent="Révoquer";revoke.onclick=()=>revokeSecureShare(link.id);actions.append(revoke)}
    accesses.className="share-access-list hidden";card.append(copy,actions,accesses);root.append(card);
  }
}
async function showShareAccesses(shareId,root){
  if(!root.classList.contains("hidden")){root.classList.add("hidden");return}
  root.classList.remove("hidden");root.textContent="Chargement…";
  try{
    const accesses=await ClairApi.listShareAccesses(shareId);root.innerHTML="";
    if(!accesses.length){root.textContent="Ce lien n’a pas encore été consulté.";return}
    for(const access of accesses){const item=document.createElement("li");item.textContent=new Date(access.accessed_at).toLocaleString("fr-FR");root.append(item)}
  }catch(error){root.textContent=error.message}
}
async function revokeSecureShare(shareId){
  if(!confirm("Révoquer ce lien immédiatement ? Il ne pourra plus être consulté."))return;
  try{await ClairApi.revokeShare(shareId);await loadShareLinks();toast("Lien révoqué")}catch(error){toast(error.message)}
}
function publicEntryLine(entry){
  const values=entry.values||{};
  if(entry.category==="food"&&Number.isFinite(values.calories))return`${entry.title} — ${values.calories} kcal`;
  if(entry.category==="activity"&&values.minutes)return`${entry.title} — ${values.minutes} min`;
  if(entry.category==="hydration"&&values.ml)return`${entry.title} — ${values.ml} ml`;
  if(entry.category==="weight"&&values.kg)return`Poids : ${values.kg} kg`;
  if(entry.category==="sleep"&&values.hours)return`Sommeil : ${values.hours} h`;
  return entry.title;
}
function formatPublicShare(data){
  const lines=[];
  for(const day of data.days){
    lines.push(`Bilan du ${new Date(`${day.date}T12:00:00`).toLocaleDateString("fr-FR",{dateStyle:"long"})}`);
    if(day.totals){
      for(const [label,key,unit] of [["Calories estimées","calories_estimated","kcal"],["Protéines","protein_g","g"],["Glucides","carbohydrates_g","g"],["Lipides","fat_g","g"],["Eau","water_ml","ml"]]){
        const coverage=day.totals.coverage?.[key],value=day.totals[key];
        const known=Number.isFinite(value)&&coverage!=="missing"&&(coverage||value!==0);
        lines.push(label+" : "+(known?round(value)+" "+unit+(coverage==="partial"?" (partiel)":""):"—"));
      }
    }
    if(day.entries.length){lines.push("",...day.entries.map(entry=>`• ${publicEntryLine(entry)}`))}
    lines.push("");
  }
  return lines.join("\n").trim()||"Aucune donnée autorisée n’est disponible pour cette période.";
}
async function loadPublicShare(token){
  $("publicShareDialog").showModal();
  try{
    const data=await ClairApi.resolvePublicShare(token);$("publicShareTitle").textContent=data.name;$("publicSharePeriod").textContent=`Du ${new Date(`${data.date_from}T12:00:00`).toLocaleDateString("fr-FR")} au ${new Date(`${data.date_to}T12:00:00`).toLocaleDateString("fr-FR")} · expiration ${new Date(data.expires_at).toLocaleString("fr-FR")}`;$("publicShareContent").textContent=formatPublicShare(data);$("publicShareDisclaimer").textContent=data.disclaimer;document.title=`${data.name} — Clair`;
  }catch{$("publicShareTitle").textContent="Lien indisponible";$("publicShareContent").textContent="Ce lien est invalide, expiré ou a été révoqué.";$("publicSharePeriod").textContent="";$("publicShareDisclaimer").textContent=""}
}
function move(n){let d=new Date(`${date()}T12:00:00`);d.setDate(d.getDate()+n);$("entryDate").value=d.toISOString().slice(0,10);render()}
function nav(view){
  const nextView=$(`${view}View`);
  const changed=nextView.classList.contains("hidden");
  document.querySelectorAll(".view").forEach(section=>section.classList.toggle("hidden",section!==nextView));
  document.querySelectorAll(".nav-link").forEach(button=>{
    const current=button.dataset.view===view;
    button.classList.toggle("active",current);
    if(current)button.setAttribute("aria-current","page");
    else button.removeAttribute("aria-current");
  });
  if(changed)window.scrollTo(0,0);
  if(view==="privacy"){loadShareLinks();loadNotifications()}
  else if(view==="coachDashboard")loadCoachDashboard();
  else if(view==="goals")loadGoals();
  else if(view==="photos")ClairPhotos.load();
  else if(view==="trends")ClairCharts.load();
  else if(view==="journal")loadStudentComments();
}
function productNutritionLabel(product){
  const value=(number,unit)=>number==null?"?":`${round(number)} ${unit}`;
  return`${value(product.calories_100g,"kcal")} · ${value(product.protein_100g,"g prot.")} · ${value(product.carbohydrates_100g,"g gluc.")} · ${value(product.fat_100g,"g lip.")} / 100 g`;
}
function renderProductResults(products){
  const root=$("productResults");root.innerHTML="";
  if(!products.length){root.textContent="Aucun produit trouvé. Tu peux toujours saisir l’aliment manuellement.";return}
  for(const product of products){
    const card=document.createElement("article"),copy=document.createElement("div"),title=document.createElement("h3"),meta=document.createElement("p"),nutrition=document.createElement("small"),button=document.createElement("button");
    card.className="product-result";title.textContent=product.product_name;meta.textContent=[product.brands,product.quantity,`Code ${product.code}`].filter(Boolean).join(" · ");nutrition.textContent=productNutritionLabel(product);button.className="button outline";button.textContent="Choisir";button.onclick=()=>selectProduct(product);
    copy.append(title,meta,nutrition);card.append(copy,button);root.appendChild(card);
  }
}
function selectProduct(product){
  selectedProduct=product;$("selectedProductName").textContent=product.product_name;$("selectedProductMeta").textContent=`${product.brands||"Marque non renseignée"} · ${productNutritionLabel(product)} · qualité ${product.data_quality}`;$("productGrams").value=product.default_grams||100;$("portionPanel").classList.remove("hidden");updateFavoriteActions();$("productGrams").focus();
}
function renderFavoriteProducts(){
  const root=$("favoriteProducts");root.innerHTML="";
  if(!favoriteProducts.length){root.textContent="Aucun favori pour le moment.";return}
  for(const product of favoriteProducts){
    const button=document.createElement("button"),name=document.createElement("strong"),details=document.createElement("small");button.className="favorite-product";name.textContent=product.product_name;details.textContent=`${round(product.default_grams,0)} g · ${product.brands||"sans marque"}`;button.append(name,details);button.onclick=()=>selectProduct(product);root.appendChild(button);
  }
}
async function loadFavoriteProducts(){
  $("favoriteProducts").textContent="Chargement…";
  try{favoriteProducts=await ClairApi.listFavoriteFoods();renderFavoriteProducts()}catch{favoriteProducts=[];$("favoriteProducts").textContent="Favoris temporairement indisponibles."}
}
function updateFavoriteActions(){
  $("saveFavoriteBtn").hidden=!ClairApi.isAuthenticated();
  const favorite=selectedProduct&&favoriteProducts.find(product=>product.code===selectedProduct.code);
  $("saveFavoriteBtn").textContent=favorite?"★ Mettre à jour la portion":"☆ Enregistrer comme favori";$("removeFavoriteBtn").classList.toggle("hidden",!favorite);
}
async function saveSelectedFavorite(){
  if(!selectedProduct)return;
  const grams=+$("productGrams").value;if(!grams||grams<=0){$("productError").textContent="Indique une portion valide avant d’enregistrer le favori.";return}
  $("saveFavoriteBtn").disabled=true;
  try{
    const saved=await ClairApi.saveFavoriteFood(selectedProduct.code,grams),index=favoriteProducts.findIndex(product=>product.code===saved.code);
    if(index>=0)favoriteProducts[index]=saved;else favoriteProducts.unshift(saved);selectedProduct={...selectedProduct,...saved};renderFavoriteProducts();updateFavoriteActions();toast("Produit favori enregistré");
  }catch(error){$("productError").textContent=error.message}
  finally{$("saveFavoriteBtn").disabled=false}
}
async function removeSelectedFavorite(){
  if(!selectedProduct)return;
  $("removeFavoriteBtn").disabled=true;
  try{await ClairApi.deleteFavoriteFood(selectedProduct.code);favoriteProducts=favoriteProducts.filter(product=>product.code!==selectedProduct.code);renderFavoriteProducts();updateFavoriteActions();toast("Produit retiré des favoris")}catch(error){$("productError").textContent=error.message}
  finally{$("removeFavoriteBtn").disabled=false}
}
function updateScannerAvailability(){
  const liveSupported=window.ClairBarcodeScanner?.isSupported(),detectorReady=typeof window.BarcodeDetector==="function",loading=window.ClairBarcodePolyfillState==="loading";
  $("startScannerBtn").disabled=!liveSupported;$("startScannerBtn").textContent=liveSupported?"Scanner en direct":"Vidéo directe indisponible";
  $("barcodePhotoInput").disabled=!detectorReady;$("captureBarcodeLabel").classList.toggle("is-disabled",!detectorReady);$("captureBarcodeLabel").setAttribute("aria-disabled",String(!detectorReady));
  if(liveSupported)$("scannerAvailability").textContent=`La caméra ne s’ouvre qu’après ton clic. Aucune image n’est conservée.${window.ClairBarcodePolyfillState==="ready"?" Décodeur local chargé.":""}`;
  else if(detectorReady)$("scannerAvailability").textContent="Vidéo directe indisponible. Le bouton Photographier permet de décoder une image sur cet appareil.";
  else if(loading){$("startScannerBtn").textContent="Préparation du scanner…";$("scannerAvailability").textContent="Le moteur de lecture local se prépare pour ce navigateur."}
  else $("scannerAvailability").textContent="Le lecteur n’a pas pu démarrer. Tu peux toujours saisir le numéro manuellement.";
}
function stopBarcodeScanner(){
  barcodeScanner?.stop();$("barcodeScannerPanel").classList.add("hidden");$("startScannerBtn").disabled=!window.ClairBarcodeScanner?.isSupported();
}
async function startBarcodeScanner(){
  $("productError").textContent="";$("scannerStatus").textContent="Autorise la caméra, puis place le code-barres dans le cadre.";$("barcodeScannerPanel").classList.remove("hidden");$("startScannerBtn").disabled=true;
  try{
    barcodeScanner=window.ClairBarcodeScanner.createScanner({
      video:$("barcodeVideo"),
      onStatus:status=>{if(status==="scanning")$("scannerStatus").textContent="Caméra active · place le code-barres dans le cadre.";if(status==="detect-error")$("scannerStatus").textContent="Lecture difficile · stabilise le produit et améliore l’éclairage."},
      onDetected:async code=>{
        $("barcodeScannerPanel").classList.add("hidden");$("startScannerBtn").disabled=false;$("productQuery").value=code;
        navigator.vibrate?.(80);toast(`Code ${code} détecté`);await searchProduct();
      }
    });
    await barcodeScanner.start();
  }catch(error){
    stopBarcodeScanner();
    const denied=error?.name==="NotAllowedError",missing=error?.name==="NotFoundError";
    $("productError").textContent=denied?"Accès à la caméra refusé. Autorise-la dans les réglages du navigateur ou saisis le code manuellement.":missing?"Aucune caméra compatible n’a été trouvée. Saisis le code manuellement.":"Le scanner caméra n’est pas disponible ici. Utilise la saisie manuelle.";
  }
}
async function scanBarcodePhoto(event){
  const file=event.target.files?.[0];if(!file)return;
  $("productError").textContent="";$("productResults").textContent="Analyse locale de la photo…";$("barcodePhotoInput").disabled=true;
  let source=file;
  try{
    await window.ClairBarcodePolyfillReady;
    if(typeof createImageBitmap==="function")source=await createImageBitmap(file);
    const code=await window.ClairBarcodeScanner.detectImage(source);
    if(!code)throw new Error("NOT_FOUND");
    $("productQuery").value=code;navigator.vibrate?.(80);toast(`Code ${code} détecté`);await searchProduct();
  }catch(error){
    $("productResults").innerHTML="";$("productError").textContent=error.message==="NOT_FOUND"?"Aucun code EAN/UPC détecté. Reprends la photo de plus près, bien éclairée et sans reflet.":"La photo n’a pas pu être analysée. Tu peux saisir le numéro manuellement.";
  }finally{
    source?.close?.();event.target.value="";updateScannerAvailability();
  }
}
let searchNumber=0;
function storedProducts(){
  return Object.values(get().products||{});
}
async function searchProduct(){
  const search=++searchNumber;
  const query=$("productQuery").value.trim();$("productError").textContent="";$("portionPanel").classList.add("hidden");selectedProduct=null;
  if(query.length<3){$("productError").textContent="Saisis au moins trois caractères ou un code-barres.";return}
  $("searchProductBtn").disabled=true;$("productResults").textContent="Recherche en cours…";
  const local=storedProducts().filter(p=>p.code===query||p.product_name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  try{
    if(!ClairApi.isAuthenticated()||navigator.onLine===false){
      renderProductResults(local);$("productError").textContent=local.length?"Catalogue sur cet appareil.":"Aucune fiche locale correspondante. La saisie du journal reste disponible.";return;
    }
    const result=/^(?:\d{8}|\d{12,14})$/.test(query)?await ClairApi.getProduct(query):await ClairApi.searchFoods(query);
    if(search===searchNumber)renderProductResults(result.products||[result]);
  }catch(error){
    if(search===searchNumber){renderProductResults(local);$("productError").textContent=local.length?"Fiches locales · recherche distante indisponible":error.message}
  }finally{if(search===searchNumber)$("searchProductBtn").disabled=false}
}
async function addSelectedProduct(){
  if(!selectedProduct)return;
  const grams=+$("productGrams").value;if(!grams||grams<=0){$("productError").textContent="Indique une quantité consommée valide.";return}
  const store=get(),day=store.days[date()];
  if(reportLocked(day)||grams>10000){$("productError").textContent="Vérifie la portion et le statut du rapport.";return}
  const product=selectedProduct;
  const scale=key=>Number.isFinite(product[key])?round(product[key]*grams/100):null;
  $("addProductBtn").disabled=true;
  try{
    const entry=make("food",grams+" g "+product.product_name,"Produit Open Food Facts "+product.code,{
      grams,calories:scale("calories_100g"),protein:scale("protein_100g"),carbs:scale("carbohydrates_100g"),
      fat:scale("fat_100g"),fiber:scale("fiber_100g"),sodiumMg:scale("sodium_mg_100g"),calciumMg:scale("calcium_mg_100g"),
      barcode:product.code,brand:product.brands,confidence:product.data_quality==="complete"?"moyenne":"faible",source:"open_food_facts"
    });
    store.products||={};store.products[product.code]=product;
    store.days[date()]||={date:date(),timezone:"Europe/Paris",status:"draft",entries:[],createdAt:new Date().toISOString()};store.days[date()].entries.push(entry);audit(store,"create",entry);store.days[date()].updatedAt=new Date().toISOString();save(store);$("productDialog").close();render();maybeSync();toast("Produit ajouté avec une estimation Open Food Facts");
  }catch(error){$("productError").textContent=error.message}
  finally{$("addProductBtn").disabled=false}
}
function recipeNutritionLabel(values){
  const value=(number,unit)=>number==null?"?":`${round(number)} ${unit}`;
  return`${value(values.calories_estimated,"kcal")} · ${value(values.protein_g,"g prot.")} · ${value(values.carbohydrates_g,"g gluc.")} · ${value(values.fat_g,"g lip.")} · Na ${value(values.sodium_mg,"mg")} · Ca ${value(values.calcium_mg,"mg")}`;
}
function renderRecipeList(){
  const root=$("recipeList");root.innerHTML="";
  if(!savedRecipes.length){root.textContent="Aucune recette enregistrée.";return}
  for(const recipe of savedRecipes){
    const button=document.createElement("button"),name=document.createElement("strong"),details=document.createElement("small");button.className="recipe-card";name.textContent=recipe.name;details.textContent=`${recipe.servings} portions · ${recipeNutritionLabel(recipe.nutrition_per_serving)} / portion`;button.append(name,details);button.onclick=()=>selectSavedRecipe(recipe);root.appendChild(button);
  }
}
function selectSavedRecipe(recipe){
  selectedRecipe=recipe;$("selectedRecipeName").textContent=recipe.name;$("selectedRecipeNutrition").textContent=`Par portion : ${recipeNutritionLabel(recipe.nutrition_per_serving)} · confiance ${recipe.confidence}`;$("consumedRecipeServings").value=1;$("selectedRecipePanel").classList.remove("hidden");
}
function onlineCatalog(){return ClairApi.isAuthenticated()&&navigator.onLine!==false}
function localIngredients(){
  const staples=foods.map((food,index)=>({code:"local-"+index,product_name:food[1],brands:"Référence estimative Clair",
    calories_100g:food[3],protein_100g:food[4],carbohydrates_100g:food[5],fat_100g:food[6]}));
  return [...storedProducts(),...staples];
}
async function loadRecipes(){
  savedRecipes=get().recipes||[];renderRecipeList();
  if(!onlineCatalog())return;
  try{savedRecipes=[...await ClairApi.listRecipes(),...(get().recipes||[])];renderRecipeList()}
  catch{$("recipeError").textContent="Les recettes de cet appareil restent disponibles."}
}
function createLocalRecipe(name,servings){
  const keys={calories_estimated:"calories_100g",protein_g:"protein_100g",carbohydrates_g:"carbohydrates_100g",fat_g:"fat_100g",fiber_g:"fiber_100g",calcium_mg:"calcium_mg_100g",sodium_mg:"sodium_mg_100g"};
  const perServing={};
  for(const [metric,key] of Object.entries(keys)){
    perServing[metric]=recipeIngredients.every(i=>Number.isFinite(i.product[key]))
      ?recipeIngredients.reduce((total,i)=>total+i.product[key]*i.grams/100,0)/servings:null;
  }
  const recipe={id:id(),local:true,name,servings,nutrition_per_serving:perServing,ingredients:structuredClone(recipeIngredients),confidence:"estimative"};
  const store=get();store.recipes||=[];store.recipes.unshift(recipe);save(store);
  return recipe;
}
function renderRecipeProductResults(products){
  const root=$("recipeProductResults");root.innerHTML="";
  if(!products.length){root.textContent="Aucun produit trouvé.";return}
  for(const product of products){
    const row=document.createElement("article"),copy=document.createElement("div"),name=document.createElement("strong"),details=document.createElement("small"),button=document.createElement("button");row.className="recipe-product-option";name.textContent=product.product_name;details.textContent=[product.brands,product.quantity,`Code ${product.code}`].filter(Boolean).join(" · ");button.className="button outline";button.textContent="Ajouter";button.onclick=()=>addRecipeIngredient(product);copy.append(name,details);row.append(copy,button);root.appendChild(row);
  }
}
function addRecipeIngredient(product){
  const existing=recipeIngredients.find(ingredient=>ingredient.product_code===product.code);
  if(existing){existing.grams+=100;toast("Quantité de l’ingrédient augmentée")}else recipeIngredients.push({product,product_code:product.code,product_name:product.product_name,brands:product.brands,grams:100});
  renderRecipeIngredients();
}
function renderRecipeIngredients(){
  const root=$("recipeIngredients");root.innerHTML="";
  if(!recipeIngredients.length){root.textContent="Ajoute au moins un produit.";return}
  recipeIngredients.forEach((ingredient,index)=>{
    const row=document.createElement("article"),copy=document.createElement("div"),name=document.createElement("strong"),details=document.createElement("small"),controls=document.createElement("div"),grams=document.createElement("input"),removeButton=document.createElement("button");row.className="recipe-ingredient";name.textContent=ingredient.product_name;details.textContent=ingredient.brands||`Code ${ingredient.product_code}`;controls.className="recipe-ingredient-controls";grams.type="number";grams.min="1";grams.max="100000";grams.step="1";grams.value=ingredient.grams;grams.setAttribute("aria-label",`Quantité de ${ingredient.product_name} en grammes`);grams.onchange=()=>{ingredient.grams=Math.max(1,+grams.value||1)};removeButton.className="button ghost";removeButton.textContent="Retirer";removeButton.onclick=()=>{recipeIngredients.splice(index,1);renderRecipeIngredients()};copy.append(name,details);controls.append(grams,removeButton);row.append(copy,controls);root.appendChild(row);
  });
}
async function searchRecipeProduct(){
  const query=$("recipeProductQuery").value.trim();$("recipeError").textContent="";
  if(query.length<3){$("recipeError").textContent="Saisis au moins trois caractères ou un code-barres.";return}
  if(!onlineCatalog()){
    renderRecipeProductResults(localIngredients().filter(p=>p.code===query||p.product_name.toLowerCase().includes(query.toLowerCase())));return;
  }
  $("searchRecipeProductBtn").disabled=true;$("recipeProductResults").textContent="Recherche en cours…";
  try{const digits=query.trim(),result=/^(?:\d{8}|\d{12,14})$/.test(digits)?await ClairApi.getProduct(digits):await ClairApi.searchFoods(query);renderRecipeProductResults(result.products||[result])}catch(error){$("recipeProductResults").innerHTML="";$("recipeError").textContent=error.message}
  finally{$("searchRecipeProductBtn").disabled=false}
}
async function saveRecipe(){
  const name=$("recipeName").value.trim(),servings=+$("recipeServings").value;$("recipeError").textContent="";
  if(!name){$("recipeError").textContent="Donne un nom à la recette.";return}
  if(!Number.isInteger(servings)||servings<1||servings>100){$("recipeError").textContent="Le nombre de portions doit être un entier positif.";return}
  if(!recipeIngredients.length){$("recipeError").textContent="Ajoute au moins un ingrédient.";return}
  $("saveRecipeBtn").disabled=true;
  try{
    const recipe=!onlineCatalog()||recipeIngredients.some(i=>i.product_code.startsWith("local-"))?createLocalRecipe(name,servings):await ClairApi.createRecipe({name,servings,ingredients:recipeIngredients.map(ingredient=>({product_code:ingredient.product_code,grams:ingredient.grams}))});savedRecipes.unshift(recipe);renderRecipeList();selectSavedRecipe(recipe);recipeIngredients=[];$("recipeName").value="";$("recipeServings").value=2;$("recipeProductQuery").value="";$("recipeProductResults").innerHTML="";renderRecipeIngredients();toast("Recette enregistrée");
  }catch(error){$("recipeError").textContent=error.message}
  finally{$("saveRecipeBtn").disabled=false}
}
async function addSelectedRecipeToJournal(){
  if(!selectedRecipe)return;
  const servings=+$("consumedRecipeServings").value;if(!servings||servings<=0||servings>100){$("recipeError").textContent="Indique un nombre de portions consommées valide.";return}
  const store=get(),day=store.days[date()];if(reportLocked(day)){$("recipeError").textContent="Ce rapport est terminé. Rouvre-le avant d’ajouter la recette.";return}
  $("addRecipeToJournalBtn").disabled=true;
  try{
    const portion=Object.fromEntries(Object.entries(selectedRecipe.nutrition_per_serving).map(([k,v])=>[k,Number.isFinite(v)?round(v*servings):null]));
    portion.confidence=selectedRecipe.confidence;
    const entry=make("food",`${round(servings)} portion${servings>1?"s":""} ${selectedRecipe.name}`,`Recette enregistrée « ${selectedRecipe.name} »`,{servings:round(servings),calories:portion.calories_estimated,protein:portion.protein_g,carbs:portion.carbohydrates_g,fat:portion.fat_g,fiber:portion.fiber_g,sodiumMg:portion.sodium_mg??null,calciumMg:portion.calcium_mg??null,recipeId:selectedRecipe.id,confidence:portion.confidence,source:"recipe"});
    store.days[date()]||={date:date(),timezone:"Europe/Paris",status:"draft",entries:[],createdAt:new Date().toISOString()};store.days[date()].entries.push(entry);audit(store,"create",entry);store.days[date()].updatedAt=new Date().toISOString();save(store);$("recipeDialog").close();render();maybeSync();toast("Recette ajoutée au journal");
  }catch(error){$("recipeError").textContent=error.message}
  finally{$("addRecipeToJournalBtn").disabled=false}
}
async function deleteSelectedRecipe(){
  if(!selectedRecipe||!confirm(`Supprimer la recette « ${selectedRecipe.name} » ? Les entrées déjà ajoutées au journal seront conservées.`))return;
  $("deleteRecipeBtn").disabled=true;
  try{if(selectedRecipe.local){const store=get();store.recipes=store.recipes.filter(r=>r.id!==selectedRecipe.id);save(store)}else await ClairApi.deleteRecipe(selectedRecipe.id);savedRecipes=savedRecipes.filter(recipe=>recipe.id!==selectedRecipe.id);selectedRecipe=null;$("selectedRecipePanel").classList.add("hidden");renderRecipeList();toast("Recette supprimée")}catch(error){$("recipeError").textContent=error.message}
  finally{$("deleteRecipeBtn").disabled=false}
}
async function authenticate(mode){
  const email=$("authEmail").value.trim(),password=$("authPassword").value,serverUrl=$("apiServerUrl").value.trim();
  $("authError").textContent="";
  if(!email||password.length<12){$("authError").textContent="Saisis une adresse valide et un mot de passe d’au moins 12 caractères.";return}
  if(ClairApi.isNativePlatform()&&!serverUrl){$("authError").textContent="Indique l’adresse HTTPS du serveur Clair pour utiliser un compte sur Android.";return}
  try{if(serverUrl)ClairApi.setBaseUrl(serverUrl)}catch(error){$("authError").textContent=error.message;return}
  $("loginBtn").disabled=true;$("registerBtn").disabled=true;
  try{
    if(mode==="register")await ClairApi.register(email,password);else await ClairApi.login(email,password);
    const store=get(),differentAccount=store.syncAccountEmail&&store.syncAccountEmail!==ClairApi.email();
    if(differentAccount)localStorage.setItem(SYNC_KEY,"no");
    $("authDialog").close();$("authPassword").value="";lastSyncMessage=differentAccount?"Nouveau compte détecté — synchronisation à confirmer":"Connecté — aucune donnée envoyée";lastSyncError=false;await loadAccountContext();toast(differentAccount?"Compte différent : confirme la migration avant tout envoi.":(mode==="register"?"Compte créé. La synchronisation reste désactivée.":"Connexion réussie. La synchronisation reste inchangée."));
    if(syncEnabled())syncAll({silent:true});
  }catch(error){$("authError").textContent=error.message==="API_INDISPONIBLE"?`Impossible de joindre l’API ${ClairApi.baseUrl()}. Vérifie l’adresse du serveur et la connexion.`:error.message}
  finally{$("loginBtn").disabled=false;$("registerBtn").disabled=false}
}
$("entryDate").value=today();$("goalStartDate").value=today();$("goalTargetDate").value=shiftDate(today(),7);$("analyzeBtn").onclick=add;$("naturalEntry").onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter")add()};document.querySelectorAll("[data-prompt]").forEach(b=>b.onclick=()=>{$("naturalEntry").value=b.dataset.prompt;$("naturalEntry").dispatchEvent(new Event("input"));$("naturalEntry").focus()});$("previousDay").onclick=()=>{move(-1);loadStudentComments()};$("nextDay").onclick=()=>{move(1);loadStudentComments()};$("entryDate").onchange=()=>{render();loadStudentComments()};document.querySelectorAll(".nav-link").forEach(b=>b.onclick=()=>nav(b.dataset.view));
document.querySelector(".brand").onclick=()=>nav("journal");
$("toggleDayStatus").onclick=toggleDay;$("closeEdit").onclick=()=>$("editDialog").close();$("cancelEdit").onclick=()=>$("editDialog").close();$("saveEdit").onclick=saveEdit;
$("accountBtn").onclick=()=>{if(ClairApi.isAuthenticated()){nav("privacy");toast("Compte connecté. Les réglages sont dans Confidentialité.")}else $("authDialog").showModal()};
window.addEventListener("clair:session-expired",()=>{accountContext=null;lastSyncMessage="Session expirée — reconnecte-toi pour reprendre la synchronisation. Les données locales sont conservées.";lastSyncError=true;updateAccountUi();$("authEmail").value=ClairApi.email();toast("Session expirée : reconnecte-toi pour synchroniser")});
$("apiServerUrl").value=ClairApi.configuredBaseUrl()||ClairApi.baseUrl();$("closeAuth").onclick=()=>$("authDialog").close();$("loginBtn").onclick=()=>authenticate("login");$("registerBtn").onclick=()=>authenticate("register");
function openPasswordDialog(){["currentPassword","newPassword","newPasswordConfirm"].forEach(field=>$(field).value="");$("passwordUsername").value=ClairApi.email();$("passwordError").textContent="";$("passwordDialog").showModal()}
async function changePassword(){
  const current=$("currentPassword").value,next=$("newPassword").value,confirmation=$("newPasswordConfirm").value;$("passwordError").textContent="";
  if(!current){$("passwordError").textContent="Saisis ton mot de passe actuel.";return}
  if(next.length<12){$("passwordError").textContent="Le nouveau mot de passe doit contenir au moins 12 caractères.";return}
  if(next!==confirmation){$("passwordError").textContent="Les deux nouveaux mots de passe ne correspondent pas.";return}
  if(next===current){$("passwordError").textContent="Choisis un mot de passe différent de l’actuel.";return}
  $("savePassword").disabled=true;
  try{await ClairApi.changePassword(current,next);$("passwordDialog").close();["currentPassword","newPassword","newPasswordConfirm"].forEach(field=>$(field).value="");toast("Mot de passe mis à jour. Les autres sessions ont été déconnectées.")}
  catch(error){$("passwordError").textContent=error.status===403?"Mot de passe actuel incorrect.":error.message==="API_INDISPONIBLE"?"Serveur injoignable : réessaie lorsque la connexion est rétablie.":error.message}
  finally{$("savePassword").disabled=false}
}
$("changePasswordBtn").onclick=openPasswordDialog;$("closePassword").onclick=()=>$("passwordDialog").close();$("cancelPassword").onclick=()=>$("passwordDialog").close();$("savePassword").onclick=changePassword;
$("manageProfileBtn").onclick=openProfile;$("closeProfile").onclick=()=>$("profileDialog").close();$("cancelProfile").onclick=()=>$("profileDialog").close();$("saveProfile").onclick=saveProfile;
$("aboutBtn").onclick=()=>$("aboutDialog").showModal();$("closeAbout").onclick=()=>$("aboutDialog").close();
$("createCoachInviteBtn").onclick=createCoachInvitation;$("copyCoachInviteBtn").onclick=async()=>{await navigator.clipboard.writeText($("coachInviteLink").value);toast("Lien d’invitation copié")};$("refreshConnectionsBtn").onclick=loadConnections;
$("refreshNotificationsBtn").onclick=loadNotifications;$("closeCoachReport").onclick=()=>$("coachReportDialog").close();$("reviewCoachReportBtn").onclick=reviewCoachReport;
$("refreshCoachDashboardBtn").onclick=loadCoachDashboard;
$("refreshGoalsBtn").onclick=loadGoals;$("createGoalBtn").onclick=createGoal;$("refreshStudentCommentsBtn").onclick=loadStudentComments;$("addCoachCommentBtn").onclick=addCoachComment;
$("closeInvitation").onclick=()=>$("invitationDialog").close();$("acceptInvitationBtn").onclick=acceptInvitation;$("declineInvitationBtn").onclick=declineInvitation;
$("syncNowBtn").onclick=()=>syncAll();$("disableSyncBtn").onclick=()=>{localStorage.setItem(SYNC_KEY,"no");lastSyncMessage="Synchronisation désactivée — les données distantes sont conservées";lastSyncError=false;updateAccountUi();toast("Synchronisation désactivée")};
$("logoutBtn").onclick=()=>{ClairApi.logout();accountContext=null;localStorage.setItem(SYNC_KEY,"no");lastSyncMessage="Déconnecté — aucune donnée locale supprimée";lastSyncError=false;updateAccountUi();toast("Déconnexion réussie")};
$("deleteAccountBtn").onclick=()=>{$("deleteAccountPassword").value="";$("deleteAccountUsername").value=ClairApi.email();$("deleteAccountError").textContent="";$("deleteAccountDialog").showModal()};
$("closeDeleteAccount").onclick=()=>$("deleteAccountDialog").close();$("cancelDeleteAccount").onclick=()=>$("deleteAccountDialog").close();
$("confirmDeleteAccount").onclick=async()=>{
  const password=$("deleteAccountPassword").value;$("deleteAccountError").textContent="";
  if(!password){$("deleteAccountError").textContent="Saisis le mot de passe du compte pour confirmer.";return}
  $("confirmDeleteAccount").disabled=true;
  try{await ClairApi.deleteAccount(password);$("deleteAccountDialog").close();$("deleteAccountPassword").value="";const store=get();detachRemoteMappings(store);save(store);ClairApi.logout();accountContext=null;localStorage.setItem(SYNC_KEY,"no");lastSyncMessage="Compte distant supprimé";lastSyncError=false;updateAccountUi();toast("Compte distant et données synchronisées supprimés")}
  catch(error){$("deleteAccountError").textContent=error.status===403?"Mot de passe incorrect : rien n’a été supprimé.":error.message==="API_INDISPONIBLE"?"Serveur injoignable : rien n’a été supprimé.":error.message}
  finally{$("confirmDeleteAccount").disabled=false}
};
$("productLookupBtn").onclick=()=>{
  stopBarcodeScanner();$("productError").textContent="";$("productResults").replaceChildren();
  $("portionPanel").classList.add("hidden");$("productDialog").showModal();
  if(ClairApi.isAuthenticated())loadFavoriteProducts();
  else {favoriteProducts=[];renderFavoriteProducts();renderProductResults(storedProducts());$("productError").textContent="Les produits déjà ajoutés sont disponibles sur cet appareil."}
  $("productQuery").focus();
};
$("closeProduct").onclick=()=>{$("productDialog").close()};$("productDialog").addEventListener("close",stopBarcodeScanner);$("startScannerBtn").onclick=startBarcodeScanner;$("stopScannerBtn").onclick=stopBarcodeScanner;$("barcodePhotoInput").onchange=scanBarcodePhoto;$("searchProductBtn").onclick=searchProduct;$("productQuery").onkeydown=event=>{if(event.key==="Enter")searchProduct()};$("addProductBtn").onclick=addSelectedProduct;$("saveFavoriteBtn").onclick=saveSelectedFavorite;$("removeFavoriteBtn").onclick=removeSelectedFavorite;
$("recipeBtn").onclick=()=>{
  $("recipeError").textContent="";$("selectedRecipePanel").classList.add("hidden");
  selectedRecipe=null;recipeIngredients=[];renderRecipeIngredients();$("recipeDialog").showModal();loadRecipes();
  if(onlineCatalog())ClairApi.listFavoriteFoods().then(renderRecipeProductResults).catch(()=>renderRecipeProductResults(localIngredients()));
  else renderRecipeProductResults(localIngredients());
  $("recipeName").focus();
};
$("closeRecipe").onclick=()=>$("recipeDialog").close();$("searchRecipeProductBtn").onclick=searchRecipeProduct;$("recipeProductQuery").onkeydown=event=>{if(event.key==="Enter")searchRecipeProduct()};$("saveRecipeBtn").onclick=saveRecipe;$("addRecipeToJournalBtn").onclick=addSelectedRecipeToJournal;$("deleteRecipeBtn").onclick=deleteSelectedRecipe;
$("openSummaryBtn").onclick=openSummary;$("closeSummary").onclick=()=>$("summaryDialog").close();$("copySummaryBtn").onclick=async()=>{await navigator.clipboard.writeText(summary(sharingPermissions()));toast("Version autorisée copiée")};$("shareSummaryBtn").onclick=async()=>{const text=summary(sharingPermissions());if(navigator.share)await navigator.share({title:"Bilan santé",text});else{await navigator.clipboard.writeText(text);toast("Version autorisée copiée")}};$("createShareLinkBtn").onclick=createSecureShare;$("copyShareLinkBtn").onclick=async()=>{await navigator.clipboard.writeText($("shareLinkOutput").value);toast("Lien sécurisé copié")};$("refreshShareLinksBtn").onclick=loadShareLinks;
$("closePublicShare").onclick=()=>{$("publicShareDialog").close();history.replaceState(null,"",window.location.pathname+window.location.search)};
$("exportBtn").onclick=()=>{let blob=new Blob([JSON.stringify({version:2,exportedAt:new Date().toISOString(),...get()},null,2)],{type:"application/json"}),a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=`clair-journal-${today()}.json`;a.click();URL.revokeObjectURL(a.href)};
$("importInput").onchange=async e=>{try{const file=e.target.files[0];if(!file||file.size>5*1024*1024)throw new Error("size");const imported=validateImport(JSON.parse(await file.text()));save(imported);render();toast("Données importées et validées")}catch{toast("Import refusé : fichier invalide ou trop volumineux")}finally{e.target.value=""}};
$("deleteAllBtn").onclick=async()=>{
  if(!confirm("Effacer le journal et les photos en attente sur cet appareil ?"))return;
  try{
    clearTimeout(syncTimer);syncQueued=false;localStorage.setItem(SYNC_KEY,"no");
    await window.ClairPhotos.clearPending();localStorage.removeItem(KEY);
    lastSyncMessage="Journal et photos en attente effacés";render();updateAccountUi();toast(lastSyncMessage);
  }catch{toast("Effacement incomplet. Vérifie le stockage de cet appareil et réessaie.")}
};
$("localConsent").onchange=e=>$("acceptConsent").disabled=!e.target.checked;
$("acceptConsent").onclick=()=>{localStorage.setItem(CONSENT_KEY,JSON.stringify({accepted:true,at:new Date().toISOString(),scope:"local-health-data"}));$("consentDialog").close();toast("Consentement enregistré");if(INVITATION_TOKEN)handleInvitationLink()};
$("consentDialog").addEventListener("cancel",event=>event.preventDefault());
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferredPrompt=e;$("installBtn").hidden=false});window.addEventListener("pagehide",stopBarcodeScanner);window.addEventListener("clair-barcode-ready",updateScannerAvailability);$("installBtn").onclick=()=>deferredPrompt?.prompt();if(!ClairApi.isNativePlatform()&&"serviceWorker"in navigator)navigator.serviceWorker.register("service-worker.js").catch(()=>toast("Installation hors ligne indisponible"));updateScannerAvailability();render();
if(PUBLIC_SHARE_TOKEN)loadPublicShare(PUBLIC_SHARE_TOKEN);else if(!localStorage.getItem(CONSENT_KEY))$("consentDialog").showModal();else if(INVITATION_TOKEN)handleInvitationLink();
updateAccountUi();if(ClairApi.isAuthenticated())loadAccountContext();if(!PUBLIC_SHARE_TOKEN&&syncEnabled()&&ClairApi.isAuthenticated())syncAll({silent:true});

window.ClairJournal={$,reportLocked,parse,info,findFoodDefinition,round,shiftDate,get,date,repeatedFoodEntry,audit,save,render,maybeSync,toast,totals};
