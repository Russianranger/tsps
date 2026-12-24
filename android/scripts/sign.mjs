#!/usr/bin/env node
/**
 * Signs APKs, in place, with the app's own key. Android takes an update only from the one who signed the version before it, so
 * neither that key nor its certificate, signing/certificate.pem, may ever change. The key is the repository secret
 * TSPS_SIGNING_KEY: PKCS #8, in base64.
 *
 * Versions up to 0.1.35 had the public key in signing/test.keystore. An APK carries that key's word that the new one follows
 * it, so that they update too: Android 13 and later go over to the new key, older ones keep to the old.
 *
 *   node android/scripts/sign.mjs --check                  is the secret there, and whole?
 *   node android/scripts/sign.mjs [--throwaway] <apk>...   without the secret they keep the test key, or get a made-up one
 *   node android/scripts/sign.mjs --verify <apk>           does it have the app's own key?
 */
import { execFileSync } from "node:child_process";
import { X509Certificate, createPrivateKey, sign, verify } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SIGNING = path.join(path.dirname(fileURLToPath(import.meta.url)), "../signing");
const CERTIFICATE = path.join(SIGNING, "certificate.pem");
const TEST_KEY = ["--ks", path.join(SIGNING, "test.keystore"), "--ks-key-alias", "androiddebugkey", "--ks-pass", "pass:android"];

const flag = process.argv.slice(2).find((arg) => arg.startsWith("--"));
const apks = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const secret = (process.env.TSPS_SIGNING_KEY ?? "").replace(/\s/g, "");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "signing-"));
process.on("exit", () => fs.rmSync(work, { recursive: true, force: true }));

function fail(message) {
    console.error(`::error::${message}`);
    process.exit(1);
}

function apksigner(...args) {
    const all = path.join(process.env.ANDROID_HOME ?? "", "build-tools");
    const newest = fs.existsSync(all) ? fs.readdirSync(all).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1) : null;
    return execFileSync(newest ? path.join(all, newest, "apksigner") : "apksigner", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

const fingerprint = (certificate) => new X509Certificate(fs.readFileSync(certificate)).fingerprint256.replaceAll(":", "").toLowerCase();
/** The certificate an Android of this API level sees on an APK. */
const seenBy = (sdk, apk) => /certificate SHA-256 digest: (\w+)/.exec(apksigner("verify", "--print-certs", "--min-sdk-version", sdk, "--max-sdk-version", sdk, apk))?.[1];

/** The secret's key, after it has shown that the certificate is its own. */
function ownKey() {
    const text = Buffer.from("TSPS");
    try {
        const key = Buffer.from(secret, "base64");
        const signature = sign("sha256", text, createPrivateKey({ key, format: "der", type: "pkcs8" }));
        if (verify("sha256", text, new X509Certificate(fs.readFileSync(CERTIFICATE)).publicKey, signature)) return key;
    } catch { /* it is no key at all */ }
    return fail("The secret TSPS_SIGNING_KEY is not the key of android/signing/certificate.pem. Paste it again, the whole line.");
}

/** A key nobody keeps, to try the change of key where the secret is missing. */
function throwaway() {
    const [key, certificate, der] = ["key.pem", "certificate.pem", "key.der"].map((name) => path.join(work, name));
    const openssl = (...args) => execFileSync("openssl", args, { stdio: ["ignore", "ignore", "pipe"] });
    openssl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "30", "-subj", "/CN=Throwaway", "-keyout", key, "-out", certificate);
    openssl("pkcs8", "-topk8", "-nocrypt", "-in", key, "-outform", "DER", "-out", der);
    return { key: fs.readFileSync(der), certificate };
}

function signAll({ key, certificate }) {
    const keyFile = path.join(work, "key.pk8");
    const lineage = path.join(work, "lineage");
    fs.writeFileSync(keyFile, key, { mode: 0o600 });
    const newKey = ["--key", keyFile, "--cert", certificate];
    apksigner("rotate", "--out", lineage, "--old-signer", ...TEST_KEY, "--new-signer", ...newKey);
    for (const apk of apks) {
        apksigner("sign", ...TEST_KEY, "--next-signer", ...newKey, "--lineage", lineage, "--v1-signing-enabled", "false", "--v4-signing-enabled", "false", apk);
        if (seenBy("33", apk) !== fingerprint(certificate)) fail(`${apk} did not get the new key`);
        console.log(`${path.basename(apk)}: signed with ${new X509Certificate(fs.readFileSync(certificate)).subject}`);
    }
}

if (flag === "--verify") {
    if (seenBy("33", apks[0]) !== fingerprint(CERTIFICATE)) fail(`${path.basename(apks[0])} does not have the app's own key. Add the secret TSPS_SIGNING_KEY and build it again.`);
    console.log(`${path.basename(apks[0])} has the app's own key`);
} else if (secret) {
    const key = ownKey();
    if (flag === "--check") console.log("The secret TSPS_SIGNING_KEY is the app's own key");
    else signAll({ key, certificate: CERTIFICATE });
} else if (flag === "--throwaway") {
    signAll(throwaway());
} else {
    console.log("::warning::There is no secret TSPS_SIGNING_KEY, so the app has the public test key. It does not install over one with the app's own key, and is not for publishing.");
}
