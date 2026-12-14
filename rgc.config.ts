import { defineRgcConfig } from '@rgc/game-kit/config';

export default defineRgcConfig({
  gameId: 'taba-squishy-lab',
  displayName: '软软捏捏屋',
  defaultTarget: 'web',
  orientation: 'portrait',
  targets: {
    web: {
      shell: 'web',
      platform: 'web',
      cloud: 'local',
      defaultRemoteConfig: { adsEnabled: false },
      gate: {
        maxBundleMB: 3.5,
        requireRelativeBase: true,
        extraForbiddenTokens: ['mountDevVfxLab', 'src/dev/'],
      },
    },
    wechat: {
      shell: 'web',
      platform: 'wechat',
      cloud: 'wechat-cloud',
      appId: 'REPLACE_WITH_WECHAT_APPID',
      defaultRemoteConfig: { adsEnabled: false },
      gate: {
        maxBundleMB: 2.0,
        requireRelativeBase: true,
        extraForbiddenTokens: ['mountDevVfxLab', 'src/dev/'],
        excludeDirs: ['official'],
      },
    },
    taptap: {
      shell: 'web',
      platform: 'taptap',
      cloud: 'taptap-cloud',
      appId: 'REPLACE_WITH_TAPTAP_APP_ID',
      defaultRemoteConfig: { adsEnabled: false, allowWebMockFallback: false },
      gate: {
        maxBundleMB: 3.5,
        requireRelativeBase: true,
        extraForbiddenTokens: ['mountDevVfxLab', 'src/dev/'],
        excludeDirs: ['official'],
      },
    },
    android: {
      shell: 'web',
      platform: 'capacitor',
      cloud: 'local',
      appId: 'com.rgc.tabasquishylab',
      defaultRemoteConfig: { adsEnabled: false },
      gate: {
        maxBundleMB: 5,
        requireRelativeBase: true,
        extraForbiddenTokens: ['mountDevVfxLab', 'src/dev/'],
      },
    },
  },
});
