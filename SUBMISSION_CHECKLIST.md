# Glance Submission Checklist

Use this before uploading a beta build or submitting for review.

## Local

- [ ] `npm ci`
- [ ] `npm test`
- [ ] `npm run check`
- [ ] `npm run build`
- [ ] `npm run pack`
- [ ] No API keys or private tokens are present in the bundle.

## QR Sideload

- [ ] Use the desktop pairing dialog or run `npm run local -- <private-IPv4>` on a trusted network.
- [ ] Scan from the Even Realities app with Developer Mode enabled.
- [ ] Confirm text renders on glasses.
- [ ] Confirm swipes change cards, taps reveal answers and the connection state clears on disconnect.
- [ ] Confirm double-tap exits the app.

## Beta Testing

- [ ] Upload `g2-starter.ehpk` to the developer dashboard.
- [ ] Add yourself to a beta group.
- [ ] Install from `Me -> Beta tester` in the mobile app.
- [ ] Run the 5 minute lock-screen survival test.
- [ ] Confirm relaunch restores a sensible state.

## Manifest

- [ ] `package_id` uses reverse-domain format.
- [ ] `name` does not contain the word `Even`.
- [ ] `version` is three-part semver.
- [ ] `min_app_version` is set.
- [ ] `min_sdk_version` is set.
- [ ] Permissions are declared only when actually used.
