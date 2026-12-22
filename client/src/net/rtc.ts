/**
 * Direct phone <-> game page channel (WebRTC data channel, signalled through
 * the server). On the same Wi-Fi it takes a few ms instead of a trip to the
 * server and back. Purely an accelerator: the server relay keeps running, so
 * nothing breaks when a network blocks it.
 */
export class DirectLink {
  private pc: RTCPeerConnection | null = null;
  private ch: RTCDataChannel | null = null;
  private id = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly signal: (data: string) => void,
    private readonly onData: (data: string) => void,
    private readonly onChange: () => void = () => {},
    private readonly iceServers: RTCIceServer[] = []
  ) {}

  get open(): boolean {
    return this.ch?.readyState === "open";
  }

  /** Never connected or lost: worth another offer. */
  get failed(): boolean {
    return !this.pc || ["failed", "disconnected", "closed"].includes(this.pc.connectionState);
  }

  send(data: string): void {
    if (this.open) try { this.ch!.send(data); } catch { /* closing */ }
  }

  /** Phone side: (re)start the connection. */
  offer(): void {
    const pc = this.create(Date.now());
    if (!pc) return;
    // a lost input is replaced by the next one: never wait for retransmits
    this.use(pc.createDataChannel("input", { ordered: false, maxRetransmits: 0 }));
    // no certificate yet, or closed meanwhile: a later offer tries again
    this.describe(pc).catch(() => { if (this.pc === pc) this.close(); });
  }

  /** Signalling message from the other side. */
  receive(data: string): void {
    this.chain = this.chain.then(async () => {
      const m = JSON.parse(data) as { id: number; sdp?: RTCSessionDescriptionInit; ice?: RTCIceCandidateInit };
      if (m.sdp?.type === "offer") {
        const pc = this.create(m.id);
        if (!pc) return;
        pc.ondatachannel = (e) => this.use(e.channel);
        await pc.setRemoteDescription(m.sdp);
        await this.describe(pc);
      } else if (this.pc && m.id === this.id) {
        if (m.sdp) await this.pc.setRemoteDescription(m.sdp);
        else if (m.ice) await this.pc.addIceCandidate(m.ice);
      }
    }).catch(() => { /* the relay carries on */ });
  }

  close(): void {
    this.pc?.close();
    this.pc = this.ch = null;
  }

  private create(id: number): RTCPeerConnection | null {
    this.close();
    if (typeof RTCPeerConnection === "undefined") return null;
    this.id = id;
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    pc.onicecandidate = (e) => { if (e.candidate) this.signal(JSON.stringify({ id, ice: e.candidate })); };
    pc.onconnectionstatechange = () => this.onChange();
    return (this.pc = pc);
  }

  private use(ch: RTCDataChannel): void {
    this.ch = ch;
    ch.onmessage = (e) => this.onData(String(e.data));
    ch.onopen = ch.onclose = () => this.onChange();
  }

  private async describe(pc: RTCPeerConnection): Promise<void> {
    await pc.setLocalDescription();
    this.signal(JSON.stringify({ id: this.id, sdp: pc.localDescription }));
  }
}
