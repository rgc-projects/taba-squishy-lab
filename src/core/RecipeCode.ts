import { ADDIN_CATALOG, GLAZE_PALETTES, MATERIAL_FINISHES, SHELL_STYLES, TOY_CATALOG } from './data/toys';
import type { SavedRecipe } from './types';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const VERSION = 1;

// CRC-10/ATM detects every burst of up to ten bits, including any one Base32 digit.
function checksum(payload: number): number {
  let crc = 0;
  for (let bit = 29; bit >= 0; bit--) {
    const feedback = (crc >> 9) ^ ((payload >> bit) & 1);
    crc = ((crc << 1) & 1023) ^ (feedback ? 0x233 : 0);
  }
  return crc;
}

function index(catalog: readonly { id: string }[], id: string): number {
  const i = catalog.findIndex(item => item.id === id);
  if (i < 0) throw new RangeError(`Unknown recipe item: ${id}`);
  return i;
}

export function encodeRecipeCode(recipe: SavedRecipe): string {
  const flags = Number(recipe.bagEnabled) | (Number(recipe.shellEnabled) << 1) | (Number(recipe.holdShape) << 2);
  const softness = Math.max(0, Math.min(100, Math.round((recipe.softnessBias + .5) * 100)));
  // V1 uses catalog order. Keep existing indices stable when adding entries.
  const payload = (VERSION << 26)
    | (index(TOY_CATALOG, recipe.toyId) << 22)
    | (index(GLAZE_PALETTES, recipe.paletteId) << 18)
    | (index(MATERIAL_FINISHES, recipe.finish) << 16)
    | (index(ADDIN_CATALOG, recipe.addin) << 13)
    | (index(SHELL_STYLES, recipe.shellStyle) << 10)
    | (flags << 7) | softness;
  // Keep the six data digits separate from the two check digits for 32-bit shifts.
  let digits = '';
  for (let shift = 25; shift >= 0; shift -= 5) digits += ALPHABET[(payload >> shift) & 31];
  const crc = checksum(payload);
  return `TABA-${digits.slice(0, 4)}-${digits.slice(4)}${ALPHABET[crc >> 5]}${ALPHABET[crc & 31]}`;
}

export function decodeRecipeCode(input: string): SavedRecipe | null {
  if (typeof input !== 'string') return null;
  const match = /(?:^|[^A-Z0-9])T\s*A\s*B\s*A\s*-((?:\s*[A-Z0-9]){4})\s*-((?:\s*[A-Z0-9]){4})(?![A-Z0-9-])/i.exec(input);
  if (!match) return null;
  let packed = 0;
  for (const char of (match[1] + match[2]).replace(/\s/g, '').toUpperCase()) {
    const digit = ALPHABET.indexOf(char);
    if (digit < 0) return null;
    packed = packed * 32 + digit;
  }
  const payload = Math.floor(packed / 1024);
  if ((payload >> 26) !== VERSION || checksum(payload) !== packed % 1024) return null;
  const toy = TOY_CATALOG[(payload >> 22) & 15];
  const palette = GLAZE_PALETTES[(payload >> 18) & 15];
  const finish = MATERIAL_FINISHES[(payload >> 16) & 3];
  const addin = ADDIN_CATALOG[(payload >> 13) & 7];
  const shell = SHELL_STYLES[(payload >> 10) & 7];
  const flags = (payload >> 7) & 7, softness = payload & 127;
  if (!toy || !palette || !finish || !addin || !shell || softness > 100) return null;
  return {
    toyId: toy.id, paletteId: palette.id, finish: finish.id, addin: addin.id, shellStyle: shell.id,
    bagEnabled: !!(flags & 1), shellEnabled: !!(flags & 2), holdShape: !!(flags & 4),
    softnessBias: (softness - 50) / 100,
  };
}

export function formatShareMessage(name: string, recipe: SavedRecipe): string {
  return `【软软捏捏屋】送你一只「${name.trim().replace(/\s+/g, ' ')}」，快来捏一捏吧！🎁 口令：${encodeRecipeCode(recipe)}`;
}
