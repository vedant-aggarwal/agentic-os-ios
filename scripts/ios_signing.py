"""App Store and development signing on a CI Mac without Apple's cloud signing (that needs an Admin API key).

Adapted from the Capacitor app's scripts/ios_signing.py. The app and each app extension (targets/*: <app>.controls,
.keyboard, .share, .calldirectory, .notify, and Screen Time's .ActivityMonitor, .ShieldConfig, .ShieldAction) get a
profile.

setup:        SIGNING=store (default): make a key + CSR, create an Apple Distribution certificate and App Store
              profiles. SIGNING=dev: import the Apple Development certificate from DEV_CERT_P12 / DEV_CERT_PASSWORD
              and make development profiles holding every enabled registered iPhone/iPad. Either way both go in a
              temporary keychain, and PROFILE_<ROLE> (and PROFILE_NAME / PROFILE_UUID for the app), SIGN_IDENTITY and
              SCREEN_TIME go to GITHUB_ENV. Records what each profile grants.
              Screen Time gate: the Screen Time extensions are built only when the app's and their profiles all grant
              com.apple.developer.family-controls (SCREEN_TIME=1). Development profiles do once "Family Controls
              (Development)" is on for those App IDs (developer portal only: the API has no such capability); App
              Store profiles only after Apple approves Family Controls (Distribution). Until then SCREEN_TIME=0 and
              a TestFlight build ships without them (app.config.ts). SCREEN_TIME_GRANTED says the same for dev runs.
entitlements: after expo prebuild, keep in the app's and each extension's entitlements only what its profile grants
              (aps-environment takes the profile's value: development on a development build).
export_plist: write the exportOptions plist for <method> (app-store-connect | debugging) to <path>.
wait_build:   wait until App Store Connect lists the uploaded build (BUILD_NUMBER) and print its processing state.
cleanup:      store: delete the profiles and revoke the certificate made by setup. Builds already uploaded to
              App Store Connect / TestFlight stay valid; Apple re-signs them. dev: keeps them (an installed
              development build carries its profile; the certificate lives in repo secrets).
register_devices <devices.json>: (run locally) register the UDIDs in [{udid, name}] that aren't registered yet.

Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH, BUNDLE_ID, RUNNER_TEMP, GITHUB_ENV (setup writes to it), BUILD_NUMBER,
SIGNING, DEV_CERT_P12, DEV_CERT_PASSWORD.
Run logs of a public repo are public: nothing here prints names, emails, UDIDs or keys.
"""
import base64, glob, json, os, plistlib, re, subprocess, sys, time, urllib.error, urllib.request, uuid

import jwt  # PyJWT

API = "https://api.appstoreconnect.apple.com/v1"
TMP = os.environ.get("RUNNER_TEMP", "/tmp")
STATE = os.path.join(TMP, "signing-state.json")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def token():
    key = open(os.environ["ASC_KEY_PATH"]).read()
    now = int(time.time())
    return jwt.encode({"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 900, "aud": "appstoreconnect-v1"},
                      key, algorithm="ES256", headers={"kid": os.environ["ASC_KEY_ID"], "typ": "JWT"})


def call(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": f"Bearer {token()}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")
        raise SystemExit(f"App Store Connect API {method} {path} failed ({e.code}): {detail}")


def sh(*cmd, **kw):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw).stdout


def mask(value):
    """Hide a value in every later line of the GitHub log (workflow command; not shown itself)."""
    if value and os.environ.get("GITHUB_ACTIONS"):
        print(f"::add-mask::{value}")


# role, bundle ID suffix, label, Xcode product name of the target (None: the app)
ROLES = (
    ("APP", "", "Agentic OS", None),
    ("EXT", ".controls", "Agentic OS Controls", "AgenticControls"),
    ("KBD", ".keyboard", "Agentic OS Keyboard", "AgenticKeyboard"),
    ("SHR", ".share", "Agentic OS Share", "AgenticShare"),
    ("CDX", ".calldirectory", "Agentic OS Call Directory", "AgenticCallDirectory"),
    ("NSE", ".notify", "Agentic OS Notifications", "AgenticNotify"),
    ("MON", ".ActivityMonitor", "Agentic OS Activity Monitor", "AgenticActivityMonitor"),
    ("SHC", ".ShieldConfig", "Agentic OS Shield Config", "AgenticShieldConfig"),
    ("SHA", ".ShieldAction", "Agentic OS Shield Action", "AgenticShieldAction"),
)
SCREEN_TIME_ROLES = ("MON", "SHC", "SHA")
FAMILY = "com.apple.developer.family-controls"


def mode():
    return "dev" if os.environ.get("SIGNING", "store") == "dev" else "store"


def keychain(p12, p12_pw, label):
    """A temporary keychain holding the signing identity, first in the search list."""
    kc, kc_pw = os.path.join(TMP, "ci.keychain-db"), uuid.uuid4().hex
    sh("security", "create-keychain", "-p", kc_pw, kc)
    sh("security", "set-keychain-settings", "-lut", "21600", kc)
    sh("security", "unlock-keychain", "-p", kc_pw, kc)
    sh("security", "import", p12, "-k", kc, "-P", p12_pw, "-T", "/usr/bin/codesign", "-T", "/usr/bin/security")
    sh("security", "set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", kc_pw, kc)
    existing = [l.strip().strip('"') for l in sh("security", "list-keychains", "-d", "user").splitlines()]
    sh("security", "list-keychains", "-d", "user", "-s", kc, *existing)
    identity = sh("security", "find-identity", "-v", "-p", "codesigning", kc)
    # The identity carries the account holder's name: mask it before xcodebuild prints it.
    for full in re.findall(r'"([^"]+)"', identity):
        mask(full)
        holder = re.match(r"Apple (?:Distribution|Development): (.+) \([A-Z0-9]+\)$", full)
        if holder:
            mask(holder.group(1))
    print(f"Keychain ready: {len(re.findall(label, identity))} {label} identity")


def store_certificate(state):
    """A fresh Apple Distribution certificate for this run (cleanup revokes it)."""
    key, csr = os.path.join(TMP, "dist.key"), os.path.join(TMP, "dist.csr")
    sh("openssl", "genrsa", "-out", key, "2048")
    sh("openssl", "req", "-new", "-key", key, "-out", csr, "-subj", "/CN=Agentic OS CI/C=IN")
    csr_text = "".join(l for l in open(csr).read().splitlines() if "CERTIFICATE REQUEST" not in l)
    cert = call("POST", "/certificates", {"data": {"type": "certificates",
        "attributes": {"certificateType": "DISTRIBUTION", "csrContent": csr_text}}})["data"]
    state["certificate"] = cert["id"]
    json.dump(state, open(STATE, "w"))
    der, pem, p12 = (os.path.join(TMP, n) for n in ("dist.cer", "dist.pem", "dist.p12"))
    open(der, "wb").write(base64.b64decode(cert["attributes"]["certificateContent"]))
    p12_pw = uuid.uuid4().hex
    sh("openssl", "x509", "-inform", "DER", "-in", der, "-out", pem)
    sh("openssl", "pkcs12", "-export", "-legacy", "-inkey", key, "-in", pem, "-out", p12, "-passout", f"pass:{p12_pw}")
    keychain(p12, p12_pw, "Apple Distribution")
    return cert["id"]


def dev_certificate():
    """The Apple Development certificate kept in repo secrets (made once, valid a year). Returns its API id."""
    raw, pw = os.environ.get("DEV_CERT_P12"), os.environ.get("DEV_CERT_PASSWORD")
    if not raw or not pw:
        raise SystemExit("SIGNING=dev needs the DEV_CERT_P12 and DEV_CERT_PASSWORD secrets.")
    mask(pw)
    p12 = os.path.join(TMP, "dev.p12")
    open(p12, "wb").write(base64.b64decode(raw))
    pem = subprocess.run(["openssl", "pkcs12", "-in", p12, "-nokeys", "-clcerts", "-passin", f"pass:{pw}"],
                         capture_output=True, text=True)
    if pem.returncode:  # OpenSSL 3 wants -legacy for the 3DES p12
        pem = subprocess.run(["openssl", "pkcs12", "-legacy", "-in", p12, "-nokeys", "-clcerts", "-passin", f"pass:{pw}"],
                             capture_output=True, text=True, check=True)
    serial = subprocess.run(["openssl", "x509", "-noout", "-serial"], input=pem.stdout, capture_output=True,
                            text=True, check=True).stdout.strip().split("=")[-1].lstrip("0").upper()
    certs = call("GET", "/certificates?filter[certificateType]=DEVELOPMENT&limit=200")["data"]
    match = [c for c in certs if c["attributes"].get("serialNumber", "").lstrip("0").upper() == serial]
    if not match:
        raise SystemExit("The DEV_CERT_P12 certificate isn't on the team (revoked or expired?). Make a new one.")
    keychain(p12, pw, "Apple Development")
    return match[0]["id"]


def devices():
    """Every enabled registered iPhone / iPad, for a development profile."""
    rows = call("GET", "/devices?limit=200")["data"]
    ids = [d["id"] for d in rows if d["attributes"].get("status") == "ENABLED"
           and d["attributes"].get("deviceClass") in ("IPHONE", "IPAD", "IPOD")]
    if not ids:
        raise SystemExit("No enabled iPhone is registered: register the device first (register_devices).")
    print(f"Development profiles hold {len(ids)} device(s)")
    return ids


def prune_dev_profiles():
    """Development profiles from older runs: keep the newest run's set (it may be on the phone), delete the rest."""
    rows = [p for p in call("GET", "/profiles?limit=200")["data"] if " DEV " in p["attributes"]["name"]
            and p["attributes"]["name"].startswith("Agentic OS")]
    stamps = sorted({p["attributes"]["name"].rsplit(" ", 1)[-1] for p in rows})
    for p in rows:
        if stamps and p["attributes"]["name"].rsplit(" ", 1)[-1] != stamps[-1]:
            try:
                call("DELETE", f"/profiles/{p['id']}")
            except SystemExit as e:
                print(e)


def make_profile(state, role, ident, label, cert_id, device_ids, stamp):
    dev = mode() == "dev"
    name = f"{label} {'DEV' if dev else 'CI'} {stamp}"
    pk = ensure_bundle(ident, label)
    rel = {"bundleId": {"data": {"type": "bundleIds", "id": pk}},
           "certificates": {"data": [{"type": "certificates", "id": cert_id}]}}
    if dev:
        rel["devices"] = {"data": [{"type": "devices", "id": d} for d in device_ids]}
    prof = call("POST", "/profiles", {"data": {"type": "profiles",
        "attributes": {"name": name, "profileType": "IOS_APP_DEVELOPMENT" if dev else "IOS_APP_STORE"},
        "relationships": rel}})["data"]
    state["profiles"].append(prof["id"])
    uid = prof["attributes"]["uuid"]
    d = os.path.expanduser("~/Library/MobileDevice/Provisioning Profiles")
    os.makedirs(d, exist_ok=True)
    path = os.path.join(d, f"{uid}.mobileprovision")
    open(path, "wb").write(base64.b64decode(prof["attributes"]["profileContent"]))
    ents = profile_entitlements(path)
    state["granted"][role] = sorted(ents.keys())
    if isinstance(ents.get("aps-environment"), str):
        state.setdefault("aps", {})[role] = ents["aps-environment"]
    state.setdefault("made", {})[role] = {"id": prof["id"], "name": name, "uuid": uid, "bundle": ident}
    json.dump(state, open(STATE, "w"))
    print(f"  {role} grants: {', '.join(state['granted'][role])}")
    print(f"Profile '{name}' ({uid}) for {ident}")
    return name, uid


def setup():
    bundle = os.environ["BUNDLE_ID"]
    dev = mode() == "dev"
    state = {"mode": mode(), "certificate": None, "profiles": [], "granted": {}}
    json.dump(state, open(STATE, "w"))
    if dev:
        prune_dev_profiles()
        cert_id, device_ids = dev_certificate(), devices()
    else:
        cert_id, device_ids = store_certificate(state), []
    stamp = int(time.time())
    made = {}
    for role, suffix, label, _product in ROLES:
        if role in SCREEN_TIME_ROLES:
            continue
        made[role] = make_profile(state, role, bundle + suffix, label, cert_id, device_ids, stamp)

    # Screen Time: only when the app's profile grants Family Controls do its extensions get profiles and a build.
    granted = FAMILY in state["granted"]["APP"]
    if granted:
        for role, suffix, label, _product in ROLES:
            if role in SCREEN_TIME_ROLES:
                made[role] = make_profile(state, role, bundle + suffix, label, cert_id, device_ids, stamp)
        missing = [r for r in SCREEN_TIME_ROLES if FAMILY not in state["granted"][r]]
        if missing:
            print(f"::warning::Family Controls isn't granted to {', '.join(missing)}: Screen Time left out of this build")
            granted = False
    if not granted:
        print("::notice::Screen Time left out: the profiles don't grant com.apple.developer.family-controls "
              + ("(turn on Family Controls (Development) for the four App IDs in the developer portal)" if dev
                 else "(Apple's Family Controls (Distribution) approval pending)"))
        for role in SCREEN_TIME_ROLES:
            if role in made:
                del made[role]

    with open(os.environ["GITHUB_ENV"], "a") as env:
        for role, (name, _uid) in made.items():
            env.write(f"PROFILE_{role}={name}\n")
        env.write(f"PROFILE_NAME={made['APP'][0]}\nPROFILE_UUID={made['APP'][1]}\n")
        env.write(f"SIGN_IDENTITY={'Apple Development' if dev else 'Apple Distribution'}\n")
        env.write(f"SCREEN_TIME={'1' if granted else '0'}\nSCREEN_TIME_GRANTED={'1' if granted else '0'}\n")
    state["screen_time"] = granted
    json.dump(state, open(STATE, "w"))
    print(f"Signing ready ({mode()}): certificate {cert_id}, {len(made)} profiles, Screen Time {'on' if granted else 'off'}")


def profile_entitlements(profile_path):
    raw = subprocess.run(["security", "cms", "-D", "-i", profile_path], check=True, capture_output=True).stdout
    return plistlib.loads(raw).get("Entitlements", {})


def granted(profile_path):
    """The entitlement keys a provisioning profile allows (decoded with the system's CMS tool)."""
    return sorted(profile_entitlements(profile_path).keys())


def keep(requested, allowed, values=None):
    """The requested entitlements a profile with these allowed keys can sign, and the ones it can't. `values`: the
    profile's own value for keys whose value must match it (aps-environment)."""
    allowed = set(allowed)
    values = values or {}
    out, dropped = {}, []
    for key, value in requested.items():
        if key in allowed or (key == "com.apple.developer.healthkit.access" and "com.apple.developer.healthkit" in allowed):
            out[key] = values.get(key, value)
        else:
            dropped.append(key)
    return out, dropped


def entitlements():
    """After expo prebuild: the app's and each extension's entitlements, cut to what their profiles grant."""
    if not os.path.exists(STATE):
        print("No signing state: entitlements left as they are.")
        return
    state = json.load(open(STATE))
    grants, aps = state.get("granted", {}), state.get("aps", {})
    by_product = {product: role for role, _s, _l, product in ROLES if product}
    files = [(p, "APP") for p in glob.glob(os.path.join(ROOT, "ios", "*", "*.entitlements")) if "/Pods/" not in p]
    for p in glob.glob(os.path.join(ROOT, "ios", ".targets", "*", "*.entitlements")):
        role = by_product.get(os.path.basename(os.path.dirname(p)))
        if role:
            files.append((p, role))
        else:
            print(f"{os.path.relpath(p, ROOT)}: no profile role, left as it is")
    if not files:
        print("No .entitlements file in ios/: nothing to trim.")
    for path, role in files:
        if role not in grants:
            print(f"{os.path.relpath(path, ROOT)}: no {role} profile in this run, left as it is")
            continue
        with open(path, "rb") as f:
            requested = plistlib.load(f)
        kept, dropped = keep(requested, grants[role], {"aps-environment": aps[role]} if role in aps else None)
        with open(path, "wb") as f:
            plistlib.dump(kept, f)
        line = f"{os.path.relpath(path, ROOT)} ({role}): keeps {', '.join(sorted(kept)) or 'nothing'}"
        if dropped:
            line += f"; drops {', '.join(dropped)} (not in the profile)"
        print(line)


def export_plist():
    """exportOptions for xcodebuild -exportArchive: argv <method> <path>. Profiles from this run's setup."""
    method, out = sys.argv[2], sys.argv[3]
    state = json.load(open(STATE))
    profiles = {m["bundle"]: m["name"] for role, m in state.get("made", {}).items()
                if role not in SCREEN_TIME_ROLES or state.get("screen_time")}
    opts = {"method": method, "teamID": os.environ["TEAM"], "signingStyle": "manual", "provisioningProfiles": profiles,
            "signingCertificate": "Apple Development" if method in ("debugging", "development") else "Apple Distribution",
            "uploadSymbols": False, "manageAppVersionAndBuildNumber": False}
    if method == "app-store-connect":
        opts["destination"] = "upload"
    else:
        opts.update({"compileBitcode": False, "thinning": "<none>", "stripSwiftSymbols": True})
    with open(out, "wb") as f:
        plistlib.dump(opts, f)
    print(f"Export options for {method}: {len(profiles)} profiles")


def register_devices():
    """Local: register each {udid, name} in the given devices.json that App Store Connect doesn't have yet."""
    rows = json.load(open(sys.argv[2], encoding="utf-8"))
    have = {d["attributes"]["udid"].upper() for d in call("GET", "/devices?limit=200")["data"]}
    added = 0
    for r in rows:
        udid = str(r.get("udid", "")).strip()
        if not udid or udid.upper() in have:
            continue
        name = (str(r.get("name") or "iPhone").strip() or "iPhone")[:50]
        call("POST", "/devices", {"data": {"type": "devices", "attributes": {"name": name, "udid": udid, "platform": "IOS"}}})
        have.add(udid.upper())
        added += 1
    print(f"{len(rows)} device(s) in the file, {added} newly registered")


def ensure_bundle(ident, label):
    ids = call("GET", f"/bundleIds?filter[identifier]={ident}&limit=200")["data"]
    match = [b for b in ids if b["attributes"]["identifier"] == ident]
    if match:
        return match[0]["id"]
    made = call("POST", "/bundleIds", {"data": {"type": "bundleIds",
        "attributes": {"identifier": ident, "name": label, "platform": "IOS"}}})["data"]
    print(f"Registered bundle ID {ident}")
    return made["id"]


def wait_build():
    """Wait (up to WAIT_MINUTES, default 20) for App Store Connect to list build BUILD_NUMBER of BUNDLE_ID."""
    bundle, number = os.environ["BUNDLE_ID"], os.environ["BUILD_NUMBER"]
    apps = call("GET", f"/apps?filter[bundleId]={bundle}")["data"]
    if not apps:
        raise SystemExit(f"No App Store Connect app for {bundle}.")
    app = apps[0]["id"]
    deadline = time.time() + 60 * int(os.environ.get("WAIT_MINUTES", "20"))
    last = None
    while time.time() < deadline:
        builds = call("GET", f"/builds?filter[app]={app}&filter[version]={number}&limit=5")["data"]
        if builds:
            a = builds[0]["attributes"]
            state = a.get("processingState")
            if state != last:
                print(f"build {number} uploaded {a.get('uploadedDate')} state {state}")
                last = state
            if state in ("VALID", "FAILED", "INVALID"):
                if state != "VALID":
                    raise SystemExit(f"Build {number} processing ended {state}.")
                return
        elif last is None:
            print(f"build {number} not listed yet")
            last = "unlisted"
        time.sleep(30)
    print(f"Stopped waiting; last state {last}. The build may still be processing.")


def next_build():
    """Write BUILD_NUMBER = one above the highest build App Store Connect holds for BUNDLE_ID (floor: BUILD_FLOOR).
    The dev client and the release workflow upload to the same app, and a build number can't repeat or go down."""
    bundle, floor = os.environ["BUNDLE_ID"], int(os.environ.get("BUILD_FLOOR", "100"))
    apps = call("GET", f"/apps?filter[bundleId]={bundle}")["data"]
    top = 0
    if apps:
        builds = call("GET", f"/builds?filter[app]={apps[0]['id']}&sort=-uploadedDate&limit=200")["data"]
        top = max([int(b["attributes"]["version"]) for b in builds if b["attributes"]["version"].isdigit()] or [0])
    number = max(top + 1, floor)
    print(f"highest uploaded build {top}; this run builds {number}")
    with open(os.environ["GITHUB_ENV"], "a") as f:
        f.write(f"BUILD_NUMBER={number}\n")


def cleanup():
    if not os.path.exists(STATE):
        return
    state = json.load(open(STATE))
    if state.get("mode") == "dev":
        print("Development signing: profiles kept (the installed build carries one); certificate stays in secrets.")
        return
    gone = [("profiles", p) for p in state.get("profiles", [])]
    if state.get("certificate"):
        gone.append(("certificates", state["certificate"]))
    for kind, ident in gone:
        try:
            call("DELETE", f"/{kind}/{ident}")
            print(f"Removed {kind[:-1]} {ident}")
        except SystemExit as e:
            print(e)


if __name__ == "__main__":
    {"setup": setup, "entitlements": entitlements, "wait_build": wait_build, "next_build": next_build,
     "cleanup": cleanup, "export_plist": export_plist, "register_devices": register_devices}[sys.argv[1]]()
