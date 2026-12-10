# Google, Microsoft, and Apple sign-in

External sign-in is optional. Local email and password sign-in continues to work when no provider is configured. Provider credentials stay in the server's `.env` file; they are not stored in HelpDesk's database or sent to the browser.

## Before you begin

Set `APP_BASE_URL` to the exact address people use to open HelpDesk. Use HTTPS for a public domain. The address must match the host used during the provider login, including its scheme and port.

When serving HelpDesk through HTTPS, also set `SESSION_COOKIE_SECURE=true` in `.env` before restarting the stack.

Register these callback addresses in the provider app. Replace the example host with your `APP_BASE_URL`:

```text
https://helpdesk.example.org/api/auth/oidc/google/callback
https://helpdesk.example.org/api/auth/oidc/microsoft/callback
https://helpdesk.example.org/api/auth/oidc/apple/callback
```

Only register callback addresses for providers you enable. Local development can use `http://localhost:5173` for Google and Microsoft. Apple requires a registered HTTPS domain; it does not accept localhost or a raw IP address for a web callback.

## Google

1. Create an OAuth client in Google Cloud Console and choose **Web application**.
2. Add your HelpDesk origin to **Authorized JavaScript origins**.
3. Add `APP_BASE_URL/api/auth/oidc/google/callback` to **Authorized redirect URIs**.
4. Copy the client ID and client secret into the server's `.env` file:

   ```dotenv
   GOOGLE_CLIENT_ID=your-client-id
   GOOGLE_CLIENT_SECRET=your-client-secret
   ```

Google sign-in can create a requester account only when self-sign-up is enabled, the email domain is allowed, and Google asserts that the email is verified. If an account already exists with that email, HelpDesk will not merge it automatically. Sign in to the existing account and connect Google from **My profile**.

## Microsoft

1. Register an app in Microsoft Entra ID.
2. Select the account audience that matches your organization. HelpDesk currently supports a **single tenant** Entra app.
3. Add a **Web** redirect URI: `APP_BASE_URL/api/auth/oidc/microsoft/callback`.
4. Create a client secret and copy the application (client) ID, secret value, and directory (tenant) ID into `.env`:

   ```dotenv
   MICROSOFT_CLIENT_ID=your-application-client-id
   MICROSOFT_CLIENT_SECRET=your-client-secret-value
   MICROSOFT_TENANT_ID=your-directory-tenant-guid
   ```

Use the secret **value**, not its identifier. Keep it private and rotate it if exposed. The tenant ID must be the GUID shown in the Entra app's Overview page. Multi-tenant `common` and `organizations` endpoints are not supported by this single-tenant setup.

For accounts already in HelpDesk, sign in with the current method and connect Microsoft from **My profile**. HelpDesk does not use a provider email address to silently attach an identity to an existing account. New provider-only account creation requires a verified email claim and the organization's allowed-domain self-sign-up policy. Microsoft may not return a verified email claim; in that case, create or invite the account using the organization's normal account process, sign in, then connect Microsoft from **My profile**.

## Apple

Apple sign-in requires an Apple Developer account and a public HTTPS domain for HelpDesk.

1. In Apple Developer, enable **Sign in with Apple** for a primary App ID.
2. Create a **Services ID** for the web app and associate it with that App ID.
3. Configure the domain and return URL. The return URL is `APP_BASE_URL/api/auth/oidc/apple/callback` and must match exactly.
4. Create a Sign in with Apple private key. Record its **Key ID** and your Apple Developer **Team ID**.
5. Set `APP_BASE_URL` to the registered HTTPS address and `SESSION_COOKIE_SECURE=true` in `.env`.
6. Base64-encode the downloaded `.p8` key and add the four values to `.env`:

   macOS:

   ```sh
   base64 -i AuthKey_ABC123DEFG.p8 | tr -d '\n'
   ```

   Linux:

   ```sh
   base64 -w0 AuthKey_ABC123DEFG.p8
   ```

   Windows PowerShell:

   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("AuthKey_ABC123DEFG.p8"))
   ```

   Copy the command's output into `APPLE_PRIVATE_KEY_BASE64`. Configure the remaining values:

   ```dotenv
   APPLE_SERVICES_ID=com.example.helpdesk.web
   APPLE_TEAM_ID=ABC123DEFG
   APPLE_KEY_ID=ZYX987WXYZ
   APPLE_PRIVATE_KEY_BASE64=base64-encoded-private-key
   ```

The app creates a short-lived Apple client-secret JWT on the server for each sign-in exchange. Keep the `.p8` key private, do not commit it, and revoke it in Apple Developer if it is exposed. The signing key can be rotated by updating `.env` and restarting the stack.

Apple requires a form-post callback when requesting email. HelpDesk validates the callback with its OIDC transaction state, nonce, and secure short-lived transaction cookie. Apple email addresses can use Apple's private relay; an allowed-domain sign-up policy must permit the address's domain, and outbound mail to relay addresses may require registering the sender domain with Apple's Private Email Relay service.

HelpDesk never merges accounts by email. An existing user can sign in with their current method and connect Apple from **My profile → Sign-in methods**; new Apple-only requester accounts are created only when Apple returns a verified email and the organization's allowed-domain self-sign-up policy permits it.

## Start or update HelpDesk

After editing `.env`, restart the stack from its Compose directory:

```sh
docker compose up -d --build
```

The configured provider buttons then appear on the sign-in page. To change provider credentials, update `.env` and restart the stack. Existing accounts can connect or disconnect providers from **My profile → Sign-in methods**.

## Account linking and passwords

- A person can connect any configured provider to an existing HelpDesk account while signed in.
- A person with a provider-only account can add a HelpDesk password from **My profile**.
- Disconnecting a provider is blocked if it would remove the account's last sign-in method.
- Provider identities are matched by their verified issuer and stable subject identifier, not by email.
- HelpDesk requests sign-in identity claims only and does not retain provider access or refresh tokens.
