import { useEffect, useState, type FormEvent } from "react";
import { Check, Palette, Save, Upload, X } from "lucide-react";
import { brandAccentStyles } from "./brand-accent.js";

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
  const [logoError, setLogoError] = useState("");
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);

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

  async function uploadLogo(file: File | undefined) {
    if (!file || !branding) return;
    setLogoError("");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setLogoError("Choose a PNG, JPEG, or WebP image.");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setLogoError("Choose an image smaller than 8 MB.");
      return;
    }
    setIsUploadingLogo(true);
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This browser could not prepare the image.");
      let encoded = "";
      for (const size of [512, 384, 256, 192, 128]) {
        const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        encoded = canvas.toDataURL("image/webp", 0.78);
        if (!encoded.startsWith("data:image/webp;")) encoded = canvas.toDataURL("image/png");
        if (encoded.length <= 87_000) break;
      }
      bitmap.close();
      if (encoded.length > 87_000) throw new Error("That logo could not be compressed below 65 KiB. Try a simpler or smaller image.");
      setBranding((current) => current ? { ...current, logoUrl: encoded } : current);
    } catch (reason) {
      setLogoError(reason instanceof Error ? reason.message : "The image could not be prepared.");
    } finally {
      setIsUploadingLogo(false);
    }
  }

  return (
    <details id="settings-branding" className="panel settings-card branding-card settings-collapsible-card" aria-labelledby="branding-settings-title">
      <summary className="panel-heading settings-card-heading settings-collapsible-heading">
        <div className="settings-heading-icon settings-heading-icon-blue"><Palette size={16} strokeWidth={1.7} /></div>
        <div className="settings-card-title">
          <h2 id="branding-settings-title">Branding & appearance</h2>
          <p>Choose how your organization appears and set the default theme.</p>
        </div>
      </summary>
      <div className="settings-collapsible-content">

      {isLoading && <div className="settings-loading" role="status">Loading branding settings…</div>}
      {!isLoading && error && !branding && <div className="settings-alert settings-alert-error" role="alert">{error}</div>}
      {!isLoading && branding && <form className="branding-form" onSubmit={(event) => void save(event)}>
        <label className="form-field">
          <span>Organization name</span>
          <input required maxLength={120} value={branding.name} onChange={(event) => setBranding((current) => current ? { ...current, name: event.target.value } : current)} />
        </label>
        <div className="form-field">
          <label htmlFor="branding-logo-url">Logo URL or path</label>
          <div className="branding-logo-control">
            <input id="branding-logo-url" maxLength={2000} value={branding.logoUrl?.startsWith("data:image/") ? "" : branding.logoUrl ?? ""} disabled={branding.logoUrl?.startsWith("data:image/")} onChange={(event) => setBranding((current) => current ? { ...current, logoUrl: event.target.value || null } : current)} placeholder={branding.logoUrl?.startsWith("data:image/") ? "Uploaded image" : "/assets/logo.svg or https://…"} />
            <label className="branding-logo-upload"><Upload size={14} />{isUploadingLogo ? "Preparing…" : "Upload image"}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={isUploadingLogo} onChange={(event) => { void uploadLogo(event.target.files?.[0]); event.currentTarget.value = ""; }} /></label>
            {branding.logoUrl && <button type="button" className="icon-button branding-logo-clear" aria-label="Remove organization logo" onClick={() => setBranding((current) => current ? { ...current, logoUrl: null } : current)}><X size={15} /></button>}
          </div>
          <small>Upload a PNG, JPEG, or WebP image, or use a server path or http(s) image URL.</small>
          {logoError && <span className="branding-logo-error" role="alert">{logoError}</span>}
        </div>
        <div className="form-field">
          <label htmlFor="branding-color-picker">Brand accent color</label>
          <div className="branding-color-control">
            <input id="branding-color-picker" type="color" value={branding.brandColor ?? "#6941c6"} onChange={(event) => setBranding((current) => current ? { ...current, brandColor: event.target.value } : current)} aria-label="Choose brand accent color" />
            <input id="branding-color-hex" type="text" pattern="#[0-9a-fA-F]{6}" maxLength={7} value={branding.brandColor ?? "#6941c6"} onChange={(event) => setBranding((current) => current ? { ...current, brandColor: event.target.value } : current)} aria-label="Brand accent hex color" />
          </div>
          <small>Applied to primary actions, selected navigation, focus indicators, and the organization mark.</small>
        </div>
        <label className="form-field">
          <span>Organization default theme</span>
          <select value={branding.defaultTheme} onChange={(event) => setBranding((current) => current ? { ...current, defaultTheme: event.target.value as "light" | "dark" } : current)}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
          <small>Users can follow this default or choose their own theme.</small>
        </label>

        <div className="branding-preview" style={brandAccentStyles(branding.brandColor ?? "#6941c6")}>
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

      </div>
    </details>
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
