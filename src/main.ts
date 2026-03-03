import { Notice, Plugin, requestUrl } from 'obsidian';
import { DEFAULT_SETTINGS, PdfBridgePluginSettings, PdfBridgeSettingTab } from './settings';

const PDF_EXTENSION = '.pdf';

export default class WebClipperPdfBridgePlugin extends Plugin {
	settings: PdfBridgePluginSettings;

	async onload() {
		await this.loadSettings();

		const protocolHandler = async (params: Record<string, unknown>) => {
			await this.handlePdfSaveProtocol(params);
		};

		// Primary endpoint (matches plugin id).
		this.registerObsidianProtocolHandler('web-clipper-pdf-bridge', protocolHandler);
		// Backward compatibility for previous extension builds.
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
		const targetFolder = requestedPath || this.sanitizePath(this.settings.defaultPdfFolder);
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
		} catch (error) {
			console.error('[WebClipper PDF Bridge] Failed to save PDF', error);
			this.showNotice('Failed to save PDF. Check Obsidian developer console for details.');
		}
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
			return new URL(url).pathname.toLowerCase().endsWith(PDF_EXTENSION);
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
		const baseName = fileName.replace(/\.pdf$/i, '');

		for (let index = 1; index < 10000; index++) {
			const candidateName = `${baseName} ${index}${PDF_EXTENSION}`;
			const candidatePath = this.joinPath(parent, candidateName);
			if (!(await this.app.vault.adapter.exists(candidatePath))) {
				return candidatePath;
			}
		}

		throw new Error('Failed to generate a unique PDF filename.');
	}
}
