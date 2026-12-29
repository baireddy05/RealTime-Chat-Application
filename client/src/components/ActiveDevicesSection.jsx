import { useEffect, useState, useCallback } from "react";
import { Smartphone, Globe, Trash2, Loader2, RefreshCw } from "lucide-react";
import { axiosInstance } from "../lib/axios";
import { formatSafeDateTime } from "../lib/formatDate";

const formatBrowserLabel = (ua = "") => {
  if (/Edg\//i.test(ua)) return "Edge Browser";
  if (/Chrome\//i.test(ua)) return "Chrome Browser";
  if (/Firefox\//i.test(ua)) return "Firefox Browser";
  if (/Safari\//i.test(ua)) return "Safari Browser";
  return "Web Browser";
};

export default function ActiveDevicesSection() {
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [removingId, setRemovingId] = useState(null);

  const loadDevices = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await axiosInstance.get("/push/devices");
      setDevices(Array.isArray(data?.devices) ? data.devices : []);
    } catch {
      setError("Could not load registered devices.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    axiosInstance
      .get("/push/devices")
      .then(({ data }) => {
        if (!active) return;
        setDevices(Array.isArray(data?.devices) ? data.devices : []);
      })
      .catch(() => {
        if (!active) return;
        setError("Could not load registered devices.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleRemove = async (device) => {
    setRemovingId(device.id);
    setError("");
    try {
      await axiosInstance.delete(`/push/devices/${device.kind}/${device.id}`);
      setDevices((prev) => prev.filter((d) => !(d.id === device.id && d.kind === device.kind)));
    } catch {
      setError("Could not remove device. Please try again.");
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] p-3.5 sm:p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-bold text-zinc-900 dark:text-white flex items-center gap-1.5">
            <Smartphone size={15} />
            <span>Registered notification devices</span>
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Remove an old phone or browser so it stops receiving your alerts.
          </p>
        </div>
        <button
          type="button"
          onClick={loadDevices}
          disabled={loading}
          aria-label="Refresh devices"
          title="Refresh devices"
          className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-zinc-500 dark:text-zinc-400 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      {error && (
        <p role="alert" className="text-[11px] text-red-500">{error}</p>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-[11px] text-zinc-500 py-1">
          <Loader2 size={13} className="animate-spin" />
          <span>Loading devices…</span>
        </div>
      ) : devices.length === 0 ? (
        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
          No push-enabled devices registered yet.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {devices.map((device) => (
            <li
              key={`${device.kind}:${device.id}`}
              className="flex items-center justify-between gap-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] px-3 py-2 border border-black/5 dark:border-white/5"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {device.kind === "native" ? (
                  <Smartphone size={14} className="text-accent-primary shrink-0" />
                ) : (
                  <Globe size={14} className="text-accent-primary shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-900 dark:text-white truncate">
                    {device.kind === "native" ? device.label : formatBrowserLabel(device.detail)}
                  </div>
                  <div className="text-[10.5px] text-zinc-500 dark:text-zinc-400 truncate">
                    {device.kind === "native" ? device.detail : "Web Push"}
                    {device.updatedAt ? ` · ${formatSafeDateTime(device.updatedAt)}` : ""}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={removingId === device.id}
                onClick={() => handleRemove(device)}
                aria-label="Remove device"
                title="Remove device"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-red-500 hover:bg-red-500/10 disabled:opacity-50 transition-colors shrink-0 cursor-pointer"
              >
                {removingId === device.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                <span>Remove</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
