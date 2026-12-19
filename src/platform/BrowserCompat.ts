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
 * Cancels prior scheduled automation while holding the current rendered value,
 * with a fallback for Safari builds lacking AudioParam.cancelAndHoldAtTime.
 */
export function cancelAndHold(param: AudioParam, now: number): void {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(now);
  } else {
    const held = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(held, now);
  }
}
