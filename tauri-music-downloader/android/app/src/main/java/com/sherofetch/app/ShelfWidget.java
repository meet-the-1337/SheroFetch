package com.sherofetch.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

/** Home-screen widget: say a song, open the search, and see the last songs that arrived. */
public class ShelfWidget extends AppWidgetProvider {
    static final int[] ROWS = { R.id.w_song1, R.id.w_song2, R.id.w_song3 };

    static void refresh(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, ShelfWidget.class));
        if (ids.length > 0) new ShelfWidget().onUpdate(c, m, ids);
    }

    private static PendingIntent open(Context c, String action, int code) {
        Intent i = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("sf_action", action);
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        JSONArray songs;
        try { songs = new JSONArray(c.getSharedPreferences("sherofetch-widget", Context.MODE_PRIVATE).getString("songs", "[]")); } catch (Exception e) { songs = new JSONArray(); }
        for (int id : ids) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_shelf);
            v.setOnClickPendingIntent(R.id.w_voice, open(c, "voice", 31));
            v.setOnClickPendingIntent(R.id.w_search, open(c, "fetch", 32));
            v.setOnClickPendingIntent(R.id.w_list, open(c, "library", 33));
            v.setTextViewText(R.id.w_empty, songs.length() == 0 ? "No songs yet. Tap the mic and say one." : "");
            v.setViewVisibility(R.id.w_empty, songs.length() == 0 ? View.VISIBLE : View.GONE);
            for (int k = 0; k < ROWS.length; k++) {
                JSONObject s = songs.optJSONObject(k);
                if (s == null) { v.setViewVisibility(ROWS[k], View.GONE); continue; }
                v.setViewVisibility(ROWS[k], View.VISIBLE);
                v.setTextViewText(ROWS[k], s.optString("title") + (s.optString("artist").isEmpty() ? "" : "  ·  " + s.optString("artist")));
            }
            m.updateAppWidget(id, v);
        }
    }
}
