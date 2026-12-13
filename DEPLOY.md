# Deploy online — Coolify on the VPS

The app runs as one Docker container: the API and the web app on port **4310**, with the SQLite database in **`/data`**.
Domains: **https://jjs-sy.com** (menu), **https://dashboard.jjs-sy.com** (staff), **https://portal.jjs-sy.com** (clients). See "Three addresses" below.

## 1. DNS

At the DNS provider for `jjs-sy.com` (Hostinger), add **A records** `@`, `dashboard`, `portal` → the VPS IP address, and keep `www` as a CNAME to `jjs-sy.com`.
Check them with `nslookup dashboard.jjs-sy.com` before going on.

## 2. Create the app in Coolify

1. **Projects → + New → Resource → Private Repository (with GitHub App)**. If GitHub is not connected yet, connect it under **Sources**. Pick this repository, branch `main`.
2. **Build Pack:** `Dockerfile`. **Ports Exposes:** `4310` (if Coolify shows `3000`, that works too: the app follows the PORT Coolify gives it).
3. **Domains:** `https://jjs-sy.com,https://www.jjs-sy.com,https://dashboard.jjs-sy.com,https://portal.jjs-sy.com`. Coolify gets the free SSL certificates by itself.
4. **Persistent Storage → + Add → Volume:** name `jjs-data`, destination path `/data`.
   **Do not skip this.** Without it, every redeploy wipes the database.
5. **Environment Variables**: one login for each role. Tick "Is Secret" for the passwords.

   ```
   JJS_ADMIN_USERNAME=jabal
   JJS_ADMIN_PASSWORD=<strong password>
   JJS_ADMIN_NAME=Jabal

   JJS_MANAGER_USERNAME=manager
   JJS_MANAGER_PASSWORD=<strong password>
   JJS_MANAGER_NAME=Manager

   JJS_MEMBER_USERNAME=member
   JJS_MEMBER_PASSWORD=<strong password>
   JJS_MEMBER_NAME=Member

   JJS_BUSINESS_NAME_AR=جي جيز ديلي شوب
   JJS_BUSINESS_NAME_EN=JJ's deli shop
   ```

   | Role | Can do |
   |---|---|
   | **Admin** | Everything, including users, roles, audit and settings |
   | **Manager** | Daily work and reports, but not users, roles or audit |
   | **Member** | Daily work only (orders, production, stock…) |

   Rules:
   - Usernames: 2–30 English letters, numbers, `.` `-` `_`, all different. Capital and small letters are the same.
   - Passwords: 6+ characters. Bad values stop the server with a clear message in the Coolify logs.
   - A user is created only if that username doesn't exist yet. **Changing a password here later does nothing.** Change it inside the app (Users page, or the user menu → Change password) or with the reset command below.
   - Leave a role's variables out to skip that role.
   - The Admin is created from these values, so a stranger who opens the site first cannot claim the setup page.
6. **Deploy.** When the status turns green (healthy), open https://dashboard.jjs-sy.com and log in.

Every `git push` to `main` redeploys automatically when the GitHub App is connected. If it doesn't, turn on **Auto Deploy** in the app settings.

## Install on a computer or phone

Open the site in **Chrome or Edge** and click **Install app**. The button is on the login page and in the top bar.
The JJ's icon then appears on the desktop and in the Start menu, and the app opens in its own window.
On iPhone: in Safari, tap **Share → Add to Home Screen**.

## Forgot a password / "username or password is wrong"

Usernames are not case-sensitive. To see who exists and set a new password, open Coolify → the app → **Terminal** and run:

```sh
node scripts/reset-password.mjs                    # lists all users
node scripts/reset-password.mjs jabal NewPass123   # sets a new password and logs that user out everywhere
```

## Client portal (clients order from their phone)

Clients sign in at **https://your-domain/portal**. Their login is separate from staff logins, so a client can never see staff screens.

- **Giving a client a login:** when you add a new client, keep **Give the client a login** ticked. A card then shows the username, password and link, with **Copy** and **Send on WhatsApp** buttons. For an existing client, open the client → **Client login** tab → **Create a login**.
- **The password is shown once.** If it is lost, open the client → **Client login** → **New password**. This also signs the client out on every phone. **Stop access** blocks the login without deleting anything.
- **Choosing the username and password yourself:** in the **Client login** tab, use **Set username & password** (or **Or choose them yourself** for a client with no login yet). A login whose password you chose works straight away, with no forced change. From the Coolify terminal it's one line, and the client is created if it doesn't exist:

  ```sh
  node scripts/client-login.mjs "Study Zone" studyzone studyzone123
  node scripts/client-login.mjs        # lists all client logins
  ```
- With a made-up password, the client chooses their own on first sign-in.
- **Clients who get their prices from you:** open the client → **Client login** → untick **Show prices in the portal**. That client then sees no prices at all. They send their list, it arrives in **Client requests** marked **💰 Needs prices**, you tap **Set prices** (it starts at the client's current price), and **Send prices to the client**. These prices are for that request only. The client gets a notification and a pop-up, taps **Approve & place order**, and the order is made at exactly those prices. If it can't be made right then (closed day, credit limit), the request waits in Client requests as **Client approved** with a **Place order** button. You can change the prices until the client answers.
- **Orders from clients:** a client's order is a *request*. Admin and Manager hear a chime and see it under the bell and in **Client requests**. **Accept** turns it into a normal invoice on the client's account (stock, balance and receipt as usual). **Decline** asks for a reason, which the client sees. Members do not get these requests.
- "Pay on delivery" orders are on the client's account too, marked 💵 on the invoice. Record the cash with **Record payment** when you collect it.
- To accept orders, the business day must be open and an active "On credit" payment method must exist (it does by default).
- On phones, clients can install the portal as an app: Chrome → **Add to Home screen**, or Safari → **Share → Add to Home Screen**.

## Backups

The app keeps 30 daily backups in `/data/backups` inside the volume. For copies off the server, use **Settings → Backups → download** in the app, or Coolify's volume backup.

## Moving the laptop's data to the server (optional)

To start online with the data already on the laptop instead of an empty system:

1. On the laptop: in the app, **Settings → Backups → Back up now**. Then take the newest file from `data/backups/`. It's a clean copy, safer than the live `jjs.db`.
2. Copy it to the VPS: `scp jjs-XXXX.db root@<VPS-IP>:/tmp/jjs.db`
3. On the VPS, put it where the app picks it up on its next start (the container name is in Coolify):
   `docker cp /tmp/jjs.db <container-name>:/data/restore.pending.db`
4. In Coolify, click **Restart**. The server swaps it in on startup and keeps the old database as a backup.

The laptop's users and passwords come along. The `JJS_ADMIN_*` variables are ignored then, because users already exist.

## Exchange rate API

The app reads USD to SYP from the Syrian exchange-rates API every 30 minutes. The address is already set; only the key is needed, and it never goes in the code. Do one of these:

- In the app: **Settings → Currency & rate → API key**, then **Save and check**.
- On the server: set the environment variable `JJS_FX_API_KEY`.

A manual rate overrides the API until it is cleared on the same screen.

## Three addresses: menu, dashboard, portal (jjs-sy.com)

One app serves all three. Each address opens its own part:

| Address | Opens |
|---|---|
| `https://jjs-sy.com` (and `www.`) | Public menu |
| `https://dashboard.jjs-sy.com` | Staff ERP |
| `https://portal.jjs-sy.com` | Client portal |

1. **DNS** (at the registrar or Cloudflare): A records `@`, `www`, `dashboard`, `portal` → the VPS IP. On Cloudflare keep them **DNS only** (grey cloud) until Coolify has the certificates.
2. **Coolify → the app → Domains:** `https://jjs-sy.com,https://www.jjs-sy.com,https://dashboard.jjs-sy.com,https://portal.jjs-sy.com`.
3. **Environment variables:**
   ```
   JJS_MENU_HOST=jjs-sy.com
   JJS_DASHBOARD_HOST=dashboard.jjs-sy.com
   JJS_PORTAL_HOST=portal.jjs-sy.com
   JJS_PUSH_SUBJECT=https://jjs-sy.com
   ```
4. **Redeploy.**
5. In the app: **Settings → Printing → Receipt link address** = `https://portal.jjs-sy.com`, and **Settings → Public menu** switched on.
6. Logins, installed app icons and notifications belong to an address: staff log in again on the dashboard address and reinstall the app there, clients do the same on the portal address and turn notifications on again.
