# VeriChainX for iOS

A native SwiftUI app over the web app's API (`/api/agent/shop`, `/api/scam-check`).

- **Shop:** chat with the shopping agent; results show the label and score, and tapping one shows the
  scorecard. Buying opens the existing web checkout (USDC for makers, the store's checkout for Shopify).
- **Scam check:** paste a Marketplace chat or pick up to four screenshots.
- **Share extension ("Check with VeriChainX"):** share screenshots, text or a link from any app and
  get the scam check in the share sheet.

## Build

The Xcode project is generated, not committed:

```sh
cd ios
xcodegen generate
open VeriChainX.xcodeproj
```

Set your team under Signing & Capabilities for both targets to run on a phone.

The app talks to `https://verichainx-shop.vercel.app`. To use a local server, set the environment
variable `VCX_BASE_URL=http://localhost:3000` in the scheme. Debug builds also take `-tab check` and
`-autoCheckExample YES` as launch arguments, which run the example chat for screenshots.
