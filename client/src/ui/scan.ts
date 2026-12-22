import { roomCodeIn } from "../roomLink.js";

/** Full-screen camera view that reads a friend's room QR. Resolves with the code, or null when closed. */
export function scanRoomCode(container: HTMLElement): Promise<string | null> {
  return new Promise((resolve) => {
    const el = document.createElement("div");
    el.className = "mnscan";
    el.innerHTML = `<video playsinline muted></video><div class="frame"></div><div class="msg">Point the camera at the QR code in your friend's waiting room</div><button type="button">Cancel</button>`;
    container.appendChild(el);
    const video = el.querySelector("video")!;
    const msg = el.querySelector<HTMLElement>(".msg")!;
    let stream: MediaStream | null = null;
    let closed = false;
    const finish = (code: string | null) => {
      if (closed) return;
      closed = true;
      stream?.getTracks().forEach((t) => t.stop());
      el.remove();
      resolve(code);
    };
    el.querySelector("button")!.addEventListener("click", () => finish(null));

    void (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        msg.textContent = "This browser can't use the camera here. Type the room code instead.";
        return;
      }
      try {
        const [{ default: jsQR }, cam] = await Promise.all([
          import("jsqr"),
          navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }),
        ]);
        stream = cam;
        if (closed) return cam.getTracks().forEach((t) => t.stop());
        video.srcObject = cam;
        await video.play();
        const cv = document.createElement("canvas");
        const ctx = cv.getContext("2d", { willReadFrequently: true })!;
        while (!closed) {
          if (video.videoWidth) {
            const k = Math.min(1, 640 / video.videoWidth);
            cv.width = Math.round(video.videoWidth * k);
            cv.height = Math.round(video.videoHeight * k);
            ctx.drawImage(video, 0, 0, cv.width, cv.height);
            const text = jsQR(ctx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height)?.data;
            if (text) {
              const code = roomCodeIn(text);
              if (code) return finish(code);
              msg.textContent = /controller/.test(text) ? "That is a phone controller code. Scan the one in the waiting room." : "That is not a race room code.";
            }
          }
          await new Promise((r) => setTimeout(r, 120));
        }
      } catch (e) {
        const name = (e as DOMException).name;
        msg.textContent =
          name === "NotAllowedError" ? "Camera access was denied. Allow it in the browser, or type the room code." :
          name === "NotFoundError" ? "No camera found. Type the room code instead." :
          "The camera could not start. Type the room code instead.";
      }
    })();
  });
}
