package com.scottf10.folio;

import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.io.File;
import java.io.FileWriter;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    /** Read and cleared by the app's error log (src/diag/log.ts) on the next start. */
    static final String CRASH_FILE = "folio-crash.txt";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        installCrashLogger();
        registerPlugin(FolioMediaPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        // If Android's web view (which draws the whole app) crashes or is stopped for using too much
        // memory, note it and start the page again instead of leaving a frozen or blank screen.
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                boolean crashed = Build.VERSION.SDK_INT >= 26 && detail != null && detail.didCrash();
                note(crashed
                    ? "The app's display engine (Android WebView) crashed. Folio restarted it."
                    : "Android stopped the app's display engine (WebView), usually to free memory. Folio restarted it.");
                runOnUiThread(MainActivity.this::recreate);
                return true;
            }
        });
    }

    private void installCrashLogger() {
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            StringWriter trace = new StringWriter();
            error.printStackTrace(new PrintWriter(trace));
            String text = trace.toString();
            if (text.length() > 6000) text = text.substring(0, 6000) + "\n…";
            note("Folio crashed (thread " + thread.getName() + "):\n" + text);
            if (previous != null) previous.uncaughtException(thread, error);
        });
    }

    private void note(String message) {
        try (FileWriter w = new FileWriter(new File(getFilesDir(), CRASH_FILE), true)) {
            String when = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date());
            w.write("[" + when + "] " + message + "\n\n");
        } catch (Exception e) {
            Log.e("Folio", "Couldn't save crash note", e);
        }
    }
}
