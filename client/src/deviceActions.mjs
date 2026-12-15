// Turns an "open_on_device" request from Vox into a safe link. Web links for known apps
// open the installed app on phones (universal / app links); tel:, sms: and mailto: open the dialer,
// messages and mail apps with the details filled in. The user always presses send or call themselves.

const APPS = {
  youtube: { home: "https://www.youtube.com", search: "https://www.youtube.com/results?search_query=" },
  "youtube music": { home: "https://music.youtube.com", search: "https://music.youtube.com/search?q=" },
  spotify: { home: "https://open.spotify.com", search: "https://open.spotify.com/search/" },
  google: { home: "https://www.google.com", search: "https://www.google.com/search?q=" },
  gmail: { home: "https://mail.google.com" },
  "google maps": { home: "https://www.google.com/maps", search: "https://www.google.com/maps/search/?api=1&query=" },
  maps: { home: "https://www.google.com/maps", search: "https://www.google.com/maps/search/?api=1&query=" },
  "google drive": { home: "https://drive.google.com" },
  "google calendar": { home: "https://calendar.google.com" },
  "google docs": { home: "https://docs.google.com" },
  whatsapp: { home: "https://web.whatsapp.com" },
  instagram: { home: "https://www.instagram.com", search: "https://www.instagram.com/explore/search/keyword/?q=" },
  facebook: { home: "https://www.facebook.com", search: "https://www.facebook.com/search/top?q=" },
  x: { home: "https://x.com", search: "https://x.com/search?q=" },
  twitter: { home: "https://x.com", search: "https://x.com/search?q=" },
  linkedin: { home: "https://www.linkedin.com", search: "https://www.linkedin.com/search/results/all/?keywords=" },
  github: { home: "https://github.com", search: "https://github.com/search?q=" },
  reddit: { home: "https://www.reddit.com", search: "https://www.reddit.com/search/?q=" },
  netflix: { home: "https://www.netflix.com", search: "https://www.netflix.com/search?q=" },
  "prime video": { home: "https://www.primevideo.com", search: "https://www.primevideo.com/search?phrase=" },
  hotstar: { home: "https://www.hotstar.com" },
  amazon: { home: "https://www.amazon.in", search: "https://www.amazon.in/s?k=" },
  flipkart: { home: "https://www.flipkart.com", search: "https://www.flipkart.com/search?q=" },
  swiggy: { home: "https://www.swiggy.com" },
  zomato: { home: "https://www.zomato.com" },
  uber: { home: "https://m.uber.com" },
  ola: { home: "https://book.olacabs.com" },
  wikipedia: { home: "https://www.wikipedia.org", search: "https://en.wikipedia.org/w/index.php?search=" },
  chatgpt: { home: "https://chatgpt.com" },
  "stack overflow": { home: "https://stackoverflow.com", search: "https://stackoverflow.com/search?q=" },
  cricbuzz: { home: "https://www.cricbuzz.com" },
  espncricinfo: { home: "https://www.espncricinfo.com" },
  outlook: { home: "https://outlook.live.com" },
  telegram: { home: "https://web.telegram.org" },
  zoom: { home: "https://zoom.us" },
  "google meet": { home: "https://meet.google.com" }
};

const str = (value) => (typeof value === "string" ? value.trim().slice(0, 300) : "");
const digits = (value) => str(value).replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
const title = (value) => value.replace(/\b\w/g, (c) => c.toUpperCase());

function safeWebUrl(value) {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".") || url.username || url.password) return null;
    return url.toString();
  } catch { return null; }
}

/** Returns { url, label } or { error }. */
export function buildDeviceLink(args) {
  const input = args && typeof args === "object" ? args : {};
  const action = str(input.action).toLowerCase() || "open";
  const target = str(input.target).toLowerCase().replace(/^the\s+/, "").replace(/\s+app$/, "");
  const query = str(input.query);
  const recipient = str(input.recipient);
  const text = str(input.text);

  if (action === "call") {
    const number = digits(recipient);
    return number.replace("+", "").length >= 3 ? { url: `tel:${number}`, label: `Call ${number}` } : { error: "Ask the user for the phone number to call." };
  }
  if (action === "message" || action === "sms" || action === "whatsapp") {
    const number = digits(recipient);
    if (action === "whatsapp" || target === "whatsapp") {
      const path = number ? number.replace("+", "") : "";
      return { url: `https://wa.me/${path}${text ? `?text=${encodeURIComponent(text)}` : ""}`, label: number ? `WhatsApp ${number}` : "Open WhatsApp" };
    }
    if (number.replace("+", "").length < 3) return { error: "Ask the user for the phone number to message." };
    return { url: `sms:${number}${text ? `?body=${encodeURIComponent(text)}` : ""}`, label: `Message ${number}` };
  }
  if (action === "email") {
    const address = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) ? recipient : "";
    const params = new URLSearchParams();
    if (query) params.set("subject", query);
    if (text) params.set("body", text);
    const qs = params.toString().replace(/\+/g, "%20");
    return { url: `mailto:${address}${qs ? `?${qs}` : ""}`, label: address ? `Email ${address}` : "Write an email" };
  }
  if (action === "navigate" || action === "directions") {
    if (!query) return { error: "Ask the user where they want to go." };
    return { url: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`, label: `Directions to ${query}` };
  }

  const app = APPS[target];
  if (action === "search" || action === "play" || (query && app?.search)) {
    if (!query) return app ? { url: app.home, label: `Open ${title(target)}` } : { error: "Ask the user what to search for." };
    const engine = app?.search ? app : (action === "play" ? APPS.youtube : APPS.google);
    const name = app?.search ? title(target) : action === "play" ? "YouTube" : "Google";
    return { url: engine.search + encodeURIComponent(query), label: `${action === "play" ? "Play" : "Search"} “${query}” on ${name}` };
  }
  if (app) return { url: app.home, label: `Open ${title(target)}` };
  const web = target.includes(".") ? safeWebUrl(str(input.target)) : null;
  if (web) return { url: web, label: `Open ${new URL(web).hostname.replace(/^www\./, "")}` };
  return { error: `Vox has no link for "${str(input.target)}". Ask the user for its website address.` };
}
