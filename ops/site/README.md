# OGC Website (WS-1) — VM2 setup

The school website is rendered by the API at `/s/<school>/…` (HTML, its own CSP). nginx must send
`/s/` to the API instead of the web app.

## nginx (once)

Add a block next to the existing `location ^~ /v1/media/images` block in
`/etc/nginx/sites-available/ogc-platform`, with the same `proxy_pass` / `proxy_set_header` lines,
no `client_max_body_size` (visitors only read):

```nginx
location ^~ /s/ {
    # … same proxy_pass / proxy_set_header lines as /v1/media/images …
}
```

One line that copies that block (backup first, then `nginx -t`):

```sh
sudo cp /etc/nginx/sites-available/ogc-platform /root/nginx-ogc-platform.bak-$(date +%s) && sudo python3 -c 'import re;p="/etc/nginx/sites-available/ogc-platform";s=open(p).read();m=re.search(r"location \^~ /v1/media/images \{.*?\n\s*\}",s,re.S);assert m and "location ^~ /s/ {" not in s;b=m.group(0).replace("location ^~ /v1/media/images {","location ^~ /s/ {");b=re.sub(r"\n\s*client_max_body_size[^;]*;","",b);open(p,"w").write(s[:m.start()]+b+"\n    "+s[m.start():])' && sudo nginx -t && sudo systemctl reload nginx
```

Check: `curl -sI https://app.ogc.eduos.vn/s/<school>` answers from the API (`content-security-policy`
with `nonce-`), 404 until the site is set live on the Website page.
