import { NotificationPreferences } from "./NotificationCenter.js";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Apple, Check, ImagePlus, KeyRound, Link2, LoaderCircle, Save, ShieldCheck, Trash2, Unlink, UserRound } from "lucide-react";
import type { SignedInUser } from "./AuthScreen.js";

function readMessage(value: unknown, fallback: string): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value.join(" ");
  return fallback;
}

function initials(name: string): string {
  return name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

type AccountMethods = {
  passwordEnabled: boolean;
  linkedProviders: Array<"google" | "microsoft" | "apple">;
  availableProviders: string[];
};

export function UserProfilePage({ user, notice, onNoticeDismiss, onUserUpdated, onPasswordUpdated }: {
  user: SignedInUser | null;
  notice?: string;
  onNoticeDismiss?: () => void;
  onUserUpdated: (user: SignedInUser) => void;
  onPasswordUpdated: (user: SignedInUser | null, signInNotice?: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | null>(user?.avatarDataUrl ?? null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [profileError, setProfileError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [profileMessage, setProfileMessage] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isSavingPassword, setIsSavingPassword] = useState(false);
  const [accountMethods, setAccountMethods] = useState<AccountMethods | null>(null);
  const [accountMethodsError, setAccountMethodsError] = useState("");
  const [accountMethodsRefresh, setAccountMethodsRefresh] = useState(0);
  const [isChangingMethod, setIsChangingMethod] = useState("");

  useEffect(() => {
    setDisplayName(user?.displayName ?? "");
    setAvatarDataUrl(user?.avatarDataUrl ?? null);
  }, [user?.id, user?.displayName, user?.avatarDataUrl]);

  useEffect(() => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordError("");
    setPasswordMessage("");
  }, [user?.id]);

  useEffect(() => {
    if (!user) { setAccountMethods(null); return; }
    setAccountMethods(null);
    setAccountMethodsError("");
    let active = true;
    fetch("/api/auth/account-methods", { credentials: "same-origin" })
      .then(async (response) => {
        const payload = await response.json().catch(() => null) as AccountMethods | { message?: unknown } | null;
        if (!response.ok || !payload || !("passwordEnabled" in payload)) throw new Error(readMessage(payload && "message" in payload ? payload.message : undefined, "Sign-in methods could not be loaded."));
        if (active) { setAccountMethods(payload); setAccountMethodsError(""); }
      })
      .catch((reason: unknown) => { if (active) setAccountMethodsError(reason instanceof Error ? reason.message : "Sign-in methods could not be loaded."); });
    return () => { active = false; };
  }, [accountMethodsRefresh, user?.id]);

  async function chooseImage(file: File | undefined) {
    setProfileError(""); setProfileMessage("");
    if (!file) return;
    if (!(file.type === "image/png" || file.type === "image/jpeg" || file.type === "image/webp") || file.size > 512 * 1024) {
      setProfileError("Choose a PNG, JPEG, or WebP image no larger than 512 KiB.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setAvatarDataUrl(reader.result);
      else setProfileError("That image could not be read.");
    };
    reader.onerror = () => setProfileError("That image could not be read.");
    reader.readAsDataURL(file);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setProfileError(""); setProfileMessage(""); setIsSavingProfile(true);
    try {
      const response = await fetch("/api/auth/profile", {
        method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: displayName.trim(), avatarDataUrl }),
      });
      const payload = await response.json().catch(() => null) as { user?: SignedInUser; message?: unknown } | null;
      if (!response.ok || !payload?.user) throw new Error(readMessage(payload?.message, "Your profile could not be saved."));
      onUserUpdated(payload.user);
      setProfileMessage("Profile changes saved.");
    } catch (reason) {
      setProfileError(reason instanceof Error ? reason.message : "Your profile could not be saved.");
    } finally { setIsSavingProfile(false); }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPasswordError(""); setPasswordMessage("");
    if (!user) { setPasswordError("Sign in to change your password."); return; }
    if (newPassword !== confirmPassword) { setPasswordError("The new passwords do not match."); return; }
    if (!accountMethods) { setPasswordError("Wait for your sign-in methods to finish loading, then try again."); return; }
    setIsSavingPassword(true);
    try {
      const hasPassword = accountMethods.passwordEnabled;
      const response = await fetch(hasPassword ? "/api/auth/change-password" : "/api/auth/set-password", {
        method: hasPassword ? "PATCH" : "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify(hasPassword ? { email: user.email, currentPassword, newPassword } : { password: newPassword }),
      });
      const payload = await response.json().catch(() => null) as { user?: SignedInUser; mfaRequired?: boolean; mfaSetupRequired?: boolean; message?: unknown } | null;
      if (!response.ok) throw new Error(readMessage(payload?.message, "Your password could not be changed."));
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      if (payload?.mfaRequired || (payload?.user && payload.mfaSetupRequired)) {
        await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
        onPasswordUpdated(null, "Password changed. Sign in again to complete your organization’s authenticator requirement.");
      } else if (payload?.user) {
        onPasswordUpdated(payload.user);
        setAccountMethods((methods) => methods ? { ...methods, passwordEnabled: true } : methods);
        setPasswordMessage(hasPassword ? "Password changed. Your other signed-in sessions have been ended." : "Password added. You can now sign in with your email and password.");
      } else {
        throw new Error("Your password was changed, but the new session could not be loaded. Sign in again.");
      }
    } catch (reason) {
      setPasswordError(reason instanceof Error ? reason.message : "Your password could not be changed.");
    } finally { setIsSavingPassword(false); }
  }

  async function disconnectProvider(provider: "google" | "microsoft" | "apple") {
    const providerName = provider === "google" ? "Google" : provider === "microsoft" ? "Microsoft" : "Apple";
    if (!window.confirm(`Disconnect ${providerName} sign-in from this account?`)) return;
    setAccountMethodsError("");
    setIsChangingMethod(provider);
    try {
      const response = await fetch(`/api/auth/account-methods/${provider}`, { method: "DELETE", credentials: "same-origin" });
      const payload = await response.json().catch(() => null) as AccountMethods | { message?: unknown } | null;
      if (!response.ok || !payload || !("passwordEnabled" in payload)) throw new Error(readMessage(payload && "message" in payload ? payload.message : undefined, "That sign-in method could not be disconnected."));
      setAccountMethods(payload);
    } catch (reason) {
      setAccountMethodsError(reason instanceof Error ? reason.message : "That sign-in method could not be disconnected.");
    } finally { setIsChangingMethod(""); }
  }

  function connectProvider(provider: string) {
    window.location.assign(`/api/auth/oidc/${provider}/link`);
  }

  return <div className="user-profile-page"><NotificationPreferences />
    <div className="page-heading-row teams-page-heading"><div><h1>My profile</h1><p className="page-description">Update your personal information and sign-in password.</p></div></div>
    {!user ? <section className="panel user-profile-unauthenticated"><AlertCircle size={18} /><strong>Sign in to edit your profile.</strong></section> : <>
      {notice && <div className="settings-alert settings-alert-success user-profile-notice" role="status"><Check size={14} />{notice}{onNoticeDismiss && <button type="button" aria-label="Dismiss notice" onClick={onNoticeDismiss}>×</button>}</div>}
      <section className="panel user-profile-card" aria-labelledby="personal-info-title">
        <div className="user-profile-card-heading"><span className="user-profile-icon"><UserRound size={17} /></span><div><h2 id="personal-info-title">Personal information</h2><p>Your name and profile image are visible to coworkers on tickets.</p></div></div>
        {profileError && <div className="settings-alert settings-alert-error" role="alert">{profileError}</div>}
        {profileMessage && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{profileMessage}</div>}
        <form className="user-profile-form" onSubmit={(event) => void saveProfile(event)}>
          <div className="user-profile-photo-row"><span className="user-profile-avatar">{avatarDataUrl ? <img src={avatarDataUrl} alt="Profile preview" /> : initials(displayName || user.displayName)}</span><div><strong>Profile image</strong><p>PNG, JPEG, or WebP · up to 512 KiB.</p><div className="user-profile-photo-actions"><input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => void chooseImage(event.currentTarget.files?.[0])} aria-label="Choose profile image" /><button type="button" className="quiet-button" onClick={() => fileRef.current?.click()}><ImagePlus size={14} />Upload image</button>{avatarDataUrl && <button type="button" className="quiet-button" onClick={() => { setAvatarDataUrl(null); if (fileRef.current) fileRef.current.value = ""; }}><Trash2 size={13} />Remove</button>}</div></div></div>
          <label className="form-field"><span>Display name <b>*</b></span><input required maxLength={100} value={displayName} onChange={(event) => setDisplayName(event.target.value)} autoComplete="name" /></label>
          <label className="form-field"><span>Email</span><input value={user.email} readOnly /></label>
          <div className="user-profile-form-footer"><span>Email addresses are managed by your administrator.</span><button className="primary-button" type="submit" disabled={isSavingProfile || !displayName.trim()}><Save size={14} />{isSavingProfile ? "Saving…" : "Save profile"}</button></div>
        </form>
      </section>

      <section className="panel user-profile-card" aria-labelledby="profile-sign-in-title">
        <div className="user-profile-card-heading"><span className="user-profile-icon"><ShieldCheck size={17} /></span><div><h2 id="profile-sign-in-title">Sign-in methods</h2><p>Connect a provider or add a password so you can choose how to sign in.</p></div></div>
        {accountMethodsError && <div className="settings-alert settings-alert-error" role="alert">{accountMethodsError}{!accountMethods && <button type="button" className="quiet-button" onClick={() => setAccountMethodsRefresh((value) => value + 1)}>Try again</button>}</div>}
        {accountMethods ? <>
          <div className="profile-sign-in-methods">
            <div className="profile-sign-in-method"><span className="profile-provider-mark profile-provider-mark-email">@</span><span className="profile-sign-in-method-copy"><strong>Email and password</strong><small>{accountMethods.passwordEnabled ? user.email : "No password set for this account"}</small></span><span className={"profile-method-status " + (accountMethods.passwordEnabled ? "is-connected" : "")}>{accountMethods.passwordEnabled ? "Available" : "Not set"}</span></div>
            {[...new Set([...accountMethods.availableProviders, ...accountMethods.linkedProviders])].map((provider) => {
              const supported = provider === "google" || provider === "microsoft" || provider === "apple";
              if (!supported) return null;
              const providerName = provider === "google" ? "Google" : provider === "microsoft" ? "Microsoft" : "Apple";
              const linked = accountMethods.linkedProviders.includes(provider);
              return <div className="profile-sign-in-method" key={provider}><span className={`profile-provider-mark profile-provider-mark-${provider}`} aria-hidden="true">{provider === "google" ? "G" : provider === "microsoft" ? <i><b /><b /><b /><b /></i> : <Apple size={18} />}</span><span className="profile-sign-in-method-copy"><strong>{providerName}</strong><small>{linked ? "Connected to this account" : "Use this account to sign in"}</small></span>{linked ? <><span className="profile-method-status is-connected">Connected</span><button type="button" className="quiet-button profile-method-action" disabled={Boolean(isChangingMethod)} onClick={() => void disconnectProvider(provider)}>{isChangingMethod === provider ? <LoaderCircle size={14} className="auth-spinner" /> : <Unlink size={14} />}Disconnect</button></> : <button type="button" className="quiet-button profile-method-action" disabled={Boolean(isChangingMethod)} onClick={() => connectProvider(provider)}><Link2 size={14} />Connect</button>}</div>;
            })}
          </div>
          {accountMethods.availableProviders.length === 0 && <p className="user-profile-method-help">Google, Microsoft, and Apple sign-in are not configured by this server administrator.</p>}
        </> : !accountMethodsError && <p className="user-profile-method-help">Loading your sign-in methods…</p>}
      </section>

      <section className="panel user-profile-card" aria-labelledby="profile-password-title">
        <div className="user-profile-card-heading"><span className="user-profile-icon user-profile-icon-violet"><KeyRound size={17} /></span><div><h2 id="profile-password-title">{accountMethods?.passwordEnabled ? "Change password" : "Add a password"}</h2><p>{accountMethods?.passwordEnabled ? "Use your current password to choose a new one." : "Create an email and password sign-in for this account."}</p></div></div>
        {passwordError && <div className="settings-alert settings-alert-error" role="alert">{passwordError}</div>}
        {passwordMessage && <div className="settings-alert settings-alert-success" role="status"><Check size={14} />{passwordMessage}</div>}
        <form className="user-profile-form user-profile-password-form" onSubmit={(event) => void savePassword(event)}>
          {accountMethods?.passwordEnabled && <label className="form-field"><span>Current password <b>*</b></span><input type="password" required autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>}
          <div className="user-profile-password-grid"><label className="form-field"><span>New password <b>*</b></span><input type="password" required minLength={12} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label><label className="form-field"><span>Confirm new password <b>*</b></span><input type="password" required minLength={12} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label></div>
          <div className="user-profile-form-footer"><span>At least 12 characters, with three character types.</span><button className="primary-button" type="submit" disabled={isSavingPassword || !accountMethods || (accountMethods.passwordEnabled && !currentPassword) || !newPassword || !confirmPassword}><KeyRound size={14} />{isSavingPassword ? "Updating…" : accountMethods?.passwordEnabled ? "Update password" : "Add password"}</button></div>
        </form>
      </section>
    </>}
  </div>;
}
