# Архітектура системи онлайн-бронювання ПК (Phase 3 — Zero-Trust)

Цей документ описує безпечну backend-архітектуру майбутньої системи онлайн-бронювання ігрових місць у **VADE Cyber Club** (Kraków, ul. Starowiślna 95) на базі **Cloudflare Pages Functions + Cloudflare D1 (SQLite)** із контрольованим обміном даними з Google Sheets / `.xlsx`.

---

## 1. Принципи Zero-Trust

1. **Клієнт — недовірене джерело.** Будь-які ціни (`price`, `totalPricePln`), статуси, часові мітки або ролі, що надходять із браузера чи зовнішніх форм, ігноруються. Вартість розраховується виключно на сервері за таблицею тарифів у `functions/_lib/booking.js`.
2. **Feature-прапор за замовчуванням вимкнений.** `POST /api/book` перевіряє `env.BOOKING_ENABLED === "true"`. До офіційного запуску ендпоінт повертає `503 Service Unavailable` (`booking_disabled`) без доступу до БД. Несекретні прапорці на кшталт `BOOKING_ENABLED` і `LEGACY_TOKENS` задаються через секцію `[vars]` у `wrangler.toml` через PR (з автоматичним деплоєм Pages), тоді як секрети зберігаються виключно в Cloudflare Secrets.
3. **Fail-Closed перевірка ботів.** Коли `BOOKING_ENABLED === "true"`, запит без валідного токена Cloudflare Turnstile або за відсутності `TURNSTILE_SECRET_KEY` у середовищі відхиляється (`400`/`403`).
4. **Атомарний захист від подвійного бронювання.** Перетин інтервалів `[start_ts, end_ts)` перевіряється безпосередньо всередині атомарного SQLite-запиту запису у D1 (`INSERT ... SELECT ... WHERE NOT EXISTS (...)`), що усуває TOCTOU race condition.
5. **Ізоляція адмін-контуру.** Ендпоінт `/api/admin/bookings` (`GET`, `DELETE`) приймає виключно адміністративні токени (`ADMIN_TOKEN`, `VADE_TOKEN` або виділений `BOOKING_ADMIN_TOKEN`), порівнювані у constant-time (`SHA-256` + `timingSafeEqual`), та обмежується rate-limit'ом. `AGENT_TOKEN` і per-PC HMAC токени відхиляються (`403` / `401`).
6. **Нерозкриття інфраструктури.** Помилки D1 перехоплюються і повертають нейтральну відповідь `503 service_unavailable` з `requestId` і `Cache-Control: no-store`.

---

## 2. Топологія клубу та серверна таблиця тарифів

Відповідно до `vade/config.js` та карти залу `vade/club-map.js` (29 ПК, часовий пояс `Europe/Warsaw`):

| Зона | Номери ПК | Пн 06:00 → Чт 24:00 | Пт 00:00 → Пн 06:00 |
| --- | --- | --- | --- |
| `standard` (`Standard` / `Regular`) | 1–17, 20–29 (27 ПК) | 7 PLN / год | 10 PLN / год |
| `streamer` (`Streamer` / `Stream`) | 18–19 (2 ПК) | 10 PLN / год | 13 PLN / год |

- Допустимі тривалості: **60–720 хв** із кроком **30 хв** (ціле число).
- Горизонт бронювання: від поточного моменту (допуск `-5 хв` на розбіжність годинників) до **+30 діб**.
- Ціна рахується по 30-хвилинних інтервалах уздовж усього `[start_ts, end_ts)` виключно у `calculateBookingPrice()` на сервері, тому перетин межі будній/вихідний тарифікується пропорційно без заниження вартості.
- Канонізація `pcId` та прив'язка зони (`resolveCanonicalPc`): довільні варіанти запису (`pc-18`, `PC-18`, `pc18`, `18`, `vade:18`) зводяться до єдиного ключа `pc-<номер>` (`pc-1`..`pc-29`), зона визначається виключно серверним довідником (ПК 18–19 -> `streamer`, решта -> `standard`), а невідповідність клієнтського `zone` відхиляється з `400 zone_mismatch`.

---

## 3. Схема БД Cloudflare D1

### Таблиця `bookings`

```sql
CREATE TABLE IF NOT EXISTS bookings (
  id              TEXT PRIMARY KEY,
  pc_id           TEXT NOT NULL,
  zone            TEXT NOT NULL,
  start_ts        INTEGER NOT NULL,
  end_ts          INTEGER NOT NULL,
  duration_min    INTEGER NOT NULL,
  price_pln       REAL NOT NULL,
  status          TEXT NOT NULL DEFAULT 'confirmed', -- confirmed | pending | cancelled
  customer_name   TEXT NOT NULL,
  contact         TEXT NOT NULL,
  gdpr_consent    INTEGER NOT NULL DEFAULT 1,
  gdpr_consent_ts INTEGER NOT NULL,
  client_ip_hash  TEXT NOT NULL DEFAULT '',
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookings_pc_time
  ON bookings (pc_id, status, start_ts, end_ts);

CREATE INDEX IF NOT EXISTS idx_bookings_created
  ON bookings (created_at DESC);
```

### Таблиця `booking_audit`

```sql
CREATE TABLE IF NOT EXISTS booking_audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id  TEXT NOT NULL,
  action      TEXT NOT NULL, -- created | cancelled | export_csv | retention_purged
  actor       TEXT NOT NULL, -- public | admin | system
  meta_json   TEXT NOT NULL DEFAULT '{}',
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_booking_audit_booking
  ON booking_audit (booking_id, created_at DESC);
```

### Захист від Double-Booking

Перевірка перетину напіввідкритих інтервалів `[start_ts, end_ts)` для активних статусів (`confirmed`, `pending`):

Два інтервали `[A, B)` і `[C, D)` перетинаються тоді і тільки тоді, коли:

```text
A < D  AND  B > C
```

Суміжні слоти (наприклад `[12:00, 14:00)` і `[14:00, 16:00)`) мають `14:00 > 14:00 == false`, тому бронювання «встик» дозволяється, а будь-яке накладання блокується.

У `POST /api/book` вставка виконується однією атомарною інструкцією SQLite:

```sql
INSERT INTO bookings (...)
SELECT ...
WHERE NOT EXISTS (
  SELECT 1 FROM bookings
  WHERE pc_id = ?pc_id
    AND status IN ('confirmed', 'pending')
    AND start_ts < ?new_end_ts
    AND end_ts > ?new_start_ts
);
```

SQLite у D1 утримує блокування запису на час виконання `INSERT ... SELECT`, тому два паралельні запити на один і той самий слот не можуть обидва пройти `WHERE NOT EXISTS`. Якщо `meta.changes === 0`, сервер повертає `409 Conflict`. Скасовані бронювання (`status = 'cancelled'`) слот не блокують.

---

## 4. Захист від ботів та валідація вхідних даних

1. **Обмеження розміру JSON:** `readJsonWithLimit(request, 16 * 1024)` відхиляє тіла понад 16 КБ (`413`).
2. **Cloudflare Turnstile (fail-closed):**
   - Обов'язковий секрет `env.TURNSTILE_SECRET_KEY`.
   - Запит до `https://challenges.cloudflare.com/turnstile/v0/siteverify` з таймаутом 5 с, передачею `remoteip` з `CF-Connecting-IP`.
   - Відсутній секрет, таймаут, мережева помилка або `success !== true` -> блокування запиту.
3. **Сувора валідація полів:**
   - `pcId`: канонізація на сервері до `pc-1`..`pc-29` (`resolveCanonicalPc`); невідомі ПК відхиляються (`400`)
   - `zone`: прив'язується серверно за номером ПК (`18`–`19` -> `streamer`, решта -> `standard`); передача чужої зони дає `400 zone_mismatch`
   - `startTs`: ціле число Unix seconds у межах `[now - 300, now + 30d]`
   - `durationMinutes`: ціле `60..720`, кратне `30`
   - `customerName`: `2..64` символи без керуючих символів (`[\u0000-\u001f\u007f]`)
   - `contact`: до `100` символів; строго телефон (`+48...`, 7–15 цифр), email або Telegram `@username`
   - `gdprConsent`: суворо булеве `true`

---

## 5. Безпечний обмін із Google Sheets / `.xlsx` та CSV

### Експорт (D1 -> CSV / Google Sheets)

1. **Захист від Formula Injection (CSV / Spreadsheet Injection):**
   Функція `escapeSpreadsheetCell(value)` перевіряє кожну комірку регулярним виразом на початкові небезпечні символи `=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, у тому числі після провідних пробілів або нерозривних пробілів (`\u00A0`, `\u2000-\u200B`). Такі значення отримують безпечний текстовий префікс `'`.
2. **RFC 4180 та безпечні заголовки:**
   `GET /api/admin/bookings?format=csv` повертає `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="vade-bookings.csv"`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` та фіксує подію `export_csv` в `booking_audit`.

### Імпорт розкладу (`.xlsx` / Google Sheets -> система)

1. **Перевірка `.xlsx` та ZIP Central Directory у `await validateXlsxBuffer(bytes)`:**
   - Приймається виключно ZIP local file header `50 4B 03 04` (`.xlsx` OpenXML) із валідним End of Central Directory (`50 4B 05 06`) і таблицею записів (`50 4B 01 02`).
   - Негайно відхиляються старий формат OLE2 (`D0 CF 11 E0`, `.xls` із можливими макросами), виконувані файли (`4D 5A` MZ / ELF) та HTML/скриптові payload'и.
   - У каталозі записів ZIP перевіряються відсутність path traversal (`../`, абсолютні шляхи), обов'язкова наявність `xl/workbook.xml` і `[Content_Types].xml`, блокуються `vbaProject.bin`, Excel 4.0 макроси (`xl/macrosheets/`), `xl/activeX/` та виконувані розширення (`.exe`/`.ps1`/`.vbs`/`.dll`/`.bin`).
   - Вміст `[Content_Types].xml` декомпресується через `DecompressionStream("deflate-raw")` (або декодується зі STORE) із перевіркою на `macroEnabled`/`vbaProject`/`macrosheet`.
   - Обмежується максимальний стиснутий (`10 МБ`) і розпакований (`50 МБ`, макс. коефіцієнт `100x`) розміри для запобігання DoS/ZIP-бомбам.
2. **Принцип найменших привілеїв (Google Service Account & Cloudflare Access):**
   - Для автоматичної синхронізації з Google Sheets створюється окремий **Google Service Account** без доступу до корпоративного Google Drive.
   - Йому надається доступ **Editor** (або **Viewer** для імпорту) **лише до однієї конкретної таблиці** розкладу/бронювань (`drive.file` або прямий share одного Spreadsheet ID).
   - Приватний ключ Service Account зберігається виключно у **Cloudflare Workers Secrets** (`wrangler secret put`) і ніколи не потрапляє у репозиторій чи клієнтський JS.
   - Доступ до адмін-ендпоінтів `/api/admin/*` на рівні периметра додатково закривається політикою **Cloudflare Access** (Zero-Trust IdP / MFA) поверх Bearer-автентифікації.

---

## 6. RODO (GDPR) Retention та аудит

1. **Явна згода:** бронювання не створюється без `gdprConsent === true`; у БД фіксується `gdpr_consent = 1` та час згоди `gdpr_consent_ts`.
2. **Мінімізація даних:** IP-адреса клієнта не зберігається у відкритому вигляді — у `client_ip_hash` записується лише хеш SHA-256.
3. **Строк зберігання (Retention):**
   - Персональні дані (`customer_name`, `contact`, `client_ip_hash`) підлягають анонімізації або видаленню через **90 днів** після `end_ts` (або після скасування) плановим Cloudflare Cron Trigger.
   - Таблиця `booking_audit` **не містить PII** (лише `booking_id`, `action`, `actor`, `meta_json` зі статистичними/технічними параметрами) і може зберігатися до 12 місяців для розслідування інцидентів безпеки.
