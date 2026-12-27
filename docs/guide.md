# Cloud-PC guide

How to start Cloud-PC, everything it can do and how it works. The short version is in the [README](../README.md).

## Start

**Windows app:** run `Cloud-PC-Setup.exe` from the [latest release](https://github.com/AmirGireev/CloudComputer/releases/latest). It opens in its own window. Linux PCs need [Docker Desktop](https://www.docker.com/products/docker-desktop/), and Cloud-PC opens it when you turn one on or make a new one. The first time, click **Start Docker** and **Set up Linux**. It downloads about 1.8 GB once, needs about 7 GB of space and takes 10 to 30 minutes, longest if Docker stores its data on a hard disk.

Close the window and the PCs keep running. Open or quit Cloud-PC with its symbol next to the clock.

**Updates:** when a newer version exists, the start page shows it. Click **Update** and the app downloads it, closes for a moment and opens again. PCs that are on are turned off for it, after asking you.

**From the source, on any system:** you need Docker and [Node.js](https://nodejs.org) 24 or newer. The page opens in your browser. On Windows, `start.cmd` does both steps.

```
npm install
npm start
```

## What you can do

- **Own screens.** Up to 8 people per PC, each with their own desktop, on the same files and programs.
- **One screen together.** Click someone's screen at the bottom. Two people can type into two windows at the same time.
- **Try things in a copy.** A copy has all files and programs. Bringing it back explains in plain words what is different: the sentences that changed in a document, the cells in a table, both versions of a picture, new programs by name. It only asks when both sides changed the same place. You can decide for each file or for all at once. Settings and logs of programs stay as they are. Two copies can be merged with each other too, and every merge can be undone.
- **Go back in time.** The PC saves itself every 5 minutes when something changed. **History** shows the moments with a picture and what would change. Going back can be undone as well.
- **More screens.** **Add screen** gives you up to four. They lie on one pile at the bottom, point at it to choose. **Others can only watch** counts for one screen at a time. The whole row can be folded away.
- **Your own computer as a screen.** **My own PC** shows your real computer, or one window of it, to the others on the PC. At first they only watch. From the Windows app you can let single people use your mouse and keyboard, and one click ends it. Everyone's pointer is visible on it. In a normal browser others can only watch. Keys arrive as real key presses, so games react to them too. When a game holds the mouse, click into it to look around, Esc frees your mouse. The others hear your PC too once they turn on **Sound** at the bottom, for one window only that program. Discord, Teams and similar programs are left out, so nobody hears an echo, but a call in a browser or a game is not. Turn **With sound** off if nobody should hear anything.
- **Picture quality.** **Low** is a smaller picture with 30 pictures a second, for a slow line or a busy computer. **Normal** is what most people need. **High** is the sharpest. The host sets it for each Linux PC under **Settings**. For your own computer you choose it where you show it, there **High** means Full HD with 60 pictures a second and about 11 Mbit/s of upload for each viewer, instead of 6. In the Windows app, **Only while somebody watches** records nothing until somebody opens your screen, and tells you when that happens.
- **A Windows PC as a Cloud-PC.** In the Windows app, **New PC** also offers **This Windows PC**. Friends join it by link, without Docker, Linux or extra memory. Docker can stay closed the whole time. It has no copies, no history and no separate screens.
- **Watch and work side by side.** Drag any screen out of the bottom row. It becomes a small live window, or a window of its own for your second monitor.
- **Phone.** The same link works on a phone, with its own layout and keyboard. **Full screen** under **More** hides all bars, the small arrow on the left brings them back. Hold your finger still for a right click.
- **Tools for coding.** VS Code, Node.js, Python, Git, the GitHub command line and SSH are installed, with [ArtCraft](https://getartcraft.com) programs for documents, spreadsheets, slides and PDF files. Chrome, VLC and a program for ZIP, RAR and 7z are installed too. Firefox, Java, C and C++, Go, Rust, PHP and more are one click away, and so are the apps of Claude and ChatGPT. Gemini has no Linux app, so it opens in a Chrome window of its own.
- **Your own dock.** Right click a program to pin it or to take it off the dock, and drag the icons into your order. A right click on the clock moves the dock to another side or changes its size, and its small arrow folds it away.
- **Find everything.** The magnifying glass at the bottom searches all installed programs and your files.
- **Files.** Upload and download files or whole folders, or drag them in. Cloud-PC asks before it copies, and you can cancel and keep working meanwhile. Drag a file from the desktop of the PC out of the picture to save it on your computer, or onto another screen in the row.
- **Graphics card.** If the computer of the host has a suitable card, the host can switch on **Use it for games and 3D** for a PC. Browser games and 3D pages run smoothly then. The card can also send the picture, which takes work off the processor.
- **Work without the host.** Under **Invite** the host can allow people to turn a PC on. The host's computer and Cloud-PC still have to run, so there is a setting to start it with Windows.
- **One PC on several computers.** Give a friend a one-time code, and the PC is on their computer too. Either of you can start it, even when the other computer is off.
- **Hand it over.** A one-time link moves a whole PC to someone else's Cloud-PC. Or save it as a file and open that somewhere else.
- **Settings for each PC.** The host can ban people, let them back in and decides how many people it has, how many screens each guest may open and how many copies there may be (both down to none), how much memory and processor it may use, and whether guests may add programs, invite others or turn it on. All of it can be set when the PC is created.

## Ask an AI

Claude, ChatGPT or Gemini can do a task in the PC, on its own screen that everyone can watch. Tick **Work on my screen** and it works on yours, with its own mouse pointer. Each person uses their own key from [Anthropic](https://platform.claude.com/settings/keys), [OpenAI](https://platform.openai.com/api-keys) or [Google](https://aistudio.google.com/apikey) and pays that company for it.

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
| The internet | Anyone with the link | Goes through Cloudflare, starts only when you turn it on. The Windows app needs no Docker for it |

The internet link always stays the same, so you send it once. If it was on, it comes back by itself when Cloud-PC starts again. While your computer is off, it says so and opens the PC as soon as it is back. Friends type their name once in each browser, a second browser or a private tab counts as a new person and gets a number behind the same name, and whoever may control your Windows PC may do so the next time too. Whoever may only watch can tap the picture and ask you. **New link** ends the old one. **Ban** next to a name keeps one person out of this PC, and **Unban** lets them back in with the same link. Whoever uses another browser and another name counts as a new person, only **New link** helps against that. Behind it, the website keeps the current address of your computer for up to 30 days, but not who is invited or what you do. If the website cannot be reached, you get a link that works until you turn it off.

A shared PC cannot reach your files, your computer or your home network, only the internet. The one exception is **My own PC**: whoever you allow to control your whole screen there can do what you can do on it, until you stop. Everyone with the link has full rights inside the shared PC, so send it only to people you trust, and do not sign in to important accounts there. Guests can fill your disk or use your internet connection.

## One PC on several computers

The code from **Use on several computers** works once. It is valid for two days while your Cloud-PC is open. After that both computers find each other on their own.

- The PC runs on one computer at a time. Whoever comes second joins there.
- Changes are sent every few minutes while both computers are on, and once more when the PC is turned off.
- If the other computer has changes that yours did not get, Cloud-PC warns you. You can wait, work in a copy or start anyway. When both changed the same file, both versions are kept.
- Copies and browser logins stay on the computer where they were made. Guests use the link of the computer where the PC is running.
- You can take it back at any time. Your friend keeps what they already have.

The connection is direct and encrypted, without an account. The computers find each other through the public [HyperDHT](https://github.com/holepunchto/hyperdht) network, which sees their internet addresses but not the content. Some routers do not allow a direct connection. Turn on **The internet** under **Invite** then, and it is used as a detour.

## How it works

```
browser  <-- video, sound, input -->  host (Node.js)  <-->  agent in each PC (Python, Docker)
```

- `app/` is the Windows app (Electron). It runs the host and shows the page.
- `web/` is the page (React). It decodes H.264 with WebCodecs and falls back to JPEG pictures.
- `host/` serves the page, checks who may do what, controls Docker and talks to the AI services.
- `image/` is the Linux desktop (Debian, Xfce). `image/agent/` runs one virtual screen per person, streams it and keeps everybody's keyboard focus apart.
- `image/agent/look/desktop.so` is built from `desktop.c` next to it, because the PCs have no compiler. It needs GTK 3 on Debian: `gcc -shared -fPIC -O2 -s desktop.c -o desktop.so $(pkg-config --cflags --libs gtk+-3.0 gio-unix-2.0) -ldl`.
- `site/` is the website with the download. `site/j/` opens fixed links, and `site/api/at.mjs` keeps the addresses in a Redis storage, which Vercel connects through `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Set `CLOUDPC_SITE` to use your own website.
- `media/` has the pictures of the README.
- A copy is a Docker commit. Bringing it back compares each file with the state before the copy, like Git does.
- The history keeps each version of a file once, for up to 14 days and 5 GB. It covers the home folder and programs, but not browser logins, settings of programs or files over 512 MB.

`data/` (in the Windows app: `%APPDATA%\Cloud-PC\data`) holds the people and PCs of this computer, including access keys. Never share or commit it. The files inside the PCs are stored by Docker.

Chrome runs with its own sandbox. `image/seccomp.json` allows the one thing it needs for that and otherwise matches the default rules of Docker. VS Code runs without its own sandbox, because the container around the PC already separates it from your computer.

Change the ports with `CLOUDPC_PORT` and `CLOUDPC_HOME_PORT`. Set `CLOUDPC_OPEN=0` to not open the browser.

## Build the Windows app

```
npm run app
npm run installer
```

`app` starts it from the source, `installer` writes `release/Cloud-PC-Setup.exe`. It first downloads [cloudflared](https://github.com/cloudflare/cloudflared), the program for the internet link, and checks that it is the expected file. For the update in the app, a release needs `latest.yml` next to the installer. The installer is not signed, so Windows warns before it runs.

## Tests

```
npm run check
npm test
npm run test:agent
npm run test:live
```

`test:live` needs Docker and the finished setup. It creates its own PCs with simulated people, runs one PC on two installations and deletes everything afterwards.

## Limits

- Linux only, Windows programs do not run.
- Without the graphics card, 3D games and long HD videos are slow. The switch needs Docker Desktop on Windows and was tested with an NVIDIA card.
- The PC is only reachable while a computer that has it is on and Cloud-PC runs.
- Everyone who opens VS Code needs about 1 GB of memory.
- PCs made with an older version keep their programs and icons. New programs can be added with one click.
