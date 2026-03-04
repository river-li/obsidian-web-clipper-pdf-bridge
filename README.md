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

Copy plugin files into:

```text
<Vault>/.obsidian/plugins/web-clipper-pdf-bridge/
```

Then enable **Web Clipper PDF Bridge** in Obsidian community plugins.

## Protocol payload

The browser extension can send:

- `pdfUrl`: full PDF URL (required)
- `pdfFilename`: target filename (optional, defaults from URL)
- `pdfFolder`: folder path inside vault (optional)
- `vault`: optional vault name for mismatch warning only

Compatibility aliases are supported (`url`, `filename`, `path`, `pdf_url`, `pdf_filename`, `pdf_folder`).

## Workflow After Save

After saving PDF, plugin can optionally run a workflow and create a templated note.

### Mode A: Webhook

Set `Workflow mode = Webhook`, then configure `Webhook URL` and optional bearer token.

Expected webhook JSON response fields (all optional):

- `summary`
- `noteTitle`
- `noteContent`

### Mode B: OpenAI API

Set `Workflow mode = OpenAI API`, then configure:

- `OpenAI API URL`
- `OpenAI model`
- `OpenAI API key`
- `OpenAI prompt template`

### Mode C: Command line

Set `Workflow mode = Command line`, then configure:

- `Command template` (for example: `claude -p "Summarize: {{pdf_url}}"`)
- `Command working directory` (optional, defaults to vault root)
- `Use login shell` (recommended; loads shell profile and PATH)
- `Shell executable` (for example: `/bin/zsh`)
- `Command environment variables` (`KEY=VALUE` per line)
- `Command timeout (ms)`

Environment values support `$VAR` / `${VAR}` expansion (for example: `PATH=/opt/homebrew/bin:$PATH`).

Command `stdout` is treated as summary text by default. If `stdout` is JSON with fields like `summary`, `noteTitle`, or `noteContent`, those fields are used directly.

## Template Variables

Available in note title/template and prompt template:

- `{{pdf_url}}`
- `{{pdf_file_name}}`
- `{{pdf_base_name}}`
- `{{pdf_file_path}}`
- `{{pdf_folder}}`
- `{{vault_path}}`
- `{{timestamp}}`
- `{{summary}}`
- `{{workflow_raw}}`
- `{{note_title}}`
