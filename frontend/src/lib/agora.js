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
 *
 * Strategy:
 *   1. Try facingMode constraint first (best on mobile browsers)
 *   2. If that fails or returns the same camera, enumerate devices and pick
 *      a different videoInput deviceId explicitly.
 */
export async function createCameraTrack(facingMode = "user") {
  // Try facingMode-based selection first
  try {
    return await AgoraRTC.createCameraVideoTrack({
      encoderConfig: "480p_1",
      facingMode,
    });
  } catch (e) {
    // Fall through to deviceId enumeration
  }

  // Enumerate cameras and pick one that isn't the currently active one
  try {
    const cams = await AgoraRTC.getCameras();
    if (!cams || cams.length === 0) throw new Error("No cameras available");
    if (cams.length === 1) {
      // Only one physical camera — just re-open it
      return await AgoraRTC.createCameraVideoTrack({
        encoderConfig: "480p_1",
        cameraId: cams[0].deviceId,
      });
    }
    // Prefer a camera whose label hints back/front
    const preferBack = facingMode === "environment";
    const target = cams.find((c) => {
      const lbl = (c.label || "").toLowerCase();
      return preferBack
        ? /back|rear|environment/.test(lbl)
        : /front|user|face/.test(lbl);
    }) || cams[cams.length - 1]; // fallback: pick the OTHER camera
    return await AgoraRTC.createCameraVideoTrack({
      encoderConfig: "480p_1",
      cameraId: target.deviceId,
    });
  } catch (e) {
    throw e;
  }
}

/**
 * Return the list of available cameras. Used by the UI to hide the flip button
 * when only one camera is present.
 */
export async function listCameras() {
  try { return await AgoraRTC.getCameras(); } catch { return []; }
}

/**
 * Create a custom video track from a canvas stream — used to publish
 * a filtered / effect-augmented video feed (CSS filters or AR overlays).
 * Caller supplies a MediaStreamTrack (e.g. from canvas.captureStream()).
 */
export async function createCustomTrack(mediaStreamTrack) {
  return AgoraRTC.createCustomVideoTrack({ mediaStreamTrack });
}
