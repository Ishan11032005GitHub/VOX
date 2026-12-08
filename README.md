# Vox — Real-time AI Voice Agent

A React + Vite + TypeScript voice interface with an Express credential service and native OpenAI Realtime speech-to-speech over WebRTC.

## What is implemented

- Browser microphone capture with echo cancellation, noise suppression and automatic gain control.
- Direct WebRTC audio streaming to the OpenAI Realtime API; audio does not proxy through Express.
- Server-minted, short-lived Realtime client credentials. The permanent API key stays on the server.
- GA Realtime session configuration (`type: realtime`) with semantic VAD, automatic response creation and interruption of a current response when the user starts speaking.
- Explicit interrupt control sends `response.cancel` and `output_audio_buffer.clear`.
- Remote audio playback and an audio-reactive orb driven by the received audio stream.
- Live input transcription and generated speech transcript events; no simulated transcript content.
- English, Hindi and Hinglish style instructions, AI identity disclosure and concise conversational defaults.
- Microphone mute, end-call cleanup, permission/error states, connection state, round-trip time and packet-loss diagnostics.
- Responsive dark UI and reduced-motion support.

## Architecture

```text
React browser
  ├─ getUserMedia (AEC + noise suppression + AGC)
  ├─ RTCPeerConnection ───────────────► OpenAI Realtime (audio in/out)
  ├─ DataChannel ◄────────────────────► Realtime events and transcripts
  └─ POST /api/realtime/token ────────► Express
                                          └─ POST /v1/realtime/client_secrets
                                             (permanent API key stays here)
```

The browser uses the short-lived `value` returned by the server to authenticate its SDP offer to `https://api.openai.com/v1/realtime/calls`. The session retains context for the lifetime of the Realtime session. Cross-session persistent memory is intentionally not claimed or implemented; it needs a user identity, consent, storage policy and retention controls.

## Requirements

- Node.js 20.19+ (or a current supported Node 22 release) and npm.
- An OpenAI API key with Realtime API access and billing enabled.
- A modern browser with WebRTC and microphone support.
- HTTPS in deployed environments (localhost is allowed for development).

## Local development

1. Copy the environment template:

   ```bash
   cp .env.example server/.env
   ```

2. Add your permanent API key to `server/.env`:

   ```env
   OPENAI_API_KEY=sk-...
   PORT=3001
   CLIENT_ORIGIN=http://localhost:5173
   ```

3. Install and run:

   ```bash
   npm install
   npm run dev
   ```

4. Open <http://localhost:5173>, allow microphone access, and select **Start a conversation**.

The Vite dev server proxies `/api` to Express on port 3001. The browser receives only an expiring client credential. Never place `OPENAI_API_KEY` in a `VITE_` variable or client source.

## Configuration

Server configuration lives in `server/src/config.ts`:

- `REALTIME_MODEL` — defaults to `gpt-realtime-2.1` (override only with a model currently available to your API account).
- `REALTIME_VOICE` — defaults to `marin`.
- Semantic VAD eagerness defaults to `auto`; choose `low` to wait longer or `high` to respond sooner.
- Input transcription uses `gpt-4o-mini-transcribe` for transcript display. The speech model itself still consumes audio directly.

## Production deployment

- Build with `npm run build`.
- Run the API using `npm --workspace server start`.
- Serve `client/dist` from a static host or reverse proxy.
- Set `CLIENT_ORIGIN` to the exact production origin and configure the frontend's `/api` route to the Express service.
- Store `OPENAI_API_KEY` in your hosting provider's secret manager.
- Terminate TLS at the edge. Use HTTPS for microphone access.
- Add real application authentication before exposing `/api/realtime/token` publicly. The included rate limit is abuse mitigation, **not user authentication**. For multi-user production, derive a stable privacy-preserving safety identifier from the authenticated user and send it as `OpenAI-Safety-Identifier` on the credential request.
- Restrict CORS to the deployed frontend origin. Do not enable wildcard CORS with credentials.
- Monitor API spend and set account/project usage limits.

### Deploy to Render

The root `render.yaml` configures one Node web service that builds and serves both the React client and Express API from the same origin.

1. Push this project to a GitHub, GitLab, or Bitbucket repository.
2. In Render, choose **New → Blueprint**, connect that repository, and select the branch containing `render.yaml`.
3. Enter `OPENAI_API_KEY` when Render prompts for the secret, then apply the Blueprint.
4. Wait for the `/api/health` health check to pass and open the service URL.

The service derives its allowed browser origin from Render's `RENDER_EXTERNAL_URL`; `PORT` is supplied by Render. The Blueprint uses Render's free plan, which may spin down after inactivity and have a cold start. Change `plan` in `render.yaml` if you need an always-on service.

## Verification

```bash
npm install
npm run build
npm test
```

### Manual browser acceptance checks

1. **Microphone permissions:** deny permission and confirm a clear error; allow permission and start a session.
2. **Real audio path:** speak a unique phrase and confirm it appears as a user transcript; confirm the assistant's generated transcript and audible response arrive.
3. **Barge-in:** while the assistant speaks, start talking. Semantic VAD should interrupt the current response. Also test the explicit Interrupt control.
4. **Mute:** mute, speak, and verify no user audio is sent; unmute and verify speech resumes.
5. **Session continuity:** ask a follow-up using a pronoun or reference to the prior turn and confirm the same session retains context.
6. **Cleanup:** end the call and verify the microphone indicator turns off and audio stops.
7. **Network failure:** disable network during a call; verify the automatic reconnect attempt, restored transcript context and manual retry after a failed attempt.
8. **Diagnostics:** verify RTT and packet-loss values populate only when the browser reports those WebRTC stats.

## Latency and diagnostics

The diagnostics panel reads `RTCPeerConnection.getStats()` for round-trip time and inbound packet loss. Values remain `—` until the browser provides the corresponding statistic. These are transport diagnostics, not model time-to-first-audio measurements. No synthetic latency values are generated.

## Known limitations / production hardening

- Live end-to-end audio cannot be verified in a headless build environment. It requires a valid API key, browser microphone permission, network access and an actual audio device.
- Application-level authentication is not bundled because no identity provider was specified. Add it before public deployment; the credential endpoint must not be treated as public anonymous access.
- Session context is in-memory at the Realtime service for the active call. Durable cross-session memory is not implemented.
- A single automatic reconnect is attempted after a transport drop. The recent visible transcript is supplied as continuity context to the new session. If that attempt fails, the user can manually retry; browser permission and network policy still apply.
- Browser support and autoplay policies vary. Serve over HTTPS and test the target browsers/headsets.
- `getStats()` availability and metric names differ by browser; missing metrics are displayed as unavailable, not estimated.

## API references

- [Realtime API getting started](https://developers.openai.com/api/docs/guides/realtime)
- [WebRTC connection guide](https://developers.openai.com/api/docs/guides/voice-webrtc)
- [Create Realtime client secret](https://developers.openai.com/api/reference/resources/realtime/subresources/client_secrets/methods/create)
- [Realtime VAD](https://developers.openai.com/api/docs/guides/realtime-vad)
