# Cloud-PC

A real Linux computer that several people use at the same time through a link.

Everyone gets their own screen on the same machine, or works together on one screen with their own mouse pointer. Anyone can branch off a copy of the whole PC, try something there and merge it back.

![Two people on one shared screen, a third one in a branch](docs/screenshot.jpg)

## Start

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) and [Node.js](https://nodejs.org) 24 or newer.

On Windows, double-click `start.cmd`. Everywhere else:

```
npm install
npm start
```

The host page opens in your browser. The first time, click **Set up Linux**. It downloads the desktop once and takes several minutes, longer if Docker stores its data on a hard disk.

## What you can do

- **Own screens.** Up to 8 people per PC, each with their own desktop, on the same files and programs.
- **One screen together.** Click someone's screen at the bottom. Two people can type into two windows at the same time.
- **Branch off and merge back.** A branch is a full copy. Merging shows every changed file and new program, and asks when both sides changed the same lines.
- **Phone.** The same link works on a phone, with its own layout and keyboard.
- **Files and programs.** Upload, download, drag files in, install programs with one click or like on any Linux.
- **Move to another computer.** Save the PC as a file and open it with Cloud-PC somewhere else.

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

- `web/` is the page (React). It decodes H.264 with WebCodecs and falls back to JPEG pictures.
- `host/` serves the page, checks who may do what and controls Docker.
- `image/` is the Linux desktop (Debian, Xfce). `image/agent/` runs one virtual screen per person, streams it and keeps everybody's keyboard focus apart.
- A branch is a Docker commit. A merge compares each file with the state before the branch, like Git does.

`data/` holds the people and PCs of this computer, including access keys. Never share or commit it. The files inside the PCs are stored by Docker.

Change limits with environment variables: `CLOUDPC_MEMORY_GB`, `CLOUDPC_CPUS`, `CLOUDPC_MAX_RUNNING`, `CLOUDPC_PORT`, `CLOUDPC_HOME_PORT`. Set `CLOUDPC_OPEN=0` to not open the browser.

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
- The PC is only reachable while the host computer is on.
