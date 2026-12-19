import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isNative } from '../native';

/**
 * Lock-screen and notification controls for whatever Folio is playing.
 *
 * On Android, Folio's own native plugin (FolioMediaPlugin.java) shows a media notification and
 * keeps the app running in the background while audio plays. In browsers (Safari on iPhone
 * included) the standard Media Session API does the same.
 */

export type MediaAction = 'play' | 'pause' | 'toggle' | 'seekbackward' | 'seekforward' | 'next' | 'previous' | 'seekto' | 'stop';

export interface NowPlaying {
  title: string;
  artist: string;
  album: string;
  /** A data: or blob: URL */
  artwork?: string;
  playing: boolean;
  /** Seconds */
  position: number;
  duration: number;
  rate: number;
}

interface FolioMediaPlugin {
  update(o: {
    title: string;
    artist: string;
    album: string;
    artwork?: string;
    playing: boolean;
    position: number;
    duration: number;
    rate: number;
  }): Promise<void>;
  stop(): Promise<void>;
  addListener(event: 'action', fn: (e: { action: MediaAction; position?: number }) => void): Promise<PluginListenerHandle>;
}

// The plugin object is a proxy: never return it from an async function or resolve a promise with it.
const Native = isNative ? registerPlugin<FolioMediaPlugin>('FolioMedia') : null;

let handler: ((a: MediaAction, position?: number) => void) | null = null;
let nativeListening = false;
let lastArtwork: string | undefined;

export function onMediaAction(fn: (a: MediaAction, position?: number) => void) {
  handler = fn;
  if (Native && !nativeListening) {
    nativeListening = true;
    Native.addListener('action', (e) => handler?.(e.action, e.position)).catch(() => (nativeListening = false));
  }
  const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
  if (!ms || Native) return;
  const set = (a: MediaSessionAction, f: MediaSessionActionHandler) => {
    try {
      ms.setActionHandler(a, f);
    } catch {
      /* not supported here */
    }
  };
  set('play', () => handler?.('play'));
  set('pause', () => handler?.('pause'));
  set('seekbackward', () => handler?.('seekbackward'));
  set('seekforward', () => handler?.('seekforward'));
  set('previoustrack', () => handler?.('previous'));
  set('nexttrack', () => handler?.('next'));
  set('seekto', (d) => handler?.('seekto', d.seekTime));
  set('stop', () => handler?.('stop'));
}

let lastSent = '';
/** Where the lock screen thinks playback is: Android moves it on by itself while playing */
let lastPos = { at: 0, position: 0, playing: false, rate: 1 };
export function setMedia(np: NowPlaying) {
  if (Native) {
    // Each update rebuilds the notification, so send only what Android can't work out itself:
    // a change of chapter, play/pause or speed, or a jump in position. While playing, the lock
    // screen moves the position on by itself.
    const key = JSON.stringify({ ...np, position: 0, artwork: np.artwork?.length });
    const now = performance.now();
    const expected = lastPos.position + (lastPos.playing ? ((now - lastPos.at) / 1000) * lastPos.rate : 0);
    if (key === lastSent && Math.abs(np.position - expected) < 2) return;
    lastSent = key;
    lastPos = { at: now, position: np.position, playing: np.playing, rate: np.rate };
    const sendArt = np.artwork !== lastArtwork;
    lastArtwork = np.artwork;
    Native.update({ ...np, artwork: sendArt ? np.artwork : undefined }).catch(() => undefined);
    return;
  }
  const ms = navigator.mediaSession;
  if (!ms || typeof MediaMetadata === 'undefined') return;
  if (np.artwork !== lastArtwork || ms.metadata?.title !== np.title) {
    lastArtwork = np.artwork;
    ms.metadata = new MediaMetadata({
      title: np.title,
      artist: np.artist,
      album: np.album,
      artwork: np.artwork ? [{ src: np.artwork, sizes: '384x384', type: 'image/jpeg' }] : [],
    });
  }
  ms.playbackState = np.playing ? 'playing' : 'paused';
  try {
    if (np.duration > 0) ms.setPositionState({ duration: np.duration, position: Math.min(np.position, np.duration), playbackRate: np.rate });
  } catch {
    /* ignore */
  }
}

export function clearMedia() {
  lastSent = '';
  lastArtwork = undefined;
  if (Native) {
    Native.stop().catch(() => undefined);
    return;
  }
  const ms = navigator.mediaSession;
  if (ms) {
    ms.metadata = null;
    ms.playbackState = 'none';
  }
}
