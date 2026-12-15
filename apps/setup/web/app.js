const sessionToken = document.querySelector('meta[name="setup-token"]')?.content ?? "";
const page = document.querySelector("#page");
const themeToggle = document.querySelector("#theme-toggle");
const runtimeBadge = document.querySelector("#runtime-badge");
const runtimeMessage = document.querySelector("#runtime-message");
const runtimeActions = document.querySelector("#runtime-actions");
const runtimeDownload = document.querySelector("#runtime-download");
const runtimeLaunch = document.querySelector("#runtime-launch");
const runtimeGuide = document.querySelector("#runtime-guide");
const licenseNote = document.querySelector("#license-note");
const runtimeNote = document.querySelector("#runtime-note");
const startForm = document.querySelector("#start-form");
const startButton = document.querySelector("#start-button");
const appURLInput = document.querySelector("#app-url");
const appPortInput = document.querySelector("#app-port");
const progress = document.querySelector("#setup-progress");
const progressMessage = document.querySelector("#progress-message");
const setupTokenPanel = document.querySelector("#setup-token-panel");
const setupTokenText = document.querySelector("#setup-token");
const copyToken = document.querySelector("#copy-token");
const setupResult = document.querySelector("#setup-result");
const openApp = document.querySelector("#open-app");
const stopButton = document.querySelector("#stop-button");
const setupDetails = document.querySelector("#setup-details");
const setupLogs = document.querySelector("#setup-logs");
const backupForm = document.querySelector("#backup-form");
const backupAction = document.querySelector("#backup-action");
const backupFolder = document.querySelector("#backup-folder");
const backupSubmit = document.querySelector("#backup-submit");
const mailboxForm = document.querySelector("#mailbox-form");
const mailboxProvider = document.querySelector("#mailbox-provider");
const mailboxImapFields = document.querySelector("#mailbox-imap-fields");
const mailboxGraphFields = document.querySelector("#mailbox-graph-fields");

const busyPhases = new Set(["downloading", "building", "checking", "stopping", "starting_runtime", "maintenance"]);
let generatedSetupToken = "";
let pollTimer;
let appAddressEdited = false;
let appPortEdited = false;

appURLInput.addEventListener("input", () => { appAddressEdited = true; });
appPortInput.addEventListener("input", () => { appPortEdited = true; });
mailboxProvider.addEventListener("change", () => {
  mailboxImapFields.hidden = mailboxProvider.value !== "gmail" && mailboxProvider.value !== "imap";
  mailboxGraphFields.hidden = mailboxProvider.value !== "microsoft_graph";
});
mailboxForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const field = (id) => document.querySelector(id).value.trim();
  document.querySelector("#mailbox-submit").disabled = true;
  try {
    const result = await sendJSON("/api/mailbox", {
      provider: mailboxProvider.value, host: field("#mailbox-host"), port: Number(field("#mailbox-port")),
      username: field("#mailbox-username"), password: document.querySelector("#mailbox-password").value,
      tenantId: field("#mailbox-tenant"), clientId: field("#mailbox-client"), clientSecret: document.querySelector("#mailbox-secret").value,
      mailbox: field("#mailbox-address"),
    });
    document.querySelector("#mailbox-password").value = "";
    document.querySelector("#mailbox-secret").value = "";
    setProgress(result.message ?? "Mailbox settings saved.", "ready");
  } catch (error) { setProgress(error.message ?? "Mailbox settings could not be saved.", "error"); }
  finally { document.querySelector("#mailbox-submit").disabled = false; }
});

function applyTheme(theme) {
  page.classList.toggle("theme-dark", theme === "dark");
  themeToggle.setAttribute("aria-label", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
  try { localStorage.setItem("helpdesk-setup-theme", theme); } catch {}
}

function initialTheme() {
  try {
    const stored = localStorage.getItem("helpdesk-setup-theme");
    if (stored === "light" || stored === "dark") return stored;
  } catch {}
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

themeToggle.addEventListener("click", () => applyTheme(page.classList.contains("theme-dark") ? "light" : "dark"));
applyTheme(initialTheme());

async function sendJSON(path, value = {}) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-setup-token": sessionToken },
    body: JSON.stringify(value),
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload.message === "string" ? payload.message : "The request could not be completed.");
  return payload;
}

function setProgress(message, kind = "") {
  progressMessage.textContent = message;
  progress.classList.toggle("busy", kind === "busy");
  progress.classList.toggle("error", kind === "error");
}

function renderStatus(data) {
  const runtime = data.runtime ?? {};
  const offer = data.runtimeOffer ?? {};
  const state = data.state ?? {};
  const runtimeReady = runtime.installed && runtime.composeAvailable && runtime.engineRunning;
  const phaseBusy = busyPhases.has(state.phase);

  runtimeBadge.classList.toggle("ready", runtimeReady);
  runtimeBadge.classList.toggle("error", !runtimeReady && runtime.installed);
  runtimeBadge.textContent = runtimeReady ? "Ready" : runtime.installed ? "Action needed" : "Not found";
  runtimeMessage.textContent = runtime.message || "Check the container runtime, then continue.";
  runtimeActions.hidden = runtimeReady;
  runtimeDownload.hidden = !offer.canDownload && !offer.guideUrl;
  runtimeDownload.textContent = offer.canDownload ? (offer.downloadLabel || "Download and open installer") : "Open install guide";
  runtimeLaunch.hidden = !runtime.installed || runtime.engineRunning;
  runtimeGuide.href = offer.guideUrl || "https://docs.docker.com/get-docker/";
  runtimeGuide.textContent = offer.guideLabel || "Installation steps";
  licenseNote.replaceChildren();
  if (offer.licenseNotice) {
    licenseNote.append(document.createTextNode(offer.licenseNotice));
    if (offer.licenseUrl) {
      const licenseLink = document.createElement("a");
      licenseLink.href = offer.licenseUrl;
      licenseLink.target = "_blank";
      licenseLink.rel = "noopener noreferrer";
      licenseLink.textContent = " View current Docker license terms.";
      licenseNote.append(licenseLink);
    }
  }
  licenseNote.hidden = !offer.licenseNotice;
  let note = offer.note || "";
  if (offer.isPreview) note += " Windows ARM support is currently marked Early Access by Docker.";
  runtimeNote.textContent = note;
  runtimeNote.hidden = !note || runtimeReady;

  startForm.hidden = !runtimeReady;
  startButton.disabled = phaseBusy;
  backupSubmit.disabled = phaseBusy;
  if (!appAddressEdited && document.activeElement !== appURLInput && data.config?.appBaseUrl) appURLInput.value = data.config.appBaseUrl;
  if (!appPortEdited && document.activeElement !== appPortInput && data.config?.port) appPortInput.value = data.config.port;

  const message = state.message || "Your settings and ticket files stay on this server.";
  setProgress(state.progress > 0 && phaseBusy ? `${message} ${state.progress}%` : message, state.phase === "error" ? "error" : phaseBusy ? "busy" : "");
  setupResult.hidden = state.phase !== "ready" && state.phase !== "stopped";
  stopButton.hidden = state.phase !== "ready";
  openApp.href = state.appUrl || data.config?.appBaseUrl || "http://localhost:8080";
  if (state.logs) {
    setupDetails.hidden = false;
    setupLogs.textContent = state.logs;
    if (state.phase === "maintenance_complete" || state.phase === "error") setupDetails.open = true;
  } else {
    setupDetails.hidden = true;
  }

  if (generatedSetupToken) {
    setupTokenPanel.hidden = false;
    setupTokenText.textContent = generatedSetupToken;
  }
}

async function refreshStatus() {
  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    if (!response.ok) throw new Error("The setup service could not be reached.");
    renderStatus(await response.json());
  } catch (error) {
    setProgress(error instanceof Error ? error.message : "The setup service could not be reached.", "error");
  }
}

backupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const action = backupAction.value;
  const folder = backupFolder.value.trim();
  if (action !== "create" && !folder) { setProgress("Enter the backup folder.", "error"); return; }
  const confirmRestore = action === "restore" && window.confirm("Restore this backup? Current tickets and attachments will be replaced. Preserve a current backup first.");
  if (action === "restore" && !confirmRestore) return;
  backupSubmit.disabled = true;
  try {
    const result = await sendJSON("/api/backup", { action, folder, confirm: confirmRestore });
    setProgress(result.message, "busy");
    await refreshStatus();
  } catch (error) {
    setProgress(error instanceof Error ? error.message : "Backup maintenance could not start.", "error");
    backupSubmit.disabled = false;
  }
});

runtimeDownload.addEventListener("click", async () => {
  runtimeDownload.disabled = true;
  setProgress("Opening the official runtime setup option…", "busy");
  try {
    const result = await sendJSON("/api/runtime/download");
    setProgress(result.message || "The installation option is open. Return here when it is ready.", "busy");
    await refreshStatus();
  } catch (error) {
    setProgress(error instanceof Error ? error.message : "The installer could not be opened.", "error");
  } finally {
    runtimeDownload.disabled = false;
  }
});

runtimeLaunch.addEventListener("click", async () => {
  runtimeLaunch.disabled = true;
  setProgress("Starting the container runtime…", "busy");
  try {
    const result = await sendJSON("/api/runtime/launch");
    setProgress(result.message || "Starting the runtime. Check again when it is ready.", "busy");
  } catch (error) {
    setProgress(error instanceof Error ? error.message : "The runtime could not be opened.", "error");
  } finally {
    runtimeLaunch.disabled = false;
    await refreshStatus();
  }
});

startForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  startButton.disabled = true;
  setProgress("Preparing the HelpDesk environment…", "busy");
  try {
    const result = await sendJSON("/api/start", {
      appBaseUrl: appURLInput.value.trim(),
      port: Number(appPortInput.value),
    });
    if (typeof result.setupToken === "string") generatedSetupToken = result.setupToken;
    setProgress(result.message || "HelpDesk is starting.", "busy");
    await refreshStatus();
  } catch (error) {
    setProgress(error instanceof Error ? error.message : "HelpDesk could not be started.", "error");
    startButton.disabled = false;
  }
});

stopButton.addEventListener("click", async () => {
  if (!window.confirm("Stop HelpDesk? Your database and attachment volumes will be kept.")) return;
  stopButton.disabled = true;
  try {
    const result = await sendJSON("/api/stop");
    setProgress(result.message || "HelpDesk is stopping.", "busy");
  } catch (error) {
    setProgress(error instanceof Error ? error.message : "HelpDesk could not be stopped.", "error");
  } finally {
    stopButton.disabled = false;
    await refreshStatus();
  }
});

copyToken.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(generatedSetupToken);
    copyToken.textContent = "Copied";
    window.setTimeout(() => { copyToken.textContent = "Copy"; }, 1500);
  } catch {
    copyToken.textContent = "Select to copy";
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(setupTokenText);
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
});

void refreshStatus();
pollTimer = window.setInterval(() => void refreshStatus(), 2500);
window.addEventListener("pagehide", () => window.clearInterval(pollTimer), { once: true });

// The walkthrough explains the local controls without starting services or revealing secrets.
const setupGuideSteps = [
  ["Check the runtime", "HelpDesk needs Docker Compose. Install and start a compatible runtime, then check again."],
  ["Choose an address", "Use localhost for this computer or the server's LAN address for other devices. A public HTTPS domain requires a separately configured reverse proxy."],
  ["Choose a port", "The default web port is 8080. If it is already in use, choose another unused port and include it in the address."],
  ["Start HelpDesk", "Choose Install and start HelpDesk. Keep this page open while the images build and services become healthy."],
  ["Create the first administrator", "Open the HelpDesk address after startup. Copy the private setup token into the first-admin form. Keep the token private."],
  ["Review optional setup", "Configure backups, mail and other integrations when needed. Verify a backup and test sign-in before inviting users."]
];
let setupGuideIndex=0;
const guide=document.querySelector("#setup-walkthrough");
function renderSetupGuide(){
  const [title,description]=setupGuideSteps[setupGuideIndex];
  document.querySelector("#setup-guide-title").textContent=title;
  document.querySelector("#setup-guide-text").textContent=description;
  document.querySelector("#setup-guide-progress").textContent=`Step ${setupGuideIndex+1} of ${setupGuideSteps.length}`;
  document.querySelector("#guide-back").disabled=setupGuideIndex===0;
  document.querySelector("#guide-next").textContent=setupGuideIndex===setupGuideSteps.length-1?"Finish":"Next";
}
document.querySelector("#guide-back").addEventListener("click",()=>{setupGuideIndex=Math.max(0,setupGuideIndex-1);renderSetupGuide();});
document.querySelector("#guide-next").addEventListener("click",()=>{if(setupGuideIndex===setupGuideSteps.length-1){guide.open=false;setupGuideIndex=0;}else setupGuideIndex++;renderSetupGuide();});
document.querySelector("#guide-close").addEventListener("click",()=>{guide.open=false;});
renderSetupGuide();
