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
node "%~dp0test-share-events.mjs" || exit /b 1
node "%~dp0test-day-value.mjs" || exit /b 1
node "%~dp0test-value-line.mjs" || exit /b 1
node "%~dp0test-replay-window.mjs" || exit /b 1
"%PY%" "%~dp0smoke_test.py" %*
exit /b %ERRORLEVEL%
