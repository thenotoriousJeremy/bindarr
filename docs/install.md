# Install

- [Docker](#docker)
- [Unraid](#unraid)
- [Prebuilt server binary](#prebuilt-server-binary)
- [Mobile apps](#mobile-apps)
- [From source](#from-source)

## Docker

```yaml
services:
  bindarr:
    image: ghcr.io/thenotoriousjeremy/bindarr:latest
    container_name: bindarr
    restart: unless-stopped
    ports:
      - "3001:3001"   # HTTP
      - "3443:3443"   # HTTPS
    environment:
      - TRUST_PROXY=1   # only behind a reverse proxy
    volumes:
      - bindarr-data:/app/database

volumes:
  bindarr-data:
```

```bash
docker compose up -d
```

Everything Bindarr keeps (database, backups, scan models and catalogs, uploaded art, TLS certificate) lives in the `bindarr-data` volume. To update, run `docker compose pull && docker compose up -d`.

### First sign-in

The first visit creates the `admin` account. It asks for a setup code, so nobody who finds a new server before you can claim it. The code is in the log while no account exists:

```bash
docker logs bindarr 2>&1 | grep SETUP
```

A restart makes a new code; set `SETUP_CODE` to choose your own. A browser on the same machine as the server doesn't need it, but through Docker's port mapping or a reverse proxy you do. A proxy on the same machine should pass on the address people use (`Host` or `X-Forwarded-For`), or Bindarr takes its visitors for the machine itself. Setting `DEFAULT_ADMIN_PASSWORD` creates the account at startup instead.

### Ports and HTTPS

| Port | Use it when |
| --- | --- |
| `3001` (HTTP) | A reverse proxy (Caddy, Traefik, Nginx Proxy Manager, Tailscale Serve) terminates TLS in front of Bindarr, or you browse on the host itself. |
| `3443` (HTTPS) | You have no proxy and want to use a phone. Browsers only allow the camera over HTTPS, so **scanning needs this** (or a proxy). |

Publish only the one you use. Behind a proxy, drop `3443` and set `TRUST_PROXY=1`.

The HTTPS certificate is self-signed, so each device warns once (**Advanced → Proceed**; on iOS, **Show Details → Visit this website**). To use your own, mount it and set `SSL_CERT_PATH` and `SSL_KEY_PATH`.

On the self-signed port the app runs without its offline mode (the service worker that keeps the last-loaded collection readable without a connection). Safari would register the worker but then send its requests without the certificate exception you accepted, so every request failed with "Load failed". With your own certificate or a reverse proxy, offline mode works as usual. Offline mode keeps the interface language in use, not all of them: switching to another one needs a connection.

### Image tags

| Tag | Points at |
| --- | --- |
| `latest` | The newest release. |
| `2.2`, `2.2.1` | A specific release. |
| `edge` | The newest `main` commit, including unreleased work. |
| `sha-<short>` | One exact commit. |

`GET /api/health` answers `200` without auth and backs the image's healthcheck.

## Unraid

[`unraid/bindarr.xml`](../unraid/bindarr.xml) is a Docker template for Unraid. To use it before it's in Community Applications, save it to `/boot/config/plugins/dockerMan/templates-user/my-bindarr.xml` on the server, then pick **Bindarr** under **Docker → Add Container → Template**. Data goes to `/mnt/user/appdata/bindarr`, and [First sign-in](#first-sign-in) applies as above (the setup code is in the container's log).

## Prebuilt server binary

Each [release](https://github.com/thenotoriousJeremy/bindarr/releases/latest) includes a self-contained server:

| OS | File | Run |
| --- | --- | --- |
| Windows | `Bindarr-Server-windows-x64.zip` | Unzip, then run `bindarr-server.exe`. |
| Linux | `Bindarr-Server-linux-x64.tar.gz` | `tar xzf`, then `chmod +x bindarr-server && ./bindarr-server`. |
| macOS (Apple Silicon) | `Bindarr-Server-macos-arm64.tar.gz` | `tar xzf`, then `chmod +x bindarr-server && ./bindarr-server`. |

Open `http://localhost:3001`. Settings go in `app/backend/.env` (copy `app/backend/.env.example`). HTTPS is off by default here; add `HTTPS_PORT=3443` to scan from a phone.

Data lives in `app/backend/database/` and the scan models in `app/backend/data/models/`. Keep both folders when you replace the binary with a newer release.

## Mobile apps

On Android, use the APK attached to each [release](https://github.com/thenotoriousJeremy/bindarr/releases/latest) (allow installing from unknown sources). To install from Google Play, email [testers@bindarr.dev](mailto:testers@bindarr.dev?subject=Android%20tester) with the address of your Google account. When you get a reply, [join the test](https://play.google.com/apps/testing/com.bindarr.app) with that account. The APK is for phones and tablets with ARM processors, so it does not install on an emulator or an Intel/AMD Chromebook. On an iPhone or iPad, install Apple's TestFlight app, then [join the test](https://testflight.apple.com/join/Jeb9vU7Q).

At sign-in, choose:

- **My server**: connect to a Bindarr server you run.
- **This device**: run Bindarr inside the app with no server. The collection stays on the phone, so export a full backup from Settings now and then; importing it on a server later moves the collection there. Share links, other accounts, trades with other users and notifications need a server. See [MOBILE.md](../MOBILE.md#device-mode-no-server).
- **Try the demo**: look around with sample cards, with no server and no collection of your own. It's deleted when you leave.

If your server's certificate comes from a private CA, install that CA on the phone first:

- **Android:** Settings → Security → Encryption & credentials → Install a certificate → CA certificate.
- **iOS:** install the profile, then turn on full trust for it under Settings → General → About → Certificate Trust Settings.

## From source

```bash
git clone https://github.com/thenotoriousJeremy/bindarr.git
cd bindarr
docker compose up -d   # the bundled docker-compose.yml builds the image
```

Or without Docker, with Node 22.12 or later (Node 24 recommended):

```bash
npm run install:all
npm run build:frontend
npm start
```

Native modules (`sqlite3`, `sharp`, `onnxruntime-node`) are built for the machine that installs them, so install on the machine that runs the server.
