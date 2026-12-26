# Cloud-PC

A real Linux computer for teams that write code together, opened through a link.

Everyone gets their own screen on the same machine, or works together on one screen with their own mouse pointer. Anyone can try something in a copy of the whole PC and bring the changes back.

![Two people work on a web shop on one shared screen](docs/screenshot.jpg)

## Start

**Windows app:** run `Cloud-PC-Setup.exe` from the [latest release](https://github.com/AmirGireev/CloudComputer/releases/latest). It opens in its own window, starts [Docker Desktop](https://www.docker.com/products/docker-desktop/) for you, or shows where to get it. The first time, click **Set up Linux**. It downloads about 1.5 GB once, needs about 6 GB of space and takes 10 to 30 minutes, longest if Docker stores its data on a hard disk.

Close the window and the PCs keep running. Open or quit Cloud-PC with its symbol next to the clock.

**From the source, on any system:** you need Docker and [Node.js](https://nodejs.org) 24 or newer. The page opens in your browser. On Windows, `start.cmd` does both steps.

```
npm install
npm start
```

## What you can do

- **Own screens.** Up to 8 people per PC, each with their own desktop, on the same files and programs.
- **One screen together.** Click someone's screen at the bottom. Two people can type into two windows at the same time.
- **Try things in a copy.** A copy has all files and programs. Bringing it back shows every changed file and new program, and asks when both sides changed the same lines.
- **Second monitor.** **Add screen** opens a second window. Drag it to your other monitor and move programs between the two.
- **Phone.** The same link works on a phone, with its own layout and keyboard.
- **Tools for coding.** VS Code, Node.js, Python and Git are installed, with [ArtCraft](https://getartcraft.com) programs for documents, spreadsheets, slides and PDF files. Java, C and C++, Go, Rust, PHP, Firefox and more are one click away.
- **Files.** Upload and download files or whole folders, or drag them in.
- **Work without the host.** Under **Invite** the host can allow people to turn a PC on. The host's computer and Cloud-PC still have to run, so there is a setting to start it with Windows.
- **Hand it over.** A one-time link moves a whole PC to someone else's Cloud-PC. Or save it as a file and open that somewhere else.
- **Settings.** The host decides how many people fit in, how much memory and processor each PC may use and how many PCs run at once.

## Ask an AI

Claude, ChatGPT or Gemini can do a task in the PC, on its own screen that everyone can watch. Each person uses their own key from [Anthropic](https://platform.claude.com/settings/keys), [OpenAI](https://platform.openai.com/api-keys) or [Google](https://aistudio.google.com/apikey) and pays that company for it.

- The key stays in the memory of the host program. It is never written to disk, never gets into the shared PC and is gone when Cloud-PC closes. The person who runs Cloud-PC could still read it, so use it only on a host you trust.
- You see the approximate cost, set a limit (50 cents by default) and can stop the AI at any time.
- Each AI starts with its cheap model. A stronger one can be chosen.
- It asks before steps that the provider marks as risky.
- Guests on the home network cannot enter a key, because that connection is not encrypted.

## Who can reach it

Nobody but your own computer, until you change it under **Invite**.

| Setting | Who can join | Notes |
| --- | --- | --- |
| Off | This computer | |
| My home network | Devices on the same Wi-Fi with the link | Plain http, so no sound and a simpler picture |
| The internet | Anyone with the link | Temporary Cloudflare address, starts only when you turn it on |

A shared PC cannot reach your files, your computer or your home network, only the internet. Everyone with the link has full rights inside the shared PC, so send it only to people you trust, and do not sign in to important accounts there. Guests can fill your disk or use your internet connection.

## How it works

```
browser  <-- video, sound, input -->  host (Node.js)  <-->  agent in each PC (Python, Docker)
```

- `app/` is the Windows app (Electron). It runs the host and shows the page.
- `web/` is the page (React). It decodes H.264 with WebCodecs and falls back to JPEG pictures.
- `host/` serves the page, checks who may do what, controls Docker and talks to the AI services.
- `image/` is the Linux desktop (Debian, Xfce). `image/agent/` runs one virtual screen per person, streams it and keeps everybody's keyboard focus apart.
- `site/` is the website with the download.
- A copy is a Docker commit. Bringing it back compares each file with the state before the copy, like Git does.

`data/` (in the Windows app: `%APPDATA%\Cloud-PC\data`) holds the people and PCs of this computer, including access keys. Never share or commit it. The files inside the PCs are stored by Docker.

VS Code and Chrome run without their own sandbox, because the container around the PC already separates it from your computer.

Change the ports with `CLOUDPC_PORT` and `CLOUDPC_HOME_PORT`. Set `CLOUDPC_OPEN=0` to not open the browser.

## Build the Windows app

```
npm run app
npm run installer
```

`app` starts it from the source, `installer` writes `release/Cloud-PC-Setup.exe`. The installer is not signed, so Windows warns before it runs.

## Tests

```
npm run check
npm test
npm run test:agent
npm run test:live
```

`test:live` needs Docker and the finished setup. It creates its own PCs with two simulated people and deletes them afterwards.

## Limits

- Linux only, Windows programs do not run.
- No graphics card inside the PC, so 3D games and long HD videos are slow.
- The PC is only reachable while the host computer is on and Cloud-PC runs.
- Everyone who opens VS Code needs about 1 GB of memory.
- PCs made with an older version keep their programs. New ones can be added with one click.
