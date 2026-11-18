import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";

export async function studioVaultJourney({harness,browser}){
  const ctx=await browser.newContext({viewport:{width:1440,height:960},locale:"fr-FR",reducedMotion:"reduce"});
  const page=await ctx.newPage();
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  const capture=async name=>{
    const folder=process.env.CLAIR_PREVIEW_DIR;
    if(folder){await mkdir(folder,{recursive:true});await page.screenshot({path:path.join(folder,name+".png")})}
  };
  try{
    await page.goto(harness.webUrl);
    await page.locator("#localConsent").check();await page.locator("#acceptConsent").click();
    await page.evaluate(()=>document.fonts.ready);
    await page.locator("#naturalEntry").fill("J’ai dormi 8 h. J’ai mangé 150 g de riz à 12h30.");
    const food=page.locator("#draftPreview details").filter({hasText:"Riz cuit"});
    await food.locator("summary").click();
    await food.locator('input[type="number"]').fill("175");
    await food.locator('input[type="time"]').fill("12:45");
    await page.locator("#analyzeBtn").click();
    await page.getByRole("heading",{name:/175 g de Riz/}).waitFor();
    assert.ok((await page.locator("#timeline").innerText()).includes("12:45"));
    await page.locator("#mealsBtn").click();await page.locator("#useMeal").click();
    assert.equal(await page.locator("#timeline .timeline-item").count(),3);
    await page.locator("#toast").waitFor({state:"hidden"});
    await capture("journal-bureau");
    await page.setViewportSize({width:390,height:844});
    await page.locator("#naturalEntry").fill("J’ai dormi 7 h et bu 250 ml d’eau.");
    await page.locator("#draftPreview summary").first().waitFor();
    await page.evaluate(()=>{document.activeElement.blur();window.scrollTo(0,0)});
    await capture("saisie-mobile");
    await page.emulateMedia({colorScheme:"dark"});await capture("journal-nuit");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.emulateMedia({colorScheme:"light"});await page.setViewportSize({width:1440,height:960});
    // Synthetic complete weeks make the band and both comparison cohorts visible.
    await page.evaluate(()=>{
      const {get,save,shiftDate,date,render}=window.ClairJournal;
      const store=get();
      for(let i=1;i<=60;i++){
        const key=shiftDate(date(),-i),hours=7.3+Math.sin(i*.8)*.8;
        const row=(category,title,values)=>({id:crypto.randomUUID(),source:title,category,title,values,createdAt:key+"T08:00:00"});
        store.days[key]={date:key,status:"draft",entries:[
          row("weight","Poids déclaré",{kg:Math.round((70+i*.04+Math.sin(i*.5)*.6)*10)/10}),
          row("sleep","Sommeil déclaré",{hours:Math.round(hours*10)/10}),
          row("wellbeing","Énergie déclarée",{score:hours>7.5?4:3})]};
      }
      save(store);render();
    });
    await page.locator('[data-view="trends"]').click();await page.locator("#chartPeriod").selectOption("90");
    await page.locator("#compareCharts").check();
    await page.locator(".chart-band").first().waitFor({state:"attached"});
    assert.match(await page.locator("#progressChartsGrid").innerText(),/Moyennes · 45 premiers jours/);
    assert.match(await page.locator("#pairedInsight").textContent(),/Énergie moyenne/);
    await capture("tendances");
    async function photo(operation){
      return page.evaluate(async op=>{
        const db=await new Promise((resolve,reject)=>{
          const req=indexedDB.open("clair-progress-photos-v1",1);
          req.onupgradeneeded=()=>req.result.createObjectStore("pending-uploads",{keyPath:"localClientId"});
          req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
        });
        const rows=await new Promise((resolve,reject)=>{
          const tx=db.transaction("pending-uploads",op==="seed"?"readwrite":"readonly"),store=tx.objectStore("pending-uploads");
          if(op==="seed")store.put({localClientId:"fixture-photo",blob:new Blob(["photo témoin"],{type:"text/plain"})});
          const req=store.getAll();tx.oncomplete=()=>resolve(req.result);tx.onabort=()=>reject(tx.error);
        });
        db.close();
        return Promise.all(rows.map(async row=>({id:row.localClientId,body:row.blob?await row.blob.text():null})));
      },operation);
    }
    await page.locator('[data-view="journal"]').click();
    await ctx.setOffline(true);
    await page.locator("#recipeBtn").click();await page.locator("#recipeName").fill("Riz du carnet");
    await page.locator("#recipeProductQuery").fill("riz");await page.locator("#searchRecipeProductBtn").click();
    await page.locator("#recipeProductResults button").first().click();await page.locator("#saveRecipeBtn").click();
    assert.match(await page.locator("#selectedRecipeNutrition").innerText(),/65 kcal/);
    await page.locator("#addRecipeToJournalBtn").click();
    await page.locator("#timeline").getByRole("heading",{name:/Riz du carnet/}).waitFor();
    await ctx.setOffline(false);
    await photo("seed");
    const blocker=await ctx.newPage();await blocker.goto(harness.webUrl);await blocker.waitForFunction(()=>Boolean(window.ClairStudio));
    await page.goto(new URL("vault.html",harness.webUrl).href);
    const secret="phrase de test locale";
    async function submit(code,confirm=false){
      await page.locator("#secret").fill(code);if(confirm)await page.locator("#confirmSecret").fill(code);
      await page.locator("#submitVault").click();
    }
    await submit(secret,true);
    await page.getByRole("status").filter({hasText:"autres onglets"}).waitFor();
    await blocker.close();await submit(secret,true);
    await page.getByRole("status").filter({hasText:"Coffre verrouillé"}).waitFor();
    assert.deepEqual(await photo("read"),[{id:"clair-vault-envelope",body:null}]);
    assert.equal(await page.evaluate(()=>localStorage.getItem("clair-health-journal-v2")),null);
    await page.goto(harness.webUrl);await page.waitForURL("**/vault.html");await page.locator("#submitVault").getByText("Déverrouiller").waitFor();
    await submit("code différent incorrect");await page.getByRole("status").filter({hasText:"Code incorrect"}).waitFor();
    await submit(secret);await page.waitForURL("**/index.html");await page.locator("#timeline .timeline-item").first().waitFor();
    assert.deepEqual(await photo("read"),[{id:"fixture-photo",body:"photo témoin"}]);
    assert.equal(await page.locator("#timeline .timeline-item").count(),4);
    assert.deepEqual(errors,[]);
  }finally{await ctx.close()}
}
