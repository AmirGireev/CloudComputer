# Cloud-PC

Cloud-PC is a real Linux computer that a whole team opens with a link. Everyone gets their own screen, or you work together on the same one.

**Website:** [Open Cloud-PC](https://cloudcomputer-site.vercel.app/)

**Built with:** Electron, React, TypeScript, Node.js, Python, Docker

## 1. Working on one screen

Everyone has their own mouse pointer and can type at the same time.

<img src="media/cloudpc-together.gif" alt="One person writes code while another tests the web shop on the same screen" width="100%">

## 2. A screen for everyone

Up to eight people each get their own desktop, with the same files and programs. One click switches to the screen of someone else.

<img src="media/cloudpc-screens.gif" alt="Switching between the screens of four people" width="100%">

## 3. Trying things in a copy

Copy the whole PC to try something out. Merging shows which files changed and only asks when both sides edited the same place.

<img src="media/cloudpc-copy.gif" alt="Merging a new shop design from a copy back into the main PC" width="100%">

## Start

Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and run `Cloud-PC-Setup.exe` from the [latest release](https://github.com/AmirGireev/CloudComputer/releases/latest). Or start it from the source with [Node.js](https://nodejs.org) 24 or newer:

```
npm install
npm start
```

All features, limits and how it works: [Guide](docs/guide.md)
