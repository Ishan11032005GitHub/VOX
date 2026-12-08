const sensitiveFieldPattern = /password|passcode|secret|cvv|cvc|cc.?number|cc.?csc|cc.?exp|card.?number|card.?holder|credit.?card|debit.?card|payment|security.?code|one.?time.?password|expir(?:y|ation)|routing.?number|\biban\b|\botp\b|social.?security|\bssn\b|bank.?account/i;

export function normalizePublicUrl(value) {
  if (typeof value !== "string" || value.length > 2048) {
    throw new Error("Provide a valid public web URL.");
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Provide a complete public web URL.");
  }

  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Only public HTTP and HTTPS URLs are allowed.");
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const isIpLiteral = hostname.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
  const isLocalName = hostname === "localhost" || /\.(?:localhost|local|internal|test|invalid)$/.test(hostname);
  if (isIpLiteral || isLocalName) {
    throw new Error("Local and IP-address URLs are not available to the browser agent.");
  }

  return url;
}

export function permissionPattern(value) {
  const url = value instanceof URL ? value : normalizePublicUrl(value);
  return `${url.protocol}//${url.hostname}/*`;
}

export function isSensitiveField(...descriptors) {
  return descriptors.some((value) => typeof value === "string" && sensitiveFieldPattern.test(value));
}
