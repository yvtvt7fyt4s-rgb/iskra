'use strict';
/* ИСКРА — прямое P2P-соединение через WebRTC, сигналинг вручную кодами. */
const Net = (() => {
  const TAG = 'ISK1';
  const CFG = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };
  let pc = null, dc = null;

  function b64e(buf) {
    const b = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64d(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    const bin = atob(str);
    const b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b.buffer;
  }

  async function pack(desc) {
    const raw = new TextEncoder().encode(JSON.stringify({ t: desc.type, s: desc.sdp }));
    if (window.CompressionStream) {
      try {
        const cs = new CompressionStream('deflate-raw');
        const buf = await new Response(new Blob([raw]).stream().pipeThrough(cs)).arrayBuffer();
        return TAG + 'D' + b64e(buf);
      } catch (e) { /* fallback ниже */ }
    }
    return TAG + 'R' + b64e(raw.buffer);
  }

  async function unpack(code) {
    code = String(code || '').replace(/\s+/g, '');
    if (!code.startsWith(TAG)) throw new Error('Это не код «ИСКРА». Скопируй код целиком, вместе с ISK1...');
    const body = code.slice(TAG.length);
    let bytes;
    if (body[0] === 'D') {
      const ds = new DecompressionStream('deflate-raw');
      bytes = await new Response(new Blob([b64d(body.slice(1))]).stream().pipeThrough(ds)).arrayBuffer();
    } else {
      bytes = b64d(body.slice(1));
    }
    const o = JSON.parse(new TextDecoder().decode(bytes));
    return { type: o.t, sdp: o.s };
  }

  function waitIce(peer) {
    return new Promise(res => {
      if (peer.iceGatheringState === 'complete') return res();
      const to = setTimeout(res, 3500);
      peer.addEventListener('icegatheringstatechange', () => {
        if (peer.iceGatheringState === 'complete') { clearTimeout(to); res(); }
      });
    });
  }

  function wire(h) {
    dc.onopen = () => { if (h.onOpen) h.onOpen(); };
    dc.onmessage = e => {
      let m = null;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      if (h.onMsg) h.onMsg(m);
    };
    dc.onclose = () => { if (h.onClose) h.onClose(); };
    pc.onconnectionstatechange = () => {
      if (pc && ['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
        if (h.onClose) h.onClose();
      }
    };
  }

  async function createHost(hooks) {
    close();
    pc = new RTCPeerConnection(CFG);
    dc = pc.createDataChannel('iskra');
    wire(hooks);
    await pc.setLocalDescription(await pc.createOffer());
    await waitIce(pc);
    return pack(pc.localDescription);
  }

  async function join(code, hooks) {
    close();
    pc = new RTCPeerConnection(CFG);
    pc.ondatachannel = e => { dc = e.channel; wire(hooks); };
    await pc.setRemoteDescription(await unpack(code));
    await pc.setLocalDescription(await pc.createAnswer());
    await waitIce(pc);
    return pack(pc.localDescription);
  }

  async function acceptReply(code) {
    if (!pc) throw new Error('Сначала сгенерируй свой код');
    await pc.setRemoteDescription(await unpack(code));
    return true;
  }

  function send(o) { if (dc && dc.readyState === 'open') dc.send(JSON.stringify(o)); }
  function isOpen() { return !!dc && dc.readyState === 'open'; }
  function close() {
    try { if (dc) dc.close(); if (pc) pc.close(); } catch (e) {}
    dc = null; pc = null;
  }

  return { createHost, join, acceptReply, send, isOpen, close };
})();
