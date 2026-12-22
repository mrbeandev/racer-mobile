import { mustInstall } from "./platform.js";

// phones and tablets in a browser tab get the install page; the game itself isn't even downloaded
if (mustInstall) void import("./ui/installGate.js").then((m) => m.showInstallGate(document.getElementById("app")!));
else void import("./main.js");
