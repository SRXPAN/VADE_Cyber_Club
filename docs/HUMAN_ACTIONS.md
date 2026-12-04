# Ручні дії власника до та під час викатки в production (`HUMAN_ACTIONS`)

Цей документ чітко розмежовує **автоматизовані перевірки** (які вже виконуються в коді та CI) та **ручні дії власника**, які неможливо виконати автоматично з репозиторію.

---

## Автоматизовані перевірки vs Ручні дії

| Що робиться автоматично (CI / код) | Що робить власник вручну |
|---|---|
| Пошук секретів у робочому дереві й повній історії git (`node scripts/secret-scan.mjs`) | Генерація реальних криптографічних токенів, запис у Cloudflare Secrets та ротація на ПК |
| Перевірка HTTP-заголовків і CSP у `vade/_headers` (`node scripts/check-headers.mjs`) | Налаштування Cloudflare WAF, Rate Limiting, Cloudflare Access та Turnstile у панелі Cloudflare |
| Статичний XSS-лінт `vade/` і `functions/` (`node scripts/check-xss-lint.mjs`) | Запуск `node scripts/fetch-fonts.mjs` поза sandbox, заміна `<link>` та прибирання Google Fonts із `_headers` |
| Модульні та безпекові тести API, агента й фронтенду (`node --test tests/*.test.mjs`) | Розгортання агента на клубних ПК (`install.ps1` / `rotate-token.bat`), пін хешів SteamCMD, створення `-UpdateUser` |
| Перевірка синтаксису JS/MJS і PowerShell (`.github/workflows/security.yml`, `tests/agent.test.mjs`) | Заповнення юридичних реквізитів (`vade/privacy.html`, `SECURITY.md`, `.github/CODEOWNERS`) і вибір бекенду бронювання |

---

## Чеклист ручних дій власника (у порядку виконання)

### 1. Генерація, налаштування та ротація токенів (ПЕРШИЙ КРОК!)

Модуль автентифікації [`functions/_lib/auth.js`](../functions/_lib/auth.js) розділяє ролі та підтримує per-PC HMAC-токени:

- **`AGENT_MASTER`** — майстер-секрет для обчислення унікального токена кожного ПК (`HMAC-SHA256("vade-pc-v1:" + pcId, AGENT_MASTER)`), використовується агентом у `POST /api/report`. Додається **лише як Secret** у Cloudflare або через `wrangler pages secret put`.
- **`ADMIN_TOKEN`** — адміністративний токен (`DELETE /api/report`, `POST /api/club-status`, `POST /api/tv-config`, розкриття `seen`/`detail` у `GET /api/status`). Додається **лише як Secret**.
- **`VADE_TOKEN`** — окремий токен для Vade Launcher (приймається адмін-ендпоінтами та авторизованим `GET /api/status`). Додається **лише як Secret**.
- **`AGENT_TOKEN`** — застарілий (legacy) спільний токен, який потрібно **повністю видалити** після оновлення всіх ПК.
- **`LEGACY_TOKENS`** — перехідний прапорець (`"true"` на час міграції, `"false"` після оновлення всіх ПК). Оскільки це не секрет, він керується **виключно в [`wrangler.toml`](../wrangler.toml)** (`[vars]`), а не в панелі Cloudflare!

> [!WARNING]
> **Перед злиттям цього PR (перевірка конфлікту імен):**
> Якщо ви вже створювали змінну або секрет **`LEGACY_TOKENS`** у панелі Cloudflare (**Settings → Variables and Secrets**), обов'язково **видаліть її з панелі Cloudflare ПЕРЕД злиттям PR**, інакше виникне конфлікт із `[vars]` у `wrangler.toml`. Усі секрети (`AGENT_MASTER`, `ADMIN_TOKEN`, `VADE_TOKEN`, `BOOKING_ADMIN_TOKEN`, `TURNSTILE_SECRET_KEY`) і надалі задаються **лише** через панель Cloudflare або `npx wrangler pages secret put`, і ніколи — у `wrangler.toml`.

**Кроки:**

1. Згенеруйте три різні випадкові секрети довжиною не менше 32 байтів (64 hex-символи) — окремо для `AGENT_MASTER`, `ADMIN_TOKEN` і `VADE_TOKEN`:
   ```powershell
   # PowerShell (запустіть 3 рази — по одному секрету на змінну)
   $bytes = New-Object byte[] 32
   [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   ([System.BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
   ```
   Або через Node.js:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. У Cloudflare Dashboard → **Workers & Pages → vade-cyber-club → Settings → Variables and Secrets** (або через `wrangler`) додайте **Production** (і за потреби Preview) **лише секрети**:
   ```bash
   npx wrangler pages secret put AGENT_MASTER
   npx wrangler pages secret put ADMIN_TOKEN
   npx wrangler pages secret put VADE_TOKEN
   ```
   *(Змінну `LEGACY_TOKENS = "true"` уже прописано у `wrangler.toml` у секції `[vars]`, тому додавати її в панелі не потрібно.)*
3. На час поетапного оновлення клубних ПК у `wrangler.toml` залишається `LEGACY_TOKENS = "true"` (і старий секрет `AGENT_TOKEN` у Cloudflare, якщо частина ПК ще працює на старій версії агента).
4. **Після завершення оновлення (крок 2) на всіх ПК клубу — як вимкнути legacy:**
   - Перевірте, що всі ПК звітують через per-PC HMAC без помилок `401`.
   - Вимкніть старі токени через PR у [`wrangler.toml`](../wrangler.toml) (змінюється в `wrangler.toml` через PR `"true"` → `"false"`, після чого деплой Cloudflare Pages відбувається автоматично):
     1. Відкрийте файл `wrangler.toml` у репозиторії на GitHub.
     2. Натисніть значок олівця (**Edit this file**).
     3. У секції `[vars]` замініть `LEGACY_TOKENS = "true"` на `LEGACY_TOKENS = "false"`.
     4. Створіть гілку та **Pull Request** → злийте PR у `main` → дочекайтеся завершення автоматичного деплою Cloudflare Pages.
   - Переконайтеся, що старі запити з `AGENT_TOKEN` почали отримувати `401`, і після цього видаліть старий секрет `AGENT_TOKEN` (`npx wrangler pages secret delete AGENT_TOKEN` або через панель Cloudflare).
5. Оновіть токен у налаштуваннях Vade Launcher на головному ПК (використовуйте `VADE_TOKEN` або `ADMIN_TOKEN`, ніколи не використовуйте `AGENT_MASTER`).

---

### 2. Розгортання оновленого агента на ПК клубу (`install.ps1` + `rotate-token.bat`)

На кожному ігровому ПК клубу (починаючи з одного тестового ПК):

1. Скопіюйте оновлену папку `agent/` на ПК (переконайтесь, що в `agent/agent.config.psd1` залишено `Token = 'CHANGE_ME'`).
2. Запустіть від імені **Адміністратора**:
   ```powershell
   powershell -NoProfile -ExecutionPolicy RemoteSigned -File .\install.ps1 -MasterSecret "<ВАШ_AGENT_MASTER>"
   ```
   Інсталятор автоматично обчислить per-PC токен для поточного `PcId`, зашифрує його через **DPAPI `LocalMachine`** у `C:\VadeAgent\secrets\agent-token.dpapi` (із правами лише для `SYSTEM` і `Administrators`), а поле `Token` у копії `agent.config.psd1` скине на `'CHANGE_ME'`.
3. Якщо агент на ПК вже встановлено і потрібно лише оновити або змінити токен:
   - Запустіть `C:\VadeAgent\rotate-token.bat` від імені адміністратора й оберіть режим `[M]` (ввести `AGENT_MASTER`), або виконайте:
     ```powershell
     powershell -NoProfile -ExecutionPolicy RemoteSigned -File C:\VadeAgent\rotate-token.ps1 -MasterSecret "<ВАШ_AGENT_MASTER>" -RestartAgent
     ```
4. Перевірте роботу командою `C:\VadeAgent\status.bat` та переконайтеся, що ПК з'явився у `GET /api/status` (із деталями при передачі `ADMIN_TOKEN`).

---

### 3. Фіксація (pinning) SHA-256 хешів SteamCMD (`SteamCmdZipSha256` / `SteamCmdExeSha256`)

1. На першому налаштованому ПК під час роботи `install.ps1` скрипт завантажує `https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip`, перевіряє цифровий підпис **Valve Corp.** (`Get-AuthenticodeSignature`) та друкує/логує фактичні SHA-256 хеші:
   - `SteamCMD zip SHA-256 (аудит): <hash>`
   - `SteamCMD exe підпис: Valid (Valve Corp.) | SHA-256: <hash>`
   Також хеш `steamcmd.exe` можна зняти вручну:
   ```powershell
   Get-FileHash C:\steamcmd\steamcmd.exe -Algorithm SHA256
   ```
2. Скопіюйте отримані lowercase SHA-256 хеші у блок `Steam` файлу `agent/agent.config.psd1`:
   ```powershell
   SteamCmdZipSha256 = '<64_hex_символи>'
   SteamCmdExeSha256 = '<64_hex_символи>'
   ```
3. Зафіксуйте зміни в репозиторії та оновіть `agent.config.psd1` на всіх клубних ПК.

---

### 4. Створення непривілейованого Windows-акаунта `-UpdateUser`

Завдання `\VADE\Update` не повинно працювати від `SYSTEM` або з правами адміністратора:

1. На клубних ПК створіть окремий стандартний обліковий запис Windows без прав адміністратора (наприклад, `VadeUpdater`) зі стійким паролем:
   ```powershell
   net user VadeUpdater "<НАДІЙНИЙ_ПАРОЛЬ>" /add
   ```
2. Запустіть встановлення агента з параметром `-UpdateUser`:
   ```powershell
   powershell -NoProfile -ExecutionPolicy RemoteSigned -File .\install.ps1 -MasterSecret "<ВАШ_AGENT_MASTER>" -UpdateUser VadeUpdater
   ```
   Скрипт зареєструє `\VADE\Update` із `RunLevel=Limited` і надасть користувачу `VadeUpdater` права `Modify` лише на `C:\VadeAgent\logs`, `C:\VadeAgent\state` та `C:\steamcmd` (без доступу до `secrets\`).
3. *(Рекомендовано для підвищення рівня безпеки)* Після налаштування внутрішнього code-signing сертифіката підпишіть `.ps1` скрипти та передавайте `-ExecutionPolicy AllSigned`.

---

### 5. Налаштування Cloudflare WAF, Rate Limiting та Cloudflare Access

Функції в `functions/_lib/auth.js` вже реалізують rate limiting на рівні worker isolate, однак периметровий захист у Cloudflare має бути налаштований на edge:

1. **WAF Managed Rules:** у Cloudflare Dashboard → **Security → WAF** увімкніть керовані правила (Managed Ruleset / Bot Fight Mode, без блокування легітимних запитів `PowerShell`/`Invoke-RestMethod` від клубних ПК).
2. **Edge Rate Limiting (`Security → WAF → Rate limiting rules`):**
   - Для `POST /api/report`: обмеження частоти за IP (наприклад, з урахуванням 22–30 ПК за одним NAT-IP клубу: ~120–180 запитів/хв для клубного IP, жорсткіше для сторонніх IP або при статусах `401`/`403`/`429`).
   - Для `POST /api/club-status`, `POST /api/tv-config`, `DELETE /api/report`: суворий ліміт (наприклад, 10–20 запитів/хв) та блокування при серії `401`/`403`.
   - Для майбутнього `POST /api/book`: ліміт заявок з одного IP (наприклад, 5 запитів/10 хв).
3. **Cloudflare Access / IP Allowlist на адмін-ендпоінти:**
   - У Cloudflare Zero Trust (**Access → Applications**) або через **WAF Custom Rules** обмежте доступ до адміністративних маршрутів (`/api/club-status`, `POST /api/tv-config`, `DELETE /api/report`, майбутніх `/admin` та `/api/bookings*`) до статичного IP клубу та/або автентифікованих адміністраторів через Cloudflare Access.

---

### 6. Підключення Cloudflare Turnstile (перед запуском бронювання)

1. У Cloudflare Dashboard → **Turnstile → Add Widget** створіть віджет для домену сайту (режим *Managed*).
2. Скопіюйте **Site Key** і **Secret Key**.
3. Додайте **секретні** змінні у Cloudflare Pages (**Settings → Variables and Secrets** або `npx wrangler pages secret put`):
   - `TURNSTILE_SECRET_KEY` (тип **Secret**)
   - `BOOKING_ADMIN_TOKEN` (тип **Secret**, окремий токен для адмінки бронювань)
   Несекретні прапорці/ключі (`TURNSTILE_SITE_KEY`, `BOOKING_ENABLED = "false"` / `"true"`) керуються у [`wrangler.toml`](../wrangler.toml) в блоці `[vars]` через PR (із автоматичним деплоєм Cloudflare Pages).
4. Для локальної розробки скопіюйте `.dev.vars.example` у `.dev.vars` і вставте тестові значення Turnstile (ніколи не комітьте `.dev.vars`).

---

### 7. Self-hosting шрифтів (`scripts/fetch-fonts.mjs`) та очищення `vade/_headers`

Щоб уникнути витоку IP/User-Agent відвідувачів до серверів Google Fonts:

1. На локальній машині (поза ізольованим sandbox, із доступом до Інтернету) запустіть:
   ```bash
   node scripts/fetch-fonts.mjs
   ```
   Скрипт завантажить `.woff2` файли у `vade/assets/fonts/` і створить локальний файл `vade/fonts.css`.
2. Замініть три рядки Google Fonts (`fonts.googleapis.com` та `fonts.gstatic.com`) у `vade/index.html`, `vade/tv.html` (а також `vade/privacy.html`, якщо використовує шрифти) на:
   ```html
   <link rel="stylesheet" href="fonts.css">
   ```
3. Після заміни приберіть `https://fonts.googleapis.com` та `https://fonts.gstatic.com` із директив `style-src`, `font-src` і `connect-src` у файлі [`vade/_headers`](../vade/_headers).
4. Перевірте конфігурацію заголовків:
   ```bash
   node scripts/check-headers.mjs
   ```

---

### 8. Заповнення юридичних реквізитів у `vade/privacy.html` та контактів безпеки

1. Відкрийте `vade/privacy.html` (сторінка GDPR/RODO) і заповніть реальні юридичні реквізити адміністратора персональних даних:
   - повна назва компанії / JDG (ім'я та прізвище власника або назва spółki);
   - NIP, REGON (за наявності);
   - юридична адреса в Кракові;
   - офіційний email для звернень суб'єктів даних (RODO/GDPR) та строки зберігання даних бронювання.
2. Замініть плейсхолдер `[EMAIL_БЕЗПЕКИ]` у [`SECURITY.md`](../SECURITY.md) на реальну пошту безпеки.
3. Замініть `@vade-security-owner` у [`.github/CODEOWNERS`](../.github/CODEOWNERS) на реальний GitHub handle власника та увімкніть Branch Protection (require code owner reviews) на гілці `main`.

---

### 9. Вибір бекенду експорту для бронювань (Google Sheets vs `.xlsx`)

Перед активацією онлайн-бронювання (`BOOKING_ENABLED=true`) прийміть архітектурне рішення щодо зберігання та експорту заявок:

- **Варіант A — Локальний експорт `.xlsx` / CSV з адмін-панелі (рекомендовано з погляду мінімізації даних / GDPR):**
  - Дані зберігаються виключно у Cloudflare D1; немає передачі ПДн клієнтів третій стороні (Google).
  - Вивантаження доступне лише після перевірки `BOOKING_ADMIN_TOKEN` / Cloudflare Access.
  - Обов'язково застосовується нейтралізація formula injection (префікс `'` перед значеннями, що починаються з `=`, `+`, `-`, `@`, `\t`, `\r`).
- **Варіант B — Синхронізація в Google Sheets:**
  - Зручно для адміністраторів на ресепшені у реальному часі.
  - Потребує окремого Service Account / Apps Script з обмеженими правами лише на одну таблицю, зберігання ключа у Cloudflare Secrets, оновлення RoPA/GDPR (Google як процесор даних) та того самого захисту від formula injection перед записом рядків.
