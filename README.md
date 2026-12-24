# MediaSFU Interactive Classroom: teach live, with polls, whiteboard and groups

A teacher opens a class, sends each learner a private link, and everybody is in one live lesson. You get the teacher's page, the learner's page and the backend in React, and you decide how much of the screen you draw yourself.

[Live demo](https://mediasfu.com/showcases/interactive-classroom) · [Docs](https://mediasfu.com/docs/) · [Get a free key](https://mediasfu.com/api-keys)

![A teacher with learners in the room and on the screen](https://mediasfu.com/images/usecases/interactive-classroom-wide-1120.webp)

## What you get

- **A lesson with everything in it:** cameras, microphones, screen sharing, polls, a shared whiteboard, group rooms, backgrounds and recording controls.
- **A teacher in charge:** who may speak, who may show their camera, and which learner goes to which group.
- **Deaf learners included, if you switch it on:** an avatar signs what is said in class.
- **One private link per learner.** It works once and ends after an hour.
- **Three ways to build the screen,** side by side: draw all of it, mix your layout with our parts, or start from our complete room.

![The three ways to build the classroom, in the running app](docs/images/interactive-classroom-integration-choices.png)

## Quick start

You need Node.js 22 and an API username and key from [mediasfu.com/api-keys](https://mediasfu.com/api-keys). Start with a sandbox key. Every account has 50,000 free minutes that never expire, no card needed.

**1. Start the backend.**

```bash
git clone https://github.com/MediaSFU/mediasfu-interactive-classroom.git
cd mediasfu-interactive-classroom
npm install
cp server/.env.example server/.env
```

Put your API username and key into `server/.env`, then:

```bash
npm run dev
```

**2. Start the classroom, in a second terminal.**

```bash
cd mediasfu-interactive-classroom
npm run dev:web
```

**3. Teach.** Open <http://127.0.0.1:4179>, enter your name and choose **Start the class**. When you are in, create a learner link and open it in another browser. You should see the learner in your class.

## How it works

```text
Teacher ── start, invite, end ──▶ server/ (your API key) ──▶ MediaSFU room
Learner ── private link ────────▶ server/
Both    ◀──────── video, voice, polls, whiteboard ───────▶ MediaSFU room
```

A class has 6 places, the teacher included, and lasts up to two hours. Both numbers are in `server/src/app.mjs`. The teacher's page is `apps/react/src/showcase/InteractiveClassroomExperience.js`, the learner's `InteractiveClassroomParticipantExperience.js`.

## Settings

All in `server/.env`:

| Name | What it does | Without it |
| --- | --- | --- |
| `MEDIASFU_API_USERNAME`, `MEDIASFU_API_KEY` | Your account | no classes |
| `PORT` | Where the backend listens, on this computer only | `8789` |
| `CORS_ORIGIN` | The one web address that may use it | `http://127.0.0.1:4179` |
| `MEDIASFU_UPSTREAM_TIMEOUT_MS` | How long to wait for MediaSFU | `8000` |
| `MEDIASFU_MAX_STATE_ENTRIES` | How many links and classes it remembers | `2000` |
| `SIGN_LANGUAGE` | `asl` or `bsl`: a signing avatar in every class | off |
| `MEDIASFU_ROOM_API_URL` | Where rooms are created | MediaSFU Cloud |

## A class with Deaf learners

Set `SIGN_LANGUAGE=asl` (American Sign Language) or `bsl` (British Sign Language). A 3D avatar joins every class and signs what the
teacher and the learners say in English, a few seconds behind them. It doesn't use up a learner's place.

- Speak in short sentences, one person at a time, and keep the avatar in view.
- Schools often have rules of their own: check them. A qualified interpreter can join the same class.
- It needs your account's production key, a paid plan and sign credit, $0.06 a minute. We turn it on for your account when you ask
  [support](https://mediasfu.com/support). [How it works](https://mediasfu.com/docs/usage/sign-assist/)

## Before you go live

- Let only signed-in teachers start a class. `CORS_ORIGIN` keeps other websites out, but it isn't a sign-in.
- Keep the API key on the server, never in a web page.
- Use HTTPS, and tell learners before you record.
- Links and classes are kept in memory. With more than one server, or to survive a restart, move them to a shared database.
- Try a whole lesson with two devices: camera, sound, polls, whiteboard, groups, and a lost connection.

## Problems?

| What you see | What to do |
| --- | --- |
| "Backend MediaSFU credentials are not configured" | Fill in `server/.env` and restart the backend |
| The link can't be created yet | It unlocks when the teacher is in the room |
| "Learner invitation is invalid or already used" | Each link works once. Create a new one |
| A name is refused | Use letters, digits and single spaces, starting with a letter: up to 10 characters for the teacher, 24 for a learner |
| No camera or microphone | Allow both. Browsers allow them only on `localhost` or HTTPS |

## More

- [React SDK guide](https://mediasfu.com/docs/sdks/reactjs/) · [Build your own screens](https://mediasfu.com/docs/usage/headless/) · [MediaSFU for education](https://mediasfu.com/solutions/edtech)
- Check your changes: `npm test` and `npm run build`
- Questions: support@mediasfu.com or the [forum](https://mediasfu.com/forums)

[MIT licence](LICENSE)
