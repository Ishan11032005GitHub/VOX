# Vox — Real-time AI Voice Agent

A React + Vite + TypeScript voice interface with an Express credential service and Gemini Live speech-to-speech over WebSockets.

## What is implemented

- Browser microphone capture with echo cancellation, noise suppression and automatic gain control.
- Direct streaming audio to Gemini Live using 16 kHz PCM input and 24 kHz PCM output.
- Server-minted, single-use ephemeral tokens. The permanent Gemini API key stays on the server.
- Live user and assistant transcripts, an audio-reactive orb, and automatic speech interruption (barge-in).
- Microphone mute, stop-audio control, session cleanup, connection state and one automatic reconnect attempt.
- English, Hindi and Hinglish style instructions and AI identity disclosure.
- A required audience and data-use confirmation before voice sessions.
- Responsive dark UI and reduced-motion support.

## Architecture

```text
React browser
  ├─ getUserMedia + Web Audio API (PCM audio)
  ├─ WebSocket ───────────────────────► Gemini Live API
  └─ POST /api/realtime/token ────────► Express
                                          └─ POST /v1beta/auth_tokens
                                             (permanent API key stays here)
```

The browser receives a single-use ephemeral token that can start a Live API WebSocket session. The Express service does not proxy live audio.

## Free-tier terms and audience

This project defaults to Google's unpaid Gemini API quota for `gemini-4-live`. It is limited by account-specific quotas and availability; it is not guaranteed to be unlimited or always available.

Before starting a session, users must confirm they are at least 18 and outside the EEA, Switzerland, and the UK. Google states that content submitted through unpaid services—including audio, prompts, transcripts, and responses—may be used to improve Google products and may be processed by human reviewers. Do not send sensitive, confidential, or personal information.

The confirmation is a user self-attestation, **not** technical age verification or IP geoblocking. For a public deployment that needs enforceable regional restrictions, put VOX behind a trusted geoblocking/authentication layer before enabling Gemini access. Do not use the free tier for users in the EEA, Switzerland, or UK; Google's terms require paid services for API clients available in those regions.

## Requirements

- Node.js 20.19+ (or a current supported Node 22 release) and npm.
- A Gemini API key with Gemini Live API access.
- A modern browser with Web Audio, WebSockets and microphone support.
- HTTPS in deployed environments (localhost is allowed for development).

## Local development

1. Copy the environment template:

   ```bash
   cp .env.example server/.env
   ```

2. Add your Gemini API key to `server/.env`:

   ```env
   GEMINI_API_KEY=your-gemini-api-key
   PORT=3001
   CLIENT_ORIGIN=http://localhost:5173
   ```

3. Install and run:

   ```bash
   npm install
   npm run dev
   ```

4. Open <http://localhost:5173>, review the data-use notice, allow microphone access, and select **Start a conversation**.

The Vite dev server proxies `/api` to Express on port 3001. The browser receives only a short-lived token. Never place `GEMINI_API_KEY` in a `VITE_` variable or client source.

## Production deployment

- Build with `npm run build`.
- Run the API using `npm --workspace server start`.
- Serve `client/dist` from a static host or reverse proxy.
- Set `CLIENT_ORIGIN` to the exact production origin.
- Store `GEMINI_API_KEY` in your hosting provider's secret manager.
- Terminate TLS at the edge. Use HTTPS for microphone access.
- The token endpoint applies origin checks, rate limits and an eligibility assertion. These are abuse mitigations, **not user authentication**. Add real authentication and enforceable audience/region restrictions before treating the public app as a production service.

### Deploy to Render

The root `render.yaml` configures one Node web service that builds and serves both the React client and Express API from the same origin.

1. Push this project to a GitHub, GitLab, or Bitbucket repository.
2. In Render, choose **New → Blueprint**, connect that repository, and select the branch containing `render.yaml`.
3. Add `GEMINI_API_KEY` as a secret in Render. The old `OPENAI_API_KEY` is no longer used.
4. Wait for the `/api/health` health check to pass and open the service URL.

The service derives its allowed browser origin from Render's `RENDER_EXTERNAL_URL`; `PORT` is supplied by Render. The Blueprint uses Render's free plan, which may spin down after inactivity and have a cold start.

## Verification

```bash
npm install
npm run build
npm test
```

### Manual browser acceptance checks

1. **Eligibility and disclosure:** confirm no session can start until the age, region, and data-use notice is accepted.
2. **Microphone permissions:** deny permission and confirm a clear error; allow permission and start a session.
3. **Real audio path:** speak a unique phrase and confirm it appears as a user transcript; confirm the assistant transcript and audible response arrive.
4. **Barge-in:** talk while the assistant speaks and confirm its response is interrupted. Also test **Stop audio**.
5. **Mute:** mute, speak, and verify no user audio is sent; unmute and verify speech resumes.
6. **Session continuity:** ask a follow-up that refers to the previous turn.
7. **Cleanup:** end the call and verify the microphone indicator turns off and audio stops.
8. **Network failure:** disable network during a call; verify the reconnect attempt, restored transcript context and manual retry after failure.

## Known limitations

- Live end-to-end audio requires a valid Gemini API key, available account quota, browser microphone permission, network access and an actual audio device.
- Gemini Live sessions have service-side lifetime and quota limits. The client attempts one reconnect and supplies recent visible transcript context; durable cross-session memory is not implemented.
- `Stop audio` silences local playback; speaking over the assistant uses Gemini Live's automatic barge-in behavior.
- Application-level authentication and server-enforced IP geoblocking are not bundled. The eligibility confirmation is self-attested and can be bypassed by direct API clients.
- Browser support and autoplay policies vary. Serve over HTTPS and test target browsers.

## API references

- [Gemini Live API overview](https://aistudio.google.com/docs/live-api)
- [WebSocket integration guide](https://aistudio.google.com/docs/live-api/get-started-websocket)
- [Ephemeral tokens](https://aistudio.google.com/docs/live-api/ephemeral-tokens)
- [Gemini Live API rate limits](https://aistudio.google.com/docs/rate-limits#gemini-4-live)
- [Gemini API terms](https://aistudio.google.com/docs/terms)
