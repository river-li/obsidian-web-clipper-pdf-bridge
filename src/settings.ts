import { App, PluginSettingTab, Setting } from 'obsidian';
import WebClipperPdfBridgePlugin from './main';

export type WorkflowMode = 'off' | 'webhook' | 'openai' | 'cmd';

export interface PdfBridgePluginSettings {
	defaultPdfFolder: string;
	showNotices: boolean;
	preferPluginDefaultFolder: boolean;
	workflowMode: WorkflowMode;
	createNoteAfterWorkflow: boolean;
	workflowNoteFolder: string;
	workflowNoteTitleTemplate: string;
	workflowNoteTemplate: string;
	webhookUrl: string;
	webhookAuthToken: string;
	openAiApiUrl: string;
	openAiApiKey: string;
	openAiModel: string;
	openAiPromptTemplate: string;
	cmdCommandTemplate: string;
	cmdWorkingDirectory: string;
	cmdEnvironmentTemplate: string;
	cmdTimeoutMs: number;
	cmdUseLoginShell: boolean;
	cmdShellPath: string;
}

export const DEFAULT_SETTINGS: PdfBridgePluginSettings = {
	defaultPdfFolder: 'Clippings/PDF',
	showNotices: true,
	preferPluginDefaultFolder: false,
	workflowMode: 'off',
	createNoteAfterWorkflow: true,
	workflowNoteFolder: 'Clippings/Summaries',
	workflowNoteTitleTemplate: '{{pdf_base_name}} Summary',
	workflowNoteTemplate: [
		'# {{note_title}}',
		'',
		'- Source: {{pdf_url}}',
		'- Saved PDF: [[{{pdf_file_path}}]]',
		'- Saved At: {{timestamp}}',
		'',
		'## Summary',
		'{{summary}}',
		'',
		'## Notes',
		''
	].join('\n'),
	webhookUrl: '',
	webhookAuthToken: '',
	openAiApiUrl: 'https://api.openai.com/v1/chat/completions',
	openAiApiKey: '',
	openAiModel: 'gpt-4o-mini',
	openAiPromptTemplate: [
		'Summarize this paper in concise bullet points:',
		'- URL: {{pdf_url}}',
		'- File name: {{pdf_file_name}}',
		'',
		'Output sections:',
		'1) One-sentence takeaway',
		'2) Main contributions (3-5 bullets)',
		'3) Method overview',
		'4) Limitations',
		'5) Practical relevance'
	].join('\n'),
	cmdCommandTemplate: '',
	cmdWorkingDirectory: '',
	cmdEnvironmentTemplate: '',
	cmdTimeoutMs: 120000,
	cmdUseLoginShell: true,
	cmdShellPath: ''
};

export class PdfBridgeSettingTab extends PluginSettingTab {
	plugin: WebClipperPdfBridgePlugin;

	constructor(app: App, plugin: WebClipperPdfBridgePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Default PDF folder')
			.setDesc('Used when the browser extension does not provide a path in the save request.')
			.addText(text => text
				.setPlaceholder('Clippings/PDF')
				.setValue(this.plugin.settings.defaultPdfFolder)
				.onChange(async (value) => {
					this.plugin.settings.defaultPdfFolder = value.trim() || DEFAULT_SETTINGS.defaultPdfFolder;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Prefer plugin folder over request folder')
			.setDesc('If enabled, always use the plugin default folder even when the extension sends a folder path.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.preferPluginDefaultFolder)
				.onChange(async (value) => {
					this.plugin.settings.preferPluginDefaultFolder = value;
					await this.plugin.saveSettings();
				}));

		new Setting(containerEl)
			.setName('Workflow mode')
			.setDesc('Run extra actions after PDF is saved: call webhook/OpenAI/command line, then optionally create a note from template.')
				.addDropdown(dropdown => dropdown
					.addOption('off', 'Off')
					.addOption('webhook', 'Webhook')
					.addOption('openai', 'OpenAI API')
					.addOption('cmd', 'Command line')
					.setValue(this.plugin.settings.workflowMode)
					.onChange(async (value: WorkflowMode) => {
						this.plugin.settings.workflowMode = value;
					await this.plugin.saveSettings();
					this.display();
				}));

		new Setting(containerEl)
			.setName('Create note after workflow')
			.setDesc('Create a markdown note from template after PDF save and workflow execution.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.createNoteAfterWorkflow)
				.onChange(async (value) => {
					this.plugin.settings.createNoteAfterWorkflow = value;
					await this.plugin.saveSettings();
					this.display();
				}));

		if (this.plugin.settings.createNoteAfterWorkflow) {
			new Setting(containerEl)
				.setName('Workflow note folder')
				.setDesc('Folder for generated summary notes.')
				.addText(text => text
					.setPlaceholder('Clippings/Summaries')
					.setValue(this.plugin.settings.workflowNoteFolder)
					.onChange(async (value) => {
						this.plugin.settings.workflowNoteFolder = value.trim() || DEFAULT_SETTINGS.workflowNoteFolder;
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('Workflow note title template')
				.setDesc('Variables: {{pdf_base_name}}, {{pdf_file_name}}, {{pdf_url}}, {{timestamp}}, {{summary}}')
				.addText(text => text
					.setPlaceholder('{{pdf_base_name}} Summary')
					.setValue(this.plugin.settings.workflowNoteTitleTemplate)
					.onChange(async (value) => {
						this.plugin.settings.workflowNoteTitleTemplate = value.trim() || DEFAULT_SETTINGS.workflowNoteTitleTemplate;
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('Workflow note template')
				.setDesc('Markdown template. Variables include {{note_title}}, {{pdf_file_path}}, {{summary}}, {{workflow_raw}}.')
				.addTextArea(text => text
					.setValue(this.plugin.settings.workflowNoteTemplate)
					.onChange(async (value) => {
						this.plugin.settings.workflowNoteTemplate = value || DEFAULT_SETTINGS.workflowNoteTemplate;
						await this.plugin.saveSettings();
					}));
		}

		if (this.plugin.settings.workflowMode === 'webhook') {
			new Setting(containerEl)
				.setName('Webhook URL')
				.setDesc('POST target to run your automation workflow (n8n/Zapier/custom API).')
				.addText(text => text
					.setPlaceholder('https://example.com/workflow/pdf-saved')
					.setValue(this.plugin.settings.webhookUrl)
					.onChange(async (value) => {
						this.plugin.settings.webhookUrl = value.trim();
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('Webhook bearer token')
				.setDesc('Optional Authorization: Bearer <token> header.')
				.addText(text => text
					.setPlaceholder('Optional')
					.setValue(this.plugin.settings.webhookAuthToken)
					.onChange(async (value) => {
						this.plugin.settings.webhookAuthToken = value.trim();
						await this.plugin.saveSettings();
					}));
		}

		if (this.plugin.settings.workflowMode === 'openai') {
			new Setting(containerEl)
				.setName('OpenAI API URL')
				.setDesc('Compatible Chat Completions endpoint.')
				.addText(text => text
					.setPlaceholder('https://api.openai.com/v1/chat/completions')
					.setValue(this.plugin.settings.openAiApiUrl)
					.onChange(async (value) => {
						this.plugin.settings.openAiApiUrl = value.trim() || DEFAULT_SETTINGS.openAiApiUrl;
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('OpenAI model')
				.setDesc('Model name for summarization request.')
				.addText(text => text
					.setPlaceholder('gpt-4o-mini')
					.setValue(this.plugin.settings.openAiModel)
					.onChange(async (value) => {
						this.plugin.settings.openAiModel = value.trim() || DEFAULT_SETTINGS.openAiModel;
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('OpenAI API key')
				.setDesc('Stored in plugin data. Use a scoped key.')
				.addText(text => {
					text.inputEl.type = 'password';
					text
						.setPlaceholder('sk-...')
						.setValue(this.plugin.settings.openAiApiKey)
						.onChange(async (value) => {
							this.plugin.settings.openAiApiKey = value.trim();
							await this.plugin.saveSettings();
						});
					return text;
				});

			new Setting(containerEl)
				.setName('OpenAI prompt template')
				.setDesc('Variables: {{pdf_url}}, {{pdf_file_name}}, {{pdf_file_path}}, {{timestamp}}')
				.addTextArea(text => text
					.setValue(this.plugin.settings.openAiPromptTemplate)
					.onChange(async (value) => {
						this.plugin.settings.openAiPromptTemplate = value || DEFAULT_SETTINGS.openAiPromptTemplate;
						await this.plugin.saveSettings();
					}));
		}

		if (this.plugin.settings.workflowMode === 'cmd') {
			new Setting(containerEl)
				.setName('Command template')
				.setDesc('Shell command to run after PDF save. Supports variables like {{pdf_url}} and {{pdf_file_path}}.')
				.addTextArea(text => text
					.setPlaceholder('claude -p "Summarize this paper: {{pdf_url}}"')
					.setValue(this.plugin.settings.cmdCommandTemplate)
					.onChange(async (value) => {
						this.plugin.settings.cmdCommandTemplate = value;
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('Command working directory')
				.setDesc('Optional. Empty means vault root directory (if available). Supports template variables.')
				.addText(text => text
					.setPlaceholder('{{vault_path}}')
					.setValue(this.plugin.settings.cmdWorkingDirectory)
					.onChange(async (value) => {
						this.plugin.settings.cmdWorkingDirectory = value.trim();
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('Use login shell')
				.setDesc('Run as <shell> -lc "<command>" so your shell profile can initialize PATH and runtimes.')
				.addToggle(toggle => toggle
					.setValue(this.plugin.settings.cmdUseLoginShell)
					.onChange(async (value) => {
						this.plugin.settings.cmdUseLoginShell = value;
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('Shell executable')
				.setDesc('Optional shell path for command mode. Empty uses platform default.')
				.addText(text => text
					.setPlaceholder('/bin/zsh')
					.setValue(this.plugin.settings.cmdShellPath)
					.onChange(async (value) => {
						this.plugin.settings.cmdShellPath = value.trim();
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('Command environment variables')
				.setDesc('Optional. One KEY=VALUE per line. Supports template variables.')
				.addTextArea(text => text
					.setPlaceholder('OPENAI_API_KEY=sk-...\nMY_MODE=paper')
					.setValue(this.plugin.settings.cmdEnvironmentTemplate)
					.onChange(async (value) => {
						this.plugin.settings.cmdEnvironmentTemplate = value;
						await this.plugin.saveSettings();
					}));

			new Setting(containerEl)
				.setName('Command timeout (ms)')
				.setDesc('Process will be killed if it exceeds this timeout.')
				.addText(text => {
					text.inputEl.type = 'number';
					text
						.setPlaceholder('120000')
						.setValue(String(this.plugin.settings.cmdTimeoutMs))
						.onChange(async (value) => {
							const parsed = Number.parseInt(value, 10);
							this.plugin.settings.cmdTimeoutMs = Number.isFinite(parsed) && parsed > 0
								? parsed
								: DEFAULT_SETTINGS.cmdTimeoutMs;
							await this.plugin.saveSettings();
						});
					return text;
				});
		}

		new Setting(containerEl)
			.setName('Show save notices')
			.setDesc('Display a short notice when a PDF save starts, succeeds, or fails.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.showNotices)
				.onChange(async (value) => {
					this.plugin.settings.showNotices = value;
					await this.plugin.saveSettings();
				}));
	}
}
