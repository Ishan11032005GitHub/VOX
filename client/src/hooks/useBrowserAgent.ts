import { useCallback, useEffect, useRef, useState } from "react";

type BridgeResponse = { ok: boolean; result?: unknown; error?: string };
type BrowserStatus = { connected: boolean; origin?: string; title?: string; message?: string };
type PendingConfirmation = {
  kind: "share-page" | "submit-form";
  title: string;
  details: string;
};
type PendingRequest = {
  confirmation: PendingConfirmation;
  method: string;
  args: Record<string, unknown>;
  resolve: (result: unknown) => void;
};

const initialStatus: BrowserStatus = {
  connected: false,
  message: "Install the VOX Browser Bridge extension and authorize a tab."
};

export function useBrowserAgent() {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState<BrowserStatus>(initialStatus);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);
  const enabledRef = useRef(false);
  const pendingRef = useRef<PendingRequest | null>(null);
  const requestsRef = useRef(new Map<string, { resolve: (response: BridgeResponse) => void; timer: number }>());

  const request = useCallback((method: string, args: Record<string, unknown> = {}) => new Promise<BridgeResponse>((resolve) => {
    const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    const timer = window.setTimeout(() => {
      requestsRef.current.delete(id);
      resolve({ ok: false, error: "The VOX Browser Bridge did not respond. Check the extension and selected tab." });
    }, method === "status" ? 1500 : 15_000);
    requestsRef.current.set(id, { resolve, timer });
    window.postMessage({ source: "vox-app", id, method, args }, window.location.origin);
  }), []);

  const updateStatus = useCallback((response: BridgeResponse) => {
    if (!response.ok || !response.result || typeof response.result !== "object") {
      setStatus({ connected: false, message: response.error || "Browser extension is unavailable." });
      return;
    }
    const result = response.result as BrowserStatus;
    setStatus(result.connected ? result : { connected: false, message: result.message || "Authorize a browser tab in the extension popup." });
  }, []);

  const refresh = useCallback(async () => {
    const response = await request("status");
    if (response.error !== "Browser request cancelled.") updateStatus(response);
  }, [request, updateStatus]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const message = event.data;
      if (message?.source !== "vox-browser-extension" || typeof message.id !== "string") return;
      const pending = requestsRef.current.get(message.id);
      if (!pending) return;
      window.clearTimeout(pending.timer);
      requestsRef.current.delete(message.id);
      pending.resolve(message.response && typeof message.response === "object"
        ? message.response as BridgeResponse
        : { ok: false, error: "The VOX extension returned an invalid response." });
    };
    window.addEventListener("message", onMessage);
    void refresh();
    return () => {
      window.removeEventListener("message", onMessage);
      for (const request of requestsRef.current.values()) {
        window.clearTimeout(request.timer);
        request.resolve({ ok: false, error: "Browser request cancelled." });
      }
      requestsRef.current.clear();
    };
  }, [refresh]);

  const confirmPending = useCallback(async () => {
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    setPendingConfirmation(null);
    const response = await request(pending.method, pending.args);
    pending.resolve(response.ok ? response.result : { error: response.error || "Browser action failed." });
    if (pending.method === "read_page" || pending.method === "list_links" || pending.method === "submit_form") {
      await refresh();
    }
  }, [refresh, request]);

  const cancelPending = useCallback(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    setPendingConfirmation(null);
    pending.resolve({ error: "The user declined this browser action." });
  }, []);

  const runTool = useCallback(async (name: string, rawArgs: unknown) => {
    if (!enabledRef.current) return { error: "Browser agent is disabled. The user must enable it in VOX before browser actions." };
    const args = rawArgs && typeof rawArgs === "object" ? rawArgs as Record<string, unknown> : {};

    if (name === "browser_read_page" || name === "browser_list_links") {
      const currentStatusResponse = await request("status");
      updateStatus(currentStatusResponse);
      const currentStatus = currentStatusResponse.result && typeof currentStatusResponse.result === "object"
        ? currentStatusResponse.result as BrowserStatus
        : null;
      if (!currentStatusResponse.ok || !currentStatus?.connected) {
        return { error: currentStatus?.message || currentStatusResponse.error || "No authorized browser tab is connected." };
      }
      return new Promise<unknown>((resolve) => {
        if (pendingRef.current) {
          resolve({ error: "Another browser confirmation is already waiting for the user." });
          return;
        }
        const method = name === "browser_read_page" ? "read_page" : "list_links";
        const title = currentStatus.title || currentStatus.origin || "the selected page";
        const confirmation: PendingConfirmation = {
          kind: "share-page",
          title: `Share visible page content with Gemini?`,
          details: `${title} will be read for this request. Its visible text and links will be sent to Google Gemini.`
        };
        pendingRef.current = {
          confirmation,
          method,
          args: { sharedPageConsent: true },
          resolve
        };
        setPendingConfirmation(confirmation);
      });
    }

    if (name === "browser_submit_form") {
      if (pendingRef.current) return { error: "Another browser confirmation is already waiting for the user." };
      const currentStatusResponse = await request("status");
      updateStatus(currentStatusResponse);
      const currentStatus = currentStatusResponse.result && typeof currentStatusResponse.result === "object"
        ? currentStatusResponse.result as BrowserStatus
        : null;
      if (!currentStatusResponse.ok || !currentStatus?.connected) {
        return { error: currentStatus?.message || currentStatusResponse.error || "No authorized browser tab is connected." };
      }
      const buttonText = typeof args.buttonText === "string" ? args.buttonText.trim().slice(0, 120) : "";
      const reason = typeof args.reason === "string" ? args.reason.trim().slice(0, 240) : "";
      if (!buttonText || !reason) return { error: "The submit action did not include a button and reason." };
      return new Promise<unknown>((resolve) => {
        const confirmation: PendingConfirmation = {
          kind: "submit-form",
          title: "Confirm form submission",
          details: `VOX wants to submit “${buttonText}” on ${currentStatus.title || currentStatus.origin || "the selected page"}. Assistant's explanation (unverified): ${reason} Review the page before confirming.`
        };
        pendingRef.current = {
          confirmation,
          method: "submit_form",
          args: { buttonText, confirmed: true },
          resolve
        };
        setPendingConfirmation(confirmation);
      });
    }

    const methodByTool: Record<string, string> = {
      browser_search_web: "search_web",
      browser_navigate: "navigate",
      browser_fill_field: "fill_field"
    };
    const method = methodByTool[name];
    if (!method) return { error: "This browser tool is not supported." };
    const response = await request(method, args);
    if (!response.ok) {
      await refresh();
      return { error: response.error || "Browser action failed." };
    }
    if (method === "search_web" || method === "navigate") await refresh();
    return response.result;
  }, [refresh, request, updateStatus]);

  const toggleEnabled = useCallback(() => {
    const next = !enabledRef.current;
    enabledRef.current = next;
    setEnabled(next);
    if (!next) cancelPending();
  }, [cancelPending]);

  return {
    enabled,
    status,
    pendingConfirmation,
    toggleEnabled,
    refresh,
    runTool,
    confirmPending,
    cancelPending
  };
}
