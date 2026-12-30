# Daymark for macOS

This is a small Tauri wrapper around the production web build. It keeps the
planner UI and local storage behavior identical to the PWA while providing a
regular `.app`/`.dmg` for macOS and Mac mini.

## Build locally

1. Install Rust and the Tauri prerequisites for macOS.
2. From the repository root run `npm run build`.
3. Run `cargo tauri build --config desktop/src-tauri/tauri.conf.json`.

The generated application stays local under `desktop/src-tauri/target/`.
No credentials, calendar data or planner data are bundled. The wrapper only
loads the checked-in `dist/` output.

The native wrapper is intentionally separate from the web deployment. Test the
web/PWA first, then build this wrapper on the target Mac hardware.
