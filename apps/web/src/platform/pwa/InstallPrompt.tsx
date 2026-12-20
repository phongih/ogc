// The install offer (owner 20/12, like CoinPilot's): a small card at the bottom — "Cài OGC: open it
// like an app from the home screen or desktop" with Install / Later. On iPhone/iPad it shows how
// to add the app from Safari's Share menu. Not shown once installed, inside the installed app, or
// for 14 days after "Later".
import { useState } from "react";
import { useT } from "../../i18n";
import { promptInstall, snooze, snoozed, useInstallState } from "./install";

export function InstallPrompt() {
  const t = useT();
  const st = useInstallState();
  const [hidden, setHidden] = useState(() => snoozed());
  if (hidden || (st !== "available" && st !== "ios")) return null;
  const later = () => {
    snooze();
    setHidden(true);
  };
  return (
    <div
      role="dialog"
      aria-label={t("Install OGC")}
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-xl items-center gap-3 rounded-ogc-lg bg-[#0f1a3a] p-3 pr-4 text-white shadow-[0_24px_60px_-20px_rgba(10,20,60,0.6)] sm:bottom-5"
    >
      <img src="/icons/icon-192.png" alt="" className="h-11 w-11 shrink-0 rounded-xl bg-white" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{t("Install OGC")}</p>
        <p className="text-xs text-white/75">
          {st === "ios"
            ? t("In Safari, tap Share, then “Add to Home Screen”.")
            : t("Open it like an app from your home screen or desktop.")}
        </p>
      </div>
      {st === "available" ? (
        <button
          type="button"
          className="shrink-0 rounded-full bg-[#2f5bff] px-4 py-2 text-sm font-semibold hover:bg-[#4a70ff]"
          onClick={() => void promptInstall().then((ok) => (ok ? setHidden(true) : later()))}
        >
          {t("Install")}
        </button>
      ) : null}
      <button type="button" className="shrink-0 px-2 py-2 text-sm font-semibold text-white/85 hover:text-white" onClick={later}>
        {t("Later")}
      </button>
    </div>
  );
}
