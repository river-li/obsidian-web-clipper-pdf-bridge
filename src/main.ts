import { Notice, Plugin, requestUrl } from 'obsidian';
import { exec, execFile } from 'child_process';
import process from 'process';
import { promisify } from 'util';
import { DEFAULT_SETTINGS, PdfBridgePluginSettings, PdfBridgeSettingTab } from './settings';

const PDF_EXTENSION = '.pdf';
const ARXIV_HOST = 'arxiv.org';
const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

interface WorkflowContext {
	pdfUrl: string;
	pdfFileName: string;
	pdfFilePath: string;
	pdfFolder: string;
	timestamp: string;
}

interface WorkflowResult {
	summary?: string;
	noteTitle?: string;
	noteContent?: string;
	raw?: string;
}

export default class WebClipperPdfBridgePlugin extends Plugin {
	settings: PdfBridgePluginSettings;

	async onload() {
		await this.loadSettings();

		const protocolHandler = async (params: Record<string, unknown>) => {
			await this.handlePdfSaveProtocol(params);
		};

		this.registerObsidianProtocolHandler('web-clipper-pdf-bridge', protocolHandler);
		this.registerObsidianProtocolHandler('web-clipper-save-pdf', protocolHandler);

		this.addSettingTab(new PdfBridgeSettingTab(this.app, this));
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<PdfBridgePluginSettings>);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	private async handlePdfSaveProtocol(params: Record<string, unknown>) {
		const rawUrlParam =
			this.getFirstParamValue(params.pdfUrl) ??
			this.getFirstParamValue(params.pdf_url) ??
			this.getFirstParamValue(params.url);
		const pdfUrl = this.normalizeProtocolValue(rawUrlParam);
		if (!pdfUrl || !this.isPdfUrl(pdfUrl)) {
			console.warn('[WebClipper PDF Bridge] Invalid URL payload:', { params, rawUrlParam, normalizedUrl: pdfUrl });
			this.showNotice('Invalid PDF URL in protocol payload.');
			return;
		}

		const requestedVault = this.normalizeProtocolValue(this.getFirstParamValue(params.vault));
		if (requestedVault && requestedVault !== this.app.vault.getName()) {
			this.showNotice(`Vault mismatch: requested "${requestedVault}", active "${this.app.vault.getName()}".`);
		}

		const requestedPath = this.sanitizePath(
			this.normalizeProtocolValue(
				this.getFirstParamValue(params.pdfFolder) ??
				this.getFirstParamValue(params.pdf_folder) ??
				this.getFirstParamValue(params.path)
			) ?? ''
		);
		const defaultPath = this.sanitizePath(this.settings.defaultPdfFolder);
		const targetFolder = this.settings.preferPluginDefaultFolder
			? (defaultPath || requestedPath)
			: (requestedPath || defaultPath);

		const requestedFileName = this.normalizeProtocolValue(
			this.getFirstParamValue(params.pdfFilename) ??
			this.getFirstParamValue(params.pdf_filename) ??
			this.getFirstParamValue(params.filename)
		) ?? '';
		const fileName = this.normalizePdfFileName(requestedFileName, pdfUrl);
		const initialPath = this.joinPath(targetFolder, fileName);
		const finalPath = await this.resolveConflictPath(initialPath);

		try {
			this.showNotice(`Saving PDF to ${finalPath}...`);

			const response = await requestUrl({
				url: pdfUrl,
				method: 'GET'
			});

			if (response.status >= 400) {
				throw new Error(`HTTP ${response.status}`);
			}

			const folder = this.getParentFolder(finalPath);
			await this.ensureFolderExists(folder);
			await this.app.vault.adapter.writeBinary(finalPath, response.arrayBuffer);
			this.showNotice(`Saved PDF: ${finalPath}`);

			const workflowContext: WorkflowContext = {
				pdfUrl,
				pdfFileName: fileName,
				pdfFilePath: finalPath,
				pdfFolder: targetFolder,
				timestamp: new Date().toISOString()
			};

			await this.runPostSaveWorkflow(workflowContext);
		} catch (error) {
			console.error('[WebClipper PDF Bridge] Failed to save PDF', error);
			this.showNotice('Failed to save PDF. Check Obsidian developer console for details.');
		}
	}

	private async runPostSaveWorkflow(context: WorkflowContext): Promise<void> {
		let workflowResult: WorkflowResult = {};

		try {
			if (this.settings.workflowMode === 'webhook') {
				workflowResult = await this.runWebhookWorkflow(context);
			} else if (this.settings.workflowMode === 'openai') {
				workflowResult = await this.runOpenAiWorkflow(context);
			} else if (this.settings.workflowMode === 'cmd') {
				workflowResult = await this.runCmdWorkflow(context);
			}
		} catch (error) {
			console.error('[WebClipper PDF Bridge] Workflow execution failed', error);
			this.showNotice('Workflow failed. PDF was saved successfully.');
		}

		if (this.settings.createNoteAfterWorkflow) {
			await this.createWorkflowNote(context, workflowResult);
		}
	}

	private async runWebhookWorkflow(context: WorkflowContext): Promise<WorkflowResult> {
		if (!this.settings.webhookUrl) {
			throw new Error('Webhook mode selected but webhook URL is empty.');
		}

		const payload = {
			event: 'pdf_saved',
			...context
		};
		const headers: Record<string, string> = {
			'Content-Type': 'application/json'
		};
		if (this.settings.webhookAuthToken) {
			headers.Authorization = `Bearer ${this.settings.webhookAuthToken}`;
		}

		const response = await requestUrl({
			url: this.settings.webhookUrl,
			method: 'POST',
			headers,
			body: JSON.stringify(payload)
		});

		if (response.status >= 400) {
			throw new Error(`Webhook HTTP ${response.status}`);
		}

		const data = this.getJsonResponse(response);
		if (!data) {
			return { raw: response.text || '' };
		}

		return {
			summary: this.pickString(data.summary, data.result, data.content),
			noteTitle: this.pickString(data.noteTitle, data.title),
			noteContent: this.pickString(data.noteContent, data.markdown),
			raw: JSON.stringify(data, null, 2)
		};
	}

	private async runOpenAiWorkflow(context: WorkflowContext): Promise<WorkflowResult> {
		if (!this.settings.openAiApiKey) {
			throw new Error('OpenAI mode selected but API key is empty.');
		}

		const templateValues = this.buildTemplateValues(context, {});
		const prompt = this.renderTemplate(this.settings.openAiPromptTemplate, templateValues);
		const response = await requestUrl({
			url: this.settings.openAiApiUrl,
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Authorization: `Bearer ${this.settings.openAiApiKey}`
			},
			body: JSON.stringify({
				model: this.settings.openAiModel,
				temperature: 0.2,
				messages: [
					{ role: 'system', content: 'You are a research assistant. Return concise markdown.' },
					{ role: 'user', content: prompt }
				]
			})
		});

		if (response.status >= 400) {
			throw new Error(`OpenAI HTTP ${response.status}`);
		}

		const data = this.getJsonResponse(response);
		if (!data) {
			return { raw: response.text || '' };
		}

		const summary = this.extractOpenAiContent(data) || this.pickString(data.summary, data.result);
		return {
			summary,
			raw: JSON.stringify(data, null, 2)
		};
	}

	private async runCmdWorkflow(context: WorkflowContext): Promise<WorkflowResult> {
		const commandTemplate = this.settings.cmdCommandTemplate.trim();
		if (!commandTemplate) {
			throw new Error('Command mode selected but command template is empty.');
		}

		const templateValues = this.buildTemplateValues(context, {});
		const command = this.renderTemplate(commandTemplate, templateValues).trim();
		const renderedCwd = this.renderTemplate(this.settings.cmdWorkingDirectory, templateValues).trim();
		const cwd = renderedCwd || this.getVaultBasePath() || undefined;
		const envOverrides = this.parseEnvironmentTemplate(this.settings.cmdEnvironmentTemplate, templateValues);
		const shellPath = this.settings.cmdShellPath.trim() || this.getDefaultShellPath();
		const timeout = this.settings.cmdTimeoutMs;

		try {
			const env = {
				...process.env,
				...envOverrides
			};
			const processResult = this.settings.cmdUseLoginShell
				? await execFileAsync(shellPath, this.getLoginShellArgs(shellPath, command), {
					cwd,
					env,
					timeout,
					maxBuffer: 10 * 1024 * 1024
				})
				: await execAsync(command, {
					cwd,
					env,
					timeout,
					maxBuffer: 10 * 1024 * 1024
				});
			const { stdout, stderr } = processResult;

			const stdoutText = this.toText(stdout).trim();
			const stderrText = this.toText(stderr).trim();
			const parsedOutput = this.tryParseJson(stdoutText) ?? this.tryParseJson(stderrText);
			if (parsedOutput) {
				return {
					summary: this.pickString(parsedOutput.summary, parsedOutput.result, parsedOutput.content),
					noteTitle: this.pickString(parsedOutput.noteTitle, parsedOutput.title),
					noteContent: this.pickString(parsedOutput.noteContent, parsedOutput.markdown),
					raw: JSON.stringify(parsedOutput, null, 2)
				};
			}

			const mergedOutput = [stdoutText, stderrText].filter(Boolean).join('\n');
			return {
				summary: stdoutText || stderrText || '',
				raw: mergedOutput
			};
		} catch (error: any) {
			const stderrText = this.toText(error?.stderr).trim();
			const stdoutText = this.toText(error?.stdout).trim();
			const detail = [stderrText, stdoutText].filter(Boolean).join('\n');
			const shellHint = this.settings.cmdUseLoginShell
				? ` (shell: ${shellPath})`
				: '';
			throw new Error(
				detail
					? `Command workflow failed${shellHint}: ${detail}`
					: `Command workflow failed${shellHint}: ${String(error?.message || error)}`
			);
		}
	}

	private async createWorkflowNote(context: WorkflowContext, result: WorkflowResult): Promise<void> {
		const values = this.buildTemplateValues(context, result);
		const renderedTitle = this.renderTemplate(this.settings.workflowNoteTitleTemplate, values).trim();
		const noteTitle = this.sanitizeSegment(renderedTitle || `${values.pdf_base_name} Summary`) || `${values.pdf_base_name} Summary`;
		values.note_title = noteTitle;

		const renderedContent = result.noteContent?.trim()
			? this.renderTemplate(result.noteContent, values)
			: this.renderTemplate(this.settings.workflowNoteTemplate, values);

		const noteFolder = this.sanitizePath(this.settings.workflowNoteFolder);
		const notePath = await this.resolveConflictPath(this.joinPath(noteFolder, `${noteTitle}.md`));

		const parentFolder = this.getParentFolder(notePath);
		await this.ensureFolderExists(parentFolder);
		await this.app.vault.adapter.write(notePath, renderedContent);
		this.showNotice(`Created workflow note: ${notePath}`);
	}

	private buildTemplateValues(context: WorkflowContext, result: WorkflowResult): Record<string, string> {
		const pdfBaseName = context.pdfFileName.replace(/\.pdf$/i, '');
		const vaultPath = this.getVaultBasePath() || '';
		return {
			pdf_url: context.pdfUrl,
			pdf_file_name: context.pdfFileName,
			pdf_base_name: pdfBaseName,
			pdf_file_path: context.pdfFilePath,
			pdf_folder: context.pdfFolder,
			vault_path: vaultPath,
			timestamp: context.timestamp,
			summary: result.summary || '',
			workflow_raw: result.raw || '',
			note_title: result.noteTitle || `${pdfBaseName} Summary`
		};
	}

	private renderTemplate(template: string, values: Record<string, string>): string {
		let result = template;
		for (const [key, value] of Object.entries(values)) {
			const pattern = new RegExp(`{{\\s*${this.escapeRegExp(key)}\\s*}}`, 'g');
			result = result.replace(pattern, value ?? '');
		}
		return result;
	}

	private escapeRegExp(value: string): string {
		return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	}

	private pickString(...candidates: unknown[]): string | undefined {
		for (const candidate of candidates) {
			if (typeof candidate === 'string' && candidate.trim()) {
				return candidate.trim();
			}
		}
		return undefined;
	}

	private getJsonResponse(response: Awaited<ReturnType<typeof requestUrl>>): any {
		if (response.json && typeof response.json === 'object') {
			return response.json;
		}

		if (response.text) {
			try {
				return JSON.parse(response.text);
			} catch {
				return null;
			}
		}

		return null;
	}

	private tryParseJson(value: string): any | null {
		if (!value) return null;
		try {
			return JSON.parse(value);
		} catch {
			return null;
		}
	}

	private parseEnvironmentTemplate(template: string, values: Record<string, string>): Record<string, string> {
		if (!template.trim()) {
			return {};
		}

		const rendered = this.renderTemplate(template, values);
		const env: Record<string, string> = {};
		for (const rawLine of rendered.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line || line.startsWith('#')) {
				continue;
			}

			const eqIndex = line.indexOf('=');
			if (eqIndex <= 0) {
				continue;
			}

			const key = line.slice(0, eqIndex).trim();
			const value = this.expandEnvReferences(line.slice(eqIndex + 1).trim(), {
				...process.env,
				...env
			});
			if (key) {
				env[key] = value;
			}
		}
		return env;
	}

	private expandEnvReferences(value: string, scope: Record<string, string | undefined>): string {
		return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_match, braced, plain) => {
			const key = (braced || plain) as string;
			return scope[key] ?? '';
		});
	}

	private getDefaultShellPath(): string {
		if (process.platform === 'win32') {
			return 'cmd.exe';
		}
		return '/bin/zsh';
	}

	private getLoginShellArgs(shellPath: string, command: string): string[] {
		const shellName = shellPath.split(/[\\/]/).pop()?.toLowerCase() || '';
		if (shellName === 'cmd.exe' || shellName === 'cmd') {
			return ['/d', '/s', '/c', command];
		}
		if (shellName === 'powershell.exe' || shellName === 'powershell' || shellName === 'pwsh.exe' || shellName === 'pwsh') {
			return ['-NoProfile', '-Command', command];
		}
		return ['-lc', command];
	}

	private getVaultBasePath(): string | null {
		const adapter = this.app.vault.adapter as { getBasePath?: () => string };
		if (typeof adapter.getBasePath !== 'function') {
			return null;
		}
		try {
			return adapter.getBasePath();
		} catch {
			return null;
		}
	}

	private toText(value: unknown): string {
		if (typeof value === 'string') {
			return value;
		}
		if (value instanceof Uint8Array) {
			return Buffer.from(value).toString('utf8');
		}
		return value == null ? '' : String(value);
	}

	private extractOpenAiContent(data: any): string | undefined {
		const content = data?.choices?.[0]?.message?.content;
		if (typeof content === 'string') {
			return content.trim();
		}

		if (Array.isArray(content)) {
			const merged = content
				.map(part => {
					if (typeof part === 'string') return part;
					if (typeof part?.text === 'string') return part.text;
					return '';
				})
				.join('\n')
				.trim();
			return merged || undefined;
		}

		return undefined;
	}

	private getFirstParamValue(value: unknown): string | null {
		if (typeof value === 'string') {
			return value;
		}
		if (Array.isArray(value)) {
			const first = value.find(item => typeof item === 'string');
			return typeof first === 'string' ? first : null;
		}
		return null;
	}

	private normalizeProtocolValue(value: string | null): string | null {
		if (!value) return value;

		let normalized = value;
		for (let i = 0; i < 2; i++) {
			try {
				const decoded = decodeURIComponent(normalized);
				if (decoded === normalized) break;
				normalized = decoded;
			} catch {
				break;
			}
		}
		return normalized;
	}

	private showNotice(message: string) {
		if (this.settings.showNotices) {
			new Notice(message);
		}
	}

	private isPdfUrl(url: string): boolean {
		try {
			const parsedUrl = new URL(url);
			const pathname = parsedUrl.pathname.toLowerCase();
			if (pathname.endsWith(PDF_EXTENSION)) {
				return true;
			}

			if (parsedUrl.hostname.toLowerCase() === ARXIV_HOST && pathname.startsWith('/pdf/')) {
				return true;
			}

			return false;
		} catch {
			const [withoutQuery = ''] = url.split('?');
			const [withoutHash = ''] = withoutQuery.split('#');
			return withoutHash.toLowerCase().endsWith(PDF_EXTENSION);
		}
	}

	private getPdfFileNameFromUrl(url: string): string {
		try {
			const pathname = new URL(url).pathname;
			const segment = pathname.split('/').filter(Boolean).pop();
			if (segment) {
				return decodeURIComponent(segment);
			}
		} catch {
			// Use fallback if URL parsing fails.
		}
		return `document${PDF_EXTENSION}`;
	}

	private normalizePdfFileName(inputName: string, sourceUrl: string): string {
		const rawName = inputName.trim() || this.getPdfFileNameFromUrl(sourceUrl);
		const baseName = this.sanitizeSegment(rawName.replace(/\.pdf$/i, ''));
		return `${baseName || 'document'}${PDF_EXTENSION}`;
	}

	private sanitizePath(path: string): string {
		return path
			.replace(/\\/g, '/')
			.split('/')
			.map(segment => segment.trim())
			.filter(segment => segment.length > 0 && segment !== '.' && segment !== '..')
			.map(segment => this.sanitizeSegment(segment))
			.filter(Boolean)
			.join('/');
	}

	private sanitizeSegment(segment: string): string {
		return segment
			.replace(/[#|\^\[\]]/g, '')
			.replace(/[<>:"/\\?*\x00-\x1F]/g, '')
			.trim();
	}

	private joinPath(folder: string, fileName: string): string {
		const cleanFolder = folder.replace(/^\/+|\/+$/g, '');
		return cleanFolder ? `${cleanFolder}/${fileName}` : fileName;
	}

	private getParentFolder(path: string): string {
		const segments = path.split('/');
		segments.pop();
		return segments.join('/');
	}

	private async ensureFolderExists(folderPath: string): Promise<void> {
		if (!folderPath) return;

		const segments = folderPath.split('/').filter(Boolean);
		let currentPath = '';
		for (const segment of segments) {
			currentPath = currentPath ? `${currentPath}/${segment}` : segment;
			if (!(await this.app.vault.adapter.exists(currentPath))) {
				await this.app.vault.createFolder(currentPath);
			}
		}
	}

	private async resolveConflictPath(path: string): Promise<string> {
		if (!(await this.app.vault.adapter.exists(path))) {
			return path;
		}

		const parent = this.getParentFolder(path);
		const fileName = path.split('/').pop() ?? `document${PDF_EXTENSION}`;
		const extensionMatch = fileName.match(/(\.[^./]+)$/);
		const extension = extensionMatch ? extensionMatch[1] : '';
		const baseName = extension ? fileName.slice(0, -extension.length) : fileName;

		for (let index = 1; index < 10000; index++) {
			const candidateName = `${baseName} ${index}${extension}`;
			const candidatePath = this.joinPath(parent, candidateName);
			if (!(await this.app.vault.adapter.exists(candidatePath))) {
				return candidatePath;
			}
		}

		throw new Error('Failed to generate a unique filename.');
	}
}
