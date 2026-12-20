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
      ads: {
        rewardedDefault: 'REPLACE_WITH_WECHAT_REWARDED_UNIT_ID',
      },
      defaultRemoteConfig: { adsEnabled: true },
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
      appId: '1182973',
      orientation: 'portrait',
      ads: {
        rewardedDefault: '1065042',
        rewardedLandscape: '1065044',
      },
      cloudOptions: {
        taptap: {
          archiveName: 'taba_squishy_main_v1',
          autoUploadCooldownMs: 65_000,
        },
      },
      defaultRemoteConfig: { adsEnabled: true, allowWebMockFallback: false },
      gate: {
        maxBundleMB: 3.5,
        requireRelativeBase: true,
        extraForbiddenTokens: ['mountDevVfxLab', 'src/dev/'],
        excludeDirs: ['official'],
        zipFileName: 'taba-squishy-lab-h5.zip',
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
