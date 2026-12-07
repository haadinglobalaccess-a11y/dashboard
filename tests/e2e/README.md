# Optional browser tests (Python + Playwright)

These drive a real Chromium browser against a running server with demo data. They are optional — `npm test` covers the API.

```bash
pip install playwright && playwright install chromium
npm run seed -- --reset && npm start          # in one terminal
mkdir -p shots
BASE_URL=http://localhost:3000 python tests/e2e/workflows_e2e.py
BASE_URL=http://localhost:3000 python tests/e2e/pages_smoke.py admin@northwind.test "/dashboard,/tasks,/videos"
```
