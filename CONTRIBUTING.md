# Contributing to DabFixer

Thank you for your interest in contributing to **DabFixer** (`Gadget-DabFixer`).

## Development Setup

```bash
git clone https://github.com/GergesShamon/Gadget-DabFixer.git
cd Gadget-DabFixer
npm ci
```

## Common Commands

```bash
npm run lint      # Check code style (Wikimedia ESLint config)
npm run lint:fix  # Auto-fix lint issues where possible
npm test          # Run the unit test suite
npm run build     # Build dist/Gadget-DabFixer.js (all languages)
npm run build:prod # Build minified production bundle
```

For single-language builds:

```bash
npm run build -- --env lang=ar       # Outputs dist/Gadget-DabFixer.ar.js
BUILD_LANG=en npm run build          # Outputs dist/Gadget-DabFixer.en.js
```

Note: `dist/` is gitignored and generated during the build. Do not commit generated bundles.

## Adding a Translation

Translation files live in `i18n/` and are discovered automatically by the build — no source code changes are needed.

1. Copy `i18n/en.json` to `i18n/<code>.json` (using the MediaWiki language code, e.g. `fr.json`, `de.json`).
2. Update `@metadata.authors` with your name or username.
3. Translate all message keys. Use `i18n/qqq.json` for message documentation and placeholder descriptions.
   - Leave `dabfixer-tpl-intended`, `dabfixer-tpl-marker`, and `dabfixer-tpl-entry` set to `"-"` unless your wiki uses equivalent templates/markers.
4. Run `npm test` and `npm run build` to verify your new language file is picked up cleanly.
5. You can also test a single-language bundle with `npm run build -- --env lang=<code>`.

## License

By contributing, you agree that your contributions will be licensed under the [GNU General Public License v3.0](LICENSE) (`GPL-3.0-only`).
