/**
 * Browser/engine capability probes used for zero-visual-loss WebKit/Safari
 * mitigations (Web Audio HRTF/AudioParam churn and CoreAnimation blur).
 */
export function isAppleWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua)
    || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Android/i.test(ua);
  return isIOS || isSafari;
}

/**
 * Detects phones/tablets and mini-game containers so rendering can apply
 * balanced DPR, offscreen transmission scaling, and 60/20fps thermal pacing.
 */
export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/Mobi|Android|iPhone|iPad|iPod|TapTap|MiniGame/i.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1) return true;
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches;
}

/**
 * Cancels prior scheduled automation while holding the current rendered value,
 * with a safe fallback for Safari builds lacking or throwing on cancelAndHoldAtTime.
 */
export function cancelAndHold(param: AudioParam, now: number): void {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    try {
      param.cancelAndHoldAtTime(now);
      return;
    } catch {
      // Fall through to cancelScheduledValues + anchor when WebKit rejects curve overlap.
    }
  }
  const held = Number.isFinite(param.value) ? param.value : 0;
  try {
    param.cancelScheduledValues(now);
    param.setValueAtTime(held, now);
  } catch {
    // Ignore stale/closed context automation errors.
  }
}
