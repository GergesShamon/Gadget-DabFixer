# DabFixer (Gadget-DabFixer)

**DabFixer** is a MediaWiki gadget that helps Wikipedia editors detect and repair disambiguation links ("dab links") directly from the article view — no need to navigate to disambiguation pages or edit full wikitext manually.

It highlights ambiguous links, scores candidate targets with an intelligent recommendation engine, and lets editors replace links with one click.

## Key Features

- **Visual highlighting** — Disambiguation links are highlighted on the page
- **OOUI dialog** — Clean candidate selection built with Wikimedia's OOUI
- **Recommendation engine** — TF-IDF scoring, Arabic/English stemming, graph-neighbor signals, reciprocal backlinks, bounded popularity tie-breaker
- **Section-targeted editing** — Saves only the containing wikitext section to reduce conflicts
- **Optimistic UI with rollback** — Instant updates, automatic rollback on failure
- **Disambiguation-needed templates** — Support for `{{المقصود}}` and similar templates
- **Pre-fetch on hover** — Candidates load before you click
- **i18n** — English and Arabic, easily extensible

## Installation

### Site-Wide Gadget (Administrator)

1. Since `dist/` is not tracked in Git, build the bundle first:
   ```bash
   npm ci && npm run build
   ```
2. Copy `dist/Gadget-DabFixer.js` to `MediaWiki:Gadget-DabFixer.js`
3. Add to `MediaWiki:Gadgets-definition`:
   ```
   * DabFixer[ResourceLoader|dependencies=oojs-ui-core,oojs-ui-widgets,oojs-ui-windows,mediawiki.api,mediawiki.notification,mediawiki.util,mediawiki.Title,mediawiki.storage]|Gadget-DabFixer.js
   ```
4. Add description to `MediaWiki:Gadget-DabFixer`:
   ```
   DabFixer: Quickly fix disambiguation links directly within article view.
   ```

## Usage

Click any highlighted disambiguation link to open the OOUI dialog, select the correct target, and click **Replace and save**. Use **Ctrl/Cmd/Shift/Alt + click** to bypass DabFixer and open the link normally.

## Project Structure

```
src/         Source modules (api, config, dialog, dom, i18n, index, init, logger, suggest, titles, wikitext)
i18n/        Translation files (ar.json, en.json, qqq.json)
dist/        Compiled gadget bundle
test/        Unit tests
webpack.config.js  Webpack bundling config
eslint.config.js   ESLint config (Wikimedia style)
```

## Development

```bash
git clone https://github.com/GergesShamon/Gadget-DabFixer.git
cd Gadget-DabFixer
npm install
npm run build   # Build dist bundle (all languages)
npm test        # Run test suite
npm run lint    # Lint code (Wikimedia style)
```

### Single-Language Build

To build a bundle containing only one specific language (for a single-language wiki), pass `--env lang=<code>` or set `BUILD_LANG`:

```bash
npm run build -- --env lang=ar       # Outputs dist/Gadget-DabFixer.ar.js
npm run build:prod -- --env lang=en  # Minified build -> dist/Gadget-DabFixer.en.js
BUILD_LANG=ar npm run build          # Alternative using environment variable
```

Any language file in `i18n/<code>.json` (except `qqq.json`) is supported. Passing an unknown language code fails the build with a list of available languages.

## License

Released under the [GNU General Public License v3.0](LICENSE).
