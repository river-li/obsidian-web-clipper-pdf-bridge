import { App, PluginSettingTab, Setting } from 'obsidian';
import WebClipperPdfBridgePlugin from './main';

export interface PdfBridgePluginSettings {
	defaultPdfFolder: string;
	showNotices: boolean;
}

export const DEFAULT_SETTINGS: PdfBridgePluginSettings = {
	defaultPdfFolder: 'Clippings/PDF',
	showNotices: true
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
