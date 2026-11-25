# Звіт незалежного Red-Team аудиту безпеки (OWASP ASVS Level 2 / Zero-Trust)

**Дата первинного аудиту:** 2026-11-25 (коміт `c4d5a9d`)  
**Дата повторної верифікації:** 2026-11-25 (коміт `1c0a5dd`, гілка `security/hardening`)  
**Об'єкт аудиту:** репозиторій `VADE_Cyber_Club` (`vade/`, `functions/`, `agent/`, `scripts/`, `tests/`, `docs/`)  
**Методологія:** повторний ручний аналіз вихідного коду, перевірка архітектури та конфігурацій безпеки (OWASP ASVS L2 / Zero-Trust), запуск усіх статичних аналізаторів, набору автотестів і незалежних діагностичних перевірок у Node.js.

---

## 1. Резюме статусу

**Загальний статус:** **`PASS`** *(всі технічні знахідки `HIGH` / `MEDIUM` / `LOW` з первинного аудиту усунено та підтверджено тестами; перед запуском у production залишаються лише організаційно-операційні кроки власника зі статусом `INFO`)*

| Рівень критичності | Було (`c4d5a9d`) | Стало (`1c0a5dd`) | Статус |
|---|---:|---:|---|
| **CRITICAL** | 0 | **0** | — |
| **HIGH** | 2 | **0** | `BOOKING-01`, `AGENT-01` — **ВИПРАВЛЕНО** |
| **MEDIUM** | 3 | **0** | `API-01`, `CI-01`, `BOOKING-02` — **ВИПРАВЛЕНО** |
| **LOW** | 3 | **0** | `API-02`, `AGENT-02`, `BOOKING-03` — **ВИПРАВЛЕНО** |
| **INFO** | 1 | **1** | `WEB-01` (ручні дії власника перед production) |

---

## 2. Таблиця перевірених команд, тестів і векторів атак (`1c0a5dd`)

### 2.1. Фактично запущені команди та діагностичні перевірки

| Перевірка / Команда | Результат | Фактичний вивід / деталі |
|---|---|---|
| `node scripts/secret-scan.mjs` | **PASS (`EXIT: 0`)** | `[OK] Secret scan passed (72 tracked files + full git history clean).` |
| `node scripts/check-headers.mjs` | **PASS (`EXIT: 0`)** | `[OK] Security headers verified (C:\Users\vadek\VADE_Cyber_Club\vade\_headers).` |
| `node scripts/check-xss-lint.mjs` | **PASS (`EXIT: 0`)** | `[OK] XSS lint passed (20 file(s) clean).` |
| `node --test tests/*.test.mjs` | **PASS (`EXIT: 0`)** | `tests 37`, `pass 37`, `fail 0`, `skipped 0` (включно з перевіркою синтаксису PowerShell 5.1 та новими тестами регресії). |
| `node --check` (усі `.js` та `.mjs` у `vade`, `functions`, `scripts`, `tests`) | **PASS (`EXIT: 0`)** | Усі файли синтаксично валідні (`JS_SYNTAX_DONE`). |
| Діагностика `BOOKING-01`: `pcId: "pc-18"` + `zone: "standard"` | **PASS (Blocked)** | Повернуто `400` (`code: "zone_mismatch"`). |
| Діагностика `BOOKING-01`: бронь `vade:18` -> повтор `PC18` на той самий слот | **PASS (Blocked)** | Перший запит -> `201` (`pcId: "pc-18"`, `zone: "streamer"`); другий -> `409` (`code: "slot_conflict"`); `pc-99` -> `400` (`bad_pc_id`). |
| Діагностика `BOOKING-03`: змішаний тариф Чт 23:30 → Пт 01:30 (Warsaw, 120 хв) | **PASS** | `totalPricePln: 18.5`, `hourlyRatePln: 9.25`, `tariffPeriod: "mixed"` (`1×3.5 + 3×5.0`). |
| Діагностика `API-01`: runtime-збій D1 у 6 ендпоінтах (`status`, `tv-config` GET/POST, `report` POST/DELETE, `club-status` POST) | **PASS** | Усі 6 повернули `503`, `Cache-Control: no-store`, без витоку `D1_INTERNAL_ERR`. |
| Діагностика `API-02`: `\u00A0`, `\u200B`, `\uFEFF` перед небезпечними схемами у `tv-config` | **PASS (Blocked)** | Усі 3 запити відхилено з HTTP `400` (`bad_qr_text`). |
| Діагностика `BOOKING-02`: реальні DEFLATE ZIP-буфери у `validateXlsxBuffer` | **PASS** | Валідний `.xlsx` -> `ok: true`; стиснутий `sheet.macroEnabled` у `[Content_Types].xml` -> `macros_rejected`; `xl/macrosheets/sheet1.xml` -> `macros_rejected`; `../evil.txt` -> `path_traversal`. |

---

### 2.2. Матриця верифікації всіх вимог безпеки

| Область | Вимога / Вектор | Статус | Перевірка в коді (`1c0a5dd`) |
|---|---|---|---|
| **1. API** | Per-PC HMAC-SHA256 (`AGENT_MASTER`), constant-time, `LEGACY_TOKENS`, поділ ролей | **PASS** | `functions/_lib/auth.js:68-211` — SHA-256 + `timingSafeEqual`, `vade-pc-v1:<pcId>`, `verifyAdminAuth` відхиляє `AGENT_TOKEN` (`403`) та per-PC токени (`401`). |
| **1. API** | Ліміт тіла запиту (з/без `Content-Length`), rate-limiting `429`, Edge Cache + `no-store` | **PASS** | `functions/_lib/pcs.js:81-189`, `functions/_lib/auth.js:5-65,133-144`. |
| **1. API** | Нейтральні `503` без витоку інфраструктури D1 (`API-01`) | **PASS** | `try/catch -> dbUnavailable()` додано у `report.js:63-82,100-105`, `status.js:42-50`, `club-status.js:82-122`, `tv-config.js:217-225,278-295`. |
| **1. API** | Захист `tv-config` від XSS/SVG/Unicode-обфускації (`API-02`) | **PASS** | `tv-config.js:24-28,73-84` (`[\s\u0000-\u0020\u007f\u200B-\u200D\uFEFF]`); `vade/tv.js:24-25` виключив `svg+xml` та `.svg`. |
| **2. Agent** | Ізоляція секрету (`DPAPI LocalMachine` + ACL без `Users`), `-Probe` до конфігів | **PASS** | `install.ps1:27-31,182-197`, `rotate-token.ps1:107-123`, `vade-agent.ps1:1481` (`if ($Probe)` першим). |
| **2. Agent** | SteamCMD (HTTPS, `Authenticode` `Valve Corp.`, SHA-256, видалення при збої) | **PASS** | `install.ps1:94-112,208-227`, `vade-agent.ps1:796-861`. |
| **2. Agent** | Захист від `ReparsePoint` у `Remove-PathSafe`, `Clear-LauncherLogin`, `Get-ProbeInfo` (`AGENT-01`) | **PASS** | `vade-agent.ps1:421-438,573-652,726-742` — перевірка батьківських і цільових шляхів, `Remove-TreeSafe`, обмежений `FileStream` у `Get-ProbeInfo`. |
| **2. Agent** | Мінімізація привілеїв `\VADE\Update` та безпечний `ExecutionPolicy` (`AGENT-02`) | **PASS** | `install.ps1:7,274-311` (`-AllowSystemUpdate`), `probe.vbs:6` та `vade-agent.ps1:718` (`RemoteSigned`), `.gitignore:7` (`agent/secrets/`). |
| **3. Web/GDPR** | Strict CSP без `'unsafe-inline'`, без `cdnjs`, COOP/CORP/`Trusted Types` | **PASS** | `vade/_headers:1-39`, `scripts/check-headers.mjs`. |
| **3. Web/GDPR** | Без inline `style=`, `safeHref`, consent-first аналітика, SW allow-list, `style.cssText` (`WEB-01`) | **PASS** | `vade/app.js:25-58,339-456,1786-1787`, `vade/sw.js:34-131`, `vade/privacy.html` + `vade/privacy.js`, `docs/ROPA_TEMPLATE.md`. |
| **4. Booking** | `BOOKING_ENABLED` fail-closed, Turnstile fail-closed, `gdprConsent === true` | **PASS** | `functions/api/book.js:35-68`, `functions/_lib/booking.js:241-243,280-324`. |
| **4. Booking** | Серверна прив'язка `pcId -> zone`, канонізація `pcId`, змішана тарифікація (`BOOKING-01`, `BOOKING-03`) | **PASS** | `functions/_lib/booking.js:26-46,121-175,198-213`, `functions/api/admin/bookings.js:89-93`. |
| **4. Booking** | Захист CSV від formula injection і розбір ZIP/DEFLATE `.xlsx` (`BOOKING-02`) | **PASS** | `functions/_lib/booking.js:327-382,393-590`. |
| **5. CI** | `secret-scan.mjs`, `check-headers.mjs`, `check-xss-lint.mjs`, `tests/*.test.mjs` (`CI-01`) | **PASS** | Усі 4 перевірки та `node --check` проходять із кодом виходу `0`. |

---

## 3. Верифікація виправлень попередніх знахідок

### 3.1. Виправлені знахідки (`HIGH`, `MEDIUM`, `LOW`)

1. **`BOOKING-01` (було `HIGH`) -> ВИПРАВЛЕНО**
   - **Код:** `functions/_lib/booking.js:26-46, 198-213`, `functions/api/admin/bookings.js:89-93`.
   - **Перевірка:** `resolveCanonicalPc()` обмежує номери ПК діапазоном `1..29`, зводить будь-які варіанти (`"pc-18"`, `"PC-18"`, `"pc18"`, `"18"`, `"vade:18"`) до єдиного ключа `"pc-18"` і примусово призначає серверну зону (`18, 19 -> "streamer"`, решта `-> "standard"`). При невідповідності `raw.zone` повертається `400 zone_mismatch`. Фільтр `pcId` у `GET /api/admin/bookings` також канонізується.

2. **`AGENT-01` (було `HIGH`) -> ВИПРАВЛЕНО**
   - **Код:** `agent/vade-agent.ps1:421-438, 573-600, 602-652, 726-742`.
   - **Перевірка:**
     - `Remove-PathSafe` перевіряє `Test-SafeNoReparsePoint $parent` перед переліком об'єктів, перевіряє `ReparsePoint` і `Test-SafeNoReparsePoint $item.FullName` та видаляє каталоги через `Remove-TreeSafe` (замість `Remove-Item -Recurse`).
     - `Remove-IniSections`, `Remove-VdfBlocks` та `TextReplace` у `Clear-LauncherLogin` перевіряють `Test-SafeNoReparsePoint` і перед читанням, і повторно перед записом.
     - `Get-ProbeInfo` відкриває файл через `[System.IO.File]::Open(..., Open, Read, ReadWrite)`, повторно перевіряє `Test-SafeNoReparsePoint` на відкритому шляху та зчитує не більше 4097 байт у циклі `FileStream.Read` (захист від підміни великим файлом).

3. **`API-01` (було `MEDIUM`) -> ВИПРАВЛЕНО**
   - **Код:** `functions/api/report.js:63-82, 100-105`, `functions/api/status.js:42-50`, `functions/api/club-status.js:82-122`, `functions/api/tv-config.js:217-225, 278-295`.
   - **Перевірка:** Усі операції `ensureSchema` / `db.prepare` / `db.batch` загорнуті у `try/catch` із поверненням `dbUnavailable()` (`503`, `Cache-Control: no-store`, без деталей D1). Підтверджено як тестом у `tests/api.test.mjs`, так і діагностичним прогоном по всіх 6 обробниках.

4. **`CI-01` (було `MEDIUM`) -> ВИПРАВЛЕНО**
   - **Код:** `scripts/secret-scan.mjs:30-49`.
   - **Перевірка:** Історичні тестові фікстури з `tests/booking.test.mjs` додано до `TEST_FIXTURE_ALLOWLIST` (діє виключно для шляхів `tests/`). Повний прогін `node scripts/secret-scan.mjs` по 72 відстежуваних файлах і всій історії git завершився зі статусом `0`.

5. **`BOOKING-02` (було `MEDIUM`) -> ВИПРАВЛЕНО**
   - **Код:** `functions/_lib/booking.js:393-590`.
   - **Перевірка:** `validateXlsxBuffer` (тепер `async`) розбирає ZIP EOCD та Central Directory, блокує path traversal (`../`, абсолютні шляхи, `\0`), контролює сумарний розпакований розмір (<= 50 МБ) і коефіцієнт стиснення (<= 100× при > 1 МБ), відхиляє `vbaProject.bin`, `xl/macrosheets/`, `xl/dialogsheets/`, `xl/activex/` та виконувані файли, а також декомпресує `[Content_Types].xml` через `DecompressionStream("deflate-raw")` для виявлення стиснутих `.xlsm`/`macrosheet`.

6. **`API-02` (було `LOW`) -> ВИПРАВЛЕНО**
   - **Код:** `functions/api/tv-config.js:78`, `vade/tv.js:24-25`.
   - **Перевірка:** `isSafeQrText()` видаляє `[\s\u0000-\u0020\u007f\u200B-\u200D\uFEFF]` перед перевіркою схем; `vade/tv.js` прибрав `svg+xml` та `.svg` із `SAFE_DATA_IMAGE_RE` і `SAFE_LOCAL_ASSET_RE`.

7. **`AGENT-02` (було `LOW`) -> ВИПРАВЛЕНО**
   - **Код:** `agent/install.ps1:7, 301-311`, `agent/probe.vbs:6`, `agent/vade-agent.ps1:718`, `.gitignore:7`, `agent/README.md:79, 90`.
   - **Перевірка:** Мовчазний fallback `\VADE\Update` на `SYSTEM` вимкнено (потрібен явний `-AllowSystemUpdate`), `probe.vbs` і `Clear-UserCredentials` переведено на `-ExecutionPolicy RemoteSigned`, `agent/secrets/` додано до `.gitignore`, обмеження `Warmup` при `-UpdateUser` задокументовано в `agent/README.md`.

8. **`BOOKING-03` (було `LOW`) -> ВИПРАВЛЕНО**
   - **Код:** `functions/_lib/booking.js:121-175`.
   - **Перевірка:** `calculateBookingPrice()` рахує вартість по 30-хвилинних інтервалах уздовж усього `[startTs, endTs)` із коректним статусом `tariffPeriod: "mixed"` при перетині межі Чт 24:00 або Пн 06:00.

---

## 4. Залишковий пункт `INFO` (ручні дії перед продакшеном)

### [WEB-01] `INFO` — Ручні операційні дії власника перед запуском у production

- **Файли:** `vade/index.html:47-49`, `vade/tv.html:14-16`, `vade/privacy.html:23-25`, `vade/_headers:30`, `vade/privacy.js`, `docs/ROPA_TEMPLATE.md`, `SECURITY.md`, `.github/CODEOWNERS`, `docs/HUMAN_ACTIONS.md`.
- **Деталі:**
  - `vade/app.js:1786-1787` вже очищено (`area.style.cssText` замінено на окремі властивості CSSOM `position` і `opacity`).
  - До виходу в production власнику потрібно виконати чеклист із `docs/HUMAN_ACTIONS.md`:
    1. Локалізувати шрифти командою `node scripts/fetch-fonts.mjs`, замінити Google Fonts `<link>` на `fonts.css` і прибрати `fonts.googleapis.com`/`fonts.gstatic.com` з `vade/_headers` (щоб не передавати IP/User-Agent до Google до згоди користувача).
    2. Заповнити юридичні реквізити адміністратора даних у `vade/privacy.js` та `docs/ROPA_TEMPLATE.md`, `[EMAIL_БЕЗПЕКИ]` у `SECURITY.md` та handle у `.github/CODEOWNERS`.
    3. Згенерувати та додати бойові Cloudflare Secrets (`AGENT_MASTER`, `ADMIN_TOKEN`, `VADE_TOKEN`, `BOOKING_ADMIN_TOKEN`, `TURNSTILE_*`), налаштувати WAF/Rate Limiting/Access, розгорнути DPAPI-токени на ПК, зафіксувати SHA-256 SteamCMD і після міграції перемкнути `LEGACY_TOKENS=false`.
    4. Коли в майбутньому буде додано ендпоінт завантаження `.xlsx`, обов'язково підключити до нього `await validateXlsxBuffer(...)`.

---

## 5. Фінальний висновок готовності до production

- **Технічна оцінка кодової бази (`1c0a5dd`):** **`PASS`** (`CRITICAL: 0`, `HIGH: 0`, `MEDIUM: 0`, `LOW: 0`, `INFO: 1`).
- Усі виявлені раніше вразливості та збій CI повністю усунено й підтверджено повторним аудитом коду, 37/37 автотестами та незалежними діагностичними перевірками.
- Репозиторій **готовий до деплою на Cloudflare Pages та розгортання агента на клубних ПК** після виконання організаційного чеклиста власника з `docs/HUMAN_ACTIONS.md`.
