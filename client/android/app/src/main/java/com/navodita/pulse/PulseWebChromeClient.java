package com.navodita.pulse;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.PermissionRequest;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class PulseWebChromeClient extends BridgeWebChromeClient {
    private final Activity activity;
    private static volatile PermissionRequest pendingPermissionRequest = null;
    private static volatile android.webkit.GeolocationPermissions.Callback pendingGeolocationCallback = null;
    private static volatile String pendingGeolocationOrigin = null;

    public PulseWebChromeClient(Bridge bridge) {
        super(bridge);
        this.activity = bridge.getActivity();
    }

    public static void handlePermissionsResult(Activity act, int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == 102) {
            final PermissionRequest req = pendingPermissionRequest;
            pendingPermissionRequest = null;
            if (req == null) return;
            act.runOnUiThread(() -> {
                try {
                    boolean allGranted = grantResults != null && grantResults.length > 0;
                    if (allGranted) {
                        for (int res : grantResults) {
                            if (res != PackageManager.PERMISSION_GRANTED) {
                                allGranted = false;
                                break;
                            }
                        }
                    }
                    if (allGranted) {
                        req.grant(req.getResources());
                    } else {
                        req.deny();
                    }
                } catch (Exception ignored) {}
            });
        } else if (requestCode == 103) {
            final android.webkit.GeolocationPermissions.Callback cb = pendingGeolocationCallback;
            final String origin = pendingGeolocationOrigin;
            pendingGeolocationCallback = null;
            pendingGeolocationOrigin = null;
            if (cb == null) return;
            act.runOnUiThread(() -> {
                try {
                    boolean anyGranted = false;
                    if (grantResults != null) {
                        for (int res : grantResults) {
                            if (res == PackageManager.PERMISSION_GRANTED) {
                                anyGranted = true;
                                break;
                            }
                        }
                    }
                    cb.invoke(origin, anyGranted, false);
                } catch (Exception ignored) {}
            });
        }
    }

    @Override
    public void onGeolocationPermissionsShowPrompt(final String origin, final android.webkit.GeolocationPermissions.Callback callback) {
        if (callback == null) return;
        activity.runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    boolean hasFine = activity.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
                    boolean hasCoarse = activity.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
                    if (hasFine || hasCoarse) {
                        callback.invoke(origin, true, false);
                    } else {
                        if (pendingGeolocationCallback != null) {
                            try {
                                pendingGeolocationCallback.invoke(pendingGeolocationOrigin, false, false);
                            } catch (Exception ignored) {}
                        }
                        pendingGeolocationCallback = callback;
                        pendingGeolocationOrigin = origin;
                        activity.requestPermissions(new String[]{
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        }, 103);
                    }
                } else {
                    callback.invoke(origin, true, false);
                }
            } catch (Exception e) {
                try {
                    callback.invoke(origin, false, false);
                } catch (Exception ignored) {}
            }
        });
    }

    @Override
    public void onPermissionRequest(final PermissionRequest request) {
        if (request == null) return;
        activity.runOnUiThread(() -> {
            try {
                String[] resources = request.getResources();
                if (resources == null || resources.length == 0) {
                    request.grant(new String[0]);
                    return;
                }
                List<String> resList = Arrays.asList(resources);
                boolean needCamera = resList.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
                boolean needAudio = resList.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);

                boolean hasCamera = true;
                boolean hasAudio = true;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    if (needCamera) {
                        hasCamera = activity.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
                    }
                    if (needAudio) {
                        hasAudio = activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
                    }
                }

                if ((!needCamera || hasCamera) && (!needAudio || hasAudio)) {
                    request.grant(resources);
                } else {
                    List<String> toRequest = new ArrayList<>();
                    if (needCamera && !hasCamera) toRequest.add(Manifest.permission.CAMERA);
                    if (needAudio && !hasAudio) toRequest.add(Manifest.permission.RECORD_AUDIO);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !toRequest.isEmpty()) {
                        if (pendingPermissionRequest != null) {
                            try {
                                pendingPermissionRequest.deny();
                            } catch (Exception ignored) {}
                        }
                        pendingPermissionRequest = request;
                        activity.requestPermissions(toRequest.toArray(new String[0]), 102);
                    } else {
                        request.grant(resources);
                    }
                }
            } catch (Exception e) {
                try {
                    request.deny();
                } catch (Exception ignored) {}
            }
        });
    }
}
