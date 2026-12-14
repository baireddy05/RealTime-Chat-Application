package com.navodita.pulse;

import android.Manifest;
import android.content.pm.PackageManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;

public class PulseWebChromeClient extends BridgeWebChromeClient {
    private final Bridge bridge;
    private final ActivityResultLauncher<String[]> mediaPermissions;
    private PermissionRequest pending;
    private boolean requesting;

    public PulseWebChromeClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
        mediaPermissions = bridge.registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(), result -> {
                PermissionRequest request = pending;
                pending = null;
                requesting = false;
                if (request == null) return;
                if (missingPermissions(request).isEmpty()) request.grant(request.getResources());
                else request.deny();
            });
    }

    private static boolean localOrigin(String local, String origin) {
        return local != null && (local.equals(origin) || (local + "/").equals(origin));
    }

    static boolean allowMedia(String local, String origin, String[] resources) {
        if (!localOrigin(local, origin) || resources == null || resources.length == 0) return false;
        for (String resource : resources) {
            if (!PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)
                && !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return false;
        }
        return true;
    }

    private ArrayList<String> missingPermissions(PermissionRequest request) {
        ArrayList<String> missing = new ArrayList<>();
        for (String resource : request.getResources()) {
            String permission = PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)
                ? Manifest.permission.RECORD_AUDIO : Manifest.permission.CAMERA;
            if (bridge.getActivity().checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
                missing.add(permission);
            }
        }
        return missing;
    }

    @Override
    public void onPermissionRequest(PermissionRequest request) {
        if (requesting || !allowMedia(bridge.getLocalUrl(), String.valueOf(request.getOrigin()), request.getResources())) {
            request.deny();
            return;
        }
        ArrayList<String> missing = missingPermissions(request);
        if (missing.isEmpty()) {
            request.grant(request.getResources());
            return;
        }
        pending = request;
        requesting = true;
        try {
            mediaPermissions.launch(missing.toArray(new String[0]));
        } catch (RuntimeException e) {
            pending = null;
            requesting = false;
            request.deny();
        }
    }

    @Override
    public void onPermissionRequestCanceled(PermissionRequest request) {
        if (pending == request) pending = null;
    }

    @Override
    public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
        if (localOrigin(bridge.getLocalUrl(), origin)) super.onGeolocationPermissionsShowPrompt(origin, callback);
        else callback.invoke(origin, false, false);
    }
}
