import { App } from '@modelcontextprotocol/ext-apps';
import { version } from '../../packages/mcp/package.json';

type Dictionary = typeof import('../../i18n/messages/en.json');
type Messages = Pick<Dictionary, 'McpApps' | 'IndexNow'> &
  Pick<Dictionary['Tools'], 'sitemapViewer' | 'robotsTxtChecker' | 'redirectChecker'>;
declare const MESSAGES: Record<string, Messages>;

export const app = new App({ name: 'SubmitNow', version });
export const tool = document.body.dataset.tool!;
export const canCall = () => Boolean(app.getHostCapabilities()?.serverTools);
export const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
export let messages = MESSAGES.en;

export function applyContext() {
  const context = app.getHostContext();
  if (context?.theme) document.documentElement.dataset.theme = context.theme;
  const lang = (context?.locale || navigator.language).split('-')[0];
  const locale = lang === 'zh' || lang === 'ja' ? lang : 'en';
  document.documentElement.lang = locale;
  messages = MESSAGES[locale];
}

export function text<K extends keyof HTMLElementTagNameMap>(tag: K, value = '', className = '') {
  const element = document.createElement(tag);
  element.textContent = value;
  element.className = className;
  return element;
}

export function field(label: string, control: HTMLElement) {
  const wrapper = text('label');
  wrapper.append(text('span', label), control);
  return wrapper;
}

export function showStatus(message: string, error = false) {
  const status = find('#status');
  status.textContent = message;
  status.hidden = !message;
  status.classList.toggle('error', error);
}
