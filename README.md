# English Study

Текстовая платформа для изучения английского языка с личным кабинетом, диагностикой, грамматикой, лексикой и чтением.

## Запуск локально

1. Установить Node.js 18 или новее.
2. Скопировать .env.example в .env и заполнить настройки.
3. Выполнить npm install.
4. Выполнить npm start.

## Сервисы

- Render — Node.js web service.
- Supabase — отдельная база для профилей и прогресса English Study.
- Telegram Login — OpenID Connect через @BotFather.

## Подключение базы

Создать новый Supabase project и выполнить SQL из supabase/migrations/20261213000100_english_study.sql.

## Переменные окружения

- APP_BASE_URL — публичный HTTPS URL сайта, зарегистрированный в Telegram.
- SUPABASE_URL — URL отдельного проекта Supabase.
- SUPABASE_SECRET_KEY — серверный секретный ключ Supabase. Не использовать во frontend.
- TELEGRAM_CLIENT_ID / TELEGRAM_CLIENT_SECRET — параметры Login Widget / OIDC, выданные @BotFather.
- SESSION_SECRET — длинная случайная строка для подписи httpOnly cookie.

## Важно

Ветка text-first-foundation содержит новую версию текстового интерфейса. Она не развёрнута автоматически. Данные пользователя не должны храниться в Git или в локальных JSON-файлах Render.
