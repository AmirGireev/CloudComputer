// Gives the page of the app the few abilities a normal browser page does not have.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cloudpc", {
  sources: () => ipcRenderer.invoke("sources"),
  choose: (id) => ipcRenderer.invoke("choose", id),
  sounds: () => ipcRenderer.invoke("sounds"),
  steer: (act) => ipcRenderer.send("steer", act),
  showing: (on) => ipcRenderer.send("showing", on),
  arrived: (names) => ipcRenderer.send("arrived", names),
  asks: (name) => ipcRenderer.send("asks", name),
  pointers: (list) => ipcRenderer.send("pointers", list),
  onMouse: (moved) => void ipcRenderer.on("mouse", (_event, mouse) => moved(mouse)),
  news: () => ipcRenderer.invoke("news"),
  update: () => ipcRenderer.send("update"),
  onNews: (changed) => void ipcRenderer.on("news", (_event, news) => changed(news)),
  onStop: (stop) => void ipcRenderer.on("stop", () => stop()),
});
