# MediaSFU Interactive Classroom

A standalone React classroom starter with three integration angles over one
MediaSFU room:

- **Build it yourself** — a fully custom, headless classroom surface.
- **Use MediaSFU building blocks** — custom classroom layout with MediaSFU
  background, poll, breakout, whiteboard, and recording components.
- **Start from the complete room UI** — the standard modern room rendered from
  the same engine, with supported overrides.

The application includes teacher and learner views, single-use learner links,
camera and microphone policy, polls, a shared whiteboard, virtual backgrounds,
breakout-room assignment and navigation, screen sharing, recording controls,
and clean room teardown.

## Run locally

Requirements: Node.js 22 or newer and MediaSFU API credentials.

```bash
npm install
cp server/.env.example server/.env
npm run dev
```

In a second terminal:

```bash
npm run dev:web
```

Open <http://127.0.0.1:4179>. Put your credentials only in `server/.env`; that
file is ignored by Git. The browser receives short-lived room responses and
single-use invitation references, never the reusable API key.

## How the room flow works

1. The teacher starts a six-person webinar classroom through the local proxy.
2. The server calls the MediaSFU room API with private credentials and an
   `Idempotency-Key`.
3. The teacher creates named, single-use learner links.
4. A learner redeems a link; the server performs the join and returns only that
   participant's room response.
5. Leaving tears down local media. Ending the class also asks the server to
   close the room.

The classroom UI in `apps/react/src/showcase` is copied from the corresponding
MediaSFU showcase. The standalone adapter changes only routing and backend
authority. This keeps the design and room behavior aligned with the live
reference while making the repository independently runnable.

## What it looks like

These screenshots are from the built teacher surface before a room is started;
they contain no room links, tokens, or participant data.

![Interactive Classroom landing](docs/images/interactive-classroom-idle-landing.png)

![Three integration choices](docs/images/interactive-classroom-integration-choices.png)

![Teacher controls](docs/images/interactive-classroom-idle-controls.png)

## Before deployment

Set `CORS_ORIGIN` to the one exact HTTPS origin that serves your classroom.
The reference server rejects room mutations from every other browser origin;
wildcard CORS is not supported. Connect the teacher routes to your application's
authenticated host session and authorize each room against that user before
putting the starter on a public origin. Origin validation is a browser boundary,
not a replacement for authentication or room ownership.

Keep room grants and invitation references short-lived and server-controlled.
For a multi-instance deployment, replace the included in-memory grant store
with a shared, access-controlled store that preserves single-use redemption and
idempotent retry behavior.

## Custom UI lessons demonstrated here

- Keep one room engine and consume its latest parameter publication.
- Let MediaSFU own modal visibility and processing lifecycle.
- Render local camera from the resolved stream so virtual-background self-view
  matches what remote participants receive.
- Save breakout assignments before Start, then let the SDK perform the room
  membership transition and consumer pause/resume flow.
- Render every prepared remote-audio component, even when its video card is not
  on the current page.
- Surface every failed or refused headless action in visible application UI.

The implementation is built with
[`mediasfu-reactjs`](https://www.npmjs.com/package/mediasfu-reactjs) 4.3.4 or
newer. Start with `apps/react/src/showcase/InteractiveClassroomExperience.js`
for the teacher flow and
`apps/react/src/showcase/InteractiveClassroomParticipantExperience.js` for the
single-use learner flow.

## Validate

```bash
npm test
npm run build
npm run check:public
```

Before production, run a two-device acceptance pass for create, invite, join,
two-way camera and microphone, background processing, polls, whiteboard,
breakout navigation, reconnect, participant leave, host end, and teardown.

## License

MIT. See [LICENSE](LICENSE).
