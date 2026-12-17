# Mobile view in Pacer Preview

## Pair once

Follow [On your phone](getting-started.md#on-your-phone) to choose the connection and pair a browser. The installed preview includes those instructions in START-HERE.md. Use your normal browser to retain the pairing. Keep the pairing code private. Anyone able to reach that address and use the code before it expires can read the selected usage.

For Tailscale, install and connect the app on both devices. Use the same private network, with MagicDNS and permission to use Tailscale Serve. On the computer Pacer looks for the Tailscale CLI in the standard installation locations. Tailscale handles network encryption. Only the optional HTTPS choice requests a browser certificate. Pacer never uses Funnel, changes firewall rules, edits your sleep settings or starts Tailscale for you.

## Read usage

The phone shows the same selected Codex, Claude and Gemini limits as the desktop. The chart compares usage against the chosen schedule. Each provider’s week starts at its own reset. Tap a name beneath the chart to focus it, then tap again to show the others. **Days** compares daily usage and budgets. The chart and reset dates use the computer’s configured time zone.

The compact **Overview** opens first. **Pages** shows larger dials. Swipe, tap a provider or use the arrow keys. Your browser remembers this choice when it can save local preferences. Each limit includes its date, time and countdown. Open **Settings** with the sliders at the top right for detailed charts and **Today’s pace and banked resets**. Tap **← Settings** to return to the list from either page. A missing count stays distinct from zero. Duet credit, when available on the Windows computer, is separate from the provider limits.

### Allow changes from one browser

Pairing starts read-only. Use [Optional computer controls](getting-started.md#on-your-phone) to compare the device ID and approve changes on the computer. Revoke controls to retain a paired display. Forget removes the device and its permission. A grant is restricted to one pairing and the connection address where it was approved. Same Wi-Fi is unencrypted. Choose Tailscale on an untrusted network.

An approved phone can change the Pacer window, check selected providers, edit shortcuts, and change the same usage and local agent preferences as the computer. A save is refused while the desktop editor is open or if settings have changed since the phone opened them. Provider sign-ins, pairing administration and grants remain local. The companion reloads changed assets after a successful connection, once any open editor or dialog closes.

### Switch between settings

Use **← Settings** on **Computer settings** or **Computer display** to return to the list. **Computer display** changes take effect immediately. **Computer settings** keeps a draft until you save, cancel or discard it. You can visit another page and return to the same tab and scroll position. A dot on the sliders marks unsaved edits. Reloading the browser, closing the tab or losing permission clears those edits.

### Home Screen

The guide uses hints from the browser displaying the page. iOS does not reveal the system default, so select another browser in the guide if necessary. Follow the [Apple instructions](https://support.apple.com/guide/iphone/bookmark-a-website-iph42ab2f3a7/ios) or [Chrome instructions](https://support.google.com/chrome/answer/9658361?hl=en&co=GENIE.Platform%3DiOS). A separate Home Screen browser may need its own pairing and permission.

## Recover a connection

- **Can’t scan** — Open the address under **Can’t scan?** in the intended browser and type the code. Request a new code on the computer if the old one expired. A Home Screen app can have its own browser storage. Pair it separately if needed.
- **“IP address couldn’t be found”** — Open Tailscale on this phone and check that it says Connected. A tablet on the same account can be online while the phone is disconnected. Look for your computer in the app’s device list. If the computer is missing, check which account and network you selected. If the computer is present, check [Use Tailscale DNS settings](https://tailscale.com/kb/1072/client-preferences) on the phone. Reopen the full address shown in Mobile view, including its port. Pairing codes have no effect on DNS. This route needs the computer’s Tailscale name, so a numeric IP address alone cannot replace it.
- **Can’t reach Pacer** — Check that the computer is awake and Pacer is running. Open Mobile view on the computer to confirm the selected route. With Tailscale, check both devices and their access rules. On Wi-Fi, check both the network and computer address. Resume the phone page. It retries automatically.
- **Address or port in use** — Pacer leaves other services alone. You can select a different connection, or free the port you own and try again. Stop sharing before switching. A new address needs a fresh pairing.
- **Updates delayed** — The phone can still reach the computer, but its display has stopped updating. Use the phone refresh to ask for another copy. Check the individual source timestamps and Refresh on the desktop if readings are stale.
- **Device list full** — There are eight slots. Use **Forget** on the computer to revoke a device you no longer use. Opening the same address in the same paired browser normally reuses its slot.
- **Lost phone** — On the computer, go to Mobile view and **Forget** the relevant device. Stopping alone preserves the pairing. Remote revocation prevents new reads. It cannot erase information already seen or saved on a disconnected phone.

## Connection and data boundaries

The Tailscale choices use a private foreground Serve route on port 8787 for HTTP or 8443 for HTTPS, with an application listener on loopback. Pacer checks the exact hostname and origin. A pre-existing route is left alone. The selected connection is restored when Pacer reopens. A temporary Tailscale interruption retries the same transport with a bounded delay. There is no automatic fallback to Wi-Fi. Same Wi-Fi uses a separate listener on the chosen private address and saves that address and port for reuse.

A paired browser holds a random Pacer-only credential. The computer stores its hash, a device identifier, a generic device label, pairing timestamps and a hash of the connection address for controls in mobile-pairings.local.json in the local preview data folder. The phone receives usage, history, reset and pace information. Provider sign-ins, prompts, raw collector responses and local agent instructions stay on the computer. The browser can retain a display snapshot for the current tab. Blocking durable storage can require a new code after closing the tab.

While sharing, Pacer checks the local meters every 15 seconds even when the desktop is hidden. A visible phone waits for a new snapshot. A heartbeat confirms the connection but cannot extend a source reading or create a new one. The page marks an unchanged display as delayed after 45 seconds. Backgrounding pauses the request. Returning to the page or regaining connectivity triggers a fresh check. Closing the management window keeps sharing active. Quitting Pacer ends the foreground route.

## Verification

Run the [synthetic phone checks](development.md#testing) before testing privately on your own device.
