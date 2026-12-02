package com.sherofetch.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SheroSavePlugin.class);
        super.onCreate(savedInstanceState);
        takeShare(getIntent());
        // Music access lets the app list songs other apps put in Music/SheroFetch
        // (for example the phone's own SheroFetch server). Asked once; saving works without it.
        String perm = Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_AUDIO : Manifest.permission.READ_EXTERNAL_STORAGE;
        if (checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED) requestPermissions(new String[] { perm }, 7);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        takeShare(intent);
    }

    /** A link shared from another app ("Share > SheroFetch") is handed to the page to fetch. */
    private void takeShare(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra("sf_action");
        if (action != null) { SheroSavePlugin.action(action); intent.removeExtra("sf_action"); return; }
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (text != null && !text.trim().isEmpty()) SheroSavePlugin.shared(text, subject);
        setIntent(new Intent(this, MainActivity.class));
    }
}
