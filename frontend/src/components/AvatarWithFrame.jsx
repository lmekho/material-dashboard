import React from "react";

/**
 * Wraps an avatar `<img>` in a decorative frame ring driven by `frameKey`.
 * Falls back to a plain circular image when no key is provided.
 *
 * Supported keys (see backend STORE_ITEMS `asset_key`):
 *   neon-pulse    · gold-glow · diamond-ring · royal-halo · blaze · galaxy
 */
export default function AvatarWithFrame({ src, alt = "", size = 64, frameKey = null, className = "", testId }) {
  const dim = { width: size, height: size };
  const inner = (
    <img
      src={src}
      alt={alt}
      data-testid={testId}
      className={`rounded-full object-cover ${className}`}
      style={dim}
    />
  );
  if (!frameKey) return inner;
  return (
    <span className={`avatar-frame frame-${frameKey} relative inline-block`} style={dim}>
      {inner}
    </span>
  );
}
