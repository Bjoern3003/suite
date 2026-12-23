# OpenKNX Suite

**English** · [Deutsch](README.de.md)

The OpenKNX Suite is a collection of programs for KNX and OpenKNX devices. You can use it as a program on your computer or as a Docker image.

## What is included?

- **OpenKNX Editor** is an alternative to the official ETS. You can edit KNX projects (`.knxproj`) with the familiar parameter view, program devices over KNXnet/IP and check the bus with the diagnostic tools. The Editor follows the ETS closely and saves your projects in a compatible way, so you can go back to the ETS at any time.
- **OpenKNX Device Manager** is a manager for your OpenKNX devices and will replace the OpenKNX Toolbox in the future. You can find devices on the network and over USB, flash firmware, open a device's console and manage the files on a device over the KNX bus.
- **OpenKNX Viewer** is a web page for browsing KNX projects. You can open a project in the browser and look through it, but not change it. The data stays in your browser. You can find it at https://tools.openknx.de/viewer/. It is not part of the releases and not part of the Docker image.
- **OpenKNX Virtual** is a virtual KNX bus with simulated devices. You can try out the Editor and the Device Manager without real hardware. We mainly use it for our own tests; it is of little interest to end users.

The Suite is available as **one** program (app) "OpenKNX Suite" for Windows, macOS (Apple Silicon) and Linux. It contains the Editor, the Device Manager and Virtual: on start a start window opens, and a click on a tool opens it in its own window. The start parameters `--editor`, `--devices` and `--virtual` open a tool directly. There is one download per platform, and on Windows an installer in addition. The Editor, the Device Manager and Virtual are no longer delivered individually.
There is no program for Intel Macs.

## Windows

You have two options:

- **Installer** (`OpenKNX-Suite-<version>-windows-x64-setup.exe`): installs the Suite for your user only, without administrator rights (to `%LOCALAPPDATA%\Programs`), with shortcuts in the Start menu and on the desktop. You uninstall it under **Settings › Apps › Installed apps** ("Apps & features"). Your data (`%LOCALAPPDATA%\OpenKNX\Suite`) is kept when you uninstall.
- **Portable** (download "Windows portable"): extract the ZIP archive; it contains a single `OpenKNX Suite.exe`. You do not need to install anything.

Both are **not signed**. Windows therefore shows a Microsoft Defender SmartScreen warning on first start ("Windows protected your PC"). This is how you allow the file:

1. In the message, click **More info**.
2. Click **Run anyway**.

You do this once for the installer or for the `.exe`.

## macOS

The app is **not signed and not notarized** (only ad-hoc signed). macOS Gatekeeper therefore blocks it. Before the first start, unblock the downloaded app with one command.

1. Extract the zip and move `OpenKNX Suite.app` to `/Applications`.
2. Open Terminal and enter:

```sh
xattr -dr com.apple.quarantine "/Applications/OpenKNX Suite.app"
```

The command removes the quarantine flag that macOS attaches to the file on download. If the app is somewhere else, adjust the path.

**Allow local network access.** macOS does not ask by itself. After the first start, open **System Settings › Privacy & Security › Local Network** and turn on the switch next to the program. Without this permission the Editor finds no KNX interfaces and the Device Manager finds no devices.

## Linux

The program is an AppImage (the zip contains `OpenKNX Suite.AppImage`).

1. Extract the zip and make the AppImage executable if needed: `chmod +x "OpenKNX Suite.AppImage"`.
2. An AppImage no longer needs `libfuse2`, only FUSE (present on current distributions, `fusermount3`). Without FUSE, start it with `--appimage-extract-and-run`.
3. For USB devices you must be a member of the group `dialout` (on Arch, Fedora and openSUSE it may be called `uucp`). Log in again afterwards.

## Docker

The image `ghcr.io/openknx/suite` contains the Editor, the Device Manager and Virtual (Virtual mainly for our own tests). All of them run under **one** port, and you use them in the browser.
The start page is at `/`, behind it `/editor/`, `/devices/` and `/virtual/`. The Viewer is not in the image; you can find it at [tools.openknx.de/viewer/](https://tools.openknx.de/viewer/).

The image is private. Before the first start, sign in with `docker login ghcr.io` (access token with the `read:packages` permission). Docker must be version 25 or newer.

### Example command

```sh
docker run -d --name openknx-suite --restart unless-stopped --stop-timeout 30 \
  --network host \
  -v openknx-suite-data:/data \
  -e OPENKNX_PASSWORD= \
  ghcr.io/openknx/suite:latest
```

Enter your password after `OPENKNX_PASSWORD=`.

Virtual runs along but is switched off after the start and cannot be reached on the network; you find the switch "Virtual on/off" in Virtual at the far right of the navigation bar. Open `http://<address-of-your-computer>:6569/` in the browser. You sign in once; after that no other program asks for the password again.

### Example: start with systemd (Linux server)

On a Linux server the most convenient way to start the container is systemd: it runs by itself after boot, is restarted after a crash, and the logs go to the journal. The password is not in the unit but in a file of its own.

1. Create `/etc/openknx-suite.env` and protect it (`sudo chmod 600 /etc/openknx-suite.env`):

   ```
   OPENKNX_PASSWORD=
   ```

   Enter your password after `OPENKNX_PASSWORD=`.

2. Create `/etc/systemd/system/openknx-suite.service`:

   ```ini
   [Unit]
   Description=OpenKNX Suite
   After=docker.service network-online.target
   StartLimitIntervalSec=300
   StartLimitBurst=5
   Requires=docker.service
   Wants=network-online.target

   [Service]
   TimeoutStartSec=0
   ExecStartPre=-/usr/bin/docker rm -f openknx-suite
   ExecStartPre=-/usr/bin/docker pull ghcr.io/openknx/suite:latest
   ExecStart=/usr/bin/docker run --rm --name openknx-suite --network host -v openknx-suite-data:/data --env-file /etc/openknx-suite.env ghcr.io/openknx/suite:latest
   ExecStop=/usr/bin/docker stop -t 30 openknx-suite
   TimeoutStopSec=40
   Restart=always
   RestartSec=5
   RestartPreventExitStatus=2

   [Install]
   WantedBy=multi-user.target
   ```

3. Reload systemd and start the service right away, and with every system start:

   ```sh
   sudo systemctl daemon-reload
   sudo systemctl enable --now openknx-suite
   ```

Write the values in `/etc/openknx-suite.env` without quotation marks (otherwise `--env-file` passes them on with the quotation marks). The `-` before `docker pull` makes the service start with the existing image even without a network; `TimeoutStartSec=0` gives the download as much time as it needs. If the settings are wrong (the container exits with exit code 2, for example with a missing password or an invalid entry), the service does not restart endlessly; the reason is in `journalctl -u openknx-suite`.

Updating: every restart of the service fetches a new version if there is one: `sudo systemctl restart openknx-suite`. Logs: `journalctl -u openknx-suite -f`. You add further settings (see below) as more lines in `/etc/openknx-suite.env`. The `docker login` for `ghcr.io` must apply to the user under which systemd calls Docker (usually `root`).

### Important: use the host network

Always use `--network host`. Searching for KNXnet/IP interfaces, KNX IP Routing and device discovery via mDNS need multicast.
In the normal bridge network (`-p 6569:6569`) the web interface still works, but multicast does not reach your real network. Automatic discovery is then unavailable, and the log says so.

**Docker Desktop on Windows and macOS** runs in a virtual machine. There, even host mode usually means the network of that VM, not your real LAN. Multicast and discovery therefore mostly do not work.
It is best to run Docker on a Linux machine (server or NAS). The image is available for `linux/amd64` and `linux/arm64`. On Windows and macOS, use the programs instead.

### Password

`OPENKNX_PASSWORD` protects all programs with one shared sign-in. If you set none, the container still starts: it uses a random password (20 characters, new at every start) and writes it to the log (`docker logs <container>`, line `password for this run`). Your own password is more convenient because it stays the same.

### Settings

All settings are environment variables. Instead of `1` you can also use `true` and `yes`.

| Variable | Purpose | Default |
|---|---|---|
| `OPENKNX_PORT` | the one port for all programs | `6569` |
| `OPENKNX_PASSWORD` | password for all programs | random at every start, the log shows it |
| `OPENKNX_INSECURE` | `1`: start without a password, all programs open (only as a deliberate exception) | off |
| `OPENKNX_HOST` | optional: IP address of the network interface the port is bound to, e.g. `192.168.1.10` | `0.0.0.0` (all interfaces) |
| `OPENKNX_ALLOWED_HOSTS` | switches the DNS-rebinding protection on and names the allowed host names, separated by commas (IP addresses and `localhost` always work); without it any name works | – |
| `OPENKNX_ALLOWED_PEERS` | networks in CIDR notation that may connect, separated by commas, e.g. `192.168.1.0/24,fd00::/8`; everyone else gets 403 | `0.0.0.0/0,::/0` (anyone) |
| `OPENKNX_ALLOWED_PROXIES` | addresses or networks of the reverse proxies in front of the container, separated by commas, e.g. `127.0.0.1`; only from them do `X-Forwarded-For` and `X-Forwarded-Proto` count | – (no proxy) |
| `OPENKNX_VIRTUAL_ROUTING` | `1` or `0`: OpenKNX Virtual connects to the real KNX bus (KNXnet/IP routing) or not; takes effect only once you switch Virtual on in the administration, and again after every restart; never changes the saved setting of Virtual; empty: the setting applies | off (the setting of Virtual, default off) |
| `OPENKNX_VIRTUAL_INTERFACE` | IP address of the network card OpenKNX Virtual runs on, e.g. `192.168.1.10` (`127.0.0.1`: this computer only); for this start only; if no card has this address, Virtual runs on `127.0.0.1` only and says so in the log, never on another card | the chosen or first suitable card |

The password is all you need to start.

Example with Virtual on the real bus on a specific card (needs the host network, see above; afterwards switch Virtual on in the administration):

```sh
docker run -d --name openknx-suite --network host -v openknx-suite-data:/data \
  -e OPENKNX_PASSWORD=<passwort> -e OPENKNX_VIRTUAL_ROUTING=1 -e OPENKNX_VIRTUAL_INTERFACE=192.168.1.10 \
  ghcr.io/openknx/suite:latest
```

### Day to day

- **Stop:** `docker stop -t 30 openknx-suite`. The Editor needs up to about 26 seconds to shut down. Give the container that time (`--stop-timeout 30` or `docker stop -t 30`, as in the examples above).
- **View the log:** `docker logs -f openknx-suite`, with systemd `journalctl -u openknx-suite -f`
- **Is everything running?** The container checks itself. `docker ps` shows its state.
- **Update:** with systemd `sudo systemctl restart openknx-suite`, otherwise `docker pull ghcr.io/openknx/suite:latest`, remove the container with `docker rm -f openknx-suite` and repeat the example command. Your data in the volume is kept. After a restart you sign in once again.
- **Back up:** back up the volume `/data` (`openknx-suite-data` in the example).

## Without Docker (Node)

You need Node 24 or newer. Get the repo and start the Suite. `npm start` installs the dependencies and builds the program by itself on the first start (this takes a few minutes):

```sh
git clone https://github.com/openknx/suite.git
cd suite
npm start
```

The console prints the address `http://127.0.0.1:6569/`. Without further settings the Suite only runs on your own computer (127.0.0.1), with a random password that the console prints after the address (new at every start; no token any more). Change the port (`6569`) with `npm start -- --port <port>` or `OPENKNX_PORT`. The data lives in the `data/` folder of the repo. “Only on your own computer” applies to the web interface: OpenKNX Virtual additionally answers KNXnet/IP search requests on the local network so that ETS6 and the Editor can find it (it only connects to the real KNX bus if you switch KNXnet/IP routing on); `npm start -- --interface 127.0.0.1` turns that off.

For access from the network, set the same variables as for the Docker image (table under “Settings”), e.g. `OPENKNX_PASSWORD`. Then your password applies instead of the random one. With `OPENKNX_HOST` (e.g. `0.0.0.0`) the Suite also listens on the network:

```sh
OPENKNX_PASSWORD=<passwort> npm start
```

```powershell
$env:OPENKNX_PASSWORD="<passwort>"; npm start
```

Shorter on the command line: `npm start -- --password <password>` sets the password like `OPENKNX_PASSWORD` (the `--` is required, otherwise npm takes the option itself). Without a password, deliberately: `npm start -- --insecure` (or `OPENKNX_INSECURE=1`) starts without sign-in and warns in the log. `npm start -- --host 0.0.0.0` makes the suite reachable in the network (like `OPENKNX_HOST`, the password stays mandatory); the options can be combined, e.g. `npm start -- --host 0.0.0.0 --password <password>`.

The address is then `http://<address-of-your-computer>:6569/`.

### MCP

The Editor provides a [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server over Streamable HTTP at `http://127.0.0.1:6569/editor/mcp`. Replace the loopback address with the Suite address when the client runs on another computer. The endpoint uses the same password as the Suite; send it as an `Authorization: Bearer <password>` header. In local development mode without a password, no header is needed.

For an MCP client with native HTTP support, the configuration looks like this:

```json
{
  "mcpServers": {
    "openknx-suite": {
      "type": "http",
      "url": "http://127.0.0.1:6569/editor/mcp",
      "headers": {
        "Authorization": "Bearer <password>"
      }
    }
  }
}
```

The tools cover Suite status, projects, devices, communication objects and their group-address links, group addresses, topology, buildings, and the local product catalog. Project metadata, devices, group addresses, and links can also be edited. These writes use the Editor's validation, edit locks, and project history. They change offline project data only; the MCP server does not program devices or send telegrams on the KNX bus.

OpenKNX Virtual has two start parameters that apply to this start only and never change the saved settings (Virtual itself is switched off after every start; the connection to the real bus takes effect as soon as you switch it on): `npm start -- --routing` (or `--no-routing`) connects Virtual to the real KNX bus (KNXnet/IP routing, like `OPENKNX_VIRTUAL_ROUTING=1` or `0`), `npm start -- --interface 192.168.1.10` chooses the network card by its IP address (like `OPENKNX_VIRTUAL_INTERFACE`; `127.0.0.1` means this computer only). The option wins over the variable, both win over the setting in Virtual. If no card has this address, Virtual runs on `127.0.0.1` only and says so; it never silently takes another card.

## Where is my data?

The programs store everything in one data folder. On Windows it is `%LOCALAPPDATA%\OpenKNX\Suite`, on macOS `~/Library/Application Support/OpenKNX/Suite`, on Linux `~/.local/share/OpenKNX/Suite`.
In the Docker image it is the volume `/data`. Everything stays there, even if you delete or update the container.
The layout is described in [README.Data.en.md](README.Data.en.md).

## License

The OpenKNX Suite is licensed under the [European Union Public Licence 1.2 (EUPL-1.2)](LICENSE). You may use it freely, including commercially, modify it and pass it on. If you distribute a modified version or offer it as a service, you must publish the source code under the same licence, keep the copyright notices and mark your changes. All licenses, including those of the bundled third-party components, are listed in [LICENSES.md](LICENSES.md).

A note on development with AI is in [README.AI.en.md](README.AI.en.md).

## Trademarks

KNX and ETS are trademarks of the KNX Association. OpenKNX is an independent project and is not affiliated with the KNX Association, which neither reviews nor supports the software. All other trademarks belong to their respective owners.
