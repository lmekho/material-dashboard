import AgoraRTC from "agora-rtc-sdk-ng";

// Reduce SDK log noise in the browser console
AgoraRTC.setLogLevel(2);

/**
 * Create an Agora RTC client and join a channel as a publisher.
 * Returns { client, localTracks, cleanup, subscribe } where
 * subscribe(cb) attaches a listener for remote user-published events.
 */
export async function joinAgoraChannel({ appId, channel, token, uid, onRemoteVideo, onRemoteLeft, onRemoteVideoOff, onRemoteVideoOn, onPeerJoined, videoTrack, audioOnly = false }) {
  const client = AgoraRTC.createClient({ mode: "rtc", codec: "vp8" });

  const subscribeAndPlay = async (user, mediaType) => {
    try {
      await client.subscribe(user, mediaType);
      if (mediaType === "video") {
        if (onRemoteVideo) onRemoteVideo(user);
        if (onRemoteVideoOn) onRemoteVideoOn(user);
      }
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
    // Camera-off (video unpublished) is distinct from user-left. Fire the
    // dedicated callback if provided so the UI can show a "camera off" state
    // (e.g. profile-picture placeholder) without losing the slot mapping.
    if (mediaType === "video") {
      if (onRemoteVideoOff) onRemoteVideoOff(user);
      if (onRemoteLeft) onRemoteLeft(user);
    }
  });

  client.on("user-joined", (user) => {
    console.log("[agora] user-joined", user.uid);
    if (onPeerJoined) onPeerJoined(user);
  });

  client.on("user-left", (user) => {
    console.log("[agora] user-left", user.uid);
    if (onRemoteVideoOff) onRemoteVideoOff(user);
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

  // ---- filter-through-canvas pipeline ----
  // We ALWAYS route the outgoing video through an off-screen canvas so filter
  // toggles are a single ctx.filter mutation — zero unpublish/republish, zero
  // black frames on the remote peer, zero mobile-Chrome breakage.
  let canvasPipeline = null;
  // { canvas, video, raf, canvasStream, publishedTrack, cssFilter, rawCam }

  const startCanvasPipeline = async (rawCam) => {
    try {
      const rawMst = rawCam.getMediaStreamTrack?.();
      if (!rawMst) return null;
      const video = document.createElement("video");
      video.autoplay = true;
      video.playsInline = true;
      video.muted = true;
      video.srcObject = new MediaStream([rawMst]);
      try { await video.play(); } catch {}
      await new Promise((resolve) => {
        if (video.readyState >= 2 && video.videoWidth > 0) return resolve();
        const on = () => { video.removeEventListener("loadeddata", on); resolve(); };
        video.addEventListener("loadeddata", on);
        setTimeout(resolve, 800);
      });
      const settings = rawMst.getSettings ? rawMst.getSettings() : {};
      const w = settings.width || video.videoWidth || 640;
      const h = settings.height || video.videoHeight || 480;
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext("2d");
      const state = { canvas, video, raf: 0, canvasStream: null, publishedTrack: null, cssFilter: "none", rawCam, paused: false };
      const draw = () => {
        try {
          if (state.paused) {
            // Camera is off — paint solid black onto canvas so remote peers
            // (who see the published canvas stream) get a proper black frame
            // instead of a frozen last-frame from the camera.
            ctx.filter = "none";
            ctx.fillStyle = "#000";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          } else {
            ctx.filter = state.cssFilter || "none";
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          }
        } catch {}
        state.raf = requestAnimationFrame(draw);
      };
      draw();
      await new Promise((r) => setTimeout(r, 80));  // prime frames
      const canvasStream = canvas.captureStream(24);
      state.canvasStream = canvasStream;
      const publishedTrack = AgoraRTC.createCustomVideoTrack({
        mediaStreamTrack: canvasStream.getVideoTracks()[0],
      });
      state.publishedTrack = publishedTrack;
      return state;
    } catch (e) {
      console.warn("[agora] canvas pipeline failed, will publish raw camera directly", e);
      return null;
    }
  };

  if (!camTrack) {
    if (audioOnly) {
      // Audio-only fallback (used when camera permission is denied)
      micTrack = await AgoraRTC.createMicrophoneAudioTrack({});
      await client.publish([micTrack]);
    } else {
      // Default: request mic + front camera and publish (through canvas so
      // filters can be toggled without republish).
      try {
        [micTrack, camTrack] = await AgoraRTC.createMicrophoneAndCameraTracks(
          {},
          { encoderConfig: "480p_1", facingMode: "user" }
        );
        canvasPipeline = await startCanvasPipeline(camTrack);
        if (canvasPipeline) {
          await client.publish([micTrack, canvasPipeline.publishedTrack]);
        } else {
          await client.publish([micTrack, camTrack]);
        }
      } catch (e) {
        console.warn("[agora] camera+mic failed, trying audio-only", e);
        try {
          micTrack = await AgoraRTC.createMicrophoneAudioTrack({});
          await client.publish([micTrack]);
        } catch (e2) {
          console.warn("[agora] mic also failed, staying receive-only", e2);
        }
      }
    }
  } else {
    // Caller-provided custom track (advanced use case) — publish as-is
    micTrack = await AgoraRTC.createMicrophoneAudioTrack({});
    await client.publish([micTrack, camTrack]);
  }

  return {
    client,
    micTrack,
    camTrack,        // raw camera — used for LOCAL preview & torch
    publishedTrack: canvasPipeline?.publishedTrack || camTrack,
    replaceVideoTrack: async (newTrack) => {
      // Not used for filters anymore. Kept for legacy/camera-swap paths.
      const cur = canvasPipeline?.publishedTrack || camTrack;
      try { await client.unpublish(cur); } catch {}
      try { camTrack?.stop(); camTrack?.close(); } catch {}
      camTrack = newTrack;
      await client.publish(newTrack);
    },
    /**
     * Filter toggle now costs almost nothing — the canvas is drawn every
     * frame, so we just change the CSS filter string it uses.
     */
    setPublishedFilter: async (cssFilter) => {
      if (canvasPipeline) {
        canvasPipeline.cssFilter = (!cssFilter || cssFilter === "none") ? "none" : cssFilter;
        return;
      }
      // No canvas pipeline (e.g. audio-only fallback) — silently no-op
    },
    /**
     * Turn the OUTGOING camera on/off in a way remote peers can see.
     *
     * The chain is:  rawCam → MediaStreamTrack → MediaStream → <video>.srcObject
     *              → canvas draws from <video> → captureStream() → publishedTrack
     *
     * The trap is that on Chromium (esp. Android + prod builds) once the raw
     * MediaStreamTrack has been disabled the `<video>` element stops delivering
     * frames to the canvas, and re-enabling the track alone does NOT resume
     * frame delivery — the browser has released its decoder pipeline. So on
     * "on" we must (a) re-enable the raw cam, (b) hand the `<video>` element
     * a FRESH MediaStream that contains the (now-enabled) MediaStreamTrack,
     * (c) `.play()` and await a real frame, (d) unpause the canvas draw loop,
     * and (e) unpublish + republish so remote peers get a fresh
     * `user-published` event and resubscribe.
     */
    setCameraOn: async (on) => {
      if (canvasPipeline) {
        const cp = canvasPipeline;
        if (on) {
          // 1) Re-enable raw camera track
          try { await cp.rawCam?.setEnabled?.(true); } catch (e) { console.warn("[agora] rawCam.setEnabled(true) failed", e); }
          // 2) 🔑 Re-attach the fresh MediaStreamTrack to the <video> element.
          //    Without this, the video element stays "frozen" from the point
          //    it was paused / the track was disabled — canvas therefore
          //    draws the same stale frame forever.
          try {
            const freshMst = cp.rawCam?.getMediaStreamTrack?.();
            if (freshMst) {
              cp.video.srcObject = new MediaStream([freshMst]);
            }
          } catch (e) { console.warn("[agora] re-attach srcObject failed", e); }
          // 3) Kick the video element into playback and wait for a real frame
          try { await cp.video?.play?.(); } catch {}
          await new Promise((resolve) => {
            const t = setTimeout(resolve, 500);
            const cb = () => { clearTimeout(t); try { cp.video.removeEventListener("loadeddata", cb); } catch {} resolve(); };
            try { cp.video?.addEventListener?.("loadeddata", cb); } catch { clearTimeout(t); resolve(); }
          });
          // 4) Give the canvas 2 extra frames so the first republish frame is
          //    guaranteed to be a real camera pixel and not a stale black
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          // 5) Unpause the draw loop (canvas now draws camera again)
          cp.paused = false;
          // 6) Force unpublish + republish so remote peers get a fresh
          //    `user-published` event and resubscribe
          try { await client.unpublish(cp.publishedTrack); } catch {}
          await new Promise((r) => setTimeout(r, 120));
          try { await client.publish(cp.publishedTrack); } catch (e) { console.warn("[agora] republish failed", e); }
        } else {
          // Off: paint black on canvas, pause <video>, disable raw cam, unpublish
          cp.paused = true;
          try { cp.video?.pause?.(); } catch {}
          try { await cp.rawCam?.setEnabled?.(false); } catch {}
          try { await client.unpublish(cp.publishedTrack); } catch (e) { console.warn("[agora] unpublish failed", e); }
        }
        return;
      }
      // No canvas pipeline (audio-only fallback / caller-provided track)
      if (!camTrack) return;
      if (on) {
        try { await camTrack.setEnabled(true); } catch {}
        try { await client.unpublish(camTrack); } catch {}
        await new Promise((r) => setTimeout(r, 120));
        try { await client.publish(camTrack); } catch (e) { console.warn("[agora] republish failed", e); }
      } else {
        try { await client.unpublish(camTrack); } catch (e) { console.warn("[agora] unpublish failed", e); }
        try { await camTrack.setEnabled(false); } catch {}
      }
    },
    cleanup: async () => {
      if (canvasPipeline) {
        try { cancelAnimationFrame(canvasPipeline.raf); } catch {}
        try { canvasPipeline.canvasStream?.getTracks().forEach(t => t.stop()); } catch {}
        try { canvasPipeline.publishedTrack?.stop(); canvasPipeline.publishedTrack?.close(); } catch {}
        try { canvasPipeline.video?.pause(); canvasPipeline.video?.remove(); } catch {}
      }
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
export async function joinAgoraAsAudience({ appId, channel, token, uid, onRemoteVideo, onRemoteLeft, onRemoteVideoOff, onRemoteVideoOn }) {
  const client = AgoraRTC.createClient({ mode: "live", codec: "vp8" });
  await client.setClientRole("audience");

  client.on("user-published", async (user, mediaType) => {
    await client.subscribe(user, mediaType);
    if (mediaType === "video") {
      if (onRemoteVideo) onRemoteVideo(user);
      if (onRemoteVideoOn) onRemoteVideoOn(user);
    }
    if (mediaType === "audio") user.audioTrack?.play();
  });
  client.on("user-unpublished", (user, mediaType) => {
    if (mediaType === "video") {
      if (onRemoteVideoOff) onRemoteVideoOff(user);
      if (onRemoteLeft) onRemoteLeft(user);
    }
  });
  client.on("user-left", (user) => {
    if (onRemoteVideoOff) onRemoteVideoOff(user);
    if (onRemoteLeft) onRemoteLeft(user);
  });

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
