// specials.js — port de specials.py. Efectos SIEMPRE del catálogo local:
// por red solo viaja el id del personaje. Módulo PURO.
import { CONFIG as C, SPECIALS, STATUSES, STATUS_LABELS, ARMOR_REDUCE as AR } from "../data.js";

export const STUN = "stun", GUARD_BREAK = "guard", FOG = "fog",
  INVULNERABLE = "inv", ARMOR = "armor", EMPOWER = "power";
export { STATUSES, STATUS_LABELS, SPECIALS };
export const ARMOR_REDUCE = AR;

export function get(charId) {
  return typeof charId === "string" && Object.prototype.hasOwnProperty.call(SPECIALS, charId)
    ? SPECIALS[charId] : null;
}

export function inReach(charId, myXf, oppXf) {
  const sp = get(charId);
  if (!sp) return false;
  return sp.reach === "any" || Math.abs(myXf - oppXf) < C.SUPER_REACH;
}

export function damage(charId, dmgMult = 1.0) {
  const sp = get(charId);
  return C.SUPER_DMG * (sp ? sp.mult : 1.0) * dmgMult;
}

export function cast(charId, caster, now) {
  const sp = get(charId);
  caster.spendSuper();
  if (!sp) return;
  for (const [name, secs] of Object.entries(sp.self_ || {})) caster.addStatus(name, secs, now);
  if (sp.heal) caster.heal(sp.heal);
  if (sp.self_damage) caster.hp = Math.max(1.0, caster.hp - sp.self_damage);
}

export function receive(charId, defender, now) {
  const sp = get(charId);
  if (!sp) return null;
  for (const [name, secs] of Object.entries(sp.target || {})) defender.addStatus(name, secs, now);
  if (sp.drain) defender.energy = 0.0;
  return sp;
}

export function cleanStatuses(codes) {
  if (!Array.isArray(codes)) return [];
  return codes.slice(0, STATUSES.length).filter((c) => STATUSES.includes(c));
}
