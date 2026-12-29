# Daymark deployment

This repository can deploy the static Daymark build to GitHub Pages.

The deployment workflow runs on pushes to `main` and publishes `dist/`. The custom domain in `public/CNAME` is `planner.draedwhub.com`.

## One-time owner setup

1. In GitHub, open **Settings → Pages** for `draedwP/planner`.
2. Set **Source** to **GitHub Actions**.
3. At the DNS provider for `draedwhub.com`, add a CNAME record:
   - Name: `planner`
   - Target: `draedwP.github.io`
4. Wait for DNS and HTTPS certificate issuance, then open `https://planner.draedwhub.com`.

The app is static and keeps planner data in the browser. Private sync remains a separate owner-only server; do not put its key in GitHub Actions or Vite environment variables.
