import { isNative } from '../native';

/** Where a saved file ended up, and how to send it somewhere else. */
export interface SavedFile {
  /** Where people can find it, e.g. "Documents/Folio" or "Downloads" */
  where: string;
  /** Open the share sheet with the file (Android only) */
  share?: () => Promise<void>;
}

// Base64 needs whole groups of three bytes, so every chunk but the last is a multiple of 3.
const CHUNK = 3 * 1024 * 1024;

function base64(part: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(part);
  });
}

/**
 * Save a file the person keeps (a backup, say) somewhere they can see it.
 * In the browser it downloads. On Android it goes to Documents/Folio, written a piece at a time so
 * even a large file never has to be held in memory at once; if that folder can't be used, it goes to
 * the app's own cache and the share sheet is the way out.
 */
export async function saveFile(blob: Blob, name: string, onProgress?: (fraction: number) => void): Promise<SavedFile> {
  if (!isNative) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    onProgress?.(1);
    return { where: 'Downloads' };
  }

  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const write = async (directory: (typeof Directory)[keyof typeof Directory], path: string) => {
    for (let at = 0; at < blob.size || at === 0; at += CHUNK) {
      const data = await base64(blob.slice(at, at + CHUNK));
      if (at === 0) await Filesystem.writeFile({ path, data, directory, recursive: true });
      else await Filesystem.appendFile({ path, data, directory });
      onProgress?.(Math.min(1, (at + CHUNK) / Math.max(1, blob.size)));
      if (!blob.size) break;
    }
    const { uri } = await Filesystem.getUri({ path, directory });
    return uri;
  };
  const shareOf = (uri: string) => async () => {
    const { Share } = await import('@capacitor/share');
    await Share.share({ files: [uri], title: name, dialogTitle: name }).catch(() => undefined);
  };

  try {
    const uri = await write(Directory.Documents, `Folio/${name}`);
    return { where: 'Documents/Folio', share: shareOf(uri) };
  } catch {
    // Some devices don't let apps write to shared Documents; the cache always works.
    const uri = await write(Directory.Cache, name);
    return { where: 'the app’s storage (use Share to keep a copy)', share: shareOf(uri) };
  }
}
