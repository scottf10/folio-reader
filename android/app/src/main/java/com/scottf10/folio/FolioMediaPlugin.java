package com.scottf10.folio;

import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Lock-screen, notification and headset controls for what Folio is playing (src/audio/mediaSession.ts).
 * While audio plays, MediaService keeps the app running in the background.
 */
@CapacitorPlugin(name = "FolioMedia")
public class FolioMediaPlugin extends Plugin {

    static FolioMediaPlugin instance;

    MediaSession session;
    String title = "";
    String artist = "";
    String album = "";
    Bitmap artwork;
    boolean playing;
    long positionMs;
    long durationMs;
    float rate = 1f;

    @Override
    public void load() {
        instance = this;
        session = new MediaSession(getContext(), "Folio");
        session.setCallback(
            new MediaSession.Callback() {
                @Override
                public void onPlay() {
                    fire("play", null);
                }

                @Override
                public void onPause() {
                    fire("pause", null);
                }

                @Override
                public void onSkipToNext() {
                    fire("next", null);
                }

                @Override
                public void onSkipToPrevious() {
                    fire("previous", null);
                }

                @Override
                public void onFastForward() {
                    fire("seekforward", null);
                }

                @Override
                public void onRewind() {
                    fire("seekbackward", null);
                }

                @Override
                public void onSeekTo(long pos) {
                    fire("seekto", pos / 1000.0);
                }

                @Override
                public void onStop() {
                    fire("stop", null);
                }
            }
        );
    }

    /** Pass a control (from the notification, lock screen or a headset) to the app. */
    void fire(String action, Double position) {
        JSObject e = new JSObject();
        e.put("action", action);
        if (position != null) e.put("position", position);
        notifyListeners("action", e);
    }

    @PluginMethod
    public void update(PluginCall call) {
        title = call.getString("title", "");
        artist = call.getString("artist", "");
        album = call.getString("album", "");
        playing = Boolean.TRUE.equals(call.getBoolean("playing", false));
        Double pos = call.getDouble("position", 0.0);
        Double dur = call.getDouble("duration", 0.0);
        Float r = call.getFloat("rate", 1f);
        positionMs = Math.round((pos == null ? 0 : pos) * 1000);
        durationMs = Math.round((dur == null ? 0 : dur) * 1000);
        rate = r == null ? 1f : r;
        String art = call.getString("artwork");
        if (art != null && art.startsWith("data:")) {
            try {
                byte[] bytes = Base64.decode(art.substring(art.indexOf(',') + 1), Base64.DEFAULT);
                artwork = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            } catch (Exception ignored) {
                artwork = null;
            }
        }

        MediaMetadata.Builder meta = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
        if (artwork != null) meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, artwork);
        session.setMetadata(meta.build());

        long actions =
            PlaybackState.ACTION_PLAY |
            PlaybackState.ACTION_PAUSE |
            PlaybackState.ACTION_PLAY_PAUSE |
            PlaybackState.ACTION_SKIP_TO_NEXT |
            PlaybackState.ACTION_SKIP_TO_PREVIOUS |
            PlaybackState.ACTION_FAST_FORWARD |
            PlaybackState.ACTION_REWIND |
            PlaybackState.ACTION_SEEK_TO |
            PlaybackState.ACTION_STOP;
        session.setPlaybackState(
            new PlaybackState.Builder()
                .setActions(actions)
                .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, positionMs, playing ? rate : 0f)
                .build()
        );
        session.setActive(true);

        Intent i = new Intent(getContext(), MediaService.class);
        i.setAction(MediaService.REFRESH);
        try {
            if (playing && Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(i);
            else getContext().startService(i);
        } catch (Exception e) {
            // Android may refuse to start the service from the background; the next update retries.
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        playing = false;
        if (session != null) session.setActive(false);
        getContext().stopService(new Intent(getContext(), MediaService.class));
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        getContext().stopService(new Intent(getContext(), MediaService.class));
        if (session != null) session.release();
        instance = null;
    }
}
