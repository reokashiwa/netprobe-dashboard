NETPROBE — Network Observatory
=============================
Files: index.html, style.css, dashboard.js, .nojekyll.
Place these four files in ~/netprobe/dashboard/ (preserve existing data/).
The dashboard reads data/ping.json, data/http.json and data/status.json
created by publish.sh. No external JavaScript or CSS dependencies.

Test locally (with a local HTTP server, not file://):
  cd ~/netprobe/dashboard
  ~/.venvs/netprobe/bin/python -m http.server 8000 --bind 127.0.0.1
  Open http://127.0.0.1:8000/ in your browser.
Use Ctrl-C to stop the server.

Publish the frontend once:
  git add -- index.html style.css dashboard.js .nojekyll
  git commit -m "Add netprobe dashboard"
  git push origin main

GitHub Pages (if supported by your repository and plan): configure the
main branch, root folder, as the publishing source. Publishing may make
the site public even when the repository is private; check visibility
before enabling. No raw logs or actual data are included in this ZIP.

The freshness label checks both ping and HTTPS latest measurement times
against the viewer's current time. More than 120 minutes old is STALE.
The dashboard re-fetches every 5 minutes while open; charts use JST and
the selected period is relative to the latest available observation.
Gaps over 90 minutes are deliberately not joined; failed curl requests
do not contribute to successful HTTPS duration, and failed samples are
shown as crosses at the bottom of that chart. The date-boundary marker
for 2026-12-29 is the announced release DATE, not an exact release time.
The marker and freshness thresholds can be adjusted in dashboard.js.
RTT averages are weighted by parsed replies. The table's mean P95/P99
values are means of session quantiles, not pooled packet quantiles.

Validation: JavaScript syntax and actual log-derived data paths were
tested with Node and a simulated DOM. A live browser was not available
in the test environment; please visually check the local preview.
