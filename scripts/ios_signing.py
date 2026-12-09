"""App Store signing on a CI Mac without Apple's cloud signing (that needs an Admin API key).

Share app: two signed targets, the app (BUNDLE_ID) and its share extension (EXT_BUNDLE_ID), which share the
App Group APP_GROUP.

prepare:      register both bundle IDs if missing, enable the App Groups capability on both, and check that the
              App Store Connect app record exists. Problems are recorded, not fatal yet, so `setup` can report
              everything Vedant has to do in one run.
setup:        make a key + CSR, create an Apple Distribution certificate, make an App Store profile for each
              bundle ID through the App Store Connect API, install them in a temporary keychain, and write
              PROFILE_APP / PROFILE_EXT to GITHUB_ENV. Fails (after making them, so cleanup removes them) when a
              profile lacks APP_GROUP or `prepare` recorded a problem, with the exact portal steps.
entitlements: after expo prebuild, keep in each target's .entitlements only what its profile grants.
wait_build:   wait until App Store Connect lists the uploaded build (BUILD_NUMBER) and print its processing state.
cleanup:      delete the profile and revoke the certificate made by setup. Builds already uploaded to
              App Store Connect / TestFlight stay valid; Apple re-signs them.

The App Store Connect API cannot create App Group identifiers or assign a group to a bundle ID; those stay
manual (see GROUP_STEPS).

Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH, BUNDLE_ID, EXT_BUNDLE_ID, APP_GROUP, EXT_TARGET, RUNNER_TEMP, GITHUB_ENV (setup writes to it), BUILD_NUMBER.
Run logs of a public repo are public: nothing here prints names, emails or keys.
"""
import base64, glob, json, os, plistlib, re, subprocess, sys, time, urllib.error, urllib.request, uuid

import jwt  # PyJWT

API = "https://api.appstoreconnect.apple.com/v1"
TMP = os.environ.get("RUNNER_TEMP", "/tmp")
STATE = os.path.join(TMP, "signing-state.json")
PROBLEMS = os.path.join(TMP, "signing-problems.json")
GROUP_KEY = "com.apple.security.application-groups"


def targets():
    """(key, bundle ID, label) for each signed target."""
    return [("APP", os.environ["BUNDLE_ID"], "Share"), ("EXT", os.environ["EXT_BUNDLE_ID"], "Share Extension")]


def problems():
    return json.load(open(PROBLEMS)) if os.path.exists(PROBLEMS) else []


def add_problem(text):
    p = problems()
    if text not in p:
        p.append(text)
    json.dump(p, open(PROBLEMS, "w"))


def group_steps():
    g, app, ext = os.environ["APP_GROUP"], os.environ["BUNDLE_ID"], os.environ["EXT_BUNDLE_ID"]
    return (f"App Group {g} is missing or not assigned. In developer.apple.com/account -> Certificates, IDs & Profiles -> "
            f"Identifiers: (1) filter (top right) App Groups -> + -> App Groups -> Continue -> Description 'Share', "
            f"Identifier {g} -> Continue -> Register. (2) filter App IDs -> {app} -> tick App Groups -> Configure -> "
            f"tick {g} -> Continue -> Save -> Confirm. (3) the same for {ext}. Then re-run this workflow.")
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


def setup():
    key, csr = os.path.join(TMP, "dist.key"), os.path.join(TMP, "dist.csr")
    sh("openssl", "genrsa", "-out", key, "2048")
    sh("openssl", "req", "-new", "-key", key, "-out", csr, "-subj", "/CN=Share CI/C=IN")
    csr_text = "".join(l for l in open(csr).read().splitlines() if "CERTIFICATE REQUEST" not in l)

    cert = call("POST", "/certificates", {"data": {"type": "certificates",
        "attributes": {"certificateType": "DISTRIBUTION", "csrContent": csr_text}}})["data"]
    state = {"certificate": cert["id"], "profiles": [], "granted": {}}
    json.dump(state, open(STATE, "w"))
    der = os.path.join(TMP, "dist.cer")
    open(der, "wb").write(base64.b64decode(cert["attributes"]["certificateContent"]))

    # Temporary keychain holding the key and certificate.
    kc, kc_pw, p12_pw = os.path.join(TMP, "ci.keychain-db"), uuid.uuid4().hex, uuid.uuid4().hex
    pem, p12 = os.path.join(TMP, "dist.pem"), os.path.join(TMP, "dist.p12")
    sh("openssl", "x509", "-inform", "DER", "-in", der, "-out", pem)
    sh("openssl", "pkcs12", "-export", "-legacy", "-inkey", key, "-in", pem, "-out", p12, "-passout", f"pass:{p12_pw}")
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
        holder = re.match(r"Apple Distribution: (.+) \([A-Z0-9]+\)$", full)
        if holder:
            mask(holder.group(1))
    print(f"Keychain ready: {len(re.findall(r'Apple Distribution', identity))} distribution identity")

    d = os.path.expanduser("~/Library/MobileDevice/Provisioning Profiles")
    os.makedirs(d, exist_ok=True)
    stamp = int(time.time())
    group = os.environ["APP_GROUP"]
    env_lines = []
    for key, ident, label in targets():
        name = f"Share CI {key} {stamp}"
        pk = ensure_bundle(ident, label)
        prof = call("POST", "/profiles", {"data": {"type": "profiles",
            "attributes": {"name": name, "profileType": "IOS_APP_STORE"},
            "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": pk}},
                              "certificates": {"data": [{"type": "certificates", "id": cert["id"]}]}}}})["data"]
        state["profiles"].append(prof["id"])
        json.dump(state, open(STATE, "w"))
        uid = prof["attributes"]["uuid"]
        path = os.path.join(d, f"{uid}.mobileprovision")
        open(path, "wb").write(base64.b64decode(prof["attributes"]["profileContent"]))
        ents = profile_entitlements(path)
        state["granted"][key] = sorted(ents.keys())
        json.dump(state, open(STATE, "w"))
        groups = ents.get(GROUP_KEY) or []
        print(f"  {key} ({ident}) grants: {', '.join(state['granted'][key])}; app groups: {', '.join(groups) or 'none'}")
        if group not in groups:
            add_problem(group_steps())
        env_lines.append(f"PROFILE_{key}={name}\n")
        print(f"Profile '{name}' ({uid}) for {ident}")

    with open(os.environ["GITHUB_ENV"], "a") as env:
        env.writelines(env_lines)
    found = problems()
    if found:
        print("::error::Signing can't finish until these Apple account steps are done:")
        for i, text in enumerate(found, 1):
            print(f"::error::{i}. {text}")
        raise SystemExit(1)
    print(f"Signing ready: certificate {cert['id']}, {len(env_lines)} profiles")


def profile_entitlements(profile_path):
    raw = subprocess.run(["security", "cms", "-D", "-i", profile_path], check=True, capture_output=True).stdout
    return plistlib.loads(raw).get("Entitlements", {})


def keep(requested, allowed):
    """The requested entitlements a profile with these allowed keys can sign, and the ones it can't."""
    allowed = set(allowed)
    out, dropped = {}, []
    for key, value in requested.items():
        if key in allowed or (key == "com.apple.developer.healthkit.access" and "com.apple.developer.healthkit" in allowed):
            out[key] = value
        else:
            dropped.append(key)
    return out, dropped


def entitlements():
    """After expo prebuild: each target's entitlements, cut to what its own profile grants."""
    if not os.path.exists(STATE):
        print("No signing state: entitlements left as they are.")
        return
    granted_by = json.load(open(STATE)).get("granted", {})
    ext_dir = os.environ.get("EXT_TARGET", "ShareExtension")
    files = [p for p in glob.glob(os.path.join(ROOT, "ios", "*", "*.entitlements")) if "/Pods/" not in p]
    if not files:
        print("No .entitlements file in ios/: nothing to trim.")
    for path in files:
        which = "EXT" if os.path.basename(os.path.dirname(path)) == ext_dir else "APP"
        with open(path, "rb") as f:
            requested = plistlib.load(f)
        kept, dropped = keep(requested, granted_by.get(which, []))
        with open(path, "wb") as f:
            plistlib.dump(kept, f)
        line = f"{os.path.relpath(path, ROOT)} ({which}): keeps {', '.join(sorted(kept)) or 'nothing'}"
        if dropped:
            line += f"; drops {', '.join(dropped)} (not in the profile)"
        print(line)
        if GROUP_KEY in dropped:
            raise SystemExit(f"{path} lost {GROUP_KEY}: the share extension could not hand items to the app.")


def ensure_capability(bundle_pk, ident, capability):
    """Enable a capability on a bundle ID (no-op when already on). Returns False when the API refuses."""
    try:
        have = call("GET", f"/bundleIds/{bundle_pk}/bundleIdCapabilities")["data"]
    except SystemExit as e:
        print(f"{ident}: could not read capabilities: {e}")
        have = []
    if any(c["attributes"].get("capabilityType") == capability for c in have):
        print(f"{ident}: {capability} already enabled")
        return True
    try:
        call("POST", "/bundleIdCapabilities", {"data": {"type": "bundleIdCapabilities",
            "attributes": {"capabilityType": capability},
            "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": bundle_pk}}}}})
        print(f"{ident}: enabled {capability}")
        return True
    except SystemExit as e:
        print(f"{ident}: could not enable {capability}: {e}")
        return False


def prepare():
    """Register bundle IDs, enable App Groups on both, check the app record. Records problems for setup."""
    if os.path.exists(PROBLEMS):
        os.remove(PROBLEMS)
    for key, ident, label in targets():
        pk = ensure_bundle(ident, label)
        if not ensure_capability(pk, ident, "APP_GROUPS"):
            add_problem(f"Enable App Groups on {ident}: developer.apple.com/account -> Certificates, IDs & Profiles -> "
                        f"Identifiers -> {ident} -> tick App Groups -> Save.")
    bundle = os.environ["BUNDLE_ID"]
    if not call("GET", f"/apps?filter[bundleId]={bundle}")["data"]:
        add_problem(f"No App Store Connect app for {bundle}. appstoreconnect.apple.com -> Apps -> + -> New App -> "
                    f"Platforms iOS, Name 'Norrita Share' (App Store names are unique; the home screen still shows "
                    f"'Share'), Primary Language English (U.S.), Bundle ID {bundle}, SKU norrita-share, "
                    f"User Access Full Access -> Create.")
    else:
        print(f"App Store Connect app found for {bundle}")
    for text in problems():
        print(f"::warning::{text}")


def ensure_bundle(ident, label):
    ids = call("GET", f"/bundleIds?filter[identifier]={ident}&limit=200")["data"]
    match = [b for b in ids if b["attributes"]["identifier"] == ident]
    if match:
        return match[0]["id"]
    made = call("POST", "/bundleIds", {"data": {"type": "bundleIds",
        "attributes": {"identifier": ident, "name": label, "platform": "IOS"}}})["data"]
    print(f"Registered bundle ID {ident}")
    return made["id"]


def check_app():
    """Fail fast when App Store Connect has no app record for BUNDLE_ID (the upload would fail at the end)."""
    bundle = os.environ["BUNDLE_ID"]
    if not call("GET", f"/apps?filter[bundleId]={bundle}")["data"]:
        raise SystemExit(f"No App Store Connect app for {bundle}. Create it in App Store Connect, then re-run.")
    print(f"App Store Connect app found for {bundle}")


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


def cleanup():
    if not os.path.exists(STATE):
        return
    state = json.load(open(STATE))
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
    {"prepare": prepare, "setup": setup, "check_app": check_app, "entitlements": entitlements, "wait_build": wait_build, "cleanup": cleanup}[sys.argv[1]]()
