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

  // --- filter publish state (persisted on the session object) ---
  let filterState = null; // { canvas, video, raf, publishedFilteredTrack, cssFilter }

  const stopFilterPipeline = () => {
    if (!filterState) return;
    try { cancelAnimationFrame(filterState.raf); } catch {}
    try { filterState.video?.pause(); filterState.video?.remove(); } catch {}
    try { filterState.publishedFilteredTrack?.stop(); filterState.publishedFilteredTrack?.close(); } catch {}
    try { filterState.canvasStream?.getTracks().forEach(t => t.stop()); } catch {}
    filterState = null;
  };

  return {
    client,
    micTrack,
    camTrack,
    replaceVideoTrack: async (newTrack) => {
      // Swap the currently published camera track (used for camera flip).
      // If a filter pipeline is running, tear it down first so `camTrack`
      // once again references the raw camera track.
      stopFilterPipeline();
      try { await client.unpublish(camTrack); } catch {}
      try { camTrack?.stop(); camTrack?.close(); } catch {}
      camTrack = newTrack;
      await client.publish(newTrack);
    },
    /**
     * Publish a canvas-filtered version of the current camera to the remote peer.
     * Pass `null` (or "none") to stop the filter and re-publish the raw camera.
     * The raw camera track is preserved (never stopped) so we can restore it
     * cheaply when the filter is toggled off.
     */
    setPublishedFilter: async (cssFilter) => {
      if (!cssFilter || cssFilter === "none") {
        // Restore raw camera
        if (!filterState) return; // already unfiltered
        // Re-publish RAW first (before tearing down filter) so remote never sees a gap
        try { await client.publish(camTrack); } catch (e) { console.warn("[agora] re-publish raw failed", e); }
        try { await client.unpublish(filterState.publishedFilteredTrack); } catch {}
        stopFilterPipeline();
        return;
      }

      // Update the ctx.filter on the running pipeline (instant swap)
      if (filterState) {
        filterState.cssFilter = cssFilter;
        return;
      }
      if (!camTrack) return;
      const rawMst = camTrack.getMediaStreamTrack?.();
      if (!rawMst) return;

      const video = document.createElement("video");
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true;
      video.srcObject = new MediaStream([rawMst]);
      try { await video.play(); } catch {}
      // Wait for a real frame so the canvas isn't empty when we publish.
      await new Promise((resolve) => {
        if (video.readyState >= 2 && video.videoWidth > 0) return resolve();
        const on = () => { video.removeEventListener("loadeddata", on); resolve(); };
        video.addEventListener("loadeddata", on);
        setTimeout(resolve, 800); // safety timeout
      });
      const settings = rawMst.getSettings ? rawMst.getSettings() : {};
      const w = settings.width || video.videoWidth || 640;
      const h = settings.height || video.videoHeight || 480;
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext("2d");
      const state = { canvas, video, cssFilter, raf: 0, canvasStream: null, publishedFilteredTrack: null };
      const draw = () => {
        try {
          ctx.filter = state.cssFilter || "none";
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        } catch {}
        state.raf = requestAnimationFrame(draw);
      };
      draw();
      // Prime the canvas with a couple of frames before publishing so the
      // first published frame is a real image, not a black one.
      await new Promise((resolve) => setTimeout(resolve, 80));

      const canvasStream = canvas.captureStream(24);
      state.canvasStream = canvasStream;
      const filteredMst = canvasStream.getVideoTracks()[0];
      const filteredTrack = AgoraRTC.createCustomVideoTrack({ mediaStreamTrack: filteredMst });
      state.publishedFilteredTrack = filteredTrack;
      filterState = state;

      // Publish filtered BEFORE unpublishing raw — Agora will replace the
      // active video stream and the remote peer sees a clean swap.
      try { await client.publish(filteredTrack); } catch (e) { console.warn("[agora] publish filtered failed", e); }
      try { await client.unpublish(camTrack); } catch {}
    },
    cleanup: async () => {
      stopFilterPipeline();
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
