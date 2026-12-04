# Аудит безпеки VADE Cyber Club (Phase 0 Baseline)

**Дата аудиту:** 2026-11-25  
**Гілка аудиту:** `security/hardening`  
**Область:** статичний сайт (`vade/`), Cloudflare Pages Functions + D1 (`functions/`, `wrangler.toml`), агент Windows-ПК клубу (`agent/`).

---

## 1. Модель загроз та інвентар активів

### Активи
1. **Токени автентифікації:**
   - `AGENT_TOKEN` / майбутній `AGENT_MASTER` (запис телеметрії ПК та адміністрування статусів).
   - `VADE_TOKEN` (адміністративні оновлення `club-status`, `tv-config`).
   - Обліковий запис Windows Update (планувальник завдань `\VADE\Update`).
2. **БД Cloudflare D1 (`vade-pcs`):** таблиці `pcs`, `tv_config_meta`, `tv_config_chunks`, а також майбутні таблиці бронювань та аудит-логів.
3. **Клубні ігрові ПК (Windows 10/11):** локальні облікові записи відвідувачів/користувачів, директорія `C:\VadeAgent\`, інсталятор SteamCMD, ігрові профілі (Steam/Battle.net/Riot/Epic).
4. **Веб-інтерфейс (`vade/index.html`, `vade/tv.html`):** жива карта залу, публічна сторінка клубу, ТБ-дисплей з промо-слайдами та QR-картками, cookie-згода та аналітика (GA4/GTM).

### Порушники (Threat Actors)
- **Зовнішній зловмисник в Інтернеті:** перебір токенів (brute-force), DoS через обхід кешу або великі JSON-тіла в `POST`, підміна статусу залу/слайдів ТБ, XSS через `tv-config`/SVG/посилання, витік службових метаданих.
- **Локальний відвідувач клубу за ПК:** стандартний користувач Windows без прав адміністратора (S-1-5-32-545 `Users`), який має фізичний/локальний доступ до диску й може прочитати конфіг або підкласти NTFS junction / шкідливий `probe-*.json`.
- **Бот/скрапер:** зловживання майбутнім endpoint бронювання, маніпуляція ціною на боці клієнта, double-booking, CSV/XLSX formula injection в експорті для адміна.

---

## 2. Реєстр підтверджених знахідок

| ID | Рівень | Компонент / Файл | Суть вразливості | План виправлення |
|---|---|---|---|---|
| **C1** | **CRITICAL** | `agent/install.ps1:14,28`, `agent/agent.config.psd1:28` | `Lock-Folder` видає права читання (`*S-1-5-32-545:(OI)(CI)RX`) групі `Users` на всю папку `C:\VadeAgent\`, тому будь-який відвідувач клубу може прочитати `Token` у `agent.config.psd1`. | Ізолювати секрет у `secrets\agent-token.dpapi` (DPAPI `LocalMachine` + ACL тільки `SYSTEM` і `Administrators`), в `agent.config.psd1` залишити `TokenDpapiPath`, а при наявності старого `Token` мігрувати/зачищати. |
| **H1** | **HIGH** | `functions/api/report.js`, `functions/api/club-status.js`, `functions/api/tv-config.js` | Спільний статичний секрет `AGENT_TOKEN` на всіх 22+ ПК та змішані права (`DELETE /api/report` приймає той самий `AGENT_TOKEN`; `sameSecret` у `functions/_lib/pcs.js:35` перевіряє `a.length !== b.length` і тим самим розкриває довжину секрету). | Per-PC токени `HMAC-SHA256(AGENT_MASTER, "vade-pc-v1:" + pcId)` через `auth.js`, constant-time порівняння через SHA-256 + `timingSafeEqual`, розділення ролей (`POST /api/report` per-PC, `DELETE /api/report` admin-only), підтримка перехідного `LEGACY_TOKENS`. |
| **H2** | **HIGH** | `agent/install.ps1:74`, `agent/vade-agent.ps1:541` | Завантаження `steamcmd.zip` по HTTP/HTTPS без перевірки SHA-256 хешу та без перевірки Authenticode цифрового підпису `steamcmd.exe`. | Обов'язкова перевірка цифрового підпису `Get-AuthenticodeSignature` (Valve Corp.) і перевірка SHA-256 (pin через `SteamCmdSha256` або явний allow-list + фіксація в журналі); перехід на `https://`. |
| **H3** | **HIGH** | `agent/vade-agent.ps1:265` (`Get-ProbeInfo`), `agent/install.ps1:61` | `state\probe` має права `Modify` для `Users`. Агент читає `probe-*.json` без перевірки `ReparsePoint` (symlink/junction), розміру файлу та жорсткої валідації схеми. | Перевіряти `Attributes -band ReparsePoint`, обмежувати розмір (<= 4096 байт), ігнорувати сторонні файли, суворо валідувати `session/pc/ts/type/user`. |
| **H4** | **HIGH** | `agent/install.ps1:126-143` | Планувальник `\VADE\Update` реєструється з `-RunLevel Highest` та `-ExecutionPolicy Bypass`. | Зменшити привілеї: опція окремого стандартного акаунта `-UpdateUser` (без `Highest`), аудит-лога в `README.md` та перевірка цілісності скрипта перед запуском. |
| **N1** | **HIGH** *(нова)* | `agent/vade-agent.ps1:491,501,615` | `Clear-Temp`, `Clear-SteamCache` та `Update-ViaWarmup` очищають/перезаписують файли в директоріях, доступних `Users`, без перевірки `ReparsePoint` — можлива атака junction/symlink на видалення або перезапис системних файлів від імені `SYSTEM`. | Додати утиліту `Test-SafePath` (відхилення будь-яких `ReparsePoint` уздовж шляху та цільових об'єктів) перед кожним `Remove-Item`/`Copy-Item`. |
| **M1** | **MEDIUM** | `functions/api/report.js`, `functions/api/club-status.js`, `functions/api/status.js`, `functions/api/tv-config.js` | Відсутні обмеження розміру тіла (`report.js`, `club-status.js`), відсутній rate-limit при 401/403, публічний `GET /api/status` б'є в D1 при кожному запиті без `caches.default`, `503` розкриває внутрішні деталі D1 (`"D1 database is not bound as DB"`). | `readJsonWithLimit`, in-memory + header rate limiting на помилки автентифікації, `caches.default` для публічних GET, уніфікована схема помилок `{ ok: false, error, requestId }`, `Cache-Control: no-store` на приватні відповіді. |
| **M2** | **MEDIUM** | `vade/_headers:27`, `vade/app.js:590,708,722,1768`, `vade/tv.js:329` | CSP містить `style-src 'self' 'unsafe-inline'`. У коді фронтенду знайдено 5 місць генерації inline `style="..."` атрибутів. | Прибрати `'unsafe-inline'` зі `style-src` та `script-src`; замінити inline `style="..."` на безпечні DOM/CSSOM властивості або CSS-класи/змінні. |
| **M3** | **MEDIUM** | `vade/app.js:293-307` | `initAnalytics()` завантажує `gtag/js` та `gtm.js` безумовно, до отримання згоди користувача (`granted("analytics")` не блокує завантаження скриптів). | Блокувати завантаження скриптів GA4/GTM до явного `consent.analytics === true`; зберегти безпечний Consent Mode за замовчуванням (`denied`). |
| **M4** | **MEDIUM** | `vade/_headers` | Відсутні `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `X-Permitted-Cross-Domain-Policies`, `Content-Security-Policy-Report-Only` (Trusted Types), а також `Cache-Control: no-store` на `/api/*`. | Додати всі перелічені заголовки в `vade/_headers` та закріпити автоматичною перевіркою `scripts/check-headers.mjs`. |
| **M5** | **MEDIUM** | `vade/sw.js` | Відсутній суворий allow-list: SW може кешувати небажані шляхи або відповіді із забороненим `Cache-Control`. | Явно виключити `/api/`, `/admin`, `/book`, `no-store`, `private`, non-200 та cross-origin запити; додати allow-list локальних асетів. |
| **M6** | **MEDIUM** | `vade/` (відсутній `privacy.html`), `vade/config.js` | Немає сторінки Політики приватності (GDPR/RODO) чотирма мовами (`pl/uk/en/ru`) та шаблону RoPA для майбутнього бронювання. | Створити `vade/privacy.html` (+ `privacy.css`, `privacy.js`), прописати `site.privacyUrl = "privacy.html"`, підготувати `docs/ROPA_TEMPLATE.md`. |
| **N2** | **MEDIUM** *(нова)* | `functions/api/tv-config.js:18-24` | `SAFE_DATA_IMAGE_RE` і `SAFE_LOCAL_ASSET_RE` дозволяють `image/svg+xml` та `.svg` файли у завантаженні конфігу ТБ, а `qrCards.qrText` не перевіряє небезпечні URL-схеми (`javascript:`, `data:`). | Заборонити `svg`/`svg+xml` у зображеннях ТБ (залишити лише PNG/JPEG/WebP), валідувати `qrText` (заборонити `javascript:`, `vbscript:`, `data:text/html`), жорстко перевіряти `color` hex/palette. |
| **N3** | **MEDIUM** *(нова)* | `vade/app.js:1405` | Попри наявність локального `vade/qr.js`, `app.js` досі завантажує `qrcode.min.js` з зовнішнього CDN `cdnjs.cloudflare.com`. | Повністю перевести `app.js` на self-hosted `window.VADE_QR` (`vade/qr.js`) та прибрати `cdnjs.cloudflare.com` із `vade/_headers`. |
| **L1** | **LOW** | `vade/app.js:2176,2225` | `item.href` у навігації (десктоп та drawer) підставляється в HTML без `esc()` та без фільтра безпечних схем. | Додати `safeHref()` + `esc()` на всі динамічні `href`. |
| **L2** | **LOW** | `vade/_headers`, `vade/index.html`, `vade/tv.html` | Зовнішня залежність шрифтів Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) створює витік метаданих відвідувачів (IP/User-Agent до Google без згоди). | Підготувати `scripts/fetch-fonts.mjs` для self-hosting у `vade/assets/fonts/` + документувати крок у `HUMAN_ACTIONS.md`. |
| **L3** | **LOW** | Корінь репозиторію | Відсутні `SECURITY.md`, `.github/CODEOWNERS`, `.github/dependabot.yml`, CI `security.yml`, `.dev.vars.example`. | Створити стандартизовані файли repo-hygiene та CI pipeline. |
| **L4** | **LOW** | `agent/agent.config.psd1:93` | Документація та коментарі потребують чітких інструкцій щодо ротації токенів, розділення облікових записів та перевірки підписів. | Оновити `agent/README.md` та додати `agent/rotate-token.ps1` / `.bat`. |
| **L5** | **LOW** | `vade/app.js`, `functions/api/*` | Недостатньо структурованого тестування та статичних XSS/Header перевірок. | Додати `tests/*.test.mjs`, `scripts/check-headers.mjs`, `scripts/check-xss-lint.mjs`, `scripts/secret-scan.mjs`. |

---

## 3. Стан історії git (Secret Scan Phase 0)
- Загальна кількість комітів на `main` до старту робіт: перевіряється скриптом `scripts/secret-scan.mjs`.
- У поточному файлі `agent/agent.config.psd1` міститься лише плейсхолдер `Token = 'CHANGE_ME'`, реальних секретів у репозиторії не знайдено.
