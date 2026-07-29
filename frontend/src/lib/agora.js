import AgoraRTC from "agora-rtc-sdk-ng";

// Reduce SDK log noise in the browser console
AgoraRTC.setLogLevel(2);

/**
 * Create an Agora RTC client and join a channel as a publisher.
 * Returns { client, localTracks, cleanup, subscribe } where
 * subscribe(cb) attaches a listener for remote user-published events.
 */
export async function joinAgoraChannel({ appId, channel, token, uid, onRemoteVideo, onRemoteLeft }) {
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

  const [micTrack, camTrack] = await AgoraRTC.createMicrophoneAndCameraTracks(
    {},
    { encoderConfig: "480p_1", facingMode: "user" }
  );
  await client.publish([micTrack, camTrack]);

  return {
    client,
    micTrack,
    camTrack,
    cleanup: async () => {
      try { micTrack?.stop(); micTrack?.close(); } catch {}
      try { camTrack?.stop(); camTrack?.close(); } catch {}
      try { await client.leave(); } catch {}
      client.removeAllListeners();
    },
  };
}
