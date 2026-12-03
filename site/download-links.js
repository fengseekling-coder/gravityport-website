/* Download links: the channel tag and the phone handoff. Pure functions, so the tests can run them. */
(function () {
  "use strict";

  // Same rule as the stats script and the admin link helper: letters, digits, dot, underscore, hyphen, at most 64.
  const REF_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
  // A link copied on a phone carries this tag, so downloads made after the handoff show up as their own channel.
  const HANDOFF_REF = "phone";

  // The page's ?ref= tag, or "" when it is missing or not a valid tag.
  function campaignRef(search) {
    let value = "";
    try {
      value = (new URLSearchParams(search || "").get("ref") || "").trim();
    } catch (e) {
      return "";
    }
    return REF_PATTERN.test(value) ? value : "";
  }

  // Only a public service label travels with the download, never a referrer URL.
  const referralHosts = new Map([
    ["github.com", "github"], ["t.co", "x"], ["x.com", "x"], ["twitter.com", "x"],
    ["google.com", "google"], ["bing.com", "bing"], ["reddit.com", "reddit"],
    ["bilibili.com", "bilibili"], ["sspai.com", "sspai"], ["xiaohongshu.com", "xiaohongshu"],
  ]);
  function referralSite(referrer, search) {
    const forwarded = new URLSearchParams(search).get("via");
    if (forwarded && [...referralHosts.values()].includes(forwarded)) return forwarded;
    try {
      const url = new URL(referrer);
      if (url.protocol !== "https:" && url.protocol !== "http:") return "";
      for (const [domain, label] of referralHosts) {
        if (url.hostname === domain || url.hostname.endsWith("." + domain)) return label;
      }
    } catch { /* No external referrer available. */ }
    return "";
  }

  // The download link with the page's tag on it, so the server log counts the download under that channel.
  function withRef(href, ref, base, via = "") {
    if (!href || (!ref && !via)) return href;
    try {
      const url = new URL(href, base || undefined);
      if (ref) url.searchParams.set("ref", ref);
      else url.searchParams.set("via", via);
      return url.href;
    } catch (e) {
      return href;
    }
  }

  // Which chip to offer a Mac visitor first. Only the high-entropy architecture
  // from userAgentData is reliable: the UA string says "Intel Mac OS X" on Apple
  // silicon too, so it must never decide this. Anything that is not a confirmed
  // "x86" — "arm", an empty or missing value, junk — stays Apple silicon.
  function preferredMacChip(architecture) {
    return architecture === "x86" ? "x64" : "arm64";
  }

  // Phones and tablets, where the desktop app cannot be installed.
  function isHandheld(userAgent, maxTouchPoints, uaDataMobile) {
    if (uaDataMobile === true) return true;
    const ua = String(userAgent || "");
    if (/Android|iPhone|iPad|iPod|OpenHarmony|HarmonyOS|Mobile/i.test(ua)) return true;
    // iPadOS asks for the desktop site with a Mac user agent, and no Mac has a touch screen.
    return /Macintosh/.test(ua) && Number(maxTouchPoints) > 1;
  }

  // The address a phone reader copies to open on a computer: this page, at the download sheet, with a channel tag.
  // Other query parameters (chat apps add their own) are dropped.
  function handoffUrl(pageHref, ref, via = "") {
    const url = new URL(pageHref);
    url.search = "";
    if (via && !ref) url.searchParams.set("via", via);
    else url.searchParams.set("ref", ref || HANDOFF_REF);
    url.hash = "download";
    return url.href;
  }

  window.GP_DOWNLOAD_LINKS = Object.freeze({ campaignRef, referralSite, withRef, isHandheld, handoffUrl, preferredMacChip });
})();
