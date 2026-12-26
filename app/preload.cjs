// Gives the page of the app the few abilities a normal browser page does not have.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cloudpc", {
  sources: () => ipcRenderer.invoke("sources"),
  choose: (id) => ipcRenderer.invoke("choose", id),
  steer: (act) => ipcRenderer.send("steer", act),
  showing: (on) => ipcRenderer.send("showing", on),
  pointers: (list) => ipcRenderer.send("pointers", list),
  onMouse: (moved) => void ipcRenderer.on("mouse", (_event, mouse) => moved(mouse)),
  onStop: (stop) => void ipcRenderer.on("stop", () => stop()),
});
