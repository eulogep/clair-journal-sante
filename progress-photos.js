(function () {
  const $ = id => document.getElementById(id);
  const DB_NAME = "clair-progress-photos-v1";
  const STORE_NAME = "pending-uploads";
  const categoryLabels = {
    front: "Face", side: "Profil", back: "Dos", arms: "Bras",
    legs: "Jambes", abs: "Abdominaux", meal: "Repas",
    scale: "Balance", other: "Autre"
  };
  let context = null;
  let queueEpoch = 0;
  let cloudStatus = null;
  let photos = [];
  let objectUrls = new Map();
  const compared = new Set();

  function openQueue() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME, { keyPath: "localClientId" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function queueOperation(mode, value) {
    const database = await openQueue();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode === "getAll" ? "readonly" : "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      const request = mode === "put" ? store.put(value) : mode === "delete" ? store.delete(value) : mode === "clear" ? store.clear() : store.getAll();
      transaction.oncomplete = () => { database.close(); resolve(request.result); };
      transaction.onabort = () => { database.close(); reject(transaction.error || new Error("Écriture photo interrompue")); };
    });
  }

  const pendingUploads = () => queueOperation("getAll");
  const savePending = record => queueOperation("put", record);
  const removePending = localClientId => queueOperation("delete", localClientId);

  function uuid() {
    return crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  async function compressPhoto(file) {
    const sourceUrl = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.decoding = "async";
      image.src = sourceUrl;
      await image.decode();
      const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const drawing = canvas.getContext("2d", { alpha: false });
      drawing.fillStyle = "#fff";
      drawing.fillRect(0, 0, width, height);
      drawing.drawImage(image, 0, 0, width, height);
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(result => result ? resolve(result) : reject(new Error("Compression impossible")), "image/jpeg", 0.85);
      });
      if (blob.size > 4_000_000) throw new Error("La photo reste trop volumineuse après compression.");
      return blob;
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }
  }

  function setUploadMessage(message, error = false) {
    $("photoUploadStatus").textContent = message;
    $("photoUploadStatus").classList.toggle("error", error);
  }

  async function queuePhoto(file) {
    const epoch=queueEpoch;
    if (!file || context?.role !== "student") return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setUploadMessage("Choisis une image JPEG, PNG ou WebP.", true);
      return;
    }
    setUploadMessage("Préparation locale de la photo…");
    try {
      const blob = await compressPhoto(file);
      if(epoch!==queueEpoch)return;
      await savePending({
        localClientId: uuid(),
        ownerId: context.id,
        category: $("photoCategory").value,
        captureDate: $("photoCaptureDate").value,
        originalFilename: file.name || "photo.jpg",
        note: $("photoNote").value.trim() || null,
        blob,
        createdAt: new Date().toISOString(),
        lastError: null
      });
      $("photoNote").value = "";
      setUploadMessage(navigator.onLine ? "Photo préparée. Envoi sécurisé en cours…" : "Photo gardée sur cet appareil jusqu’au retour du réseau.");
      await syncQueue();
    } catch (error) {
      setUploadMessage(error.message || "La photo n’a pas pu être préparée.", true);
    }
  }

  async function updateQueueStatus() {
    const queue = (await pendingUploads()).filter(record => record.ownerId === context?.id);
    $("photoQueueStatus").textContent = queue.length
      ? `${queue.length} photo${queue.length > 1 ? "s" : ""} en attente sur cet appareil.`
      : "";
    return queue;
  }

  async function syncQueue() {
    const epoch=queueEpoch;
    const queue = await updateQueueStatus();
    if (!queue.length || !navigator.onLine || !ClairApi.isAuthenticated() || !cloudStatus?.connected) return;
    for (const record of queue) {
      if(epoch!==queueEpoch)return;
      try {
        const uploaded = await ClairApi.uploadProgressPhoto(record.blob, record);
        if (record.note) await ClairApi.updateProgressPhotoNote(uploaded.id, record.note);
        await removePending(record.localClientId);
      } catch (error) {
        if(epoch!==queueEpoch)return;
        record.lastError = error.message;
        await savePending(record);
        setUploadMessage(error.message === "API_INDISPONIBLE" ? "Envoi reporté : le serveur est indisponible." : error.message, true);
        break;
      }
    }
    const remaining = await updateQueueStatus();
    if (!remaining.length) {
      setUploadMessage("Toutes les photos en attente ont été envoyées.");
      await loadGallery();
    }
  }

  function clearObjectUrls() {
    for (const url of objectUrls.values()) URL.revokeObjectURL(url);
    objectUrls = new Map();
  }

  function photoMeta(photo) {
    const date = new Date(`${photo.capture_date}T12:00:00`).toLocaleDateString("fr-FR");
    return [categoryLabels[photo.category], date, photo.weight_kg != null ? `${photo.weight_kg} kg` : null]
      .filter(Boolean).join(" · ");
  }

  function renderCompare() {
    const root = $("photoCompare");
    root.innerHTML = "";
    const selected = photos.filter(photo => compared.has(photo.id));
    root.classList.toggle("hidden", selected.length !== 2);
    if (selected.length !== 2) return;
    for (const photo of selected) {
      const figure = document.createElement("figure");
      const image = document.createElement("img");
      const caption = document.createElement("figcaption");
      image.src = objectUrls.get(photo.id) || "";
      image.alt = `Photo ${categoryLabels[photo.category]} du ${photo.capture_date}`;
      caption.textContent = photoMeta(photo);
      figure.append(image, caption);
      root.appendChild(figure);
    }
  }

  function openDetail(photo) {
    $("photoDetailTitle").textContent = categoryLabels[photo.category];
    $("photoDetailImage").src = objectUrls.get(photo.id) || "";
    $("photoDetailImage").alt = `Photo ${categoryLabels[photo.category]} du ${photo.capture_date}`;
    $("photoDetailMeta").textContent = photoMeta(photo);
    $("photoDetailNote").textContent = photo.note || "Aucune note.";
    $("photoDetailDialog").showModal();
  }

  async function renderGallery() {
    clearObjectUrls();
    compared.clear();
    renderCompare();
    const root = $("photoGallery");
    root.innerHTML = "";
    if (!photos.length) {
      root.innerHTML = '<div class="empty-state">Aucune photo pour ces filtres.</div>';
      return;
    }
    for (const photo of photos) {
      const card = document.createElement("article");
      const image = document.createElement("img");
      const copy = document.createElement("div");
      const title = document.createElement("strong");
      const meta = document.createElement("small");
      const actions = document.createElement("div");
      const compareLabel = document.createElement("label");
      const compare = document.createElement("input");
      card.className = "photo-card";
      image.alt = `Chargement de la photo ${categoryLabels[photo.category]}`;
      title.textContent = categoryLabels[photo.category];
      meta.textContent = photoMeta(photo);
      copy.append(title, meta);
      compare.type = "checkbox";
      compareLabel.append(compare, document.createTextNode(" Comparer"));
      compare.onchange = () => {
        if (compare.checked && compared.size >= 2) {
          compare.checked = false;
          setUploadMessage("Deux photos peuvent être comparées à la fois.", true);
          return;
        }
        if (compare.checked) compared.add(photo.id); else compared.delete(photo.id);
        renderCompare();
      };
      actions.appendChild(compareLabel);
      if (context.role === "student") {
        const edit = document.createElement("button");
        const remove = document.createElement("button");
        edit.className = "button ghost";
        edit.textContent = "Note";
        edit.onclick = async () => {
          const note = prompt("Note factuelle (facultative)", photo.note || "");
          if (note === null) return;
          try {
            await ClairApi.updateProgressPhotoNote(photo.id, note);
            await loadGallery();
          } catch (error) {
            $("photosError").textContent = error.message;
          }
        };
        remove.className = "button danger";
        remove.textContent = "Supprimer";
        remove.onclick = async () => {
          if (!confirm("Supprimer cette photo de OneDrive et de la galerie ?")) return;
          try {
            await ClairApi.deleteProgressPhoto(photo.id);
            await loadGallery();
          } catch (error) {
            $("photosError").textContent = error.message;
          }
        };
        actions.append(edit, remove);
      }
      card.append(image, copy, actions);
      root.appendChild(card);
      try {
        const blob = await ClairApi.getProgressPhotoContent(photo.id);
        const url = URL.createObjectURL(blob);
        objectUrls.set(photo.id, url);
        image.src = url;
        image.alt = `Photo ${categoryLabels[photo.category]} du ${photo.capture_date}`;
        image.onclick = () => openDetail(photo);
      } catch {
        image.alt = "Photo temporairement indisponible";
        card.classList.add("photo-unavailable");
      }
    }
  }

  async function loadGallery() {
    if (!context || !ClairApi.isAuthenticated()) return;
    $("photosError").textContent = "";
    const filters = {
      category: $("photoFilterCategory").value,
      dateFrom: $("photoFilterFrom").value,
      dateTo: $("photoFilterTo").value
    };
    if (context.role === "coach") filters.studentId = $("photoStudentSelect").value;
    if (context.role === "coach" && !filters.studentId) {
      photos = [];
      await renderGallery();
      return;
    }
    $("photoGallery").textContent = "Chargement sécurisé…";
    try {
      photos = await ClairApi.listProgressPhotos(filters);
      await renderGallery();
    } catch (error) {
      photos = [];
      $("photoGallery").innerHTML = '<div class="empty-state">Galerie temporairement indisponible.</div>';
      $("photosError").textContent = error.message;
    }
  }

  async function loadStudentView() {
    $("oneDrivePanel").classList.remove("hidden");
    $("photoCapturePanel").classList.remove("hidden");
    $("coachPhotoSelector").classList.add("hidden");
    try {
      cloudStatus = await ClairApi.getOneDriveStatus();
      $("oneDriveStatus").textContent = !cloudStatus.enabled
        ? "OneDrive n’est pas encore activé sur ce serveur."
        : cloudStatus.connected
          ? "Connecté. Les fichiers sont stockés dans le dossier privé de Clair."
          : "Non connecté. Aucune photo ne sera envoyée sans ton autorisation.";
      $("connectOneDriveBtn").classList.toggle("hidden", cloudStatus.connected);
      $("disconnectOneDriveBtn").classList.toggle("hidden", !cloudStatus.connected);
      $("connectOneDriveBtn").disabled = !cloudStatus.configured;
      await syncQueue();
      await loadGallery();
    } catch (error) {
      cloudStatus = null;
      $("oneDriveStatus").textContent = error.message;
      $("photosError").textContent = error.message;
    }
  }

  async function loadCoachView() {
    cloudStatus = null;
    $("oneDrivePanel").classList.add("hidden");
    $("photoCapturePanel").classList.add("hidden");
    $("coachPhotoSelector").classList.remove("hidden");
    try {
      const relationships = await ClairApi.listCoachRelationships();
      const eligible = relationships.filter(item =>
        item.status === "accepted" && item.permissions?.can_view_progress_photos
      );
      const select = $("photoStudentSelect");
      select.innerHTML = "";
      for (const relationship of eligible) {
        const option = document.createElement("option");
        option.value = relationship.student_id;
        option.textContent = relationship.student_name;
        select.appendChild(option);
      }
      if (!eligible.length) {
        const option = document.createElement("option");
        option.value = "";
        option.textContent = "Aucun élève n’autorise les photos";
        select.appendChild(option);
      }
      await loadGallery();
    } catch (error) {
      $("photosError").textContent = error.message;
    }
  }

  async function load() {
    if (!ClairApi.isAuthenticated()) {
      context = null;
      $("photoGallery").innerHTML = '<div class="empty-state">Connecte-toi pour ouvrir la galerie.</div>';
      return;
    }
    context = await ClairApi.me();
    if (context.role === "student") await loadStudentView();
    else if (context.role === "coach") await loadCoachView();
  }

  $("photoCaptureDate").value = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  $("progressCameraInput").onchange = event => {
    queuePhoto(event.target.files?.[0]);
    event.target.value = "";
  };
  $("progressGalleryInput").onchange = event => {
    queuePhoto(event.target.files?.[0]);
    event.target.value = "";
  };
  $("refreshPhotosBtn").onclick = load;
  $("photoFilterCategory").onchange = loadGallery;
  $("photoFilterFrom").onchange = loadGallery;
  $("photoFilterTo").onchange = loadGallery;
  $("photoStudentSelect").onchange = loadGallery;
  $("connectOneDriveBtn").onclick = async () => {
    try {
      const result = await ClairApi.connectOneDrive();
      window.location.assign(result.authorization_url);
    } catch (error) {
      $("photosError").textContent = error.message;
    }
  };
  $("disconnectOneDriveBtn").onclick = async () => {
    if (!confirm("Déconnecter OneDrive ? Les photos existantes resteront dans ton OneDrive.")) return;
    try {
      cloudStatus = await ClairApi.disconnectOneDrive();
      await loadStudentView();
    } catch (error) {
      $("photosError").textContent = error.message;
    }
  };
  $("closePhotoDetail").onclick = () => $("photoDetailDialog").close();
  window.addEventListener("online", syncQueue);
  window.addEventListener("pagehide", clearObjectUrls);
  if (window.location.hash === "#onedrive=connected" || window.location.hash === "#onedrive=error") {
    const succeeded = window.location.hash.endsWith("connected");
    history.replaceState(null, "", window.location.pathname + window.location.search);
    $("photoUploadStatus").textContent = succeeded
      ? "OneDrive est connecté."
      : "La connexion OneDrive n’a pas abouti.";
  }
  async function clearPending(){
    queueEpoch++;await queueOperation("clear");$("photoQueueStatus").textContent="";
  }
  window.ClairPhotos = { load, syncQueue, clearPending };
})();
