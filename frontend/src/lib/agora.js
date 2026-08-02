import AgoraRTC from "agora-rtc-sdk-ng";

// Reduce SDK log noise in the browser console
AgoraRTC.setLogLevel(2);

/**
 * Create an Agora RTC client and join a channel as a publisher.
 * Returns { client, localTracks, cleanup, subscribe } where
 * subscribe(cb) attaches a listener for remote user-published events.
 */
export async function joinAgoraChannel({ appId, channel, token, uid, onRemoteVideo, onRemoteLeft, videoTrack }) {
  const client = AgoraRTC.createClient({ mode: "rtc", codec: "vp8" });

  client.on("user-published", async (user, mediaType) => {
    await client.subscribe(user, mediaType);
    if (mediaType === "video" && onRemoteVideo) {
      onRemoteVideo(user);
    }
    if (mediaType === "audio") {
      user.audioTrack?.play();
    }
  });

  client.on("user-unpublished", (user, mediaType) => {
    if (mediaType === "video" && onRemoteLeft) onRemoteLeft(user);
  });

  client.on("user-left", (user) => {
    if (onRemoteLeft) onRemoteLeft(user);
  });

  await client.join(appId, channel, token || null, uid);

  let micTrack = null;
  let camTrack = videoTrack || null;
  if (!camTrack) {
    // Default: request mic + front camera and publish
    [micTrack, camTrack] = await AgoraRTC.createMicrophoneAndCameraTracks(
      {},
      { encoderConfig: "480p_1", facingMode: "user" }
    );
    await client.publish([micTrack, camTrack]);
  } else {
    // Publishing a caller-provided custom track (e.g. filtered canvas stream)
    micTrack = await AgoraRTC.createMicrophoneAudioTrack({});
    await client.publish([micTrack, camTrack]);
  }

  return {
    client,
    micTrack,
    camTrack,
    replaceVideoTrack: async (newTrack) => {
      // Swap the currently published camera track (used for filter / camera flip)
      try {
        await client.unpublish(camTrack);
      } catch {}
      try { camTrack?.stop(); camTrack?.close(); } catch {}
      camTrack = newTrack;
      await client.publish(newTrack);
    },
    cleanup: async () => {
      try { micTrack?.stop(); micTrack?.close(); } catch {}
      try { camTrack?.stop(); camTrack?.close(); } catch {}
      try { await client.leave(); } catch {}
      client.removeAllListeners();
    },
  };
}

/**
 * Join a channel as an AUDIENCE (viewer) — receive video/audio only, no publish.
 * Used for live broadcast rooms.
 */
export async function joinAgoraAsAudience({ appId, channel, token, uid, onRemoteVideo, onRemoteLeft }) {
  const client = AgoraRTC.createClient({ mode: "live", codec: "vp8" });
  await client.setClientRole("audience");

  client.on("user-published", async (user, mediaType) => {
    await client.subscribe(user, mediaType);
    if (mediaType === "video" && onRemoteVideo) onRemoteVideo(user);
    if (mediaType === "audio") user.audioTrack?.play();
  });
  client.on("user-unpublished", (user, mediaType) => {
    if (mediaType === "video" && onRemoteLeft) onRemoteLeft(user);
  });
  client.on("user-left", (user) => { if (onRemoteLeft) onRemoteLeft(user); });

  await client.join(appId, channel, token || null, uid);
  return {
    client,
    cleanup: async () => {
      try { await client.leave(); } catch {}
      client.removeAllListeners();
    },
  };
}

/**
 * Create a NEW camera video track with a given facingMode ("user" or "environment").
 * Used to switch between front and back cameras during a call.
 */
export async function createCameraTrack(facingMode = "user") {
  return AgoraRTC.createCameraVideoTrack({
    encoderConfig: "480p_1",
    facingMode,
  });
}

/**
 * Create a custom video track from a canvas stream — used to publish
 * a filtered / effect-augmented video feed (CSS filters or AR overlays).
 * Caller supplies a MediaStreamTrack (e.g. from canvas.captureStream()).
 */
export async function createCustomTrack(mediaStreamTrack) {
  return AgoraRTC.createCustomVideoTrack({ mediaStreamTrack });
}
