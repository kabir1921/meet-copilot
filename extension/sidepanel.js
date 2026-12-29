const el = (id) => document.getElementById(id);

const indicatorDot = el("indicator-dot");
const statusLine = el("status-line");
const setupPanel = el("setup-panel");
const livePanel = el("live-panel");
const clientSelect = el("client-select");
const strictModeCheckbox = el("strict-mode-checkbox");
const consentCheckbox = el("consent-transcription-checkbox");
const startButton = el("start-button");
const authTokenInput = el("auth-token-input");
const pauseButton = el("pause-button");
const resumeButton = el("resume-button");
const stopButton = el("stop-button");
const answerLastQuestionButton = el("answer-last-question-button");
const manualQuestionForm = el("manual-question-form");
const manualQuestionInput = el("manual-question-input");
const autoSuggestCheckbox = el("auto-suggest-checkbox");
const geminiToggleCheckbox = el("gemini-toggle-checkbox");
const geminiDisclosure = el("gemini-disclosure");
const geminiDisclosureText = el("gemini-disclosure-text");
const geminiConsentCheckbox = el("gemini-consent-checkbox");
const geminiConfirmButton = el("gemini-confirm-button");
const geminiStateLine = el("gemini-state-line");
const answerCard = el("answer-card");
const transcriptEl = el("transcript");
const exportButton = el("export-button");
const deleteButton = el("delete-button");

const GEMINI_DISCLOSURE_TEXT =
  "Turning this on sends the detected question, and a few recent lines of context needed to understand it " +
  "(plus any reference snippet you've separately marked 'safe to share'), to Google's Gemini API over the internet. " +
  "Your full transcript, notes, and client files are never sent. This resets to off for every new meeting.";
geminiDisclosureText.textContent = GEMINI_DISCLOSURE_TEXT;

let currentTabId = null;

function toBackground(message) {
  return chrome.runtime.sendMessage({ target: "background", ...message });
}
function toOffscreen(message) {
  return chrome.runtime.sendMessage({ target: "offscreen", ...message });
}

async function init() {
  const stored = await chrome.storage.local.get(["authToken"]);
  if (stored.authToken) authTokenInput.value = stored.authToken;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTabId = tab?.id ?? null;
  if (!tab?.url?.startsWith("https://meet.google.com/")) {
    statusLine.textContent = "Open this side panel on a Google Meet tab to start.";
    startButton.disabled = true;
  }

  updateStartButtonState();

  const snapshot = await toOffscreen({ type: "request-snapshot" }).catch(() => null);
  if (snapshot?.ok && snapshot.captureState?.active) {
    showLivePanel();
    for (const seg of snapshot.segments) renderSegment(seg);
    if (snapshot.lastCard) renderAnswerCard(snapshot.lastCard);
    setGeminiState(snapshot.geminiState?.enabled ?? false);
  }
}

function updateStartButtonState() {
  startButton.disabled = !consentCheckbox.checked || !authTokenInput.value.trim();
}
consentCheckbox.addEventListener("change", updateStartButtonState);
authTokenInput.addEventListener("input", updateStartButtonState);

function showLivePanel() {
  setupPanel.classList.add("hidden");
  livePanel.classList.remove("hidden");
}

startButton.addEventListener("click", async () => {
  const authToken = authTokenInput.value.trim();
  await chrome.storage.local.set({ authToken });

  startButton.disabled = true;
  statusLine.textContent = "Requesting microphone access...";

  // The offscreen document has no visible surface to show a mic permission
  // prompt, so its own getUserMedia({audio:true}) call would stall forever
  // the first time. Granting it here, in the visible side panel, persists
  // for the extension's origin - the offscreen document's later getUserMedia
  // call then resolves immediately without prompting again.
  try {
    const micProbe = await navigator.mediaDevices.getUserMedia({ audio: true });
    micProbe.getTracks().forEach((t) => t.stop());
  } catch (err) {
    statusLine.textContent = `Microphone permission is required to start: ${err.message}`;
    startButton.disabled = false;
    return;
  }

  statusLine.textContent = "Starting capture...";

  const result = await toBackground({
    type: "start-capture-request",
    tabId: currentTabId,
    authToken,
    clientId: clientSelect.value || null,
    strictMode: strictModeCheckbox.checked,
    consentTranscription: true,
    autoSuggestEnabled: autoSuggestCheckbox.checked,
  });

  if (!result?.ok) {
    statusLine.textContent = `Failed to start: ${result?.error ?? "unknown error"}`;
    startButton.disabled = false;
    return;
  }
  showLivePanel();
});

pauseButton.addEventListener("click", async () => {
  await toOffscreen({ type: "pause" });
  pauseButton.classList.add("hidden");
  resumeButton.classList.remove("hidden");
});

resumeButton.addEventListener("click", async () => {
  await toOffscreen({ type: "resume" });
  resumeButton.classList.add("hidden");
  pauseButton.classList.remove("hidden");
});

stopButton.addEventListener("click", async () => {
  await toBackground({ type: "stop-capture-request" });
  livePanel.classList.add("hidden");
  setupPanel.classList.remove("hidden");
  startButton.disabled = false;
  transcriptEl.innerHTML = "";
  answerCard.innerHTML = '<p class="placeholder">No answer yet.</p>';
  setGeminiState(false);
  geminiToggleCheckbox.checked = false;
  geminiDisclosure.classList.add("hidden");
});

answerLastQuestionButton.addEventListener("click", () => {
  toOffscreen({ type: "answer-last-question" });
});

manualQuestionForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = manualQuestionInput.value.trim();
  if (!text) return;
  toOffscreen({ type: "manual-question", text });
  manualQuestionInput.value = "";
});

autoSuggestCheckbox.addEventListener("change", () => {
  toOffscreen({ type: "set-auto-suggest", enabled: autoSuggestCheckbox.checked });
});

geminiToggleCheckbox.addEventListener("change", () => {
  if (geminiToggleCheckbox.checked) {
    geminiDisclosure.classList.remove("hidden");
  } else {
    geminiDisclosure.classList.add("hidden");
    toOffscreen({ type: "disable-gemini-live-assist" });
    setGeminiState(false);
  }
});

geminiConfirmButton.addEventListener("click", async () => {
  if (!geminiConsentCheckbox.checked) return;
  const result = await toOffscreen({ type: "enable-gemini-live-assist", consentGemini: true });
  if (result?.ok) {
    geminiDisclosure.classList.add("hidden");
  }
});

function setGeminiState(enabled) {
  geminiToggleCheckbox.checked = enabled;
  geminiStateLine.textContent = enabled
    ? "On for this meeting - the detected question + minimal context (and any safe-marked snippet) goes to Gemini."
    : "Off - nothing is sent anywhere beyond this Mac.";
}

exportButton.addEventListener("click", () => toOffscreen({ type: "export-session" }));
deleteButton.addEventListener("click", async () => {
  if (!confirm("Delete this meeting's transcript and answer log? This cannot be undone.")) return;
  await toOffscreen({ type: "delete-session" });
  transcriptEl.innerHTML = "";
  answerCard.innerHTML = '<p class="placeholder">No answer yet.</p>';
});

function renderSegment(seg) {
  const div = document.createElement("div");
  div.className = `seg ${seg.track} ${seg.status}`;
  const speaker = document.createElement("span");
  speaker.className = "speaker";
  speaker.textContent = `${seg.speakerLabel}:`;
  div.appendChild(speaker);
  div.appendChild(document.createTextNode(seg.status === "gap" ? (seg.text || "[no audio]") : seg.text));
  transcriptEl.appendChild(div);
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

function sourceBadgeLabel(source) {
  if (source.kind === "local-document") return `${source.filename} (${source.status})`;
  if (source.kind === "gemini") return "Gemini - external, not verified";
  return "Deterministic";
}

function renderAnswerCard(card) {
  answerCard.innerHTML = "";
  const oneLiner = document.createElement("p");
  oneLiner.className = "one-liner";
  oneLiner.textContent = card.oneLiner;
  answerCard.appendChild(oneLiner);

  if (card.bullets?.length) {
    const ul = document.createElement("ul");
    for (const b of card.bullets) {
      const li = document.createElement("li");
      li.textContent = b;
      ul.appendChild(li);
    }
    answerCard.appendChild(ul);
  }

  const badges = document.createElement("div");
  badges.className = "badges";
  for (const s of card.sources ?? []) {
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = sourceBadgeLabel(s);
    badges.appendChild(badge);
  }
  if (card.uncertain) {
    const badge = document.createElement("span");
    badge.className = "badge uncertain";
    badge.textContent = card.uncertaintyNote ?? "Uncertain";
    badges.appendChild(badge);
  }
  answerCard.appendChild(badges);
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.target !== "sidepanel") return;

  switch (message.type) {
    case "segment":
      renderSegment(message.segment);
      break;
    case "answer":
    case "answer-stream":
    case "suggestion":
      renderAnswerCard(message.card);
      break;
    case "capture-indicator":
      if (message.active) {
        indicatorDot.className = "dot recording";
        statusLine.textContent = "Capturing";
      } else if (message.paused) {
        indicatorDot.className = "dot paused";
        statusLine.textContent = "Paused";
      } else {
        indicatorDot.className = "dot";
        statusLine.textContent = "Stopped";
      }
      break;
    case "gemini-live-assist-state":
      setGeminiState(message.enabled);
      break;
    case "session-export":
      downloadExport(message.data);
      break;
    case "session-deleted":
      transcriptEl.innerHTML = "";
      answerCard.innerHTML = '<p class="placeholder">No answer yet.</p>';
      break;
    case "error":
      statusLine.textContent = `Error: ${message.message}`;
      break;
    case "no-question-available":
      statusLine.textContent = "No question detected yet.";
      break;
    default:
      break;
  }
});

function downloadExport(data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  chrome.downloads?.download
    ? chrome.downloads.download({ url, filename: `meet-copilot-session-${data.sessionId}.json`, saveAs: true })
    : window.open(url, "_blank");
}

init();
