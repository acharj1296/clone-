# Ghost Browser Cloud — Per-container File Manager

## What changed

- Every browser card now has a **Files** action.
- Upload one or several files from the Windows laptop using the file picker or drag-and-drop.
- List uploaded files, download them back to the laptop, and delete them.
- Files are written to `/config/Uploads` inside that browser's own persistent `browser-<id>` Docker volume.
- Other browser containers do not share that volume. Files survive a browser restart.

## Deploy the update on the existing Windows project

1. Keep a backup of the current project folder.
2. Extract this updated ZIP into a new folder, or copy its project files over the existing project. **Do not replace your existing `.env` file.** The ZIP intentionally omits `.env` because it contains secrets.
3. Open PowerShell in the `ghost-browser-cloud` folder (the folder containing `docker-compose.yml`).
4. Run:

   ```powershell
   docker compose up -d --build backend frontend nginx
   ```

5. Check startup:

   ```powershell
   docker compose ps
   docker compose logs --tail=80 backend
   ```

6. Refresh `http://localhost:8080`, sign in, and click **Files** on a running browser card.
7. Upload a file. In Chromium's file picker, browse to `/config/Uploads` to select it.

## Limits and behavior

- Maximum 100 MB per file.
- Up to 5 files per upload request.
- The browser container must be running for file list/upload/download/delete operations.
- Files are stored in the same persistent Docker volume as that browser's `/config` profile.
- Deleting a browser removes its Docker volume, including uploaded files. This cannot be undone.

## Security

The backend validates browser ownership before accessing a container and rejects path traversal in file names. The backend has Docker socket access, so keep this application private and use HTTPS before exposing it beyond your trusted network.
