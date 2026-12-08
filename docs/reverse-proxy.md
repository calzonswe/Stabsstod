# Reverse proxy: HTTPS in front of Stabsstöd

Stabsstöd does not include its own HTTPS server. Your organisation's reverse proxy
(a "reverse proxy" is a program, for example nginx, that receives the browsers'
secure connections and passes them on to the app) provides HTTPS.

**Why this matters:** HTTPS is **required** for every computer other than the server
itself, for two reasons:

1. **Login.** The login cookie is marked "Secure". Browsers refuse to keep a Secure cookie
   that arrives over plain `http://` from any address other than `localhost`. Over plain
   HTTP from another computer the login seems to succeed, and the next click says you are
   not logged in. Opening the port with `BIND_ADDRESS=0.0.0.0` and browsing to
   `http://<server>:3000` therefore does not work.
2. **Offline mode.** Browsers refuse to run the "service worker" (the small program in the
   browser that keeps the app working without network) on plain `http://` pages, except
   on the machine itself (`localhost`). If the proxy is set up wrong, the app may look fine
   but offline mode silently does not work.

> **Honest note:** the example nginx file in `deploy/nginx/stabsstod.conf.example` was
> **not run against a real nginx** by the project team (the nginx image could not be
> downloaded without your consent). The app side was tested (see the last section).
> Please run the checks in "How to verify your proxy" once after setting it up.

## The five requirements

Your proxy must do all five. The binding list is also in `docs/decisions.md`.

1. **HTTPS with a certificate the devices trust.** Without trust, the browser warns and
   the service worker is refused, so offline mode is off. See "Certificates" below.
2. **No buffering of `/api/events`, and a long read timeout (1 hour or more).** This is the
   live-updates channel: one connection per open screen that stays open all day. A
   proxy that collects ("buffers") the answer before passing it on makes live updates
   arrive late or not at all. The app also sends the header `X-Accel-Buffering: no`,
   which nginx obeys, but set it in the proxy as well.
3. **Pass on the client address** (`X-Forwarded-For`) and the protocol
   (`X-Forwarded-Proto`). Otherwise the app thinks everybody comes from the proxy, and the
   login lockout (5 wrong passwords per minute) would lock out everybody at once, or the
   audit log would show only the proxy's address. Then set `TRUST_PROXY=1` (below).
4. **Allow request bodies of at least `MAX_UPLOAD_MB`** (default 25 MB), for photo and
   file uploads. In nginx this is `client_max_body_size`. The example uses 30 MB.
5. **Do not cache `/sw.js` or `/index.html` for long.** If a device keeps an old copy,
   it keeps running an old app after an update. The app already sends
   `Cache-Control: no-cache` for these files, so the simplest rule is: do not add any
   caching in the proxy at all.

## Certificates

| Option | Good | Watch out for |
| --- | --- | --- |
| **Your organisation's internal CA, long validity (recommended)** | Works without internet. A certificate that lasts 2-5 years means no surprise expiry in the middle of an incident. | The CA's root certificate must be installed on every device (below), including private phones. |
| **Public certificate (for example Let's Encrypt with DNS challenge)** | Devices already trust it, nothing to install. | It must be renewed every 60-90 days and renewal needs internet. If renewal silently fails, offline mode and logins break on the expiry date. The name must exist in public DNS. |

If you think like an alarm engineer: the internal CA has fewer things that can fail on
the worst day. Put the certificate's expiry date in a calendar with a reminder.

### Installing the CA certificate on devices

Ask your IT department for the **root certificate file** (`.crt` or `.cer`; the public
part only, never the private key). Then:

- **Windows:** (needs administrator rights) double-click the file, choose "Install Certificate", "Local Machine",
  "Place all certificates in the following store", "Trusted Root Certification
  Authorities". Restart the browser.
- **macOS:** double-click the file (opens Keychain Access), add it to "System", open it,
  expand "Trust" and set "When using this certificate" to "Always Trust". Restart the browser.
- **iPhone / iPad:** open the file (for example from a mail or a web link), allow the
  profile download, install it under Settings, "Profile Downloaded". (The download must be started from Safari, not another app.) Then go to
  Settings, General, About, "Certificate Trust Settings" and switch the certificate on.
- **Android:** Settings, Security, "Encryption and credentials", "Install a
  certificate", "CA certificate", pick the file. (Menu names vary by phone. Android requires a screen lock (PIN) to be set. Chrome uses this list; Firefox on Android may ignore it.)
- **Linux (Chrome/Chromium use their own list):** in Chrome open
  `chrome://settings/certificates`, tab "Authorities", import. For the system:
  copy the file to `/usr/local/share/ca-certificates/` and run `sudo update-ca-certificates`.
- **Firefox** (computers): Settings, Privacy and Security, "View Certificates",
  "Authorities", import, tick "Trust this CA to identify websites".

Managed company devices usually get the root certificate automatically; check with IT first.

## Settings in `.env` on the Stabsstöd server

Open `.env` in the project folder and set:

```
# How many reverse proxies stand in front of the app. 1 = one proxy (the normal case).
# The app then trusts only the address that proxy saw, so nobody can fake their address.
# Only use this if nothing except the proxy can reach port 3000 (see BIND_ADDRESS
# below); otherwise others can connect directly and fake their address.
TRUST_PROXY=1

# Which network address the app listens on:
#   127.0.0.1   the proxy runs on the SAME machine (safest; nothing else can reach the app)
#   0.0.0.0     the proxy runs on ANOTHER machine; then also set TRUST_PROXY to the
#               proxy's IP address (see below). This is NOT a way to let browsers
#               connect directly: without HTTPS, login does not work.
BIND_ADDRESS=127.0.0.1
```

Other accepted values: `false` (people connect straight to the app; default), a
number such as `2` (two proxies in a chain), or a list of proxy addresses such as
`10.0.0.5,192.168.1.0/24`. `true` also works but is **discouraged**: it believes
whatever address the client claims, so it is only safe if the proxy overwrites the header.

**Read this:** `TRUST_PROXY=1` protects the client address (and so the login lockout)
**only while port 3000 can be reached by the proxy and nobody else.** Anyone who can
connect to port 3000 directly can claim any address they like. So keep
`BIND_ADDRESS=127.0.0.1` (proxy on the same machine).

**Firewall warning (Linux):** ports that Docker publishes bypass `ufw` and `firewalld`
rules. A rule that "blocks port 3000" may have no effect, and the port stays open to the
network. Do not rely on it. When the proxy is on another machine, use
`TRUST_PROXY=<the proxy's IP address>` (below): then a client that reaches port 3000
directly cannot fake its address, even if the port is open.

The strictest option, when the proxy's address never changes, is to list it:
`TRUST_PROXY=10.0.0.5`. Then the app believes the forwarded address only when the
connection really comes from that machine.

Apply the change with `docker compose up -d` in the project folder.

## Example nginx configuration

The file is `deploy/nginx/stabsstod.conf.example`. Copy it into nginx's configuration
folder (often `/etc/nginx/conf.d/stabsstod.conf`), then change the server name, the
two certificate paths, and, if nginx is on another machine, the address after `proxy_pass`.
Test the file and reload:

```
sudo nginx -t
sudo systemctl reload nginx
```

Using another proxy (Traefik, HAProxy, Apache)? Translate the five requirements above;
the nginx file shows what each one looks like.

## How to verify your proxy

Do this once after setup, and again after any proxy change. Replace `stabsstod.example.internal`
with your address.

**1. The certificate and the redirect (from a computer that trusts your CA):**

```
curl -I http://stabsstod.example.internal/
curl -I https://stabsstod.example.internal/
```

- First command: expect `301` and a `Location: https://...` line.
- Second command: expect `200`. If curl says "certificate problem", the computer does
  not trust your CA yet (requirement 1).

**2. Cache rules (requirement 5):**

```
curl -I https://stabsstod.example.internal/sw.js
curl -I https://stabsstod.example.internal/
```

Both must show `Cache-Control: no-cache`. If you see `max-age=` with a big number, the
proxy is adding its own caching: remove it.

**3. Live updates are not buffered (requirement 2).** Sign in in a browser and open an
incident. Then, in the browser's developer tools (press F12), open "Network" and click
the request named `events`. It must stay "pending" (never finishes) and its "EventStream"
tab must show a line every ~20 seconds. Quick check without a login: this command should
answer `401` immediately (not hang, not `502`/`504`):

```
curl -i https://stabsstod.example.internal/api/events?incidentId=x
```

**4. The client address (requirement 3):** make 6 wrong login attempts in a row with the
same username from one device. The 6th must say "too many login attempts" (429). Then try
the same username from a **second device**: it must still get "wrong password" (401), not
429. If the second device is also blocked, `TRUST_PROXY` is not set (`1`), or the proxy does
not send `X-Forwarded-For`. (Wait one minute for the block to expire.)

**5. Uploads (requirement 4):** attach a photo of about 20 MB to a log entry. If you see
"413 Request Entity Too Large", raise `client_max_body_size`.

**6. Offline mode on a real device:** open the app over `https://`, sign in, open
**Konto** (Account). Under "Offline-stöd" it must say **Offline-stöd: aktivt**. If it
says "inte tillgängligt", the reason is written under it, for example "Sidan är inte
HTTPS" (certificate or address problem). Finally, switch off the device's Wi-Fi, reload the
page: the app must still open.

**Checklist**

- [ ] `http://` redirects to `https://`
- [ ] No certificate warning on any device that will be used
- [ ] `/sw.js` and `/` show `Cache-Control: no-cache`
- [ ] `events` request stays open and delivers a heartbeat
- [ ] Second device not locked out by the first (TRUST_PROXY works)
- [ ] 20 MB upload works
- [ ] Konto page says "Offline-stöd: aktivt" on a phone and a computer
- [ ] Certificate expiry date is in a calendar

## What the project team did test

- The app's own behaviour with automated tests: with `TRUST_PROXY=true` two different
  `X-Forwarded-For` addresses get separate login lockout budgets; with `false` a faked
  header is ignored; `/sw.js`, `/index.html` and page navigations send `no-cache`;
  `/assets/*` sends `immutable`; the live-updates answer carries `X-Accel-Buffering: no`.
- Offline mode end to end in the browser test over `http://localhost` (which counts as a
  secure page): the service worker controls the page and the app works with the network cut.
- **Not tested:** the example nginx file against a real nginx, and a real internal CA.
