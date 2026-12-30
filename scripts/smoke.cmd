@echo off
REM Pre-push smoke test. Usage:  scripts\smoke.cmd [extra paths...]
REM Uses the Playwright + Chromium runtime installed by the claude-seo plugin.
setlocal
set "PLAYWRIGHT_BROWSERS_PATH=%LOCALAPPDATA%\claude-seo\ms-playwright"
set "PY=%LOCALAPPDATA%\claude-seo\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
node "%~dp0check-import-paths.mjs" || exit /b 1
node "%~dp0check-no-select.mjs" || exit /b 1
node "%~dp0check-logos.mjs" || exit /b 1
node "%~dp0check-agents-md.mjs" || exit /b 1
node "%~dp0check-design-tokens.mjs" || exit /b 1
"%PY%" "%~dp0build_guide_list.py" --check || exit /b 1
node "%~dp0test-shared-chat.mjs" || exit /b 1
node "%~dp0check-op-access.mjs" || exit /b 1
node "%~dp0test-logout-cleanup.mjs" || exit /b 1
node "%~dp0test-news-tips.mjs" || exit /b 1
node "%~dp0test-news-names.mjs" || exit /b 1
node "%~dp0test-news-about.mjs" || exit /b 1
node "%~dp0test-market-day.mjs" || exit /b 1
node "%~dp0test-chat-view.mjs" || exit /b 1
node "%~dp0test-chat-place.mjs" || exit /b 1
"%PY%" "%~dp0test-news-day.py" || exit /b 1
"%PY%" "%~dp0test-weekly-report.py" || exit /b 1
"%PY%" "%~dp0test-news-tips.py" || exit /b 1
node "%~dp0test-split-day.mjs" || exit /b 1
"%PY%" "%~dp0test-split-day-page.py" || exit /b 1
"%PY%" "%~dp0test-company-changes-page.py" || exit /b 1
node "%~dp0test-dividends.mjs" || exit /b 1
"%PY%" "%~dp0test-dividends-page.py" || exit /b 1
node "%~dp0test-share-events.mjs" || exit /b 1
node "%~dp0test-new-names.mjs" || exit /b 1
node "%~dp0test-past-falls.mjs" || exit /b 1
node "%~dp0test-share-search.mjs" || exit /b 1
node "%~dp0test-company-sizes.mjs" || exit /b 1
node "%~dp0test-day-moves.mjs" || exit /b 1
node "%~dp0test-day-value.mjs" || exit /b 1
node "%~dp0test-day-move.mjs" || exit /b 1
node "%~dp0test-value-line.mjs" || exit /b 1
node "%~dp0test-day-end.mjs" || exit /b 1
"%PY%" "%~dp0test-day-end-page.py" || exit /b 1
REM A page must come back when the browser kept a "not found" from a deploy (28 Dec 2026).
"%PY%" "%~dp0test-kept-404.py" || exit /b 1
node "%~dp0test-replay-window.mjs" || exit /b 1
REM Every page opened twice, both looks (25 Dec 2026: Markets crashed on the second visit only).
"%PY%" "%~dp0test-signup-steps.py" "google page" || exit /b 1
"%PY%" "%~dp0test-stock-taps.py" "%~dp0.." report_weeks deleted_chat_link pages_twice no_internet_page first_questions wrong_password order_troubles wide_sale chart_arrives first_moment signed_in_start picks_pages markets_again leaving leaving_orders slash_tools snow_and_boxes || exit /b 1
"%PY%" "%~dp0smoke_test.py" %*
exit /b %ERRORLEVEL%
