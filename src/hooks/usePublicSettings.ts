import { useEffect, useState } from "react";
import { PUBLIC_SETTINGS_DEFAULTS, type PublicSettings } from "../lib/public-settings";

type SettingsWindow = Window & { __zbSettings?: PublicSettings };

/**
 * The store's public settings: the shared defaults until the page's settings
 * request has answered, then what it fetched. The storefront script fetches
 * them once per page and hands them on (window.__zbSettings and the
 * zb-settings event), the same hand-off the cart drawer's delivery estimate uses.
 */
export function usePublicSettings(): PublicSettings {
  const [settings, setSettings] = useState<PublicSettings>(() => (typeof window === "undefined" ? PUBLIC_SETTINGS_DEFAULTS : (window as SettingsWindow).__zbSettings ?? PUBLIC_SETTINGS_DEFAULTS));

  useEffect(() => {
    const cached = (window as SettingsWindow).__zbSettings;
    if (cached) setSettings(cached);
    const apply = (event: Event) => {
      const next = (event as CustomEvent<PublicSettings>).detail;
      if (next) setSettings(next);
    };
    window.addEventListener("zb-settings", apply);
    return () => window.removeEventListener("zb-settings", apply);
  }, []);

  return settings;
}
