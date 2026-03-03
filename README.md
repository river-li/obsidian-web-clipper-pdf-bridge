# Web Clipper PDF Bridge

Companion Obsidian plugin for `obsidian-clipper`.

It registers protocol actions `obsidian://web-clipper-pdf-bridge` (primary) and `obsidian://web-clipper-save-pdf` (backward compatibility), then downloads a PDF URL directly into the current vault.

## Development

```bash
cd obsidian-pdf-bridge-plugin
npm install
npm run dev
```

## Build

```bash
cd obsidian-pdf-bridge-plugin
npm run build
```

Copy `main.js`, `manifest.json`, and `styles.css` into:

```text
<Vault>/.obsidian/plugins/web-clipper-pdf-bridge/
```

Then enable **Web Clipper PDF Bridge** in Obsidian community plugins.

## Protocol payload

The browser extension sends:

- `pdfUrl`: full PDF URL (required)
- `pdfFilename`: target filename (optional, defaults from URL)
- `pdfFolder`: folder path inside vault (optional, defaults to plugin setting)
