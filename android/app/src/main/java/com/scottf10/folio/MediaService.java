package com.scottf10.folio;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.IBinder;

/**
 * The "now playing" notification. While audio plays it runs as a foreground media service, so
 * Android keeps Folio going with the screen off; paused, the notification stays (swipe it away).
 */
public class MediaService extends Service {

    static final String REFRESH = "com.scottf10.folio.media.REFRESH";
    static final String CONTROL = "com.scottf10.folio.media.CONTROL";
    private static final String CHANNEL = "folio_playback";
    private static final int ID = 4107;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        FolioMediaPlugin p = FolioMediaPlugin.instance;
        if (intent != null && CONTROL.equals(intent.getAction()) && p != null) {
            p.fire(intent.getStringExtra("action"), null);
            return START_NOT_STICKY;
        }
        if (p == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        Notification n = build(p);
        if (p.playing) {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(ID, n);
        } else {
            // Paused: no longer needs to run in the foreground, but keep the controls showing.
            if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_DETACH);
            else stopForeground(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.notify(ID, n);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        stopForeground(true);
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.cancel(ID);
        super.onDestroy();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // The app was swiped away: stop playing.
        FolioMediaPlugin p = FolioMediaPlugin.instance;
        if (p != null) p.fire("pause", null);
        stopSelf();
    }

    private PendingIntent control(String action, int code) {
        Intent i = new Intent(this, MediaService.class);
        i.setAction(CONTROL);
        i.putExtra("action", action);
        return PendingIntent.getService(this, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification.Action action(int icon, String title, String action, int code) {
        return new Notification.Action.Builder(Icon.createWithResource(this, icon), title, control(action, code)).build();
    }

    private Notification build(FolioMediaPlugin p) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Playback", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Controls for audiobooks and Read Aloud");
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent content = open == null
            ? null
            : PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(p.playing ? android.R.drawable.ic_media_play : android.R.drawable.ic_media_pause)
            .setContentTitle(p.title)
            .setContentText(p.artist)
            .setSubText(p.album)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(p.playing)
            .setDeleteIntent(control("stop", 9))
            .addAction(action(android.R.drawable.ic_media_rew, "Back", "seekbackward", 1))
            .addAction(
                p.playing
                    ? action(android.R.drawable.ic_media_pause, "Pause", "pause", 2)
                    : action(android.R.drawable.ic_media_play, "Play", "play", 3)
            )
            .addAction(action(android.R.drawable.ic_media_ff, "Forward", "seekforward", 4))
            .setStyle(new Notification.MediaStyle().setMediaSession(p.session.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        if (p.artwork != null) b.setLargeIcon(p.artwork);
        if (content != null) b.setContentIntent(content);
        return b.build();
    }
}
