import { describe, expect, it, vi } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import { AD_DAILY_LIMITS, AD_GACHA_TOPUP_COINS, AD_ORDER_BONUS_COINS } from '../src/core/systems/AdRewardSystem';
import { DAILY_REWARDS } from '../src/core/systems/EconomySystem';
import { ProgressStore } from '../src/platform/ProgressStore';
import { createSaveScheduler } from '../src/platform/SaveScheduler';

describe('Ad reward settlement and persistence', () => {
  it.each([
    ['daily_double', undefined], ['gacha_free', undefined], ['order_bonus', undefined],
    ['gacha_topup', undefined], ['recipe_trial', 'toy:butter_toast'], ['recipe_trial', 'theme:sakura_patisserie'],
  ] as const)('saves one final snapshot with reward and ledger for %s %s', (placement, itemKey) => {
    const game = new GameEngine();
    const store = new ProgressStore();
    const save = vi.spyOn(store, 'save').mockReturnValue(true);
    const cloud = store.createCloudSync({ readLocal: () => game.exportSave(), writeLocal: vi.fn() });
    const saves = createSaveScheduler(game, store, cloud);
    const before = game.exportSave();
    const claimed = vi.fn(() => game.exportSave());
    game.bus.on('ad:reward_claimed', claimed);
    expect(game.claimAdReward('once', placement, { itemKey })).toBe(true);
    expect(game.claimAdReward('once', placement, { itemKey })).toBe(false);
    expect(saves.flush()).toBe(true);
    expect(claimed).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
    const snapshot = game.exportSave();
    expect(save.mock.calls[0][0]).toEqual(snapshot);
    expect(claimed.mock.results[0].value).toEqual(snapshot);
    expect(snapshot.ads?.claimedRequestIds).toEqual(['once']);
    expect(game.adRewards.getRemaining(placement)).toBe(AD_DAILY_LIMITS[placement] - 1);
    if (placement === 'daily_double') {
      expect(snapshot.daily.streak).toBe(1);
      expect(snapshot.coins).toBe(before.coins + 2 * DAILY_REWARDS[0]);
    } else if (placement === 'gacha_free') {
      expect(snapshot.unlockedKeys.length).toBe(before.unlockedKeys.length + 1);
    } else if (itemKey) {
      expect(snapshot.unlockedKeys).toContain(itemKey);
      expect(itemKey.startsWith('toy:') ? snapshot.activeRecipe.toyId : snapshot.settings.visualProfile)
        .toBe(itemKey.split(':')[1]);
    } else {
      expect(snapshot.coins).toBe(before.coins + (placement === 'order_bonus' ? AD_ORDER_BONUS_COINS : AD_GACHA_TOPUP_COINS));
    }
  });

  it('does not consume a request or quota when a grant fails, and rejects synchronous re-entry', () => {
    const game = new GameEngine();
    const claimed = vi.fn();
    game.bus.on('ad:reward_claimed', claimed);
    vi.spyOn(game, 'claimDailyCheckIn').mockReturnValueOnce(false);
    expect(game.claimAdReward('retry', 'daily_double')).toBe(false);
    expect(game.claimAdReward('invalid', 'recipe_trial', { itemKey: 'toy:missing' })).toBe(false);
    expect(game.exportSave().ads).toBeUndefined();
    expect(claimed).not.toHaveBeenCalled();
    const reenter = vi.fn(() => game.claimAdReward('retry', 'order_bonus'));
    game.bus.on('progress:coins', reenter);
    expect(game.claimAdReward('retry', 'daily_double')).toBe(true);
    expect(reenter).toHaveReturnedWith(false);
    expect(claimed).toHaveBeenCalledOnce();
  });
});
