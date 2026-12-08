import { normalizePublicUrl, permissionPattern } from "./policy.mjs";

const site = document.getElementById("current-site");
const status = document.getElementById("status");
const authorizeButton = document.getElementById("authorize");
const disconnectButton = document.getElementById("disconnect");
let currentTab;

async function load() {
  [currentTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  try {
    const url = normalizePublicUrl(currentTab?.url);
    site.textContent = url.origin;
  } catch {
    site.textContent = "This page cannot be authorized.";
    authorizeButton.disabled = true;
  }

  const { selectedTabId, selectedOrigin } = await chrome.storage.local.get(["selectedTabId", "selectedOrigin"]);
  if (Number.isInteger(selectedTabId) && selectedOrigin) {
    status.textContent = `Selected for VOX: ${selectedOrigin}`;
  } else {
    status.textContent = "No tab is selected.";
  }
}

authorizeButton.addEventListener("click", async () => {
  try {
    const url = normalizePublicUrl(currentTab?.url);
    const granted = await chrome.permissions.request({ origins: [permissionPattern(url)] });
    if (!granted) {
      status.textContent = "Site access was not granted.";
      return;
    }
    const stored = await chrome.storage.local.get("authorizedOrigins");
    const authorizedOrigins = new Set(Array.isArray(stored.authorizedOrigins) ? stored.authorizedOrigins : []);
    authorizedOrigins.add(permissionPattern(url));
    await chrome.storage.local.set({
      authorizedOrigins: Array.from(authorizedOrigins),
      selectedTabId: currentTab.id,
      selectedOrigin: url.origin
    });
    status.textContent = `Authorized for VOX: ${url.origin}`;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not authorize this site.";
  }
});

disconnectButton.addEventListener("click", async () => {
  const { authorizedOrigins } = await chrome.storage.local.get("authorizedOrigins");
  if (Array.isArray(authorizedOrigins) && authorizedOrigins.length) {
    await chrome.permissions.remove({ origins: authorizedOrigins });
  }
  await chrome.storage.local.remove(["authorizedOrigins", "selectedTabId", "selectedOrigin"]);
  status.textContent = "All VOX site permissions have been revoked.";
});

void load();
