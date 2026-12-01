"""Publishes an ios-dev-ota.yml build for over-the-air install on the iPhone (run on the PC).

  python scripts/ota_publish.py [run id]      (default: the newest successful iOS dev OTA run)

Downloads the run's encrypted IPA (gh), decrypts it (scripts/ota_crypt.py, key in ~/.config/agentic-os/dev-signing),
writes the itms-services manifest and an install page into ~/agentic-os-ota/site, and serves that folder through the
preview hub at a fixed link: https://preview.norrita.com/<OTA_ID>/. Safari on the iPhone opens the page; Install asks
iOS to fetch manifest.xml (served as application/xml) and the IPA, which must be plain HTTPS with no login (so the preview isn't --private).
"""
import html, json, os, shutil, subprocess, sys

REPO = "vedant-aggarwal/agentic-os-ios"
OTA_ID = os.environ.get("OTA_ID", "agentic-os-dev-7q4k")
BASE = f"https://preview.norrita.com/{OTA_ID}/"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(os.path.expanduser("~"), "agentic-os-ota")


def sh(*cmd, **kw):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw).stdout


def main():
    run = sys.argv[1] if len(sys.argv) > 1 else None
    if not run:
        rows = json.loads(sh("gh", "run", "list", "-R", REPO, "-w", "iOS dev OTA", "-s", "success", "-L", "1",
                             "--json", "databaseId"))
        if not rows:
            raise SystemExit("No successful iOS dev OTA run yet.")
        run = str(rows[0]["databaseId"])
    tmp = os.path.join(OUT, f"run-{run}")
    shutil.rmtree(tmp, ignore_errors=True)
    sh("gh", "run", "download", run, "-R", REPO, "-n", "agentic-os-ota", "-D", tmp)
    info = json.load(open(os.path.join(tmp, "build.json")))
    site = os.path.join(OUT, "site")
    os.makedirs(site, exist_ok=True)
    ipa = os.path.join(site, "AgenticOS.ipa")
    sh(sys.executable, os.path.join(ROOT, "scripts", "ota_crypt.py"), "dec", os.path.join(tmp, "app.ipa.enc"), ipa)
    shutil.rmtree(tmp, ignore_errors=True)
    stamp = f"{info['version']}-{info['build']}"
    manifest = f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>items</key><array><dict>
  <key>assets</key><array><dict>
    <key>kind</key><string>software-package</string>
    <key>url</key><string>{BASE}AgenticOS.ipa?v={stamp}</string>
  </dict></array>
  <key>metadata</key><dict>
    <key>bundle-identifier</key><string>{info['bundle']}</string>
    <key>bundle-version</key><string>{info['version']}</string>
    <key>kind</key><string>software</string>
    <key>title</key><string>{html.escape(info.get('title') or 'Agentic OS')} (Screen Time dev)</string>
  </dict>
</dict></array></dict></plist>
"""
    open(os.path.join(site, "manifest.xml"), "w", encoding="utf-8").write(manifest)
    link = f"itms-services://?action=download-manifest&amp;url={BASE}manifest.xml%3Fv%3D{stamp}"
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Agentic OS {stamp} (dev)</title>
<style>body{{font:17px -apple-system,system-ui,sans-serif;background:#0a0c10;color:#eceef2;margin:0;padding:32px 22px;max-width:560px}}
a.b{{display:block;text-align:center;background:#ff7aa2;color:#14161c;text-decoration:none;font-weight:600;padding:16px;border-radius:14px;margin:24px 0}}
li{{margin:8px 0;color:#c9ccd3}} small{{color:#8b90a0}}</style></head><body>
<h1>Agentic OS {html.escape(info['version'])} ({html.escape(info['build'])})</h1>
<p>Development build with Screen Time. It replaces the TestFlight app; your sign-in stays.</p>
<a class="b" href="{link}">Install on this iPhone</a>
<ol>
<li>Open this page in Safari and tap Install, then Install again.</li>
<li>If iOS says it can't verify the developer: Settings › General › VPN &amp; Device Management › the developer app › Trust.</li>
<li>If iOS asks for Developer Mode: Settings › Privacy &amp; Security › Developer Mode › On, then restart.</li>
<li>In the app: Nora's desk › Screen Time › Allow, then Pick apps.</li>
</ol>
<small>Built {html.escape(stamp)}. Getting TestFlight's build back: TestFlight › Agentic OS › Install.</small>
</body></html>
"""
    open(os.path.join(site, "index.html"), "w", encoding="utf-8").write(page)
    r = subprocess.run(["preview", "add", site, "--name", "Agentic OS dev install", "--id", OTA_ID, "--ttl", "30d",
                        "--by", "claude"], capture_output=True, text=True, shell=os.name == "nt")
    print(r.stdout.strip() or r.stderr.strip())
    print(f"install page: {BASE}  (build {stamp}, IPA {os.path.getsize(ipa) // (1 << 20)} MB)")


if __name__ == "__main__":
    main()
