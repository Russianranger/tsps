"use strict";

// The server requires node-datachannel at startup but only uses it to publish a world on rsps.app
// (WEBRTC_WORLD_ID and WEBRTC_WORLD_TOKEN). An offline world never gets this far.

class Unavailable {
  constructor() {
    throw new Error("Publishing a world over WebRTC is not part of the Android build");
  }
}

module.exports = { RTCPeerConnection: Unavailable, RTCDataChannel: Unavailable };
