# Migrate kiosk geolocation to ipwho.is

Replace the two calls to `https://ipwhois.app/json/` with a shared lookup of `https://ipwho.is/`. The new endpoint returns `country`, `city`, and the public `ip` over HTTPS without an API key. The flag image URL is now `flag.img`. [Provider documentation](https://ipwhois.io/documentation)

## Implementation

- [x] In `main.js`, add a shared geolocation lookup and call it from the existing `get-system-details` handler. Return `country`, `city`, `ip`, and an optional flag URL in `details.geo`. Use a request timeout and handle non-2xx responses, including HTTP 429, invalid JSON, and `success: false`. Preserve the existing geolocation fallback so the System Info dialog can still show local system details when the lookup fails.
- [x] Add a geolocation-only IPC handler in `main.js` and expose it through `preload.js` for the existing `refresh-geolocation` event. Use the shared lookup so a location-only refresh can skip local system diagnostics.
- [x] In `startpage/script.js`, remove the direct request from the `file://` renderer. Use a single `getSystemDetails()` call to populate both sidebar widgets at startup, every 10 minutes, and on `refresh-sidebar`. Use the geolocation-only IPC call on `refresh-geolocation`. Render the optional flag from the mapped URL and keep the sidebar’s location error message when the lookup fails.

## Verification on the Windows kiosk

- [ ] Confirm that the sidebar shows the country, city, flag when available, and public IP on startup and on a scheduled refresh.
- [x] Confirm that the System Info dialog shows the location and public IP alongside the local network details.
- [ ] Confirm that the location refreshes after a VPN change and reflects the resulting public IP.
- [x] Check that a combined sidebar refresh makes one geolocation request, then verify the fallback with the API unavailable or returning an error.

Hidden Electron windows on the HTPC confirmed live startup data, flag loading, and System Info. The refresh callback was invoked directly with a simulated IP change. A full ten-minute interval and a real VPN switch remain unverified. Simulated HTTP 429 and 503, invalid JSON, provider failure, and timeout returned the expected fallback.
