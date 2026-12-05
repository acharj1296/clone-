# Ghost Browser Cloud

A self-hosted multi-instance browser manager. Each created session starts a separate LinuxServer Chromium container with its own `/config` volume and Docker resource limits. The dashboard is React + Vite; the API is Node.js/Express; metadata is stored in MySQL.

## Important notes

- This is an MVP starter, not a security-audited public SaaS. Do not expose it directly to the public internet without HTTPS, rate limiting, secure cookie/token handling, audit review, and a hardened Docker host.
- The backend has access to `/var/run/docker.sock`. Anyone who compromises that backend may effectively control the Docker host. Keep the service private.
- The browser image is `lscr.io/linuxserver/chromium:latest`; its web desktop is exposed internally on port 3000 and proxied through the authenticated API.
- Browser containers are separate containers and use separate named volumes. A browser's volume is removed when that browser is deleted.
- The default limits are 1 CPU and 1.5 GB RAM per browser. Adjust in `.env` and backend environment only after checking host capacity.
- This build uses Chromium (the open-source Chrome base), not Google's proprietary branded Chrome binary.

## Requirements

- Windows 11 with Docker Desktop + WSL2 enabled, or Linux with Docker Engine and Compose.
- At least 8 GB RAM recommended for a small test; each browser defaults to 1.5 GB plus overhead.
- Internet access for pulling images.

## Run on Windows 11

1. Extract the ZIP.
2. Open PowerShell in the extracted `ghost-browser-cloud` folder.
3. Create the environment file:

   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```

4. Replace `JWT_SECRET` with a long random value (at least 32 characters), and set unique database passwords.
5. Start the stack:

   ```powershell
   docker compose up -d --build
   ```

6. Open `http://localhost:8080`.
7. Create an account from the registration screen. The first registered account is not automatically an admin; this starter has no privileged admin role.

## Stop / inspect

```powershell
docker compose ps
docker compose logs -f backend
docker compose down
```

To remove database data as well (destructive):

```powershell
docker compose down -v
```

## Capacity

The starter defaults to a maximum of 10 browsers per user, 1 CPU and 1.5 GB memory per browser. Ten instances are only a configured ceiling, not a promise that the host can run ten simultaneously. Start with one or two and monitor Docker Desktop memory usage.

## Current MVP scope

Implemented:
- Email/password registration and login
- JWT-protected API
- Per-user browser ownership checks
- Create/start/stop/restart/delete isolated Chromium containers
- Separate persistent Docker volume per browser
- Docker CPU/RAM limits
- Live Chromium desktop via the browser image's web UI and reverse proxy
- Basic dashboard and Socket.IO refresh events
- Per-container CPU/RAM stats endpoint
- Per-browser file manager with laptop upload, download, list and delete
- Uploaded files stored under `/config/Uploads` inside that browser's own persistent Docker volume

Not yet implemented:
- Profile import/export and duplicate profile
- Admin roles and admin dashboard
- Download manager and browser extension manager
- Full system-wide resource charts
- Per-browser network egress policy
- Production-grade refresh-token/cookie strategy and rate limiting
- Automated integration tests and security audit

## Troubleshooting

**Docker daemon error:** Start Docker Desktop and ensure the WSL2 engine is enabled.

**Browser fails to start:** Check `docker compose logs -f backend`, then inspect the browser container with `docker ps -a`.

**Browser view is blank:** Allow the image to finish downloading and initialize. Check that the container is running and that its internal web desktop is listening on port 3000.

**Database connection errors:** Wait for MySQL healthcheck to pass; inspect `docker compose logs mysql`.

**Not enough memory:** Reduce concurrent browsers or lower `BROWSER_MEMORY_MB` in `docker-compose.yml`. Do not set resource limits beyond available host capacity.

## Architecture

```text
Browser UI
   |
   v
Nginx :8080
   |----------------------|
   v                      v
React UI               Node API
                          |
                  Docker Engine socket
                          |
              +-----------+-----------+
              |           |           |
           Chromium    Chromium    Chromium
           container   container   container
           + volume    + volume    + volume
                          |
                        MySQL
```


## Per-browser file manager

Each browser card has a folder button. Open it to upload files from the host computer (drag and drop or choose multiple files), list stored files, download them back to the host, or delete them. Uploaded files are stored at `/config/Uploads` inside that browser's existing `browser-<id>` named Docker volume, so they persist across browser restarts and are isolated from other browser volumes.

- Upload limit: 100 MB per file, up to 5 files per request.
- The browser container must be running while listing, uploading, downloading, or deleting files.
- In Chromium's file picker, browse to `/config/Uploads` (the LinuxServer Chromium `/config` home/profile directory) to select uploaded files.
- Deleting a browser also deletes its named volume and its uploaded files; this is intentional and destructive.
- The backend has Docker socket access. Keep it private and protect it with HTTPS before exposing it outside your trusted network.


For the updated per-container file manager, see [FILE_MANAGER_SETUP.md](FILE_MANAGER_SETUP.md). When updating an existing installation, keep your current `.env` file; the distributed ZIP omits `.env` so credentials and JWT secrets are not redistributed.
