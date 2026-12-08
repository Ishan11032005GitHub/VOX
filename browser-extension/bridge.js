const allowedAppOrigins = new Set([
  "https://vox-voice-agent.onrender.com",
  "http://localhost:5173",
  "http://localhost:3001",
  "http://localhost:3013"
]);

if (allowedAppOrigins.has(window.location.origin)) {
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const request = event.data;
    if (!request || request.source !== "vox-app" || typeof request.id !== "string") return;

    chrome.runtime.sendMessage({ type: "vox-browser-request", request }, (response) => {
      const error = chrome.runtime.lastError;
      window.postMessage({
        source: "vox-browser-extension",
        id: request.id,
        response: error ? { ok: false, error: "The VOX extension is unavailable." } : response
      }, window.location.origin);
    });
  });
}
