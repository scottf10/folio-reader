import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

/** True inside the Android app, false in the browser preview. */
export const isNative = Capacitor.isNativePlatform();

/** Hide the status and navigation bars while reading; show them with the toolbars. */
export function setImmersive(on: boolean) {
  if (!isNative) return;
  (on ? SystemBars.hide() : SystemBars.show()).catch(() => undefined);
}

/** Light icons on dark backgrounds and vice versa. */
export function setBarsForBackground(dark: boolean) {
  if (!isNative) return;
  SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
}

// ---------- Android back button ----------
// Screens push a handler; the newest one gets the first chance to handle Back.

type BackHandler = () => boolean;
const backStack: BackHandler[] = [];

export function onBack(handler: BackHandler): () => void {
  backStack.push(handler);
  return () => {
    const i = backStack.lastIndexOf(handler);
    if (i >= 0) backStack.splice(i, 1);
  };
}

let backInstalled = false;
export async function installBackButton() {
  if (!isNative || backInstalled) return;
  backInstalled = true;
  const { App } = await import('@capacitor/app');
  App.addListener('backButton', () => {
    for (let i = backStack.length - 1; i >= 0; i--) if (backStack[i]()) return;
    // Nothing left to close: leave the app running in the background, like other readers.
    App.minimizeApp();
  });
}

// ---------- "Open with Folio" ----------

async function readUri(url: string): Promise<Blob> {
  // Capacitor's local server can stream content:// and file:// URIs straight to fetch().
  try {
    const res = await fetch(Capacitor.convertFileSrc(url));
    if (res.ok) return await res.blob();
  } catch {
    /* fall through */
  }
  const { Filesystem } = await import('@capacitor/filesystem');
  const { data } = await Filesystem.readFile({ path: url });
  if (data instanceof Blob) return data;
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'application/epub+zip' });
}

/** Call `handler` with each EPUB the app is asked to open, including the one it was launched with. */
export async function listenForOpenedFiles(handler: (file: Blob, name: string) => void): Promise<() => void> {
  if (!isNative) return () => undefined;
  const { App } = await import('@capacitor/app');
  const seen = new Set<string>();
  const handle = async (url?: string) => {
    if (!url || seen.has(url) || !/^(content|file):/i.test(url)) return;
    seen.add(url);
    const name = decodeURIComponent(url.split('/').pop() ?? 'book.epub');
    try {
      handler(await readUri(url), name);
    } catch {
      handler(new Blob([]), name);
    }
  };
  const sub = await App.addListener('appUrlOpen', (e) => handle(e.url));
  handle((await App.getLaunchUrl())?.url);
  return () => sub.remove();
}

/** Share a short piece of text through Android's share sheet or the browser's. False if neither exists. */
export async function shareText(text: string, title?: string): Promise<boolean> {
  try {
    if (isNative) {
      const { Share } = await import('@capacitor/share');
      await Share.share({ text, title, dialogTitle: title });
      return true;
    }
    if (navigator.share) {
      await navigator.share({ text, title });
      return true;
    }
  } catch (e) {
    // Closing the share sheet without choosing counts as handled.
    if (e instanceof Error && /cancel|abort/i.test(e.name + e.message)) return true;
  }
  return false;
}
