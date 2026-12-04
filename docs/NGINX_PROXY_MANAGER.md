# Optional: Nginx Proxy Manager

HelpDesk works on a private LAN without a domain, Nginx Proxy Manager (NPM), or public internet access. NPM is a separate product; the HelpDesk setup app does not install or configure it.

## Choose how users will connect

For LAN-only access, keep the HelpDesk address private and do not forward router ports. NPM is optional.

For a public domain, use a domain you control and point its DNS record to the network's public IP address. Forward TCP ports 80 and 443 from the router to the machine running NPM. NPM's [official guide](https://nginxproxymanager.com/guide/) describes this network setup. Certificate validation and reachability depend on your DNS and certificate method.

Before continuing:

- Confirm HelpDesk opens at `http://SERVER-LAN-IP:8080` from another LAN device.
- Make sure the NPM host can reach the HelpDesk server over the LAN.
- Do not expose HelpDesk port 8080 directly to the internet. If the server firewall is enabled, allow that port only from the LAN or the NPM host.

## Add the proxy host

1. In NPM, create a **Proxy Host** for `helpdesk.example.org`.
2. Set **Scheme** to `http`, **Forward Hostname / IP** to the HelpDesk server's LAN IP, and **Forward Port** to `8080`. TLS ends at NPM; NPM forwards requests to HelpDesk over the local network.
3. In the **SSL** tab, request or select a certificate for the hostname and enable **Force SSL**.
4. In **Advanced**, allow the HelpDesk upload request size:

   ```nginx
   client_max_body_size 55m;
   ```

   The bundled HelpDesk web proxy also allows up to 55 MB per request. The API defaults to 10 MiB per file and five files per upload. If you change `ATTACHMENT_MAX_BYTES` or the upload count in a custom build, set NPM's limit high enough for the full request plus multipart overhead.

## Set the public URL and proxy trust

In the HelpDesk installation folder, set the proxy and cookie values in `.env`:

```dotenv
TRUSTED_ORIGINS=https://helpdesk.example.org
SESSION_COOKIE_SECURE=true
TRUST_PROXY_HOPS=2
```

`TRUST_PROXY_HOPS=2` matches this path: NPM → HelpDesk web proxy → API. If the proxy layout changes, set it to the number of trusted proxy hops in that path. `TRUSTED_ORIGINS` accepts comma-separated origins; add any additional HTTPS hostnames users will use.

Set the organization's **Application address** to `https://helpdesk.example.org` in **Admin Workspace → Settings**. `APP_BASE_URL` in `.env` provides the initial fallback before an organization address has been saved; an existing saved address takes precedence.

After changing `.env`, restart HelpDesk from its installation folder with the same Compose project name used to start it:

```sh
docker compose up -d
```

If you started Compose with `-p PROJECT`, include that same `-p PROJECT` here. With `SESSION_COOKIE_SECURE=true`, sign in using HTTPS. An HTTP LAN IP will not carry the secure session cookie. To keep simple LAN access, configure local DNS so the same HTTPS hostname resolves to the internal server address. If you use a different internal HTTPS hostname, add that origin to `TRUSTED_ORIGINS` and configure a matching certificate and proxy host.

## Verify access

- Open `https://helpdesk.example.org` and confirm the browser reports a valid certificate.
- Sign in using that HTTPS hostname and confirm HelpDesk loads its ticket workspace.
- If attachments are used, upload and download a file within the configured limits.
- From outside the LAN, confirm only ports 80 and 443 reach NPM; port 8080 should remain private.

NPM has its own setup, account security, backup, and upgrade requirements. Keep it updated and follow its official documentation for certificate and proxy management.
