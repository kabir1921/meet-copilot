// Background service worker: coordinates offscreen-document lifecycle and
// tabCapture stream IDs. Holds no audio, no transcript, no WebSocket -
// everything live lives in offscreen.js so it survives the side panel
// closing. This file's only job is plumbing + "stop on tab close/navigate".

let capturedTabId = null;

// chrome.runtime.lastError (and some rejection values) are plain objects
// without a useful toString(), so String(err) silently collapses them to
// "[object Object]". Always route error reporting through this instead.
function describeError(err) {
  if (!err) return "Unknown error";
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (typeof err?.message === "string") return err.message;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

// Deliberately NOT using setPanelBehavior({ openPanelOnActionClick: true }):
// that makes Chrome open the panel internally without ever firing
// chrome.action.onClicked, so the icon click never grants activeTab, and
// chrome.tabCapture.getMediaStreamId later fails with "Extension has not
// been invoked for the current page". Instead, grab the stream ID for the
// tab RIGHT HERE, inside the click handler, while that grant is freshly
// valid - don't wait for the side panel's later "Start capture" click,
// whose timing relative to the grant isn't guaranteed. Cache it; the panel
// just consumes whatever is cached when the user clicks Start.
const PREFETCH_TTL_MS = 60_000;
let prefetchedCapture = null; // { tabId, streamId, obtainedAt }

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id === undefined) return;
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  try {
    const streamId = await new Promise((resolve, reject) => {
      chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }, (id) => {
        if (chrome.runtime.lastError || !id) {
          reject(new Error(describeError(chrome.runtime.lastError) || "No stream id returned"));
        } else {
          resolve(id);
        }
      });
    });
    prefetchedCapture = { tabId: tab.id, streamId, obtainedAt: Date.now() };
  } catch {
    // If this fails (e.g. tab.id refers to a page tabCapture can never capture),
    // start-capture-request will surface a fresh, specific error when the user clicks Start.
    prefetchedCapture = null;
  }
});

async function ensureOffscreenDocument() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (existing.length > 0) return;
  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["USER_MEDIA"],
    justification: "Captures the Meet tab's audio and the microphone locally for on-device transcription; keeps the WebSocket to the local service alive independent of the side panel.",
  });
}

async function closeOffscreenDocument() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (existing.length === 0) return;
  await chrome.offscreen.closeDocument().catch(() => {});
}

async function stopCapture() {
  try {
    await chrome.runtime.sendMessage({ target: "offscreen", type: "stop" });
  } catch {
    // Offscreen doc may already be gone - nothing to clean up.
  }
  await closeOffscreenDocument();
  capturedTabId = null;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== "background") return undefined;

  (async () => {
    switch (message.type) {
      case "start-capture-request": {
        try {
          await ensureOffscreenDocument();

          let tabStreamId;
          if (
            prefetchedCapture &&
            prefetchedCapture.tabId === message.tabId &&
            Date.now() - prefetchedCapture.obtainedAt < PREFETCH_TTL_MS
          ) {
            tabStreamId = prefetchedCapture.streamId;
            prefetchedCapture = null; // stream ids are single-use
          } else {
            tabStreamId = await new Promise((resolve, reject) => {
              chrome.tabCapture.getMediaStreamId({ targetTabId: message.tabId }, (id) => {
                if (chrome.runtime.lastError || !id) {
                  reject(
                    new Error(
                      `${describeError(chrome.runtime.lastError) || "No stream id returned"} - click the Meet Copilot toolbar icon again (fresh click) right before Start capture.`
                    )
                  );
                } else {
                  resolve(id);
                }
              });
            });
          }

          capturedTabId = message.tabId;
          const result = await chrome.runtime.sendMessage({
            target: "offscreen",
            type: "start-capture",
            tabStreamId,
            authToken: message.authToken,
            clientId: message.clientId,
            strictMode: message.strictMode,
            consentTranscription: message.consentTranscription,
            autoSuggestEnabled: message.autoSuggestEnabled,
          });
          sendResponse(result);
        } catch (err) {
          sendResponse({ ok: false, error: describeError(err) });
        }
        break;
      }
      case "stop-capture-request":
        await stopCapture();
        sendResponse({ ok: true });
        break;
      default:
        sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
    }
  })();

  return true;
});

// Spec requirement: stop on tab close or navigation away from Meet.
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === capturedTabId) void stopCapture();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId !== capturedTabId) return;
  if (changeInfo.url && !changeInfo.url.startsWith("https://meet.google.com/")) {
    void stopCapture();
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "answer-last-question") {
    chrome.runtime.sendMessage({ target: "offscreen", type: "answer-last-question" }).catch(() => {});
  }
});
