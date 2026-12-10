import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, Apple, Check, CheckCircle2, ClipboardCopy, LoaderCircle, Moon, ShieldCheck, Sun } from "lucide-react";
import { brandAccentStyles } from "./brand-accent.js";

export type AuthView = "loading" | "setup" | "setup-disabled" | "sign-in" | "change-password" | "accept-invitation" | "request-password-reset" | "reset-password" | "offline" | "workspace";

export type SignedInUser = {
  id: string;
  email: string;
  displayName: string;
  roles: string[];
  permissions?: string[];
  teamIds: string[];
  themePreference?: "organization" | "device" | "light" | "dark";
  avatarDataUrl?: string | null;
  mustChangePassword?: boolean;
};

type AuthScreenProps = {
  view: AuthView;
  darkMode: boolean;
  organizationName: string;
  logoUrl: string | null;
  brandColor: string | null;
  onToggleTheme: () => void;
  onAuthenticated: (user: SignedInUser) => void;
  onRetry: () => void;
  setupAvailable: boolean;
  invitationToken: string | null;
  passwordResetToken: string | null;
  onRequestPasswordReset: () => void;
  onGoToSignIn: () => void;
  notice?: string;
  initialMfaStage?: "verify" | "enroll" | null;
  onInitialMfaHandled?: () => void;
};

type PublicSignupPolicy = { enabled: boolean; allowedEmailDomains: string[] };
type MfaStage = "none" | "verify" | "enroll" | "recovery-codes";
type MfaEnrollment = { secret: string; uri: string };
type OidcProvider = "google" | "microsoft" | "apple";

function isOidcProvider(value: unknown): value is OidcProvider {
  return value === "google" || value === "microsoft" || value === "apple";
}

function oidcProviderLabel(provider: OidcProvider): string {
  return provider === "google" ? "Google" : provider === "microsoft" ? "Microsoft" : "Apple";
}

function responseMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const message = (payload as { message?: unknown }).message;
  if (typeof message === "string") return message;
  if (Array.isArray(message) && message.every((item) => typeof item === "string")) return message.join(" ");
  return null;
}

export function AuthScreen({ view, invitationToken, passwordResetToken, darkMode, organizationName: brandName, logoUrl, brandColor, onToggleTheme, onAuthenticated, onRetry, onRequestPasswordReset, onGoToSignIn, setupAvailable, notice, initialMfaStage, onInitialMfaHandled }: AuthScreenProps) {
  const [organizationName, setOrganizationName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [signupPolicy, setSignupPolicy] = useState<PublicSignupPolicy | null>(null);
  const [oidcProviders, setOidcProviders] = useState<OidcProvider[]>([]);
  const [signupMode, setSignupMode] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetRequested, setResetRequested] = useState(false);
  const [passwordResetComplete, setPasswordResetComplete] = useState(false);
  const [mfaStage, setMfaStage] = useState<MfaStage>("none");
  const [mfaEnrollment, setMfaEnrollment] = useState<MfaEnrollment | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaRecoveryMode, setMfaRecoveryMode] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [recoveryCodesCopied, setRecoveryCodesCopied] = useState(false);
  const isSetup = view === "setup" || view === "setup-disabled";
  const isSignup = view === "sign-in" && signupMode && signupPolicy?.enabled === true;
  const isPasswordChange = view === "change-password";
  const isInvitationAcceptance = view === "accept-invitation";
  const isPasswordResetRequest = view === "request-password-reset";
  const isPasswordReset = view === "reset-password";
  const isLoading = view === "loading";

  useEffect(() => {
    setError("");
    setResetRequested(false);
    setPasswordResetComplete(false);
    setMfaStage("none");
    setMfaEnrollment(null);
    setMfaCode("");
    setMfaRecoveryMode(false);
    setRecoveryCodes([]);
    setRecoveryCodesCopied(false);
  }, [view]);

  useEffect(() => {
    if (view !== "sign-in") {
      setOidcProviders([]);
      return;
    }
    let active = true;
    fetch("/api/auth/oidc/providers", { credentials: "same-origin" })
      .then(async (response) => response.ok ? response.json() as Promise<{ providers?: unknown }> : null)
      .then((payload) => {
        if (!active || !Array.isArray(payload?.providers)) return;
        setOidcProviders(payload.providers.filter(isOidcProvider));
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [view]);

  useEffect(() => {
    if (view !== "sign-in" || !initialMfaStage) return;
    if (initialMfaStage === "verify") {
      onInitialMfaHandled?.();
      setMfaStage("verify");
      setError("");
      return;
    }
    let active = true;
    setBusy(true);
    fetch("/api/auth/mfa/enroll", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
    })
      .then(async (response) => ({ response, payload: await response.json().catch(() => null) as MfaEnrollment | null }))
      .then(({ response, payload }) => {
        if (!active) return;
        if (!response.ok || !payload || typeof payload.secret !== "string" || typeof payload.uri !== "string") {
          setError(responseMessage(payload) ?? "Authenticator setup could not start. Ask an administrator to check the server settings.");
          return;
        }
        setMfaEnrollment(payload);
        setMfaCode("");
        setMfaStage("enroll");
      })
      .catch(() => { if (active) setError("Authenticator setup could not start. Check the server connection and try again."); })
      .finally(() => {
        if (!active) return;
        setBusy(false);
        onInitialMfaHandled?.();
      });
    return () => { active = false; };
  }, [initialMfaStage, onInitialMfaHandled, view]);

  useEffect(() => {
    if (view !== "sign-in") {
      setSignupMode(false);
      setSignupPolicy(null);
      return;
    }
    let active = true;
    fetch("/api/auth/registration-policy", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) return null;
        return response.json() as Promise<PublicSignupPolicy>;
      })
      .then((policy) => {
        if (!active || !policy || typeof policy.enabled !== "boolean" || !Array.isArray(policy.allowedEmailDomains)) return;
        setSignupPolicy(policy);
        if (!policy.enabled) setSignupMode(false);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [view]);

  function toggleSignupMode() {
    setSignupMode((current) => !current);
    setDisplayName("");
    setPassword("");
    setConfirmPassword("");
    setError("");
  }

  async function continueAfterAuthentication(payload: unknown) {
    const result = payload && typeof payload === "object" ? payload as {
      user?: SignedInUser;
      mfaRequired?: boolean;
      mfaSetupRequired?: boolean;
    } : {};
    if (result.mfaRequired) {
      setMfaCode("");
      setMfaRecoveryMode(false);
      setMfaStage("verify");
      return;
    }
    if (result.mfaSetupRequired) {
      const response = await fetch("/api/auth/mfa/enroll", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
      });
      const enrollment = await response.json().catch(() => null) as MfaEnrollment | null;
      if (!response.ok || !enrollment || typeof enrollment.secret !== "string" || typeof enrollment.uri !== "string") {
        setError(responseMessage(enrollment) ?? "Authenticator setup could not start. Ask an administrator to check the server settings.");
        return;
      }
      setMfaEnrollment(enrollment);
      setMfaCode("");
      setMfaStage("enroll");
      return;
    }
    if (!result.user?.id || !Array.isArray(result.user.roles)) {
      setError("HelpDesk returned an incomplete account response. Try again.");
      return;
    }
    onAuthenticated(result.user);
  }

  async function finishMfaSignIn(verifiedUser?: SignedInUser) {
    if (verifiedUser?.id) {
      setMfaStage("none");
      setMfaCode("");
      onAuthenticated(verifiedUser);
      return;
    }
    const response = await fetch("/api/auth/me", { credentials: "same-origin" });
    const payload = await response.json().catch(() => null) as { user?: SignedInUser } | null;
    if (!response.ok || !payload?.user?.id) {
      setError(responseMessage(payload) ?? "The verified session could not be loaded. Try signing in again.");
      return;
    }
    setMfaStage("none");
    setMfaCode("");
    onAuthenticated(payload.user);
  }

  async function signOutMfaFlow() {
    await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    setMfaStage("none");
    setMfaEnrollment(null);
    setMfaCode("");
    onGoToSignIn();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);

    try {
      if (mfaStage === "verify") {
        const response = await fetch("/api/auth/mfa/verify", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(mfaRecoveryMode ? { recoveryCode: mfaCode } : { code: mfaCode }),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          setError(responseMessage(payload) ?? "That code could not be verified. Try again.");
          return;
        }
        const verification = payload && typeof payload === "object" ? payload as { user?: SignedInUser } : {};
        await finishMfaSignIn(verification.user);
        return;
      }

      if (mfaStage === "enroll") {
        const response = await fetch("/api/auth/mfa/confirm", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: mfaCode }),
        });
        const payload = await response.json().catch(() => null) as { recoveryCodes?: string[] } | null;
        if (!response.ok || !Array.isArray(payload?.recoveryCodes)) {
          setError(responseMessage(payload) ?? "That code could not be verified. Check your authenticator’s current code and try again.");
          return;
        }
        setRecoveryCodes(payload.recoveryCodes);
        setMfaCode("");
        setMfaStage("recovery-codes");
        return;
      }

      if (isPasswordResetRequest) {
        const response = await fetch("/api/auth/request-password-reset", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email }),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          setError(responseMessage(payload) ?? "The request could not be completed. Try again.");
          return;
        }
        setResetRequested(true);
        return;
      }

      if (isPasswordReset) {
        if (!passwordResetToken) {
          setError("Open the complete password reset link from your email and try again.");
          return;
        }
        if (password !== confirmPassword) {
          setError("The new passwords do not match.");
          return;
        }
        const response = await fetch("/api/auth/reset-password", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: passwordResetToken, password }),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          setError(responseMessage(payload) ?? "This reset link could not be used. Request a new one and try again.");
          return;
        }
        setPassword("");
        setConfirmPassword("");
        setPasswordResetComplete(true);
        return;
      }

      if (isPasswordChange) {
        if (newPassword !== confirmPassword) {
          setError("The new passwords do not match.");
          return;
        }
        const response = await fetch("/api/auth/change-password", {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, currentPassword: password, newPassword }),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          setError(responseMessage(payload) ?? "Your password could not be changed. Try again.");
          return;
        }
        setPassword("");
        setNewPassword("");
        setConfirmPassword("");
        await continueAfterAuthentication(payload);
        return;
      }

      if ((isSetup || isSignup || isInvitationAcceptance) && password !== confirmPassword) {
        setError("The passwords do not match.");
        return;
      }

      if (isInvitationAcceptance && !invitationToken) {
        setError("Open the complete invitation link from your email and try again.");
        return;
      }

      const endpoint = isSetup ? "/api/setup/bootstrap" : isInvitationAcceptance ? "/api/auth/accept-invitation" : isSignup ? "/api/auth/sign-up" : "/api/auth/sign-in";
      const body = isSetup
        ? { organizationName, displayName, email, password, setupToken }
        : isInvitationAcceptance ? { token: invitationToken, password }
          : isSignup ? { displayName, email, password } : { email, password };
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setError(responseMessage(payload) ?? "HelpDesk couldn’t complete that request. Try again.");
        return;
      }

      await continueAfterAuthentication(payload);
    } catch {
      setError("HelpDesk couldn’t reach the server. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={"auth-page " + (darkMode ? "theme-dark" : "theme-light")} style={brandAccentStyles(brandColor)}>
      <header className="auth-topbar">
        <a className="auth-brand" href="/" aria-label={`${brandName} home`}>
          {logoUrl ? <img className="organization-logo" src={logoUrl} alt="" referrerPolicy="no-referrer" /> : <span className="brand-mark" aria-hidden="true" style={brandColor ? { outlineColor: brandColor } : undefined}><span /></span>}
          <span className="auth-brand-copy"><strong>{brandName}</strong><small>TECH TICKETING PLATFORM</small></span>
        </a>
        <button className="auth-theme-toggle" type="button" onClick={onToggleTheme} aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}>
          {darkMode ? <Sun size={16} strokeWidth={1.7} /> : <Moon size={16} strokeWidth={1.7} />}
        </button>
      </header>

      <main className="auth-main">
        <section className={"auth-card " + (isSetup || isSignup ? "auth-card-setup" : "")} aria-labelledby="auth-title">
          {mfaStage !== "none" ? (
            <>
              <div className="auth-card-heading">
                <span className="auth-kicker">{mfaStage === "verify" ? "ACCOUNT SECURITY" : "AUTHENTICATOR SETUP"}</span>
                <h1 id="auth-title">{mfaStage === "verify" ? "Verify your sign-in" : mfaStage === "enroll" ? "Protect your account" : "Save your recovery codes"}</h1>
                <p>{mfaStage === "verify" ? "Enter a current authenticator code to continue." : mfaStage === "enroll" ? "Your organization requires an authenticator for this role. Add it before opening your workspace." : "Each recovery code works once if you lose access to your authenticator."}</p>
              </div>

              {mfaStage === "enroll" && mfaEnrollment && <div className="auth-mfa-setup">
                <a className="auth-mfa-open-link" href={mfaEnrollment.uri}><ShieldCheck size={14} />Open authenticator app</a>
                <p>Or add an account manually with this setup key:</p>
                <code className="auth-mfa-secret">{mfaEnrollment.secret}</code>
                <small>Use a time-based code (TOTP) with a six-digit code that refreshes every 30 seconds.</small>
              </div>}

              {mfaStage === "recovery-codes" ? (
                <div className="auth-mfa-recovery">
                  <div className="auth-mfa-code-list">{recoveryCodes.map((code) => <code key={code}>{code}</code>)}</div>
                  <button className="auth-mfa-copy-button" type="button" onClick={() => {
                    void navigator.clipboard?.writeText(recoveryCodes.join("\n")).then(() => setRecoveryCodesCopied(true)).catch(() => setError("Copy was unavailable. Select and copy the codes manually."));
                  }}><ClipboardCopy size={14} />{recoveryCodesCopied ? "Copied" : "Copy recovery codes"}</button>
                  <p>These codes are shown only once. Store them somewhere private and separate from your device.</p>
                  {error && <div className="auth-alert" role="alert">{error}</div>}
                  <button className="auth-primary-button" type="button" disabled={busy} onClick={() => {
                    setBusy(true);
                    void finishMfaSignIn().finally(() => setBusy(false));
                  }}>{busy ? <><LoaderCircle size={15} className="auth-spinner" />Opening workspace…</> : <><Check size={15} />I saved these codes</>}</button>
                </div>
              ) : (
                <form className="auth-form auth-mfa-form" onSubmit={submit}>
                  <label className="auth-field">
                    <span>{mfaStage === "verify" && mfaRecoveryMode ? "Recovery code" : "Authenticator code"}</span>
                    <input
                      autoComplete="one-time-code"
                      autoFocus
                      inputMode={mfaStage === "verify" && mfaRecoveryMode ? "text" : "numeric"}
                      maxLength={mfaStage === "verify" && mfaRecoveryMode ? 32 : 6}
                      pattern={mfaStage === "verify" && mfaRecoveryMode ? undefined : "[0-9]{6}"}
                      required
                      value={mfaCode}
                      onChange={(event) => setMfaCode(event.target.value)}
                      placeholder={mfaStage === "verify" && mfaRecoveryMode ? "Enter a recovery code" : "000000"}
                    />
                  </label>
                  {error && <div className="auth-alert" role="alert">{error}</div>}
                  <button className="auth-primary-button" type="submit" disabled={busy}>
                    {busy ? <><LoaderCircle size={15} className="auth-spinner" />Working…</> : mfaStage === "verify" ? "Verify and continue" : "Confirm authenticator"}
                  </button>
                  {mfaStage === "verify" && <button className="auth-secondary-link" type="button" onClick={() => {
                    setMfaRecoveryMode((current) => !current);
                    setMfaCode("");
                    setError("");
                  }}>{mfaRecoveryMode ? "Use an authenticator code" : "Use a recovery code instead"}</button>}
                  <button className="auth-secondary-link" type="button" onClick={() => void signOutMfaFlow()}>Sign out</button>
                </form>
              )}
              {mfaStage !== "recovery-codes" && <p className="auth-card-footnote">Authenticator codes are verified by your organization’s HelpDesk server.</p>}
            </>
          ) : isLoading ? (
            <div className="auth-loading" role="status"><LoaderCircle size={20} className="auth-spinner" /><span>Preparing your workspace…</span></div>
          ) : view === "offline" ? (
            <div className="auth-message-state">
              <span className="auth-state-icon"><AlertCircle size={19} /></span>
              <h1 id="auth-title">HelpDesk is unavailable</h1>
              <p>We couldn’t connect to the app services. Check that the server and database are running, then try again.</p>
              <button className="auth-primary-button" type="button" onClick={onRetry}>Try again</button>
            </div>
          ) : (
            <>
              <div className="auth-card-heading">
                <span className="auth-kicker">{isSetup ? "FIRST-RUN SETUP" : isPasswordChange || isPasswordReset || isPasswordResetRequest ? "ACCOUNT SECURITY" : isInvitationAcceptance ? "ACCOUNT INVITATION" : isSignup ? "REQUESTER ACCOUNT" : "ORGANIZATION SIGN-IN"}</span>
                <h1 id="auth-title">{isSetup ? "Set up your help desk" : isPasswordChange ? "Set a new password" : isInvitationAcceptance ? "Accept your invitation" : isPasswordResetRequest ? "Reset your password" : isPasswordReset ? "Choose a new password" : isSignup ? "Create your account" : "Welcome back"}</h1>
                <p>{isSetup ? "Create your organization and its first administrator." : isPasswordChange ? "Your administrator provided a temporary password. Set a new one to continue." : isInvitationAcceptance ? "Choose a password to finish setting up your organization account." : isPasswordResetRequest ? "Enter your work email and we’ll send a secure reset link if an account matches." : isPasswordReset ? "Choose a new password for your organization account." : isSignup ? "Create a requester account with your organization email." : "Sign in with your organization account."}</p>
              </div>

              {(isSetup || isSignup || isInvitationAcceptance || isPasswordResetRequest || isPasswordReset) && <div className="auth-separator"><span>{isSetup ? "Organization details" : isInvitationAcceptance ? "Set your password" : isPasswordReset ? "New password" : isPasswordResetRequest ? "Work account" : "Requester details"}</span></div>}

              {resetRequested || passwordResetComplete ? (
                <div className="auth-message-state auth-reset-state" role="status">
                  <span className="auth-state-icon"><CheckCircle2 size={19} /></span>
                  <p>{passwordResetComplete ? "Your password has been updated. You can now sign in with it." : "If an active account matches that email and email delivery is configured, a reset link will arrive shortly. The link expires after one hour."}</p>
                  <button className="auth-primary-button" type="button" onClick={onGoToSignIn}>Return to sign in</button>
                </div>
              ) : (
                <form className="auth-form" onSubmit={submit}>
                  {isSetup && <label className="auth-field"><span>Organization name</span><input autoComplete="organization" maxLength={120} required value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} placeholder="e.g. Northstar Studio" /></label>}
                  {(isSetup || isSignup) && <label className="auth-field"><span>Your name</span><input autoComplete="name" maxLength={100} required value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Full name" /></label>}
                  {!(isPasswordChange || isInvitationAcceptance || isPasswordReset) && <>
                    {!isPasswordResetRequest && <div className={isSetup || isSignup ? "auth-separator" : "auth-separator auth-separator-signin"}><span>{isSetup ? "Administrator account" : isSignup ? "Sign-in details" : "Sign in with email"}</span></div>}
                    <label className="auth-field"><span>Work email</span><input autoComplete="email" type="email" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label>
                  </>}
                  {!isPasswordResetRequest && <label className="auth-field"><span>{isPasswordChange ? "Current or temporary password" : isSetup || isSignup || isInvitationAcceptance || isPasswordReset ? "Choose a password" : "Password"}</span><input autoComplete={isSetup || isSignup || isInvitationAcceptance || isPasswordReset ? "new-password" : "current-password"} type="password" minLength={isSetup || isSignup || isInvitationAcceptance || isPasswordReset ? 12 : undefined} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder={isSetup || isSignup || isInvitationAcceptance || isPasswordReset ? "12+ characters" : "Enter your password"} /></label>}
                  {(isSetup || isSignup || isInvitationAcceptance || isPasswordReset) && <p className="auth-helper auth-password-guidance">Use at least 12 characters and 3 of these: uppercase, lowercase, number, symbol.</p>}
                  {isPasswordChange && <>
                    <label className="auth-field"><span>New password</span><input autoComplete="new-password" type="password" minLength={12} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} placeholder="At least 12 characters" /></label>
                    <label className="auth-field"><span>Confirm new password</span><input autoComplete="new-password" type="password" minLength={12} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Enter it again" /></label>
                    <p className="auth-helper auth-password-guidance">Use at least 12 characters and 3 of these: uppercase, lowercase, number, symbol.</p>
                  </>}
                  {(isSetup || isSignup || isInvitationAcceptance || isPasswordReset) && <label className="auth-field"><span>Confirm password</span><input autoComplete="new-password" type="password" minLength={12} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Enter it again" /></label>}
                  {isSetup && <label className="auth-field"><span>Setup token</span><input autoComplete="off" required value={setupToken} onChange={(event) => setSetupToken(event.target.value)} placeholder="Provided by the setup app or administrator" /></label>}
                  {isSignup && <p className="auth-helper">Sign-up is available for {signupPolicy?.allowedEmailDomains.map((domain) => `@${domain}`).join(", ")}.</p>}
                  {isInvitationAcceptance && <p className="auth-helper">The invitation link is single-use and expires after seven days.</p>}
                  {isPasswordReset && <p className="auth-helper">This single-use link expires after one hour.</p>}
                  {view === "sign-in" && !isSignup && <button className="auth-inline-link" type="button" onClick={onRequestPasswordReset}>Forgot your password?</button>}
                  {view === "setup-disabled" && <div className="auth-alert" role="status">Initial setup is waiting for a random <code>SETUP_TOKEN</code> in the server environment.</div>}
                  {view === "sign-in" && notice && <div className="auth-alert" role="status">{notice}</div>}
                  {error && <div className="auth-alert" role="alert">{error}</div>}
                  <button className="auth-primary-button" type="submit" disabled={busy || (isSetup && !setupAvailable)}>
                    {busy ? <><LoaderCircle size={15} className="auth-spinner" />Working…</> : isSetup ? "Create organization" : isPasswordChange ? "Save new password" : isInvitationAcceptance ? "Accept invitation" : isPasswordResetRequest ? "Send reset link" : isPasswordReset ? "Update password" : isSignup ? "Create requester account" : "Sign in"}
                  </button>
                  {(isPasswordResetRequest || isPasswordReset) && <button className="auth-secondary-link" type="button" onClick={onGoToSignIn}>Back to sign in</button>}
                </form>
              )}
              {view === "sign-in" && !isSignup && oidcProviders.length > 0 && <div className="auth-oauth-options" aria-label="Other sign-in methods">
                <div className="auth-separator"><span>or continue with</span></div>
                {oidcProviders.map((provider) => <a className="auth-oauth-button" href={`/api/auth/oidc/${provider}/start`} key={provider}>
                  <span className={`auth-oauth-mark auth-oauth-mark-${provider}`} aria-hidden="true">{provider === "google" ? "G" : provider === "microsoft" ? <i><b /><b /><b /><b /></i> : <Apple size={17} />}</span>
                  <span>{provider === "apple" ? "Sign in with Apple" : `Continue with ${oidcProviderLabel(provider)}`}</span>
                </a>)}
              </div>}
              {view === "sign-in" && signupPolicy?.enabled && <div className="auth-signup-switch">
                <span>{isSignup ? "Already have an account?" : "Need an account?"}</span>
                <button type="button" onClick={toggleSignupMode}>{isSignup ? "Back to sign in" : "Create a requester account"}</button>
              </div>}
              <p className="auth-card-footnote">{isSetup ? "Your organization’s data stays on its own server." : isPasswordChange || isPasswordReset ? "Other sessions for this account are signed out after a password change." : isInvitationAcceptance ? "Your assigned workspace access is ready when you sign in." : isSignup ? "New accounts start with requester access." : "Access is managed by your organization."}</p>
            </>
          )}
        </section>
      </main>

    </div>
  );
}
