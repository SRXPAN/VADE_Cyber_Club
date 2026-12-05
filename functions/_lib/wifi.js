// Спільні правила "схоже на Wi-Fi / пароль" для публічних ендпоінтів (/api/tv-config, /api/map-layout).
// Правила синхронні з адмінкою (packages/protocol у Vade Launcher) — змінюйте разом.

// Керівні, нульової ширини та bidi-символи, які прибираємо з публічного тексту.
export const INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
// Те саме плюс будь-які пробільні символи.
export const INVISIBLE_OR_SPACE_RE = /[\s\u0000-\u0020\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

export const WIFI_LABEL_RE = /wi-?fi|wlan|has[lł]o|пароль|password/i;

export function stripInvisible(v) {
  return typeof v === "string" ? v.replace(INVISIBLE_FORMAT_RE, "") : "";
}

// "WIFI:" будь-де в тексті, без урахування регістру, пробілів і невидимих символів = Wi-Fi з паролем.
export function isWifiQrText(v) {
  return typeof v === "string" && /WIFI:/i.test(v.replace(INVISIBLE_OR_SPACE_RE, ""));
}

// Евристика за підписом: "Wi-Fi", "WLAN", "hasło", "пароль", "password" після видалення невидимих символів.
export function looksLikeWifiLabel(...texts) {
  return texts.some((t) => typeof t === "string" && WIFI_LABEL_RE.test(t.replace(INVISIBLE_FORMAT_RE, "")));
}

// Повне правило для довільного публічного тексту: підпис Wi-Fi/пароля АБО payload "WIFI:".
export function looksLikeWifiOrPassword(v) {
  return looksLikeWifiLabel(v) || isWifiQrText(v);
}
