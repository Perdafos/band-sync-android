package id.bandsync.app;

import android.content.Context;
import android.os.PowerManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "BandServer")
public class BandServerPlugin extends Plugin {
    private static BandServer server;

    @PluginMethod
    public void start(PluginCall call) {
        try {
            if (server == null) {
                BandServer created = new BandServer();
                created.start();
                server = created;
                PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bandsync:server").acquire(6 * 60 * 60 * 1000L);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void discover(PluginCall call) {
        new Thread(() -> {
            try {
                JSObject result = new JSObject();
                result.put("ip", BandServer.discover(1000));
                call.resolve(result);
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        }).start();
    }
}
