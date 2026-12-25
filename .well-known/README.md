# Files that prove this site is ours

`assetlinks.json` is served at `https://stocksaathi.co.in/.well-known/assetlinks.json`.
With it the site says which Android app is ours (`com.stocksaathi`), so links to
stocksaathi.co.in open in the app on phones that have it. Android and Google read
this file. The website itself does not use it. While it holds only
`REPLACE_WITH_...` texts it does nothing.

## Changing it

Never by hand. `scripts/assetlinks.mjs` writes and checks it:

```bash
node scripts/assetlinks.mjs FINGERPRINT FINGERPRINT ...
node scripts/assetlinks.mjs --check
```

- List the SHA-256 fingerprint of every certificate an installed app can be
  signed with: all the ones Play Console shows under "App signing key
  certificate", and the upload key's only while people have an app that did not
  come from Google Play.
- The command replaces the whole list. Name the old ones that are still in use too.
- Leaving out a fingerprint that is in use sends those phones to the browser.
- Fingerprints are public. Keystores and passwords never go into this repo.

## Checking it after a deploy

```bash
curl -i https://stocksaathi.co.in/.well-known/assetlinks.json
```

Must be 200, `application/json`, without a redirect. Then Google's own reader:

```
https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://stocksaathi.co.in&relation=delegate_permission/common.handle_all_urls
```

On a phone with the app: `adb shell pm get-app-links com.stocksaathi` must say
`stocksaathi.co.in: verified`. `www.stocksaathi.co.in` is not listed in the app:
it answers with a redirect, and Android does not accept a redirect here.
