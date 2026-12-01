# Install KiranaConnect from the website

KiranaConnect v0.4 includes an installable progressive web app. The same deployment serves the regular website and the home-screen app. Store availability, delivery quotes, orders, and all role workspaces use the existing backend. Customers need a connection for current prices, stock, checkout, and order updates.

## Android

Open the deployed HTTPS website in Chrome. Tap **Install app** in KiranaConnect. If Chrome presents an installation prompt, accept it. You can also open the Chrome menu and choose **Install app** or **Add to Home screen**, depending on the Chrome version. Launch **KiranaConnect** from your home screen or app drawer.

## iPhone and iPad

Open the deployed HTTPS website in Safari. Tap **Share**, select **Add to Home Screen**, then tap **Add**. If Safari offers **Open as Web App**, leave it enabled. Tap the KiranaConnect icon. If asked to sign in, use the same KiranaConnect account. Browser and home-screen sessions can differ by OS and browser version.

## Local verification

```sh
npm ci
npm run build
DEMO_MODE=1 npm run start
```

Open `http://localhost:3000/install` in a supported desktop browser. Service workers use a secure context. Browsers treat `localhost` on the running computer as secure. Use HTTPS staging to test from a separate phone.

1. Open `/manifest.webmanifest` and confirm `display` is `standalone`, the home path is `/` and the icons load.
2. Open the browser application tools and confirm `/sw.js` is active. After visiting online once, disconnect and reload a page to check that the offline screen appears. Reconnect and retry.
3. From Browse, choose a category, apply a price or stock filter, open a product, add it, and go to Basket. Place a demo order and reload its tracking link.
4. Switch to Retailer in the demo and advance the order. Confirm the customer's tracking page updates when open and online. Use the delivery and support workspaces to finish and inspect the order.

## Hosted device release checks

| Device or condition | Expected result |
| --- | --- |
| Android Chrome | The website installs via the prompt or menu. The icon opens the standalone app. The app can request location and camera access. |
| iPhone Safari | Share adds the app to the Home Screen. The app opens standalone with usable bottom tabs and safe-area spacing. Location and barcode scanner fallbacks work when access is declined. |
| Wi-Fi and mobile data | Nearby stores, catalog filters, delivery quote, payment return, and an existing order link work in the installed app. |
| Offline and reconnect | A cold launch after first use shows the reconnect screen. An open page shows its offline state and blocks order changes. On reconnect, the app refreshes current data. |
| Sign-out and account changes | Protected screens require the current session. The worker cache contains the public offline screen, icons and immutable build assets. |

The source package contains the website installation flow. Google Play and App Store distribution would require separate signed packages, store accounts, and review. Verify the device matrix on an HTTPS staging deployment before advertising mobile installation publicly.

## Embedded browsers

The VS Code/Copilot embedded browser does not support native PWA installation. Copy the HTTPS site address into Chrome or Edge on desktop, or Safari on iPhone/iPad. If offline support is reported as unavailable, use a supported browser and confirm the site is opened over HTTPS.
