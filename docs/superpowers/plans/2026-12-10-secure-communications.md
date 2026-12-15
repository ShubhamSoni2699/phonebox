# PhoneBox secure communication plan

**Proposed for the Galaxy J6, the Ubuntu laptop and the home server · 10 December 2026**

The connected phone is using the USB tunnel. PhoneBox authenticates that link and pins the laptop certificate. The laptop also has a verified encrypted route to the home server. The outstanding question is wireless use from the J6. The handset had no active VPN during the inspection, and the wireless agent currently accepts connections on all laptop IPv4 interfaces. Keep USB as the recovery path and make wireless PhoneBox traffic private to the two enrolled devices.

## Evidence from this installation

| Path | What was verified | What remains open |
| --- | --- | --- |
| J6 → laptop by cable | The laptop agent and registered handset both reported USB. ADB showed a physical USB device and a reverse mapping from phone port 8765 to a dedicated laptop loopback port. A handshake to that target negotiated TLS 1.3 and its certificate matched the agent’s advertised SHA-256 fingerprint. The Android implementation checks the pin and sends its app-specific USB key. | TLS 1.3 was measured by a local test client. The negotiated version of the handset’s existing session was not measured. |
| J6 → laptop wirelessly | The laptop’s wireless listener was active on `0.0.0.0:8766`. A local handshake also negotiated TLS 1.3 and matched the advertised pin. Android uses pinned HTTPS and a bearer credential for this path. It can try saved LAN addresses and discover the laptop on Wi-Fi. | No wireless handset session was observed. The effective laptop firewall required administrator access to inspect. A wildcard listener alone does not establish LAN or internet reachability. |
| Laptop → home server | The home-server name resolved to its Tailscale address, the route used `tailscale0`, and Control Center on TCP 8449 passed normal certificate and hostname verification with TLS 1.3. A credential-free `GET /` returned 401. | This validates this route and the challenge at this endpoint. Other service permissions, the server ingress configuration and effective tailnet grants still need review. |
| J6 → home server directly | Tailscale was installed. Android reported no active default network or VPN interface during inspection. PhoneBox has native HTTPS service probes and a separate laptop status fallback. | A direct handset request, service login and laptop-off operation remain unverified. A laptop status result cannot establish any of these. |

The app and agent both reported version 0.10.3. The source reviewed was checkout `2207ee78`. Version strings do not identify an exact binary build. The J6 reported Android 10 with security patch **1 February 2022**. Encryption protects traffic in transit. A phone that is unlocked or compromised can still perform actions for which it holds credentials.

- USB pairing and the five-minute, single-use QR flow establish the certificate pin. The wireless claim issues the agent’s shared phone token. One enrolled handset cannot currently have this credential revoked independently. The webhook credential is separate.
- Android stores pairing and USB secrets in app-private preferences. The installed package permits backup. The backup flag alone does not show whether a backup contains a secret. The laptop config and certificate file both had owner-only permissions (`0600`). Android also permits cleartext network requests for user-configured web widgets. The agent transport enforces pinned HTTPS separately.
- Laptop settings use loopback port 8765 and trust local access. The current laptop Funnel configuration pointed port 443 at loopback port 6543. No direct mapping to either PhoneBox port appeared there. Public exposure through another proxy or a router was not measured. Preserve this distinction when reviewing ingress.

## Intended access

| Initiator | Allowed destination | Authentication and limits |
| --- | --- | --- |
| J6, attached by USB | Dedicated agent tunnel | Trusted laptop ADB authorization, pinned agent TLS, app USB credential and phone routes only. Keep the desktop settings listener separate. |
| Enrolled J6, wireless | Laptop Tailscale address, TCP 8766 | WireGuard plus pinned PhoneBox TLS and a revocable per-handset credential. Deny ordinary Wi-Fi, Ethernet and public ingress to this listener in the proposed mode. |
| J6, with the laptop off | Approved HTTPS services on the home server via Tailscale | Independent phone route and a service login scoped to the owner’s intended use. Start with Control Center on 8449. Grant access to other features individually. |
| Laptop agent | Only home-server services used by enabled features | Tailscale, verified HTTPS, and a distinct read-only or narrowly scoped service identity wherever the service supports one. Retain sensitive service credentials on the laptop for laptop-mediated operations. |
| Other tailnet devices and ordinary LAN clients | No PhoneBox agent or laptop settings access by default | Preserve separately authorized users and unrelated services. An approved webhook integration, if used, gets its own narrowly scoped route and credential. |

Current configuration places Home Assistant and Intercom on 443, AI Dev on 8443, Control Center on 8449, It’s a Plan on 8450 and Cadence on 8452 on the same home-server hostname. Grant access according to the features the owner uses. A grant on 443 cannot distinguish Home Assistant from the Intercom URL. The applications or reverse proxy must enforce that distinction. PhoneBox’s Intercom forwarding code sends the audio over HTTPS without adding a service credential. Verify the receiving proxy’s identity and permission checks before enabling uploads under this policy.

## Rollout and acceptance

### 1. Establish identities and a recovery route

- Keep the working USB session available. Record the current versions, redacted service/port inventory, interface bindings, effective firewall policy, tailnet grants and relevant Serve/Funnel or router forwards. Review the matching rules on both ends before editing. Save the previous policy and firewall settings privately.
- On the J6, connect to the intended network, sign in to Tailscale, match the handset to its entry in the tailnet administrator view and check that PhoneBox and the browser used for service links are included in VPN routing. Identify laptop and server by their enrolled node records. Require MFA for the owner/admin identity and review device approval and expiry settings for these three devices.
- **Pass when** the J6 shows its VPN active, the owner can identify all three devices independently, and USB remains available if wireless access is lost.

### 2. Restrict network exposure and prove the wireless path

- Write tailnet policy tests for the intended J6-to-laptop and home-server flows, one unrelated peer, and access to administration ports. Review overlapping grants and legacy ACLs. A broader allow remains effective even after adding a narrower grant. Use device-specific selectors so the owner’s other devices do not inherit PhoneBox access merely by sharing a login. [Tailscale grants](https://tailscale.com/docs/features/access-control/grants/grants-explained)
- Add an agent setting for tailnet-only wireless operation. Bind the wireless listener to the selected laptop Tailscale address. If the interface is unavailable at startup or drops, leave wireless unavailable, keep USB operational and recover when the interface returns. Apply the equivalent restriction for every enabled address family. As an interim control on this Ubuntu laptop, permit 8766 only on the Tailscale interface from the enrolled handset and remove any overlapping broad allow for that port.
- In this mode advertise and try only the laptop’s approved tailnet endpoint. Filter saved, discovered and manually entered LAN candidates, including QR and USB pairing data. Preserve certificate pinning on requests, streams and reconnects. Show whether the active link is USB, verified tailnet or offline. The existing agent groups network sessions under “Wi-Fi,” so that label alone cannot prove the route.
- **Pass when** the J6 performs a harmless panel read with USB unplugged, the laptop observes the corresponding connection to its Tailscale address from the enrolled J6, and the phone rejects wireless use with Tailscale off on the same Wi-Fi. Check that an unrelated tailnet peer and an ordinary LAN client cannot reach the agent and that desktop settings remain loopback-only.

### 3. Make pairing and revocation specific to each handset

- Enroll each handset through physical USB or a locally initiated, expiring QR exchange with fingerprint confirmation. Issue an independent random wireless credential per enrollment. Store its verifier and permissions on the agent. Derive the authorized handset from the verified credential before honoring device IDs, page assignments or action requests.
- Give the owner a local list of paired devices with last use, scopes and an individual revoke control. Revocation must invalidate new requests and terminate or reauthorize existing streams. Keep phone, USB, webhook and home-service credentials separate. Define conservative defaults for clipboard, notifications, microphone, Intercom and command execution. Grant only the features the owner uses.
- Wrap handset secrets using an Android Keystore key, exclude credential material from cloud and device-transfer backups, and test on Android 10. Migrate existing pairings through trusted re-enrollment, then disable the shared wireless token. Do not let that token automatically enroll a new credential. Keep USB available throughout cutover. [Android Keystore](https://developer.android.com/privacy-and-security/keystore)
- **Pass when** revoking a test enrollment stops its open stream and subsequent requests, a second enrolled client continues to work, the legacy shared token is refused after cutover, and a restored app requires fresh pairing. A changed laptop certificate must prompt trusted re-pairing.

### 4. Protect the service and device boundaries

- Enforce the configured home-server hostname, HTTPS, expected service paths and allowed ports for direct probes and link opening. Use normal certificate validation for home-server HTTPS. Report a validated route, a required login, and an authorized operation as separate outcomes. Label a laptop-mediated result “via laptop” and expire cached reachability.
- Enforce read-only credentials for dashboard reads. Give the Intercom uploader only upload permission if enabled. Require service-side authorization for writes even when two applications share a port. Require explicit user confirmation for sensitive voice or desktop actions. Keep credentials, pairing URLs, clipboard content, audio, transcripts and notification bodies out of diagnostic logs.
- Use HTTPS for remote widgets in the proposed secure profile. Identify any existing HTTP-only widget before migration and show the owner which feature needs an HTTPS endpoint. Keep the bundled WebView panel working and test its origin protections. Keep the device locked, authorize ADB only for the trusted laptop, and assess a supported handset before enabling high-impact controls on the J6. [Android network security configuration](https://developer.android.com/privacy-and-security/security-config)
- **Pass when** a direct phone login and harmless service read succeed with the laptop off, the screen distinguishes an expired login from a network outage, and an unprivileged service account cannot perform a write. Test Intercom authorization using a fixture or a designated test destination.

### 5. Verify failure handling and recovery

| Exercise | Acceptance evidence |
| --- | --- |
| Cable removed, VPN interrupted, laptop restarted before Tailscale, or network changed | Accurate status, no credential sent on a disallowed route, and automatic recovery on the approved route. USB recovery still works. |
| Wrong agent certificate, invalid service certificate, expired QR or revoked credential | The client refuses the connection or the agent denies the request. No silent re-pairing, downgrade or reuse of the old credential. Use controlled fixtures for these checks. |
| Lost J6 | Disable its Tailscale node, revoke its PhoneBox enrollment and relevant service sessions, and verify the old enrollment stays denied. While the shared token still exists, rotate it and re-pair remaining clients. |
| Sensitive action and service status | No duplicated action after reconnect. A service challenge is shown as “sign-in required.” A cached or laptop-only result cannot produce a direct-phone success indicator. |
| Release and rollback | Run agent authorization, USB, pairing and Android TLS regression tests. Repeat on the real J6 with and without the cable. Record versions, route, certificate result and status codes only. If wireless rollout fails, return to USB while correcting the rule or pairing. Keep compromised or retired credentials revoked. |

**First implementation milestone.** Complete phases 1 and 2 and capture a real J6 wireless pass plus both denial checks. Complete the credential migration, service checks and loss drill before relying on wireless PhoneBox for sensitive controls. Tailscale encrypts device-to-device traffic with WireGuard, including relayed traffic. Endpoint identity, PhoneBox permissions and the home services’ own authorization each need their own acceptance evidence. [Tailscale encryption](https://tailscale.com/docs/concepts/tailscale-encryption)

## Implementation references

- Laptop bindings, authorization and QR claims — [Program.cs](../../../agent/PhoneBox.Agent/Program.cs), [RequestGate.cs](../../../agent/PhoneBox.Agent/RequestGate.cs), [Lan.cs](../../../agent/PhoneBox.Agent/Lan.cs), [Pairing.cs](../../../agent/PhoneBox.Agent/Pairing.cs) and [UsbLink.cs](../../../agent/PhoneBox.Agent/UsbLink.cs).
- Handset routing, pinning, credential storage and cleartext policy — [AgentLink.kt](../../../android/app/src/main/java/net/oxog/phonebox/deskpanel/AgentLink.kt), [UsbKey.kt](../../../android/app/src/main/java/net/oxog/phonebox/deskpanel/UsbKey.kt) and [network_security_config.xml](../../../android/app/src/main/res/xml/network_security_config.xml).
- Home-server probes, service launches and Intercom forwarding — [PanelHome.kt](../../../android/app/src/main/java/net/oxog/phonebox/deskpanel/PanelHome.kt), [panel-home.js](../../../android/app/src/main/assets/www/panel-home.js) and [PanelHome.cs](../../../agent/PhoneBox.Agent/PanelHome.cs).
