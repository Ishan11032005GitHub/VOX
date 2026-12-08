import { isSensitiveField, normalizePublicUrl, permissionPattern } from "./policy.mjs";

const appOrigins = new Set([
  "https://vox-voice-agent.onrender.com",
  "http://localhost:5173",
  "http://localhost:3001",
  "http://localhost:3013"
]);

function isAppRequest(sender) {
  try {
    return appOrigins.has(new URL(sender.tab?.url).origin);
  } catch {
    return false;
  }
}

async function selectedTab() {
  const { selectedTabId, selectedOrigin } = await chrome.storage.local.get(["selectedTabId", "selectedOrigin"]);
  if (!Number.isInteger(selectedTabId) || typeof selectedOrigin !== "string") {
    throw new Error("Open a website, click the VOX extension, and authorize that site first.");
  }

  const tab = await chrome.tabs.get(selectedTabId);
  const url = normalizePublicUrl(tab.url);
  if (url.origin !== selectedOrigin) {
    throw new Error("The selected tab changed sites. Authorize its current site from the VOX extension popup.");
  }
  if (!await chrome.permissions.contains({ origins: [permissionPattern(url)] })) {
    throw new Error("This site is not authorized. Grant access using the VOX extension popup on that site.");
  }
  return { tab, url };
}

async function status() {
  try {
    const { tab, url } = await selectedTab();
    return { connected: true, origin: url.origin, title: tab.title || url.hostname };
  } catch (error) {
    return { connected: false, message: error instanceof Error ? error.message : "No authorized tab." };
  }
}

async function runInPage(tabId, operation, args = {}) {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [operation, args],
    func: (action, data) => {
      const sensitive = (value) => /password|passcode|secret|cvv|cvc|cc.?number|cc.?csc|cc.?exp|card.?number|card.?holder|credit.?card|debit.?card|payment|security.?code|one.?time.?password|expir(?:y|ation)|routing.?number|\biban\b|\botp\b|social.?security|\bssn\b|bank.?account/i.test(value);
      if (action === "read") {
        return {
          title: document.title,
          url: `${location.origin}${location.pathname}`,
          text: (document.body?.innerText || "").slice(0, 8000)
        };
      }
      if (action === "links") {
        return Array.from(document.querySelectorAll("a"))
          .filter((link) => link.getClientRects().length > 0 && link.innerText.trim())
          .map((link) => ({ text: link.innerText.trim().slice(0, 160), url: link.href }))
          .filter((link) => /^https?:\/\//i.test(link.url))
          .slice(0, 30);
      }
      if (action === "fill") {
        const label = String(data.label || "").trim().toLowerCase();
        const fields = Array.from(document.querySelectorAll("input, textarea")).filter((field) => {
          const descriptors = [
            field.type,
            field.name,
            field.id,
            field.placeholder,
            field.getAttribute("aria-label"),
            field.autocomplete,
            field.labels ? Array.from(field.labels).map((item) => item.innerText).join(" ") : ""
          ];
          return field.type !== "password" &&
            !["hidden", "submit", "button", "file"].includes(field.type) &&
            !descriptors.some(sensitive) &&
            descriptors.some((value) => String(value || "").toLowerCase().includes(label));
        });
        if (fields.length !== 1) return { error: fields.length ? "More than one matching field was found." : "No safe matching field was found." };
        const field = fields[0];
        const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, data.value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
        return { filled: true, label: data.label };
      }
      if (action === "submit") {
        const buttonText = String(data.buttonText || "").trim().toLowerCase();
        const buttons = Array.from(document.querySelectorAll('button[type="submit"], input[type="submit"], button:not([type])'))
          .filter((button) => (button.innerText || button.value || "").trim().toLowerCase() === buttonText && !button.disabled);
        if (buttons.length !== 1) return { error: buttons.length ? "More than one matching submit button was found." : "No matching submit button was found." };
        const form = buttons[0].form;
        if (!form) return { error: "The selected button is not attached to a form." };
        const containsSensitiveField = Array.from(form.elements).some((field) =>
          field.type === "password" || sensitive([
            field.type,
            field.name,
            field.id,
            field.autocomplete,
            field.getAttribute("aria-label"),
            field.placeholder
          ].join(" "))
        );
        if (containsSensitiveField) return { error: "VOX will not submit a form containing password, payment, or security-code fields." };
        form.requestSubmit(buttons[0]);
        return { submitted: true, buttonText: buttonText };
      }
      return { error: "Unsupported browser operation." };
    }
  });
  return injection?.result;
}

async function handleRequest(request) {
  if (request.method === "status") return { ok: true, result: await status() };

  try {
    const { tab, url } = await selectedTab();
    if (request.method === "read_page" || request.method === "list_links") {
      if (request.args?.sharedPageConsent !== true) throw new Error("The user has not approved sharing page content with Gemini.");
      const result = await runInPage(tab.id, request.method === "read_page" ? "read" : "links");
      if (request.method === "list_links" && Array.isArray(result)) {
        return {
          ok: true,
          result: result.filter((link) => {
            try {
              normalizePublicUrl(link.url);
              return true;
            } catch {
              return false;
            }
          })
        };
      }
      return { ok: true, result };
    }
    if (request.method === "search_web") {
      const query = typeof request.args?.query === "string" ? request.args.query.trim().slice(0, 300) : "";
      if (!query) throw new Error("A search query is required.");
      const searchUrl = normalizePublicUrl(`https://www.google.com/search?q=${encodeURIComponent(query)}`);
      if (!await chrome.permissions.contains({ origins: [permissionPattern(searchUrl)] })) {
        throw new Error("Authorize google.com in the VOX extension popup before searching.");
      }
      await chrome.tabs.update(tab.id, { url: searchUrl.href });
      await chrome.storage.local.set({ selectedOrigin: searchUrl.origin });
      return { ok: true, result: { navigatedTo: searchUrl.href } };
    }
    if (request.method === "navigate") {
      const destination = normalizePublicUrl(request.args?.url);
      if (!await chrome.permissions.contains({ origins: [permissionPattern(destination)] })) {
        throw new Error(`Authorize ${destination.hostname} in the VOX extension popup before navigating there.`);
      }
      await chrome.tabs.update(tab.id, { url: destination.href });
      await chrome.storage.local.set({ selectedOrigin: destination.origin });
      return { ok: true, result: { navigatedTo: destination.href } };
    }
    if (request.method === "fill_field") {
      const label = typeof request.args?.label === "string" ? request.args.label.trim().slice(0, 120) : "";
      const value = typeof request.args?.value === "string" ? request.args.value.slice(0, 2000) : "";
      if (!label || !value || isSensitiveField(label)) throw new Error("A safe field label and value are required.");
      const result = await runInPage(tab.id, "fill", { label, value });
      if (result?.error) throw new Error(result.error);
      return { ok: true, result };
    }
    if (request.method === "submit_form") {
      if (request.args?.confirmed !== true) throw new Error("The form action was not confirmed in VOX.");
      const buttonText = typeof request.args?.buttonText === "string" ? request.args.buttonText.trim().slice(0, 120) : "";
      if (!buttonText) throw new Error("A submit button label is required.");
      const result = await runInPage(tab.id, "submit", { buttonText });
      if (result?.error) throw new Error(result.error);
      return { ok: true, result };
    }
    throw new Error("Unsupported browser tool.");
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Browser action failed." };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "vox-browser-request" || !isAppRequest(sender)) return false;
  void handleRequest(message.request || {}).then(sendResponse).catch((error) => {
    sendResponse({ ok: false, error: error instanceof Error ? error.message : "Browser action failed." });
  });
  return true;
});
