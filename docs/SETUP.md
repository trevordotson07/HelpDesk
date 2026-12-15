# Set up HelpDesk

This guide walks through installing HelpDesk on one server and letting people use it from their browsers. The server can be a small office computer or a Linux server. The setup wizard guides you through the first start; you do not install HelpDesk separately on every user's computer.

## Before you begin

You will need:

- A computer that can stay on while people need HelpDesk. Ticket data and uploaded files are stored on this computer.
- A network connection. The first start downloads the database image and builds the HelpDesk containers.
- A compatible Docker Compose runtime. The setup wizard checks for one and offers installation guidance if it is missing.
- Permission to install the runtime or change firewall settings, if your computer requires it.

Docker Desktop is optional. The setup app can download and open its official installer on supported macOS and Windows computers; you complete the installation and start Docker Desktop yourself. On Linux, the wizard links to the Docker Engine and Compose instructions for your distribution. Review the runtime's own terms and requirements before installing it.

The server and its users connect differently:

- **Server:** runs the HelpDesk containers and stores the database and attachments.
- **Users:** open the HelpDesk web address in a browser. They do not need Docker.
- **Local network:** keeps HelpDesk available to devices on your network without a public domain.
- **Public domain:** optional. Set it up later with an HTTPS reverse proxy; the setup wizard does not expose the app to the internet.

## 1. Download the right package

Open [GitHub Releases](https://github.com/trevordotson07/HelpDesk/releases) and choose the package that matches both the server's operating system and processor. The version number in the filename changes with each release.

| Server computer | Processor shown by the system | Choose |
| --- | --- | --- |
| Mac with Apple silicon (M-series) | ARM64 | `darwin-arm64` |
| Mac with Intel processor | Intel | `darwin-amd64` |
| Linux PC or server | `x86_64` | `linux-amd64` |
| Linux ARM computer | `aarch64` or ARM64 | `linux-arm64` |
| Windows PC | x64-based processor | `windows-amd64` |
| Windows on ARM | ARM64-based processor | `windows-arm64` |

Windows deployment has not been tested; development has been done on macOS.

The macOS and Linux downloads are `.tar.gz` files. Windows downloads are `.zip` files. If you are not sure which processor your server has, check **About This Mac** on macOS, **Settings → System → About** on Windows, or run `uname -m` on Linux (`x86_64` means amd64; `aarch64` means arm64).

Each archive contains the setup launcher, the Compose file, and the application files needed to build HelpDesk. Extract the complete folder and leave its contents together. Do not move only the launcher to another folder.

## 2. Extract the package

Choose a stable folder on the computer that will host HelpDesk, rather than a temporary folder that may be cleared later.

- **macOS:** double-click the downloaded `.tar.gz` file in Finder, or extract it with Archive Utility. Open Terminal, change to the extracted folder, and run `./helpdesk-setup`.
- **Linux:** extract the `.tar.gz`, open a terminal in the extracted folder, and run `./helpdesk-setup`.
- **Windows:** right-click the `.zip` file, choose **Extract All**, open the extracted folder, and run `helpdesk-setup.exe`.

The setup launcher opens a small setup page in a browser on the server. Keep the launcher running until HelpDesk has started and the first administrator has been created. The setup page itself only accepts local connections; do not publish or forward its port.

### Setting up a headless Linux server over SSH

The setup page runs on the server's loopback address. If the server has no desktop browser, start the launcher from an SSH session and use a second SSH tunnel from your own computer:

1. In the server's SSH session, go to the extracted folder and run `./helpdesk-setup`.
2. Note the address printed in the terminal. For example, it might be `http://127.0.0.1:49152`.
3. On your computer, open a second terminal and forward that server port. Replace the example username, server address, and port with your own values:

   ```sh
   ssh -L 58080:127.0.0.1:49152 username@192.168.1.25
   ```

4. Keep both terminal sessions open and browse to `http://127.0.0.1:58080` on your computer. The tunnel carries the setup page over SSH without making it available to other network users.

If you are not comfortable using SSH tunnels, use the manual Docker Compose instructions below or run the setup launcher on a computer with a browser.

## 3. Check Docker Compose

The setup page checks whether a compatible runtime is ready.

- **macOS or Windows:** if Docker Desktop is missing, use the wizard's download option, finish the official installer, launch Docker Desktop, and wait until its engine is running. Return to the setup page and check again.
- **Linux:** follow the link to install Docker Engine and the Compose plugin for your distribution. The setup app does not run privileged package installation commands. After installation, start the Docker service if needed, then check again.
- **Already installed:** make sure Docker is running and Compose is available. The wizard will continue once it detects a compatible runtime.

## 4. Choose the address your team will use

The setup page asks for an address and web port. The default port is `8080`.

- To use HelpDesk only from the server computer, `http://localhost:8080` is enough.
- To let people on your local network connect, enter the server's LAN address, for example `http://192.168.1.25:8080`.
- If you plan to use a public domain, start with the LAN address. Configure the domain and HTTPS reverse proxy after the first setup using the [Nginx Proxy Manager guide](NGINX_PROXY_MANAGER.md).

The address should match the way people will reach the app. `localhost` means “this computer,” so it will not work when typed on a different user's computer. If another program already uses port `8080`, choose an unused port such as `8081` and use that port in the address too.

## 5. Start HelpDesk

Choose **Install and start HelpDesk** in the setup page. The first start can take several minutes while Docker downloads PostgreSQL and builds the web app and API. Leave the page open so it can show progress. If it reports an error, use **View recent output** and see [Troubleshooting](#troubleshooting).

When the app is ready, the wizard shows the HelpDesk address and a one-time **setup token**. You can close the setup launcher after the first administrator is created; the HelpDesk containers continue running separately.

## 6. Create the first administrator

1. Open the HelpDesk address shown by the setup page.
2. Choose the first-administrator setup option.
3. Enter the one-time setup token from the wizard.
4. Create your administrator account with a strong password and sign in.

Keep the setup token private. The launcher also stores it as `SETUP_TOKEN` in the `.env` file in the installation folder, in case you need to retrieve it before first-admin setup is complete. Do not post the token or `.env` file in a public issue or chat.

After signing in, use **Admin Workspace → People & roles** to add or invite people. In **Settings**, an administrator can choose whether new requesters join by invitation or by an allowed email domain.

## 7. Connect from other computers

On a computer on the same network, open the server's LAN address, for example `http://192.168.1.25:8080`. To find the server's address, check the active network connection in its system settings; on Linux, `hostname -I` can show local addresses, and on Windows, `ipconfig` shows the active adapter's IPv4 address.

If the page does not open from another computer:

1. Confirm the server and user's computer are on the same network.
2. Use the server's LAN IP instead of `localhost`.
3. Allow the chosen HelpDesk port through the server firewall for trusted local devices.
4. Keep port `8080` private to your network. Do not create a router rule that forwards it directly from the internet.

To make HelpDesk available outside the local network, configure HTTPS through a reverse proxy such as Nginx Proxy Manager. See [Nginx Proxy Manager and HTTPS](NGINX_PROXY_MANAGER.md). This is optional.

## Optional: send email notifications

HelpDesk can send email through an SMTP server. Email delivery is off until an SMTP server is configured. In the installation folder, edit `.env` and set the values supplied by your email provider:

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USERNAME=helpdesk@example.com
SMTP_PASSWORD=replace-with-an-app-password
SMTP_FROM=HelpDesk <helpdesk@example.com>
```

Use the SMTP provider's settings for the secure connection method and port. Save `.env`, then open a terminal in the installation folder and run:

```sh
docker compose up -d
```

After the services restart, an administrator can choose which ticket events send email in **Admin Workspace → Settings → Email notifications**. Treat SMTP credentials in `.env` as secrets.

## Optional: review requests from a support mailbox

To receive requests by email, configure a dedicated mailbox in the setup app's **Incoming mailbox** section. HelpDesk supports Gmail with an app password, a generic TLS IMAP mailbox, or Microsoft 365 through Graph. The wizard stores the credentials in the installation's private `.env` file; after saving, choose **Start HelpDesk** to apply the configuration.

Messages go to **Admin Workspace → Settings → Incoming mailbox** for review. HelpDesk does not create tickets directly from incoming mail. Administrators can inspect supported attachments, confirm the sender, then create a request or add a reply to a ticket the sender can access. Because the From address can be forged, verify the sender independently before accepting a message. See the [inbound email guide](INBOUND_EMAIL.md) for provider setup and Microsoft mailbox permissions.

Administrators can see mailbox polling, delivery, database, and scheduled backup status in **Admin Workspace → Settings → Server operations**. This is an operational summary, not a substitute for keeping backups somewhere separate from the server and periodically testing a restore.

## Optional: install without the guided setup app

The release package also supports Docker Compose directly. Use this if you prefer to edit the server configuration yourself.

1. Extract the complete package and open a terminal or PowerShell window in the folder containing `compose.yaml`.
2. Copy the sample environment file:

   **macOS and Linux**

   ```sh
   cp .env.production.example .env
   ```

   **Windows PowerShell**

   ```powershell
   Copy-Item .env.production.example .env
   ```

3. Open `.env` in a text editor. Replace `POSTGRES_PASSWORD` and `SETUP_TOKEN` with different random 64-character hexadecimal values. Generate a value with `openssl rand -hex 32` on macOS or Linux. Generate one in PowerShell with:

   ```powershell
   $bytes = New-Object byte[] 32
   $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
   $rng.GetBytes($bytes)
   [System.BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
   $rng.Dispose()
   ```

   Run the generator twice so the database password and setup token are different. Never use the example placeholder values as real secrets.

4. Set `APP_BASE_URL` to the address users will open, such as `http://192.168.1.25:8080`. The default web port is `8080` and the default bind address allows local-network access; restrict it with your firewall.
5. Start HelpDesk:

   ```sh
   docker compose up --build -d
   ```

6. Check that the services are running with `docker compose ps`. Open `APP_BASE_URL` in a browser and enter the `SETUP_TOKEN` value from `.env` to create the first administrator.

These commands also work in PowerShell when Docker Compose is installed. Keep `.env` private. For optional public HTTPS access, follow the [reverse proxy guide](NGINX_PROXY_MANAGER.md).

## Everyday operations and data

The server must remain on and its Docker runtime must be running for people to use HelpDesk. After a restart, Docker can start the containers again automatically. The setup launcher does not need to stay open after setup.

From the installation folder, you can inspect services and recent logs with:

```sh
docker compose ps
docker compose logs --tail=100 api web database
```

`docker compose stop` stops the services but keeps their data; `docker compose start` starts them again. `docker compose down` removes the containers but keeps the database and attachment volumes. **Do not add `-v` to `docker compose down` unless you intend to permanently delete those volumes and their data.**

Before maintenance or an upgrade, back up both the database and attachments and keep the matching `.env` file secure. Follow the [backup and restore guide](BACKUP_RESTORE.md).

## Troubleshooting

| What you see | What to try |
| --- | --- |
| Setup says Docker Compose is not ready | Start Docker Desktop and wait for its engine, or install/start Docker Engine and the Compose plugin on Linux. Return to the setup page and check again. |
| The app cannot use port `8080` | Choose a different unused port in the setup page and use the same port in the app address. |
| HelpDesk opens on the server but not on another device | Use the server's LAN IP, confirm both devices are on the same network, and allow the HelpDesk port through the server firewall for local traffic. |
| The app is still starting | Wait for the containers to become healthy. The first start builds images and can take several minutes. |
| The setup token is not accepted | Use the token from the setup page or the `SETUP_TOKEN` line in the install folder's `.env` file. Check that you are opening the same installation that started the app. |
| A service exits or stays unhealthy | In the installation folder, run `docker compose ps` and `docker compose logs --tail=100 api web database`. Review the recent output for the service that failed. |
| Email notifications do not arrive | Check the SMTP host, port, secure-connection setting, username, password, and sender address in `.env`, then restart the services and check the notification event settings in Admin Workspace. |

If the problem continues, open an [issue on GitHub](https://github.com/trevordotson07/HelpDesk/issues). Remove passwords, setup tokens, email credentials, and private ticket information before sharing logs.

## Related guides

- [Nginx Proxy Manager and HTTPS](NGINX_PROXY_MANAGER.md)
- [Back up and restore tickets and attachments](BACKUP_RESTORE.md)
- [Security policy](../SECURITY.md)

## In-app guidance and release alerts

The setup launcher includes **Walk me through setup**. After signing in, users can take or skip a workspace tutorial and replay it from the Help center. Product guides include screenshots and are available without an internet connection.

Administrators can review **Settings → Updates** for GitHub release checks. Stable releases are selected by default. Enable the beta channel to include prereleases and optionally enable email alerts after configuring SMTP. The server needs outbound HTTPS access to GitHub. Back up the database, attachments and matching configuration before upgrading. Follow the release's installation instructions to apply an update manually.
