# VADE Cyber Club — сайт, API та веб-кіоск (Cloudflare Pages)

Публічний сайт клубу, серверні функції на Cloudflare Pages Functions (D1 + R2) та веб-екран кіоску `/tv`, синхронізовані з адмін-панеллю `Vade_Launcher`.

## Структура репозиторію

| Каталог / файл | Призначення |
|---|---|
| `vade/` | Статичні файли сайту (`index.html`, `app.js`, `arena.js`, `club-map.js`, `config.js`, `content.default.json`, `privacy.*`), експортований TV-кіоск `tv.{html,js,css}`, PWA (`sw.js`, `manifest.json`) та заголовки безпеки `_headers`. Детальніше — у [`vade/README.md`](vade/README.md). |
| `functions/` | Cloudflare Pages Functions (`/api/status`, `/api/club-status`, `/api/report`, `/api/map-layout`, `/api/site-content`, `/api/site-content/{versions,rollback}`, `/api/tv-config`, `/api/tv-heartbeat`, `/api/media`, `/media/[key]`, `/api/book`, `/api/admin/bookings`) та спільні модулі `_lib/`. |
| `tests/` | Автотести API, безпеки, бронювання, карти, контенту, медіатеки та heartbeat (`node --test tests\*.test.mjs`). |
| `scripts/` | Перевірки `_headers` (`check-headers.mjs`), XSS-лінтер (`check-xss-lint.mjs`), шрифти та secret-scan. |
| `wrangler.toml` | Конфігурація Cloudflare Pages (`pages_build_output_dir = "vade"`), прив'язки D1 `DB` (`vade-pcs`) і R2 `MEDIA` (`vade-media`). |

## Локальна розробка та перевірка

1. Локальний сервер Cloudflare Pages із локальними D1 та R2:
   ```powershell
   npx wrangler pages dev --port 8788
   ```
2. Запуск тестів та перевірок безпеки (рекомендовано перед кожним деплоєм):
   ```powershell
   node --test tests\*.test.mjs
   node scripts\check-headers.mjs
   node scripts\check-xss-lint.mjs
   ```

## Прив'язки та секрети Cloudflare Pages

- **D1 (`DB`)** — `vade-pcs`
- **R2 (`MEDIA`)** — `vade-media` (зображення WebP/JPEG/PNG ≤ 2 МБ, відео MP4/WebM ≤ 30 МБ)
- **Секрети**: `VADE_TOKEN`, `ADMIN_TOKEN`, `AGENT_MASTER` (або legacy `AGENT_TOKEN` при `LEGACY_TOKENS = "true"`), `BOOKING_ADMIN_TOKEN`, `TURNSTILE_SECRET_KEY`, `IP_HASH_SALT`.

Детальний чекліст розгортання та порядок оновлення (**Сайт → Лаунчер → Агенти**) описано в `Vade_Launcher/docs/DEPLOY_CHECKLIST.md`.
