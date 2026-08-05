import AgoraRTC from "agora-rtc-sdk-ng";

// Reduce SDK log noise in the browser console
AgoraRTC.setLogLevel(2);

/**
 * Create an Agora RTC client and join a channel as a publisher.
 * Returns { client, localTracks, cleanup, subscribe } where
 * subscribe(cb) attaches a listener for remote user-published events.
 */
export async function joinAgoraChannel({ appId, channel, token, uid, onRemoteVideo, onRemoteLeft, onPeerJoined, videoTrack, audioOnly = false }) {
  const client = AgoraRTC.createClient({ mode: "rtc", codec: "vp8" });

  const subscribeAndPlay = async (user, mediaType) => {
    try {
      await client.subscribe(user, mediaType);
      if (mediaType === "video" && onRemoteVideo) onRemoteVideo(user);
      if (mediaType === "audio") user.audioTrack?.play();
    } catch (e) {
      console.warn("[agora] subscribe failed", mediaType, e);
    }
  };

  client.on("user-published", (user, mediaType) => {
    console.log("[agora] user-published", user.uid, mediaType);
    subscribeAndPlay(user, mediaType);
  });

  client.on("user-unpublished", (user, mediaType) => {
    console.log("[agora] user-unpublished", user.uid, mediaType);
    if (mediaType === "video" && onRemoteLeft) onRemoteLeft(user);
  });

  client.on("user-joined", (user) => {
    console.log("[agora] user-joined", user.uid);
    if (onPeerJoined) onPeerJoined(user);
  });

  client.on("user-left", (user) => {
    console.log("[agora] user-left", user.uid);
    if (onRemoteLeft) onRemoteLeft(user);
  });

  await client.join(appId, channel, token || null, uid);
  console.log("[agora] joined channel", channel, "as uid", uid, "existing remoteUsers:", client.remoteUsers.length);

  // Race-condition safety net: if peers already published before our
  // event listener was set up, subscribe to them manually now.
  for (const u of client.remoteUsers) {
    if (u.hasVideo) await subscribeAndPlay(u, "video");
    if (u.hasAudio) await subscribeAndPlay(u, "audio");
  }

  let micTrack = null;
  let camTrack = videoTrack || null;
  if (!camTrack) {
    if (audioOnly) {
      // Audio-only fallback (used when camera permission is denied)
      micTrack = await AgoraRTC.createMicrophoneAudioTrack({});
      await client.publish([micTrack]);
    } else {
      // Default: request mic + front camera and publish
      try {
        [micTrack, camTrack] = await AgoraRTC.createMicrophoneAndCameraTracks(
          {},
          { encoderConfig: "480p_1", facingMode: "user" }
        );
        await client.publish([micTrack, camTrack]);
      } catch (e) {
        // Camera unavailable? Try audio-only so the call still connects.
        console.warn("[agora] camera+mic failed, trying audio-only", e);
        try {
          micTrack = await AgoraRTC.createMicrophoneAudioTrack({});
          await client.publish([micTrack]);
        } catch (e2) {
          // Even mic failed. Rejoin as audience-only so at least the caller sees us.
          console.warn("[agora] mic also failed, staying receive-only", e2);
        }
      }
    }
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
 *   1. First check what cameras are available. If only one exists → throw a real error.
 *   2. Try facingMode constraint (best on mobile browsers).
 *   3. If that fails or returns the same camera, enumerate devices and pick a
 *      different videoInput deviceId explicitly (by label heuristics).
 *   4. Last resort: pick any camera that is NOT the currently-active one.
 */
export async function createCameraTrack(facingMode = "user", currentDeviceId = null) {
  // ---- Step 1: enumerate cameras up front ----
  let cams = [];
  try { cams = await AgoraRTC.getCameras(); } catch {}
  if (!cams || cams.length === 0) {
    // Might be an empty list because permission hasn't been granted yet.
    // Just try facingMode — if that fails the real error surfaces.
    try {
      return await AgoraRTC.createCameraVideoTrack({ encoderConfig: "480p_1", facingMode });
    } catch (e) {
      throw new Error("No cameras available on this device");
    }
  }
  if (cams.length === 1) {
    throw new Error("This device only has one camera");
  }

  // ---- Step 2: try facingMode first ----
  try {
    const t = await AgoraRTC.createCameraVideoTrack({ encoderConfig: "480p_1", facingMode });
    // Confirm the resulting camera is not the currently-active one; if it is, fall through
    const gotDeviceId = t.getMediaStreamTrack?.().getSettings?.().deviceId;
    if (gotDeviceId && currentDeviceId && gotDeviceId === currentDeviceId) {
      try { t.close(); } catch {}
    } else {
      return t;
    }
  } catch {
    // continue to explicit deviceId path
  }

  // ---- Step 3: label-hint match ----
  const preferBack = facingMode === "environment";
  const target = cams.find((c) => {
    const lbl = (c.label || "").toLowerCase();
    return preferBack
      ? /back|rear|environment/.test(lbl)
      : /front|user|face/.test(lbl);
  }) || cams.find((c) => c.deviceId !== currentDeviceId) // fallback: pick a DIFFERENT camera
     || cams[cams.length - 1];

  return await AgoraRTC.createCameraVideoTrack({
    encoderConfig: "480p_1",
    cameraId: target.deviceId,
  });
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
