// How the app introduces itself to Telegram (initConnection). Telegram shows
// this in Settings → Devices and uses it in its security checks, so it should
// read like a real app on a real device, not a raw browser user-agent string.
export function deviceInfo({ userAgent = "", platform = "", maxTouchPoints = 0, language = "" } = {}, version = "") {
  const ua = userAgent;
  const ipad = /iPad/.test(ua) || (platform === "MacIntel" && maxTouchPoints > 1);
  const os = /iPhone|iPod/.test(ua) ? "iPhone" : ipad ? "iPad" : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /EdgiOS|Edg\//.test(ua) ? "Edge" : /YaBrowser/.test(ua) ? "Yandex Browser" : /SamsungBrowser/.test(ua) ? "Samsung Internet"
    : /OPR\/|OPiOS/.test(ua) ? "Opera" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /CriOS|Chrome\//.test(ua) ? "Chrome"
      : /Safari\//.test(ua) ? "Safari" : "Browser";
  const iosVersion = /OS (\d+)[_.](\d+)/.exec(ua);
  const androidVersion = /Android (\d+(?:\.\d+)?)/.exec(ua);
  const winVersion = /Windows NT (\d+\.\d+)/.exec(ua);
  const system = (os === "iPhone" || os === "iPad") && iosVersion ? `iOS ${iosVersion[1]}.${iosVersion[2]}`
    : os === "Android" && androidVersion ? `Android ${androidVersion[1]}`
      : os === "Windows" ? (winVersion?.[1] === "10.0" ? "Windows 10/11" : "Windows")
        : os === "Mac" ? "macOS" : os || "Web";
  const lang = (language.split("-")[0] || "en").toLowerCase();
  return {
    deviceModel: os ? `${browser} на ${os}` : browser,
    systemVersion: system,
    appVersion: version ? `${version} Web` : "Web",
    systemLangCode: /^[a-z]{2,3}$/.test(lang) ? lang : "en",
  };
}
