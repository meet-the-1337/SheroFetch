package com.sherofetch.server;

import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import org.json.JSONObject;

/** A quick-settings tile: switch the phone's server on or off without opening the app. */
public class PowerTile extends TileService {
    @Override public void onStartListening() { refresh(); }

    @Override public void onClick() {
        new Thread(() -> {
            try {
                JSONObject st = Api.status(this);
                boolean paused = st.getJSONObject("settings").optBoolean("paused");
                show(Api.set(this, "paused", !paused));
            } catch (Exception e) {
                show(null);
            }
        }).start();
    }

    private void refresh() {
        new Thread(() -> {
            try { show(Api.status(this)); } catch (Exception e) { show(null); }
        }).start();
    }

    private void show(JSONObject st) {
        Tile t = getQsTile();
        if (t == null) return;
        if (st == null) {
            t.setState(Tile.STATE_UNAVAILABLE);
            if (android.os.Build.VERSION.SDK_INT >= 29) t.setSubtitle("Not running");
        } else {
            boolean on = !st.optJSONObject("settings").optBoolean("paused") && "on".equals(st.optString("power"));
            t.setState(on ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
            if (android.os.Build.VERSION.SDK_INT >= 29) t.setSubtitle(on ? ("global".equals(st.optJSONObject("settings").optString("mode")) ? "Worldwide" : "This phone only") : "Off");
        }
        t.updateTile();
    }
}
