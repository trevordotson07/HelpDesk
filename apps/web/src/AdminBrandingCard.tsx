import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { Check, Palette, Save } from "lucide-react";

export type OrganizationBranding = {
  name: string;
  logoUrl: string | null;
  brandColor: string | null;
  defaultTheme: "light" | "dark";
};

type Props = { onBrandingUpdated: (branding: OrganizationBranding) => void };

export function AdminBrandingCard({ onBrandingUpdated }: Props) {
  const [branding, setBranding] = useState<OrganizationBranding | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/admin/branding", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseMessage(response, "Branding settings could not be loaded."));
        return response.json() as Promise<{ branding: OrganizationBranding }>;
      })
      .then((result) => {
        if (active) setBranding(result.branding);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Branding settings could not be loaded.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!branding) return;
    setIsSaving(true);
    setError("");
    setSaveMessage("");
    try {
      const next = { ...branding, logoUrl: branding.logoUrl?.trim() || null };
      const response = await fetch("/api/admin/branding", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      });
      if (!response.ok) throw new Error(await responseMessage(response, "Branding settings could not be saved."));
      const result = await response.json() as { branding: OrganizationBranding };
      setBranding(result.branding);
      onBrandingUpdated(result.branding);
      setSaveMessage("Branding and appearance defaults saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Branding settings could not be saved.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="panel settings-card branding-card" aria-labelledby="branding-settings-title">
      <div className="panel-heading settings-card-heading">
        <div className="settings-heading-icon settings-heading-icon-blue"><Palette size={16} strokeWidth={1.7} /></div>
        <div className="settings-card-title">
          <h2 id="branding-settings-title">Branding & appearance</h2>
          <p>Choose how your organization appears and set the default theme.</p>
        </div>
      </div>

      {isLoading && <div className="settings-loading" role="status">Loading branding settings…</div>}
      {!isLoading && error && !branding && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
      {!isLoading && branding && <form className="branding-form" onSubmit={(event) => void save(event)}>
        <label className="form-field">
          <span>Organization name</span>
          <input required maxLength={120} value={branding.name} onChange={(event) => setBranding((current) => current ? { ...current, name: event.target.value } : current)} />
        </label>
        <label className="form-field">
          <span>Logo URL or path</span>
          <input maxLength={500} value={branding.logoUrl ?? ""} onChange={(event) => setBranding((current) => current ? { ...current, logoUrl: event.target.value || null } : current)} placeholder="/assets/organization-logo.svg or https://…" />
          <small>Use a server path such as <code>/assets/logo.svg</code> or an http(s) image URL.</small>
        </label>
        <label className="form-field">
          <span>Brand accent color</span>
          <div className="branding-color-control">
            <input type="color" value={branding.brandColor ?? "#6941c6"} onChange={(event) => setBranding((current) => current ? { ...current, brandColor: event.target.value } : current)} aria-label="Choose brand accent color" />
            <input type="text" pattern="#[0-9a-fA-F]{6}" maxLength={7} value={branding.brandColor ?? "#6941c6"} onChange={(event) => setBranding((current) => current ? { ...current, brandColor: event.target.value } : current)} aria-label="Brand accent hex color" />
          </div>
          <small>Used as an accent around the HelpDesk mark while the interface keeps its Untitled UI base palette.</small>
        </label>
        <label className="form-field">
          <span>Organization default theme</span>
          <select value={branding.defaultTheme} onChange={(event) => setBranding((current) => current ? { ...current, defaultTheme: event.target.value as "light" | "dark" } : current)}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
          <small>Users can follow this default or choose their own theme.</small>
        </label>

        <div className="branding-preview" style={{ "--brand-accent": branding.brandColor ?? "#6941c6" } as CSSProperties}>
          {branding.logoUrl ? <img className="organization-logo" src={branding.logoUrl} alt="" referrerPolicy="no-referrer" /> : <span className="brand-mark" aria-hidden="true"><span /></span>}
          <strong>{branding.name || "Organization name"}</strong>
          <small>{branding.defaultTheme === "dark" ? "Dark" : "Light"} default</small>
        </div>

        {error && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
        {saveMessage && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{saveMessage}</div>}
        <div className="settings-save-row">
          <span>Personal preferences are stored per user.</span>
          <button type="submit" className="primary-button" disabled={isSaving}><Save size={14} />{isSaving ? "Saving…" : "Save branding"}</button>
        </div>
      </form>}
    </section>
  );
}

async function responseMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json() as { message?: string | string[] };
    return Array.isArray(body.message) ? body.message.join(" ") : body.message || fallback;
  } catch {
    return fallback;
  }
}
