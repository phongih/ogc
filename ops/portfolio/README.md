# Portfolio files on the school's Google Shared Drive (SP-5a, PF-1)

Portfolio notes, reflections and links work without any of this. Photos, videos, voice notes and
files need a
Shared Drive and a service account, as EduOS's IDC and submission archive use (ADR-044 there).
Until both are set, the portfolio says "Photos, videos and files need the school's Shared Drive".

What OGC puts on the Drive: `ogc-portfolio/<org id>/<learner id>/<file id>.<ext>` for a post about
one student, `ogc-portfolio/<org id>/group/<file id>.<ext>` for a post about several (PF-1). Folder
and file names carry ids only, never a person's name; the original file name stays in OGC. OGC
never deletes for good: a removed post's files go to the Drive's trash.

## 1. Google side (owner, in the browser)

1. In the school's Google Workspace, create a **Shared Drive**, for example `OGC Portfolio`. Copy its
   id from the address bar (`https://drive.google.com/drive/folders/<id>`).
2. In the GCP project, enable the **Google Drive API**.
3. Create a **service account** for OGC only (for example `ogc-portfolio`), with no project role.
   Do not reuse EduOS's service account.
4. Create a JSON key for it and download it to your own computer. Never paste it in a chat.
5. Add the service account's e-mail to the Shared Drive as **Content manager**.

## 2. VM2 (owner)

Copy the key to the VM (from your computer), then on the VM:

```
sudo install -m 0640 -o root -g "$(systemctl show -p Group --value ogc-api)" ~/ogc-portfolio-key.json /etc/ogc/gdrive-sa.json && shred -u ~/ogc-portfolio-key.json
```

The Shared Drive id goes in the API's env (back up first):

```
sudo cp -a /etc/ogc/api.env /root/api.env.bak-$(date +%s); read -rp 'Shared Drive id: ' D; printf 'OGC_PORTFOLIO_DRIVE_ID=%s\nOGC_GDRIVE_SA_KEY_FILE=/etc/ogc/gdrive-sa.json\n' "$D" | sudo tee -a /etc/ogc/api.env >/dev/null
```

nginx: chunks are 4 MiB (the rest of `/v1/` keeps 64k), and files stream back with Range. Add,
next to the existing `location ^~ /v1/media/images` block and with the same `proxy_pass` and
headers, two blocks:

```
location ^~ /v1/portfolio/files/ {
    client_max_body_size 5m;
    # … same proxy_pass / proxy_set_header lines as /v1/media/images …
}
location ^~ /v1/public/portfolio/ {
    proxy_buffering off;
    proxy_read_timeout 300s;
    # … same proxy_pass / proxy_set_header lines …
}
```

Back up the site file before editing, then `sudo nginx -t && sudo systemctl reload nginx` and
`sudo systemctl restart ogc-api`.

## 3. Check

Open a student's profile → Portfolio → + Add evidence of learning → Photos: the kind is offered (the
Drive is set up), a photo uploads with a progress bar and shows in the timeline. In Drive, the file
sits under `ogc-portfolio/…` named by its id.
